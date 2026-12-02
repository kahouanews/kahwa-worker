// test-banned-names-2026-12-02.mjs — BANNED_NAMES whole-word demonym coverage
// (trio Q4, APPLY17, 2 Dec 2026). Pins the eight Latin demonym terms added
// to BANNED_NAMES (moroccan(s), algerian(s), israeli(s), emirati(s)) and the
// whole-word behaviour of containsBanned. Run: node test-banned-names-2026-12-02.mjs
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "banned-test-"));
const file = join(dir, "worker-under-test.mjs");
writeFileSync(file, src + "\nexport { containsBanned };\n");
const { containsBanned } = await import(pathToFileURL(file).href);

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

for (const w of ["moroccan", "moroccans", "algerian", "algerians", "israeli", "israelis", "emirati", "emiratis"]) {
  check(`latin demonym "${w}" is banned`, containsBanned(`the ${w} team wins`) === true);
}
check("case-insensitive (ISRAELI)", containsBanned("The ISRAELI side") === true);
check("country names still banned (morocco, algeria)", containsBanned("morocco") === true && containsBanned("algeria") === true);
check("unrelated story passes", containsBanned("a normal football story about the league") === false);
check("whole-word: 'ils' must not match 'details'", containsBanned("the details of the match") === false);
check("whole-word: 'mad' must not match 'madrid'", containsBanned("real madrid win the derby") === false);
// Trio Q4 (APPLY20, Opus): "emirates" must NOT be banned — the stadium
// and the airline are not demonyms; "emirati" as a whole word does
// not match "emirates".
check("\"Moroccans\" is blocked", containsBanned("the Moroccans won the match") === true);
check("\"Emirates Stadium\" passes", containsBanned("match at Emirates Stadium tonight") === false);
check("\"Moroccanoil\" passes", containsBanned("Moroccanoil sponsors the event") === false);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
