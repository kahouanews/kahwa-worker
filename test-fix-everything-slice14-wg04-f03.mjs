// test-fix-everything-slice14-wg04-f03.mjs — wg04-F03: 26 TEAMS_EXTRA entries
// duplicate TEAMS keys with identical values (dead data — the merge loop
// skips them for TEAMS and teamIndexAdd is a no-op for them). Removing them
// changes no rendering; it only stops a future correction from silently
// diverging between the two tables (see wg04-F01/F02, fixed in both).
// Run: node test-fix-everything-slice14-wg04-f03.mjs (exit 0 = all pass)
import { readFileSync } from "node:fs";
import { teamLookup } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const src = readFileSync(new URL("./goalbot-worker.js", import.meta.url), "utf8");
function extract(marker) {
  const i = src.indexOf(marker);
  const s = src.indexOf("{", i);
  let d = 0, inS = false, esc = false, q = "";
  for (let j = s; j < src.length; j++) {
    const c = src[j];
    if (inS) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === q) inS = false; continue; }
    if (c === '"' || c === "'") { inS = true; q = c; continue; }
    if (c === "{") d++;
    if (c === "}") { d--; if (d === 0) return src.slice(s, j + 1); }
  }
  return null;
}
const teams = new Function("return (" + extract("const TEAMS = {") + ")")();
const extra = new Function("return (" + extract("const TEAMS_EXTRA = {") + ")")();
const overlap = Object.keys(extra).filter((k) => k in teams);

check("no TEAMS_EXTRA key duplicates a TEAMS key", overlap.length === 0, `overlap=${overlap.length}: ${overlap.slice(0, 5).join(",")}`);
check("TEAMS_EXTRA shrank by 26", Object.keys(extra).length === 263, `got ${Object.keys(extra).length}`);
for (const k of ["ASO Chlef", "CR Belouizdad", "JS Kabylie", "MC Alger", "PSG", "USM Alger"]) {
  check(`${k} still resolves via TEAMS`, typeof teamLookup(k) === "string" && teamLookup(k).length > 0, JSON.stringify(teamLookup(k)));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
