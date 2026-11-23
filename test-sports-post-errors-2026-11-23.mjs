// test-sports-post-errors-2026-11-23.mjs — radical fix for two live
// Sports-post errors (Momo 2026-11-23: fix in code, never from the page).
//   ERROR 1 (post 122113745997518080, 2026-11-23T11:35:48Z): masculine
//   headline ("درو سبنس قائد توتنهام يلهم الفريق") about a WOMAN —
//   Tottenham women's captain Drew Spence — while the body correctly
//   used feminine forms ("قائدة ... قادت ... فريقها").
//   ERROR 2 (post 122113770801518080, 2026-11-23T13:05:17Z): Lamine
//   Yamal written "لامين جمال" (Jamal — a different person) instead
//   of "لامين يامال".
// The old gates were blind to both: checkSlotFacts checks numbers and
// dates only, so both bad posts passed it (asserted below). The fix is
// post-generation and deterministic: canonicalizeArNames rewrites
// known-wrong names, checkGenderAgreement gates headline/body gender
// disagreement (Grade C, re-pick). Run: node test-sports-post-errors-2026-11-23.mjs
import { checkSlotFacts, canonicalizeArNames, checkGenderAgreement, finalizeSlotText, isWomensStory, gradeSlotDiag, LLM_SLOT_PROMPT, LLM_REPAIR_PROMPT } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- fixtures: the two exact live posts ----------
const SPENCE_HEADLINE = "درو سبنس قائد توتنهام يلهم الفريق لفوز مفاجئ على مانشستر سيتي في الدوري الإنجليزي للسيدات.";
const SPENCE_BODY = "قائدة توتنهام درو سبنس قدمت أداءً مميزًا قادت به فريقها لتحقيق فوز مفاجئ بنتيجة 3-1 ضد حامل اللقب مانشستر سيتي، حيث سجلت ماتيلدا فينبرج هدفين بعد تمريرات حاسمة من سبنس.";
const SPENCE_ITEM = {
  title: "Tottenham Women 3-1 Man City Women: Drew Spence inspires Spurs to shock win",
  description: "Drew Spence captained Tottenham to a surprise 3-1 win over champions Manchester City in the Women's Super League. Matilda Vinberg scored twice after assists from Spence.",
  pubDate: "Sun, 23 Nov 2026 11:00:00 GMT",
  sourceName: "BBC",
};
const YAMAL_HEADLINE = "غياب لامين جمال عن برشلونة أمام صباح الأربعاء";
const YAMAL_BODY = "يغيب لامين جمال عن صفوف برشلونة في مواجهة نادي صباح الأربعاء بسبب آلام في الكاحل الأيمن.";
const YAMAL_ITEM = {
  title: "Lamine Yamal to miss Barcelona's game against Sabah with ankle pain",
  description: "Lamine Yamal will miss Barcelona's match against Sabah on Wednesday due to pain in his right ankle.",
  pubDate: "Sun, 23 Nov 2026 12:00:00 GMT",
  sourceName: "BBC",
};
const MENS_ITEM = {
  title: "Liverpool 4-0 Manchester United: Arne Slot's side thrash Ruben Amorim's men",
  description: "Liverpool thrashed Manchester United 4-0 at Anfield on Sunday, 22 November 2026. Mohamed Salah captained the side.",
  pubDate: "Sun, 22 Nov 2026 20:00:00 GMT",
  sourceName: "BBC",
};

// ---------- the old gates were blind to both errors ----------
check("OLD GATE BLIND (E1): checkSlotFacts passes the misgendered Spence post",
  checkSlotFacts(SPENCE_HEADLINE, SPENCE_BODY, SPENCE_ITEM).ok === true);
check("OLD GATE BLIND (E2): checkSlotFacts passes the Yamal-as-Jamal post",
  checkSlotFacts(YAMAL_HEADLINE, YAMAL_BODY, YAMAL_ITEM).ok === true);

// ---------- ERROR 1: gender agreement ----------
check("E1 REPRO: the exact live Spence headline+body FAIL the gender gate",
  (() => { const r = checkGenderAgreement(SPENCE_HEADLINE, SPENCE_BODY, SPENCE_ITEM); return r.ok === false && (r.bad || []).some((b) => b === "gender:قائد/قائدة"); })());
check("E1 REPRO via finalizeSlotText: gender not ok (ladder would re-pick)",
  finalizeSlotText(SPENCE_HEADLINE, SPENCE_BODY, SPENCE_ITEM).gender.ok === false);
check("E1 FIXED: corrected feminine headline passes the gender gate",
  checkGenderAgreement("درو سبنس قائدة توتنهام تلهم الفريق لفوز مفاجئ على مانشستر سيتي في الدوري الإنجليزي للسيدات.", SPENCE_BODY, SPENCE_ITEM).ok === true);
check("E1 R2 (both parts wrong): masculine headline + masculine body FAIL",
  checkGenderAgreement("درو سبنس قائد توتنهام قاد فريقه للفوز على مانشستر سيتي في الدوري الإنجليزي للسيدات.", "قاد درو سبنس فريقه لتحقيق فوز مفاجئ بنتيجة 3-1 ضد مانشستر سيتي.", SPENCE_ITEM).ok === false);
