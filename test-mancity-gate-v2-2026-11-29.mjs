// test-mancity-gate-v2-2026-11-29.mjs — Man City gate v2 ladder tests
// (slotLadder retry-with-facts, trio TQ1–TQ5, BOTH legs).
// Momo's order 29 Nov 2026 21:39:50 CET ("نعم، واصل في هاد النطاق").
// Trio picks under test: TQ1 structured facts (facts:null = the single
// eligibility check); TQ2 ONE retry per slot total, shared by all picks
// and both legs; TQ3 unparsed_result_claim retries only with facts;
// TQ4 retry draft through the FULL gate chain as a fresh pick; TQ5
// retry fires on BOTH legs (main + repair). "Then skip" = the v1 path
// (Grade C -> re-pick or missed slot); a retry draft that fails any
// gate is never repaired (coordinator reading of TQ4, flagged in the
// implementation report).
// Harness follows test-fwave-f7-f18-2026-11-27.mjs (canned Gemini
// drafts in sequence, ESPN schedule stub, FotMob day-bundle stub,
// empty match registry). Fixture dates are the REAL City schedules
// (site.api.espn.com 29 Nov 2026), copied from
// test-result-claims-2026-11-29.mjs; the slot date is TODAY at
// runtime so the live gate's today/yesterday bundles line up.
// Run: node test-mancity-gate-v2-2026-11-29.mjs
import { slotLadder, extractMatchKey, fnv1a } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const TODAY = new Date().toISOString().slice(0, 10);

// ---------- fixtures (REAL City schedules, ESPN 29 Nov 2026) ----------
const ev = (id, date, home, homeId, hg, away, awayId, ag, status = "STATUS_FULL_TIME") => ({
  id: String(id), date, name: `${away} at ${home}`,
  competitions: [{ status: { type: { name: status } }, competitors: [
    { homeAway: "home", team: { id: String(homeId), displayName: home }, score: { value: hg, winner: hg !== null && ag !== null && hg > ag } },
    { homeAway: "away", team: { id: String(awayId), displayName: away }, score: { value: ag, winner: hg !== null && ag !== null && ag > hg } },
  ] }],
});
const CITY_PL = [
  ev(401879233, "2026-11-21T12:30Z", "Manchester City", 382, 1, "Fulham", 370, 1),
  ev(401878757, "2026-11-07T17:30Z", "Nottingham Forest", 393, 3, "Manchester City", 382, 1),
  ev(401879245, "2026-10-31T15:00Z", "Manchester City", 382, 0, "Brighton & Hove Albion", 331, 1),
  ev(401878999, "2026-10-24T15:00Z", "Aston Villa", 362, 2, "Manchester City", 382, 1),
  ev(401879101, "2026-10-17T15:00Z", "Manchester City", 382, 3, "Ipswich Town", 373, 2),
  ev(401879264, "2026-10-11T15:30Z", "Liverpool", 364, 0, "Manchester City", 382, 3),
  ev(401879300, "2026-09-20T15:00Z", "Manchester City", 382, 5, "Sunderland", 366, 3),
  ev(401879301, "2026-09-13T15:00Z", "Manchester United", 360, 0, "Manchester City", 382, 1),
  ev(401879302, "2026-09-05T15:00Z", "Manchester City", 382, 1, "Coventry City", 388, 0),
  ev(401879303, "2026-08-28T15:00Z", "Crystal Palace", 384, 1, "Manchester City", 382, 4),
  ev(401879304, "2026-08-23T15:00Z", "Manchester City", 382, 2, "AFC Bournemouth", 349, 1),
];
const CITY_UCL = [
  ev(401900001, "2026-11-24T20:00Z", "Manchester City", 382, 2, "Napoli", 114, 2),
  ev(401900002, "2026-11-04T20:00Z", "RB Leipzig", 11420, 2, "Manchester City", 382, 3),
  ev(401900003, "2026-10-20T18:45Z", "Manchester City", 382, 5, "AEK Athens", 887, 1),
  ev(401900004, "2026-10-14T18:45Z", "Manchester City", 382, 2, "Paris Saint-Germain", 160, 4),
  ev(401900005, "2026-09-08T18:45Z", "FC Porto", 437, 0, "Manchester City", 382, 2),
];
// FotMob day bundle: Liverpool 0-3 Man City, finished — the live
// gate verifies the corrected 3-0 drafts against it.
const FM_BUNDLE = { leagues: [{ name: "Premier League", matches: [
  { id: 7000001, home: { name: "Liverpool", score: 0 }, away: { name: "Manchester City", score: 3 }, status: { finished: true, started: true } },
] }] };

