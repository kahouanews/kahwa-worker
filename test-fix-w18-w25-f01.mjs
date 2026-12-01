// test-fix-w18-w25-f01.mjs — fix-everything slice w18, brief kahwa-worker-w25-F01:
// The recipient test counted ANY ل-word longer than 2 chars after the
// prize noun as a recipient, so "تعيد اللقب لكن …" / "… لاعب …" /
// "… لذلك …" excused a reversed verb. Those words are never a
// recipient; "للمرة" intentionally still is (on-pitch regain).
// Run: node test-fix-w18-w25-f01.mjs
import { checkRestorationVerbs } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const COURT = "بعد قرار صادر عن محكمة التحكيم الرياضي.";
// Skeleton: active verb + prize + stopword within the 3-token window.
const withStop = (w) => checkRestorationVerbs(`السنغال تعيد لقب البطولة ${w} القرار النهائي`, COURT);

// Every stopword must NOT excuse the reversed verb.
for (const w of ["لكن", "لقاء", "لاعب", "لاعبة", "لاعبين", "لاعبو", "لعبة", "لهذا", "لذلك"]) {
  const r = withStop(w);
  check(`stopword '${w}' does not excuse the verb`, r.ok === false && (r.bad || [])[0]?.includes("تعيد"), JSON.stringify(r));
}
// Real recipients still excuse.
const r1 = checkRestorationVerbs("الاتحاد يعيد اللقب للسنغال بعد القرار", COURT);
check("real recipient 'للسنغال' still excuses", r1.ok === true, JSON.stringify(r1));
const r2 = checkRestorationVerbs("أعاد الاتحاد اللقب إلى السنغال", "أعاد الاتحاد الدولي اللقب إلى السنغال بعد قرار المحكمة.");
check("recipient 'إلى السنغال' still excuses", r2.ok === true, JSON.stringify(r2));
// "للمرة" intentionally still accepted (on-pitch regain, per the comment).
const r3 = checkRestorationVerbs("السنغال تعيد لقب البطولة للمرة الثانية", COURT);
check("'للمرة' still accepted", r3.ok === true, JSON.stringify(r3));
// Live-post anchor still fails.
const r4 = checkRestorationVerbs("السنغال تُعيد لقب كأس الأمم الأفريقية 2025", "بعد عشرة أشهر من نهائي كأس الأمم الأفريقية 2025، أعيدت السنغال كبطلة للمسابقة بموجب قرار صادر عن محكمة التحكيم الرياضي.");
check("live Senegal post still FAILS", r4.ok === false, JSON.stringify(r4));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
