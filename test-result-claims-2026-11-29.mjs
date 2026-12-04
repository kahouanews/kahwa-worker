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
  checkClaimVsFixtures, espnFixturesVs, unparsedNumberIn,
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
  check("table has 141 entries", Object.keys(ESPN_TEAM_IDS).length === 141, String(Object.keys(ESPN_TEAM_IDS).length));
  const m = arToLatinTeamMap();
  for (const [ar, want] of [["مانشستر سيتي", ["eng.1", "382"]], ["الهلال", ["ksa.1", "929"]], ["ليفربول", ["eng.1", "364"]], ["بايرن ميونخ", ["ger.1", "132"]], ["ريال مدريد", ["esp.1", "86"]], ["باريس سان جيرمان", ["fra.1", "160"]], ["ليل", ["fra.1", "166"]]]) {
    const got = ESPN_TEAM_IDS[espnTeamKey(m.get(ar))];
    check(`runtime lookup ${ar} -> ${want}`, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  }
  for (const r of ["result_inverted", "result_score_mismatch", "result_month_mismatch", "form_count_mismatch", "manager_unverified", "result_unresolved", "result_nodata", "unparsed_result_claim", "form_window_partial", "form_scope_narrowed", "form_claim_stripped"]) {
    check(`gradeSlotDiag ${r} -> C`, gradeSlotDiag({ ok: false, reason: r }) === "C");
  }
  check("stripResultClaims headline claim -> null", stripResultClaims("فاز سيتي على ليفربول 3-0", "نص عادي.", ["فاز سيتي على ليفربول 3-0"]) === null);
  const s = stripResultClaims("عنوان عادي", "فاز مانشستر سيتي على ليفربول 3-0، ونص آخر يبقى.", ["فاز مانشستر سيتي على ليفربول 3-0"]);
  // Wave 6 W5-F5: the surviving clause keeps its own terminator — the old
  // expectation ("ونص آخر يبقى", period flattened away) pinned the bug.
  check("stripResultClaims removes the bad body clause", !!s && s.body === "ونص آخر يبقى.", JSON.stringify(s));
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
  // W5-F6 Phase 1: the remaining form claim is generic (scope "all"),
  // so it strips with form_window_partial — the count is never run.
  check("T1 stripped text then fails on the form claim (generic -> partial strip)", r1b.ok === false && r1b.reason === "form_window_partial", JSON.stringify(r1b));
  const r2 = await gate(CITY_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وفاز بثلاثة أهداف دون رد على ليفربول في نوفمبر الجاري.");
  check("T1b direction fixed, month wrong -> result_month_mismatch", r2.ok === false && r2.reason === "result_month_mismatch", JSON.stringify(r2));
  const r3 = await gate(CITY_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وفاز بثلاثة أهداف دون رد على ليفربول في أكتوبر الماضي.");
  check("T1c direction+month fixed, generic form wrong -> form_window_partial", r3.ok === false && r3.reason === "form_window_partial", JSON.stringify(r3));
  // W5-F6 Phase 1: the corrected caption must NAME its scope — "three
  // wins in 7" is true in league scope only (league-only last 7 =
  // 3W/1D/3L; merged = 2W/2D/3L), so the wording carries "في الدوري".
  const r4 = await gate(CITY_H, "حقق فريق مانشستر سيتي ثلاثة انتصارات في آخر سبع مباريات في الدوري، وفاز بثلاثة أهداف دون رد على ليفربول في أكتوبر الماضي.");
  check("T2 fully corrected caption passes (league-scoped form)", r4.ok === true && r4.checked === true, JSON.stringify(r4));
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

// ---------- 8. form windows, one-window-per-scope (W5-F6 Phase 1) ----------
// The old either/or rule is DEAD: a generic claim no longer passes
// when EITHER window matches. Each scope maps to exactly ONE window:
// league_only -> league-only, league_euro -> merged domestic+UCL+UEL
// +UECL, and a generic ("all") claim strips with form_window_partial
// before any count runs. Windows (real fixtures above):
// League-only last 7 = 3W/1D/3L; merged last 7 = 2W/2D/3L.
// League-only last 5 = 1W/1D/3L; merged last 5 = 1W/2D/2L.
// League-only last 10 = 6W/1D/3L; merged last 10 = 4W/2D/4L.
{
  resetCfg();
  const form = async (body) => gate("أزمات مانشستر سيتي", body);
  check("T10 3 wins/7 in the league passes (league_only)", (await form("حقق مانشستر سيتي ثلاثة انتصارات في آخر سبع مباريات في الدوري.")).ok === true);
  check("T10 6 wins/10 in the league passes (league_only)", (await form("حقق مانشستر سيتي ستة انتصارات في آخر عشر مباريات في الدوري.")).ok === true);
  check("T10 1 draw/5 in the league passes (league_only)", (await form("تعادل مانشستر سيتي مرة واحدة في آخر خمس مباريات في الدوري.")).ok === true);
  const bad5 = await form("حقق مانشستر سيتي خمسة انتصارات في آخر عشر مباريات في الدوري.");
  check("T10 5 wins/10 in the league fails (league 6W) -> form_count_mismatch", bad5.ok === false && bad5.reason === "form_count_mismatch", JSON.stringify(bad5));
  // League-only last 10 (newest first): D,L,L,L,W,W,W,W,W,W -> 6W/1D/3L.
  check("T10 league mismatch facts are the TRUE league form", bad5.facts && bad5.facts.kind === "form" && bad5.facts.window === 10 && bad5.facts.wins === 6 && bad5.facts.draws === 1 && bad5.facts.losses === 3 && bad5.facts.sequence === "DLLLWWWWWW" && bad5.facts.as_of === "2026-11-21" && bad5.facts.source === "espn", JSON.stringify(bad5.facts));
  check("T10 league mismatch is retry-eligible", resultRetryEligible(bad5) === true, JSON.stringify(bad5));
  const badD = await form("تعادل مانشستر سيتي ثلاث مرات في آخر خمس مباريات في الدوري.");
  check("GPT6.2-5 3 draws/5 in the league fails (league 1D) -> form_count_mismatch", badD.ok === false && badD.reason === "form_count_mismatch", JSON.stringify(badD));
  // Generic claims strip even when TRUE in the merged window — the
  // merged window is not "all competitions" (no cup leg is fetched),
  // so a generic sentence certifies more than the fetch covers.
  const genTrue = await form("حقق مانشستر سيتي فوزين في آخر سبع مباريات.");
  check("T10 generic 2 wins/7 (true in merged) strips, count never runs", genTrue.ok === false && genTrue.reason === "form_window_partial" && genTrue.facts === null, JSON.stringify(genTrue));
  const genTrue10 = await form("حقق مانشستر سيتي أربعة انتصارات في آخر عشر مباريات.");
  check("T10 generic 4 wins/10 (true in merged) strips", genTrue10.ok === false && genTrue10.reason === "form_window_partial", JSON.stringify(genTrue10));
  const genFalse = await form("حقق مانشستر سيتي خمسة انتصارات في آخر عشر مباريات.");
  check("T10 generic 5 wins/10 (false in both windows) strips, not mismatch", genFalse.ok === false && genFalse.reason === "form_window_partial", JSON.stringify(genFalse));
}

// ---------- 9. ESPN down, FotMob up (Opus 9) ----------
{
  resetCfg();
  stubCfg.failEspn = true;
  stubCfg.fotmob = { "20261010": { leagues: [] }, "20261011": FM_LIV_CITY, "20261012": { leagues: [] } };
  installStub();
  const a = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في 11 أكتوبر.");
  check("Opus9 ESPN down, FotMob verifies 3-0", a.ok === true && a.source === "fotmob", JSON.stringify(a));
  const b = await gate(CITY_H, "تلقى مانشستر سيتي هزيمة بثلاثة أهداف دون رد أمام ليفربول في 11 أكتوبر.");
  check("Opus9 ESPN down, FotMob catches the inversion", b.ok === false && b.reason === "result_inverted" && b.source === undefined, JSON.stringify(b));
}

// ---------- 10. both down (Opus 10, GPT-6.2 11, T7) ----------
{
  resetCfg();
  stubCfg.failAll = true; installStub();
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("T7/Opus10 both down -> result_nodata (drop-and-advance)", r.ok === false && r.reason === "result_nodata", JSON.stringify(r));
}

// ---------- 11. team not found -> clause stripped (Opus 11) ----------
{
  resetCfg();
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي، وفاز مانشستر سيتي على ريال مدريد بهدفين دون رد.");
  check("Opus11 unresolvable clause -> result_unresolved", r.ok === false && r.reason === "result_unresolved", JSON.stringify(r));
  check("Opus11 stripped body keeps only the good clause", !!r.stripped && r.stripped.body.includes("ليفربول") && !r.stripped.body.includes("ريال مدريد"), JSON.stringify(r.stripped));
  const r2 = await gate("", r.stripped.body);
  check("Opus11 stripped text passes the gate", r2.ok === true, JSON.stringify(r2));
}

// ---------- 12. manager (Opus 12, R5) ----------
{
  resetCfg();
  const bad = await gate("أزمات ليفربول مع إنزو ماريسكا", "يواجه الفريق تحديات كبيرة هذا الموسم.");
  check("Opus12 Maresca+Liverpool -> manager_unverified", bad.ok === false && bad.reason === "manager_unverified", JSON.stringify(bad));
  check("Opus12 name stripped from headline", !!bad.stripped && bad.stripped.headline === "أزمات ليفربول", JSON.stringify(bad.stripped));
  const good = await gate("أزمات مانشستر سيتي مع إنزو ماريسكا", "يواجه الفريق تحديات كبيرة هذا الموسم.");
  check("R5 Maresca+City verified (Jenny live 29 Jun 2026)", good.ok === true && good.checked === true, JSON.stringify(good));
  const unknown = await gate("أزمات ليفربول مع المدرب الجديد", "يواجه الفريق تحديات كبيرة هذا الموسم.");
  check("R5 unknown manager out of scope (pass)", unknown.ok === true, JSON.stringify(unknown));
}

// ---------- 13. N1 + claim-free prose (Opus 13/14, T8, GPT-6.2 12) ----------
{
  resetCfg();
  const n1 = await gate(N1_H, N1_B);
  check("Opus13 N1 diagnosis caption passes the gate untouched", n1.ok === true && n1.checked === false, JSON.stringify(n1));
  const free = await gate("اجتماع طارئ في الاتحاد الأوروبي", "يناقش الاتحاد الأوروبي اليوم ملف الهجرة في اجتماع طارئ في بروكسل.");
  check("T8/Opus14 claim-free prose -> no_claims", free.ok === true && free.checked === false && free.source === "no-claims", JSON.stringify(free));
}

// ---------- 14. wrong score / wrong month (GPT-6.2 3/4, T3) ----------
{
  resetCfg();
  const s = await gate("", "فاز مانشستر سيتي على ليفربول بهدفين دون رد.");
  check("GPT6.2-3 wrong score 2-0 (real 3-0)", s.ok === false && s.reason === "result_score_mismatch", JSON.stringify(s));
  const m = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في نوفمبر الجاري.");
  check("T3/GPT6.2-4 right result, wrong month", m.ok === false && m.reason === "result_month_mismatch", JSON.stringify(m));
}

// ---------- 15. incomplete form window (GPT-6.2 6) ----------
// W5-F6 Phase 1: the scope gate fires before any window is computed,
// so a GENERIC claim with an impossible window still strips
// (form_window_partial); only a SCOPED claim fails closed with
// result_unresolved when its window does not exist.
// W5-F6 Phase 2 (trio unanimous): a SCOPED claim whose window is
// impossible as claimed comes back as form_window_impossible with
// the TRUE form over the matches that exist (facts window = the
// available count), and it is retry-eligible — one re-pick with the
// corrected facts.
{
  resetCfg();
  const r = await gate("أزمات مانشستر سيتي", "حقق مانشستر سيتي خمسة انتصارات في آخر 20 مباراة.");
  check("GPT6.2-6 generic window 20 > 16 FT matches strips (scope gate first)", r.ok === false && r.reason === "form_window_partial", JSON.stringify(r));
  const s = await gate("أزمات مانشستر سيتي", "حقق مانشستر سيتي خمسة انتصارات في آخر 20 مباراة في الدوري.");
  check("GPT6.2-6 league-scoped window 20 > 11 PL matches -> form_window_impossible", s.ok === false && s.reason === "form_window_impossible", JSON.stringify(s));
  check("GPT6.2-6 impossible facts carry the true form over 11 matches", s.facts && s.facts.window === 11 && s.facts.wins === 7 && s.facts.draws === 1 && s.facts.losses === 3, JSON.stringify(s.facts));
}

// ---------- 16. postponed / live fixture (GPT-6.2 7) ----------
{
  resetCfg();
  stubCfg.schedules["eng.1:382"] = [ev(9990005, "2026-11-27T15:00Z", "Liverpool", 364, null, "Manchester City", 382, null, "STATUS_SCHEDULED")];
  installStub();
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في نوفمبر الجاري.");
  check("GPT6.2-7 scheduled (not FT) fixture -> result_unresolved", r.ok === false && r.reason === "result_unresolved", JSON.stringify(r));
}

// ---------- 17. ESPN/FotMob disagreement (GPT-6.2 9) ----------
{
  resetCfg();
  stubCfg.fotmob = { "20261011": FM_LIV_CITY_WRONG };
  installStub();
  const before = fetchCalls;
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("GPT6.2-9 ESPN primary wins over conflicting FotMob", r.ok === true && r.source === "espn", JSON.stringify(r));
  check("GPT6.2-9 FotMob never fetched when ESPN resolves", !fetchedUrls.slice(before).some((u) => u.includes("fotmob.com")), fetchedUrls.slice(before).join(","));
}

// ---------- 18. empty / partial response (GPT-6.2 10) ----------
{
  resetCfg();
  stubCfg.espn = "empty"; installStub();
  const e = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("GPT6.2-10 empty schedule payload -> result_nodata", e.ok === false && e.reason === "result_nodata", JSON.stringify(e));
  resetCfg();
  stubCfg.schedules["eng.1:382"] = CITY_PL.map((e) => e.id === "401879264" ? ev(9990006, "2026-10-11T15:30Z", "Liverpool", 364, null, "Manchester City", 382, null) : e);
  installStub();
  const p = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("GPT6.2-10 partial event (no scores) -> result_unresolved", p.ok === false && p.reason === "result_unresolved", JSON.stringify(p));
}

// ---------- 19. opponent not in last 90 days (T6) ----------
{
  resetCfg();
  const r = await gate("", "فاز مانشستر سيتي على بورنموث بهدفين لهدف في أغسطس.");
  check("T6 Bournemouth 23 Aug is 96 days out -> result_unresolved", r.ok === false && r.reason === "result_unresolved", JSON.stringify(r));
}

// ---------- 20. Opus-2 (a) unparsed number ----------
{
  resetCfg();
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف وربع.");
  check("(a) unparseable number -> unparsed_result_claim", r.ok === false && r.reason === "unparsed_result_claim", JSON.stringify(r));
}

// ---------- 21. Opus-2 (b) penalties + extra time ----------
// SYNTHETIC shootout fixture: City 1-1 Real Madrid (UCL), 28 Oct 2026.
{
  resetCfg();
  stubCfg.schedules["uefa.champions:382"] = [...CITY_UCL, ev(9990007, "2026-10-28T20:00Z", "Manchester City", 382, 1, "Real Madrid", 86, 1)];
  installStub();
  const a = await gate("", "فاز مانشستر سيتي على ريال مدريد بركلات الترجيح 4-2 بعد تعادل بهدف لمثله.");
  check("(b) shootout win on a 1-1 FT passes (tally unverified)", a.ok === true && a.shootout_tally_unverified === true, JSON.stringify(a));
  const b = await gate("", "فاز مانشستر سيتي على ليفربول بركلات الترجيح 4-2.");
  check("(b) shootout claim on a 3-0 FT fails (no pens happened)", b.ok === false && b.reason === "result_score_mismatch", JSON.stringify(b));
  const c = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد بعد التمديد.");
  check("(b) extra-time 3-0 passes (ET score is the FT score)", c.ok === true, JSON.stringify(c));
  const d = await gate("", "فاز مانشستر سيتي على ليفربول بهدفين دون رد بعد التمديد.");
  check("(b) extra-time 2-0 fails", d.ok === false && d.reason === "result_score_mismatch", JSON.stringify(d));
}

// ---------- 22. Opus-2 (c) subject-team-second ----------
{
  resetCfg();
  const a = await gate("", "خسر ليفربول أمام مانشستر سيتي بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("(c) loser-first phrasing resolves the winner", a.ok === true, JSON.stringify(a));
  const b = await gate("", "خسر مانشستر سيتي أمام ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("(c) inverted loser-first fails result_inverted", b.ok === false && b.reason === "result_inverted", JSON.stringify(b));
}

// ---------- 23. Opus-2 (d) without a win in N ----------
// W5-F6 Phase 1: the claims must name their scope — "no win in 3"
// is true in league scope (D,L,L) and the 7-game claim is false in
// league scope (3 wins), so both carry "في الدوري"; a generic
// wording would strip with form_window_partial instead.
{
  resetCfg();
  const a = await gate("أزمات مانشستر سيتي", "لم يحقق مانشستر سيتي أي فوز في آخر ثلاث مباريات في الدوري.");
  check("(d) no win in 3 in the league (true: D,L,L) passes", a.ok === true, JSON.stringify(a));
  const b = await gate("أزمات مانشستر سيتي", "لم يحقق مانشستر سيتي أي فوز في آخر سبع مباريات في الدوري.");
  check("(d) no win in 7 in the league (false: 3 wins) fails", b.ok === false && b.reason === "form_count_mismatch", JSON.stringify(b));
}

// ---------- 24. Opus-2 (e) unknown team alias ----------
{
  resetCfg();
  const r = await gate("ليفربول يفوز 3-0", "قدم الفريق أداء رائعا في المباراة.");
  check("(e) one-team digit claim, opponent unidentifiable -> result_unresolved", r.ok === false && r.reason === "result_unresolved", JSON.stringify(r));
}

// ---------- 25. bare goal-count claims (teamGoals) ----------
{
  resetCfg();
  const a = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف سجلها هالاند ومرموش ودوكو.");
  check("teamGoals 3 for City (real 3) passes", a.ok === true, JSON.stringify(a));
  const b = await gate("", "فاز مانشستر سيتي على ليفربول بهدفين سجلهما هالاند ومرموش.");
  check("teamGoals 2 for City (real 3) fails", b.ok === false && b.reason === "result_score_mismatch", JSON.stringify(b));
}

// ---------- 26. extractors, direct ----------
{
  const f = extractFormClaims(CITY_H, CITY_B);
  check("extractFormClaims ManCity caption: wins=1/7 scope=all", f.length === 1 && f[0].outcome === "wins" && f[0].count === 1 && f[0].window === 7 && f[0].scope === "all", JSON.stringify(f));
  const m = extractManagerClaims(CITY_H, CITY_B);
  check("extractManagerClaims ManCity caption: Maresca+City", m.length === 1 && m[0].manager === "إنزو ماريسكا" && m[0].teamId === "مانشستر سيتي", JSON.stringify(m));
}

// ---------- 27. v2 structured facts (TQ1) ----------
// Score facts are the subject-perspective fixture: City were AWAY
// at Liverpool, 11 Oct 2026, won 3-0, ESPN event 401879264.
// Form facts ride on the SAME array espnFormOf counted
// (allComp || leagueOnly): last 7 before PUB across PL+UCL are
// Napoli D, Fulham D, Forest L, Leipzig W, Brighton L, Villa L,
// Ipswich W -> 2W/2D/3L, sequence "DDLWLLW", as_of 2026-11-24.
{
  resetCfg();
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بهدفين دون رد في أكتوبر الماضي.");
  check("v2 score mismatch carries facts", r.ok === false && r.reason === "result_score_mismatch" && r.facts && r.facts.kind === "score", JSON.stringify(r));
  check("v2 score facts values", r.facts && r.facts.team === "مانشستر سيتي" && r.facts.opponent === "ليفربول" && r.facts.fixture_date === "2026-10-11" && r.facts.venue === "away" && r.facts.score_for === 3 && r.facts.score_against === 0 && r.facts.winner === "مانشستر سيتي" && r.facts.source === "espn" && r.facts.source_event_id === "401879264" && typeof r.facts.claimed_raw === "string" && r.facts.claimed_raw.length > 0, JSON.stringify(r.facts));
  check("v2 score mismatch is retry-eligible", resultRetryEligible(r) === true, JSON.stringify(r));
  const block = resultFactsBlock(r.facts);
  check("v2 score facts block text", typeof block === "string" && block.includes("فاز مانشستر سيتي على ليفربول بنتيجة 3-0") && block.includes("11 أكتوبر 2026") && block.includes("استخدم هذه الحقائق لتصحيح الخبر"), block);
}
{
  resetCfg();
  // Form-only draft: the full CITY_B caption also carries an inverted
  // score clause, which the gate rejects (with score facts) before it
  // ever reaches the form loop. W5-F6 Phase 1: the form claim is
  // generic ("1 win in 7", scope "all"), so the gate strips it with
  // form_window_partial — the count is never run, no facts are
  // produced, and the claim is NOT retry-eligible. The strip is
  // impossible here (the single-clause body would empty), so
  // stripped is null and the slot ladder re-picks — that is the
  // existing stripResultClaims rule, not a re-pick of the claim.
  const r = await gate(CITY_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات.");
  check("v2 generic form claim strips (form_window_partial)", r.ok === false && r.reason === "form_window_partial", JSON.stringify(r));
  check("v2 stripped form claim carries no facts", r.facts === null, JSON.stringify(r.facts));
  check("v2 stripped form claim is not retry-eligible", resultRetryEligible(r) === false, JSON.stringify(r));
  check("v2 single-clause strip is impossible (stripped null)", r.stripped === null, JSON.stringify(r.stripped));
}
{
  resetCfg();
  const r = await gate("", "فاز مانشستر سيتي على بورنموث بهدفين لهدف في أغسطس.");
  check("v2 unresolved carries facts null + not eligible", r.ok === false && r.reason === "result_unresolved" && r.facts === null && resultRetryEligible(r) === false, JSON.stringify(r));
}
{
  resetCfg();
  stubCfg.failAll = true; installStub();
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد.");
  check("v2 nodata carries facts null + not eligible", r.ok === false && r.reason === "result_nodata" && r.facts === null && resultRetryEligible(r) === false, JSON.stringify(r));
}
{
  resetCfg();
  const r = await gate("", "إنزو ماريسكا يقود ليفربول هذا الموسم.");
  check("v2 manager_unverified carries facts", r.ok === false && r.reason === "manager_unverified" && r.facts && r.facts.kind === "manager" && r.facts.manager === "إنزو ماريسكا" && r.facts.team === "مانشستر سيتي" && r.facts.claimed_team === "ليفربول" && r.facts.source === "verified-table", JSON.stringify(r));
  check("v2 manager_unverified is retry-eligible", resultRetryEligible(r) === true, JSON.stringify(r));
  const block = resultFactsBlock(r.facts);
  check("v2 manager facts block text", typeof block === "string" && block.includes("إنزو ماريسكا هو مدرب مانشستر سيتي، وليس مدرب ليفربول"), block);
}
{
  resetCfg();
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف وربع.");
  check("v2 unparsed claim carries score facts (TQ3)", r.ok === false && r.reason === "unparsed_result_claim" && r.facts && r.facts.kind === "score" && r.facts.score_for === 3 && resultRetryEligible(r) === true, JSON.stringify(r));
}


// ---------- w70-F01: ESPN displayName aliases ----------
{
  const aliases = [
    ["TSG Hoffenheim", "tsg hoffenheim", "hoffenheim", ["ger.1", "7911"]],
    ["Hamburg SV", "hamburg sv", "hamburger sv", ["ger.1", "127"]],
    ["Mainz", "mainz", "fsv mainz 05", ["ger.1", "2950"]],
    ["Internazionale", "internazionale", "internazionale milano", ["ita.1", "110"]],
    ["Lyon", "lyon", "olympique lyonnais", ["fra.1", "167"]],
    ["Marseille", "marseille", "olympique marseille", ["fra.1", "176"]],
    ["Nice", "nice", "ogc nice", ["fra.1", "2502"]],
    ["Racing Club", "racing", "racing avellaneda", ["arg.1", "15"]],
    ["San Lorenzo", "san lorenzo", "san lorenzo almagro", ["arg.1", "18"]],
    ["Sporting CP", "sporting cp", "sporting lisbon", ["por.1", "2250"]],
    ["Benfica", "benfica", "sl benfica", ["por.1", "1929"]],
  ];
  for (const [display, alias, canon, want] of aliases) {
    check(`w70-F01 alias ${display} -> ${alias}`, espnTeamKey(display) === alias && JSON.stringify(ESPN_TEAM_IDS[alias]) === JSON.stringify(want), espnTeamKey(display));
    check(`w70-F01 alias ${alias} pairs with ${canon}`, JSON.stringify(ESPN_TEAM_IDS[alias]) === JSON.stringify(ESPN_TEAM_IDS[canon]), JSON.stringify(ESPN_TEAM_IDS[alias]));
  }
  // Lyon vs Nice, 2026-10-18 (real FT fixture): resolvable in BOTH
  // directions now. The oppKeys here are the REAL caller shape —
  // verifyScoreClaim passes espnTeamKey(longest Latin), i.e. the
  // canonical keys "ogc nice" / "olympique lyonnais" — while the event
  // carries ESPN's displayNames ("Nice" / "Lyon"). The id comparison
  // is what resolves them; the raw key comparison returned 0 both ways.
  const lyonNice = [{ id: "lyon-nice-2026-10-18", dateMs: Date.parse("2026-10-18T18:45:00Z"), homeId: "167", awayId: "2502", homeGoals: 2, awayGoals: 1, homeName: "Lyon", awayName: "Nice", finished: true }];
  const pubTs = Date.parse("2026-11-30T17:00:00Z");
  check("w70-F01 Lyon-as-subject finds Nice", espnFixturesVs(lyonNice, "167", "ogc nice", pubTs).length === 1, JSON.stringify(espnFixturesVs(lyonNice, "167", "ogc nice", pubTs)));
  check("w70-F01 Nice-as-subject finds Lyon", espnFixturesVs(lyonNice, "2502", "olympique lyonnais", pubTs).length === 1, JSON.stringify(espnFixturesVs(lyonNice, "2502", "olympique lyonnais", pubTs)));
}


// ---------- w71-F01: winner check uses the month-matching fixture ----------
{
  const claim = { clause: "فاز مانشستر سيتي على مانشستر يونايتد 2-1 في أكتوبر", firstId: "مانشستر سيتي", pair: ["مانشستر سيتي", "مانشستر يونايتد"], score: { a: 2, b: 1 }, oriented: false };
  const fixtures = [
    { dateMs: Date.parse("2026-11-15T12:00:00Z"), firstGoals: 1, otherGoals: 2 },
    { dateMs: Date.parse("2026-10-04T12:00:00Z"), firstGoals: 2, otherGoals: 1 },
  ];
  const r = checkClaimVsFixtures(claim, fixtures, { month: 10, day: null }, false, "espn");
  check("w71-F01 October claim judged on the October fixture", r.ok === true, JSON.stringify(r));
  // Control: no month given — the newest fixture still decides (unchanged).
  const r2 = checkClaimVsFixtures(claim, fixtures, null, false, "espn");
  check("w71-F01 no-month control still judges the newest", r2.ok !== true && r2.reason === "result_inverted", JSON.stringify(r2));
  // Control: a November claim is judged on the November fixture.
  const claimNov = { clause: "فاز مانشستر يونايتد على مانشستر سيتي 2-1 في نوفمبر", firstId: "مانشستر يونايتد", pair: ["مانشستر يونايتد", "مانشستر سيتي"], score: { a: 2, b: 1 }, oriented: false };
  const fixturesNov = [
    { dateMs: Date.parse("2026-11-15T12:00:00Z"), firstGoals: 2, otherGoals: 1 },
    { dateMs: Date.parse("2026-10-04T12:00:00Z"), firstGoals: 1, otherGoals: 2 },
  ];
  const r3 = checkClaimVsFixtures(claimNov, fixturesNov, { month: 11, day: null }, false, "espn");
  check("w71-F01 November claim judged on the November fixture", r3.ok === true, JSON.stringify(r3));
}


// ---------- w71-F02: shootout premise uses a draw in the claimed month ----------
{
  const claim = { clause: "فاز مانشستر سيتي على مانشستر يونايتد بركلات الترجيح في أكتوبر", firstId: "مانشستر سيتي", pair: ["مانشستر سيتي", "مانشستر يونايتد"], oriented: false };
  const fixtures = [
    { dateMs: Date.parse("2026-11-15T12:00:00Z"), firstGoals: 1, otherGoals: 0 },
    { dateMs: Date.parse("2026-10-04T12:00:00Z"), firstGoals: 1, otherGoals: 1 },
  ];
  const r = checkClaimVsFixtures(claim, fixtures, { month: 10, day: null }, true, "espn");
  check("w71-F02 October shootout judged on the October draw", r.ok === true && r.shootout === true, JSON.stringify(r));
  // Control: no month given — any draw still satisfies the premise.
  const r2 = checkClaimVsFixtures(claim, fixtures, null, true, "espn");
  check("w71-F02 no-month control uses the draw", r2.ok === true && r2.shootout === true, JSON.stringify(r2));
  // Control: no draw at all — the old failure shape is preserved.
  const noDraw = [{ dateMs: Date.parse("2026-11-15T12:00:00Z"), firstGoals: 1, otherGoals: 0 }];
  const r3 = checkClaimVsFixtures(claim, noDraw, { month: 10, day: null }, true, "espn");
  check("w71-F02 no draw anywhere still fails as score mismatch", r3.ok !== true && r3.reason === "result_score_mismatch", JSON.stringify(r3));
  // Control: the only draw is outside the claimed month — month mismatch.
  const wrongMonth = [{ dateMs: Date.parse("2026-11-15T12:00:00Z"), firstGoals: 1, otherGoals: 1 }];
  const r4 = checkClaimVsFixtures(claim, wrongMonth, { month: 10, day: null }, true, "espn");
  check("w71-F02 draw outside the claimed month is a month mismatch", r4.ok !== true && r4.reason === "result_month_mismatch", JSON.stringify(r4));
}


// ---------- w72-F01: fraction words that name a knockout round ----------
{
  check("w72-F01 semi-final name is not a number", unparsedNumberIn("فاز مانشستر سيتي على ليفربول وتأهل إلى نصف النهائي") === null, JSON.stringify(unparsedNumberIn("فاز مانشستر سيتي على ليفربول وتأهل إلى نصف النهائي")));
  check("w72-F01 quarter-final name is not a number", unparsedNumberIn("فاز مانشستر سيتي على ليفربول في ربع النهائي") === null, JSON.stringify(unparsedNumberIn("فاز مانشستر سيتي على ليفربول في ربع النهائي")));
  check("w72-F01 fraction after a goal count is still caught", unparsedNumberIn("فاز مانشستر سيتي على ليفربول بثلاثة أهداف وربع") !== null, JSON.stringify(unparsedNumberIn("فاز مانشستر سيتي على ليفربول بثلاثة أهداف وربع")));
  check("w72-F01 control (no number) stays null", unparsedNumberIn("فاز مانشستر سيتي على ليفربول") === null, JSON.stringify(unparsedNumberIn("فاز مانشستر سيتي على ليفربول")));
  check("w72-F01 prefixed round name stays null", unparsedNumberIn("فاز مانشستر سيتي على ليفربول وتأهل لنصف النهائي") === null, JSON.stringify(unparsedNumberIn("فاز مانشستر سيتي على ليفربول وتأهل لنصف النهائي")));
}


// ---------- w72-F02: one clause, two outcomes — both are verified ----------
{
  const H = "مانشستر سيتي يواصل التألق";
  const oc = (cs) => JSON.stringify(cs.map((f) => [f.outcome, f.count, f.window]));
  const mixed = extractFormClaims(H, "حقق مانشستر سيتي ثلاثة انتصارات وهزيمتين في آخر سبع مباريات");
  check("w72-F02 mixed W3/L2 yields both claims", mixed.length === 2 && mixed[0].teamId === "مانشستر سيتي" && oc(mixed) === JSON.stringify([["wins", 3, 7], ["losses", 2, 7]]), oc(mixed));
  const three = extractFormClaims(H, "حقق مانشستر سيتي انتصارين وتعادلين وثلاث هزائم في آخر سبع مباريات");
  check("w72-F02 three outcomes W2/D2/L3", oc(three) === JSON.stringify([["wins", 2, 7], ["draws", 2, 7], ["losses", 3, 7]]), oc(three));
  const postposed = extractFormClaims(H, "حقق مانشستر سيتي انتصاراً وثلاث هزائم في آخر أربع مباريات");
  check("w72-F02 postposed count does not leak into wins", oc(postposed) === JSON.stringify([["wins", null, 4], ["losses", 3, 4]]), oc(postposed));
  const twice = extractFormClaims(H, "تعادل مانشستر سيتي مرتين في آخر سبع مباريات");
  check("w72-F02 twice is a count of 2", oc(twice) === JSON.stringify([["draws", 2, 7]]), oc(twice));
  const w3l1 = extractFormClaims(H, "حقق مانشستر سيتي ثلاثة انتصارات وهزيمة واحدة في آخر سبع مباريات");
  check("w72-F02 mixed W3/L1", oc(w3l1) === JSON.stringify([["wins", 3, 7], ["losses", 1, 7]]), oc(w3l1));
  const plural = extractFormClaims(H, "تلقى مانشستر سيتي ثلاث هزائم في آخر سبع مباريات");
  check("w72-F02 broken plural losses are read", oc(plural) === JSON.stringify([["losses", 3, 7]]), oc(plural));
  const one = extractFormClaims(H, "حقق مانشستر سيتي فوزاً واحداً في آخر سبع مباريات");
  check("w72-F02 one win", oc(one) === JSON.stringify([["wins", 1, 7]]), oc(one));
}


// ---------- w72-F03: number-less dual/singular windows ----------
{
  const H = "مانشستر سيتي يواصل التألق";
  const oc = (cs) => JSON.stringify(cs.map((f) => [f.outcome, f.count, f.window]));
  check("w72-F03 dual window is wins 2/2", oc(extractFormClaims(H, "فاز مانشستر سيتي في آخر مباراتين")) === JSON.stringify([["wins", 2, 2]]), oc(extractFormClaims(H, "فاز مانشستر سيتي في آخر مباراتين")));
  check("w72-F03 singular window is wins 1/1", oc(extractFormClaims(H, "فاز مانشستر سيتي في آخر مباراة")) === JSON.stringify([["wins", 1, 1]]), oc(extractFormClaims(H, "فاز مانشستر سيتي في آخر مباراة")));
  check("w72-F03 'آخر المباراة' is not a window", oc(extractFormClaims(H, "سجل مانشستر سيتي هدفاً في آخر المباراة")) === JSON.stringify([]), oc(extractFormClaims(H, "سجل مانشستر سيتي هدفاً في آخر المباراة")));
  check("w72-F03 numeral window still works", oc(extractFormClaims(H, "حقق مانشستر سيتي ثلاثة انتصارات في آخر سبع مباريات")) === JSON.stringify([["wins", 3, 7]]), oc(extractFormClaims(H, "حقق مانشستر سيتي ثلاثة انتصارات في آخر سبع مباريات")));
  check("w72-F03 no win verb, no claim invented", oc(extractFormClaims(H, "لم يفز مانشستر سيتي في آخر مباراتين")) === JSON.stringify([]), oc(extractFormClaims(H, "لم يفز مانشستر سيتي في آخر مباراتين")));
}

restoreFetch();
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
