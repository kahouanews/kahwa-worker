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