check("E1 R3 (verb, name-anchored): masculine verb by the female name FAILS",
  (() => { const r = checkGenderAgreement("درو سبنس سجل هدف الفوز لتوتنهام على مانشستر سيتي في الدوري الإنجليزي للسيدات.", "سجلت درو سبنس هدف الفوز لتوتنهام في الشوط الثاني.", SPENCE_ITEM); return r.ok === false && (r.bad || []).some((b) => b === "gender:سجل/سجلت"); })());
check("E1 R1 with definite article: headline 'القائد' still caught",
  checkGenderAgreement("القائد درو سبنس يلهم توتنهام للفوز في الدوري الإنجليزي للسيدات.", SPENCE_BODY, SPENCE_ITEM).ok === false);
check("E1 NO FALSE POSITIVE (men): masculine forms in a men's story pass",
  checkGenderAgreement("محمد صلاح قائد ليفربول يلهم الفريق للفوز على مانشستر يونايتد.", "قاد محمد صلاح ليفربول لفوز كبير بنتيجة 4-0 على مانشستر يونايتد في أنفيلد.", MENS_ITEM).ok === true);
check("E1 NO FALSE POSITIVE (team subject): 'سجل الفريق' in a women's story passes",
  checkGenderAgreement("سجل الفريق هدفين في الشوط الثاني.", "سجلت درو سبنس هدفا وصنعت آخر في فوز توتنهام على مانشستر سيتي.", SPENCE_ITEM).ok === true);
check("E1 NO FALSE POSITIVE (women, all feminine): fully feminine draft passes",
  checkGenderAgreement("درو سبنس قائدة توتنهام تقود الفريق للفوز على مانشستر سيتي.", "قادت درو سبنس فريقها لفوز مفاجئ بنتيجة 3-1 ضد مانشستر سيتي.", SPENCE_ITEM).ok === true);
check("isWomensStory: Women's Super League source is women's",
  isWomensStory(SPENCE_ITEM, "", "") === true);
check("isWomensStory: Arabic 'للسيدات' in the text is women's",
  isWomensStory({ title: "Tottenham v Man City", description: "Spurs win 3-1." }, "درو سبنس قائدة توتنهام في الدوري الإنجليزي للسيدات.", "") === true);
check("isWomensStory: men's Premier League source is not women's",
  isWomensStory(MENS_ITEM, "", "") === false);
check("gradeSlotDiag: gender-check grades C (re-pick, never repair)",
  gradeSlotDiag({ ok: false, reason: "gender-check" }) === "C");

// ---------- ERROR 2: name canonicalization ----------
check("E2 REPRO: the exact live Yamal headline is fixed to 'لامين يامال'",
  canonicalizeArNames(YAMAL_HEADLINE).text === "غياب لامين يامال عن برشلونة أمام صباح الأربعاء");
check("E2 REPRO: the exact live Yamal body is fixed (both occurrences)",
  (() => { const r = canonicalizeArNames(YAMAL_BODY); return r.text === "يغيب لامين يامال عن صفوف برشلونة في مواجهة نادي صباح الأربعاء بسبب آلام في الكاحل الأيمن." && r.fixed.includes("لامين جمال"); })());
check("E2 via finalizeSlotText: fixed headline+body, gender ok",
  (() => { const r = finalizeSlotText(YAMAL_HEADLINE, YAMAL_BODY, YAMAL_ITEM); return r.headline.includes("لامين يامال") && r.body.includes("لامين يامال") && !r.headline.includes("لامين جمال") && r.gender.ok === true; })());
check("E2 NEGATIVE: 'جمال موسيالا' (Jamal Musiala, correct) is untouched",
  canonicalizeArNames("جمال موسيالا يقود بايرن ميونخ للفوز على دورتموند.").text === "جمال موسيالا يقود بايرن ميونخ للفوز على دورتموند.");
check("E2 NEGATIVE: bare 'جمال' (a valid name on its own) is untouched",
  canonicalizeArNames("قال جمال إن الفريق جاهز للمباراة.").text === "قال جمال إن الفريق جاهز للمباراة.");
check("E2 NEGATIVE: 'ريان شرقي' (Cherki, correct) is untouched",
  canonicalizeArNames("ريان شرقي يقود ليون للفوز.").text === "ريان شرقي يقود ليون للفوز.");
check("E2 NEGATIVE: 'ليني يورو' (Yoro, correct) is untouched",
  canonicalizeArNames("ليني يورو يشارك أساسيا مع مانشستر يونايتد.").text === "ليني يورو يشارك أساسيا مع مانشستر يونايتد.");
check("E2 NEGATIVE: 'درو سبنس' (correct) is untouched by canonicalization",
  canonicalizeArNames("درو سبنس قائدة توتنهام.").text === "درو سبنس قائدة توتنهام.");

// ---------- prompt hardening ----------
check("SLOT PROMPT: women's-gender rule present",
  LLM_SLOT_PROMPT.includes("للسيدات") && LLM_SLOT_PROMPT.includes("قائدة"));
check("SLOT PROMPT: Yamal spelling rule present",
  LLM_SLOT_PROMPT.includes("لامين يامال"));
check("REPAIR PROMPT: women's-gender + Yamal rules present",
  LLM_REPAIR_PROMPT.includes("للسيدات") && LLM_REPAIR_PROMPT.includes("لامين يامال"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
