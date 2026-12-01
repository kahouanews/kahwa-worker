// test-w09-w59-F01-2026-12-01.mjs — w59-F01: storyClasses must catch
// the common Arabic plurals غرامات (ban), جوائز (award) and وفيات
// (death), which the ة-final singular patterns miss after normArKey
// (غرامة -> غرامه is not inside الغرامات).
//   node test-w09-w59-F01-2026-12-01.mjs   (exit 0 = all pass)
import { storyClasses } from "./worker.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

// Brief-verbatim misses (all [] on pristine main).
check("plural الغرامات -> ban",
  JSON.stringify(storyClasses("النادي دفع الغرامات المالية")) === JSON.stringify(["ban"]),
  JSON.stringify(storyClasses("النادي دفع الغرامات المالية")));
check("plural جوائز -> award",
  JSON.stringify(storyClasses("حصل اللاعب على جوائز كثيرة")) === JSON.stringify(["award"]),
  JSON.stringify(storyClasses("حصل اللاعب على جوائز كثيرة")));
check("plural وفيات -> death",
  JSON.stringify(storyClasses("وفيات في حادث سير")) === JSON.stringify(["death"]),
  JSON.stringify(storyClasses("وفيات في حادث سير")));
// Positive controls (already hit on pristine main).
check("control الإصابات -> injury",
  JSON.stringify(storyClasses("الإصابات تضرب الفريق")) === JSON.stringify(["injury"]));
check("control العقوبات -> ban",
  JSON.stringify(storyClasses("العقوبات على النادي")) === JSON.stringify(["ban"]));
check("control singular غرامة -> ban",
  JSON.stringify(storyClasses("غرامة مالية على النادي")) === JSON.stringify(["ban"]));
check("control singular جائزة -> award",
  JSON.stringify(storyClasses("فاز اللاعب بجائزة أفضل لاعب")) === JSON.stringify(["award"]));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
