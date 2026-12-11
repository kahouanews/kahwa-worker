// Haya Arabic-first headlines (owner 2026-11-21, item 22: "أجل طبق الامر").
// Rule: Haya Tech headlines are Arabic first; the English technical term
// stays in parentheses ONLY when it has no clean Arabic equivalent
// (e.g. AI, GPU). News/Sports keep the shared prompt (total English ban).
//
// The test reads the REAL worker.js (same dir), extracts the real
// arabicRatio / validArabicText / parseSlotLlm functions by regex and
// evals them — no copies — then runs sample Haya slot replies through
// the real gate. Run: node test-haya-arabic-first.mjs
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("./worker.js", import.meta.url), "utf8");

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra));
  cond ? pass++ : fail++;
};

// ---- (1) Prompt constants -------------------------------------------------
// The prompt strings contain no ASCII ';' (only the Arabic '؛'), so the
// first ';' after the const start terminates the literal.
function extractConst(src, name) {
  const i = src.indexOf(`const ${name} =`);
  if (i < 0) return null;
  const j = src.indexOf(";", i);
  return j < 0 ? null : src.slice(i, j + 1);
}
const sharedText = extractConst(SRC, "LLM_SLOT_PROMPT") || "";
const hayaText = extractConst(SRC, "LLM_SLOT_PROMPT_HAYA") || "";
check("shared LLM_SLOT_PROMPT exists", sharedText.length > 0);
check("LLM_SLOT_PROMPT_HAYA exists", hayaText.length > 0);
check("shared prompt keeps the total English ban (News/Sports untouched)",
  sharedText.includes("لا تكتب أي كلمة إنجليزية في العنوان أو الخلاصة"));
check("shared prompt keeps the player/team fact line",
  sharedText.includes("اسم لاعب أو فريق"));
check("Haya prompt has the parentheses rule",
  hayaText.includes("بين قوسين"));
check("Haya prompt shows the AI example", hayaText.includes("(AI)"));
check("Haya prompt shows the GPU example", hayaText.includes("(GPU)"));
check("Haya prompt does NOT carry the total English ban",
  !hayaText.includes("لا تكتب أي كلمة إنجليزية في العنوان أو الخلاصة"));
check("Haya prompt bans full English sentences / long English names",
  hayaText.includes("لا تكتب جملة إنجليزية كاملة"));
check("Haya prompt fact line is tech-flavoured (company/product/technology)",
  hayaText.includes("اسم شركة أو منتج أو تقنية"));
check("Haya prompt fact line does NOT say player/team",
  !hayaText.includes("لاعب أو فريق"));

// ---- (2) Wiring: Haya (tech) slots get the Haya prompt --------------------
check("postPickedItem picks the Haya prompt for category tech",
  SRC.includes('systemPrompt: (category === "tech" ? LLM_SLOT_PROMPT_HAYA + hayaSuffix : LLM_SLOT_PROMPT)'));
check("breaking path untouched (no Haya prompt in the breaking branch)",
  !SRC.includes("breakingRewrite ? opts : { ...opts, systemPrompt: LLM_SLOT_PROMPT_HAYA"));

// ---- (3) Extract the real gate functions ----------------------------------
// parseSlotLlm is a thin wrapper over diagnoseSlotLlm since F2
// (2026-11-21): extracting parseSlotLlm alone evals to a
// ReferenceError on every call. Extract the whole dependency
// closure — diagnoseSlotLlm plus everything it calls (arabicRatio,
// checkScriptPurity, foreignScriptLetters) and the FILLER_OPENERS
// list it reads — so the eval'd gate is the real one.
function extractFn(src, name) {
  const m = src.match(new RegExp("function " + name + "\\([^)]*\\) \\{[\\s\\S]*?\\n\\}"));
  if (!m) throw new Error("function not found: " + name);
  return m[0];
}
function extractConstDecl(src, name) {
  const i = src.indexOf(`const ${name} =`);
  if (i < 0) throw new Error("const not found: " + name);
  const j = src.indexOf(";", i);
  if (j < 0) throw new Error("const not terminated: " + name);
  return src.slice(i, j + 1);
}
const fns = extractFn(SRC, "arabicRatio") + "\n" + extractFn(SRC, "validArabicText") + "\n"
  + extractFn(SRC, "foreignScriptLetters") + "\n" + extractFn(SRC, "checkScriptPurity") + "\n"
  + extractFn(SRC, "diagnoseSlotLlm") + "\n" + extractFn(SRC, "parseSlotLlm");
