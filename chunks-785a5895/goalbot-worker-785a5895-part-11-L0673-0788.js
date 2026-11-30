  const fl = (cr, g) => { if (!cr || !cr.u) return; L.push(cr.flag ? `l_fetch:${b64u(cr.u)},w_118,h_80,c_fit,r_8/fl_layer_apply,g_${g},x_176,y_200` : `l_fetch:${b64u(cr.u)},w_84,h_84,c_fit/fl_layer_apply,g_${g},x_176,y_200`); };
  fl(c.hcr, "north_west"); fl(c.acr, "north_east");
  if (c.home) t(c.home, csz(c.home, 250, 32), "FFFFFF", "north", -305, 295);
  if (c.away) t(c.away, csz(c.away, 250, 32), "FFFFFF", "north", 305, 295);
  t(String(c.hs), 140, "FFD400", "center", -72, -250); t("-", 140, "FFFFFF", "center", 0, -250); t(String(c.as), 140, "FFD400", "center", 72, -250);
  const scLine = [c.hsc, c.asc].filter(Boolean).join("\n").split("\n").filter(Boolean).join("، ");
  if (scLine) t(scLine, csz(scLine, 960, 34), "FFD400", "north", 0, 416);
  const rows = [["الاستحواذ (%)", c.stats.home.poss, c.stats.away.poss], ["التسديدات", c.stats.home.shots, c.stats.away.shots], ["على المرمى", c.stats.home.onTarget, c.stats.away.onTarget], ["التمريرات", c.stats.home.passes, c.stats.away.passes], ["دقة التمرير (%)", c.stats.home.passPct, c.stats.away.passPct], ["الركنيات", c.stats.home.corners, c.stats.away.corners]];
  rows.forEach(([label, h, a], r) => { const y0 = 455 + r * 75; t(label, 30, "FFFFFF", "north", 0, y0 + 22); t(String(h), 40, "FFFFFF", "north", -395, y0 + 17); t(String(a), 40, "FFFFFF", "north", 395, y0 + 17); });
  if (c.caf && CAF_EMB_ON) L.push(cafMarkL(c.caf === true ? "" : c.caf, 70, "north", 0, 920));
  return `https://res.cloudinary.com/rilfrzt6/image/upload/${L.join("/")}/q_87/kahwa_br/kahwa_stats_pro3_ftr.jpg`;
}
// ---------- FIFA ranking (owner 2026-11-15: post the ranking every time FIFA
// publishes a new one; Momo waits for the OFFICIAL 18 Nov 2026 release, NOT
// the live/unofficial projection). PRIMARY source (owner 2026-11-15, "ركبو
// في البوت"): FIFA's own FDCP API — found by JS-chunk analysis, verified live
// 2026-11-15, NO auth/key: the schedule endpoint serves the official table
// (211 teams) and the ranking page's _next/data JSON gives lastUpdateDate +
// the current schedule id. GATE: before publication the schedule endpoint
// serves the LIVE table, so a post is allowed ONLY when lastUpdateDate flips
// to a new edition date — the DATE, never the table, decides. FALLBACK leg:
// the Wikipedia module (official, structured, free) — any FIFA failure falls
// back to it, fail-closed. NOTE: the OLD api.fifa.com /api/v3/rankings path
// is STALE (Jul 2026) and ignores dateId — do NOT use it; the live path is
// /api/v3/fifarankings/rankings/rankingsbyschedule. FIFA publishes ~5-6x/year,
// NOT strictly monthly; the Worker detects a new release by polling
// lastUpdateDate, whatever the date. Schedule-id pattern (validated):
// FRS_Male_Football_<previous-edition-date>, e.g. the 18 Nov 2026 edition is
// FRS_Male_Football_20261007 — but the id is ALWAYS read from the _next/data
// JSON, never hardcoded. Card base: kahwa_br/kahwa_ranking
// (1080x1080, title + footer baked in; rows + date as text layers).
const FIFA_RANK_WIKI_API = "https://en.wikipedia.org/w/api.php?action=query&prop=revisions&titles=Module:SportsRankings/data/FIFA_World_Rankings&rvprop=content&rvslots=main&format=json&formatversion=2";
const FIFA_MONTHS_EN = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 };
const FIFA_MONTHS_AR = ["", "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const FIFA_ARAB_TEAMS = ["Morocco", "Egypt", "Tunisia", "Algeria", "Saudi Arabia", "Qatar", "Iraq", "Jordan", "United Arab Emirates", "Oman", "Bahrain", "Kuwait", "Lebanon", "Syria", "Palestine", "Libya"];
function fifaDateStr(d) { // {day, month, year} -> {iso:"2026-10-07", ar:"7 أكتوبر 2026"}
  const m = FIFA_MONTHS_EN[d.month] || 0;
  return { iso: `${d.year}-${String(m).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`, ar: `${d.day} ${FIFA_MONTHS_AR[m] || d.month} ${d.year}` };
}
const FIFA_RANK_PAGE = "https://inside.fifa.com/fifa-rankings/world-ranking/men";
const FIFA_RANK_SCHED_API = "https://api.fifa.com/api/v3/fifarankings/rankings/rankingsbyschedule";
function fifaIsoDate(iso) { // "2026-10-07T10:10:08.375Z" -> {iso:"2026-10-07", ar:"7 أكتوبر 2026"}
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  if (!m) return null;
  const mo = +m[2];
  return { iso: `${m[1]}-${m[2]}-${m[3]}`, ar: `${+m[3]} ${FIFA_MONTHS_AR[mo] || mo} ${m[1]}` };
}
async function fifaRankingFetchFifa(env) { // FIFA-first; null on ANY failure (caller falls back to Wikipedia)
  try {
    const html = await (await fetch(FIFA_RANK_PAGE, WUA)).text();
    let bid = null;
    const ndm = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (ndm) { try { bid = JSON.parse(ndm[1]).buildId || null; } catch {} }
    if (!bid) { const lm = html.replace(/\\\//g, "/").match(/\/_next\/data\/([^\/]+)\/fifa-rankings\/world-ranking\/men\.json/); bid = lm ? lm[1] : null; }
    if (!bid) return null;
    const nd = await (await fetch(`https://inside.fifa.com/_next/data/${bid}/fifa-rankings/world-ranking/men.json`, WUA)).json();
    const rk = nd?.pageProps?.pageData?.ranking;
    if (!rk?.lastUpdateDate) return null;
    const updated = fifaIsoDate(rk.lastUpdateDate);
    if (!updated) return null;
    const next = rk.nextUpdateDate ? fifaIsoDate(rk.nextUpdateDate) : null;
    let sid = null;
    outer: for (const y of (rk.dates || [])) for (const d of (y.dates || [])) if (d.iso === rk.lastUpdateDate) { sid = d.id; break outer; }
    if (!sid) return null;
    const r = await fetch(`${FIFA_RANK_SCHED_API}?rankingScheduleId=${sid}&language=all`);
    if (!r.ok) return null;
    const j = await r.json();
    const rows = (j?.Results || []).map((x) => {
      const names = Array.isArray(x.TeamName) ? x.TeamName : [];
      const en = names.find((n) => n.Locale === "en-GB")?.Description || names[0]?.Description || "";
      return { team: en, rank: +x.Rank, move: +x.RankingMovement, pts: +x.TotalPoints };
    }).filter((x) => x.team && x.rank > 0).sort((a, b) => a.rank - b.rank);
    if (rows.length < 20) return null;
    return { updated, next, rows, alg: rows.find((x) => x.team === "Algeria") || null, via: "fifa" };
  } catch { return null; }
}
async function fifaRankingFetchWiki(env) { // -> {updated, next, rows:[{team,rank,move,pts}], alg} | {err} (fallback leg)
  try {
    const r = await fetch(FIFA_RANK_WIKI_API, WUA);
    if (!r.ok) return { err: "wiki http " + r.status };
    const j = await r.json();
    const content = j?.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content;
    if (!content) return { err: "wiki no content" };
    const up = content.match(/data\.updated\s*=\s*\{\s*day\s*=\s*(\d+),\s*month\s*=\s*'([^']+)',\s*year\s*=\s*(\d+)\s*\}/);
    const nx = content.match(/data\.next\s*=\s*\{\s*day\s*=\s*(\d+),\s*month\s*=\s*'([^']+)',\s*year\s*=\s*(\d+)\s*\}/);
    if (!up) return { err: "wiki no updated date" };
    const rows = [...content.matchAll(/\{\s*"([^"]+)",\s*(-?\d+),\s*(-?\d+),\s*([\d.]+)/g)].map((m) => ({ team: m[1], rank: +m[2], move: +m[3], pts: +m[4] }));
    if (rows.length < 20) return { err: "wiki only " + rows.length + " rows" };
    return { updated: fifaDateStr({ day: +up[1], month: up[2], year: +up[3] }), next: nx ? fifaDateStr({ day: +nx[1], month: nx[2], year: +nx[3] }) : null, rows, alg: rows.find((x) => x.team === "Algeria") || null };
  } catch (e) { return { err: "wiki fetch " + String(e).slice(0, 80) }; }
}
async function fifaRankingFetch(env) { // -> {updated, next, rows, alg, via:"fifa"|"wiki"} | {err}; FIFA first, Wikipedia fallback
  const f = await fifaRankingFetchFifa(env);
  if (f) return f;
  const w = await fifaRankingFetchWiki(env);
  if (w.err) return w;
  return { ...w, via: "wiki" };
}
function fifaRowAr(r) { // one Top-20 row for the card: "5. المغرب  1807.37 (+2)" (USA short: "أمريكا")
  const name = r.team === "USA" ? "أمريكا" : tr(r.team);
  const mv = r.move > 0 ? ` (+${r.move})` : r.move < 0 ? ` (${r.move})` : "";
  return `${r.rank}. ${name}  ${r.pts.toFixed(2)}${mv}`;
}
function rankingCardUrl(rows, updated) { // COMBINED card (owner 2026-11-15, v3 sample bein-inspired-ranking-combined-v3.jpg): ONE portrait 1080x1350 base
  // kahwa_br/kahwa_ranking_combined3 — world Top 10 (2 cols x 5) + Arab Top 10 (2 cols x 5). (v1 base kahwa_ranking_combined is ORPHANED: it baked the
  // date "7 أكتوبر 2026", wrong for the 18 Nov release. combined3 has NO baked date — the date is the dynamic layer below.) BASE CONTRACT:
  // the base carries everything STATIC baked in — hero photo band (full Spain team, world #1) + KAHWA SPORTS badge + gold "تصنيف الفيفا" title,
  // both gold-outline panels, the gold "المنتخبات العربية" header and the footer, plus the 20 EMPTY white pills + gold rank chips (no text
  // — combined3, baked 2026-11-15; v1/v2 bases are ORPHANED). This function draws ONLY the dynamic layers: the date line + per pill (flag
  // image, rank number on the chip, "name points (move)"). Pill geometry (v3, exact): world y0=425, arab y0=905, step=78, half-height 30;
  // flag centre rel +125 (84x56), main text centred rel -82. FLAG ASSETS live on Cloudinary at kahwa_br/kahwa_flags/<iso> (the unsigned preset
  // forces the kahwa_br folder; referenced in layers as l_kahwa_br:kahwa_flags:<iso> — plain l_kahwa_flags:<iso> 400s "Resource not found").
  // HARD RULE: Algeria identical to every other Arab team — no highlight, no special colour, anywhere.
  const L = [];
  xl(L, "التصنيف الرسمي - " + updated.ar, 30, "FFFFFF", "north", 0, 283); // dynamic date (v3 date_y=300 centre; y=283 renders centred at 300 — verified by measurement on the live render)
  const pill = (r, col, yc) => {