  + "fiji:fj,papua new guinea:pg,solomon islands:sb,vanuatu:vu,new caledonia:nc,tahiti:pf,samoa:ws,american samoa:as,tonga:to,cook islands:ck,kiribati:ki,tuvalu:tv").split(",").map((x) => x.split(":")));
const NAT_ACTORS = /^(uefa|conmebol|afc|concacaf|worldcup)\.goalbot\.dev$/;
async function crestList(env, src) {
  const ck = "crestl:" + src;
  try { const c = await env.STATE.get(ck); if (c) return JSON.parse(c); } catch {}
  const L = [];
  try {
    if (src.startsWith("tsdb:")) return null; // per-team search (free key's lookup_all_teams returns a fixed sample of another league!)
    else {
      const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${src}/teams`, { signal: AbortSignal.timeout(8000) })).json();
      for (const { team: t } of j.sports?.[0]?.leagues?.[0]?.teams || []) { const u = (t.logos || [])[0]?.href; if (u) L.push({ n: [t.displayName, t.shortDisplayName, t.name].filter(Boolean), u }); }
    }
  } catch { return null; }
  if (L.length) { try { await env.STATE.put(ck, JSON.stringify(L), { expirationTtl: 7 * 86400 }); } catch {} }
  return L.length ? L : null;
}
function crestMatch(L, name) {
  const t = teamKey(name); if (!t.k || t.women || t.youth) return null;
  const ar = teamLookup(name);
  const hit = L.filter((x) => x.n.some((n) => { const q = teamKey(n); return !q.women && !q.youth && (q.k === t.k || (ar && teamLookup(n) === ar)); }));
  const us = [...new Set(hit.map((x) => x.u))];
  return us.length === 1 ? us[0] : null;
}
async function crestFor(env, name, actor = "") {
  const t = teamKey(name || ""); if (!t.k || t.women || t.youth) return null;
  const iso = NAT_ISO[t.k]; if (iso) return { u: `https://flagcdn.com/w320/${iso}.png`, flag: true }; // a country name is never a club name in these feeds
  if (NAT_ACTORS.test(actor)) return null;
  const own = CREST_LG[actor] || [], srcs = [...own, ...CREST_ALL.filter((x) => !own.includes(x))].slice(0, own.length + 2);
  for (const s of srcs) {
    if (s.startsWith("tsdb:")) { const u = await crestTsdb(env, name, "Algerian Ligue 1"); if (u) return { u }; continue; }
    const L = await crestList(env, s); if (!L) continue; const u = crestMatch(L, name); if (u) return { u }; }
  const ug = await crestTsdb(env, name, null); if (ug) return { u: ug }; // general TheSportsDB fallback (2026-11-14: lower-division cup clubs)
  return null;
}
async function crestTsdb(env, name, league) { // TheSportsDB team search; accepted only for exact normalized name/alternate + unique badge.
  // league set -> only that league (Algerian path); league null -> any league (general club fallback, 2026-11-14: lower-division cup clubs
  // like Vendée Fontenay are in no ESPN list). Retries accent-stripped (Vendée -> Vendee). A fetch error caches nothing (retry next card).
  const ck = (league ? "crestt:" : "cresttg:") + teamKey(name).k;
  try { const c = await env.STATE.get(ck); if (c !== null && c !== undefined) return c || null; } catch {}
  let u = null, ok = false;
  for (const q of [...new Set([name, nmBase(name)])]) {
    if (u) break;
    try {
      const j = await (await fetch(`https://www.thesportsdb.com/api/v1/json/123/searchteams.php?t=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(8000) })).json();
      ok = true;
      const hit = (j.teams || []).filter((t) => (!league || t.strLeague === league) && t.strBadge && [t.strTeam, ...String(t.strTeamAlternate || "").split(",")].some((n) => n.trim() && teamKey(n).k === teamKey(name).k));
      const us = [...new Set(hit.map((t) => t.strBadge))]; u = us.length === 1 ? us[0] : null;
    } catch {}
  }
  if (ok) { try { await env.STATE.put(ck, u || "", { expirationTtl: u ? 30 * 86400 : 86400 }); } catch {} }
  return u;
}
async function cardCrests(env, card, actor) { // sets card.hcr / card.acr only when BOTH are verified
  if (env.CARD_CRESTS === "false" || !card || !card.homeEn || !card.awayEn) return;
  try {
    const [h, a] = [await crestFor(env, card.homeEn, actor), await crestFor(env, card.awayEn, actor)];
    if (h && a) { card.hcr = h; card.acr = a; return; }
    for (const [n, c] of [[card.homeEn, h], [card.awayEn, a]]) if (!c) await nmReview(env, n, "C", "", "crest-miss " + actor);
  } catch {}
}
async function warmCard(url, fallback) { // render once before publishing: a transient Cloudinary error on a crest card falls back to a variant, then to text-only
  for (const u of [url, url.replace("/q_87/", "/q_86/")]) {
    try { const r = await fetch(u, { signal: AbortSignal.timeout(15000) }); if (r.ok && /image/.test(r.headers.get("content-type") || "")) return u; } catch {}
  }
  return fallback();
}
function crestLayers(c) { // inside the score band, at the outer ends; names move inward
  const one = (cr, g) => cr.flag
    ? `l_fetch:${b64u(cr.u)},w_118,h_80,c_fit,r_8/fl_layer_apply,g_${g},x_38,y_198`
    : `l_fetch:${b64u(cr.u)},w_112,h_112,c_pad,b_rgb:00000000/fl_layer_apply,g_${g},x_38,y_198`;
  return [one(c.hcr, "east"), one(c.acr, "west")];
}
// OFFICIAL LOGOS FIRST (user rule 2026-10-28 01:27 «الأولوية للرسمي دائما اذا كان لا يضر الصفحة»): every card about an African CLUB competition
// carries that competition's OFFICIAL logo (CAF CL = kahwa_br/cxl_cafcl, Confederation Cup = kahwa_logo_cafcc from Wikipedia, CAF Super Cup =
// kahwa_br/cxl_cafsc). Our gold Africa emblem (kahwa_caf_emblem) is only the fallback for a CAF key without an official file, or forced by CAF_EMBLEM=true.
// Detected by ESPN league id (CAF_LG), exact feed league name (CAF_LG_NAMES) or cx logo key (CAF_LOGO_KEYS). Extra placements off: CAF_MARKS=false.
const CAF_EMB_ID = "kahwa_caf_emblem";
const CAF_OFFICIAL = { cafcl: "kahwa_br:cxl_cafcl", cafcc: "kahwa_logo_cafcc", cafsc: "kahwa_br:cxl_cafsc" };
const CAF_LG_KEY = { "caf.champions": "cafcl", "caf.confed": "cafcc", "caf.super_cup": "cafsc", "caf.nations_qual": "cafnq" };
const CAF_NAME_KEY = { "CAF Champions League": "cafcl", "CAF Confederation Cup": "cafcc", "CAF Super Cup": "cafsc", "Africa Cup of Nations - Qualification": "cafnq" };
const CAF_LG = new Set(Object.keys(CAF_LG_KEY));
const CAF_LG_NAMES = new Set(Object.keys(CAF_NAME_KEY));
const CAF_LOGO_KEYS = new Set(["cafcl", "cafcc", "cafsc", "cafnq"]);
let CAF_EMB_ON = true; // extra CAF placements (live corner, lineup, bracket, fallback card)
let CAF_FORCE_EMB = false; // CAF_EMBLEM=true -> our emblem instead of the official logos (emergency only)
const cafLayerId = (key) => (!CAF_FORCE_EMB && CAF_OFFICIAL[key]) ? CAF_OFFICIAL[key] : CAF_EMB_ID;
const cafMarkL = (key, w, g, x, y) => `l_${cafLayerId(key)},w_${w},h_${w},c_fit/fl_layer_apply,g_${g},x_${x},y_${y}`;
const cafEmbL = (w, g, x, y) => `l_${CAF_EMB_ID},w_${w},h_${w},c_fit/fl_layer_apply,g_${g},x_${x},y_${y}`;
function cardUrl(type, c) {
  const L = [];
  const t = (txt, size, col, g, x, y) => L.push(`l_text:CairoBold.ttf_${size}:${cenc(guardText(txt, true).text)},co_rgb:${col}/fl_layer_apply,g_${g},x_${x},y_${y}`);
  const cr = c.hcr && c.acr;
  if (cr) L.push(...crestLayers(c));
  if (c.lg) t(c.lg, csz(c.lg, c.caf ? 500 : 700, 34), "FFD400", "north", c.caf ? 100 : 0, 48); // world-class header: competition name on every card (research 2026-11-14: every big channel does it) — shifted right when the emblem sits top-right, so it clears the baked KAHWA badge (left) and the emblem (right)
  if (c.home) t(c.home, cr ? csz(c.home, 250, 56) : csz(c.home, 330, 64), "FFFFFF", "east", cr ? 168 : 70, 200);
  if (c.away) t(c.away, cr ? csz(c.away, 250, 56) : csz(c.away, 330, 64), "FFFFFF", "west", cr ? 168 : 70, 200);
  if (type !== "ko") { t(String(c.hs), 120, "FFD400", "center", 72, 195); t(String(c.as), 120, "FFD400", "center", -72, 195); }
  if (c.hsc || c.asc) {
    const n = Math.max((c.hsc || "").split("\n").length, (c.asc || "").split("\n").length);
    const longest = Math.max(...[c.hsc, c.asc].join("\n").split("\n").map((x) => [...x].length));
    const fs = Math.max(20, Math.min(36, Math.floor(165 / (n * 1.55)), Math.floor(440 / (0.5 * Math.max(1, longest)))));
    const st = (txt, g, al) => txt && L.push(`l_text:CairoBold.ttf_${fs}_${al}_line_spacing_-4:${cenc(guardText(txt, true).text)},co_rgb:FFD400/fl_layer_apply,g_${g},x_70,y_845`);
    st(c.hsc, "north_east", "right"); st(c.asc, "north_west", "left");
  } else if (c.sub) t(c.sub, csz(c.sub, 960, type === "goal" ? 64 : 58), type === "goal" ? "FFD400" : "FFFFFF", "center", 0, 390); // goal: scorer line is the hero (gold, larger); others: competition name when no scorers
  if (type === "ko" && c.dt) t(c.dt, csz(c.dt, 960, 24), "FFFFFF", "north", 0, 958); // KO fixture line: date + three clocks
  if (type === "ft" && c.pp) L.unshift(...ppLayers(c.pp));
  if (c.caf && CAF_EMB_ON) L.push(cafMarkL(c.caf === true ? "" : c.caf, 124, "north_east", 50, 28));
  const base = (type === "ht" || type === "red") ? `kahwa_br/kahwa_${type}` : `kahwa_${type}`; // ht + red bases live under kahwa_br/ (unsigned preset forces the folder)
  return `https://res.cloudinary.com/rilfrzt6/image/upload/${L.join("/")}/q_87/${base}.jpg`;
}
// Merged FT/HT stats card (owner 2026-11-14): one card carrying score + scorers + the 6-row stats table,
// on the kahwa_br/kahwa_stats_pro3 base (blue number cells + white numbers, scorer line under the score
// band). Caller uses it ONLY when c.stats exists AND both teams have crests (hcr/acr); otherwise the
// standard cardUrl above. Geometry verified against the rendered pro3 sample (merged-ft.jpg, 2026-11-14).
function statsCardUrl(type, c) {
  const L = [];
  const t = (txt, size, col, g, x, y) => L.push(`l_text:CairoBold.ttf_${size}:${cenc(guardText(txt, true).text)},co_rgb:${col}/fl_layer_apply,g_${g},x_${x},y_${y}`);
  t(type === "ft" ? "نهاية المباراة" : "نهاية الشوط الأول", 84, "FFFFFF", "north", 0, 40);
  if (c.lg) t(c.lg, csz(c.lg, 700, 28), "FFD400", "north", 0, 135);