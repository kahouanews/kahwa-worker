// test-w6w41-slot-scorer.mjs — slot-scorer fixes (wave 6, w6w41, 1 Dec 2026).
//
// Prior findings implemented (all re-verified STILL LIVE on main 5a39d342
// before the fix; probes in work/wave6/w6w41/probe.mjs):
//   w45-F01 (B): "يوقع عقدا" double-counted announce + transfer (35); "وقّع" dead.
//   w45-F02 (B, PARTIAL): SLOT_SCORE_RE scored ISO dates / year ranges as results.
//   w46-F03 (B): hasNamedPerson counted places/institutions as people.
//   w46-F04 (C): bare "accuse" (plural subjects) scored 0.
// NOT fixed here (trio-tracked, systemic): Q-004 P1-5 substring matching,
// Q-004 P1-6 hamza fold (w46-F01/F02) — re-verified still live, no change.
//   node test-w6w41-slot-scorer.mjs   (exit 0 = all pass)
import { scoreSlotItem, hasConcreteFact } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const score = (title) => scoreSlotItem({ title, description: "" });
const eq = (r, s, reasons) => r.score === s && JSON.stringify(r.reasons) === JSON.stringify(reasons);

// ---------- w45-F01: one signing phrase earns one signal ----------
check("F01 signing phrase scores transfer only (was 35)",
  eq(score("لاعب يوقع عقدا جديدا"), 20, ["transfer"]));
check("F01 signing + club reaches exactly 25 (was 40)",
  eq(score("ريال مدريد يوقع عقدا مع مبابي"), 25, ["transfer", "club-team"]));
check("F01 past-tense signing with عقد still fires via TRANSFER",
  eq(score("النادي وقع عقدا مع اللاعب الجديد"), 20, ["transfer"]));
check("F01 transfer control unchanged",
  eq(score("ريال مدريد يتعاقد مع مبابي"), 25, ["transfer", "club-team"]));
check("F01 announce verb intact (يعلن)",
  eq(score("النادي يعلن عن مدرب جديد"), 15, ["announce-verb"]));
check("F01 no over-fire: 'وقع زلزال' earns no signing signal",
  eq(score("وقع زلزال قوي في المنطقة"), 10, ["event-noun"]));

// ---------- w45-F02 (partial): dates are not scorelines ----------
check("F02 ISO date no longer scores as a result (was 40)",
  eq(score("مباراة 2026-11-30 في الملعب"), 10, ["digit"]));
check("F02 DD-MM-YYYY no longer scores as a result",
  eq(score("مباراة 30-11-2026 في الملعب"), 10, ["digit"]));
check("F02 year range no longer scores as a result",
  eq(score("تقرير كأس العالم 2024-2026"), 20, ["digit", "top-competition"]));
check("F02 scoreline control unchanged (2-1)",
  eq(score("ريال مدريد يفوز 2-1 على برشلونة"), 60, ["score", "result-verb", "digit", "club-team"]));
check("F02 NBA scoreline control unchanged (112-98)",
  eq(score("Lakers beat Celtics 112-98 in overtime"), 55, ["score", "result-verb", "digit"]));
check("F02 spaced scoreline still fires (2 - 1)",
  eq(score("Real Madrid 2 - 1 Barcelona"), 45, ["score", "digit", "club-team"]));
check("F02 residual FIXED (fix-everything w07): '10-12 ديسمبر' date range no longer scores (was 50)",
  eq(score("مؤتمر صحفي 10-12 ديسمبر"), 20, ["event-noun", "digit"]));
check("F02 facts gate still passes an ISO-date title via the digit branch",
  hasConcreteFact({ title: "مباراة 2026-11-30 في الملعب", description: "" }) === true);

// ---------- w46-F03: places are not people ----------
check("F03 accusation against a place no longer earns named-person (was 30)",
  eq(score("Club accuses Europe of bias"), 20, ["accusation"]));
check("F03 bare-accusation control unchanged",
  eq(score("Club accuses referee of bias"), 20, ["accusation"]));
check("F03 real named persons still earn the bonus",
  eq(score("Shevchenko accuses Mudryk camp of baseless slander"), 30, ["accusation", "named-person"]));
check("F03 institution (United Nations) is not a person",
  eq(score("United Nations accuses Iran of bias"), 25, ["accusation", "news-entity"]));
check("F03 person + club name still earn the bonus ('Club' stopped, 'Brugge' counts)",
  eq(score("Mudryk accuses Club Brugge of bias"), 30, ["accusation", "named-person"]));

// ---------- w46-F04: bare 'accuse' ----------
check("F04 plural-subject accusation fires (was 5)",
  eq(score("Arsenal accuse Europe's elite of bias"), 25, ["accusation", "club-team"]));
check("F04 possessive does not smuggle a place back in (no named-person above)",
  score("Arsenal accuse Europe's elite of bias").reasons.includes("named-person") === false);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
