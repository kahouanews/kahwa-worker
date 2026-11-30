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