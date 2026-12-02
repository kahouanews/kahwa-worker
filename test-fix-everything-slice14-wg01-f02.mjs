// test-fix-everything-slice14-wg01-f02.mjs — wg01-F02: env_kickoff comment
// contradicts its value ("kickoffs off" while the flag is true). A future
// editor reading the comment could "fix" the value to false and silently
// kill all kickoff posts. Fix: port the corrected comment already live in
// kahwa-goalbot main worker.js L13 (comment-only, no behaviour change).
// Run: node test-fix-everything-slice14-wg01-f02.mjs (exit 0 = all pass)
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const src = readFileSync(new URL("./goalbot-worker.js", import.meta.url), "utf8");
const line = src.split("\n").find((l) => l.includes("env_kickoff ="));

check("env_kickoff line exists", typeof line === "string", "");
check("value is still true (kickoffs ON)", /const env_kickoff = true;/.test(line || ""), JSON.stringify(line));
check("comment no longer says kickoffs are off", !/kickoffs off/.test(line || ""), JSON.stringify(line));
check("comment says kickoffs ON", /kickoffs ON/.test(line || ""), JSON.stringify(line));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