const gate = new Function(extractConstDecl(SRC, "FILLER_OPENERS") + "\n" + fns + "\nreturn { arabicRatio, validArabicText, parseSlotLlm };")();
const { arabicRatio, validArabicText, parseSlotLlm } = gate;

// Sanity: the extracted gate is the real one.
check("gate sanity: fully-English headline fails",
  validArabicText("Google launches new AI model Gemini 3", 8, 120) === false);
check("gate sanity: plain Arabic headline passes",
  validArabicText("غوغل تطلق نموذجاً جديداً للذكاء الاصطناعي", 8, 120) === true);

// ---- (4) Sample Haya slot replies through the real parseSlotLlm -----------
const BODY_AR = "أعلنت الشركة عن النموذج الجديد الذي يتفوق على سابقه في اختبارات الفهم والبرمجة، وسيتوفر للمطورين خلال الأسابيع المقبلة عبر منصتها السحابية.";
const BODY_GPU = "كشفت الشركة عن الوحدة الجديدة التي تضاعف سرعة تدريب النماذج مقارنة بالجيل السابق، وستصل إلى مراكز البيانات قبل نهاية العام الجاري.";
const reply = (headline, body) => `${headline}\n\n${body}`;

let r = parseSlotLlm(reply("غوغل تطلق نموذج الذكاء الاصطناعي الجديد (Gemini 3)", BODY_AR));
check("Haya headline with (Gemini 3) parses", !!r && r.headline.includes("(Gemini 3)"), r ? "" : "rejected");
r = parseSlotLlm(reply("إنفيديا تكشف عن وحدة معالجة الرسومات (GPU) الجديدة", BODY_GPU));
check("Haya headline with (GPU) parses", !!r && r.headline.includes("(GPU)"), r ? "" : "rejected");
r = parseSlotLlm(reply("أوبن أيه آي تعلن عن نموذج جديد (GPT-5) للمطورين", BODY_AR));
check("Haya headline with (GPT-5) parses", !!r && r.headline.includes("(GPT-5)"), r ? "" : "rejected");
r = parseSlotLlm(reply("مايكروسوفت تطلق مساعد الذكاء الاصطناعي (Copilot) الجديد", BODY_AR));
check("Haya headline with (Copilot) parses", !!r && r.headline.includes("(Copilot)"), r ? "" : "rejected");
r = parseSlotLlm(reply("غوغل تطلق نموذجاً جديداً للذكاء الاصطناعي", BODY_AR));
check("plain Arabic Haya headline (no English) still parses", !!r, r ? "" : "rejected");
r = parseSlotLlm(reply("Google launches new AI model Gemini 3", BODY_AR));
check("fully-English headline is rejected", r === null);
r = parseSlotLlm(reply("مايكروسوفت تعلن عن (Microsoft Copilot Studio Enterprise) الجديد", BODY_AR));
check("long Latin run (17 letters) is rejected", r === null);
// 15-letter single Latin run with enough Arabic around it: ratio stays
// >= 0.7 and the run is under the 16-char cap, so it parses. (Two short
// English words such as "(Google DeepMind)" fail instead on the 0.7
// ratio — the gate counts all Latin letters, not just the longest run.)
r = parseSlotLlm(reply("شركة ميتا تعلن عن إطلاق نموذجها الجديد للذكاء الاصطناعي (MetaLlamaThreeX)", BODY_AR));
check("15-letter Latin run (boundary) still parses", !!r, r ? "" : "rejected");
r = parseSlotLlm(reply("شركة ميتا تعلن عن إطلاق نموذجها الجديد للذكاء الاصطناعي (MetaLlamaThreeXX)", BODY_AR));
check("16-letter Latin run (boundary) is rejected", r === null);
check("arabicRatio of a (GPU) headline stays >= 0.7",
  arabicRatio("إنفيديا تكشف عن وحدة معالجة الرسومات (GPU) الجديدة") >= 0.7);
check("body with a parenthetical term passes the body gate",
  validArabicText("أعلنت الشركة عن النموذج الجديد (AI) الذي يتفوق على سابقه في اختبارات الفهم والبرمجة، وسيتوفر للمطورين خلال الأسابيع المقبلة عبر منصتها السحابية.", 40, 600) === true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
