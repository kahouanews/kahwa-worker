// Regression test for Wave 7 Round 2 Q-011 / W7-W1-N2 (kahwa-worker
// worker.js validLlmText): the W1-F2 CTA regex still over-rejected two
// reporting collocations — "اشترك الآن في المعسكر…" (joined the camp now)
// and "اضغط على الخصم…" (press the opponent) — because the "الآن/الان"
// alternative after "اشترك" and the "على" alternative after "اضغط" were
// bare (no object requirement). The fix narrows both by object, option (a)
// of trio brief W7-W1-N2.md:
//   * "اشترك الآن" rejects only before a channel/subscribe object
//     ("في القناة/قناتنا"، "ليصلك"، "معنا") or sentence-final (bare
//     end-of-text "اشترك الآن" is the CTA — reporting "joined now"
//     always takes a complement);
//   * "اضغط على" rejects only before a link/button/media object
//     ("(ال)رابط/لينك/زر/صورة/فيديو", incl. "زر الاشتراك").
// Every other object after either verb passes (reporting vocabulary).
// Usage: node test-wave7-q011-w1-n2-cta-objects-2026-12-08.mjs [path-to-worker.js ...]
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { readFileSync } from "node:fs";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

function extract(src, name) {
  const re = new RegExp(`(?:async function|function) ${name}\\(`);
  const m = re.exec(src);
  if (!m) throw new Error(`not found: ${name}`);
  let i = src.indexOf("{", m.index), depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") { depth--; if (depth === 0) return src.slice(m.index, j + 1); }
  }
  throw new Error(`unbalanced braces: ${name}`);
}
function loadFn(src, name) {
  const s = extract(src, name);
  return new Function(`return (${s.replace(/^(async function|function) [A-Za-z_$][\w$]*/, "$1")})`)();
}

const noBanned = () => false;