const CITY_LIV = {
  title: "Liverpool 0-3 Manchester City: Haaland double seals win at Anfield",
  description: "Manchester City beat Liverpool 3-0 at Anfield on 11 October 2026. Erling Haaland scored twice and Phil Foden added a third as City returned to winning ways.",
  link: "https://example.com/city-liv",
  guid: "city-liv-1",
  pubDate: new Date(Date.now() - 10 * 60000).toUTCString(),
  sourceName: "BBC",
  // hash MUST be fnv1a(guid): pickFreshItem re-hashes feed items the
  // same way, and the ladder's re-pick excludes by hash — a
  // hand-written hash never matches, so the same article re-picks.
  hash: fnv1a("city-liv-1"),
  matchKey: null, // set below from the EN title, like the F-18 test
};
CITY_LIV.matchKey = extractMatchKey(CITY_LIV.title, "en");
// Undated variant (test 8): the month error must reach the RC gate,
// and the event-date guard refuses a November claim when the source
// itself dates the event to October — so the source dates nothing.
// Fixture-relative pubDate: the RC gate pins the claimed month to
// the FIXTURE month (October 2026), while the fact check pins "last
// month" to the pubDate's PREVIOUS month — so the item's pubDate
// must sit in the month AFTER the fixture (November), or the
// corrected "October" draft can never pass both gates. A fresh
// (today) pubDate makes October "two months ago" in December and
// older after that, so the draft months alone cannot fix test 8.
// Derived from the real Liverpool–Man City fixture (11 Oct 2026),
// not from today: the test is anchored to that fixture.
const FIXTURE_MS = Date.UTC(2026, 9, 11, 20, 0, 0); // Liverpool 0-3 Man City, 11 Oct 2026
const CITY_LIV_UNDATED = {
  ...CITY_LIV,
  pubDate: new Date(FIXTURE_MS + 35 * 24 * 3600 * 1000).toUTCString(), // 15 Nov 2026: October is "last month"
  description: "Manchester City beat Liverpool 3-0 at Anfield. Erling Haaland scored twice and Phil Foden added a third as City returned to winning ways.",
  link: "https://example.com/city-liv-undated",
  guid: "city-liv-undated-1",
  hash: fnv1a("city-liv-undated-1"),
};
// Bournemouth last met City 23 Aug 2026 — 98 days before the slot,
// outside the 90-day fixture window (test 3: unresolved, no retry).
const CITY_BOU = {
  title: "Bournemouth 1-2 Manchester City: City edge Cherries",
  description: "Manchester City beat Bournemouth 2-1 at the Vitality Stadium on 23 August 2026. The champions held on after a late Bournemouth rally.",
  link: "https://example.com/city-bou",
  guid: "city-bou-1",
  pubDate: new Date(Date.now() - 10 * 60000).toUTCString(),
  sourceName: "BBC",
  hash: fnv1a("city-bou-1"),
  matchKey: extractMatchKey("Bournemouth 1-2 Manchester City", "en"),
};
// Second pick for the cross-pick budget test (test 5): City really
// beat Sunderland 5-3 on 20 Sep 2026.
const CITY_SUN = {
  title: "Manchester City 5-3 Sunderland: eight-goal thriller at the Etihad",
  description: "Manchester City beat Sunderland 5-3 at the Etihad on 20 September 2026 in an eight-goal thriller.",
  link: "https://example.com/city-sun",
  guid: "city-sun-1",
  pubDate: new Date(Date.now() - 20 * 60000).toUTCString(),
  sourceName: "BBC",
  hash: fnv1a("city-sun-1"),
  matchKey: extractMatchKey("Manchester City 5-3 Sunderland", "en"),
};

// ---------- drafts ----------
// Wrong score, right winner (City) — reaches the RC gate; the body is
// a single score clause, so stripping would leave nothing (retry fires).
const BAD_SCORE =
  "مانشستر سيتي يفوز على ليفربول\n\n" +
  "فاز مانشستر سيتي على ليفربول بهدفين لهدف في مباراة قوية سيطر عليها الضيوف منذ البداية.";
const CORRECTED =
  "مانشستر سيتي يفوز على ليفربول\n\n" +
  "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أنفيلد، في مباراة سيطر عليها الضيوف منذ البداية وحتى النهاية.";
const BAD_AGAIN =
  "مانشستر سيتي يفوز على ليفربول\n\n" +
  "فاز مانشستر سيتي على ليفربول بأربعة أهداف دون رد في أنفيلد، في مباراة سيطر عليها الضيوف منذ البداية.";
