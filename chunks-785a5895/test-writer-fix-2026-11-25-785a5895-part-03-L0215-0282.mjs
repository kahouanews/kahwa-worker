  checkGoallessContradiction("", GALA_CLEAN_B, GALA_CLEAN_ITEM).ok === true,
  "got: " + JSON.stringify(checkGoallessContradiction("", GALA_CLEAN_B, GALA_CLEAN_ITEM)));
check("E4 NO FALSE POSITIVE: first-half goalless line is exempt",
  checkGoallessContradiction("", GALA_HALFTIME_B, GALA_ITEM).ok === true,
  "got: " + JSON.stringify(checkGoallessContradiction("", GALA_HALFTIME_B, GALA_ITEM)));

// ---------- ERROR 5a: Palace Women — points + qualifier ----------
check("E5a LIVE POST FAILS the women's qualifier gate (no للسيدات)",
  checkWomensQualifier(PALACE_H, PALACE_B, PALACE_ITEM).ok === false,
  "got: " + JSON.stringify(checkWomensQualifier(PALACE_H, PALACE_B, PALACE_ITEM)));
check("E5a LIVE POST FAILS the points check (2 written, 3 in the source)",
  (() => { const r = checkPointsDeduction(PALACE_H, PALACE_B, PALACE_ITEM); return !r.ok && (r.bad || [])[0] === "points:2!=3"; })(),
  "got: " + JSON.stringify(checkPointsDeduction(PALACE_H, PALACE_B, PALACE_ITEM)));
check("E5a checkSlotFacts fails the live post on the points number",
  (() => { const r = checkSlotFacts(PALACE_H, PALACE_B, PALACE_ITEM); return !r.ok && r.bad.includes("points:2!=3"); })(),
  "got: " + JSON.stringify(checkSlotFacts(PALACE_H, PALACE_B, PALACE_ITEM)));
check("E5a checkWriterMeaning fails the live post with reason womens-qualifier",
  (() => { const r = checkWriterMeaning(PALACE_H, PALACE_B, PALACE_ITEM); return !r.ok && r.reason === "womens-qualifier"; })(),
  "got: " + JSON.stringify(checkWriterMeaning(PALACE_H, PALACE_B, PALACE_ITEM)));
check("E5a gradeSlotDiag maps womens-qualifier to C",
  gradeSlotDiag({ ok: false, reason: "womens-qualifier" }) === "C");
check("E5a FIXED: 3 points + للسيدات passes the fact check, the qualifier and the meaning gates",
  checkSlotFacts(PALACE_FIXED_H, PALACE_FIXED_B, PALACE_ITEM).ok === true &&
  checkWomensQualifier(PALACE_FIXED_H, PALACE_FIXED_B, PALACE_ITEM).ok === true &&
  checkWriterMeaning(PALACE_FIXED_H, PALACE_FIXED_B, PALACE_ITEM).ok === true,
  "facts: " + JSON.stringify(checkSlotFacts(PALACE_FIXED_H, PALACE_FIXED_B, PALACE_ITEM)) + " meaning: " + JSON.stringify(checkWriterMeaning(PALACE_FIXED_H, PALACE_FIXED_B, PALACE_ITEM)));
check("E5a DOCUMENTED RESIDUAL: a source that itself says 2 passes the number check (source fault, not writer fault)",
  checkPointsDeduction(PALACE_H, PALACE_B, PALACE_BAD_SOURCE_ITEM).ok === true);
check("E5a NO FALSE POSITIVE: a men's story is not asked for للسيدات",
  checkWomensQualifier("خصم ثلاث نقاط من إيفرتون", "أعلن الاتحاد خصم ثلاث نقاط من إيفرتون.", { title: "Everton docked three points", description: "Everton have been docked three points.", pubDate: "Tue, 24 Nov 2026 15:00:00 GMT", sourceName: "BBC" }).ok === true);

// ---------- ERROR 5b: Morocco/CAS timing — breaking path ----------
check("E5b LIVE POST FAILS the stale-framing gate (لضمان سير المواجهة النهائية)",
  checkStaleFraming("", MOROCCO_B, MOROCCO_ITEM).ok === false,
  "got: " + JSON.stringify(checkStaleFraming("", MOROCCO_B, MOROCCO_ITEM)));
check("E5b checkBreakingText fails the live breaking post with reason stale-framing",
  (() => { const r = checkBreakingText(MOROCCO_B, MOROCCO_ITEM); return !r.ok && r.reason === "stale-framing"; })(),
  "got: " + JSON.stringify(checkBreakingText(MOROCCO_B, MOROCCO_ITEM)));
check("E5b breaking gate also catches the deaf post (national-team-country)",
  (() => { const r = checkBreakingText(DEAF_B, SENEGAL_ITEM); return !r.ok && r.reason === "national-team-country"; })(),
  "got: " + JSON.stringify(checkBreakingText(DEAF_B, SENEGAL_ITEM)));
check("E5b breaking gate also catches the Galatasaray post (goalless-contradiction)",
  (() => { const r = checkBreakingText(GALA_B, GALA_ITEM); return !r.ok && r.reason === "goalless-contradiction"; })(),
  "got: " + JSON.stringify(checkBreakingText(GALA_B, GALA_ITEM)));
check("E5b FIXED: corrected Morocco post passes the breaking gate",
  checkBreakingText(MOROCCO_FIXED_B, MOROCCO_ITEM).ok === true,
  "got: " + JSON.stringify(checkBreakingText(MOROCCO_FIXED_B, MOROCCO_ITEM)));
check("E5b DOCUMENTED LIMIT: past-tense «سبقت المباراة النهائية» alone has no deterministic gate — only the prompt rule covers it",
  checkWriterMeaning("", "تقدم الاتحاد المغربي لكرة القدم بشكوى رسمية حول واقعة غير عادية سبقت المباراة النهائية لبطولة كأس أمم إفريقيا.", MOROCCO_ITEM).ok === true,
  "no gate fires on the bare past-tense misplacement; the prompt rule is the only cover");

// ---------- Prompt rules (first-try help; gates are the enforcement) ----------
check("PROMPT: slot prompt requires naming the national team's country, never a bare المنتخب الوطني",
  LLM_SLOT_PROMPT.includes("المنتخب السنغالي") && LLM_SLOT_PROMPT.includes("ولا تكتب «المنتخب الوطني» وحده"));
check("PROMPT: slot prompt requires للسيدات in women's stories",
  LLM_SLOT_PROMPT.includes("اذكر «للسيدات» صراحةً"));
check("PROMPT: slot prompt forbids mixing a stale 0-0 snapshot with a newer goal",
  LLM_SLOT_PROMPT.includes("التعادل السلبي بعد 75 دقيقة"));
check("PROMPT: slot prompt forbids attributing an incident to before the final unless the story says so",
  LLM_SLOT_PROMPT.includes("إلا إذا ذكر الخبر صراحةً أنها وقعت قبلها"));
check("PROMPT: breaking prompt carries rules (10) national team, (11) goalless, (12) incident timing",
  LLM_SYSTEM_PROMPT_SPORTS.includes("(10) المنتخب الوطني") && LLM_SYSTEM_PROMPT_SPORTS.includes("(11) التعادل السلبي") && LLM_SYSTEM_PROMPT_SPORTS.includes("(12) توقيت الواقعة"));
check("PROMPT: repair prompt keeps the new rules through a repair",
  LLM_REPAIR_PROMPT.includes("المنتخب الوطني") && LLM_REPAIR_PROMPT.includes("للسيدات") && LLM_REPAIR_PROMPT.includes("التعادل السلبي"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
