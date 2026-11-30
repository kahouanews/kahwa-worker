  const evs = await espnEvents(env, lg, ymd(new Date()));
  const e = (evs || []).find((x) => teamKey(x.home || "").k === teamKey(sc.home).k && teamKey(x.away || "").k === teamKey(sc.away).k) || (evs || []).find((x) => teamKey(x.home || "").k === teamKey(sc.away).k && teamKey(x.away || "").k === teamKey(sc.home).k);
  if (!e) return null;
  if (String(e.id).startsWith("fm")) { const det = await fmDetails(env, String(e.id).slice(2)); return det ? fmStatsFrom(det) : null; } // FotMob id IS the FotMob match id: HT stats from matchDetails
  const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/summary?event=${e.id}`, EH)).json();
  const teams = (j.boxscore || {}).teams || [];
  const one = (t) => {
    const arr = t.statistics || [];
    const get = (n) => { const s = arr.find((x) => x.name === n); return s ? s.displayValue : null; };
    const poss = parseFloat(get("possessionPct")), pass = parseFloat(get("passPct"));
    if (poss === null || isNaN(poss) || pass === null || isNaN(pass)) return null;
    const num = (n) => { const v = get(n); return v === null ? null : String(Math.round(parseFloat(v))); };
    const shots = num("totalShots"), onT = num("shotsOnTarget"), passes = num("totalPasses"), corners = num("wonCorners");
    if ([shots, onT, passes, corners].some((v) => v === null)) return null;
    return { poss: String(Math.round(poss)), shots, onTarget: onT, passes, passPct: String(Math.round(pass * 100)), corners };
  };
  const h = teams.find((t) => t.homeAway === "home") || teams.find((t) => (t.team || {}).displayName && teamKey(t.team.displayName).k === teamKey(sc.home).k);
  const a = teams.find((t) => t.homeAway === "away") || teams.find((t) => (t.team || {}).displayName && teamKey(t.team.displayName).k === teamKey(sc.away).k);
  if (!h || !a) return null;
  const hs = one(h), as = one(a); if (!hs || !as) return null;
  return { home: hs, away: as };
}
function leagueAr(l) {
  const map = { "Premier League": "الدوري الإنجليزي", "La Liga": "الدوري الإسباني", "Serie A": "الدوري الإيطالي",
    "Bundesliga": "الدوري الألماني", "Ligue 1": "الدوري الفرنسي", "UEFA Champions League": "دوري أبطال أوروبا",
    "UEFA Europa League": "الدوري الأوروبي", "UEFA Europa Conference League": "دوري المؤتمر الأوروبي",
    "Saudi Pro League": "الدوري السعودي", "CAF Champions League": "دوري أبطال إفريقيا",
    "CAF Confederation Cup": "كأس الكونفدرالية الإفريقية", "World Cup": "كأس العالم", "Friendlies": "مباراة ودية",
    "UEFA Nations League": "دوري الأمم الأوروبية", "Africa Cup of Nations": "كأس أمم إفريقيا",
    "Africa Cup of Nations - Qualification": "تصفيات كأس أمم إفريقيا", "Euro Championship": "كأس أمم أوروبا",
    "Copa America": "كوبا أمريكا", "Asian Cup": "كأس آسيا", "Arab Cup": "كأس العرب", "FIFA Arab Cup": "كأس العرب" };
  if (map[l]) return map[l];
  if (LG_MORE[l] !== undefined) return LG_MORE[l]; // audit 2026-10-28: domestic cups / super cups
  if (/^World Cup - Qualification/i.test(l)) return "تصفيات كأس العالم";
  if (/^Friendlies/i.test(l) && !/Women/i.test(l)) return "مباراة ودية دولية";
  return map[l] || l;
}

// user rule 2026-10-25: never mention Israel or the UAE (teams, clubs, players' clubs, leagues) on the page
const BANNED = /israel|إسرائيل|اسرائيل|emirat|إمارات|امارات|\bUAE\b|maccabi|hapoel|beitar|bnei|ironi|ashdod|haifa|tel[ -]?aviv|jerusalem|مكابي|هبوعيل|بيتار|حيفا|تل ?أبيب|أشدود|al[- ]ain\b|shabab al[- ]ahli|al[- ]wahda|al[- ]jazira|sharjah|al[- ]nasr dubai|al[- ]wasl|baniyas|ajman|khor fakkan|dubai|abu dhabi|ADNOC|fujairah|kalba|al[- ]dhafra|bani yas/i;
const BANNED_NO_UAE_NT = new RegExp(BANNED.source.replace("emirat|إمارات|امارات|\\bUAE\\b|", ""), "i");
let BAN_UAE_NT = false; // true only while an Asian Cup path runs with ASIAN_CUP_UAE=true
const isBanned = (s) => (BAN_UAE_NT ? BANNED_NO_UAE_NT : BANNED).test(s || "");
function _setBanUae(v) { BAN_UAE_NT = !!v; } // tests only
const uaeLive = (env, raw) => env.ASIAN_CUP === "true" && env.ASIAN_CUP_UAE === "true" && /Asian Cup/i.test(String(raw || "").split("\n").slice(0, 3).join(" ")) && !/qualif/i.test(String(raw || ""));
const uaeOk = (env, k) => env.ASIAN_CUP_UAE === "true" && (k === "afc.asian.cup" || k === "asian");
// score card image via Cloudinary text overlays (cloud rilfrzt6, base images kahwa_{type}, font CairoBold.ttf)
let CAP_EXEMPT = false;
let CARD = null;
const cenc = (s) => encodeURIComponent(s).replace(/%2C/g, "%252C").replace(/%2F/g, "%252F");
const csz = (s, w, max) => Math.max(28, Math.min(max, Math.floor(w / (0.55 * Math.max(1, [...s].length)))));

// ===== Crests / flags on live cards (user 2026-10-27): ESPN team logos per league, TheSportsDB badges for the Algerian league, flagcdn for
// national teams. A crest is used only when exactly one team of the source matches (normalized name or same dictionary Arabic name); both teams
// must have one, else the card stays text-only and the miss is logged in /?review=1 (kind C). Lists cached 7 days in the state store (crestl:<src>).
const CREST_LG = { "epl.goalbot.dev": ["eng.1", "eng.2"], "laliga.goalbot.dev": ["esp.1", "esp.2"], "seriea.goalbot.dev": ["ita.1", "ita.2"], "bundesliga.goalbot.dev": ["ger.1", "ger.2"], "ligue1.goalbot.dev": ["fra.1", "fra.2"], // 2nd divisions 2026-11-14: cup matches bring 2nd-tier clubs (Clermont Foot, Ligue 2 — crest-miss 2026-11-14)
  "ucl.goalbot.dev": ["uefa.champions", "uefa.europa", "uefa.europa.conf"], "caf.goalbot.dev": ["caf.champions", "caf.confed"], "algeria.goalbot.dev": ["tsdb:4753"] };
const CREST_ALL = ["uefa.champions", "eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "uefa.europa"];
const NAT_ISO = Object.fromEntries(("algeria:dz,morocco:ma,tunisia:tn,egypt:eg,libya:ly,sudan:sd,mauritania:mr,senegal:sn,mali:ml,ivory coast:ci,cote d ivoire:ci,ghana:gh,nigeria:ng,cameroon:cm,"
  + "south africa:za,dr congo:cd,congo dr:cd,congo:cg,burkina faso:bf,guinea:gn,gabon:ga,togo:tg,benin:bj,niger:ne,zambia:zm,angola:ao,kenya:ke,uganda:ug,tanzania:tz,ethiopia:et,cape verde:cv,cabo verde:cv,"
  + "equatorial guinea:gq,mozambique:mz,madagascar:mg,comoros:km,gambia:gm,the gambia:gm,sierra leone:sl,liberia:lr,zimbabwe:zw,namibia:na,botswana:bw,rwanda:rw,burundi:bi,malawi:mw,guinea bissau:gw,"
  + "central african republic:cf,chad:td,djibouti:dj,somalia:so,eritrea:er,south sudan:ss,lesotho:ls,eswatini:sz,mauritius:mu,seychelles:sc,sao tome and principe:st,"
  + "saudi arabia:sa,qatar:qa,iraq:iq,jordan:jo,syria:sy,lebanon:lb,palestine:ps,oman:om,bahrain:bh,kuwait:kw,yemen:ye,united arab emirates:ae,uae:ae,iran:ir,japan:jp,south korea:kr,korea republic:kr,"
  + "north korea:kp,china:cn,china pr:cn,australia:au,uzbekistan:uz,india:in,thailand:th,vietnam:vn,indonesia:id,malaysia:my,kyrgyzstan:kg,tajikistan:tj,"
  + "france:fr,spain:es,germany:de,italy:it,england:gb-eng,scotland:gb-sct,wales:gb-wls,northern ireland:gb-nir,republic of ireland:ie,ireland:ie,portugal:pt,netherlands:nl,belgium:be,croatia:hr,"
  + "switzerland:ch,austria:at,denmark:dk,sweden:se,norway:no,finland:fi,iceland:is,poland:pl,czechia:cz,czech republic:cz,slovakia:sk,hungary:hu,romania:ro,bulgaria:bg,serbia:rs,slovenia:si,"
  + "bosnia and herzegovina:ba,montenegro:me,north macedonia:mk,albania:al,kosovo:xk,greece:gr,turkey:tr,turkiye:tr,ukraine:ua,georgia:ge,armenia:am,azerbaijan:az,kazakhstan:kz,cyprus:cy,luxembourg:lu,"
  + "brazil:br,argentina:ar,uruguay:uy,colombia:co,chile:cl,peru:pe,ecuador:ec,paraguay:py,bolivia:bo,venezuela:ve,mexico:mx,united states:us,usa:us,canada:ca,costa rica:cr,panama:pa,jamaica:jm,honduras:hn,"
  + "el salvador:sv,guatemala:gt,haiti:ht,trinidad and tobago:tt,curacao:cw,new zealand:nz,"
  // 2026-11-14: Pakistan + Bangladesh crest-miss (FT post 122111105751518080 went out flag-less) — NAT_ISO lacked them; completed here with all
  // other missing FIFA members so no national team in any feed (AFC/CAF/UEFA/CONMEBOL/CONCACAF/WC) misses its flag again. Keys must match teamKey()
  // output (lowercase, spaces, "st"->"saint", diacritics stripped); codes are flagcdn ISO alpha-2.
  + "pakistan:pk,bangladesh:bd,nepal:np,sri lanka:lk,myanmar:mm,afghanistan:af,turkmenistan:tm,singapore:sg,philippines:ph,cambodia:kh,laos:la,lao pdr:la,brunei:bn,brunei darussalam:bn,mongolia:mn,hong kong:hk,macau:mo,macao:mo,taiwan:tw,chinese taipei:tw,maldives:mv,bhutan:bt,timor leste:tl,east timor:tl,guam:gu,"
  + "fyr macedonia:mk,macedonia:mk,bosnia:ba,faroe islands:fo,gibraltar:gi,liechtenstein:li,malta:mt,andorra:ad,san marino:sm,moldova:md,estonia:ee,latvia:lv,lithuania:lt,belarus:by,russia:ru,"
  // 2026-11-15: and-less aliases — ESPN/feed write "Bosnia-Herzegovina" (key "bosnia herzegovina"),
  // "Trinidad & Tobago" etc.; without these the flag/crest/ESPN lookups miss.
  + "bosnia herzegovina:ba,trinidad tobago:tt,saint kitts nevis:kn,antigua barbuda:ag,sao tome principe:st,saint vincent grenadines:vc,turks caicos:tc,turks caicos islands:tc,"
  + "guyana:gy,suriname:sr,"
  + "belize:bz,nicaragua:ni,dominican republic:do,cuba:cu,bermuda:bm,barbados:bb,grenada:gd,saint lucia:lc,saint vincent and the grenadines:vc,antigua and barbuda:ag,saint kitts and nevis:kn,dominica:dm,aruba:aw,bahamas:bs,puerto rico:pr,us virgin islands:vi,u s virgin islands:vi,british virgin islands:vg,cayman islands:ky,turks and caicos:tc,turks and caicos islands:tc,anguilla:ai,montserrat:ms,martinique:mq,guadeloupe:gp,french guiana:gf,sint maarten:sx,saint martin:mf,bonaire:bq,"