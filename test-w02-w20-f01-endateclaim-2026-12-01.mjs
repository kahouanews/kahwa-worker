// test-w02-w20-f01-endateclaim-2026-12-01.mjs — phase 2 slice w02 (worker):
// kahwa-worker-w20-F01 — enDateClaim took the FIRST 4-digit year anywhere
// in the source sentence and compared it to the pub year, so a sentence
// that correctly dates the fact in the claimed month but also mentions an
// unrelated year ("two years after the 2025 title") reported
// contradictsYear:true and checkFactDate hard-failed a correct post.
// Fix: a year contradicts only when it is bound to the month it
// qualifies (adjacent to a month name, or part of an ISO/numeric date).
// Run: node test-w02-w20-f01-endateclaim-2026-12-01.mjs
import { checkFactDate, enDateClaim } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const monthsOf = (r) => [...(r.months || [])].sort((a, b) => a - b);

const PUB = "2026-11-28T10:00:00Z";

// Brief P1a: unrelated 2025 title year must not contradict November.
{
  const r = enDateClaim("He was diagnosed in November, two years after the 2025 title", PUB);
  check("F01a stray 2025 year does not contradict a November claim", r.contradictsYear === false && JSON.stringify(monthsOf(r)) === "[11]", JSON.stringify(r));
}
// Brief P1b: same facts, other order — same verdict now.
{
  const r = enDateClaim("In November 2026 he was diagnosed, after the 2025 title", PUB);
  check("F01b attached 2026 year + stray 2025 year does not contradict", r.contradictsYear === false && JSON.stringify(monthsOf(r)) === "[11]", JSON.stringify(r));
}
// Brief P1c control: a year attached to the month still contradicts.
{
  const r = enDateClaim("He was diagnosed in November 2025", PUB);
  check("F01c attached 'November 2025' still contradicts (pub 2026)", r.contradictsYear === true, JSON.stringify(r));
}
{
  const r = enDateClaim("He was diagnosed in 2025 November", PUB);
  check("F01d attached '2025 November' still contradicts", r.contradictsYear === true, JSON.stringify(r));
}
{
  const r = enDateClaim("He was diagnosed in November 2026", PUB);
  check("F01e attached 'November 2026' does not contradict (pub 2026)", r.contradictsYear === false && JSON.stringify(monthsOf(r)) === "[11]", JSON.stringify(r));
}
// Brief P5 end-to-end: correct November diagnosis claim + source with a
// stray 2025 title year must pass checkFactDate.
{
  const r = checkFactDate("جاء ذلك بعد تشخيص إصابة والده في نوفمبر الجاري", "", { title: "His father was diagnosed in November, two years after the 2025 title.", description: "", pubDate: PUB });
  check("F01f end-to-end: stray-year source licenses the November claim", r.ok === true, JSON.stringify(r));
}
{
  const r = checkFactDate("جاء ذلك بعد تشخيص إصابة والده في نوفمبر الجاري", "", { title: "His father was diagnosed in November 2025.", description: "", pubDate: PUB });
  check("F01g end-to-end: attached 2025 source still contradicts", r.ok === false && r.why === "fact_month_contradicted", JSON.stringify(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
