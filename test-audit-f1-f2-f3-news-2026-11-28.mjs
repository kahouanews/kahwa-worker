// test-audit-f1-f2-f3-news-2026-11-28.mjs — audit F1+F2+F3 news-leg guards,
// Momo's order 27 Nov 2026 09:05 CET ("fix everything radically").
// F1: Man City post INVERTED the Liverpool result (20:35Z 27 Nov,
// 122115038163518080): "تلقى هزيمة بثلاثة أهداف دون رد أمام ليفربول"
// — City BEAT Liverpool 3-0 at Anfield (Haaland 65', Doku 68',
// Cherki 78', 19 Nov 2026). F2: Arsenal want Nico Paz "في نوفمبر
// الجاري" (21:35Z, 122115047091518080) — the interest is for the
// SUMMER 2027 window. F3: Paz "سجل هدفين وصنع آخر في فوز فريقه
// (4-1) في دوري أبطال أوروبا في نوفمبر الجاري" (17:36Z,
// 122115013155518080) — Como 4-1 Man Utd was 21 OCTOBER 2026.
// Root causes (proven pre-fix in repro-f1-f2-f3-prefix.mjs, all gates
// passing the wrong drafts): (a) extractScoreClaims needs both teams
// in ONE clause — the F1/F3 drafts split them across clauses (City in
// the headline, Liverpool alone in the score clause; "فريقه" never
// names Como at all) — so claims [] and the FotMob gate never ran;
// checkSlotFacts only checks numbers appear SOMEWHERE in the source
// ("ثلاثة" passes via the source's "3-0"; the margin sense was a
// DOCUMENTED known limit) and NO gate ever checked winner/loser.
// (b) checkBareMonths + the checkSlotFacts date check anchor every
// month to the ARTICLE's pubDate — a November article recalling an
// October match, or a summer-2027 move, passes as "November".
// Fixes: cross-clause pair resolution in extractScoreClaims (worded
// scores only), checkResultDirection + checkEventDate +
// checkTransferWindow (all pure, wired into checkWriterMeaning, so
// the Sports ladder, the News/Haya path and breaking all get them),
// Grade C for all three reasons, LLM_SLOT_PROMPT hardening.
// Run: node test-audit-f1-f2-f3-news-2026-11-28.mjs
import {
  checkResultDirection, checkEventDate, checkTransferWindow,
  checkWriterMeaning, checkSlotFacts, checkBareMonths, gradeSlotDiag,
  extractScoreClaims, checkLiveMatchFacts, postPickedItem, LLM_SLOT_PROMPT,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- shared fixtures: faithful to the live sources ----------
// F1 source: Reuters/AP slump piece, 27 Nov 2026 (City 3-0 WIN at Anfield).
const F1_ITEM = {
  title: "Man City's Maresca stays calm amid slump ahead of Arsenal showdown",
  description: "Manchester City have won just one of their last seven games in all competitions. The run includes a 3-0 win over Liverpool at Anfield, with goals from Erling Haaland, Jeremy Doku and Rayan Cherki. Maresca, appointed in June after Guardiola's departure, said there was no panic.",
  pubDate: "2026-11-27T10:00:00Z",
};
const F1_H = "أزمات مانشستر سيتي مع إنزو ماريسكا";
const F1_B = "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وتلقى هزيمة بثلاثة أهداف دون رد أمام ليفربول في نوفمبر الجاري.";
// F3 source: Athletic DealSheet via Football-Talk / SBOTOP (21 Oct 2026).
const F3_ITEM = {
  title: "Man Utd eye move to sign Como midfielder Nico Paz",
  description: "Manchester United have identified Como midfielder Nico Paz as a serious option to replace Bruno Fernandes if he leaves the club next year. Paz scored twice and provided an assist in Como's 4-1 win over Manchester United on 21 October 2026 in the Champions League.",
  pubDate: "2026-11-27T10:00:00Z",
};
const F3_H = "نيكو باز يلفت أنظار مانشستر يونايتد";
const F3_B = "لفت الأرجنتيني نيكو باز أنظار مانشستر يونايتد بعدما سجل هدفين وصنع آخر في فوز فريقه (4-1) في دوري أبطال أوروبا في نوفمبر الجاري، ليصبح خيارا جديا لخلافة القائد برونو فرنانديز.";
// F2 source: Yardbarker + Romano (summer 2027; finishes the season at Como).
const F2_ITEM = {
  title: "Arsenal ready to go all out for Nico Paz",
  description: "Arsenal have identified Nico Paz as a priority target for the 2027 summer transfer window. Fabrizio Romano: forget about Nico Paz for the January transfer window, he is going to finish the season at Como for sure.",
  pubDate: "2026-11-27T10:00:00Z",
};
const F2_H = "أرسنال يسعى للتعاقد مع نيكو باز";
const F2_B = "يسعى نادي أرسنال للتعاقد مع لاعب وسط كومو نيكو باز في نوفمبر الجاري، ويخاطر مانشستر يونايتد بفقدان فرصة التعاقد معه إذا لم يتأهل إلى دوري أبطال أوروبا.";

// ---------- (1) F1 — scoreline direction ----------
// 1a: the verbatim F1 shape is refused (draft winner Liverpool, source winner City).
check("1a F1: inverted 3-0 refused (result-direction)",
  (() => { const r = checkResultDirection(F1_H, F1_B, F1_ITEM); return !r.ok && (r.bad || []).join(",").includes("direction:"); })(),
  "got=" + JSON.stringify(checkResultDirection(F1_H, F1_B, F1_ITEM)));
// 1b: the correct direction passes (City won 3-0).
const F1_GOOD_B = "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، رغم فوزه بثلاثة أهداف دون رد على ليفربول في نوفمبر الجاري.";
check("1b F1: correct-direction 3-0 passes",
  checkResultDirection(F1_H, F1_GOOD_B, F1_ITEM).ok === true,
  "got=" + JSON.stringify(checkResultDirection(F1_H, F1_GOOD_B, F1_ITEM)));
// 1c: same-clause defeat-worded inversion refused ("خسر ليفربول ... بهدفين نظيفين" vs source Liverpool 2-0 Chelsea).
check("1c F1: same-clause defeat-worded inversion refused",
  (() => {
    const item = { title: "Liverpool beat Chelsea 2-0", description: "Liverpool beat Chelsea 2-0 at Anfield with two second-half goals.", pubDate: "2026-11-27T10:00:00Z" };
    const r = checkResultDirection("ليفربول يخسر", "خسر ليفربول أمام تشيلسي بهدفين نظيفين في الدوري.", item);
    return !r.ok && (r.bad || []).join(",").includes("direction:");
  })(),
  "got=" + JSON.stringify(checkResultDirection("ليفربول يخسر", "خسر ليفربول أمام تشيلسي بهدفين نظيفين في الدوري.", { title: "Liverpool beat Chelsea 2-0", description: "Liverpool beat Chelsea 2-0 at Anfield.", pubDate: "2026-11-27T10:00:00Z" })));
// 1d: same-clause win-worded correct draft passes.
check("1d F1: same-clause win-worded correct draft passes",
  checkResultDirection("ليفربول يفوز", "فاز ليفربول على تشيلسي بهدفين نظيفين في الدوري.",
    { title: "Liverpool beat Chelsea 2-0", description: "Liverpool beat Chelsea 2-0 at Anfield.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
// 1e: digit-pair listing source ("Liverpool 0-3 Man City") refuses the inverted digit draft.
check("1e F1: digit draft vs listing source refused",
  (() => {
    const item = { title: "Liverpool 0-3 Man City", description: "Liverpool 0-3 Manchester City: Haaland, Doku and Cherki score at Anfield.", pubDate: "2026-11-27T10:00:00Z" };
    const r = checkResultDirection(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وتلقى هزيمة 3-0 أمام ليفربول في نوفمبر الجاري.", item);
    return !r.ok && (r.bad || []).join(",").includes("direction:");
  })());
// 1k: digit cross-clause, named team is the SUBJECT ("فاز ليفربول 3-0") — refused when the source says City won.
check("1k F1: digit cross-clause, subject-named, refused",
  (() => {
    const item = { title: "Liverpool 0-3 Man City", description: "Liverpool 0-3 Manchester City: Haaland, Doku and Cherki score at Anfield.", pubDate: "2026-11-27T10:00:00Z" };
    const r = checkResultDirection(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وفاز ليفربول 3-0 في نوفمبر الجاري.", item);
    return !r.ok && (r.bad || []).join(",").includes("direction:");
  })());
// 1l: digit cross-clause, subject-named, passes when the source agrees.
check("1l F1: digit cross-clause, subject-named, passes when source agrees",
  checkResultDirection("ليفربول يفوز", "فاز ليفربول 3-0 على مانشستر سيتي في نوفمبر الجاري.",
    { title: "Liverpool beat Man City 3-0", description: "Liverpool beat Manchester City 3-0 at Anfield.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
// 1m: digit cross-clause with an ambiguous role ("3-0 أمام ليفربول" with no verb) — fail-open.
check("1m F1: digit cross-clause, no verb -> fail-open",
  checkResultDirection(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، 3-0 أمام ليفربول في نوفمبر الجاري.",
    { title: "Liverpool 0-3 Man City", description: "Liverpool 0-3 Manchester City.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
check("1f F1: digit draft passes when the source really says Liverpool won",
  checkResultDirection(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وتلقى هزيمة 3-0 أمام ليفربول في نوفمبر الجاري.",
    { title: "Liverpool beat Man City 3-0", description: "Liverpool beat Manchester City 3-0 at Anfield.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
// 1g: a draw has no direction — passes (fail-open by design).
check("1g F1: draw claim has no direction to invert",
  checkResultDirection("تعادل سلبي", "تعادل ليفربول مع مانشستر سيتي دون أهداف في الدوري.",
    { title: "Liverpool 0-0 Man City", description: "Liverpool 0-0 Manchester City at Anfield.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
// 1h: source states no score at all — fail-open (the FotMob gate is the backstop).
check("1h F1: source with no score -> fail-open",
  checkResultDirection(F1_H, F1_B, { title: "Man City slump continues", description: "Manchester City have won just one of their last seven games.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
// 1i: Arabic source, same inversion — refused.
check("1i F1: Arabic source inversion refused",
  (() => {
    const item = { title: "مانشستر سيتي يفوز على ليفربول", description: "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أنفيلد.", pubDate: "2026-11-27T10:00:00Z" };
    const r = checkResultDirection(F1_H, F1_B, item);
    return !r.ok && (r.bad || []).join(",").includes("direction:");
  })());
// 1j: "lost 3-0 to" source pattern refuses the inversion.
check("1j F1: 'lost 3-0 to' source pattern refused",
  (() => {
    const item = { title: "Liverpool slump", description: "Liverpool lost 3-0 to Manchester City at Anfield on Wednesday.", pubDate: "2026-11-27T10:00:00Z" };
    const r = checkResultDirection(F1_H, F1_B, item);
    return !r.ok && (r.bad || []).join(",").includes("direction:");
  })());

// ---------- (2) cross-clause extraction (the FotMob gate's blind spot) ----------
// 2a: F1's claim is now extracted (pair + winner Liverpool + 3-0, oriented).
check("2a F1: cross-clause claim extracted (pair, winner, score)",
  (() => {
    const c = extractScoreClaims(F1_H, F1_B);
    return c.length === 1 && c[0].pair.join("|") === "ليفربول|مانشستر سيتي" && c[0].firstId === "ليفربول" && c[0].score.a === 3 && c[0].score.b === 0 && c[0].oriented === true;
  })(),
  "got=" + JSON.stringify(extractScoreClaims(F1_H, F1_B)));
// 2b: correct-direction control extracts the winner as firstId (City).
check("2b F1-good: cross-clause claim orients to City",
  (() => {
    const c = extractScoreClaims(F1_H, F1_GOOD_B);
    return c.length === 1 && c[0].firstId === "مانشستر سيتي" && c[0].score.a === 3 && c[0].score.b === 0;
  })(),
  "got=" + JSON.stringify(extractScoreClaims(F1_H, F1_GOOD_B)));
// 2c: digit pairs are NOT resolved cross-clause (ambiguous conventions) — the pure direction guard covers them instead.
check("2c digit cross-clause stays unresolved (fail-open, by design)",
  extractScoreClaims(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وتلقى هزيمة 3-0 أمام ليفربول في نوفمبر الجاري.").length === 0);
// 2d: a roundup naming 4+ teams never resolves a pair (would be a guess).
check("2d roundup (4 teams) stays unresolved",
  (() => {
    const c = extractScoreClaims("نتائج الأمس", "فاز ليفربول على تشيلسي، وتلقى هزيمة بثلاثة أهداف دون رد أمام ليفربول، وفاز أرسنال على توتنهام.");
    return c.every((x) => x.clause.includes("تشيلسي") || x.clause.includes("توتنهام"));
  })(),
  "got=" + JSON.stringify(extractScoreClaims("نتائج الأمس", "فاز ليفربول على تشيلسي، وتلقى هزيمة بثلاثة أهداف دون رد أمام ليفربول، وفاز أرسنال على توتنهام.")));
// 2e: a clause with both win and defeat verbs stays unresolved (ambiguous).
check("2e both-verbs clause stays unresolved",
  extractScoreClaims(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وفاز وخسر بثلاثة أهداف دون رد أمام ليفربول في نوفمبر الجاري.").length === 0);
// 2f: a worded score with NO verb stays unresolved.
check("2f no-verb worded clause stays unresolved",
  extractScoreClaims(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، بثلاثة أهداف دون رد أمام ليفربول في نوفمبر الجاري.").length === 0);
// 2g: same-clause behaviour unchanged (win-worded, digit win/defeat).
check("2g same-clause claims unchanged",
  (() => {
    const w = extractScoreClaims("ليفربول يفوز", "فاز ليفربول على تشيلسي بهدفين نظيفين في الدوري.");
    const d = extractScoreClaims("تشيلسي يخسر", "خسر تشيلسي أمام ليفربول 0-2 في الدوري.");
    return w.length === 1 && w[0].firstId === "ليفربول" && w[0].score.a === 2 && w[0].score.b === 0
      && d.length === 1 && d[0].firstId === "تشيلسي" && d[0].score.a === 0 && d[0].score.b === 2;
  })());

// ---------- (3) FotMob gate now sees the F1 claim ----------
// FotMob stub (same shape as test-live-score-gates-2026-11-25.mjs).
const realFetch = globalThis.fetch;
let stubCfg = { bundle: { leagues: [] }, bundleY: { leagues: [] } };
function installStub() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/api/data/matches?date=20261127")) return { ok: true, json: async () => stubCfg.bundle };
    if (u.includes("/api/data/matches?date=20261126")) return { ok: true, json: async () => stubCfg.bundleY };
    if (u.includes("/api/data/matches?date=20261128")) return { ok: true, json: async () => stubCfg.bundle };
    if (u.includes("/api/data/matchDetails?matchId=")) return { ok: false, json: async () => ({}) };
    throw new Error("unexpected fetch url in test: " + u);
  };
}
const UCL = (matches) => ({ leagues: [{ name: "Premier League", matches }] });
const POST_TIME = Date.parse("2026-11-27T20:35:00Z");
installStub();
{
  // 3a: match finished TODAY (27 Nov) in the bundle: inverted draft -> live-score fail.
  stubCfg.bundle = UCL([{ id: 6106500, home: { name: "Liverpool", score: 0 }, away: { name: "Manchester City", score: 3 }, status: { finished: true, started: true } }]);
  stubCfg.bundleY = { leagues: [] };
  const r = await checkLiveMatchFacts({}, F1_H, F1_B, F1_ITEM, POST_TIME, {});
  check("3a F1: FotMob gate refuses the inverted 3-0 (live-score)",
    !r.ok && r.reason === "live-score", "got=" + JSON.stringify(r));
}
{
  // 3b: same bundle, correct-direction draft -> passes.
  stubCfg.bundle = UCL([{ id: 6106500, home: { name: "Liverpool", score: 0 }, away: { name: "Manchester City", score: 3 }, status: { finished: true, started: true } }]);
  const r = await checkLiveMatchFacts({}, F1_H, F1_GOOD_B, F1_ITEM, POST_TIME, {});
  check("3b F1-good: FotMob gate passes the correct 3-0", r.ok === true, "got=" + JSON.stringify(r));
}
{
  // 3c: the REAL 27 Nov position — the 19 Nov match is out of the
  // today+yesterday window, so the gate fails CLOSED (fixture-pairing).
  stubCfg.bundle = { leagues: [] };
  stubCfg.bundleY = { leagues: [] };
  const r = await checkLiveMatchFacts({}, F1_H, F1_B, F1_ITEM, POST_TIME, {});
  check("3c F1: out-of-window match fails closed (fixture-pairing)",
    !r.ok && r.reason === "fixture-pairing", "got=" + JSON.stringify(r));
}
{
  // 3d: digit cross-clause draft is invisible to the FotMob gate
  // (claims []) — the pure direction guard is its only cover (see 1e).
  stubCfg.bundle = UCL([{ id: 6106500, home: { name: "Liverpool", score: 0 }, away: { name: "Manchester City", score: 3 }, status: { finished: true, started: true } }]);
  const r = await checkLiveMatchFacts({}, F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وتلقى هزيمة 3-0 أمام ليفربول في نوفمبر الجاري.", F1_ITEM, POST_TIME, {});
  check("3d digit cross-clause: live gate blind by design (checked:false)",
    r.ok === true && r.checked === false, "got=" + JSON.stringify(r));
}
globalThis.fetch = realFetch;

// ---------- (4) F3 — event date ----------
// 4a: verbatim F3 shape refused (draft month 11 vs source 21 October).
check("4a F3: October match dated November refused (event-date)",
  (() => { const r = checkEventDate(F3_H, F3_B, F3_ITEM); return !r.ok && (r.bad || []).join(",").includes("event-date:11vs10"); })(),
  "got=" + JSON.stringify(checkEventDate(F3_H, F3_B, F3_ITEM)));
// 4b: the corrected month passes ("في أكتوبر الماضي").
const F3_GOOD_B = "لفت الأرجنتيني نيكو باز أنظار مانشستر يونايتد بعدما سجل هدفين وصنع آخر في فوز فريقه (4-1) في دوري أبطال أوروبا في أكتوبر الماضي، ليصبح خيارا جديا لخلافة القائد برونو فرنانديز.";
check("4b F3-good: 'في أكتوبر الماضي' passes",
  checkEventDate(F3_H, F3_GOOD_B, F3_ITEM).ok === true,
  "got=" + JSON.stringify(checkEventDate(F3_H, F3_GOOD_B, F3_ITEM)));
// 4c: day+month draft claim against the October source is refused even when the day equals the pub day.
check("4c F3: day+month '27 نوفمبر' vs source 21 October refused",
  (() => {
    const b = "لفت الأرجنتيني نيكو باز أنظار مانشستر يونايتد بعدما سجل هدفين وصنع آخر في فوز فريقه (4-1) في دوري أبطال أوروبا في 27 نوفمبر، ليصبح خيارا جديا لخلافة القائد برونو فرنانديز.";
    const r = checkEventDate(F3_H, b, F3_ITEM);
    return !r.ok && (r.bad || []).join(",").includes("event-date:");
  })(),
  "got=" + JSON.stringify(checkEventDate(F3_H, "لفت الأرجنتيني نيكو باز أنظار مانشستر يونايتد بعدما سجل هدفين وصنع آخر في فوز فريقه (4-1) في دوري أبطال أوروبا في 27 نوفمبر، ليصبح خيارا جديا لخلافة القائد برونو فرنانديز.", F3_ITEM)));
// 4d: same-month event passes (November match, November claim).
check("4d same-month event passes",
  checkEventDate("ليفربول يفوز", "فاز ليفربول على تشيلسي بهدفين نظيفين في نوفمبر الجاري.",
    { title: "Liverpool beat Chelsea 2-0", description: "Liverpool beat Chelsea 2-0 on 22 November 2026.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
// 4e: source states NO date for the event — fail-open (documented limit).
check("4e undated source -> fail-open",
  checkEventDate(F3_H, F3_B, { ...F3_ITEM, description: "Manchester United have identified Como midfielder Nico Paz as a serious option to replace Bruno Fernandes. Paz scored twice and provided an assist in Como's 4-1 win over Manchester United in the Champions League." }).ok === true);
// 4f: an appointment month in the source must NOT link to a match claim (F1's "appointed in June" sentence).
check("4f appointment month does not false-link",
  checkEventDate(F1_H, F1_B, F1_ITEM).ok === true,
  "got=" + JSON.stringify(checkEventDate(F1_H, F1_B, F1_ITEM)));
// 4g: a linked sentence carrying BOTH months does not contradict (June appointment + November match).
check("4g sentence with both months does not contradict",
  checkEventDate(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، رغم فوزه بثلاثة أهداف دون رد على ليفربول في نوفمبر الجاري.",
    { title: "City slump", description: "Maresca, appointed in June, saw his side's 3-0 win over Liverpool in November. City have won one of seven.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
// 4h: "October 21" (month-first) source dating is parsed too.
check("4h month-first source date parsed",
  (() => {
    const item = { ...F3_ITEM, description: "Paz scored twice and provided an assist in Como's 4-1 win over Manchester United on October 21, 2026 in the Champions League." };
    const r = checkEventDate(F3_H, F3_B, item);
    return !r.ok && (r.bad || []).join(",").includes("event-date:11vs10");
  })());

// ---------- (5) F2 — transfer window ----------
// 5a: verbatim F2 shape refused (summer-2027 window in the source).
check("5a F2: summer-2027 interest dated November refused (transfer-window)",
  (() => { const r = checkTransferWindow(F2_H, F2_B, F2_ITEM); return !r.ok && (r.bad || []).join(",").includes("transfer-window:summer-2027"); })(),
  "got=" + JSON.stringify(checkTransferWindow(F2_H, F2_B, F2_ITEM)));
// 5b: the corrected window passes ("في صيف 2027").
const F2_GOOD_B = "يسعى نادي أرسنال للتعاقد مع لاعب وسط كومو نيكو باز في صيف 2027، ويخاطر مانشستر يونايتد بفقدان فرصة التعاقد معه إذا لم يتأهل إلى دوري أبطال أوروبا.";
check("5b F2-good: 'في صيف 2027' passes",
  checkTransferWindow(F2_H, F2_GOOD_B, F2_ITEM).ok === true,
  "got=" + JSON.stringify(checkTransferWindow(F2_H, F2_GOOD_B, F2_ITEM)));
// 5c: "finishes the season at Como" alone (no summer-2027 phrase) still refuses.
check("5c F2: 'finishes the season' alone refuses",
  (() => {
    const item = { ...F2_ITEM, description: "Arsenal are tracking Nico Paz. Romano: he is going to finish the season at Como for sure." };
    const r = checkTransferWindow(F2_H, F2_B, item);
    return !r.ok && (r.bad || []).join(",").includes("transfer-window:stays-this-season");
  })());
// 5d: "forget about Paz for the January window" alone refuses.
check("5d F2: 'forget about January window' alone refuses",
  (() => {
    const item = { ...F2_ITEM, description: "Romano: forget about Nico Paz for the January transfer window for Man United, for Premier League clubs, for anyone." };
    const r = checkTransferWindow(F2_H, F2_B, item);
    return !r.ok && (r.bad || []).join(",").includes("transfer-window:no-january");
  })());
// 5e: source states no window — fail-open.
check("5e no window in source -> fail-open",
  checkTransferWindow(F2_H, F2_B, { ...F2_ITEM, description: "Arsenal are tracking Como midfielder Nico Paz, who has impressed this season." }).ok === true);
// 5f: a transfer claim with NO current-month marker is untouched.
check("5f transfer without a month marker untouched",
  checkTransferWindow(F2_H, "يسعى نادي أرسنال للتعاقد مع لاعب وسط كومو نيكو باز، ويخاطر مانشستر يونايتد بفقدان فرصة التعاقد معه.", F2_ITEM).ok === true);
// 5g: a non-transfer November draft is untouched.
check("5g non-transfer November draft untouched",
  checkTransferWindow("رحيل مدربة أرسنال", "غادرت المدربة رينيه سليغرس منصبها بالتراضي في نوفمبر الجاري بعد سلسلة نتائج سلبية.",
    { title: "Slegers leaves Arsenal", description: "Renée Slegers has left her position as head coach by mutual consent. Arsenal are sixth in the WSL.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);

// ---------- (6) wiring — writer meaning + grade ----------
// 6a-c: checkWriterMeaning surfaces each new reason (ladder + News/Haya + breaking share it).
check("6a checkWriterMeaning surfaces result-direction (F1)",
  (() => { const r = checkWriterMeaning(F1_H, F1_B, F1_ITEM); return !r.ok && r.reason === "result-direction"; })(),
  "got=" + JSON.stringify(checkWriterMeaning(F1_H, F1_B, F1_ITEM)));
check("6b checkWriterMeaning surfaces event-date (F3)",
  (() => { const r = checkWriterMeaning(F3_H, F3_B, F3_ITEM); return !r.ok && r.reason === "event-date"; })(),
  "got=" + JSON.stringify(checkWriterMeaning(F3_H, F3_B, F3_ITEM)));
check("6c checkWriterMeaning surfaces transfer-window (F2)",
  (() => { const r = checkWriterMeaning(F2_H, F2_B, F2_ITEM); return !r.ok && r.reason === "transfer-window"; })(),
  "got=" + JSON.stringify(checkWriterMeaning(F2_H, F2_B, F2_ITEM)));
// 6d-f: Grade C for all three (re-pick, never repair).
check("6d gradeSlotDiag maps result-direction to C", gradeSlotDiag({ ok: false, reason: "result-direction" }) === "C");
check("6e gradeSlotDiag maps event-date to C", gradeSlotDiag({ ok: false, reason: "event-date" }) === "C");
check("6f gradeSlotDiag maps transfer-window to C", gradeSlotDiag({ ok: false, reason: "transfer-window" }) === "C");
// 6g: the corrected drafts pass checkWriterMeaning end to end.
check("6g corrected drafts pass checkWriterMeaning",
  checkWriterMeaning(F1_H, F1_GOOD_B, F1_ITEM).ok === true
  && checkWriterMeaning(F3_H, F3_GOOD_B, F3_ITEM).ok === true
  && checkWriterMeaning(F2_H, F2_GOOD_B, F2_ITEM).ok === true,
  "got=" + JSON.stringify([checkWriterMeaning(F1_H, F1_GOOD_B, F1_ITEM), checkWriterMeaning(F3_H, F3_GOOD_B, F3_ITEM), checkWriterMeaning(F2_H, F2_GOOD_B, F2_ITEM)]));
// 6h: the Slegers control (correct November departure, no score) still passes — no false positive from the new guards.
// (Draft keeps "للسيدات" as the live post does, so the pre-existing womens-qualifier gate is satisfied.)
check("6h Slegers November control passes",
  checkWriterMeaning("رحيل مدربة أرسنال للسيدات", "غادرت المدربة رينيه سليغرس منصبها كمديرة فنية لفريق أرسنال للسيدات بالتراضي في نوفمبر الجاري بعد سلسلة نتائج سلبية.",
    { title: "Slegers leaves Arsenal", description: "Renée Slegers has left her position as head coach by mutual consent on 27 November. Arsenal are sixth in the WSL.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);

// ---------- (7) postPickedItem wiring (News path, stubbed Gemini + FotMob) ----------
// Relative month: runPost stamps the pick's pubDate at "now", so
// checkSlotFacts/checkBareMonths anchor the current/previous month
// to TODAY — a frozen "في نوفمبر الجاري" draft fails the fact check
// with bare-month:11 on any December run (and older after that),
// before the meaning gates the section is proving. The drafts below
// say the CURRENT month instead ("في <this-month> الجاري"), so the
// fact check passes and the meaning gates are what reject 7a–7c;
// the corrected draft 7d passes both. Sections 1–6 keep the frozen
// November drafts: their items carry the 27 Nov pubDate, so November
// is still "current" there.
const AR_MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const CUR_MONTH_AR = AR_MONTHS[new Date().getUTCMonth()];
const curMonthDraft = (b) => b.replace("في نوفمبر الجاري", `في ${CUR_MONTH_AR} الجاري`);
function kvMock(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
  };
}
let stubCfg2 = { bundle: { leagues: [] }, bundleY: { leagues: [] }, llmText: "" };
function installStub2() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com")) {
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: stubCfg2.llmText }] } }] }) };
    }
    if (u.includes("/api/data/matches?date=")) return { ok: true, json: async () => stubCfg2.bundle };
    if (u.includes("/api/data/matchDetails?matchId=")) return { ok: false, json: async () => ({}) };
    throw new Error("unexpected fetch url in test: " + u);
  };
}
async function runPost({ page, picked, llmText, bundle }) {
  const kv = kvMock();
  const env = { KAHWA_STATE: kv, GEMINI_API_KEY: "stub-key", PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true" };
  stubCfg2 = { bundle: bundle || { leagues: [] }, bundleY: { leagues: [] }, llmText };
  const recordKey = "kahwa:slot:test:2026-11-28";
  const r = await postPickedItem(env, page, "2026-11-28", { ...picked, hash: "testhash-f1f2f3" }, new Set(), recordKey, { page, slot: 1 }, 1, {});
  return { r, claimed: kv.store.has(recordKey) };
}
installStub2();
{
  // 7a: News slot, F1 draft -> result-direction, no KV claim.
  const { r, claimed } = await runPost({ page: "news", picked: { ...F1_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F1_H + "\n\n" + curMonthDraft(F1_B) });
  check("7a postPickedItem (News): F1 draft -> result-direction, no KV claim",
    r.ok === false && r.reason === "result-direction" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 7b: News slot, F3 draft -> event-date, no KV claim.
  const { r, claimed } = await runPost({ page: "news", picked: { ...F3_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F3_H + "\n\n" + curMonthDraft(F3_B) });
  check("7b postPickedItem (News): F3 draft -> event-date, no KV claim",
    r.ok === false && r.reason === "event-date" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 7c: News slot, F2 draft -> transfer-window, no KV claim.
  const { r, claimed } = await runPost({ page: "news", picked: { ...F2_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F2_H + "\n\n" + curMonthDraft(F2_B) });
  check("7c postPickedItem (News): F2 draft -> transfer-window, no KV claim",
    r.ok === false && r.reason === "transfer-window" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 7d: control — corrected F1 draft passes publish check (claim written).
  // The FotMob stub must carry the match finished (the News path runs
  // the live gate after the meaning gates; an empty bundle fails the
  // claim closed as fixture-pairing — see 3c).
  const bundle = { leagues: [{ name: "Premier League", matches: [{ id: 6106500, home: { name: "Liverpool", score: 0 }, away: { name: "Manchester City", score: 3 }, status: { finished: true, started: true } }] }] };
  const { r, claimed } = await runPost({ page: "news", picked: { ...F1_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F1_H + "\n\n" + curMonthDraft(F1_GOOD_B), bundle });
  check("7d postPickedItem (News): corrected F1 draft passes publish check (claim written)",
    r.ok === false && r.reason !== "result-direction" && r.reason !== "event-date" && r.reason !== "transfer-window" && claimed === true,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
globalThis.fetch = realFetch;

// ---------- (8) prompt hardening ----------
check("8a LLM_SLOT_PROMPT forbids crediting a loss to the winner",
  LLM_SLOT_PROMPT.includes("الفائز والخاسر كما في الخبر تماماً"));
check("8b LLM_SLOT_PROMPT keeps recalled matches in their own month",
  LLM_SLOT_PROMPT.includes("في أكتوبر الماضي"));
check("8c LLM_SLOT_PROMPT keeps transfers in the source window",
  LLM_SLOT_PROMPT.includes("صيف 2027"));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
