// test-w02-w19-f04-baremonths-2026-12-01.mjs — phase 2 slice w02 (worker):
// kahwa-worker-w19-F04 — bareMonthsIn's 20-char marker window caught a
// distant "الماضي" in "في سبتمبر من العام/الموسم الماضي" (the marker
// qualifies العام/الموسم, not the month) and checkBareMonths refused a
// correct draft with bare-month:9. Fix: the marker must attach to the
// month itself (adjacent, or with only "من" between).
// Run: node test-w02-w19-f04-baremonths-2026-12-01.mjs
import { checkBareMonths } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const NOV_PUB = { pubDate: "2026-11-24T10:00:00Z" };

// Brief cases: the marker qualifies العام/الموسم, not سبتمبر.
{
  const r = checkBareMonths("", "في سبتمبر من العام الماضي", NOV_PUB);
  check("F04a 'في سبتمبر من العام الماضي' is not a past-marked September", r.ok === true, JSON.stringify(r));
}
{
  const r = checkBareMonths("", "في سبتمبر من الموسم الماضي", NOV_PUB);
  check("F04b 'في سبتمبر من الموسم الماضي' is not a past-marked September", r.ok === true, JSON.stringify(r));
}
// Controls: a directly-attached marker still marks the month.
{
  const r = checkBareMonths("", "في سبتمبر الماضي", NOV_PUB);
  check("F04c 'في سبتمبر الماضي' still fails a November pub (9 != prev 10)", r.ok === false && r.bad[0] === "bare-month:9", JSON.stringify(r));
}
{
  const r = checkBareMonths("", "في أكتوبر الماضي", NOV_PUB);
  check("F04d 'في أكتوبر الماضي' still passes a November pub (10 == prev)", r.ok === true, JSON.stringify(r));
}
{
  const r = checkBareMonths("", "في نوفمبر الجاري", NOV_PUB);
  check("F04e 'في نوفمبر الجاري' still passes a November pub", r.ok === true, JSON.stringify(r));
}
{
  const r = checkBareMonths("", "في سبتمبر الجاري", NOV_PUB);
  check("F04f 'في سبتمبر الجاري' still fails a November pub", r.ok === false && r.bad[0] === "bare-month:9", JSON.stringify(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
