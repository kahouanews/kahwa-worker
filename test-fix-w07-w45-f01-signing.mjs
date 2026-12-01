// Regression tests: w45-F01 residual — past-tense signing "وقّع/وقع مع X"
// scored 0 (fix-everything w07, 1 Dec 2026). Wave-6 w6w41 fixed the
// double count ("يوقع عقدا" was 35) by dropping "يوقع"/"وقّع" from the
// announce list and deliberately NOT adding bare "وقع" ("وقع زلزال").
// This completes it: TRANSFER gains the precise phrase "وقع مع "
// (trailing space, so "وقع معه حادث" does not fire). Present-tense
// "يوقع مع X" contains it as a substring, so both tenses earn one +20.
// Run: node test-fix-w07-w45-f01-signing.mjs  (from repo root)
import { scoreSlotItem } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const score = (title) => scoreSlotItem({ title, description: "" });
const eq = (r, s, reasons) => r.score === s && JSON.stringify(r.reasons) === JSON.stringify(reasons);

check("past-tense signing with shadda fires transfer (was 0)",
  eq(score("النادي وقّع مع اللاعب الجديد"), 20, ["transfer"]));
check("past-tense signing without shadda fires transfer (was 0)",
  eq(score("النادي وقع مع اللاعب الجديد"), 20, ["transfer"]));
check("present-tense signing with مع fires transfer once (no double count)",
  eq(score("اللاعب يوقع مع النادي الجديد"), 20, ["transfer"]));
check("signing phrase + club reaches 25",
  eq(score("ريال مدريد وقع مع مبابي"), 25, ["transfer", "club-team"]));
check("w6w41 control: 'يوقع عقدا' still transfer only (was 35)",
  eq(score("لاعب يوقع عقدا جديدا"), 20, ["transfer"]));
check("w6w41 control: 'وقع عقدا' still transfer",
  eq(score("النادي وقع عقدا مع اللاعب الجديد"), 20, ["transfer"]));
check("no over-fire: 'وقع معه حادث' earns no transfer signal",
  score("وقع معه حادث سير أدى إلى مقتل 3").reasons.includes("transfer") === false,
  JSON.stringify(score("وقع معه حادث سير أدى إلى مقتل 3")));
check("w6w41 control: 'وقع زلزال' earns no signing signal",
  eq(score("وقع زلزال قوي في المنطقة"), 10, ["event-noun"]));
check("w6w41 control: transfer phrase unchanged",
  eq(score("ريال مدريد يتعاقد مع مبابي"), 25, ["transfer", "club-team"]));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