for (const path of process.argv.slice(2).length ? process.argv.slice(2) : ["worker.js"]) {
  console.log(`\n== ${path} ==`);
  const src = readFileSync(path, "utf8");
  globalThis.containsBanned = loadFn(src, "containsBanned");
  globalThis.foreignScriptLetters = loadFn(src, "foreignScriptLetters");
  const validLlmText = loadFn(src, "validLlmText");

  // --- The two failing collocations (Q-011) — MUST be accepted now. ---
  check("Q-011 اشترك الآن في المعسكر التدريبي (reporting: joined the camp now)",
    validLlmText("اشترك الآن في المعسكر التدريبي للفريق استعدادا لمنافسات الموسم الجديد المقبل", noBanned) === true);
  check("Q-011 اضغط على الخصم في منطقته (reporting sports verb: press the opponent)",
    validLlmText("اضغط على الخصم في منطقته بقوة ومنعه من التقدم نحو مرمى الفريق خلال الشوط الثاني", noBanned) === true);

  // --- Reporting edge cases from the brief — MUST be accepted. ---
  check("اشترك الآن في التدريبات (reporting)",
    validLlmText("اشترك الآن في التدريبات الجماعية للفريق صباح اليوم استعدادا لمباراة القمة المقبلة", noBanned) === true);
  check("اشترك الآن في المباراة (reporting)",
    validLlmText("اشترك الآن في المباراة بديلا في الشوط الثاني وقدم أداء قويا وسجل هدفا جميلا للفريق", noBanned) === true);
  check("اشترك الان في المعسكر (no hamza, reporting)",
    validLlmText("اشترك الان في المعسكر التدريبي للفريق استعدادا لمنافسات الموسم الجديد المقبل", noBanned) === true);
  check("اضغط على حامل الكرة (reporting sports verb)",
    validLlmText("اضغط على حامل الكرة بقوة وافتك منه الكرة في وسط الملعب خلال الشوط الثاني من المباراة", noBanned) === true);
  check("اضغط على المنافس (reporting sports verb, unlisted object)",
    validLlmText("اضغط على المنافس طوال الشوط الأول ومنعه من بناء الهجمات من الخلف في ملعب الفريق", noBanned) === true);

  // --- W1-F2 bare-verb controls — MUST still be accepted. ---
  check("W1-F2 شارك = took part (Salah played the full match)",
    validLlmText("شارك محمد صلاح في المباراة كاملة وسجل الهدف الأول وقاد ليفربول للفوز على تشيلسي بهدفين نظيفين في الدوري", noBanned) === true);
  check("W1-F2 تفاعل الجمهور مع المباراة (reporting, subject between verb and مع)",
    validLlmText("تفاعل الجمهور مع المباراة بشكل كبير وهتف للاعبين طوال التسعين دقيقة في ملعب أنفيلد مساء اليوم", noBanned) === true);
  check("W1-F2 اشترك في التدريبات (reporting)",
    validLlmText("اشترك محمد صلاح في التدريبات الجماعية للفريق صباح اليوم استعدادا لمباراة القمة أمام مانشستر سيتي", noBanned) === true);
  check("شارك برأيه (3rd person — برأيه is not برأيك — reporting)",
    validLlmText("شارك برأيه في المباراة مدرب الفريق وقال إن الأداء كان قويا وإن الفريق يستحق الفوز", noBanned) === true);
  check("تفاعل الجمهور مع الخبر (reporting, subject between verb and مع)",
    validLlmText("تفاعل الجمهور مع الخبر بشكل كبير في المدرجات وهتف للاعبين طوال المباراة مساء اليوم", noBanned) === true);
  check("clean draft still accepted",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية أقيمت على ملعب أنفيلد ضمن منافسات الدوري الإنجليزي", noBanned) === true);

  // --- CTA controls — MUST still be rejected. ---
  check("CTA اشترك في القناة rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اشترك في القناة ليصلك كل جديد أولا بأول", noBanned) === false);
  check("CTA اضغط هنا rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اضغط هنا لمشاهدة ملخص المباراة كاملا", noBanned) === false);
  check("CTA اضغط على الرابط rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اضغط على الرابط لمشاهدة ملخص المباراة كاملا", noBanned) === false);
  check("CTA اشترك الآن في القناة rejected (true CTA — الآن + channel object)",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اشترك الآن في القناة ليصلك كل جديد", noBanned) === false);
  check("CTA اشترك الآن ليصلك rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اشترك الآن ليصلك كل جديد أولا بأول", noBanned) === false);
  check("CTA اشترك الآن معنا rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اشترك الآن معنا ليصلك كل جديد", noBanned) === false);
  check("CTA اشترك الان في القناة rejected (no hamza)",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اشترك الان في القناة ليصلك كل جديد", noBanned) === false);
  check("CTA اشتركوا الآن في قناتنا rejected (plural verb)",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اشتركوا الآن في قناتنا ليصلكم كل جديد", noBanned) === false);
  check("CTA اضغط على زر الاشتراك rejected (CTA-ish button object)",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اضغط على زر الاشتراك ليصلك كل جديد", noBanned) === false);
  check("CTA اضغط على زر المتابعة rejected (CTA-ish button object)",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اضغط على زر المتابعة ليصلك كل جديد", noBanned) === false);
  check("CTA اضغط على الصورة rejected (media object)",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اضغط على الصورة لمشاهدة ملخص المباراة", noBanned) === false);
  check("CTA اضغط على رابط المباراة rejected (bare رابط object)",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اضغط على رابط المباراة لمشاهدة الملخص", noBanned) === false);
  check("CTA اضغطوا على الرابط rejected (plural verb)",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اضغطوا على الرابط لمشاهدة ملخص المباراة", noBanned) === false);
  check("CTA bare اشترك الآن at end of text rejected (no reporting complement)",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اشترك الآن", noBanned) === false);
  check("CTA اشترك الآن. sentence-final with period rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية جدا اشترك الآن.", noBanned) === false);

  // --- Other W1-F2 CTA controls — MUST still be rejected. ---
  check("CTA شاركوا المنشور rejected",
    validLlmText("تابعونا وشاركوا المنشور مع أصدقائكم واضغطوا على الرابط لمعرفة المزيد من التفاصيل الحصرية اليوم", noBanned) === false);
  check("CTA شارك المنشور rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية جدا شارك المنشور مع أصدقائك ليصل للجميع", noBanned) === false);
  check("CTA ما رأيكم rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية ما رأيكم في أداء الفريق في هذه المباراة", noBanned) === false);
  check("CTA تفاعلوا مع المنشور rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية تفاعلوا مع المنشور واكتبوا تعليقاتكم أسفله", noBanned) === false);
  check("CTA شارك برأيك rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية شارك برأيك في التعليقات حول أداء الفريق", noBanned) === false);

  // --- Untouched guards. ---
  check("short text still rejected", validLlmText("فاز ليفربول", noBanned) === false);
  check("link still rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية أقيمت على ملعب أنفيلد https://example.com/x", noBanned) === false);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
