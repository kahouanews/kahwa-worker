// test-writer-temporal-fix-2026-11-25.mjs — radical fix for four live
// Sports-post temporal errors from Tue 2026-11-25 (fix in code, never
// from the page).
//   ERROR 1 (post 122114317233518080, 11:36 CET, Ronaldinho): "لعب مع
//   رافينا في سبتمبر الماضي" — WRONG. Ravenna–Forlì was Sunday
//   15 Nov 2026 (2-0, 45 min); September 2015 was his last match
//   BEFORE the return (Fluminense). Plus a garbled sentence (the 45'
//   were in the Ravenna match itself).
//   ERROR 2 (post 122114400597518080, 20:05 CET, Gordon/UCL roundup):
//   "تشير النتائج الحالية إلى تقدم برشلونة على صباح بهدف مقابل لا
//   شيء، وتعادل سلافيا براغ مع فياريال بدون أهداف" — STALE. At 20:05
//   live scores were Sabah 0–4 Barcelona (goals 31'/51'/55'/60') and
//   Slavia–Villarreal 0–1. The writer presented HT scores as "current".
//   ERROR 3 (post 122114395185518080, 19:35 CET, Garnacho): headline
//   promises his CURRENT situation with Aston Villa, body is history
//   only (Nov 2023, May 2024). Verified current: season-long loan from
//   Chelsea, frozen out, 95 min in 7 apps, left out of the UCL squad
//   vs Galatasaray 24 Nov.
//   ERROR 4 (post 122114354751518080, 15:35 CET, Bellingham): "تسديدة
//   نصف طائرة" — WRONG, it was a full VOLLEY at 60' (FotMob "stunning
//   60th-minute volley", Al Jazeera "flicked it up and then sliced a
//   stunning volley").
//   (The 16:01 Zamalek "intensifying preparations" post is style only —
//   the match, Sat 28 Nov CAF CL vs Club Africain, is real. NO code
//   fix for it.)
// Fixture honesty: the quoted clauses above are verbatim from the live
// posts as reported in the task handoff; surrounding body text is
// minimal scaffolding built around the verbatim clause, except the
// Gordon sentence, which is quoted whole. The Garnacho headline is
// representative of the live headline's promise (current situation
// with Aston Villa); its exact wording was not in the handoff.
// Run: node test-writer-temporal-fix-2026-11-25.mjs
import {
  checkSlotFacts, checkWriterMeaning, checkBreakingText, gradeSlotDiag,
  checkBareMonths, checkCurrentScoresFreshness, checkCurrentSituationCoverage,
  checkTechnicalTermGrounding, writerUserMessage,
  LLM_SLOT_PROMPT, LLM_SYSTEM_PROMPT_SPORTS,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- ERROR 1: Ronaldinho bare month ----------
const RON_H = "رونالدينيو يعود إلى الملاعب مع رافينا";
const RON_B_BAD = "عاد رونالدينيو إلى الملاعب ولعب مع رافينا في سبتمبر الماضي، وخاض 45 دقيقة في المباراة.";
const RON_ITEM = {
  title: "Ronaldinho returns for Ravenna against Forlì",
  description: "Ronaldinho returned to action for Ravenna in a 2-0 win over Forlì on Sunday 15 November 2026, playing 45 minutes. His last match before the return was for Fluminense in September 2015.",
  pubDate: "Tue, 25 Nov 2026 10:00:00 GMT",
  sourceName: "Reuters",
};

check("E1 LIVE POST FAILS the bare-month gate (سبتمبر الماضي, pub Nov 2026)",
  (() => { const r = checkBareMonths(RON_H, RON_B_BAD, RON_ITEM); return !r.ok && r.bad.includes("bare-month:9"); })(),
  "got: " + JSON.stringify(checkBareMonths(RON_H, RON_B_BAD, RON_ITEM)));
check("E1 checkSlotFacts fails the live post on the bare month only",
  (() => { const r = checkSlotFacts(RON_H, RON_B_BAD, RON_ITEM); return !r.ok && r.bad.length === 1 && r.bad[0] === "bare-month:9"; })(),
  "got: " + JSON.stringify(checkSlotFacts(RON_H, RON_B_BAD, RON_ITEM)));
check("E1 PASS: في نوفمبر الجاري (pub month) passes facts + bare-month",
  checkSlotFacts(RON_H, "عاد رونالدينيو إلى الملاعب ولعب مع رافينا في نوفمبر الجاري، وخاض 45 دقيقة في المباراة.", RON_ITEM).ok === true &&
  checkBareMonths(RON_H, "لعب مع رافينا في نوفمبر الجاري.", RON_ITEM).ok === true);
check("E1 PASS: في أكتوبر الماضي (pub month − 1) passes facts + bare-month",
  checkSlotFacts(RON_H, "عاد رونالدينيو إلى الملاعب ولعب مع رافينا في أكتوبر الماضي، وخاض 45 دقيقة في المباراة.", RON_ITEM).ok === true &&
  checkBareMonths(RON_H, "لعب مع رافينا في أكتوبر الماضي.", RON_ITEM).ok === true);
check("E1 PASS: في سبتمبر 2015 (year-qualified, explicit history) passes",
  checkSlotFacts(RON_H, "لعب رونالدينيو آخر مباراة له قبل العودة في سبتمبر 2015 مع فلومينينسي.", RON_ITEM).ok === true &&
  checkBareMonths(RON_H, "لعب آخر مباراة في سبتمبر 2015.", RON_ITEM).ok === true);
check("E1 PASS: الشهر الماضي (no month name) passes",
  checkSlotFacts(RON_H, "عاد رونالدينيو إلى الملاعب في الشهر الماضي.", RON_ITEM).ok === true &&
  checkBareMonths(RON_H, "عاد إلى الملاعب في الشهر الماضي.", RON_ITEM).ok === true);
check("E1 PASS: missing/unparseable pubDate fails open",
  checkBareMonths(RON_H, RON_B_BAD, { ...RON_ITEM, pubDate: undefined }).ok === true &&
  checkSlotFacts(RON_H, RON_B_BAD, { ...RON_ITEM, pubDate: undefined }).ok === true);
check("E1 EXEMPT: منذ سبتمبر (span start, not a point) passes",
  checkBareMonths(RON_H, "يلعب رونالدينيو مع رافينا منذ سبتمبر.", RON_ITEM).ok === true);
check("E1 NO DOUBLE-FIRE: day-qualified 15 نوفمبر fails only as date:15/11, never as bare-month",
  (() => { const r = checkSlotFacts(RON_H, "عاد رونالدينيو إلى الملاعب في 15 نوفمبر.", RON_ITEM); return !r.ok && r.bad.includes("date:15/11") && !r.bad.some((b) => b.startsWith("bare-month")); })(),
  "got: " + JSON.stringify(checkSlotFacts(RON_H, "عاد رونالدينيو إلى الملاعب في 15 نوفمبر.", RON_ITEM)));
check("E1 NARROWED (documented): unmarked bare month is fail-open — PR #72 GOOD text «سحب الكاف اللقب في مارس» (March 2026, pub 24 Nov 2026) passes",
  checkBareMonths("السنغال تستعيد لقب كأس الأمم الإفريقية", "بعد أن سحب الكاف اللقب في مارس ومنحه للمغرب، أعادت محكمة التحكيم الرياضي اليوم اللقب إلى السنغال.", { title: "CAS restores AFCON title to Senegal", description: "CAF stripped the title in March and gave it to Morocco; CAS restored it to Senegal today.", pubDate: "Tue, 24 Nov 2026 12:00:00 GMT", sourceName: "Reuters" }).ok === true);
check("E1 NARROWED (documented): «المقررة في شهر مارس» (March 2027 election, pub 24 Nov 2026) passes",
  checkBareMonths("تحديات صعبة تواجه فيليب ديالو في سباق رئاسة الاتحاد الدولي", "يواجه رئيس اتحاد كرة القدم الفرنسي فيليب ديالو صعوبات كبيرة في حشد الدعم لانتخابات رئاسة الاتحاد الدولي المقررة في شهر مارس.", { title: "Diallo faces tough FIFA race", description: "FIFA presidential election scheduled for March 2027.", pubDate: "Tue, 24 Nov 2026 19:00:00 GMT", sourceName: "BBC" }).ok === true);

// ---------- ERROR 2: Gordon stale "current results" ----------
const GOR_H = "نتائج مباريات دوري أبطال أوروبا مساء الثلاثاء";
const GOR_B = "تشير النتائج الحالية إلى تقدم برشلونة على صباح بهدف مقابل لا شيء، وتعادل سلافيا براغ مع فياريال بدون أهداف.";
const GOR_ITEM = {
  title: "Champions League live scores",
  description: "Follow live scores from Tuesday's Champions League matches.",
  pubDate: "Tue, 25 Nov 2026 18:35:00 GMT",
  sourceName: "Live scores",
};
const NOW_2005 = Date.parse("Tue, 25 Nov 2026 19:05:00 GMT"); // 20:05 CET, the live post time

check("E2 LIVE POST FAILS the current-scores freshness gate (pub 19:35, now 20:05 = 30 min stale)",
  (() => { const r = checkCurrentScoresFreshness(GOR_H, GOR_B, GOR_ITEM, NOW_2005); return !r.ok && r.bad[0] === "stale:current-scores"; })(),
  "got: " + JSON.stringify(checkCurrentScoresFreshness(GOR_H, GOR_B, GOR_ITEM, NOW_2005)));
check("E2 checkWriterMeaning fails the live post with reason stale-current-scores",
  (() => { const r = checkWriterMeaning(GOR_H, GOR_B, GOR_ITEM, NOW_2005); return !r.ok && r.reason === "stale-current-scores"; })(),
  "got: " + JSON.stringify(checkWriterMeaning(GOR_H, GOR_B, GOR_ITEM, NOW_2005)));
check("E2 gradeSlotDiag maps stale-current-scores to C",
  gradeSlotDiag({ ok: false, reason: "stale-current-scores" }) === "C");
check("E2 checkSlotFacts alone does NOT catch it (the failure is isolated to the meaning gate)",
  checkSlotFacts(GOR_H, GOR_B, GOR_ITEM).ok === true,
  "got: " + JSON.stringify(checkSlotFacts(GOR_H, GOR_B, GOR_ITEM)));
check("E2 PASS: same text, fresh source (pub 20:00, now 20:05 = 5 min) passes",
  checkCurrentScoresFreshness(GOR_H, GOR_B, { ...GOR_ITEM, pubDate: "Tue, 25 Nov 2026 19:00:00 GMT" }, NOW_2005).ok === true &&
  checkWriterMeaning(GOR_H, GOR_B, { ...GOR_ITEM, pubDate: "Tue, 25 Nov 2026 19:00:00 GMT" }, NOW_2005).ok === true);
check("E2 PASS: body without «النتائج الحالية» does not fire (stale source, no current claim)",
  checkCurrentScoresFreshness(GOR_H, "تقدم برشلونة على صباح بهدف مقابل لا شيء، وتعادل سلافيا براغ مع فياريال بدون أهداف.", GOR_ITEM, NOW_2005).ok === true);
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
