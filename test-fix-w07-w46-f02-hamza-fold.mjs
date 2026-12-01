// Regression tests: w46-F02 — stripDiacritics has no hamza fold, hamza-less
// Arabic wires score 0 (fix-everything w07, 1 Dec 2026). stripDiacritics now
// folds hamza seats to bare alif, alef maksura to yeh and drops tatweel
// (the file's own normTemporalAr / normArKey fold), and the SLOT_* lists
// are stored in the same folded form — so a hamza-less wire earns the same
// signals as a hamza'd one.
// Run: node test-fix-w07-w46-f02-hamza-fold.mjs  (from repo root)
import { scoreSlotItem } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const score = (title) => scoreSlotItem({ title, description: "" });
const eq = (r, s, reasons) => r.score === s && JSON.stringify(r.reasons) === JSON.stringify(reasons);

check("hamza'd announce + entity scores 30 (control)",
  eq(score("أعلنت إيران عن محادثات جديدة"), 30, ["announce-verb", "event-noun", "news-entity"]));
check("hamza-less wire scores the same 30 (was 10)",
  eq(score("اعلنت ايران عن محادثات جديدة"), 30, ["announce-verb", "event-noun", "news-entity"]));
check("hamza'd event noun scores 10 (control)",
  eq(score("إصابة خطيرة للاعب"), 10, ["event-noun"]));
check("hamza-less event noun scores 10 (was 0)",
  eq(score("اصابة خطيرة للاعب"), 10, ["event-noun"]));
check("hamza'd report verb scores 15 (control)",
  eq(score("أكد المدرب جاهزية الفريق"), 15, ["report-verb"]));
check("hamza-less report verb scores 15 (was 0)",
  eq(score("اكد المدرب جاهزية الفريق"), 15, ["report-verb"]));
check("folded competition name still fires (كأس العالم)",
  score("نهائي كأس العالم يقام في نيويورك").reasons.includes("top-competition") === true,
  JSON.stringify(score("نهائي كأس العالم يقام في نيويورك")));
check("folded transfer phrase still fires (انتقل إلى)",
  score("اللاعب انتقل إلى ريال مدريد").reasons.includes("transfer") === true,
  JSON.stringify(score("اللاعب انتقل إلى ريال مدريد")));
check("alef-maksura fold: 'نفى' and 'نفي' both fire the report verb",
  score("النادي نفى الشائعات").reasons.includes("report-verb") === true
  && score("النادي نفي الشائعات").reasons.includes("report-verb") === true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
