// test-live-score-gates-2026-11-25.mjs — live-score / result-finality
// gates for the slot path (Gordon incident, post 122114400597518080,
// 25 Nov 2026 20:05 CET). CORRECTED 2026 truth (the original brief
// used 2025 dates by mistake): Sabah FK 1-4 Barcelona (FotMob
// 6106421; Gordon 31' + 51', Adeyemi 55', Jesus 60', Mickels 63'),
// Slavia Prague 0-1 Villarreal (FotMob 6106391; Buchanan 62').
// At post time: Sabah 0-4 live (63'), Slavia 0-0 live (62').
// The post claimed "النتائج الحالية: برشلونة على صباح 1-0" and
// "تعادل سلافيا براغ مع فياريال بدون أهداف" — a stale 1-0 as
// "current" and an unfinished match as a finished draw.
// FotMob is unreachable from this VM, so every FotMob call is served
// by a stubbed global fetch returning canned payloads (same pattern
// as test-breaking-fotmob-crosscheck-2026-11-24.mjs).
// Run: node test-live-score-gates-2026-11-25.mjs
import {
  checkLiveMatchFacts, extractScoreClaims, wordedScoreIn, liveGoalsCount,
  checkWriterMeaning, checkSlotFacts, checkGoallessContradiction,
  gradeSlotDiag, fmFindMatch, fmFindMatchEntry,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- fetch stub ----------
const realFetch = globalThis.fetch;
let fetchCalls = 0;
let stubCfg = { bundle: null, bundleY: null, details: {}, fail: false };
function installStub() {
  fetchCalls = 0;
  globalThis.fetch = async (url) => {
    fetchCalls++;
    if (stubCfg.fail) throw new Error("stub fetch failure");
    if (String(url).includes("/api/data/matches?date=20261125")) {
      return { ok: true, json: async () => stubCfg.bundle };
    }
    if (String(url).includes("/api/data/matches?date=20261124")) {
      return { ok: true, json: async () => (stubCfg.bundleY || { leagues: [] }) };
    }
    if (String(url).includes("/api/data/matchDetails?matchId=")) {
      const id = Number(String(url).split("matchId=")[1]);
      const d = stubCfg.details[id];
      return d ? { ok: true, json: async () => d } : { ok: false, json: async () => ({}) };
    }
    throw new Error("unexpected fetch url in test: " + url);
  };
}
function restoreFetch() { globalThis.fetch = realFetch; }

// ---------- canned FotMob payloads (CORRECT 2026 fixtures) ----------
const UCL = (matches) => ({ leagues: [{ name: "Champions League", matches }] });
const bundleFT = UCL([
  { id: 6106421, home: { name: "Sabah FK", score: 1 }, away: { name: "Barcelona", score: 4 }, status: { finished: true, started: true } },
  { id: 6106391, home: { name: "Slavia Prague", score: 0 }, away: { name: "Villarreal", score: 1 }, status: { finished: true, started: true } },
  { id: 6106399, home: { name: "Club Brugge", score: 0 }, away: { name: "Liverpool", score: 3 }, status: { finished: true, started: true } },
]);
// At post time 20:05:25 CET (19:05:25Z): Sabah 0-4 live (~63'),
// Slavia 0-0 live (~62'). Buchanan 62' and Mickels 63' had not
// happened yet (Buchanan ~28 s after the post, Mickels ~4 s after).
const bundleLive = UCL([
  { id: 6106421, home: { name: "Sabah FK", score: 0 }, away: { name: "Barcelona", score: 4 }, status: { finished: false, started: true } },
  { id: 6106391, home: { name: "Slavia Prague", score: 0 }, away: { name: "Villarreal", score: 0 }, status: { finished: false, started: true } },
  { id: 6106399, home: { name: "Club Brugge", score: 0 }, away: { name: "Liverpool", score: 2 }, status: { finished: false, started: true } },
]);
// Hypothetical control: Slavia-Villarreal really did finish 0-0.
const bundleFT00 = UCL([
  { id: 6106391, home: { name: "Slavia Prague", score: 0 }, away: { name: "Villarreal", score: 0 }, status: { finished: true, started: true } },
]);
// 2025 matchday (what the original brief's dates returned): the
// Slavia-Villarreal pairing does NOT exist — Dortmund 4-0 Villarreal
// and Slavia 0-0 Athletic Club instead.
const bundle2025 = UCL([
  { id: 4947133, home: { name: "Borussia Dortmund", score: 4 }, away: { name: "Villarreal", score: 0 }, status: { finished: true, started: true } },
  { id: 4947234, home: { name: "Slavia Prague", score: 0 }, away: { name: "Athletic Club", score: 0 }, status: { finished: true, started: true } },
]);
const goalEv = (time, isHome, name) => ({ type: "Goal", time, isHome, player: { name } });
const detailsSabahFT = {
  header: { status: { finished: true, started: true }, teams: [{ name: "Sabah FK", score: 1 }, { name: "Barcelona", score: 4 }] },
  content: { matchFacts: { events: { events: [
    goalEv(31, false, "Anthony Gordon"), goalEv(51, false, "Anthony Gordon"),
    goalEv(55, false, "Karim Adeyemi"), goalEv(60, false, "Gabriel Jesus"),
    goalEv(63, true, "Joy-Lance Mickels"),
  ] } } },
};
const detailsSabahLive = {
  header: { status: { finished: false, started: true }, teams: [{ name: "Sabah FK", score: 0 }, { name: "Barcelona", score: 4 }] },
  content: { matchFacts: { events: { events: [
    goalEv(31, false, "Anthony Gordon"), goalEv(51, false, "Anthony Gordon"),
    goalEv(55, false, "Karim Adeyemi"), goalEv(60, false, "Gabriel Jesus"),
  ] } } },
};

// ---------- the incident ----------
const POST_TIME = Date.parse("2026-11-25T19:05:25Z"); // 20:05:25 CET
const GORDON_H = "⚽ هدف أنتوني جوردون يحسم الشوط الأول";
const GORDON_B = "سجل أنتوني جوردون الهدف الوحيد في الشوط الأول من مباريات دوري أبطال أوروبا. تشير النتائج الحالية إلى تقدم برشلونة على صباح بهدف مقابل لا شيء، وتعادل سلافيا براغ مع فياريال بدون أهداف.";
const DUMMY_ITEM = { title: "Gordon double helps Barcelona cruise past Sabah", description: "Anthony Gordon scored twice as Barcelona led Sabah 1-0 at half-time." };
const SABAH_CLAUSE = "تشير النتائج الحالية إلى تقدم برشلونة على صباح بهدف مقابل لا شيء";
const SLAVIA_CLAUSE = "تعادل سلافيا براغ مع فياريال بدون أهداف";

// ---------- (1) worded-score parser ----------
check("worded: بهدف مقابل لا شيء -> 1-0", JSON.stringify(wordedScoreIn(SABAH_CLAUSE)) === JSON.stringify({ a: 1, b: 0 }), JSON.stringify(wordedScoreIn(SABAH_CLAUSE)));
check("worded: تعادل بدون أهداف -> 0-0", JSON.stringify(wordedScoreIn(SLAVIA_CLAUSE)) === JSON.stringify({ a: 0, b: 0 }));
check("worded: بهدفين مقابل هدف -> 2-1", JSON.stringify(wordedScoreIn("فاز ليفربول على أرسنال بهدفين مقابل هدف")) === JSON.stringify({ a: 2, b: 1 }));
check("worded: بثلاثة أهداف مقابل هدفين -> 3-2", JSON.stringify(wordedScoreIn("فاز السيتي على تشيلسي بثلاثة أهداف مقابل هدفين")) === JSON.stringify({ a: 3, b: 2 }));
check("worded: بأربعة أهداف مقابل هدف -> 4-1", JSON.stringify(wordedScoreIn("فاز برشلونة على صباح بأربعة أهداف مقابل هدف")) === JSON.stringify({ a: 4, b: 1 }));
check("worded: تعادل سلبي -> 0-0", JSON.stringify(wordedScoreIn("تعادل سلبي بين الفريقين")) === JSON.stringify({ a: 0, b: 0 }));
check("worded: بهدف لمثله -> 1-1", JSON.stringify(wordedScoreIn("تعادل ليفربول مع أرسنال بهدف لمثله")) === JSON.stringify({ a: 1, b: 1 }));
check("worded: بهدفين لمثلهما -> 2-2", JSON.stringify(wordedScoreIn("تعادل الفريقان بهدفين لمثلهما")) === JSON.stringify({ a: 2, b: 2 }));
check("worded: بهدفين نظيفين -> 2-0", JSON.stringify(wordedScoreIn("فاز ليفربول على أرسنال بهدفين نظيفين")) === JSON.stringify({ a: 2, b: 0 }));
check("worded: بثنائية نظيفة -> 2-0", JSON.stringify(wordedScoreIn("قاد هالاند السيتي بثنائية نظيفة")) === JSON.stringify({ a: 2, b: 0 }));
check("worded: برباعية نظيفة -> 4-0", JSON.stringify(wordedScoreIn("فاز برشلونة برباعية نظيفة")) === JSON.stringify({ a: 4, b: 0 }));
check("worded: بهدفين لهدف -> 2-1", JSON.stringify(wordedScoreIn("فاز ليفربول على أرسنال بهدفين لهدف")) === JSON.stringify({ a: 2, b: 1 }));
check("worded: bare lead, no score -> null", wordedScoreIn("يتقدم برشلونة على صباح") === null);
check("worded: no score phrase -> null", wordedScoreIn("سجل جوردون الهدف الوحيد في الشوط الأول") === null);
check("goalsCount: بهدف 1 / بهدفين 2 / بثلاثة أهداف 3 / لا شيء 0", liveGoalsCount("بهدف") === 1 && liveGoalsCount("بهدفين") === 2 && liveGoalsCount("بثلاثة أهداف") === 3 && liveGoalsCount("لا شيء") === 0);
check("goalsCount: pure ordinal is not a count", liveGoalsCount("الثاني") === null);

// ---------- (2) claim extraction ----------
{
  const c = extractScoreClaims(GORDON_H, GORDON_B);
  check("claims: Gordon post yields exactly 2 claims", c.length === 2, JSON.stringify(c));
  check("claims: Sabah is current 1-0, Barcelona first", c[0] && c[0].framing === "current" && c[0].score.a === 1 && c[0].score.b === 0 && c[0].firstId === "برشلونه", JSON.stringify(c[0]));
  check("claims: Slavia is final 0-0, Slavia first", c[1] && c[1].framing === "final" && c[1].score.a === 0 && c[1].score.b === 0 && c[1].firstId === "سلافيا براغ", JSON.stringify(c[1]));
}
check("claims: الكاف مارس regression -> 0 claims", extractScoreClaims("الكاف يسحب اللقب", "سحب الكاف اللقب في مارس بعد قرار جديد.").length === 0);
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
