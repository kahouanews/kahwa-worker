check("E2 DIGIT PATH: «النتائج الحالية» + a digit pair (4-0) from a stale source fails",
  checkCurrentScoresFreshness(GOR_H, "تشير النتائج الحالية إلى فوز برشلونة 4-0 على صباح.", GOR_ITEM, NOW_2005).ok === false);
check("E2 FAIL-CLOSED (radical freshness fix 2026-11-26, audit A H9): missing pubDate fails",
  checkCurrentScoresFreshness(GOR_H, GOR_B, { ...GOR_ITEM, pubDate: undefined }, NOW_2005).ok === false);

// ---------- ERROR 3: Garnacho headline–body current situation ----------
const GAR_H = "وضعية غارناتشو الحالية مع أستون فيلا";
const GAR_B_BAD = "انضم غارناتشو إلى مانشستر يونايتد قادماً من أتلتيكو مدريد، وسجل هدفاً رائعاً في نوفمبر 2023، ثم تألق في نهائي كأس الاتحاد الإنجليزي في مايو 2024.";
const GAR_B_GOOD = "غارناتشو مستبعد من قائمة أستون فيلا في دوري الأبطال، ولم يلعب سوى 95 دقيقة هذا الموسم منذ انتقاله على سبيل الإعارة من تشيلسي.";
const GAR_ITEM = {
  title: "Garnacho frozen out at Chelsea, joins Aston Villa on season-long loan",
  description: "Alejandro Garnacho joined Aston Villa on a season-long loan from Chelsea after being frozen out. He has played 95 minutes in 7 appearances and was left out of the Champions League squad against Galatasaray on 24 November.",
  pubDate: "Tue, 25 Nov 2026 18:00:00 GMT",
  sourceName: "BBC",
};

check("E3 LIVE POST FAILS the current-situation gate (history-only body)",
  (() => { const r = checkCurrentSituationCoverage(GAR_H, GAR_B_BAD); return !r.ok && r.bad[0] === "headline-body-current"; })(),
  "got: " + JSON.stringify(checkCurrentSituationCoverage(GAR_H, GAR_B_BAD)));
check("E3 checkWriterMeaning fails the live post with reason headline-body-current",
  (() => { const r = checkWriterMeaning(GAR_H, GAR_B_BAD, GAR_ITEM); return !r.ok && r.reason === "headline-body-current"; })(),
  "got: " + JSON.stringify(checkWriterMeaning(GAR_H, GAR_B_BAD, GAR_ITEM)));
check("E3 gradeSlotDiag maps headline-body-current to C",
  gradeSlotDiag({ ok: false, reason: "headline-body-current" }) === "C");
check("E3 checkSlotFacts alone does NOT catch it (years are exempt; the failure is isolated to the meaning gate)",
  checkSlotFacts(GAR_H, GAR_B_BAD, GAR_ITEM).ok === true,
  "got: " + JSON.stringify(checkSlotFacts(GAR_H, GAR_B_BAD, GAR_ITEM)));
check("E3 PASS: good current body (مستبعد… 95 دقيقة هذا الموسم… منذ) passes meaning + facts",
  checkCurrentSituationCoverage(GAR_H, GAR_B_GOOD).ok === true &&
  checkWriterMeaning(GAR_H, GAR_B_GOOD, GAR_ITEM).ok === true &&
  checkSlotFacts(GAR_H, GAR_B_GOOD, GAR_ITEM).ok === true,
  "meaning: " + JSON.stringify(checkWriterMeaning(GAR_H, GAR_B_GOOD, GAR_ITEM)) + " facts: " + JSON.stringify(checkSlotFacts(GAR_H, GAR_B_GOOD, GAR_ITEM)));
check("E3 PASS: headline without الحالية/وضعيته does not fire (no current promise made)",
  checkCurrentSituationCoverage("غارناتشو ينتقل إلى أستون فيلا", GAR_B_BAD).ok === true);
check("E3 DOCUMENTED LIMIT: a present-tense body in words outside the marker list fails (cost: one re-pick, never a bad post)",
  checkCurrentSituationCoverage(GAR_H, "غارناتشو خارج حسابات المدرب في أستون فيلا، ويشارك أساسياً نادراً مع الفريق.").ok === false);

