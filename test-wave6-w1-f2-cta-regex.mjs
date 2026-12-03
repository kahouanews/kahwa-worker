// Regression test for Wave 6 W1-F2 (kahwa-worker worker.js validLlmText):
// the CTA regex rejected legitimate drafts containing the ordinary verbs
// "شارك / تفاعل / اشترك" ("شارك محمد صلاح في المباراة" = took part),
// burning every LLM leg on a clean draft and falling back to the template.
// Only imperative CTA phrases (share THIS post, press the link, subscribe
// to the channel, give your opinion) are rejected now.
// Usage: node test-wave6-w1-f2-cta-regex.mjs [path-to-worker.js ...]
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

  // Ordinary verbs — MUST be accepted (the W1-F2 bug rejected all of these).
  check("شارك = took part (Salah played the full match)",
    validLlmText("شارك محمد صلاح في المباراة كاملة وسجل الهدف الأول وقاد ليفربول للفوز على تشيلسي بهدفين نظيفين في الدوري", noBanned) === true);
  check("تفاعل = the crowd reacted to the match",
    validLlmText("تفاعل الجمهور مع المباراة بشكل كبير وهتف للاعبين طوال التسعين دقيقة في ملعب أنفيلد مساء اليوم", noBanned) === true);
  check("اشترك = took part in training",
    validLlmText("اشترك محمد صلاح في التدريبات الجماعية للفريق صباح اليوم استعدادا لمباراة القمة أمام مانشستر سيتي", noBanned) === true);
  check("شاركت (feminine past) in a match report",
    validLlmText("شاركت لاعبة الفريق في المباراة كاملة وقدمت أداء قويا وسجلت هدفا جميلا في الشوط الثاني من اللقاء", noBanned) === true);
  check("تفاعلت الجماهير (past plural) with the match",
    validLlmText("تفاعلت الجماهير مع المباراة بحماس كبير ورفعت الأعلام وهتفت باسم الفريق حتى نهاية اللقاء المثير", noBanned) === true);
  check("clean draft still accepted",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية أقيمت على ملعب أنفيلد ضمن منافسات الدوري الإنجليزي", noBanned) === true);

  // Real CTAs — MUST still be rejected.
  check("CTA شاركوا المنشور rejected",
    validLlmText("تابعونا وشاركوا المنشور مع أصدقائكم واضغطوا على الرابط لمعرفة المزيد من التفاصيل الحصرية اليوم", noBanned) === false);
  check("CTA شارك المنشور rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية جدا شارك المنشور مع أصدقائك ليصل للجميع", noBanned) === false);
  check("CTA اضغط على الرابط rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اضغط على الرابط لمشاهدة ملخص المباراة كاملا", noBanned) === false);
  check("CTA اشترك في القناة rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية اشترك في القناة ليصلك كل جديد أولا بأول", noBanned) === false);
  check("CTA ما رأيكم rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية ما رأيكم في أداء الفريق في هذه المباراة", noBanned) === false);
  check("CTA تفاعلوا مع المنشور rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية تفاعلوا مع المنشور واكتبوا تعليقاتكم أسفله", noBanned) === false);
  check("CTA شارك برأيك rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية شارك برأيك في التعليقات حول أداء الفريق", noBanned) === false);

  // Untouched guards.
  check("short text still rejected", validLlmText("فاز ليفربول", noBanned) === false);
  check("link still rejected",
    validLlmText("فاز ليفربول على تشيلسي بهدفين نظيفين في مباراة قوية أقيمت على ملعب أنفيلد https://example.com/x", noBanned) === false);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
