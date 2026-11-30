  [/(?<![\u0600-\u06FF])بي[\s_]+(?:إس|اس)[\s_]+(?:جي)(?![\u0600-\u06FF])/g, PSG_AR],
  [/(?<![\u0600-\u06FF])مانشستر[\s_]+(?:المتحدة|يونايتيد|يونيتد)/g, "مانشستر يونايتد"], [/(?<![\u0600-\u06FF])(?:مدينة[\s_]+مانشستر|مانشستر[\s_]+(?:المدينة|ستي|سيتى))/g, "مانشستر سيتي"],
  [/(?<![\u0600-\u06FF])(نيوكاسل|وست[\s_]+هام|ليدز)[\s_]+(?:المتحدة|يونايتيد)/g, "$1 يونايتد"], [/(?<![\u0600-\u06FF])بايرن[\s_]+(?:ميونيخ|ميونيح|ميونخن|ميونيك)/g, "بايرن ميونخ"],
  [/(?<![\u0600-\u06FF])(?:أتلتيك|اتلتيكو|أتليتيكو|اتلتيك|أتلتيكو[\s_]+دي)[\s_]+مدريد/g, "أتلتيكو مدريد"], [/(?<![\u0600-\u06FF])(?:إيه|ايه|اي)[\s_]+سي[\s_]+ميلان/g, "ميلان"], [/(?<![\u0600-\u06FF])إنتر[\s_]+ميلانو/g, "إنتر ميلان"],
  [/(?<![\u0600-\u06FF])قصر[\s_]+الكريستال/g, "كريستال بالاس"], [/(?:غابة[\s_]+نوتنغهام|نوتنغهام[\s_]+(?:الغابة|فوريست))/g, "نوتنغهام فورست"], [/(?<![\u0600-\u06FF])سبورتنغ[\s_]+لشبونة/g, "سبورتينغ لشبونة"],
  [/(?<![\u0600-\u06FF])لامين[\s_]+جمال/g, "لامين يامال"], [/(?<![\u0600-\u06FF])ساينت[\s_]+(?:إتيان|ايتيان|إيتيان)/g, "سانت إتيان"], [/(?<![\u0600-\u06FF])مونشن[\s_]+غلادباخ/g, "مونشنغلادباخ"],
  [/ی/g, "ي"], [/ک/g, "ك"],
];
const TRANSLIT_EN = /سي?نيماتيك|هي?غلي?غتس|هاي[\s_]?لايت|هايلايتس|هايلايتز|هيلايتس|كومبيلايشن|[إا]كستندد|ريأكشن|برس[\s_]كونفرنس|فول[\s_]ماتش|ماتش[\s_]هايلايت/;
function guardText(s, overlay = false) { // -> {text, issues:[...], block:bool}
  if (!s) return { text: s, issues: [], block: false };
  let t = String(s);
  for (const [re, rep] of GUARD_FIX) t = t.replace(re, (...m) => { const out = typeof rep === "string" ? rep.replace(/\$1/g, m[1] || "") : rep; return /_/.test(m[0]) && !/\s/.test(m[0]) ? out.replace(/\s+/g, "_") : out; });
  t = t.replace(/باريس سان جيرمان[\s_]+(?:إف|اف)[\s_]+سي/g, PSG_AR);
  const issues = [];
  if (/\{\{[TP]:/.test(t)) issues.push("unresolved-placeholder");
  if (/القديس|ساينت|غيرماين/.test(t)) issues.push("literal-or-wrong-spelling");
  if (TRANSLIT_EN.test(t)) issues.push("transliterated-english");
  const latin = t.replace(/https?:\/\/\S+/g, "").replace(/(?<![\w#])#[A-Za-z][A-Za-z0-9_]*/g, (m) => (tgLatinOk(m) || /^#sport$/i.test(m) ? "" : m)).replace(/\bVAR\b/g, "").replace(/[\u202A-\u202E]/g, "");
  if (/[A-Za-z]/.test(latin)) issues.push("latin-letters");
  if (/[\u0600-\u06FF][A-Za-z]|[A-Za-z][\u0600-\u06FF]/.test(latin)) issues.push("mixed-script");
  return { text: t, issues, block: issues.length > 0 };
}
function guardImageUrl(url) { // decode Cloudinary text layers and check them
  const bad = [];
  for (const m of String(url || "").matchAll(/l_text:[^:\/]+:([^,\/]+)/g)) { let s = m[1]; try { s = decodeURIComponent(decodeURIComponent(s)); } catch { try { s = decodeURIComponent(s); } catch {} } const g = guardText(s, true); if (g.block || g.text !== s) bad.push(s.slice(0, 60)); }
  return bad;
}
async function guardLog(env, what, text, issues) { try { const k = "guard:log", L = JSON.parse((await env.STATE.get(k)) || "[]"); L.unshift({ t: new Date().toISOString(), what, issues, text: String(text).slice(0, 200) }); await env.STATE.put(k, JSON.stringify(L.slice(0, 100))); } catch {} }

async function gtx(q) {
  const tries = [
    async () => { const r = await fetch("https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ar&dt=t&q=" + encodeURIComponent(q), { headers: { "user-agent": "Mozilla/5.0" } }); const j = await r.json(); return (j[0] || []).map((x) => x[0]).join("").trim(); },
    async () => { const r = await fetch("https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=ar&q=" + encodeURIComponent(q), { headers: { "user-agent": "Mozilla/5.0" } }); const j = await r.json(); const v = Array.isArray(j) ? (Array.isArray(j[0]) ? j[0][0] : j[0]) : (j.sentences || []).map((x) => x.trans).join(""); return String(v || "").trim(); },
    async () => { const r = await fetch("https://api.mymemory.translated.net/get?langpair=en|ar&q=" + encodeURIComponent(q)); const j = await r.json(); return (j.responseData?.translatedText || "").trim(); },
  ];
  for (const t of tries) { try { const a = await t(); if (AR(a)) return a; } catch {} }
  return translit(q);
}
function translit(q) { // last resort: never leave Latin letters in a post
  const map = [["sch","ش"],["sh","ش"],["ch","تش"],["th","ث"],["ph","ف"],["kh","خ"],["gh","غ"],["ou","و"],["oo","و"],["ee","ي"],["qu","ك"],["a","ا"],["b","ب"],["c","ك"],["d","د"],["e","ي"],["f","ف"],["g","غ"],["h","ه"],["i","ي"],["j","ج"],["k","ك"],["l","ل"],["m","م"],["n","ن"],["o","و"],["p","ب"],["q","ك"],["r","ر"],["s","س"],["t","ت"],["u","و"],["v","ف"],["w","و"],["x","كس"],["y","ي"],["z","ز"]];
  return q.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/\s+/).map((w) => { let o = "", i = 0; while (i < w.length) { const m = map.find(([k]) => w.startsWith(k, i)); if (m) { o += (i > 0 && m[1] === "ا" && false) ? "" : m[1]; i += m[0].length; } else i++; } return o; }).join(" ");
}
async function wpage(t) {
  const r = await fetch("https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=langlinks|pageprops&lllang=ar&titles=" + encodeURIComponent(t), { headers: { "user-agent": "KahwaSportsBot/1.0 (monobb558@gmail.com)" } });
  return Object.values((await r.json()).query?.pages || {})[0] || {};
}
async function wiki(full, team = "") { // common name of a footballer via English Wikipedia (redirects, then search)
  const n = full.replace(/^(?:[A-Z][a-z]?\.\s*)+/, "").trim();
  const sur = (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[\s-]+/).pop();
  try {
    let p = n.includes(" ") && n === full ? await wpage(n) : { missing: "" };
    if ("missing" in p || !/football|soccer/i.test(p.pageprops?.["wikibase-shortdesc"] || "")) {
      const r = await fetch("https://en.wikipedia.org/w/api.php?action=query&format=json&list=search&srlimit=1&srsearch=" + encodeURIComponent(n + " footballer " + team), { headers: { "user-agent": "KahwaSportsBot/1.0 (monobb558@gmail.com)" } });
      const t = (await r.json()).query?.search?.[0]?.title; const tt = (t || "").replace(/\s*\(.*?\)/g, ""), words = (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[\s-]+/);
      if (!t || !words(n).includes(sur(tt))) return null;
      const ini = full.match(/^([A-Z])[a-z]?\./); if (ini && tt[0] !== ini[1]) return null;
      p = await wpage(t);
    }
    const desc = p.pageprops?.["wikibase-shortdesc"] || "";
    if (!/football|soccer/i.test(desc) || "disambiguation" in (p.pageprops || {})) return null;
    const en = (p.title || "").replace(/\s*\(.*?\)\s*/g, "").trim();
    let ar = ((p.langlinks || [])[0]?.["*"] || "").replace(/\s*\(.*?\)\s*/g, "").trim();
    if (!ar || ar.split(/\s+/).length > en.split(/\s+/).length) ar = await gtx(en);
    return AR(ar) ? ar : null;
  } catch {}
  return null;
}
async function resolve(txt, env) { return resolveCheap(txt, env); } // single verified name pipeline (2026-10-27)

// "... Home 1–0 Away. [(agg x–y)] [Assist: N.] League" -> {home, hs, as, away, league}
function parseScore(text) {
  const m = text.match(/(\d+)–(\d+)/);
  if (!m) return null;
  const before = text.slice(0, m.index).trimEnd();
  const cut = Math.max(before.lastIndexOf(". "), before.lastIndexOf("— "));
  const home = before.slice(cut + 2).trim();
  let after = text.slice(m.index + m[0].length).trimStart();
  const dot = after.indexOf(". ");
  if (dot < 0) return null;
  const away = after.slice(0, dot).trim();
  let rest = after.slice(dot + 2).replace(/^\(agg [^)]*\)\s*/, "").replace(/^[^.]*on agg\.\s*/, "").replace(/^Assist: (?:[A-Z][a-z]?\. )*[^.]*\.\s*/, "");
  const league = rest.split("\n")[0].replace(/\.\s*$/, "").trim();
  return { home, hs: m[1], as: m[2], away, league };
}
// varied human-style openers so posts don't read like a bot (user, 2026-10-25)
function goalHead(team, sc, min) {
  const o = [`⚽ هدف لـ${team}!`, `⚽ ${team} يسجل!`, `⚽ هدددف!`, `⚽ ${team} تهز الشباك!`];
  return o[(parseInt(min) + +sc.hs * 3 + +sc.as * 7) % o.length];
}
// country flag emoji for a national team (owner 2026-11-14: flags in the caption too, not only on the card). Clubs have no NAT_ISO entry -> no flag.
// 2026-11-15: subdivision flags — regional-indicator maths only works for 2-letter codes;
// "gb-eng" etc. produced garbage (England showed as 🇬🇧🇒🇪🇳🇬). England/Scotland/Wales get
// their proper tag-sequence flags; Northern Ireland has no Unicode flag → 🇬🇧.
const FLAG_SUB = {"gb-eng":"\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}","gb-sct":"\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}","gb-wls":"\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}","gb-nir":"\u{1F1EC}\u{1F1E7}"};
const flagOf = (name) => { try { const iso = NAT_ISO[teamKey(name).k]; if (!iso) return ""; if (FLAG_SUB[iso]) return FLAG_SUB[iso] + " "; if (iso.length !== 2) return ""; return String.fromCodePoint(...[...iso.toUpperCase()].map((c) => 127397 + c.charCodeAt(0))) + " "; } catch { return ""; } };
// one team per line so the score is never ambiguous in RTL (user, 2026-10-25)
function scoreLine(sc) {
  return `🔸 ${flagOf(sc.home)}${tr(sc.home)}: ${sc.hs}\n🔸 ${flagOf(sc.away)}${tr(sc.away)}: ${sc.as}`;
}
// goal scorers of one match from the league feed (for the full-time post)
let LAST_SC = null;
function goalInfo(text) {
  let m;
  if ((m = text.match(/^GOAL!\s([\d+]+)'\s—\s(.+?)\sscores for\s(.+?)\.\s/))) return { min: m[1], p: m[2], team: m[3], pen: /\(penalty\)/i.test(m[3]) };
  if ((m = text.match(/^(.+?)\s([\d+]+)'\s—\sGoal for\s(.+?)\.\s/))) return { min: m[2], p: m[1], team: m[3], pen: /\(penalty\)/i.test(m[3]) };
  if ((m = text.match(/^(.+?)\s([\d+]+)'\s—\sOwn goal, for\s(.+?)\.\s/))) return { min: m[2], p: m[1], team: m[3], og: true };
  return null;
}
function scorersBlock(texts, sc) {
  const byScore = new Map(); // latest post per scoreline (drops goals later cancelled by VAR)
  for (const t of texts.slice().reverse()) { // oldest -> newest
    const line = t.split("\n")[0], g = goalInfo(line); if (!g) continue;
    const s2 = parseScore(line.replace(/\s\((?!agg)[^)]*\)/g, "")); if (!s2 || teamKey(s2.home).k !== teamKey(sc.home).k || teamKey(s2.away).k !== teamKey(sc.away).k) continue; // 2026-11-15: teamKey compare — "Bosnia-Herzegovina" vs "Bosnia and Herzegovina" are the same team
    byScore.set(`${s2.hs}-${s2.as}`, g);
  }
  const goals = [...byScore.values()].filter((g) => g).sort((a, b) => eval(a.min) - eval(b.min));
  if (!goals.length || goals.length !== +sc.hs + +sc.as) return ""; // never publish an incomplete or wrong list
  const per = {};
  const lines = [sc.home, sc.away].map((team) => {
    const gs = goals.filter((g) => teamKey(g.team).k === teamKey(team).k); // 2026-11-15: teamKey compare, same reason
    if (!gs.length) return null;
    const by = new Map();
    for (const g of gs) { const k = g.p; if (!by.has(k)) by.set(k, []); by.get(k).push(`${g.min}'${g.pen ? " (ركلة جزاء)" : g.og ? " (ضد مرماه)" : ""}`); }
    per[team] = [...by].map(([p, ms]) => `${pl(p, team)} ${ms.map((x) => x.replace(" (ركلة جزاء)", " (ض.ج)").replace(" (ضد مرماه)", " (ع)")).join("، ")}`);
    return `${flagOf(team)}${tr(team)}: ` + [...by].map(([p, ms]) => `${pl(p, team)} ${ms.join("، ")}`).join(" - ");
  }).filter(Boolean);
  LAST_SC = { home: per[sc.home] || [], away: per[sc.away] || [], goals, sc };
  return lines.length ? `\n\n⚽ الأهداف:\n${lines.join("\n")}` : "";
}
function ftLine(sc) {
  const h = tr(sc.home), a = tr(sc.away), hs = +sc.hs, as = +sc.as;
  if (hs === as) return `🏁 نهاية المباراة بالتعادل بين ${flagOf(sc.home)}${h} و${flagOf(sc.away)}${a}`;
  return hs > as ? `🏁 نهاية المباراة بفوز ${flagOf(sc.home)}${h} على ${flagOf(sc.away)}${a}` : `🏁 نهاية المباراة بفوز ${flagOf(sc.away)}${a} على ${flagOf(sc.home)}${h}`;
}
// ESPN fallback for the scorers list when the feed never posted the goals (Uganda-Botswana 2026-11-14: the caf actor posted FT but the goals sat past the fetch window). ESPN summary details carry minute + team but NO scorer names, so the fallback lists team + minute only.
const ESPN_FALLBACK_LG = (lg) => { const L = String(lg || ""); if (/Africa Cup/i.test(L)) return /Qualif/i.test(L) ? "caf.nations_qual" : "caf.nations"; if (/Nations League/i.test(L)) return "uefa.nations"; if (/World Cup/i.test(L) && /Qualif/i.test(L)) return "fifa.worldq"; if (/^Premier League$/i.test(L)) return "eng.1"; if (/^La Liga$/i.test(L)) return "esp.1"; if (/^Serie A$/i.test(L)) return "ita.1"; if (/^Bundesliga$/i.test(L)) return "ger.1"; if (/^Ligue 1$/i.test(L)) return "fra.1"; if (/Champions League/i.test(L)) return "uefa.champions"; if (/Europa League/i.test(L) && !/Conference/i.test(L)) return "uefa.europa"; if (/CAF Champions League/i.test(L)) return "caf.champions"; if (/CAF Confederation Cup/i.test(L)) return "caf.confed"; return ""; }; // extended 2026-11-14 (merged stats card): top leagues too — same fail-closed mapping, also feeds the scorers fallback
// FotMob matchDetails (same FMUA headers as the referee leg): one call gives goals + stats.
// The fm id IS the FotMob match id ("fm" + mt.id), so no ESPN-id resolution is needed here.
async function fmDetails(env, mid) {
  try { const r = await fetch(`https://www.fotmob.com/api/data/matchDetails?matchId=${mid}`, FMUA); if (!r.ok) return null; return await r.json(); } catch { return null; }
}
function fmScorersFrom(det, sc) { // same shape as espnScorersFallback {blk, home, away} — but WITH scorer names (ESPN path is minutes-only)
  const evs = (det?.content?.matchFacts?.events?.events || []).filter((x) => x && x.type === "Goal");
  if (!evs.length || evs.length !== +sc.hs + +sc.as) return null; // never publish an incomplete or wrong list
  const goals = evs.map((x) => {
    const min = String(x.timeStr ?? x.time).replace(/\s+/g, ""); // "90 + 4" -> "90+4"
    const pen = x.goalDescription === "Penalty" || x.suffix === "Pen";
    const og = x.ownGoal === true || x.suffix === "OG";
    const team = x.isHome ? sc.home : sc.away; // FotMob isHome is the CREDITED side for every goal incl. OGs (verified live 2026-11-16: Karnicnik OG, Slovenia player, isHome=false -> Kosovo, newScore [0,2]) — NO flip