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
