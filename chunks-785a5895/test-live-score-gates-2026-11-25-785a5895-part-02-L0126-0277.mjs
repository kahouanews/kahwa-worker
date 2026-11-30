check("claims: transfer story naming two clubs -> 0 claims", extractScoreClaims("أرسنال يريد نجم تشيلسي", "أرسنال يريد التعاقد مع نجم تشيلسي في الميركاتو.").length === 0);
check("claims: unknown teams -> 0 claims (fail open)", extractScoreClaims("تعادل تاريخي", "تعادل فريق الأحلام مع فريق النجوم بدون أهداف.").length === 0);
{
  const c = extractScoreClaims("برشلونة يفوز", "فاز برشلونة على صباح 4-1 في دوري الأبطال.");
  check("claims: digit pair 4-1 final", c.length === 1 && c[0].framing === "final" && c[0].score.a === 4 && c[0].score.b === 1, JSON.stringify(c));
}
{
  const c = extractScoreClaims("هدف جوردون", "سجل أنتوني جوردون الهدف الوحيد في الشوط الأول.");
  check("claims: HT mention without pair/score -> 0 claims", c.length === 0, JSON.stringify(c));
}

// ---------- (3) the PR #74 gap, reproduced on main ----------
// Main has no #74 gates at all; the gap-proof showed #74's freshness
// gate passes this post with a fresh source too (age-only, <=15 min).
// Rebase 2026-11-26: nowMs is pinned to POST_TIME so "fresh source" is
// deterministic. Without it the call uses wall-clock Date.now() and
// #74's 15-min freshness gate (correctly) rejects this 25-Nov post
// whenever the suite runs >15 min after POST_TIME.
{
  const freshItem = { ...DUMMY_ITEM, pubDate: new Date(POST_TIME - 5 * 60000).toISOString() };
  check("GAP: checkWriterMeaning PASSES verbatim post, fresh source", checkWriterMeaning(GORDON_H, GORDON_B, freshItem, POST_TIME).ok === true);
  check("GAP: checkSlotFacts PASSES verbatim post, fresh source", checkSlotFacts(GORDON_H, GORDON_B, freshItem).ok === true);
  check("GAP: checkGoallessContradiction PASSES verbatim post", checkGoallessContradiction(GORDON_H, GORDON_B, freshItem).ok === true);
}
check("grades: new reasons are Grade C", ["live-score", "result-finality", "fixture-pairing"].every((r) => gradeSlotDiag({ ok: false, reason: r }) === "C"));

// ---------- (4) the new gates, stubbed FotMob ----------
installStub();
{
  stubCfg = { bundle: bundleLive, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, GORDON_H, GORDON_B, DUMMY_ITEM, POST_TIME, {});
  check("gate: full Gordon post, LIVE bundle -> REJECT live-score", r.ok === false && r.reason === "live-score", JSON.stringify(r));
}
{
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, GORDON_H, GORDON_B, DUMMY_ITEM, POST_TIME, {});
  check("gate: full Gordon post, FT bundle -> REJECT live-score", r.ok === false && r.reason === "live-score", JSON.stringify(r));
}
{
  stubCfg = { bundle: bundleLive, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "تعادل سلبي", SLAVIA_CLAUSE, DUMMY_ITEM, POST_TIME, {});
  check("gate: Slavia clause alone, LIVE 0-0 -> REJECT result-finality", r.ok === false && r.reason === "result-finality", JSON.stringify(r));
}
{
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "تعادل سلبي", SLAVIA_CLAUSE, DUMMY_ITEM, POST_TIME, {});
  check("gate: Slavia clause alone, FT 0-1 -> REJECT live-score", r.ok === false && r.reason === "live-score", JSON.stringify(r));
}
{
  stubCfg = { bundle: bundleFT00, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "تعادل سلبي", SLAVIA_CLAUSE, DUMMY_ITEM, POST_TIME, {});
  check("gate: Slavia clause alone, hypothetical FT 0-0 -> PASS", r.ok === true, JSON.stringify(r));
}
{
  stubCfg = { bundle: bundleLive, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "برشلونة يتقدم", SABAH_CLAUSE, DUMMY_ITEM, POST_TIME, {});
  check("gate: Sabah clause alone, LIVE 0-4 -> REJECT live-score", r.ok === false && r.reason === "live-score", JSON.stringify(r));
}
{
  stubCfg = { bundle: bundle2025, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "تعادل سلبي", SLAVIA_CLAUSE, DUMMY_ITEM, POST_TIME, {});
  check("gate: Slavia clause, 2025 bundle (pairing absent) -> REJECT fixture-pairing", r.ok === false && r.reason === "fixture-pairing", JSON.stringify(r));
}
{
  stubCfg = { bundle: bundleLive, bundleY: null, details: {}, fail: false };
  const env = {};
  const before = fetchCalls;
  const r = await checkLiveMatchFacts(env, "برشلونة يتقدم", "تشير النتائج الحالية إلى تقدم برشلونة على صباح بأربعة أهداف مقابل لا شيء", DUMMY_ITEM, POST_TIME, {});
  check("gate: correct live post 4-0 -> PASS", r.ok === true, JSON.stringify(r));
  check("budget: full live check costs 2 bundle fetches, 0 details", fetchCalls - before === 2, `calls=${fetchCalls - before}`);
}
{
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