// Regression tests: w46-F01 — scoreSlotItem / hasConcreteFact substring
// matching (fix-everything w07, 1 Dec 2026). Latin signal words now match
// as whole words (slotTermMatches): "win" no longer fires inside "window",
// "ships" inside "championships", "how" inside "show" (explainer penalty),
// "NATO" inside "senator"/"Renato"/"Donato". Arabic terms keep substring
// matching (affixation requires it: "حكم" inside "الحكم").
// Run: node test-fix-w07-w46-f01-word-boundary.mjs  (from repo root)
import { scoreSlotItem, hasConcreteFact } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const score = (title) => scoreSlotItem({ title, description: "" });
const eq = (r, s, reasons) => r.score === s && JSON.stringify(r.reasons) === JSON.stringify(reasons);

check("'World Championships preview' earns no tech-launch (was 20 via ships)",
  eq(score("World Championships preview"), 0, []));
check("'Transfer window latest' earns transfer only (was 35, win-in-window gone)",
  eq(score("Transfer window latest"), 20, ["transfer"]));
check("'Stunning wonder as winger joins joint venture' earns announce only (was 30)",
  eq(score("Stunning wonder as winger joins joint venture"), 15, ["announce-verb"]));
check("'World Championships: stunning win for winger' earns result-verb only (was 35)",
  eq(score("World Championships: stunning win for winger"), 15, ["result-verb"]));
check("'Senator meets Renato Donato' earns nothing (was 5 via NATO substrings)",
  eq(score("Senator meets Renato Donato"), 0, []));
check("Arabic substring kept: 'الحكم يعلن قراره' still scores (was 25)",
  eq(score("الحكم يعلن قراره"), 25, ["announce-verb", "event-noun"]));
check("'Arsenal show their training ground' loses the explainer penalty (was -20 via how-in-show)",
  eq(score("Arsenal show their training ground"), 5, ["club-team"]));
check("standalone 'how' still penalises ('Arsenal show how they train')",
  eq(score("Arsenal show how they train"), 0, ["club-team", "explainer"]));
check("real 'how' explainer still penalised",
  score("Arsenal: how they train for the derby").reasons.includes("explainer") === true,
  JSON.stringify(score("Arsenal: how they train for the derby")));
check("whole-word controls: 'win' fires as a word",
  score("Real Madrid win the derby").reasons.includes("result-verb") === true);
check("whole-word controls: 'ships' fires as a word",
  score("SpaceX ships new Starship hardware").reasons.includes("tech-launch") === true,
  JSON.stringify(score("SpaceX ships new Starship hardware")));
check("facts gate: substring feature no longer passes on substrings alone",
  hasConcreteFact({ title: "World Championships preview", description: "" }) === false);
check("facts gate: real transfer word still passes",
  hasConcreteFact({ title: "Transfer window latest", description: "" }) === true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
