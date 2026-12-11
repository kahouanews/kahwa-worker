// Haya Arabic-gate fix 2026-12-11: slot10 pick succeeded, fanar llm_ok
// on whole-text ratio, then downstream diagnoseSlotLlm rejected it and
// remaining legs were never tried; no KV record written.
import { readFileSync } from "node:fs";
const SRC = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
let pass = 0, fail = 0;
const check = (n, c, e = "") => { console.log((c ? "PASS" : "FAIL") + " — " + n + (c ? "" : " " + e)); c ? pass++ : fail++; };

// wiring
check("callLLM acceptText gate", SRC.includes("opts.acceptText(res.text)"));
check("gate fail logs + continues", SRC.includes('log("llm_gate_fail"') && SRC.includes("acceptDiag.headlineRatio"));
check("acceptance requires acceptDiag.ok", SRC.includes("(!acceptDiag || acceptDiag.ok)"));
check("News/Haya passes acceptText+returnBest", SRC.includes("returnBest: true, geminiPacer: slotPacer, acceptText:"));
check("repair pass on best draft", SRC.includes("repairSlotLlm(env, picked, llmText"));
check("repair re-diagnosed", SRC.includes('log("llm_repair_gate"'));
check("failed KV record with diag", SRC.includes('reason: "arabic gate", diag_reason: diag.reason'));
check("slot_failed log diag fields", SRC.includes("diag_reason: diag.reason, headlineRatio:"));
check("prompt headline <=90 one English term", SRC.includes("العنوان أقل من 90 حرفاً") && SRC.includes("مصطلح إنجليزي قصير واحد على الأكثر"));
check("prompt no Latin >12", SRC.includes("ولا كلمة لاتينية أطول من 12 حرفاً"));

// real gate mismatch: whole >=0.7, headline <0.7
function extractFn(name) {
  const m = SRC.match(new RegExp("function " + name + "\\([^)]*\\) \\{[\\s\\S]*?\\n\\}"));
  if (!m) throw new Error("function not found: " + name);
  return m[0];
}
const filler = SRC.slice(SRC.indexOf("const FILLER_OPENERS"), SRC.indexOf(";", SRC.indexOf("const FILLER_OPENERS")) + 1);
const code = [extractFn("arabicRatio"), extractFn("checkScriptPurity"), extractFn("foreignScriptLetters"), filler, extractFn("diagnoseSlotLlm")].join("\n");
let diagnoseSlotLlm, arabicRatio;
try {
  ({ diagnoseSlotLlm, arabicRatio } = new Function(code + "; return { diagnoseSlotLlm, arabicRatio };")());
} catch (e) { check("extract gate", false, String(e)); }
if (diagnoseSlotLlm) {
  const headline = "OpenAI GPT تطلق نموذجاً";
  const body = "أعلنت الشركة اليوم إطلاق نموذج جديد للذكاء الاصطناعي يتميز بسرعة أكبر ودقة أعلى في فهم النصوص العربية والإنجليزية مع تحسينات واسعة في الأداء العام للمستخدمين حول العالم أجمعين.";
  const text = headline + "\n\n" + body;
  const d = diagnoseSlotLlm(text, { strictFiller: false });
  check("mismatch sample whole>=0.7", arabicRatio(text) >= 0.7, String(arabicRatio(text)));
  check("mismatch sample headline gate fails", !d.ok && d.reason === "headline-ratio", JSON.stringify(d));
  const good = "إطلاق نموذج ذكاء اصطناعي جديد\n\n" + body;
  check("good Arabic passes gate", diagnoseSlotLlm(good, { strictFiller: false }).ok);
}
console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
