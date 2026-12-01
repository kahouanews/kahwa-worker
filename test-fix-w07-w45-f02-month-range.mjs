// Regression tests: w45-F02 residual — SLOT_SCORE_RE scores a date range
// followed by a month name as a match result (fix-everything w07, 1 Dec 2026).
// Wave-6 w6w41 excluded ISO dates / year ranges but left "10-12 ديسمبر"
// scoring 50 (pinned as a residual in test-w6w41-slot-scorer.mjs).
// hasScoreline() now rejects a digits-digits match whose next word is a
// month name (Arabic or English). A bare range ("10-12" with no month)
// still scores: it is genuinely ambiguous with a scoreline.
// Run: node test-fix-w07-w45-f02-month-range.mjs  (from repo root)
import { scoreSlotItem, hasConcreteFact } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const score = (title) => scoreSlotItem({ title, description: "" });
const eq = (r, s, reasons) => r.score === s && JSON.stringify(r.reasons) === JSON.stringify(reasons);

check("date range + Arabic month no longer scores (was 50)",
  eq(score("مؤتمر صحفي 10-12 ديسمبر"), 20, ["event-noun", "digit"]));
check("date range + January (Arabic) no longer scores",
  eq(score("مؤتمر صحفي 10-12 يناير"), 20, ["event-noun", "digit"]));
check("date range + English month no longer scores",
  score("Press conference 5-7 January in Madrid").reasons.includes("score") === false,
  JSON.stringify(score("Press conference 5-7 January in Madrid")));
check("scoreline control unchanged (2-1)",
  eq(score("ريال مدريد يفوز 2-1 على برشلونة"), 60, ["score", "result-verb", "digit", "club-team"]));
check("NBA scoreline control unchanged (112-98)",
  eq(score("Lakers beat Celtics 112-98 in overtime"), 55, ["score", "result-verb", "digit"]));
check("spaced scoreline still fires (2 - 1)",
  eq(score("Real Madrid 2 - 1 Barcelona"), 45, ["score", "digit", "club-team"]));
check("bare range with no month still scores (ambiguous with a scoreline)",
  score("مؤتمر صحفي 10-12").reasons.includes("score") === true,
  JSON.stringify(score("مؤتمر صحفي 10-12")));
check("score followed later by a month still fires ('2-1 في ديسمبر')",
  score("ريال مدريد يفوز 2-1 في ديسمبر").reasons.includes("score") === true,
  JSON.stringify(score("ريال مدريد يفوز 2-1 في ديسمبر")));
check("ISO date control unchanged (no score)",
  eq(score("مباراة 2026-11-30 في الملعب"), 10, ["digit"]));
check("facts gate: date-range title still passes via the digit branch",
  hasConcreteFact({ title: "مؤتمر صحفي 10-12 ديسمبر", description: "" }) === true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
