// test-w02-w20-f02-bgnouns-2026-12-01.mjs — phase 2 slice w02 (worker):
// kahwa-worker-w20-F02 — bgNounsIn read bare "شخص" ("a person") as the
// diagnosis noun and bare "عقد" as the contract noun when it is the verb
// "held/holds" (يعقد/سيعقد, clause-initial "عقد … اجتماعا"), so ordinary
// news clauses were classified BACKGROUND and their correct month marker
// was stripped by checkFactDate. Fix (rebased onto main 09ab1133, where
// PR #113 already merged the يعقد/سيعقد/عقدة guards): a reporting-slot
// "شخص" is a person noun (isPersonNounUse), and clause-initial
// "عقد … اجتماعا/جلسة/مؤتمر" is the verb, not a contract.
// Run: node test-w02-w20-f02-bgnouns-2026-12-01.mjs
import { bgNounsIn, checkFactDate, clauseKindAr } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const hasEntry = (hits, enWord) => hits.some((n) => (n.en || []).includes(enWord));

const PUB = "2026-11-24T10:00:00Z";
const UNDATED_SRC = { title: "Club news update", description: "The club said things improved.", pubDate: PUB };

// Brief probes: bare "شخص" as a person, bare "عقد" as a verb.
check("F02a 'قال شخص مقرب…' is not a diagnosis hit", !hasEntry(bgNounsIn("قال شخص مقرب من النادي إن الأمور تحسنت"), "diagnos"));
check("F02b 'شخص قال كلاما…' is not a diagnosis hit", !hasEntry(bgNounsIn("شخص قال كلاما في نوفمبر الجاري"), "diagnos"));
check("F02c 'عقد النادي اجتماعا طارئا' is not a contract hit", !hasEntry(bgNounsIn("عقد النادي اجتماعا طارئا"), "renew"));
check("F02d 'يعقد المجلس جلسة' is not a contract hit (guard merged via PR #113)", !hasEntry(bgNounsIn("يعقد المجلس جلسة"), "renew"));
check("F02e 'سيعقد المجلس جلسة' is not a contract hit (guard merged via PR #113)", !hasEntry(bgNounsIn("سيعقد المجلس جلسة"), "renew"));
check("F02f 'عقد اجتماعا' is not a contract hit", !hasEntry(bgNounsIn("عقد اجتماعا"), "renew"));

// Controls: real diagnosis / contract phrasings still hit.
check("F02g 'تم تشخيص والده بمرض' still hits diagnosis", hasEntry(bgNounsIn("تم تشخيص والده بمرض مميت"), "diagnos"));
check("F02h 'شُخّص بمرض مميت' (verb + بـ) still hits diagnosis", hasEntry(bgNounsIn("شُخّص بمرض مميت"), "diagnos"));
check("F02i 'تجديد عقد المدرب' still hits contract renewal", hasEntry(bgNounsIn("تجديد عقد المدرب"), "renew"));
check("F02j 'عقد جديد مع النادي' (contract noun) still hits renewal", hasEntry(bgNounsIn("وقع عقد جديد مع النادي"), "renew"));

// Brief G1/G2 end-to-end: the month marker survives on ordinary clauses.
{
  const r = checkFactDate("شخص مقرب قال إن الأمور تحسنت في نوفمبر الجاري.", "", UNDATED_SRC);
  check("F02k end-to-end: person clause keeps its November marker", r.ok === true, JSON.stringify(r));
}
{
  const r = checkFactDate("عقد اجتماعا في نوفمبر الجاري.", "", UNDATED_SRC);
  check("F02l end-to-end: meeting clause keeps its November marker", r.ok === true, JSON.stringify(r));
}
check("F02m clauseKindAr: person clause is NEWS_EVENT, not BACKGROUND", clauseKindAr("شخص مقرب قال إن الأمور تحسنت في نوفمبر الجاري.") === "NEWS_EVENT");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
