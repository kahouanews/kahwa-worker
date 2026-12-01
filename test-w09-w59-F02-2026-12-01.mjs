// test-w09-w59-F02-2026-12-01.mjs — w59-F02: firstOrgId (via
// storyEntity) must resolve a padded org alias followed by punctuation
// (",", ":") instead of requiring a literal trailing space.
//   node test-w09-w59-F02-2026-12-01.mjs   (exit 0 = all pass)
import { storyEntity } from "./worker.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

// Brief-verbatim misses (team id, not the org, on pristine main).
check("'Al-Ahly, CAF, and the appeal' -> caf",
  storyEntity("Al-Ahly, CAF, and the appeal", "Al-Ahly, CAF, and the appeal") === "caf",
  JSON.stringify(storyEntity("Al-Ahly, CAF, and the appeal", "Al-Ahly, CAF, and the appeal")));
check("'CAF: Zamalek appeal' -> caf",
  storyEntity("CAF: Zamalek appeal", "CAF: Zamalek appeal") === "caf",
  JSON.stringify(storyEntity("CAF: Zamalek appeal", "CAF: Zamalek appeal")));
check("'WADA, IOC and FIFA meet in Paris' -> wada (earliest)",
  storyEntity("WADA, IOC and FIFA meet in Paris", "WADA, IOC and FIFA meet in Paris") === "wada",
  JSON.stringify(storyEntity("WADA, IOC and FIFA meet in Paris", "WADA, IOC and FIFA meet in Paris")));
// Controls (already correct on pristine main).
check("control 'CAF charges Zamalek' -> caf",
  storyEntity("CAF charges Zamalek", "CAF charges Zamalek") === "caf");
check("control 'The FA confirms new rules' -> fa",
  storyEntity("The FA confirms new rules", "The FA confirms new rules") === "fa",
  JSON.stringify(storyEntity("The FA confirms new rules", "The FA confirms new rules")));
// Guard: "caf" inside another word must NOT match (cafe -> fifa, not caf).
check("guard 'Cafe owner meets FIFA boss' -> fifa (no caf substring match)",
  storyEntity("Cafe owner meets FIFA boss", "Cafe owner meets FIFA boss") === "fifa",
  JSON.stringify(storyEntity("Cafe owner meets FIFA boss", "Cafe owner meets FIFA boss")));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
