// test-fix-everything-slice14-wg03-f02.mjs — wg03-F02: PLAYERS_AR value
// conflicts between the worker copy and kahwa-goalbot main. Press-verified
// 1 Dec 2026 (Kooora, Al-Ahram, Reuters, Al Jazeera, Asharq, Arriyadiyah):
// - Esposito (both brothers): press uses إسبوزيتو (ز) — the WORKER copy
//   is already correct; goalbot's إسبوسيتو (س) is the misspelling, and the
//   fix for it belongs to the goalbot repo, not this file. Asserted here
//   as already-correct so the conflict cannot silently flip.
// - Samú Costa: press mononym is "سامو كوستا" (goalbot) — worker's
//   "صموئيل كوستا" (full name Samuel) is fixed to it.
// - Himad Abdelli: press is unanimous "حيماد عبدلي" (goalbot) — worker's
//   "حمد عبدلي" is fixed to it.
// Run: node test-fix-everything-slice14-wg03-f02.mjs (exit 0 = all pass)
import { playerLookup } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

check("Samu Costa uses the press mononym", playerLookup("Samú Costa") === "سامو كوستا", JSON.stringify(playerLookup("Samú Costa")));
check("Himad Abdelli uses the press spelling", playerLookup("Himad Abdelli") === "حيماد عبدلي", JSON.stringify(playerLookup("Himad Abdelli")));
check("Sebastiano Esposito keeps press-correct ز", playerLookup("Sebastiano Esposito") === "سيباستيانو إسبوزيتو", JSON.stringify(playerLookup("Sebastiano Esposito")));
check("Pio Esposito keeps press-correct ز", playerLookup("Pio Esposito") === "بيو إسبوزيتو", JSON.stringify(playerLookup("Pio Esposito")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
