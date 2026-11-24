// test-writer-fix-2026-11-24.mjs — radical fix for two live Sports-post
// writing errors from Tue 2026-11-24 (fix in code, never from the page;
// Momo's order 15:43 CET: "خليه، صلح الكتابة برك" — leave the post up,
// fix the writing only).
//   ERROR 1 (post 122114107827518080, 2026-11-24T14:35:33Z): headline
//   "السنغال تُعيد لقب كأس الأمم الأفريقية 2025" is BACKWARDS — تُعيد
//   means Senegal GIVES the title back; the truth is the opposite
//   (CAS restored the title TO Senegal). Correct: "تستعيد" / "أُعيد
//   اللقب إلى السنغال". The body also lacks the why: Senegal won the
//   final 1-0 in Jan 2026, CAF stripped the title in March and gave it
//   to Morocco, CAS restored it today 24 Nov (Reuters/The Times/
//   talkSPORT, all 24 Nov 2026). The robot was fast (posted within the
//   hour) — the facts are right, the wording is wrong.
//   ERROR 2 (post 122114102445518080, 2026-11-24T13:55:02Z): a Moroccan
//   FA complaint written as if the final has not happened yet ("ضمان
//   سير المواجهة النهائية") ten months after the final.
// Run: node test-writer-fix-2026-11-24.mjs
import {
  checkRestorationVerbs, checkRestorationContext, checkStaleFraming,
  checkWriterMeaning, checkSlotFacts, isRestorationStory,
  isDecisionRestoration, gradeSlotDiag,
  LLM_SLOT_PROMPT, LLM_REPAIR_PROMPT, LLM_SYSTEM_PROMPT_SPORTS,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- Fixtures: the two live posts, verbatim ----------
const CAS_ITEM = {
  title: "Senegal reinstated as 2025 Africa Cup of Nations winners",
  description: "Senegal were reinstated as 2025 Africa Cup of Nations winners after the Court of Arbitration for Sport upheld their appeal against being stripped of the title. Senegal beat Morocco 1-0 in the final in Rabat in January.",
  pubDate: "Tue, 24 Nov 2026 12:00:00 GMT",
  sourceName: "Reuters",
};
const BAD_H = "السنغال تُعيد لقب كأس الأمم الأفريقية 2025";
const BAD_B = "بعد عشرة أشهر من نهائي كأس الأمم الأفريقية 2025، أعيدت السنغال كبطلة للمسابقة بموجب قرار صادر عن محكمة التحكيم الرياضي.";

const GOOD_H = "السنغال تستعيد لقب كأس الأمم الأفريقية 2025";
const GOOD_B = "بعد أن سحب الكاف اللقب في مارس ومنحه للمغرب، أعادت محكمة التحكيم الرياضي اليوم اللقب إلى السنغال، وأكدت نتيجة النهائي 1-0.";

const COMPLAINT_ITEM = {
  title: "Morocco FA files complaint over AFCON final incident",
  description: "The Moroccan federation filed a complaint about an incident before the final. Senegal beat Morocco 1-0 in the Africa Cup of Nations final in Rabat.",
  pubDate: "Tue, 24 Nov 2026 13:00:00 GMT",
  sourceName: "BBC",
};
const STALE_H = "تقدم الاتحاد المغربي لكرة القدم بشكوى رسمية";
const STALE_B = "وتأتي هذه الخطوة وسط توتر واختلافات في وجهات النظر حول تنظيم اللقاء الحاسم. ويترقب الشارع الرياضي القرار الرسمي للجهات المنظمة لضمان سير المواجهة النهائية في ظروف طبيعية وعادلة.";
const PREVIEW_ITEM = {
  title: "Morocco and Senegal prepare for the Africa Cup of Nations final",
  description: "Morocco and Senegal prepare for the Africa Cup of Nations final in Rabat on Sunday.",
  pubDate: "Sat, 17 Jan 2026 13:00:00 GMT",
  sourceName: "BBC",
};

// ---------- ERROR 1: reversed restoration verb ----------
check("E1 LIVE POST FAILS the verb gate",
  checkRestorationVerbs(BAD_H, BAD_B).ok === false,
  "got: " + JSON.stringify(checkRestorationVerbs(BAD_H, BAD_B)));
check("E1 verb gate names the reversed phrase",
  ((checkRestorationVerbs(BAD_H, BAD_B).bad || [])[0] || "").includes("تعيد"),
  "got: " + JSON.stringify(checkRestorationVerbs(BAD_H, BAD_B).bad));
check("E1 LIVE POST FAILS the why-context gate (no strip marker)",
  checkRestorationContext(BAD_H, BAD_B).ok === false &&
  checkRestorationContext(BAD_H, BAD_B).bad.includes("no-strip"),
  "got: " + JSON.stringify(checkRestorationContext(BAD_H, BAD_B)));
check("E1 LIVE POST is a restoration story AND a decision restoration",
  isRestorationStory(BAD_H, BAD_B) === true && isDecisionRestoration(BAD_H, BAD_B) === true);
check("E1 checkWriterMeaning fails the live post with reason restoration-verb",
  (() => { const r = checkWriterMeaning(BAD_H, BAD_B, CAS_ITEM); return !r.ok && r.reason === "restoration-verb"; })(),
  "got: " + JSON.stringify(checkWriterMeaning(BAD_H, BAD_B, CAS_ITEM)));
check("E1 gradeSlotDiag maps restoration-verb to C (re-pick, never repair)",
  gradeSlotDiag({ ok: false, reason: "restoration-verb" }) === "C");
check("E1 gradeSlotDiag maps restoration-context to C",
  gradeSlotDiag({ ok: false, reason: "restoration-context" }) === "C");

// ---------- ERROR 1: corrected text passes everything ----------
check("E1 FIXED: corrected headline/body pass the verb gate",
  checkRestorationVerbs(GOOD_H, GOOD_B).ok === true,
  "got: " + JSON.stringify(checkRestorationVerbs(GOOD_H, GOOD_B)));
check("E1 FIXED: corrected text passes the why-context gate (strip+restore+time)",
  checkRestorationContext(GOOD_H, GOOD_B).ok === true,
  "got: " + JSON.stringify(checkRestorationContext(GOOD_H, GOOD_B)));
check("E1 FIXED: corrected text passes checkWriterMeaning end to end",
  checkWriterMeaning(GOOD_H, GOOD_B, CAS_ITEM).ok === true,
  "got: " + JSON.stringify(checkWriterMeaning(GOOD_H, GOOD_B, CAS_ITEM)));
check("E1 FIXED: corrected text also passes the existing fact check (1-0 is in the source)",
  checkSlotFacts(GOOD_H, GOOD_B, CAS_ITEM).ok === true,
  "got: " + JSON.stringify(checkSlotFacts(GOOD_H, GOOD_B, CAS_ITEM)));

// ---------- Correct forms that must NEVER be flagged ----------
check("NO FALSE POSITIVE: passive 'أُعيد اللقب إلى السنغال' passes the verb gate",
  checkRestorationVerbs("أُعيد اللقب إلى السنغال بعد حكم المحكمة", "أعادت محكمة التحكيم اللقب إلى السنغال اليوم.").ok === true,
  "got: " + JSON.stringify(checkRestorationVerbs("أُعيد اللقب إلى السنغال بعد حكم المحكمة", "أعادت محكمة التحكيم اللقب إلى السنغال اليوم.")));
check("NO FALSE POSITIVE: 'أعاد الاتحاد اللقب إلى السنغال' (correct use of أعاد) passes",
  checkRestorationVerbs("أعاد الاتحاد اللقب إلى السنغال", "أعاد الاتحاد الدولي اللقب إلى السنغال بعد قرار المحكمة.").ok === true);
check("NO FALSE POSITIVE: on-pitch regain 'ريال مدريد يعيد لقب الدوري' (no court) passes the verb gate",
  checkRestorationVerbs("ريال مدريد يعيد لقب الدوري الإسباني", "فاز ريال مدريد على برشلونة 2-0 وتوج باللقب.").ok === true);
check("NO FALSE POSITIVE: on-pitch regain skips the why-context gate (not a decision restoration)",
  checkWriterMeaning("ريال مدريد يعيد لقب الدوري الإسباني", "فاز ريال مدريد على برشلونة 2-0 وتوج باللقب.", CAS_ITEM).ok === true,
  "got: " + JSON.stringify(checkWriterMeaning("ريال مدريد يعيد لقب الدوري الإسباني", "فاز ريال مدريد على برشلونة 2-0 وتوج باللقب.", CAS_ITEM)));
check("NO FALSE POSITIVE: ordinary title win is not a restoration story",
  isRestorationStory("السنغال تفوز بلقب كأس الأمم الأفريقية", "فازت السنغال على المغرب 1-0 في النهائي.") === false);
check("NO FALSE POSITIVE: 'أعاد الحكم المباراة' (referee restarts the match) is untouched",
  checkRestorationVerbs("الحكم يعيد المباراة بعد توقفها", "أعاد الحكم المباراة بعد توقف دام عشر دقائق.").ok === true);

// ---------- ERROR 2: stale future framing of a finished final ----------
check("E2 LIVE POST FAILS the stale-framing gate",
  checkStaleFraming(STALE_H, STALE_B, COMPLAINT_ITEM).ok === false,
  "got: " + JSON.stringify(checkStaleFraming(STALE_H, STALE_B, COMPLAINT_ITEM)));
check("E2 checkWriterMeaning fails the live complaint post with reason stale-framing",
  (() => { const r = checkWriterMeaning(STALE_H, STALE_B, COMPLAINT_ITEM); return !r.ok && r.reason === "stale-framing"; })(),
  "got: " + JSON.stringify(checkWriterMeaning(STALE_H, STALE_B, COMPLAINT_ITEM)));
check("E2 gradeSlotDiag maps stale-framing to C",
  gradeSlotDiag({ ok: false, reason: "stale-framing" }) === "C");
check("E2 NO FALSE POSITIVE: same wording against a PREVIEW source passes (final not yet played)",
  checkStaleFraming(STALE_H, STALE_B, PREVIEW_ITEM).ok === true,
  "got: " + JSON.stringify(checkStaleFraming(STALE_H, STALE_B, PREVIEW_ITEM)));
check("E2 NO FALSE POSITIVE: a future edition (2027) is never stale",
  checkStaleFraming("النهائي المقبل لكأس الأمم 2027", "النهائي المقبل لكأس الأمم 2027 سيقام في كينيا وتنزانيا وأوغندا.", COMPLAINT_ITEM).ok === true);

// ---------- Prompt rules (the first-try help, gates are the enforcement) ----------
check("PROMPT: slot prompt requires تستعيد / أُعيد اللقب إلى, never تُعيد",
  LLM_SLOT_PROMPT.includes("تستعيد") && LLM_SLOT_PROMPT.includes("أُعيد اللقب إلى") && LLM_SLOT_PROMPT.includes("لا تكتب أبداً «تُعيد»"));
check("PROMPT: slot prompt requires the full why (who stripped it, when, who restored it, when)",
  LLM_SLOT_PROMPT.includes("من سحب اللقب ومتى، ومن أعاده ومتى"));
check("PROMPT: slot prompt forbids future framing of a finished match",
  LLM_SLOT_PROMPT.includes("بصيغة المستقبل") && LLM_SLOT_PROMPT.includes("إذا كان الخبر نفسه يذكر أن المباراة انتهت"));
check("PROMPT: breaking prompt carries the restoration rule (8) and the tense rule (9)",
  LLM_SYSTEM_PROMPT_SPORTS.includes("(8) الاستعادة") && LLM_SYSTEM_PROMPT_SPORTS.includes("(9) الزمن"));
check("PROMPT: repair prompt keeps the restoration rule through a repair",
  LLM_REPAIR_PROMPT.includes("تستعيد") && LLM_REPAIR_PROMPT.includes("لا تكتب عن مباراة انتهت بصيغة المستقبل"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