const BAD_NEW =
  "مانشستر سيتي يفوز على ليفربول\n\n" +
  "فاز مانشستر سيتي على ليفربول بخمسة أهداف دون رد في أنفيلد، في مباراة سيطر عليها الضيوف منذ البداية.";
const FILLER_DRAFT =
  "مانشستر سيتي يفوز على ليفربول\n\n" +
  "في هذا الخبر نقدم لكم تفاصيل المباراة التي فاز فيها مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أنفيلد، وسيطر فيها الضيوف على مجريات اللعب منذ البداية وحتى النهاية.";
const MANAGER_BAD =
  "ماريسكا يقود ليفربول\n\n" +
  "إنزو ماريسكا يقود ليفربول هذا الموسم في الدوري الإنجليزي الممتاز.";
const MANAGER_OK =
  "ماريسكا يقود مانشستر سيتي\n\n" +
  "إنزو ماريسكا يقود مانشستر سيتي هذا الموسم في الدوري الإنجليزي الممتاز.";
const MONTH_BAD =
  "مانشستر سيتي يفوز على ليفربول\n\n" +
  "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في نوفمبر الجاري.";
const MONTH_OK =
  "مانشستر سيتي يفوز على ليفربول\n\n" +
  "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.";
const FORM_BAD =
  "أزمات مانشستر سيتي مع إنزو ماريسكا\n\n" +
  "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات.";
// Same false form claim in a multi-clause body (test 10b): the strip
// succeeds, so the post ships without the form clause.
const FORM_BAD_MULTI =
  "أزمات مانشستر سيتي مع إنزو ماريسكا\n\n" +
  "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات. قدم الفريق أداء قويا في المباراة.";
// Corrected form, window-free: the true counts (2W/2D/3L) with no
// restated window number — the source never states "7", and
// checkSlotFacts grounds every number > 2 in the source.
const FORM_OK =
  "أزمات مانشستر سيتي مع إنزو ماريسكا\n\n" +
  "حقق مانشستر سيتي انتصارين وتعادلين وثلاث هزائم في مبارياته الأخيرة.";
const UNPARSED_BAD =
  "مانشستر سيتي يفوز على ليفربول\n\n" +
  "فاز مانشستر سيتي على ليفربول بثلاثة أهداف وربع.";
const STRIP_BAD =
  "مانشستر سيتي يتألق في أنفيلد\n\n" +
  "فاز مانشستر سيتي على ليفربول بهدفين لهدف. قدم الفريق أداء قويا في المباراة.";
const BOU_BAD =
  "مانشستر سيتي يفوز على بورنموث\n\n" +
  "فاز مانشستر سيتي على بورنموث بهدفين لهدف في مباراة قوية سيطر عليها الضيوف منذ البداية.";
const SUN_BAD =
  "مانشستر سيتي يفوز على سندرلاند\n\n" +
  "فاز مانشستر سيتي على سندرلاند بهدفين دون رد في مباراة قوية سيطر عليها الضيوف منذ البداية.";

// ---------- mocks ----------
function makeKv(entries = {}) {
  const store = new Map(Object.entries(entries));
  return {
    store,
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
  };
}
const registryKv = (page, keys) => makeKv({
  [`kahwa:matches:${page}`]: JSON.stringify(keys.map((m) => ({ m, ts: Date.now() }))),
});
const baseEnv = (kv) => ({
  KAHWA_STATE: kv,
  GEMINI_API_KEY: "test-key",
  LLM_GEMINI_FLASHLITE_MODEL: "gemini-test-model",
  TEXT_ONLY: "true",
});

