// test-fix-w18-w22-f01.mjs — fix-everything slice w18, brief kahwa-worker-w22-F01:
// AR_TRANSFER_RE must not fire on تضم/يضم ("the squad list includes");
// انضم (joined) and standalone ضم must keep triggering.
// Follow-up (round 3, #156 review note 7316978770): مضموم ("included in
// the squad") must not fire either — guard extended to (?<![تيم]).
// Run: node test-fix-w18-w22-f01.mjs
import { checkTransferWindow } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const item = (desc) => ({ title: "Squad news", description: desc, pubDate: "2026-11-28T10:00:00Z" });

// Brief's case: تضم draft + future-window source -> must PASS now
const t1 = checkTransferWindow("القائمة تضم النجم في نوفمبر الجاري", "", item("The star will be available next summer"));
check("تضم draft + next-summer source passes", t1.ok === true, JSON.stringify(t1));
const t1b = checkTransferWindow("القائمة يضم النجم في نوفمبر الجاري", "", item("The star will be available next summer"));
check("يضم draft + next-summer source passes", t1b.ok === true, JSON.stringify(t1b));

// مضموم (included in the squad) must not trigger either — follow-up to #156
const t1c = checkTransferWindow("اللاعب مضموم إلى قائمة الفريق في نوفمبر الجاري", "", item("The star will be available next summer"));
check("مضموم draft + next-summer source passes", t1c.ok === true, JSON.stringify(t1c));

// انضم must still trigger the guard
const t2 = checkTransferWindow("انضم النجم إلى الفريق في نوفمبر الجاري", "", item("The star will be available next summer"));
check("انضم draft + next-summer source still refused", t2.ok === false && JSON.stringify(t2.bad) === '["transfer-window:summer-2027"]', JSON.stringify(t2));
// Standalone ضم still triggers
const t3 = checkTransferWindow("ضم النادي اللاعب في نوفمبر الجاري", "", item("The star will be available next summer"));
check("standalone ضم draft + next-summer source still refused", t3.ok === false, JSON.stringify(t3));
// "يرغب في ضم" still triggers
const t4 = checkTransferWindow("النادي يرغب في ضم اللاعب في نوفمبر الجاري", "", item("The star will be available next summer"));
check("'يرغب في ضم' draft + next-summer source still refused", t4.ok === false, JSON.stringify(t4));

// Controls: genuine transfer + window-free source passes; تضم + window-free passes
const c1 = checkTransferWindow("انضم النجم إلى الفريق في نوفمبر الجاري", "", item("The star trained with the squad today."));
check("انضم draft + window-free source passes", c1.ok === true, JSON.stringify(c1));
const c2 = checkTransferWindow("القائمة تضم النجم في نوفمبر الجاري", "", item("The star trained with the squad today."));
check("تضم draft + window-free source passes", c2.ok === true, JSON.stringify(c2));
// No current-month marker -> guard never fires
const c3 = checkTransferWindow("انضم النجم إلى الفريق", "", item("The star will be available next summer"));
check("انضم draft without month marker passes", c3.ok === true, JSON.stringify(c3));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
