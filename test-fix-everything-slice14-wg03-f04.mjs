// test-fix-everything-slice14-wg03-f04.mjs — wg03-F04: one player, two Arabic
// renderings — Yann Aurel Bisseck vs Yann Bisseck. Both keys now share the
// full rendering, so the name no longer depends on the source spelling.
// Run: node test-fix-everything-slice14-wg03-f04.mjs (exit 0 = all pass)
import { playerLookup } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

check("full name renders in full", playerLookup("Yann Aurel Bisseck") === "يان أوريل بيسيك", JSON.stringify(playerLookup("Yann Aurel Bisseck")));
check("short name renders the same", playerLookup("Yann Bisseck") === "يان أوريل بيسيك", JSON.stringify(playerLookup("Yann Bisseck")));
check("both spellings agree", playerLookup("Yann Bisseck") === playerLookup("Yann Aurel Bisseck"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
