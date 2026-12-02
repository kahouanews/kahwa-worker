// Regression tests: w64-F1 — Pattern D attributes "فاز" to a player
// (fix-everything round-3 w11, 2 Dec 2026). Pattern D (name ... count)
// took the verb "won" as a player name — "فاز ريال مدريد بثنائية نظيفة"
// became a scorer claim for a player literally named "فاز" — and the
// dedup "prefer a claim WITH a player" upgraded the nameless team-brace
// claim to it, so crosscheckBreakingScorers dropped the true breaking
// draft entirely (skip). Guard only: "فاز"/"فازت" join NAME_STOP, so
// cleanClaimName cuts the name to empty (null) and the claim stays a
// nameless team brace. The dedup rule itself is NOT touched (Opus
// step-4 split: bank only the dedup part if the true draft still gets
// discarded afterwards).
// Run: node tests/test-perfile-fix-w11-r3-w64-F1.mjs  (from repo root)
import { extractScorerClaims, crosscheckBreakingScorers } from "../worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- (1) extraction: "فاز" is never a player name ----------
{
  const e = extractScorerClaims("فاز ريال مدريد بثنائية نظيفة");
  check("extract: فاز...بثنائية stays a nameless team brace",
    e.claims.length === 1 && e.claims[0].player === null && e.claims[0].count === 2 && e.claims[0].kind === "noun",
    JSON.stringify(e.claims));
}
{
  const e = extractScorerClaims("فاز ريال مدريد بثنائية نظيفة على برشلونة.");
  check("extract: فاز...بثنائية على برشلونة stays nameless",
    e.claims.length === 1 && e.claims[0].player === null && e.claims[0].count === 2,
    JSON.stringify(e.claims));
}
{
  const e = extractScorerClaims("فازت برشلونة بثلاثية نظيفة على ريال مدريد.");
  check("extract: فازت...بثلاثية stays nameless",
    e.claims.length === 1 && e.claims[0].player === null && e.claims[0].count === 3,
    JSON.stringify(e.claims));
}
{
  const e = extractScorerClaims("فاز ليفربول على أرسنال بهدفين نظيفين في قمة الجولة.");
  check("extract: sibling verb form still 0 claims", e.claims.length === 0, JSON.stringify(e.claims));
}
// Real player claims still extract (Pattern D's genuine case).
{
  const e = extractScorerClaims("قادت ماتيلدا فينبرج توتنهام بثنائية نظيفة.");
  check("extract: real Pattern D player still links",
    e.claims.length === 1 && e.claims[0].player === "ماتيلدا فينبرج" && e.claims[0].count === 2 && e.claims[0].kind === "noun",
    JSON.stringify(e.claims));
}
{
  const e = extractScorerClaims("سجل محمد صلاح هدفين في المباراة.");
  check("extract: real verb-pattern player still links",
    e.claims.length === 1 && e.claims[0].player === "محمد صلاح" && e.claims[0].count === 2,
    JSON.stringify(e.claims));
}

// ---------- (2) end to end: the true draft is no longer discarded ----------
const realFetch = globalThis.fetch;
let stubCfg = { bundle: null, details: {}, fail: false };
globalThis.fetch = async (url) => {
  if (String(url).includes("/api/data/matches?date=")) {
    return { ok: true, json: async () => stubCfg.bundle };
  }
  if (String(url).includes("/api/data/matchDetails?matchId=")) {
    const id = Number(String(url).split("matchId=")[1]);
    const d = stubCfg.details[id];
    return d ? { ok: true, json: async () => d } : { ok: false, json: async () => ({}) };
  }
  throw new Error("unexpected fetch url in test: " + url);
};
{
  // Brief's case A: Real Madrid 2-0 Barcelona, finished, scorers
  // Vinicius + Bellingham. Before the fix this returned
  // {text: null, action: "skip"} — the true breaking draft discarded.
  stubCfg = {
    bundle: { leagues: [{ matches: [
      { id: 9301, home: { name: "Real Madrid" }, away: { name: "Barcelona" } },
    ] }] },
    details: { 9301: { header: { status: { finished: true } }, content: { matchFacts: { events: { events: [
      { type: "Goal", isHome: true, player: { name: "Vinicius Junior" } },
      { type: "Goal", isHome: true, player: { name: "Jude Bellingham" } },
    ] } } } } },
    fail: false,
  };
  const env = {};
  const body = "فاز ريال مدريد بثنائية نظيفة على برشلونة.";
  const picked = { title: "Real Madrid 2-0 Barcelona: Vinicius and Bellingham score", description: "Vinicius Junior and Jude Bellingham scored as Real Madrid beat Barcelona 2-0." };
  const r = await crosscheckBreakingScorers(env, body, picked, {});
  check("e2e: فاز...بثنائية draft is NOT skipped any more",
    r.action !== "skip" && r.text !== null && r.text.includes("بثنائية"),
    JSON.stringify(r));
}
globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
