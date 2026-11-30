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
  check("T1c direction+month fixed, form wrong -> form_count_mismatch", r3.ok === false && r3.reason === "form_count_mismatch", JSON.stringify(r3));
  const r4 = await gate(CITY_H, "حقق فريق مانشستر سيتي ثلاثة انتصارات في آخر سبع مباريات، وفاز بثلاثة أهداف دون رد على ليفربول في أكتوبر الماضي.");
  check("T2 fully corrected caption passes", r4.ok === true && r4.checked === true, JSON.stringify(r4));
}

// ---------- 2. correct claims pass (Opus 2, GPT-6.2 1, T2) ----------
{
  resetCfg();
  const r = await gate("فوز مانشستر سيتي على ليفربول", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر.");
  check("Opus2 correct claim (unmarked month) passes", r.ok === true, JSON.stringify(r));
  const r2 = await gate("فوز مانشستر سيتي على ليفربول", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("Opus2 correct claim (marked month) passes", r2.ok === true, JSON.stringify(r2));
}

// ---------- 3. digit order / home-first (Opus 3, T5) ----------
{
  resetCfg();
  const a = await gate("", "خسر ليفربول أمام مانشستر سيتي بنتيجة 0-3.");
  check("Opus3/T5 home-first digits pass (loser-first 0-3)", a.ok === true, JSON.stringify(a));
  const b = await gate("", "فاز مانشستر سيتي على ليفربول بنتيجة 3-0.");
  check("Opus3 winner-first digits pass (3-0)", b.ok === true, JSON.stringify(b));
  const c = await gate("", "خسر مانشستر سيتي أمام ليفربول بنتيجة 3-0.");
  check("Opus3 inverted digit order fails result_inverted", c.ok === false && c.reason === "result_inverted", JSON.stringify(c));
}

// ---------- 4. Arabic digits + worded scores (Opus 4, T4) ----------
{
  resetCfg();
  const a = await gate("", "فاز مانشستر سيتي على ليفربول ٣-٠.");
  check("Opus4 Arabic-Indic digits ٣-٠ pass", a.ok === true, JSON.stringify(a));
  const b = await gate("", "فاز مانشستر سيتي على ليفربول بهدفين لهدف.");
  check("Opus4 worded 2-1 fails (real 3-0) result_score_mismatch", b.ok === false && b.reason === "result_score_mismatch", JSON.stringify(b));
}

// ---------- 5. draw claims (Opus 5, T9) ----------
{
  resetCfg();
  const a = await gate("تعادل مثير بين سيتي وفولهام", "تعادل مانشستر سيتي مع فولهام بهدف لمثله في نوفمبر الجاري.");
  check("T9 draw 1-1 vs Fulham (21 Nov) passes", a.ok === true, JSON.stringify(a));
  const b = await gate("", "تعادل مانشستر سيتي مع ليفربول بهدف لمثله.");
  check("Opus5 wrong draw fails result_score_mismatch", b.ok === false && b.reason === "result_score_mismatch", JSON.stringify(b));
}

// ---------- 6. two fixtures vs same opponent (Opus 6) ----------
// SYNTHETIC second fixture: a cup tie, Liverpool 1-1 City, 25 Nov
// 2026 — the gate must match the month to the fixture whose SCORE
// matched, not blindly to the newest.
{
  resetCfg();
  stubCfg.schedules["uefa.champions:382"] = [...CITY_UCL, ev(9990003, "2026-11-25T20:00Z", "Liverpool", 364, 1, "Manchester City", 382, 1)];
  installStub();
  const a = await gate("", "تعادل مانشستر سيتي مع ليفربول بهدف لمثله في نوفمبر الجاري.");
  check("Opus6 draw 1-1 matches the NOV fixture (not Oct 0-3)", a.ok === true, JSON.stringify(a));
  const b = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في نوفمبر الجاري.");
  check("Opus6 3-0 claim with NOV month fails (3-0 was OCT)", b.ok === false && b.reason === "result_month_mismatch", JSON.stringify(b));
}

// ---------- 7. fixtures after pubTs ignored (Opus 7) ----------
{
  resetCfg();
  stubCfg.schedules["eng.1:382"] = [...CITY_PL, ev(9990004, "2026-12-15T20:00Z", "Liverpool", 364, 2, "Manchester City", 382, 1)];
  installStub();
  const a = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("Opus7 future fixture ignored, Oct 3-0 verified", a.ok === true, JSON.stringify(a));
}

// ---------- 8. form windows, either/or (Opus 8, T10, GPT-6.2 5) ----------
// League-only last 7 = 3W/1D/3L; all-comp last 7 = 2W/2D/3L.
// League-only last 5 = 1W/1D/3L; all-comp last 5 = 1W/2D/2L.
// League-only last 10 = 6W/1D/3L; all-comp last 10 = 4W/2D/4L.
{
  resetCfg();
  const form = async (body) => gate("أزمات مانشستر سيتي", body);
  check("T10 2 wins/7 passes via all-comp", (await form("حقق مانشستر سيتي فوزين في آخر سبع مباريات.")).ok === true);
  check("T10 3 wins/7 passes via league", (await form("حقق مانشستر سيتي ثلاثة انتصارات في آخر سبع مباريات.")).ok === true);