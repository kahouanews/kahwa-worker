// test-w02-w19-f03-endates-2026-12-01.mjs — phase 2 slice w02 (worker):
// kahwa-worker-w19-F03 — enDatesIn bare-month pass read the modal/verb
// "may"/"march" as a month ("Saka may return" -> May), failing a correct
// November draft with event-date:11vs5. Fix: the bare-month pass requires
// a date-like context (EN_DATE_CTX) or sentence start for may/march/mar.
// Dated forms ("21 May", "May 21") are already caught by re1/re2.
// Run: node test-w02-w19-f03-endates-2026-12-01.mjs
import { checkEventDate } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const PUB = "2026-11-28T10:00:00Z";
const NOV_DRAFT = "فاز أرسنال 2-0 في 22 نوفمبر";

// Brief end-to-end: source states no May date, only a modal "may".
{
  const r = checkEventDate(NOV_DRAFT, "", { title: "Arsenal beat Chelsea 2-0 and Saka may return next week", description: "", pubDate: PUB });
  check("F03a modal 'may' is not a May date — Nov draft passes", r.ok === true, JSON.stringify(r));
}
// Same shape with the verb "march".
{
  const r = checkEventDate(NOV_DRAFT, "", { title: "Arsenal beat Chelsea 2-0 and they march on to the final", description: "", pubDate: PUB });
  check("F03b verb 'march' is not a March date — Nov draft passes", r.ok === true, JSON.stringify(r));
}
// Controls: a real bare month still reads, and still guards.
{
  const r = checkEventDate(NOV_DRAFT, "", { title: "Arsenal beat Chelsea 2-0 in May", description: "", pubDate: PUB });
  check("F03c real bare 'in May' still contradicts a Nov draft", r.ok === false && r.bad[0] === "event-date:11vs5", JSON.stringify(r));
}
{
  const r = checkEventDate(NOV_DRAFT, "", { title: "Arsenal beat Chelsea 2-0 in November", description: "", pubDate: PUB });
  check("F03d real bare 'in November' still supports a Nov draft", r.ok === true, JSON.stringify(r));
}
{
  const r = checkEventDate(NOV_DRAFT, "", { title: "Arsenal beat Chelsea 2-0 on 21 October 2026", description: "", pubDate: PUB });
  check("F03e dated October source still fails a Nov draft", r.ok === false && r.bad[0] === "event-date:11vs10", JSON.stringify(r));
}
{
  const r = checkEventDate(NOV_DRAFT, "", { title: "Arsenal beat Chelsea 2-0 on 21 May 2026", description: "", pubDate: PUB });
  check("F03f dated '21 May' (re1) still contradicts a Nov draft", r.ok === false && r.bad[0] === "event-date:11vs5", JSON.stringify(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