let geminiDrafts = [];
let geminiCalls = 0;
let stubCfg = { failEspn: false, failFotmob: false };
let feedItems = [CITY_LIV];
const FEED_XML = () =>
  `<rss version="2.0"><channel><title>Test</title>` +
  feedItems.map((it) =>
    `<item><title>${it.title}</title><description>${it.description}</description>` +
    `<link>${it.link}</link><guid>${it.guid}</guid><pubDate>${it.pubDate}</pubDate></item>`).join("") +
  `</channel></rss>`;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("generativelanguage.googleapis.com")) {
    const text = geminiDrafts[Math.min(geminiCalls++, geminiDrafts.length - 1)] || "";
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
  }
  if (u.includes("site.api.espn.com")) {
    if (stubCfg.failEspn) throw new Error("espn down (simulated)");
    const m = u.match(/sports\/soccer\/([^/]+)\/teams\/([^/]+)\/schedule/);
    const key = m ? `${m[1]}:${m[2]}` : "";
    if (key === "eng.1:382") return { ok: true, json: async () => ({ events: CITY_PL }) };
    if (key === "uefa.champions:382") return { ok: true, json: async () => ({ events: CITY_UCL }) };
    return { ok: true, json: async () => ({ events: [] }) };
  }
  if (u.includes("fotmob.com/api/data/matches")) {
    if (stubCfg.failFotmob) throw new Error("fotmob down (simulated)");
    return new Response(JSON.stringify(FM_BUNDLE), { status: 200 });
  }
  if (u.includes("fotmob")) throw new Error("fotmob down (simulated)");
  if (u.includes("rss") || u.includes("bbci.co.uk") || u.includes("theguardian.com") || u.includes("france24")) {
    return new Response(FEED_XML(), { status: 200 });
  }
  return new Response("", { status: 200 });
};

async function runLadder(drafts, item, opts = {}) {
  geminiDrafts = drafts; geminiCalls = 0;
  stubCfg = { failEspn: !!opts.failEspn, failFotmob: !!opts.failFotmob };
  feedItems = opts.feed || [item];
  const r = await slotLadder(baseEnv(registryKv("sports", [])), "sports", TODAY, { ...item }, new Set(), {}, 1);
  return { r, calls: geminiCalls };
}

// ---------- (1) score-mismatch retry repairs the claim ----------
{
  const { r, calls } = await runLadder([BAD_SCORE, CORRECTED], CITY_LIV);
  check("1 retry repairs the score claim: post ships", r.ok === true, JSON.stringify(r));
  check("1 corrected draft is the post", r.ok === true && (r.message || "").includes("بثلاثة أهداف دون رد"), JSON.stringify(r && r.message));
  check("1 matchKey is the known key", r.ok === true && r.matchKey === CITY_LIV.matchKey, JSON.stringify(r && r.matchKey));
  check("1 exactly two LLM calls (draft + retry)", calls === 2, `calls=${calls}`);
}

// ---------- (2) retry still wrong -> Grade C, re-pick, no second retry ----------
{
  const { r, calls } = await runLadder([BAD_SCORE, BAD_AGAIN], CITY_LIV);
  check("2 second failure ships nothing", r.ok === false, JSON.stringify(r));
  check("2 no second retry (calls stay 2)", calls === 2, `calls=${calls}`);
}

// ---------- (3) unresolved (no fixture in 90 days) -> NO retry ----------
{
  const { r, calls } = await runLadder([BOU_BAD], CITY_BOU);
  check("3 unresolved ships nothing", r.ok === false, JSON.stringify(r));
  check("3 no retry without facts (calls stay 1)", calls === 1, `calls=${calls}`);
}

// ---------- (4) nodata (both legs down) -> NO retry ----------
{
  const { r, calls } = await runLadder([BAD_SCORE], CITY_LIV, { failEspn: true, failFotmob: true });
  check("4 nodata ships nothing", r.ok === false, JSON.stringify(r));
  check("4 no retry without facts (calls stay 1)", calls === 1, `calls=${calls}`);
}

// ---------- (5) retry bound across picks: one retry per slot total ----------
{
  const { r, calls } = await runLadder([BAD_SCORE, BAD_AGAIN, SUN_BAD], CITY_LIV, { feed: [CITY_LIV, CITY_SUN] });
  check("5 bound across picks ships nothing", r.ok === false, JSON.stringify(r));
  check("5 exactly three calls (pick1 draft + retry + pick2 draft, no pick2 retry)", calls === 3, `calls=${calls}`);
}

// ---------- (6) retry draft with NEW invented numbers -> full chain catches it ----------
{
  const { r, calls } = await runLadder([BAD_SCORE, BAD_NEW], CITY_LIV);
  check("6 invented-number retry ships nothing", r.ok === false, JSON.stringify(r));
  check("6 no post text on a failed retry", !r.message, JSON.stringify(r && r.message));
  check("6 exactly two calls", calls === 2, `calls=${calls}`);
}

// ---------- (7) manager case (non-detachable) -> retry -> corrected ships ----------
{
  const { r, calls } = await runLadder([MANAGER_BAD, MANAGER_OK], CITY_LIV);
  check("7 manager retry repairs the pairing: post ships", r.ok === true, JSON.stringify(r));
  check("7 corrected draft names the verified club", r.ok === true && (r.message || "").includes("يقود مانشستر سيتي"), JSON.stringify(r && r.message));
  check("7 exactly two calls", calls === 2, `calls=${calls}`);
}

