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
