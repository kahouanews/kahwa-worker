// test-gender-gate-w6w21-2026-12-01.mjs — regression tests for the wave-6
// gender-gate fixes (agent w6w21), implementing trio briefs w24-F01/F02/F03/F05
// against live main 5a39d342 (re-verified STILL LIVE 1 Dec 2026, 18/18 harness
// checks incl. the exact w23-F01 / w24-F01..F05 repros — see work/wave6/w6w21/).
//   F01: R2 was headline-only — a masculine role noun in the BODY of a
//        women's story passed. Now either part fails (per-pair).
//   F02: R2 was defeated by ANY feminine role word, even from a different
//        pair. Now only the SAME pair's feminine form excuses it.
//   F03: tashkeel split gender tokens ("قائِد" -> "قائ"+"د"), so a
//        diacritised role noun escaped. arWordSet/arWordTokens now strip
//        tashkeel + tatweel before splitting (same class as normArKey).
//   F05: isWomensStory Arabic branch knew only للسيدات/دوري/كأس السيدات.
//        Bare "سيدات" now covers بطولة/منتخب/كرة السيدات (+ "دوري سيدات").
// w24-F04 (plural role nouns) is NOT fixed here — plural inventory is a
// trio design question; the brief stays open. w23-F01 (folded table
// spellings السمالك/المسري/النسر) is NOT fixed here — same reason.
// Run: node test-gender-gate-w6w21-2026-12-01.mjs
import { checkGenderAgreement, finalizeSlotText, isWomensStory } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const WSL = { title: "Women's Super League: Arsenal win" };
const NEUTRAL = { title: "Arsenal win the derby" };

// ---------- F01: body-only masculine now fails ----------
check("F01 body-only masculine FAILS",
  checkGenderAgreement("فوز كبير لمنتخب السيدات اليوم", "قائد الفريق سجل هدف الفوز في الشوط الثاني", WSL).ok === false);
check("F01 body-only masculine bad code names the pair",
  (() => { const r = checkGenderAgreement("فوز كبير اليوم", "قائد الفريق سجل هدف الفوز", WSL); return r.bad.includes("gender:قائد-masculine"); })());
check("F01 control: headline masculine still fails",
  checkGenderAgreement("قائد المنتخب يقود الفريق للفوز", "فوز كبير اليوم", WSL).ok === false);

// ---------- F02: different-pair feminine no longer excuses ----------
check("F02 diff-pair feminine does NOT excuse headline masculine",
  checkGenderAgreement("قائد المنتخب يقود الفريق للفوز", "لاعبة المنتخب سجلت هدف الفوز اليوم", WSL).ok === false);
check("F02 control: same-pair feminine contrast still fails via R1",
  checkGenderAgreement("قائد المنتخب يقود الفريق", "قائدة المنتخب سجلت هدف الفوز", WSL).ok === false);
check("F02 control: fully feminine draft passes",
  checkGenderAgreement("قائدة المنتخب تقود الفريق للفوز", "قادت قائدة المنتخب فريقها للفوز الكبير", WSL).ok === true);

// ---------- F03: tashkeel no longer escapes ----------
check("F03 diacritised masculine headline FAILS",
  checkGenderAgreement("قائِد المنتخب يقود الفريق للفوز", "فوز كبير اليوم", WSL).ok === false);
check("F03 control: undiacritised masculine headline fails (as before)",
  checkGenderAgreement("قائد المنتخب يقود الفريق للفوز", "فوز كبير اليوم", WSL).ok === false);
check("F03 no false positive: diacritised feminine headline passes",
  checkGenderAgreement("قائِدة المنتخب تقود الفريق للفوز", "فوز كبير اليوم", WSL).ok === true);

// ---------- F05: wider Arabic women's forms ----------
check("F05 بطولة السيدات is women's", isWomensStory(NEUTRAL, "بطولة السيدات تنطلق اليوم", "") === true);
check("F05 منتخب السيدات is women's", isWomensStory(NEUTRAL, "منتخب السيدات يفوز اليوم", "") === true);
check("F05 كرة السيدات is women's", isWomensStory(NEUTRAL, "كرة السيدات", "") === true);
check("F05 دوري سيدات (no ال) is women's", isWomensStory(NEUTRAL, "دوري سيدات ينطلق", "") === true);
check("F05 control: دوري السيدات still women's", isWomensStory(NEUTRAL, "دوري السيدات ينطلق", "") === true);
check("F05 control: men's story still not women's", isWomensStory(NEUTRAL, "فوز كبير للمنتخب اليوم", "") === false);

// ---------- no regressions on the founding cases ----------
// Spence (23 Nov): masculine headline + feminine body fails (R1).
check("REG Spence headline/body contrast still fails",
  checkGenderAgreement("درو سبنس قائد توتنهام يلهم الفريق لفوز مفاجئ على مانشستر سيتي في الدوري الإنجليزي للسيدات.", "قائدة توتنهام درو سبنس قدمت أداءً مميزًا.", WSL).ok === false);
// Team subject: "سجل الفريق" in a women's story still passes (verbs
// are never judged without a name; R2 only covers role NOUNS).
check("REG 'سجل الفريق' in women's story still passes",
  checkGenderAgreement("سجل الفريق هدفين في الشوط الثاني.", "سجلت درو سبنس هدفا وصنعت آخر في فوز توتنهام على مانشستر سيتي.", WSL).ok === true);
// Men's story: masculine forms still pass.
check("REG men's story masculine forms pass",
  checkGenderAgreement("محمد صلاح قائد ليفربول يلهم الفريق للفوز على مانشستر يونايتد.", "قاد محمد صلاح ليفربول لفوز كبير بنتيجة 4-0 على مانشستر يونايتد في أنفيلد.", NEUTRAL).ok === true);
// End-to-end: finalizeSlotText surfaces the F01 fail (ladder re-picks).
check("REG finalizeSlotText surfaces body-only masculine fail",
  finalizeSlotText("فوز كبير لمنتخب السيدات اليوم", "قائد الفريق سجل هدف الفوز في الشوط الثاني", WSL).gender.ok === false);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
