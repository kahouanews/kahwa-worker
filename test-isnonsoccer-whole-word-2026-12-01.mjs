// test-isnonsoccer-whole-word-2026-12-01.mjs — isNonSoccerSports whole-word
// regression test (wave 6 agent w6w02, 1 Dec 2026).
//
// Prior finding: Q-004 APPLY2 (Opus part 1, 30 Nov 2026) fixed L207
// `t.includes(w)` -> whole-word `\b` match on the improved-785a5895 branch,
// but the fix was NEVER merged to main: live main 5a39d342 still used
// `includes`, so a soccer story mentioning "conflict", "influence",
// "inflation" ("nfl" inside) or "unbalanced" ("nba" inside) was wrongly
// dropped from the sports page by pickFreshItem (L7762). This test pins
// the whole-word behaviour on the live code.
// Run: node test-isnonsoccer-whole-word-2026-12-01.mjs
import { isNonSoccerSports, NON_SOCCER_SPORTS } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// The list is Latin letters + spaces only, so `\b` word boundaries are
// ASCII-safe here (unlike the Arabic terms in BANNED / containsBanned,
// where plain `\b` is WRONG — see APPLY2 "NOT fixed here").
check("list is regex-safe (letters/spaces only)",
  NON_SOCCER_SPORTS.every((w) => /^[a-z ]+$/.test(w)));

// Must NOT match: soccer stories whose words merely contain a marker.
check("conflict does not match nfl", isNonSoccerSports("conflict in the midfield") === false);
check("influence does not match nfl", isNonSoccerSports("influence of the coach") === false);
check("inflation does not match nfl", isNonSoccerSports("inflation worries") === false);
check("unbalanced does not match nba", isNonSoccerSports("unbalanced defence") === false);
check("Real Madrid story kept", isNonSoccerSports("Real Madrid win the clasico") === false);
check("ordinary football story kept", isNonSoccerSports("ordinary football story") === false);
check("empty string kept", isNonSoccerSports("") === false);
check("null input kept", isNonSoccerSports(null) === false);
check("glued NFLPlayoffs is not a marker", isNonSoccerSports("NFLPlayoffs") === false);

// Must still match: genuine non-soccer markers, any case.
check("NFL matches", isNonSoccerSports("NFL playoffs tonight") === true);
check("NBA matches", isNonSoccerSports("NBA finals preview") === true);
check("super bowl matches", isNonSoccerSports("super bowl sunday") === true);
check("college football matches", isNonSoccerSports("college football rankings") === true);
check("Stanley Cup matches", isNonSoccerSports("Stanley Cup final") === true);
check("March Madness matches", isNonSoccerSports("March Madness bracket") === true);
check("PGA Tour matches", isNonSoccerSports("PGA Tour leaderboard") === true);
check("Nascar matches", isNonSoccerSports("Nascar race results") === true);
check("NHL matches", isNonSoccerSports("NHL trade deadline") === true);
check("NCAA matches", isNonSoccerSports("NCAA tournament") === true);
check("World Series matches", isNonSoccerSports("World Series game 7") === true);
check("MLB matches", isNonSoccerSports("MLB scores") === true);
check("lowercase nfl matches", isNonSoccerSports("the nfl draft") === true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
