// test-w6r06-date-gates-2026-12-01.mjs — wave 6 retry w6r06 (blocked
// retry of w6w17): date-gate fixes in kahwa-worker/worker.js
// L2809–2996 — six new defects (N1–N6) + three prior findings
// (w20-F03/F04/F05) with fix designs in reports/w6w17.md §4.
// w19-F03, w20-F01, w20-F02 are NOT fixed here (trio briefs, no safe
// minimal fix); their behaviour is pinned unchanged in §7 so a future
// trio fix updates this file deliberately.
// Run: node test-w6r06-date-gates-2026-12-01.mjs
import {
  checkEventDate, checkFactDate, enDateClaim, enSeasonsIn,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const monthsOf = (r) => [...(r.months || [])].sort((a, b) => a - b);
const PUB = "2026-11-28T10:00:00Z"; // Saturday 28 Nov 2026
const NOV_DRAFT = "فاز أرسنال 2-0 في 22 نوفمبر";
const NOV_H = "جاء ذلك بعد تشخيص إصابة والده في نوفمبر الجاري";

// ---------- §1 N1: checkEventDate blind to ISO dates ----------
{
  const r = checkEventDate(NOV_DRAFT, "", { title: "Arsenal beat Chelsea 2-0 on 2026-10-21", pubDate: PUB });
  check("N1a ISO Oct source vs Nov draft fails", r.ok === false && r.bad[0] === "event-date:11vs10", JSON.stringify(r));
}
{
  const r = checkEventDate(NOV_DRAFT, "", { title: "Arsenal beat Chelsea 2-0 on 2026-11-22", pubDate: PUB });
  check("N1b ISO Nov source vs Nov draft passes", r.ok === true, JSON.stringify(r));
}

// ---------- §2 N2: checkEventDate blind to numeric DD/MM dates ----------
{
  const r = checkEventDate(NOV_DRAFT, "", { title: "Arsenal beat Chelsea 2-0 on 21/10/2026", pubDate: PUB });
  check("N2a 21/10/2026 source vs Nov draft fails", r.ok === false && r.bad[0] === "event-date:11vs10", JSON.stringify(r));
}
{
  const r = checkEventDate(NOV_DRAFT, "", { title: "Arsenal beat Chelsea 2-0 on 22/11/2026", pubDate: PUB });
  check("N2b 22/11/2026 source vs Nov draft passes", r.ok === true, JSON.stringify(r));
}
{
  // Day-level numeric check still bites: 21 Nov source vs 22 Nov draft.
  const r = checkEventDate(NOV_DRAFT, "", { title: "Arsenal beat Chelsea 2-0 on 21/11/2026", pubDate: PUB });
  check("N2c 21/11/2026 source vs 22-Nov draft fails on day", r.ok === false && r.bad[0] === "event-date:22/11vs21/11", JSON.stringify(r));
}

// ---------- §3 N3: enDateClaim dmy — no impossible month ----------
{
  const r = enDateClaim("The contract was signed on 11/28/2026", PUB);
  check("N3a 11/28/2026 -> month 11 (MM/DD)", r.kind === "date" && JSON.stringify(monthsOf(r)) === "[11]", JSON.stringify(monthsOf(r)));
}
{
  const r = enDateClaim("The contract was signed on 28/11/2026", PUB);
  check("N3b 28/11/2026 -> month 11 (DD/MM)", r.kind === "date" && JSON.stringify(monthsOf(r)) === "[11]", JSON.stringify(monthsOf(r)));
}
{
  const r = enDateClaim("The contract was signed on 11/05/2026", PUB);
  check("N3c 11/05/2026 -> month 5 (ambiguous, DD/MM kept)", r.kind === "date" && JSON.stringify(monthsOf(r)) === "[5]", JSON.stringify(monthsOf(r)));
}
{
  const r = enDateClaim("The contract was signed on 13/13/2026", PUB);
  check("N3d 13/13/2026 -> no month (invalid)", r.kind === "none" && r.months.size === 0, JSON.stringify(monthsOf(r)));
}

// ---------- §4 w20-F03 + N4: enSeasonsIn "in spring" / qualifiers ----------
{
  const r = enSeasonsIn("diagnosis in spring");
  check("F03a 'in spring' reads as spring", r.length === 1 && r[0].word === "spring" && JSON.stringify(r[0].months) === "[3,4,5]", JSON.stringify(r));
}
{
  const r = enSeasonsIn("diagnosis in early spring");
  check("N4a 'in early spring' reads as spring", r.length === 1 && r[0].word === "spring", JSON.stringify(r));
}
{
  const r = enSeasonsIn("the camp in mid summer");
  check("N4b 'in mid summer' reads as summer", r.length === 1 && r[0].word === "summer", JSON.stringify(r));
}
{
  const r = enSeasonsIn("signed in late autumn");
  check("N4c 'in late autumn' reads as autumn", r.length === 1 && r[0].word === "autumn", JSON.stringify(r));
}
{
  const r = enSeasonsIn("They fall to defeat again");
  check("N4d 'fall to defeat' still excluded (verb guard)", r.length === 0, JSON.stringify(r));
}
{
  // E2E: a wrong-November claim against an "in spring" source is now
  // a contradiction (was: unsupported downgrade).
  const r = checkFactDate(NOV_H, "", { title: "He received his diagnosis in spring.", pubDate: PUB });
  check("F03e E2E 'in spring' source -> fact_month_contradicted", r.ok === false && r.why === "fact_month_contradicted", JSON.stringify(r));
}
{
  const r = checkFactDate(NOV_H, "", { title: "He received his diagnosis in early spring.", pubDate: PUB });
  check("N4e E2E 'in early spring' source -> fact_month_contradicted", r.ok === false && r.why === "fact_month_contradicted", JSON.stringify(r));
}

// ---------- §5 w20-F04: "last month" no longer dropped by else-if ----------
{
  const r = enDateClaim("Last month was hard, but this month is better", PUB);
  check("F04a both months kept", r.kind === "relative" && JSON.stringify(monthsOf(r)) === "[10,11]", JSON.stringify(monthsOf(r)));
}
{
  const r = enDateClaim("The diagnosis last month was hard.", PUB);
  check("F04b 'last month' alone -> [10]", JSON.stringify(monthsOf(r)) === "[10]", JSON.stringify(monthsOf(r)));
}
{
  const r = enDateClaim("He is better this month.", PUB);
  check("F04c 'this month' alone -> [11]", JSON.stringify(monthsOf(r)) === "[11]", JSON.stringify(monthsOf(r)));
}

// ---------- §6 w20-F05: checkEventDate aggregates across sentences ----------
{
  const r = checkEventDate(
    "فاز ريال مدريد على برشلونة 2-1 في نوفمبر الجاري.", "",
    { title: "Real Madrid beat Barcelona 2-0 in October. Real Madrid beat Barcelona 2-1 in November.", pubDate: PUB });
  check("F05a Oct+Nov sentences, Nov draft passes", r.ok === true, JSON.stringify(r));
}
{
  const r = checkEventDate(
    "فاز ريال مدريد على برشلونة 2-1 في نوفمبر الجاري.", "",
    { title: "Real Madrid beat Barcelona 2-0 in October.", pubDate: PUB });
  check("F05c Oct-only source still fails 11vs10", r.ok === false && r.bad[0] === "event-date:11vs10", JSON.stringify(r));
}
{
  const r = checkEventDate(
    "فاز ريال مدريد على برشلونة 2-1 في 27 نوفمبر الجاري.", "",
    { title: "Real Madrid beat Barcelona 2-0 on 5 November. Real Madrid beat Barcelona 2-1 on 27 November.", pubDate: PUB });
  check("F05e day-level 5 Nov + 27 Nov, 27 Nov draft passes", r.ok === true, JSON.stringify(r));
}
{
  const r = checkEventDate(
    "فاز ريال مدريد على برشلونة 2-1 في 27 نوفمبر الجاري.", "",
    { title: "Real Madrid beat Barcelona 2-0 on 5 November. Real Madrid beat Barcelona 2-1 on 6 November.", pubDate: PUB });
  check("F05f day-level 5 Nov + 6 Nov, 27 Nov draft still fails", r.ok === false && r.bad[0] === "event-date:27/11vs5,6/11", JSON.stringify(r));
}

// ---------- §7 N5 + N6: relative dates "yesterday" / "last <weekday>" ----------
{
  const r = enDateClaim("He was diagnosed yesterday", PUB);
  check("N5a 'yesterday' (pub Sat 28 Nov) -> [11]", r.kind === "relative" && JSON.stringify(monthsOf(r)) === "[11]", JSON.stringify(monthsOf(r)));
}
{
  const r = enDateClaim("He was diagnosed yesterday", "2026-12-01T10:00:00Z");
  check("N5b 'yesterday' across month boundary (pub 1 Dec) -> [11]", JSON.stringify(monthsOf(r)) === "[11]", JSON.stringify(monthsOf(r)));
}
{
  const r = enDateClaim("It was announced last Friday", PUB);
  check("N6a 'last Friday' (pub Sat 28 Nov) -> [11]", r.kind === "relative" && JSON.stringify(monthsOf(r)) === "[11]", JSON.stringify(monthsOf(r)));
}
{
  const r = enDateClaim("It was announced last Saturday", PUB);
  check("N6b 'last Saturday' (pub Sat 28 Nov) -> 7 days back, [11]", JSON.stringify(monthsOf(r)) === "[11]", JSON.stringify(monthsOf(r)));
}
{
  const r = enDateClaim("It was announced last Saturday", "2026-11-29T10:00:00Z");
  check("N6c 'last Saturday' (pub Sun 29 Nov) -> [11]", JSON.stringify(monthsOf(r)) === "[11]", JSON.stringify(monthsOf(r)));
}
{
  const r = enDateClaim("He was injured last night", PUB);
  check("N6d 'last night' control still [11]", r.kind === "relative" && JSON.stringify(monthsOf(r)) === "[11]", JSON.stringify(monthsOf(r)));
}

// ---------- §8 PINNED UNCHANGED: trio briefs NOT fixed here ----------
// w19-F03 (modal/verb phantom months) and w20-F01 (unbound year) stay as
// trio briefs by design. w20-F02 (BG noun misclassification) is FIXED in
// this PR (phase 2 slice w02 — reporting-slot شخص + clause-initial عقد
// verb; the يعقد/سيعقد/عقدة guards were already merged via PR #113) —
// its PIN below now asserts the fixed behaviour. The other PINs still
// pin today's behaviour so any future trio fix updates this file
// deliberately instead of silently changing it.
{
  const r = checkEventDate(NOV_DRAFT, "", { title: "Arsenal beat Chelsea 2-0 and Saka may return next week", pubDate: PUB });
  check("PIN w19-F03 'may' source still fails 11vs5 (trio brief)", r.ok === false && r.bad[0] === "event-date:11vs5", JSON.stringify(r));
}
{
  const r = enDateClaim("He was diagnosed in November, two years after the 2025 title", PUB);
  check("PIN w20-F01 unbound year still contradictsYear (trio brief)", r.contradictsYear === true, JSON.stringify(monthsOf(r)));
}
{
  const r = checkFactDate(
    "شخص مقرب قال إن ذلك حدث في نوفمبر الجاري", "",
    { title: "A close source spoke about the matter.", pubDate: PUB });
  check("PIN w20-F02 شخص clause now keeps its marker (fixed in phase 2 slice w02)", r.ok === true, JSON.stringify(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
