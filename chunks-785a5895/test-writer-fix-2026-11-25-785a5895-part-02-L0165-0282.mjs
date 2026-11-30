check("E2 other near-misses: ريال مدري → ريال مدريد",
  correctNearMissTeamNames("فاز ريال مدري على برشلونة 2-1").text === "فاز ريال مدريد على برشلونة 2-1",
  "got: " + correctNearMissTeamNames("فاز ريال مدري على برشلونة 2-1").text);
check("E2 NO FALSE POSITIVE: correct name with attached و prefix is untouched",
  correctNearMissTeamNames("فاز وبوروسيا دورتموند على أرسنال").text === "فاز وبوروسيا دورتموند على أرسنال",
  "got: " + correctNearMissTeamNames("فاز وبوروسيا دورتموند على أرسنال").text);
check("E2 NO FALSE POSITIVE: correct بورسيا-free sentence is untouched",
  correctNearMissTeamNames("فاز بوروسيا دورتموند على أرسنال 2-0").text === "فاز بوروسيا دورتموند على أرسنال 2-0");
check("E2 NO FALSE POSITIVE: lone دورتموند with no sibling anchor is untouched",
  correctNearMissTeamNames("وصل دورتموند إلى النهائي بعد فوز كبير").text === "وصل دورتموند إلى النهائي بعد فوز كبير");
check("E2 NO FALSE POSITIVE: بوروسيا مونشنغلادباخ (exact) is untouched",
  correctNearMissTeamNames("فاز بوروسيا مونشنغلادباخ على منافسه").text === "فاز بوروسيا مونشنغلادباخ على منافسه");
check("E2 DOCUMENTED LIMIT: single-word club near-miss (ليفربو) is NOT corrected",
  correctNearMissTeamNames("فاز ليفربو على تشيلسي 1-0").text === "فاز ليفربو على تشيلسي 1-0");

// ---------- ERROR 3: national-team country ----------
check("E3 source detection finds Senegal (not Algeria) in the deaf source",
  (() => { const s = detectSourceCountries(SENEGAL_ITEM); return s.has("السنغال") && !s.has("الجزائر"); })(),
  "got: " + JSON.stringify([...detectSourceCountries(SENEGAL_ITEM)]));
check("E3 LIVE POST FAILS the national-team gate (bare المنتخب الوطني, source is Senegal)",
  checkNationalTeamCountry("", DEAF_B, SENEGAL_ITEM).ok === false,
  "got: " + JSON.stringify(checkNationalTeamCountry("", DEAF_B, SENEGAL_ITEM)));
check("E3 checkWriterMeaning fails the live post with reason national-team-country",
  (() => { const r = checkWriterMeaning("", DEAF_B, SENEGAL_ITEM); return !r.ok && r.reason === "national-team-country"; })(),
  "got: " + JSON.stringify(checkWriterMeaning("", DEAF_B, SENEGAL_ITEM)));
check("E3 gradeSlotDiag maps national-team-country to C",
  gradeSlotDiag({ ok: false, reason: "national-team-country" }) === "C");
check("E3 FIXED: naming Senegal (السنغالية) passes",
  checkNationalTeamCountry("", DEAF_FIXED_B, SENEGAL_ITEM).ok === true,
  "got: " + JSON.stringify(checkNationalTeamCountry("", DEAF_FIXED_B, SENEGAL_ITEM)));
check("E3 NO FALSE POSITIVE: verifiably Algeria's story with a bare reference passes",
  checkNationalTeamCountry("", DEAF_B, ALGERIA_ITEM).ok === true,
  "got: " + JSON.stringify(checkNationalTeamCountry("", DEAF_B, ALGERIA_ITEM)));
check("E3 NO FALSE POSITIVE: «المنتخب الوطني الجزائري» (country right after) passes",
  checkNationalTeamCountry("", "أعلنت اللجنة البارالمبية قائمة المنتخب الوطني الجزائري لكرة القدم للصم.", SENEGAL_ITEM).ok === true);
check("E3 NO FALSE POSITIVE: country named elsewhere in the text passes",
  checkNationalTeamCountry("", "أعلن الاتحاد السنغالي قائمة المنتخب الوطني لكرة القدم للصم.", SENEGAL_ITEM).ok === true);
check("E3 bare reference with a source naming NO country fails (cannot verify Algeria)",
  checkNationalTeamCountry("", DEAF_B, { title: "National deaf team announces squad", description: "The national team announced its squad for Addis Ababa.", pubDate: "Tue, 24 Nov 2026 08:00:00 GMT", sourceName: "Wire" }).ok === false);

// ---------- ERROR 4: stale goalless snapshot ----------
check("E4 LIVE POST FAILS the goalless gate, naming the Galatasaray pair",
  (() => { const r = checkGoallessContradiction("", GALA_B, GALA_ITEM); return !r.ok && (r.bad || [])[0] === "goalless:استون فيلا|غلطه سراي"; })(),
  "got: " + JSON.stringify(checkGoallessContradiction("", GALA_B, GALA_ITEM)));
check("E4 checkWriterMeaning fails the live post with reason goalless-contradiction",
  (() => { const r = checkWriterMeaning("", GALA_B, GALA_ITEM); return !r.ok && r.reason === "goalless-contradiction"; })(),
  "got: " + JSON.stringify(checkWriterMeaning("", GALA_B, GALA_ITEM)));
check("E4 gradeSlotDiag maps goalless-contradiction to C",
  gradeSlotDiag({ ok: false, reason: "goalless-contradiction" }) === "C");
check("E4 FIXED: clean roundup passes (Bodo 0-0 is genuinely goalless)",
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
