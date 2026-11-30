  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "برشلونة يفوز", "فاز برشلونة على صباح بأربعة أهداف مقابل هدف في دوري الأبطال.", DUMMY_ITEM, POST_TIME, {});
  check("gate: correct final post 4-1 -> PASS", r.ok === true, JSON.stringify(r));
}
{
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "برشلونة يفوز", "فاز برشلونة على صباح 4-1 في دوري الأبطال.", DUMMY_ITEM, POST_TIME, {});
  check("gate: correct final digit pair 4-1 -> PASS", r.ok === true, JSON.stringify(r));
}
{
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "برشلونة يفوز", "فاز برشلونة على صباح 1-0 في دوري الأبطال.", DUMMY_ITEM, POST_TIME, {});
  check("gate: wrong final digit pair 1-0 vs FT 1-4 -> REJECT live-score", r.ok === false && r.reason === "live-score", JSON.stringify(r));
}
{
  // "Current" wording on a finished match still passes when the
  // score itself is right (wording is stale, the score is not wrong).
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "برشلونة يتقدم", "تشير النتائج الحالية إلى تقدم برشلونة على صباح بأربعة أهداف مقابل هدف", DUMMY_ITEM, POST_TIME, {});
  check("gate: current wording, FT score 4-1 correct -> PASS", r.ok === true, JSON.stringify(r));
}
{
  // Final-framed claim with NO score: the match must be finished for
  // the draw claim to stand (live -> result-finality). On a FINISHED
  // match the old expectation was PASS ("pairing verified, no
  // scoreline to check") — CHANGED 2026-11-26 by the Lille fix
  // (post 122114555499518080, "بنتيجة غير معروفة"): a result post
  // MUST carry a verified score, so a scoreless finished claim now
  // fails result-no-score. A 0-0 WITH a score ("بدون أهداف" /
  // "0-0") still passes via the finished-0-0 path.
  stubCfg = { bundle: bundleLive, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "تعادل", "تعادل سلافيا براغ مع فياريال في دوري الأبطال.", DUMMY_ITEM, POST_TIME, {});
  check("gate: scoreless final claim, match live -> REJECT result-finality", r.ok === false && r.reason === "result-finality", JSON.stringify(r));
}
{
  stubCfg = { bundle: bundleFT00, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "تعادل", "تعادل سلافيا براغ مع فياريال في دوري الأبطال.", DUMMY_ITEM, POST_TIME, {});
  check("gate: scoreless final claim, match finished 0-0 -> REJECT result-no-score (Lille fix)", r.ok === false && r.reason === "result-no-score", JSON.stringify(r));
}
{
  // Half-time score verified against goal events (HT was 0-1).
  stubCfg = { bundle: bundleFT, bundleY: null, details: { 6106421: detailsSabahFT }, fail: false };
  const env = {};
  const before = fetchCalls;
  const r = await checkLiveMatchFacts(env, "الشوط الأول", "انتهى الشوط الأول بتقدم برشلونة على صباح بهدف مقابل لا شيء.", DUMMY_ITEM, POST_TIME, {});
  check("gate: true HT claim 1-0 -> PASS", r.ok === true, JSON.stringify(r));
  check("budget: HT check costs 2 bundles + 1 details", fetchCalls - before === 3, `calls=${fetchCalls - before}`);
}
{
  stubCfg = { bundle: bundleFT, bundleY: null, details: { 6106421: detailsSabahFT }, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "الشوط الأول", "انتهى الشوط الأول بتقدم برشلونة على صباح بهدفين مقابل لا شيء.", DUMMY_ITEM, POST_TIME, {});
  check("gate: false HT claim 2-0 (HT was 0-1) -> REJECT live-score", r.ok === false && r.reason === "live-score", JSON.stringify(r));
}
{
  // FotMob dead: FAIL-CLOSED since the radical freshness fix
  // (2026-11-26, audit B H5) — a score claim that cannot be verified
  // because FotMob is unreachable must not post as-is (a missed post
  // beats a wrong score). Unmapped teams / missing details still
  // fail open (data gap, not outage).
  stubCfg = { bundle: null, bundleY: null, details: {}, fail: true };
  const env = {};
  const r = await checkLiveMatchFacts(env, GORDON_H, GORDON_B, DUMMY_ITEM, POST_TIME, {});
  check("gate: fetch failure -> FAIL CLOSED (live-unverifiable)", r.ok === false && r.reason === "live-unverifiable", JSON.stringify(r));
}
{
  // No claim: zero fetches (transfers, quotes, الكاف مارس).
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const before = fetchCalls;
  const r = await checkLiveMatchFacts(env, "الكاف يسحب اللقب", "سحب الكاف اللقب في مارس بعد قرار جديد.", DUMMY_ITEM, POST_TIME, {});
  check("gate: no-claim post -> PASS, zero fetches", r.ok === true && r.checked === false && fetchCalls === before, `checked=${r.checked} calls=${fetchCalls - before}`);
}
{
  // fmFindMatchEntry regression (refactor of fmFindMatch): same match,
  // plus the bundle entry scores the gate reads.
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const e = await fmFindMatchEntry(env, "sabah fk", "barcelona", ["20261125", "20261124"]);
  check("entry: Sabah-Barcelona found with FT scores 1-4", e.entry && e.entry.id === 6106421 && e.entry.home.score === 1 && e.entry.away.score === 4 && e.fetchFailed === false, JSON.stringify(e.entry));
  const f = await fmFindMatch(env, "sabah fk", "barcelona", ["20261125", "20261124"]);
  check("find: fmFindMatch unchanged (mid 6106421)", f.mid === 6106421 && f.fetchFailed === false, JSON.stringify(f));
}

restoreFetch();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
