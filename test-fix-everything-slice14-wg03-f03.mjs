// test-fix-everything-slice14-wg03-f03.mjs — wg03-F03: one player, two Arabic
// renderings — André-Frank Zambo Anguissa vs Frank Anguissa. Both keys now
// share the full rendering (Opus qdelta minimal fix), so the name on the
// goal card no longer depends on which spelling the source sends.
// Run: node test-fix-everything-slice14-wg03-f03.mjs (exit 0 = all pass)
import { playerLookup } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

check("full name renders in full", playerLookup("André-Frank Zambo Anguissa") === "أندريه فرانك زامبو أنغيسا", JSON.stringify(playerLookup("André-Frank Zambo Anguissa")));
check("short name renders the same", playerLookup("Frank Anguissa") === "أندريه فرانك زامبو أنغيسا", JSON.stringify(playerLookup("Frank Anguissa")));
check("both spellings agree", playerLookup("Frank Anguissa") === playerLookup("André-Frank Zambo Anguissa"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