// ---------- (8) Man City caption regression: wrong month -> retry -> corrected ships ----------
// The caption's November error, isolated (right winner, right score):
// the RC gate must catch the month against the October fixture and
// the retry must ship the October-corrected draft. Undated item: the
// event-date guard would refuse November against a dated source
// before the RC gate ever runs.
{
  const { r, calls } = await runLadder([MONTH_BAD, MONTH_OK], CITY_LIV_UNDATED);
  check("8 month-mismatch retry repairs the claim: post ships", r.ok === true, JSON.stringify(r));
  check("8 corrected draft says October", r.ok === true && (r.message || "").includes("أكتوبر الماضي"), JSON.stringify(r && r.message));
  check("8 exactly two calls", calls === 2, `calls=${calls}`);
}

// ---------- (9) repair-leg retry: filler -> repair (bad score) -> retry -> corrected ships ----------
{
  const { r, calls } = await runLadder([FILLER_DRAFT, BAD_SCORE, CORRECTED], CITY_LIV);
  check("9 repair-leg retry repairs the claim: post ships", r.ok === true, JSON.stringify(r));
  check("9 corrected draft is the post", r.ok === true && (r.message || "").includes("بثلاثة أهداف دون رد"), JSON.stringify(r && r.message));
  check("9 exactly three calls (draft + repair + retry)", calls === 3, `calls=${calls}`);
}

// ---------- (10) form mismatch retry -> accept ----------
// W5-F6 Phase 1: a GENERIC form claim never produces facts, so there
// is no retry draft to correct with. FORM_BAD is a single-clause
// body, so the strip is impossible too (the body would empty) — the
// slot grades C, re-picks, and with a single-item feed there is no
// further candidate. The false form claim never ships, and no LLM
// call is spent on a retry that could not be grounded.
{
  const { r, calls } = await runLadder([FORM_BAD, FORM_OK], CITY_LIV);
  check("10 generic single-clause form claim ships nothing", r.ok === false && r.reason === "no-further-candidate", JSON.stringify(r));
  check("10 no post text on a dropped slot", !r.message, JSON.stringify(r && r.message));
  check("10 no retry without facts (calls stay 1)", calls === 1, `calls=${calls}`);
}

// ---------- (10b) generic form clause strips, post ships stripped ----------
// The same false form claim in a multi-clause body: the strip
// succeeds, the ladder re-runs the gates on the stripped text, and
// the post ships WITHOUT the form clause — no retry, no re-pick.
{
  const { r, calls } = await runLadder([FORM_BAD_MULTI], CITY_LIV);
  check("10b strippable generic form claim ships stripped", r.ok === true, JSON.stringify(r));
  check("10b stripped post drops the false count, keeps the clean sentence", r.ok === true && (r.message || "").includes("قدم الفريق أداء قويا") && !(r.message || "").includes("فوزاً واحداً"), JSON.stringify(r && r.message));
  check("10b no retry when the strip succeeds (calls stay 1)", calls === 1, `calls=${calls}`);
}

// ---------- (11) unparsed retry -> accept ----------
{
  const { r, calls } = await runLadder([UNPARSED_BAD, CORRECTED], CITY_LIV);
  check("11 unparsed retry repairs the claim: post ships", r.ok === true, JSON.stringify(r));
  check("11 corrected draft is the post", r.ok === true && (r.message || "").includes("بثلاثة أهداف دون رد"), JSON.stringify(r && r.message));
  check("11 exactly two calls", calls === 2, `calls=${calls}`);
}

// ---------- (12) strip-succeeds -> no retry, ships stripped ----------
{
  const { r, calls } = await runLadder([STRIP_BAD], CITY_LIV);
  check("12 strippable fail ships the stripped draft", r.ok === true, JSON.stringify(r));
  check("12 stripped draft keeps the clean sentence, drops the wrong score", r.ok === true && (r.message || "").includes("قدم الفريق أداء قويا") && !(r.message || "").includes("بهدفين"), JSON.stringify(r && r.message));
  check("12 no retry when the strip succeeds (calls stay 1)", calls === 1, `calls=${calls}`);
}

// ---------- (13) retry draft Grade B (filler) -> NO repair of the retry draft ----------
{
  const { r, calls } = await runLadder([BAD_SCORE, FILLER_DRAFT], CITY_LIV);
  check("13 filler retry ships nothing", r.ok === false, JSON.stringify(r));
  check("13 no repair of the retry draft (calls stay 2)", calls === 2, `calls=${calls}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
