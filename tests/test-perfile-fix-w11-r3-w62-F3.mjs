// Regression tests: w62-F3 (record half) — "record" as a plain substring in
// scoreBreakingItem matched "recorded"/"recording", so a routine match
// report ("Real Madrid officially recorded a win over Barcelona") earned
// phantom +15 "record" and cleared the 50 threshold with official +
// big-club (live probe on main 39c468eb: 55). Latin "record" now matches
// as a whole word (\brecord(s)?\b — record/records keep points, and
// "record-breaking" still counts since the hyphen is a word boundary);
// Arabic "رقم قياسي" stays a substring match (affixation requires it).
// Value (+15) and threshold untouched.
// SCOPE: the "inter" half of this brief is NOT changed here — merged PR
// #315 (w61-F03, 34f1712e) already owns the big-club line (L11240 on
// 88f3a654). The Inter-Milan control below pins only that the untouched
// line still works, and it stays 30 after #315 ("Inter" is a whole word
// there).
// Run: node tests/test-perfile-fix-w11-r3-w62-F3.mjs  (from repo root)
// APPLIED round 4 (w12) 2 Dec 2026 onto main 88f3a654: banked in round 3
// (w11) after an execution-risk check stopped the clone step; re-verified
// live on 88f3a654 (probe-live-88f3a654.mjs: brief case 55, genuine-record
// 55, Arabic 25, control 20 — all reproduced) and run patched +
// pristine-control + neighbours before the PR.
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function loadWorker() {
  const src = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "w62f3-test-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { scoreBreakingItem };\n");
  return import(pathToFileURL(file).href);
}
const { scoreBreakingItem } = await loadWorker();

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const bScore = (title, description = "") => scoreBreakingItem({ title, description });
const hasRecord = (r) => r.reasons.includes("record");
const noRecord = (r) => !r.reasons.includes("record");

// --- Brief case + "recorded"/"recording" false positives (FAIL on pristine) ---
let r = bScore("Real Madrid officially recorded a win over Barcelona");
check("\"Real Madrid officially recorded a win over Barcelona\" scores 40, no record (was 55)", r.score === 40 && noRecord(r) && r.reasons.includes("official") && r.reasons.includes("big-club"), JSON.stringify(r));
r = bScore("Real Madrid recorded a win over Barcelona");
check("\"Real Madrid recorded a win over Barcelona\" scores 10, no record (was 25)", r.score === 10 && noRecord(r), JSON.stringify(r));
r = bScore("Barcelona recorded three wins in a row");
check("\"Barcelona recorded three wins in a row\" scores 10, no record (was 25)", r.score === 10 && noRecord(r), JSON.stringify(r));
r = bScore("Real Madrid beat Barcelona", "Madrid officially recorded a win");
check("recorded in DESCRIPTION only: scores 40, no record (was 55)", r.score === 40 && noRecord(r) && r.reasons.includes("official"), JSON.stringify(r));
r = bScore("Real Madrid recording another win");
check("\"Real Madrid recording another win\" scores 10, no record (was 25)", r.score === 10 && noRecord(r), JSON.stringify(r));
r = bScore("Unrecorded footage of Real Madrid win");
check("\"Unrecorded footage of Real Madrid win\" scores 10, no record (was 25)", r.score === 10 && noRecord(r), JSON.stringify(r));

// --- Genuine "record" still counts (pass on pristine too) ---
r = bScore("Messi breaks scoring record in World Cup final");
check("\"Messi breaks scoring record in World Cup final\" still 55 with record", r.score === 55 && hasRecord(r), JSON.stringify(r));
r = bScore("New world records set at the championships");
check("\"New world records set at the championships\" still 15 with record (plural)", r.score === 15 && hasRecord(r), JSON.stringify(r));
r = bScore("Record-breaking night for Real Madrid");
check("\"Record-breaking night for Real Madrid\" still 25 with record (hyphen boundary)", r.score === 25 && hasRecord(r), JSON.stringify(r));
r = bScore("Real Madrid set a new record against Barcelona");
check("\"Real Madrid set a new record against Barcelona\" still 25 with record", r.score === 25 && hasRecord(r), JSON.stringify(r));
r = bScore("The record books show Real Madrid lead");
check("\"The record books show Real Madrid lead\" still 25 with record", r.score === 25 && hasRecord(r), JSON.stringify(r));
r = bScore("Record win for Real Madrid");
check("\"Record win for Real Madrid\" still 25 with record (whole-word adjective)", r.score === 25 && hasRecord(r), JSON.stringify(r));
r = bScore("Messi stars in World Cup final", "he set a new record");
check("genuine record in DESCRIPTION still counts: 55 with record", r.score === 55 && hasRecord(r), JSON.stringify(r));
r = bScore("ريال مدريد يحقق رقم قياسي جديد");
check("Arabic \"ريال مدريد يحقق رقم قياسي جديد\" still 25 with record", r.score === 25 && hasRecord(r), JSON.stringify(r));

// --- Untouched big-club line still works (NOT this PR's scope; #315 owns it) ---
r = bScore("Inter Milan win Serie A derby");
check("\"Inter Milan win Serie A derby\" still 30 with big-club (untouched line)", r.score === 30 && r.reasons.includes("big-club"), JSON.stringify(r));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
