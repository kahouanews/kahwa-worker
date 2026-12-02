// test-fix-everything-slice14-wg04-f01.mjs — wg04-F01: "ES Mostaganem" mapped
// to the wrong Arabic club name ("اتحاد مستغانم", Union) in BOTH tables.
// The club is Espérance Sportive de Mostaganem — ES = Espérance = ترجي
// (Arabic Wikipedia: ترجي مستغانم; same in both TEAMS and TEAMS_EXTRA).
// Run: node test-fix-everything-slice14-wg04-f01.mjs (exit 0 = all pass)
import { teamLookup } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

check("ES Mostaganem renders as ترجي مستغانم", teamLookup("ES Mostaganem") === "ترجي مستغانم", JSON.stringify(teamLookup("ES Mostaganem")));
check("wrong value is gone", teamLookup("ES Mostaganem") !== "اتحاد مستغانم", JSON.stringify(teamLookup("ES Mostaganem")));
check("ES Tunis pattern still holds", teamLookup("ES Tunis") === "الترجي التونسي", JSON.stringify(teamLookup("ES Tunis")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
