// test-fix-everything-slice14-wg03-f01.mjs — wg03-F01: worker-copy PLAYERS_AR
// is stale — 94 players missing vs kahwa-goalbot main, so those scorers
// fall through to the unverified transliteration path. Fix: sync the 93
// missing keys verbatim from goalbot main. The 94th, "Juan Caballero", is
// EXCLUDED: goalbot's value "خوان كابال" is Cabal's rendering, wrong for
// Caballero — it needs a trio ruling, not a blind copy.
// Run: node test-fix-everything-slice14-wg03-f01.mjs (exit 0 = all pass)
import { playerLookup } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

check("Mitrovic resolves", playerLookup("Aleksandar Mitrović") === "ألكسندر ميتروفيتش", JSON.stringify(playerLookup("Aleksandar Mitrović")));
check("Firmino resolves", playerLookup("Roberto Firmino") === "روبرتو فيرمينو", JSON.stringify(playerLookup("Roberto Firmino")));
check("Ivan Toney resolves", playerLookup("Ivan Toney") === "إيفان توني", JSON.stringify(playerLookup("Ivan Toney")));
check("Akram Afif resolves", playerLookup("Akram Afif") === "أكرم عفيف", JSON.stringify(playerLookup("Akram Afif")));
check("Franck Kessie resolves", playerLookup("Franck Kessié") === "فرانك كيسي", JSON.stringify(playerLookup("Franck Kessié")));
check("Renan Lodi resolves", playerLookup("Renan Lodi") === "رينان لودي", JSON.stringify(playerLookup("Renan Lodi")));
check("Xavi Hernandez resolves", playerLookup("Xavi Hernández") === "تشافي هيرنانديز", JSON.stringify(playerLookup("Xavi Hernández")));
check("Juan Cabal resolves (synced)", playerLookup("Juan Cabal") === "خوان كابال", JSON.stringify(playerLookup("Juan Cabal")));
check("Juan Caballero NOT synced with Cabal's value", playerLookup("Juan Caballero") !== "خوان كابال", JSON.stringify(playerLookup("Juan Caballero")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
