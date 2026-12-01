// test-perfile-fix-wg35-f01.mjs — regression test for kahwa-worker wg35-F01.
// tsdbParseKo fabricated a midnight KO when TheSportsDB had no time: a missing
// strTime defaulted to "00:00:00", so the verifier treated midnight as a verified
// KO and overwrote ESPN's (correct) time. Missing time must return 0 (unknown).
// Run: node test-perfile-fix-wg35-f01.mjs (exit 0 = all pass; no network)
import { tsdbParseKo } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const MIDNIGHT = Date.parse("2026-12-01T00:00:00Z");

// The defect: both shapes returned midnight instead of 0.
check("missing strTime (empty string) -> 0, not midnight", tsdbParseKo({ dateEvent: "2026-12-01", strTimestamp: "", strTime: "" }) === 0, String(tsdbParseKo({ dateEvent: "2026-12-01", strTimestamp: "", strTime: "" })));
check("missing strTime (absent) -> 0, not midnight", tsdbParseKo({ dateEvent: "2026-12-01" }) === 0, String(tsdbParseKo({ dateEvent: "2026-12-01" })));
check("unparseable strTimestamp + missing strTime -> 0", tsdbParseKo({ dateEvent: "2026-12-01", strTimestamp: "garbage", strTime: "" }) === 0, String(tsdbParseKo({ dateEvent: "2026-12-01", strTimestamp: "garbage", strTime: "" })));

// Controls: real times still parse exactly as before.
check("strTime 19:00:00 -> 19:00Z", tsdbParseKo({ dateEvent: "2026-12-01", strTime: "19:00:00" }) === Date.parse("2026-12-01T19:00:00Z"));
check("strTime 19:00 (no seconds) -> 19:00Z", tsdbParseKo({ dateEvent: "2026-12-01", strTime: "19:00" }) === Date.parse("2026-12-01T19:00:00Z"));
check("live Eritrea row strTimestamp -> 16:00Z", tsdbParseKo({ strTimestamp: "2026-11-16T16:00:00" }) === Date.parse("2026-11-16T16:00:00Z"));
check("no dateEvent at all -> 0", tsdbParseKo({}) === 0);
check("explicit strTime 00:00:00 stays midnight (explicit data, not a fabrication)", tsdbParseKo({ dateEvent: "2026-12-01", strTime: "00:00:00" }) === MIDNIGHT);

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
