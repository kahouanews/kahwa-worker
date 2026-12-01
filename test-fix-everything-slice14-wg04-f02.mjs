// test-fix-everything-slice14-wg04-f02.mjs — wg04-F02: "JS El Biar" mapped to
// the wrong Arabic club name ("جمعية الأبيار", Association) in BOTH tables.
// The club is Jeunesse Sportive d'El Biar — JS = Jeunesse = شبيبة (Arabic
// Wikipedia + the club's own site: شبيبة الأبيار; both audited qdelta
// versions already carried the correct value — this copy had regressed).
// Run: node test-fix-everything-slice14-wg04-f02.mjs (exit 0 = all pass)
import { teamLookup } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

check("JS El Biar renders as شبيبة الأبيار", teamLookup("JS El Biar") === "شبيبة الأبيار", JSON.stringify(teamLookup("JS El Biar")));
check("wrong value is gone", teamLookup("JS El Biar") !== "جمعية الأبيار", JSON.stringify(teamLookup("JS El Biar")));
check("JS Kabylie pattern still holds", teamLookup("JS Kabylie") === "شبيبة القبائل", JSON.stringify(teamLookup("JS Kabylie")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
