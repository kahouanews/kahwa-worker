// test-result-claims-2026-11-29.mjs — Man City result-claims gate
// (checkResultClaims) in kahwa-worker/worker.js.
// Momo's order 29 Nov 2026 12:12:59 CET ("نعم، نفذ بوابة النتائج") +
// 12:16:29 CET ("نعم، كملو الزوج").
// Union test list: mancity-comparison.md §7 (Opus 14 + GPT-6.2 12 +
// Fable T1–T10) + §9 addendum (a)–(e).
// Fixtures are the REAL Man City schedules, fetched live from
// site.api.espn.com 29 Nov 2026 (11 PL + 5 UCL events); the only
// synthetic fixtures are labelled SYNTHETIC in the test they serve
// (Opus #6 second fixture, §9 (b) shootout fixture).
// Run: node test-result-claims-2026-11-29.mjs
import {
  checkResultClaims, extractFormClaims, extractManagerClaims,
  stripResultClaims, espnTeamKey, ESPN_TEAM_IDS, gradeSlotDiag,
  arToLatinTeamMap, resultFactsBlock, resultRetryEligible,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// Publication time of the wrong Man City post: 27 Nov 2026 21:35 CET.
const PUB = Date.parse("2026-11-27T20:35:00Z");
const BASE = { slot: "test", date: "2026-11-27", page: "sports" };
const ITEM = { title: "", description: "", pubDate: "2026-11-27T20:35:00Z" };
const gate = (h, b, env = {}) => checkResultClaims(env, h, b, ITEM, PUB, BASE);

// ---------- fetch stub ----------
const realFetch = globalThis.fetch;
let fetchCalls = 0, fetchedUrls = [];
let stubCfg = { espn: "city", schedules: {}, fotmob: {}, failEspn: false, failAll: false };
const ev = (id, date, home, homeId, hg, away, awayId, ag, status = "STATUS_FULL_TIME") => ({
  id: String(id), date, name: `${away} at ${home}`,
  competitions: [{ status: { type: { name: status } }, competitors: [
    { homeAway: "home", team: { id: String(homeId), displayName: home }, score: { value: hg, winner: hg !== null && ag !== null && hg > ag } },
    { homeAway: "away", team: { id: String(awayId), displayName: away }, score: { value: ag, winner: hg !== null && ag !== null && ag > hg } },
  ] }],
});
// REAL City PL schedule, site.api.espn.com 29 Nov 2026 (newest first).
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
// REAL City UCL schedule, site.api.espn.com 29 Nov 2026 (newest first).
const CITY_UCL = [
  ev(401900001, "2026-11-24T20:00Z", "Manchester City", 382, 2, "Napoli", 114, 2),
  ev(401900002, "2026-11-04T20:00Z", "RB Leipzig", 11420, 2, "Manchester City", 382, 3),
  ev(401900003, "2026-10-20T18:45Z", "Manchester City", 382, 5, "AEK Athens", 887, 1),
  ev(401900004, "2026-10-14T18:45Z", "Manchester City", 382, 2, "Paris Saint-Germain", 160, 4),
  ev(401900005, "2026-09-08T18:45Z", "FC Porto", 437, 0, "Manchester City", 382, 2),
];
const FM_LIV_CITY = { leagues: [{ name: "Premier League", matches: [
  { id: 7000001, home: { name: "Liverpool", score: 0 }, away: { name: "Manchester City", score: 3 }, status: { finished: true, started: true } },
] }] };
const FM_LIV_CITY_WRONG = { leagues: [{ name: "Premier League", matches: [
  { id: 7000001, home: { name: "Liverpool", score: 3 }, away: { name: "Manchester City", score: 0 }, status: { finished: true, started: true } },
] }] };
function installStub() {
  fetchCalls = 0; fetchedUrls = [];
  globalThis.fetch = async (url) => {
    fetchCalls++;
    fetchedUrls.push(String(url));
    const u = String(url);
    if (stubCfg.failAll) throw new Error("stub fetch failure (all)");
    if (u.includes("site.api.espn.com")) {
      if (stubCfg.failEspn) throw new Error("stub fetch failure (espn)");
      if (stubCfg.espn === "empty") return { ok: true, json: async () => ({}) };
      const m = u.match(/sports\/soccer\/([^/]+)\/teams\/([^/]+)\/schedule/);
      const key = m ? `${m[1]}:${m[2]}` : "";
      if (stubCfg.schedules[key]) return { ok: true, json: async () => ({ events: stubCfg.schedules[key] }) };
      if (key === "eng.1:382") return { ok: true, json: async () => ({ events: CITY_PL }) };
      if (key === "uefa.champions:382") return { ok: true, json: async () => ({ events: CITY_UCL }) };
      return { ok: true, json: async () => ({ events: [] }) };
    }
    if (u.includes("fotmob.com/api/data/matches?date=")) {
      const d = u.split("date=")[1];
      return { ok: true, json: async () => (stubCfg.fotmob[d] || { leagues: [] }) };
    }
    throw new Error("unexpected fetch url in test: " + url);
  };
}
function restoreFetch() { globalThis.fetch = realFetch; }
function resetCfg() { stubCfg = { espn: "city", schedules: {}, fotmob: {}, failEspn: false, failAll: false }; installStub(); }

// ---------- shared drafts ----------
const CITY_H = "أزمات مانشستر سيتي مع إنزو ماريسكا";
const CITY_B = "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وتلقى هزيمة بثلاثة أهداف دون رد أمام ليفربول في نوفمبر الجاري.";
const N1_H = "يورغن ستراند لارسن يدعم حملة التوعية بالسرطان";
const N1_B = "انضم المهاجم النرويجي يورغن ستراند لارسن إلى مؤسسة بروستات كانسر يو كيه للتوعية بالمرض. جاء ذلك بعد تشخيص إصابة والده أتل فيستر بمرض مميت في نوفمبر الجاري.";

// ---------- 0. table + key sanity (the longest-Latin rule) ----------
{
  const keys = [
    ["Manchester City", "manchester city"], ["Paris Saint-Germain", "paris saint germain"],
    ["Brighton & Hove Albion", "brighton hove albion"], ["FC Internazionale Milano", "internazionale milano"],
    ["al hilal saudi fc", "al hilal saudi"], ["paris saint germain f.c.", "paris saint germain"],
    ["LOSC Lille", "lille"], ["Bayern Munich", "bayern munich"], ["Ajax Amsterdam", "ajax amsterdam"],
    ["TSG Hoffenheim", "tsg hoffenheim"], ["1. FC Köln", "koln"], ["Real Madrid CF", "madrid"],
  ];
  for (const [latin, key] of keys) check(`espnTeamKey ${latin} -> ${key}`, espnTeamKey(latin) === key, espnTeamKey(latin));
  check("table has 130 entries", Object.keys(ESPN_TEAM_IDS).length === 130, String(Object.keys(ESPN_TEAM_IDS).length));
  const m = arToLatinTeamMap();
  for (const [ar, want] of [["مانشستر سيتي", ["eng.1", "382"]], ["الهلال", ["ksa.1", "929"]], ["ليفربول", ["eng.1", "364"]], ["بايرن ميونخ", ["ger.1", "132"]], ["ريال مدريد", ["esp.1", "86"]], ["باريس سان جيرمان", ["fra.1", "160"]], ["ليل", ["fra.1", "166"]]]) {
    const got = ESPN_TEAM_IDS[espnTeamKey(m.get(ar))];
    check(`runtime lookup ${ar} -> ${want}`, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  }
  for (const r of ["result_inverted", "result_score_mismatch", "result_month_mismatch", "form_count_mismatch", "manager_unverified", "result_unresolved", "result_nodata", "unparsed_result_claim"]) {
    check(`gradeSlotDiag ${r} -> C`, gradeSlotDiag({ ok: false, reason: r }) === "C");
  }
  check("stripResultClaims headline claim -> null", stripResultClaims("فاز سيتي على ليفربول 3-0", "نص عادي.", ["فاز سيتي على ليفربول 3-0"]) === null);
  const s = stripResultClaims("عنوان عادي", "فاز مانشستر سيتي على ليفربول 3-0، ونص آخر يبقى.", ["فاز مانشستر سيتي على ليفربول 3-0"]);
  check("stripResultClaims removes the bad body clause", !!s && s.body === "ونص آخر يبقى", JSON.stringify(s));
}

// ---------- 1. the exact Man City caption (Opus 1 / T1) ----------
{
  resetCfg();
  const r = await gate(CITY_H, CITY_B);
  check("Opus1/T1 full caption -> result_inverted", r.ok === false && r.reason === "result_inverted", JSON.stringify(r));
  // Strip-and-rerun: the R1 clause comes out, the (also false) form
  // clause remains for the ladder's re-run, which then fails on it.
  check("T1 full caption strips the R1 clause (form clause remains)", r.stripped !== null && !r.stripped.body.includes("ليفربول") && r.stripped.body.includes("سبع مباريات"), JSON.stringify(r.stripped));
  const r1b = await gate(CITY_H, r.stripped.body);
  check("T1 stripped text then fails on the form claim", r1b.ok === false && r1b.reason === "form_count_mismatch", JSON.stringify(r1b));
  const r2 = await gate(CITY_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وفاز بثلاثة أهداف دون رد على ليفربول في نوفمبر الجاري.");
  check("T1b direction fixed, month wrong -> result_month_mismatch", r2.ok === false && r2.reason === "result_month_mismatch", JSON.stringify(r2));
  const r3 = await gate(CITY_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وفاز بثلاثة أهداف دون رد على ليفربول في أكتوبر الماضي.");