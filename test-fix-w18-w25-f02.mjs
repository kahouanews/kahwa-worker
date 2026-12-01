// test-fix-w18-w25-f02.mjs — fix-everything slice w18, brief kahwa-worker-w25-F02:
// checkRestorationContext's time list had no "الماضي"/"الموسم", so a
// regain phrased "خسر اللقب الموسم الماضي" failed with no-time even
// though it carries a time. Option (a) only: add both words. Do NOT
// add "الماضية" (folds to "الماضيه", wouldn't match); "السنة الماضية"
// already passes via "سنه". The خسر strip marker is NOT narrowed.
// Run: node test-fix-w18-w25-f02.mjs
import { checkRestorationContext } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// Brief's case: strip (خسر) + restore (محكمة) + time (الموسم الماضي).
const b = checkRestorationContext("استعاد الفريق اللقب بعد أن خسر اللقب الموسم الماضي", "أعادت محكمة التحكيم اللقب إلى الفريق.");
check("brief case: 'الموسم الماضي' supplies the time", b.ok === true, JSON.stringify(b));
// "الموسم" alone as the only time word.
const m = checkRestorationContext("بعد أن سحب الاتحاد اللقب في الموسم", "استعاد الفريق اللقب بقرار المحكمة.");
check("'الموسم' alone supplies the time", m.ok === true, JSON.stringify(m));
// "الماضي" alone as the only time word.
const p = checkRestorationContext("سحب الاتحاد اللقب ثم استعاد الفريق اللقب في الماضي", "أعادت محكمة التحكيم اللقب إلى الفريق.");
check("'الماضي' alone supplies the time", p.ok === true, JSON.stringify(p));
// Controls unchanged: "العام الماضي" passed before (via "عام").
const c1 = checkRestorationContext("سحب الاتحاد اللقب ثم استعاد الفريق اللقب في العام الماضي", "أعادت محكمة التحكيم اللقب إلى الفريق.");
check("'العام الماضي' still passes (via 'عام')", c1.ok === true, JSON.stringify(c1));
const c2 = checkRestorationContext("سحب الاتحاد اللقب قبل شهر ثم استعاد الفريق اللقب", "أعادت محكمة التحكيم اللقب إلى الفريق.");
check("'قبل شهر' still passes (via 'شهر')", c2.ok === true, JSON.stringify(c2));
// No time word at all still fails.
const n = checkRestorationContext("سحب الاتحاد اللقب ثم استعاد الفريق اللقب", "أعادت محكمة التحكيم اللقب إلى الفريق.");
check("no time word still fails no-time", n.ok === false && (n.bad || []).includes("no-time"), JSON.stringify(n));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
