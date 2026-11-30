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
const CITY_LIV_UNDATED = {
  ...CITY_LIV,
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