    const IL = []; xl(IL, `${L.ar} - الجولة ${rnd}`, 44, "FFFFFF", "north", 0, 208);
    const cols = it.length > 24 ? 3 : it.length > 10 ? 2 : 1, per = Math.ceil(it.length / cols), fs = Math.min(36, Math.floor(600 / per / 1.32));
    for (let c = 0; c < cols; c++) { const part = it.slice(c * per, (c + 1) * per).join("\n");
      xl(IL, part, cols === 3 ? 22 : cols > 1 ? Math.min(fs, 30) : fs, "FFFFFF", "north_east", cols === 3 ? 55 + c * 335 : cols > 1 ? 70 + c * 500 : 110, 290, `_left_line_spacing_${cols === 3 ? 4 : cols > 1 ? Math.round(fs * 0.25) : -2}`); }
    await send2(env, "standings", msg, dry, out, await xurlBig("table", IL));
    if (!dry) await env.STATE.put(sk, "1", { expirationTtl: 604800 });
    try { await scorersCard(env, L, dry, out); } catch {}
    if (dry && force) return out;
  }
  return out;
}

async function scorersRun(env, dry = false) {
  const out = [], d = new Date(), season = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1, wk = "sc:" + ymd(d);
  if (!dry && (await env.STATE.get(wk))) return out;
  const blocks = [], lead = [];
  for (const L of ESPN_LG.filter((x) => x.dom && !x.src)) {
    try {
      const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${L.k}/statistics`, EH)).json();
      const cat = (j.stats || []).find((c) => c.name === "goalsLeaders");
      const top = (cat?.leaders || []).slice(0, 5); if (!top.length) continue;
      const rows = top.filter((l) => l.athlete?.displayName).map((l, i) => `${i + 1}. ${pl(l.athlete.displayName, l.athlete.team?.displayName || "")}: ${goalsAr(Math.round(l.value))}`);
      if (rows.length) { blocks.push(`🏆 ${L.ar}\n${rows.join("\n")}`); lead.push(`${L.ar.replace("الدوري ", "")}: ${rows[0].replace(/^1\.\s*/, "")}`); }
    } catch {}
  }
  if (!blocks.length) return out;
  const msg = await resolveCheap(`⚽ ترتيب الهدافين هذا الأسبوع\n\n${blocks.join("\n\n")}\n\n#ترتيب_الهدافين ${TAIL}`, env);
  const IL = []; xl(IL, "متصدرو الهدافين في الدوريات الكبرى", 42, "FFFFFF", "north", 0, 215); xl(IL, await resolveCheap(lead.join("\n"), env), 42, "FFFFFF", "north_east", 100, 330, "_left_line_spacing_40");
  await send2(env, "scorers", msg, dry, out, await xurlBig("scorers", IL));
  if (!dry) await env.STATE.put(wk, "1", { expirationTtl: 604800 });
  return out;
}

const wclean = (s) => s.replace(/<ref[\s\S]*?(<\/ref>|\/>)/g, "").replace(/\{\{[^{}]*\}\}/g, "").replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, "$1").replace(/'''?/g, "").replace(/\s+/g, " ").trim();
async function onThisDayRun(env, dry = false) {
  const out = [], d = new Date(), dk = "otd:" + ymd(d);
  if (!dry && env.OTD_CARD !== "true") return out; // user 2026-10-27 19:04: on-this-day only as a video with the event's photo (built elsewhere)
  if (!dry && (await env.STATE.get(dk))) return out;
  const day = d.getUTCDate(), mon = d.getUTCMonth(), title = `${day}_${MON_WIKI[mon]}`;
  let wt = ""; try { wt = (await (await fetch(`https://ar.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(title)}&prop=wikitext&format=json&formatversion=2`, EH)).json()).parse?.wikitext || ""; } catch {}
  if (!wt) return out;
  const cands = []; let sec = "", year = "";
  for (const line of wt.split("\n")) {
    const h = line.match(/^==\s*([^=]+?)\s*==\s*$/); if (h) { sec = h[1]; continue; }
    if (!/^(أحداث|مواليد)$/.test(sec) || !line.startsWith("*")) continue;
    const y = line.match(/^\*\s*\[\[(\d{3,4})\]\]/); if (y) year = y[1]; else if (!line.startsWith("**")) continue;
    if (!/كرة القدم|كرة قدم|كأس العالم|فيفا|كأس الأمم|دوري أبطال/.test(line)) continue;
    const link = (line.replace(/^\*+\s*(\[\[\d{3,4}\]\])?\s*[-–]?\s*/, "").match(/\[\[([^|\]]+)/) || [])[1];
    const text = wclean(line.replace(/^\*+\s*(\[\[\d{3,4}\]\])?\s*[-–]?\s*/, ""));
    if (link && year) cands.push({ sec, year, link, text });
  }
  if (!cands.length) return out;
  let views = {};
  try {
    const j = await (await fetch(`https://ar.wikipedia.org/w/api.php?action=query&prop=pageviews&pvipdays=30&format=json&formatversion=2&redirects=1&titles=${encodeURIComponent(cands.slice(0, 50).map((c) => c.link).join("|"))}`, EH)).json();
    const red = {}; (j.query?.redirects || []).forEach((r) => (red[r.from] = r.to)); (j.query?.normalized || []).forEach((r) => (red[r.from] = r.to));
    const pv = {}; (j.query?.pages || []).forEach((p) => (pv[p.title] = Object.values(p.pageviews || {}).reduce((a, b) => a + (b || 0), 0)));
    cands.forEach((c) => { const t = red[red[c.link] || c.link] || red[c.link] || c.link; views[c.link] = pv[t] || 0; });
  } catch {}
  const best = cands.sort((a, b) => (views[b.link] || 0) + (b.sec === "أحداث" ? 3000 : 0) - (views[a.link] || 0) - (a.sec === "أحداث" ? 3000 : 0))[0];
  if ((views[best.link] || 0) < 1500 && best.sec !== "أحداث") return out;
  const date = `${day} ${MON_DZ[mon]} ${best.year}`;
  const msg = best.sec === "أحداث"
    ? `📅 في مثل هذا اليوم ${date}\n\n${best.text}\n\n#في_مثل_هذا_اليوم ${TAIL}`
    : `🎂 في مثل هذا اليوم ${date} وُلد ${best.text.replace(/^([^،,]+)[،,]\s*/, "$1، ")}\n\n#في_مثل_هذا_اليوم ${TAIL}`;
  const IL = []; xl(IL, date, 72, "FFD400", "north", 0, 300);
  const body = best.sec === "أحداث" ? best.text : `وُلد ${best.text}`;
  xl(IL, body.length > 160 ? body.slice(0, 157) + "..." : body, 54, "FFFFFF", "north", 0, 470, "_center", ",w_860,c_fit");
  await send2(env, "otd", msg, dry, out, await xurlBig("otd", IL));
  if (!dry) await env.STATE.put(dk, "1", { expirationTtl: 172800 });
  return out;
}

function f_isRepost(p) { return !p || p.author?.handle === undefined; }

// ===== Table card v2 (2026-10-27, DRY-RUN build, OFF unless env TABLE_V2 === "true") =====
// TV-style standings card: Pillow-made static bases (work/table-v2/make_bases.py -> Cloudinary kahwa_br/t2_<key>) + per-cell Cloudinary
// overlays (rank, crest, Arabic name, P W D L GF GA GD, points on the baked yellow pill, zone bars/labels/separators, round number, date).
// Long layer lists are chained through PNG intermediates (unsigned preset kahwa_br) so text never degrades; the final card is uploaded
// once more so the story (1080x1920) can reuse it as an overlay.
// Timing rules (see work/table-v2/REPORT.md): round end = last match day of the round finished (no match of the competition on the next
// Algiers day) -> post ~10-20 min after the final whistle once ESPN standings reflect the day's games; leagues may add ONE provisional table
// after a heavy match day (>=4 games) when the round continues (TABLE_MIDROUND); rearranged match / deduction / data correction -> one
// "updated" card (cooldown 12 h, signature must differ from every card already posted, change must be seen on 2 checks);
// a correction within 8 h of our post is captioned as a correction (published posts cannot be deleted by our publishers).
const T2_COMPS = [
  { lg: "uefa.champions", key: "ucl", ar: "دوري أبطال أوروبا", uefa: 1, logo: 2 },
  { lg: "eng.1", key: "eng", ar: "الدوري الإنجليزي الممتاز", logo: 23 }, { lg: "esp.1", key: "esp", ar: "الدوري الإسباني", logo: 15 },
  { lg: "ita.1", key: "ita", ar: "الدوري الإيطالي", logo: 12 }, { lg: "ger.1", key: "ger", ar: "الدوري الألماني", logo: 10 },
  { lg: "fra.1", key: "fra", ar: "الدوري الفرنسي", logo: 9 },
  { lg: "uefa.europa", key: "uel", ar: "الدوري الأوروبي", uefa: 1, logo: 2310 }, { lg: "uefa.europa.conf", key: "uecl", ar: "دوري المؤتمر الأوروبي", uefa: 1, logo: 20296 },
];
// layout (must match work/table-v2/table_layout.py + the uploaded bases)
const T2_LAY = {
  d: { num: 22, name: 22, rank: 20, crest: 25, cols: { P: 600, W: 546, D: 492, L: 438, GF: 376, GA: 322, GD: 262, PTS: 150 }, rank_x: 1006, crest_x: 964, name_r: 940, name_l: 640, lab: 16 },
  r: { num: 29, name: 29, rank: 27, crest: 37, cols: { P: 614, W: 552, D: 490, L: 428, GF: 360, GA: 298, GD: 230, PTS: 144 }, rank_x: 1000, crest_x: 950, name_r: 914, name_l: 654, lab: 18 },
  rf: { num: 27, name: 28, rank: 27, crest: 36, cols: { P: 682, W: 626, D: 570, L: 514, GF: 452, GA: 398, GD: 340, PTS: 262 }, rank_x: 1004, crest_x: 958, name_r: 930, name_l: 710, lab: 18, form_x: 152, dot: 22, dot_gap: 5 },
  rows_y0: 264, rows_y1: 1280, strip_x: 58, strip: [42, 74], zbar: [1032, 1038], num_r: { ucl: 375, uel: 375, uecl: 375, eng: 375, esp: 375, ita: 375, ger: 375, fra: 375 },
};
// zones: ESPN standings note.description -> Arabic label + colour (the competition's real rules come from ESPN's notes each season)
const T2_ZONES = [
  [/^qualifies for round of 16/i, "r16", "تأهل مباشر لثمن النهائي", "22D39B"], [/knockout phase playoffs/i, "po", "الملحق", "4FB3FF"],
  [/^eliminated/i, "out", "الإقصاء", "FF5A6E"], [/^champions league qualifying/i, "uclq", "تصفيات دوري الأبطال", "8BE8C6"],
  [/^champions league/i, "ucl", "دوري أبطال أوروبا", "22D39B"], [/^europa league qualifying/i, "uelq", "تصفيات الدوري الأوروبي", "FFC27A"],
  [/^europa league/i, "uel", "الدوري الأوروبي", "FF9F43"], [/conference league qualifying/i, "ueclq", "تصفيات دوري المؤتمر", "8FD0FF"],
  [/conference league/i, "uecl", "دوري المؤتمر", "4FB3FF"], [/relegation play/i, "rpo", "ملحق الهبوط", "FF8A9A"], [/^relegat/i, "rel", "الهبوط", "FF4D5E"], // ESPN writes "Relegation" or "Relegated"
];
// verified Arabic names for clubs outside the main dictionary (ESPN team id -> name). Source: work/table-v2/names_table.json (checked 2026-10-27)
const T2_NAMES = { "4411": "لاسك لينتس", "21922": "صباح", "142": "فاينورد", "887": "أيك أثينا", "510": "فايكنغ", "521": "سلوفان براتيسلافا", "622": "فرينتسفاروش", "617": "أومونيا نيقوسيا", "433": "سبارتا براغ", "490": "ليفسكي صوفيا", "3746": "شتورم غراتس", "147": "نيميخن", "2790": "ريد بول سالزبورغ", "441": "أندرلخت", "1010": "أوفي كريت", "11505": "ياغيلونيا بياليستوك", "21615": "توريينسي", "3362": "تسيليه", "987": "ليليستروم", "2990": "ليخ بوزنان", "11706": "فيكتوريا بلزن", "20024": "أرارات أرمينيا", "443": "باناثينايكوس", "7672": "لوغانو", "620": "بران", "997": "طرابزون سبور", "152": "تفينتي", "936": "سانت ترويدن", "489": "هايدوك سبليت", "909": "كوبنهاغن", "8089": "يونيفرسيتاتيا كرايوفا", "20301": "ميالبي", "139": "أياكس", "20710": "بوراتس بانيا لوكا", "2994": "براغا", "3611": "خنت", "3101": "نوردشيلاند", "21943": "إغناتيا", "19246": "ريغا", "2290": "النجم الأحمر", "10834": "سسكا صوفيا", "7922": "يابلونيتس", "572": "ميتيلاند", "7853": "أرهوس", "262": "هارتس", "20025": "إيبيريا", "2528": "كايرات ألماتي", "3024": "تون", "17856": "لينكولن ريد إمبس", "8169": "كوبس كوبيو", "20703": "إنتر إسكالديس", "20028": "جالغيريس كاوناس", "90": "ديبورتيفو لا كورونيا", "99": "ملقة", "10388": "إلفرسبيرغ", "127": "هامبورغ", "3307": "بادربورن", "133": "شالكه" };
// ESPN ids whose 500-dark crest exists and differs (white/dark-bg versions: Juventus, Tottenham, Forest...), checked 2026-10-27. Others keep the default crest (500-dark 404s for some ids).
const T2_DARK = new Set(["103", "104", "105", "107", "110", "111", "112", "113", "11420", "118", "122", "124", "125", "126", "127", "131", "133", "137", "1538", "167", "169", "172", "2250", "2502", "268", "273", "2994", "3024", "3101", "331", "357", "361", "364", "367", "368", "3841", "393", "3997", "443", "489", "493", "510", "521", "572", "6997", "7911", "7922", "85", "87", "887", "89", "94", "97", "997"]);
const T2_CLD = "https://res.cloudinary.com/rilfrzt6/image/upload";
const t2b64 = (u) => btoa(u).replace(/\+/g, "-").replace(/\//g, "_");
const t2ymdDZ = (ms) => new Date(ms + 3600000).toISOString().slice(0, 10).replace(/-/g, ""); // Algiers calendar day (UTC+1, no DST)
const t2pts = (n) => (n === 1 ? "نقطة واحدة" : n === 2 ? "نقطتان" : n >= 3 && n <= 10 ? `${n} نقاط` : `${n} نقطة`);
const t2hash = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h.toString(36); };

// ---- FotMob fallback for the dead ESPN scoreboard (2026-11-16) ----
// Live-proven 2026-11-16 ~00:58 CET: site.api.espn.com/.../scoreboard returns nothing usable from the
// Worker (?job=fixtures -> [] while ESPN lists matches), while standings + statistics endpoints work.
// FotMob /api/data/matches?date=YYYYMMDD is free + keyless, already proven live via fotmobReferee.
// The day bundle is fetched ONCE per date and shared by all leagues (fmday:<ymd>, 15 min) so the
// fallback costs ~2 fetches per tick, not one per league (50-subrequest budget).
// League names VERIFIED live from FotMob 2026-11-15/16/21/25/26/27, except caf.champions, caf.nations,
// afc.asian.cup, fifa.worldq.caf (no matches in the sampled windows — fail-closed if a name is wrong).
// FotMob splits group comps per group ("... Grp. E") and same-named leagues per country, so match by
// prefix + ccode; "caf.nations" must NOT match the "... Qualification" leagues (exclude, 3rd element).
const FM_LG = {
  "eng.1": ["Premier League", "ENG"], "esp.1": ["LaLiga", "ESP"], "ita.1": ["Serie A", "ITA"],
  "ger.1": ["Bundesliga", "GER"], "fra.1": ["Ligue 1", "FRA"],
  "uefa.champions": ["Champions League", "INT"], "uefa.europa": ["Europa League", "INT"],
  "uefa.europa.conf": ["Conference League", "INT"],
  "uefa.nations": ["UEFA Nations League", "INT"],
  "caf.nations_qual": ["Africa Cup of Nations Qualification", "INT"],
  "caf.nations": ["Africa Cup of Nations", "INT", "Africa Cup of Nations Qualification"],
  "caf.champions": ["CAF Champions League", "INT"], "caf.confed": ["CAF Confed Cup", "INT"],
  "afc.asian.cup": ["AFC Asian Cup", "INT"], "fifa.worldq.caf": ["World Cup Qualification CAF", "INT"],
  "eng.fa": ["FA Cup", "ENG"], "eng.league_cup": ["EFL Cup", "ENG"], "esp.copa_del_rey": ["Copa del Rey", "ESP"],
  "ita.coppa_italia": ["Coppa Italia", "ITA"], "ger.dfb_pokal": ["DFB Pokal", "GER"],
  "fra.coupe_de_france": ["Coupe de France", "FRA"], "fifa.world": ["World Cup", "INT"], // Coupe de France + World Cup names unverified live (no matches in sampled windows); fail-closed if wrong
};
function fmNameOk(n, p) { // strict: exact, " Grp. X", " - ..." qualifier, or " A/B/C/D Grp. N" — NOT "Premier League U18" / "Serie A Femminile"