// Phase 2 w15 — kahwa-worker-wg07-F01: parseScore() cut dotted / numbered
// team names at their own internal ". " (home "St. Pauli" -> "Pauli",
// away "1. FC Köln" -> "1", league "FC Köln. Bundesliga").
// Fix: port the goalbot copy's sentence-boundary machinery verbatim
// (TEAM_DOT_FRAG + sentDot + lastSentDot) and use it in parseScore.
// The port also carries the goalbot cut<0 guard: text beginning directly
// with the home team no longer loses its first character ("Barcelona" was
// sliced to "arcelona").
// NOTE on expectations: the brief's inputs carry a scorer-initial prefix
// ("X. "/"Y. ") that the goalbot reference ALSO preserves in `home`
// (verified verbatim from the goalbot chunks) — the defect is the CUT of
// the team name itself ("Pauli", "1"), not the prefix, so the assertions
// pin the goalbot-verbatim outputs.
// Run: node tests/test-w15-wg07-F01.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseScore } from "../goalbot-worker.js";

test("dotted team names survive on both sides", () => {
  const h = parseScore("GOAL 72' — X. St. Pauli 1–0 Bayern Munich. Bundesliga");
  assert.equal(h.home, "X. St. Pauli"); // was "Pauli" before the fix
  assert.equal(h.away, "Bayern Munich");
  assert.equal(h.league, "Bundesliga");
  const a = parseScore("GOAL 72' — Y. Bayern Munich 1–0 St. Pauli. Bundesliga");
  assert.equal(a.away, "St. Pauli"); // was "St" before the fix
  assert.equal(a.league, "Bundesliga"); // was "Pauli. Bundesliga"
  assert.equal(parseScore("🏁 FULLTIME — St. Pauli 1–0 Bayern Munich. Bundesliga").home, "St. Pauli");
});

test("numbered team names survive on both sides", () => {
  assert.equal(parseScore("GOAL 72' — Y. 1. FC Köln 1–0 Bayern Munich. Bundesliga").home, "Y. 1. FC Köln"); // was "FC Köln"
  const a = parseScore("GOAL 72' — Y. Bayern Munich 1–0 1. FC Köln. Bundesliga");
  assert.equal(a.away, "1. FC Köln"); // was "1"
  assert.equal(a.league, "Bundesliga"); // was "FC Köln. Bundesliga"
});

test("plain names and direct home-team start are unchanged", () => {
  assert.deepEqual(parseScore("GOAL 72' — X. Real Madrid 1–0 Barcelona. La Liga"), { home: "X. Real Madrid", hs: "1", as: "0", away: "Barcelona", league: "La Liga" });
  assert.equal(parseScore("Barcelona 1–0 Real Madrid. La Liga").home, "Barcelona");
  assert.equal(parseScore("No score here"), null);
});
