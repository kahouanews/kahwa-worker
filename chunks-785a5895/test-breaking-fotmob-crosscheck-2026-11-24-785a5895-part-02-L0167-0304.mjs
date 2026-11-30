  stubCfg = { bundle: null, details: {}, fail: true };
  const env = {};
  const r = await fmFindMatch(env, "liverpool", "arsenal", ["20261123"]);
  check("find: fetch failure flagged", r.mid === null && r.fetchFailed === true, JSON.stringify(r));
}
{
  // Two candidate matches with the same prefix -> ambiguous, no match.
  stubCfg = { bundle: { leagues: [{ matches: [
    { id: 9401, home: { name: "Tottenham" }, away: { name: "Everton" } },
    { id: 9402, home: { name: "Tottenham Hotspur Reserves" }, away: { name: "Everton" } },
  ] }] }, details: {}, fail: false };
  const env = {};
  const r = await fmFindMatch(env, "tottenham hotspur", "everton", ["20261123"]);
  check("find: ambiguous prefix -> no match (not a fetch failure)", r.mid === null && r.fetchFailed === false, JSON.stringify(r));
}

// ---------- (5) crosscheckBreakingScorers end to end ----------
const base = {};
{
  // THE LIVE VINBERG CASE: claimed twice, actually 1 goal + 1 assist.
  stubCfg = { bundle: bundleSpurs, details: { 9001: detailsSpurs }, fail: false };
  const env = {};
  const body = "فاز توتنهام للسيدات على إيفرتون بهدفين لهدف. سجلت ماتيلدا فينبرج هدفين في المباراة.";
  const picked = { title: "Tottenham Hotspur Women 2-1 Everton Women: Vinberg scores twice", description: "Matilda Vinberg scored twice as Tottenham Hotspur Women beat Everton Women 2-1." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e Vinberg: corrected, not 'scored twice'", r.action === "corrected" && r.text.includes("سجلت ماتيلدا فينبرج هدفًا") && !r.text.includes("سجلت ماتيلدا فينبرج هدفين"), JSON.stringify(r));
  check("e2e Vinberg: first sentence kept", r.text.startsWith("فاز توتنهام للسيدات على إيفرتون بهدفين لهدف."), r.text || "");
}
{
  // Correct "scored twice" passes through untouched.
  stubCfg = { bundle: bundleLiverpool, details: { 9101: detailsSalah2 }, fail: false };
  const env = {};
  const body = "سجل محمد صلاح هدفين في فوز ليفربول على أرسنال بهدفين نظيفين.";
  const picked = { title: "Liverpool 2-0 Arsenal: Salah scores twice", description: "Mohamed Salah scored twice as Liverpool beat Arsenal 2-0." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e correct twice: kept verbatim", r.action === "kept" && r.text === body, JSON.stringify(r));
}
{
  // Hat-trick confirmed: passes through.
  stubCfg = { bundle: bundleCity, details: { 9201: detailsHaaland3 }, fail: false };
  const env = {};
  const body = "أحرز إرلينغ هالاند ثلاثة أهداف في فوز مانشستر سيتي على تشيلسي.";
  const picked = { title: "Manchester City 3-1 Chelsea: Haaland hat-trick", description: "Erling Haaland scored a hat-trick as Manchester City beat Chelsea 3-1." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e hat-trick confirmed: kept", r.action === "kept" && r.text === body, JSON.stringify(r));
}
{
  // Hat-trick claimed, actually a brace: corrected to "ثنائية".
  stubCfg = { bundle: bundleCity, details: { 9201: detailsHaaland2 }, fail: false };
  const env = {};
  const body = "سجل هالاند هاتريك في فوز مانشستر سيتي على تشيلسي.";
  const picked = { title: "Manchester City 2-1 Chelsea: Haaland brace", description: "Erling Haaland scored twice as Manchester City beat Chelsea 2-1." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e hat-trick -> brace corrected", r.action === "corrected" && r.text.includes("ثنائية") && !r.text.includes("هاتريك"), JSON.stringify(r));
}
{
  // FotMob has no match for the teams: claim dropped, rest posts.
  stubCfg = { bundle: bundleCity, details: {}, fail: false };
  const env = {};
  const body = "فاز ليفربول على أرسنال بهدفين نظيفين. سجل محمد صلاح هدفين في المباراة.";
  const picked = { title: "Liverpool 2-0 Arsenal: Salah scores twice", description: "Mohamed Salah scored twice as Liverpool beat Arsenal 2-0." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e no-match: claim dropped, rest posts", r.action === "dropped" && r.text === "فاز ليفربول على أرسنال بهدفين نظيفين." && !r.text.includes("صلاح"), JSON.stringify(r));
}
{
  // FotMob fetch failure: fail-open, post as-is.
  stubCfg = { bundle: null, details: {}, fail: true };
  const env = {};
  const body = "سجلت ماتيلدا فينبرج هدفين في المباراة.";
  const picked = { title: "Tottenham Hotspur Women 2-1 Everton Women: Vinberg scores twice", description: "Matilda Vinberg scored twice." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e fetch failure: fail-open verbatim", r.action === "failopen" && r.text === body, JSON.stringify(r));
}
{
  // Live match: confirm-only, post as-is.
  stubCfg = { bundle: bundleCity, details: { 9201: detailsLive }, fail: false };
  const env = {};
  const body = "سجل هالاند هاتريك في فوز مانشستر سيتي على تشيلسي.";
  const picked = { title: "Manchester City 2-1 Chelsea: Haaland brace", description: "Erling Haaland scored twice." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e live match: confirm-only, post as-is", r.action === "live-match" && r.text === body, JSON.stringify(r));
}
{
  // No scorer claim: zero fetches, no delay for non-scorer posts.
  stubCfg = { bundle: bundleCity, details: {}, fail: false };
  const env = {};
  const body = "فاز ليفربول على أرسنال بهدفين نظيفين في قمة الجولة.";
  const picked = { title: "Liverpool 2-0 Arsenal", description: "Liverpool beat Arsenal 2-0." };
  const before = fetchCalls;
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e no-claim: zero fetches", r.action === "no-claim" && r.text === body && fetchCalls === before, `action=${r.action} calls=${fetchCalls - before}`);
}
{
  // Claimed scorer did not score at all: sentence dropped, nothing
  // postable remains -> skip.
  stubCfg = { bundle: bundleSpurs, details: { 9001: detailsSpurs }, fail: false };
  const env = {};
  const body = "سجلت جيس ناز هدفين في المباراة.";
  const picked = { title: "Tottenham Hotspur Women 2-1 Everton Women", description: "Tottenham Hotspur Women beat Everton Women 2-1." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e unscored claimant: skip", r.action === "skip" && r.text === null, JSON.stringify(r));
}
{
  // Team brace, team total matches: kept.
  stubCfg = { bundle: bundleSpurs, details: { 9001: detailsSpurs }, fail: false };
  const env = {};
  const body = "سجل توتنهام هدفين في مرمى إيفرتون.";
  const picked = { title: "Tottenham Hotspur Women 2-1 Everton Women", description: "Tottenham Hotspur Women beat Everton Women 2-1." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e team brace true: kept", r.action === "kept" && r.text === body, JSON.stringify(r));
}
{
  // Team brace, team total does NOT match: sentence dropped, rest posts.
  const detailsSpurs1 = { header: { status: { finished: true } }, content: { matchFacts: { events: { events: [
    { type: "Goal", isHome: true, player: { name: "Cathinka Tandberg" } },
    { type: "Goal", isHome: false, player: { name: "Emma Watson" } },
  ] } } } };
  stubCfg = { bundle: bundleSpurs, details: { 9001: detailsSpurs1 }, fail: false };
  const env = {};
  const body = "فاز توتنهام للسيدات على إيفرتون بهدفين نظيفين. سجل توتنهام هدفين في مرمى إيفرتون.";
  const picked = { title: "Tottenham Hotspur Women 2-1 Everton Women", description: "Tottenham Hotspur Women beat Everton Women 2-1." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e team brace false: dropped, rest posts", r.action === "dropped" && r.text === "فاز توتنهام للسيدات على إيفرتون بهدفين نظيفين.", JSON.stringify(r));
}
{
  // No team pair identifiable: claims dropped (unverifiable).
  stubCfg = { bundle: bundleSpurs, details: { 9001: detailsSpurs }, fail: false };
  const env = {};
  const body = "فاز الفريق بهدفين نظيفين. سجلت ماتيلدا فينبرج هدفين في المباراة.";
  const picked = { title: "Some team wins 2-0", description: "A team won 2-0 today." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e no-teams: claim dropped, rest posts", r.action === "dropped" && r.text === "فاز الفريق بهدفين نظيفين.", JSON.stringify(r));
}

restoreFetch();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
