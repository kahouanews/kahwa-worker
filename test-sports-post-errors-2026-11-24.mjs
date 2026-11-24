// test-sports-post-errors-2026-11-24.mjs — radical fix for three live
// Sports-post errors from the Tue 2026-11-24 morning audit (fix in code,
// never from the page).
//   ERROR 1 (post 122113760433518080, 2026-11-23T12:03:09Z): the model
//   wrote "محكمة التحقيق الرياضية" (court of INVESTIGATION) for the
//   Court of Arbitration for Sport — the court is "محكمة التحكيم
//   الرياضية" (ARBITRATION). Fixed deterministically in AR_NAME_FIXES
//   (the 2026-11-23 Yamal precedent: canonicalizeArNames rewrites
//   known-wrong names on the breaking path too).
//   ERROR 2 (post 122113775901518080, 2026-11-23T13:35:58Z): Djurgården–
//   Sirius played Sun 22 Nov 2026, but the post says "23 نوفمبر 2026"
//   — the model took the ARTICLE's publication date as the match date.
//   checkSlotFacts is blind to it (23 Nov == pubDate, so it passes).
//   Fixed in the breaking prompt: the match date is the date in the
//   article text itself, never the publication date; no date at all
//   when the text states none.
//   ERROR 3 (post 122113745997518080, 2026-11-23T11:35:48Z): "ماتيلدا
//   فينبرج سجلت هدفين" — she scored ONCE (74', assisted by Spence)
//   and ASSISTED Jess Naz (79'); the other Spurs goal was Cathinka
//   Tandberg (40'). The SOURCE description itself said "scored twice"
//   (see the 2026-11-23 test fixture, SPENCE_ITEM.description), so no
//   model-only rule could have caught the live case — the prompt rule
//   below guards the MODEL-invented variant of the same error (goal +
//   assist conflated into two goals). A source-error cross-check
//   (FotMob scorer list on the breaking path) is the follow-up, not
//   part of this fix.
// Run: node test-sports-post-errors-2026-11-24.mjs
import { canonicalizeArNames, checkSlotFacts, LLM_SYSTEM_PROMPT_SPORTS } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- ERROR 1: CAS name ----------
const CAS_WRONG = "تصدر محكمة التحقيق الرياضية قرارها الفصل بخصوص سحب لقب كاس افريقيا للامم 2025 من المنتخب السنغالي.";
check("E1 FIXED: 'محكمة التحقيق الرياضية' canonicalized to 'محكمة التحكيم الرياضية'",
  canonicalizeArNames(CAS_WRONG).text === "تصدر محكمة التحكيم الرياضية قرارها الفصل بخصوص سحب لقب كاس افريقيا للامم 2025 من المنتخب السنغالي.",
  "got: " + canonicalizeArNames(CAS_WRONG).text);
check("E1: the fix is recorded in AR_NAME_FIXES (not just the rewrite)",
  canonicalizeArNames("محكمة التحقيق الرياضية").fixed.length === 1);
check("E1 NO FALSE POSITIVE: bare 'التحقيق' elsewhere is untouched",
  canonicalizeArNames("فتح تحقيق في الحادثة").text === "فتح تحقيق في الحادثة");

// ---------- ERROR 2: match date vs publication date ----------
const DJURGARDEN_ITEM = {
  title: "Sirius 1-0 Djurgården: fans cheer own missed penalty",
  description: "Sirius beat Djurgården 1-0 in the Swedish Allsvenskan on Sunday. Djurgården fans cheered as their side missed a penalty, boosting Sirius and denting Hammarby's title hopes.",
  pubDate: "Sun, 23 Nov 2026 13:00:00 GMT",
  sourceName: "BBC",
};
const DJURGARDEN_BAD = "فاز فريق سيريوس على ضيفه يورغاردن بهدف دون رد في الدوري السويدي الممتاز لكرة القدم يوم 23 نوفمبر 2026.";
check("E2 OLD GATE BLIND: checkSlotFacts passes the 23-Nov date (it equals pubDate)",
  checkSlotFacts("", DJURGARDEN_BAD, DJURGARDEN_ITEM).ok === true);
check("E2 FIXED (prompt): the breaking prompt forbids the publication date as the match date",
  LLM_SYSTEM_PROMPT_SPORTS.includes("تاريخ المباراة هو التاريخ المذكور في نص الخبر نفسه") && LLM_SYSTEM_PROMPT_SPORTS.includes("وليس تاريخ نشر الخبر"));
check("E2 FIXED (prompt): no date at all when the text states none",
  LLM_SYSTEM_PROMPT_SPORTS.includes("إذا لم يذكر النص تاريخ المباراة صراحةً، فلا تذكر أي تاريخ"));

// ---------- ERROR 3: goal + assist is not two goals ----------
check("E3 FIXED (prompt): the breaking prompt forbids crediting two goals without an explicit count",
  LLM_SYSTEM_PROMPT_SPORTS.includes("لا تنسب للاعب أكثر من هدف إلا إذا ذكر النص صراحةً عدد أهدافه"));
check("E3 FIXED (prompt): goal + assist is explicitly not two goals",
  LLM_SYSTEM_PROMPT_SPORTS.includes("الهدف الواحد مع تمريرة حاسمة ليس هدفين"));

// ---------- the breaking prompt keeps its standing rules ----------
check("prompt still bans Israel/UAE",
  LLM_SYSTEM_PROMPT_SPORTS.includes("لا تذكر إسرائيل أو الإمارات"));
check("prompt still requires the post's own words (originality)",
  LLM_SYSTEM_PROMPT_SPORTS.includes("بكلماتك أنت تماماً"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
