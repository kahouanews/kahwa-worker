// Regression tests: w61-F02 — negated "official" earns +30
// (fix-everything round-3 w11, 2 Dec 2026). "لم يعلن" contains "أعلن"
// and "غير رسمي" contains "رسمي" as plain substrings, so a story whose
// whole point is that nothing was announced scored as officially
// confirmed (+30, the single largest rule in the scorer, pushing
// borderline unconfirmed/rumour stories toward the 50 breaking
// threshold). Negation phrases are now blanked out of the scored text
// before the official terms are tested, so a genuine confirmation
// elsewhere in the same item still counts. Values (+30) and the
// threshold are untouched.
// Run: node tests/test-perfile-fix-w11-r3-w61-F02.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function loadWorker() {
  const src = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "w61f02-test-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { scoreBreakingItem };\n");
  return import(pathToFileURL(file).href);
}
const { scoreBreakingItem } = await loadWorker();

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const score = (title, description = "") => scoreBreakingItem({ title, description });
const hasOfficial = (r) => r.reasons.includes("official");

// Brief cases — no official points any more (were 30 and 10).
let r = score("مستقبل المدرب مع الفريق", "النادي لم يعلن بعد عن قراره");
check("\"لم يعلن بعد\" scores 0, no official (was 30)", r.score === 0 && !hasOfficial(r), JSON.stringify(r));
r = score("تسريبات حول صفقة جديدة", "مصدر غير رسمي: النادي لم يحسم الصفقة بعد");
check("\"غير رسمي\" + leak scores 0, leak only (was 10: official+leak)", r.score === 0 && !hasOfficial(r) && r.reasons.includes("leak"), JSON.stringify(r));

// Other negation forms of the same trap.
r = score("مستقبل الصفقة", "إدارة النادي لم تعلن عن أي تفاصيل");
check("\"لم تعلن\" scores 0, no official", r.score === 0 && !hasOfficial(r), JSON.stringify(r));
r = score("قرار المدرب", "النادي لن يعلن عن قراره قبل نهاية الأسبوع");
check("\"لن يعلن\" scores 0, no official", r.score === 0 && !hasOfficial(r), JSON.stringify(r));
r = score("أنباء عن صفقة جديدة", "مصادر غير رسمية تتحدث عن اتفاق");
check("\"غير رسمية\" (feminine) scores 0, no official", r.score === 0 && !hasOfficial(r), JSON.stringify(r));
r = score("حساب غير الرسمي ينشر خبرا");
check("\"غير الرسمي\" (article form) scores 0, no official", r.score === 0 && !hasOfficial(r), JSON.stringify(r));
r = score("سياسة النادي", "النادي لا يعلن عن صفقاته مبكرا");
check("\"لا يعلن\" scores 0, no official", r.score === 0 && !hasOfficial(r), JSON.stringify(r));

// Genuine confirmations keep +30 (every form in the official list).
r = score("النادي أعلن عن مدربه الجديد");
check("genuine \"أعلن\" still 30", r.score === 30 && hasOfficial(r), JSON.stringify(r));
r = score("رسمياً: ريال مدريد يعلن التعاقد");
check("genuine \"رسمياً\" + \"يعلن\" still 40 (official+big-club)", r.score === 40 && hasOfficial(r), JSON.stringify(r));
r = score("ريال مدريد يعلن عن صفقة جديدة");
check("genuine \"يعلن\" still 40 (official+big-club)", r.score === 40 && hasOfficial(r), JSON.stringify(r));
r = score("إدارة برشلونة أعلنت عن مدربها الجديد");
check("genuine \"أعلنت\" still 40 (official+big-club)", r.score === 40 && hasOfficial(r), JSON.stringify(r));
r = score("Real Madrid confirms new signing");
check("genuine \"confirms\" still 40 (official+big-club)", r.score === 40 && hasOfficial(r), JSON.stringify(r));
r = score("Real Madrid officially announce squad");
check("genuine \"officially\" still 40 (official+big-club)", r.score === 40 && hasOfficial(r), JSON.stringify(r));
r = score("بيان رسمي من النادي");
check("genuine bare \"رسمي\" still 30", r.score === 30 && hasOfficial(r), JSON.stringify(r));

// Mixed item: a negation about one thing + a genuine confirmation
// elsewhere still counts as official.
r = score("رسمياً: النادي يعلن التعاقد", "النادي لم يعلن عن التفاصيل المالية بعد");
check("negation + genuine confirmation elsewhere still 30", r.score === 30 && hasOfficial(r), JSON.stringify(r));
r = score("مصدر غير رسمي ينفي الصفقة", "النادي أعلن رسمياً عن التعاقد");
check("\"غير رسمي\" in title + genuine confirmation in description still 30", r.score === 30 && hasOfficial(r), JSON.stringify(r));

// "ما أعلنه النادي" ("what the club announced") is a genuine
// confirmation, NOT a negation — it must keep its +30.
r = score("ما أعلنه النادي عن المدرب الجديد");
check("\"ما أعلنه النادي\" still 30 (not a negation)", r.score === 30 && hasOfficial(r), JSON.stringify(r));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
