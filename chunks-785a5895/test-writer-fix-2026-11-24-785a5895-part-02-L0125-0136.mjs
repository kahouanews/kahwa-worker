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