// ---------- ERROR 4: Bellingham half-volley vs volley ----------
const BEL_H = "بيلينغهام يسجل هدفاً رائعاً لريال مدريد";
const BEL_B = "سجل جود بيلينغهام هدفاً رائعاً بتسديدة نصف طائرة في الدقيقة 60 ليمنح ريال مدريد التقدم على منافسه.";
const BEL_ITEM = {
  title: "Bellingham scores stunning 60th-minute volley for Real Madrid",
  description: "Jude Bellingham flicked it up and then sliced a stunning volley into the net in the 60th minute.",
  pubDate: "Tue, 25 Nov 2026 14:00:00 GMT",
  sourceName: "FotMob",
};
const BEL_ITEM_HALF = {
  ...BEL_ITEM,
  title: "Bellingham scores stunning 60th-minute half-volley for Real Madrid",
  description: "Jude Bellingham scored with a stunning half-volley in the 60th minute.",
};
const BEL_ITEM_AR = {
  ...BEL_ITEM,
  title: "بيلينغهام يسجل بتسديدة نصف طائرة",
  description: "سجل جود بيلينغهام هدفاً بتسديدة نصف طائرة في الدقيقة 60.",
};

check("E4 LIVE POST FAILS the technical-term gate (نصف طائرة, source says volley)",
  (() => { const r = checkTechnicalTermGrounding(BEL_H, BEL_B, BEL_ITEM); return !r.ok && r.bad[0] === "term:نصف-طائرة"; })(),
  "got: " + JSON.stringify(checkTechnicalTermGrounding(BEL_H, BEL_B, BEL_ITEM)));
check("E4 checkSlotFacts fails the live post on the term only (60 is in the source)",
  (() => { const r = checkSlotFacts(BEL_H, BEL_B, BEL_ITEM); return !r.ok && r.bad.length === 1 && r.bad[0] === "term:نصف-طائرة"; })(),
  "got: " + JSON.stringify(checkSlotFacts(BEL_H, BEL_B, BEL_ITEM)));
check("E4 checkBreakingText fails the live post with reason fact-check",
  (() => { const r = checkBreakingText(BEL_B, BEL_ITEM); return !r.ok && r.reason === "fact-check"; })(),
  "got: " + JSON.stringify(checkBreakingText(BEL_B, BEL_ITEM)));
check("E4 PASS: genuine half-volley story (source says half-volley) passes term + facts",
  checkTechnicalTermGrounding(BEL_H, BEL_B, BEL_ITEM_HALF).ok === true &&
  checkSlotFacts(BEL_H, BEL_B, BEL_ITEM_HALF).ok === true);
check("E4 PASS: Arabic-grounded source (نصف طائرة in the source) passes",
  checkTechnicalTermGrounding(BEL_H, BEL_B, BEL_ITEM_AR).ok === true);
check("E4 PASS: body without نصف طائرة does not fire",
  checkTechnicalTermGrounding(BEL_H, "سجل جود بيلينغهام هدفاً رائعاً بتسديدة طائرة في الدقيقة 60.", BEL_ITEM).ok === true);

// ---------- SECONDARY: pubDate + today in the writer user message ----------
check("MSG: writerUserMessage carries pubDate + today when a pubDate exists",
  (() => { const m = writerUserMessage(RON_ITEM); return m.includes("تاريخ نشر الخبر: Tue, 25 Nov 2026 10:00:00 GMT") && m.includes("تاريخ اليوم: " + new Date().toISOString().slice(0, 10)); })(),
  "got: " + JSON.stringify(writerUserMessage(RON_ITEM)));
check("MSG: writerUserMessage without pubDate is byte-identical to the old message (repair drafts unchanged)",
  writerUserMessage({ title: "T", description: "D", sourceName: "S" }) === "العنوان: T\nالنص: D\nالمصدر: S");

// ---------- Prompt rules (first-try help; gates are the enforcement) ----------
check("PROMPT: slot prompt requires a bare month to be the pub month or the one before it",
  LLM_SLOT_PROMPT.includes("شهر النشر الحالي أو الشهر الذي قبله"));
check("PROMPT: slot prompt forbids «النتائج الحالية» from an old story",
  LLM_SLOT_PROMPT.includes("ولا تكتب «النتائج الحالية» إلا إذا كان الخبر نفسه حديثاً"));
check("PROMPT: slot prompt requires the current situation in the body when the headline promises it",
  LLM_SLOT_PROMPT.includes("وضعيته الحالية"));
check("PROMPT: slot prompt grounds نصف طائرة in the source (half-volley)",
  LLM_SLOT_PROMPT.includes("نصف طائرة") && LLM_SLOT_PROMPT.includes("half-volley"));
check("PROMPT: breaking prompt carries rule (13) bare month + technical terms",
  LLM_SYSTEM_PROMPT_SPORTS.includes("(13) الزمن والمصطلحات") && LLM_SYSTEM_PROMPT_SPORTS.includes("نصف طائرة"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
