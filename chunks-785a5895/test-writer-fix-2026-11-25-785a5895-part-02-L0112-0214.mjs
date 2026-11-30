const MOROCCO_FIXED_B = "تقدم الاتحاد المغربي لكرة القدم بشكوى رسمية حول مكالمة هاتفية مزعومة في 22 نوفمبر بين الحكم الألماني أولريش هاس ورئيس الاتحاد السنغالي قبل صدور حكم محكمة التحكيم الرياضي. وتنفي السنغال وقوع المكالمة.";
const MOROCCO_ITEM = {
  title: "Morocco FA files complaint over AFCON final incident",
  description: "The Moroccan federation sent a letter to the Court of Arbitration for Sport about an alleged phone call on 22 November between German arbitrator Ulrich Haas and Senegal FA president Abdoulaye Fall, 48 hours before the verdict. Senegal beat Morocco 1-0 in the Africa Cup of Nations final in Rabat in January.",
  pubDate: "Tue, 24 Nov 2026 13:00:00 GMT",
  sourceName: "Reuters",
};

// ---------- ERROR 1: garbled script ----------
check("E1 foreignScriptLetters finds the 2 Telugu letters in the live name",
  (() => { const f = foreignScriptLetters(GARBLED_NAME); return f.length === 2 && f[0].codePointAt(0) === 0x0C2A && f[1].codePointAt(0) === 0x0C47; })(),
  "got: " + JSON.stringify(foreignScriptLetters(GARBLED_NAME)));
check("E1 LIVE POST FAILS script purity, naming U+0C2A",
  (() => { const r = checkScriptPurity(DIALLO_H, DIALLO_B); return !r.ok && (r.bad || []).some((b) => b.includes("0C2A")); })(),
  "got: " + JSON.stringify(checkScriptPurity(DIALLO_H, DIALLO_B)));
check("E1 diagnoseSlotLlm fails the live draft with reason script-purity",
  (() => { const d = diagnoseSlotLlm(DIALLO_H + "\n\n" + DIALLO_B); return !d.ok && d.reason === "script-purity"; })(),
  "got: " + JSON.stringify(diagnoseSlotLlm(DIALLO_H + "\n\n" + DIALLO_B)));
check("E1 gradeSlotDiag maps script-purity to C (re-pick, never repair)",
  gradeSlotDiag({ ok: false, reason: "script-purity" }) === "C");
check("E1 FIXED: clean Motsepe name passes script purity",
  checkScriptPurity(DIALLO_H, DIALLO_B_CLEAN).ok === true,
  "got: " + JSON.stringify(checkScriptPurity(DIALLO_H, DIALLO_B_CLEAN)));
check("E1 NO FALSE POSITIVE: FIFA/UEFA Latin tokens pass",
  checkScriptPurity("قرار الفيفا الجديد", "أعلن الاتحاد الدولي لكرة القدم FIFA عن موعد الانتخابات.").ok === true);
check("E1 NO FALSE POSITIVE: French name with é passes (Latin Extended)",
  checkScriptPurity("مقابلة مع ليكيب", "نشرت صحيفة L'Équipe مقابلة مع المدرب.").ok === true);
check("E1 Cyrillic letter is caught (a Russian name in Cyrillic)",
  foreignScriptLetters("\u041C").length === 1,
  "Cyrillic Em must be caught: " + JSON.stringify(foreignScriptLetters("\u041C")));

// ---------- ERROR 2: team-name near-miss ----------
check("E2 editDistIsOne: بورسيا/بوروسيا is distance 1",
  editDistIsOne("بورسيا", "بوروسيا") === true);
check("E2 editDistIsOne: identical words are NOT distance 1",
  editDistIsOne("بوروسيا", "بوروسيا") === false);
check("E2 editDistIsOne: مدري/مدريد is distance 1, دورتموند/different is not",
  editDistIsOne("مدري", "مدريد") === true && editDistIsOne("دورتموند", "مونشنغلادباخ") === false);
check("E2 LIVE POST: canonicalizeArNames fixes بورسيا→بوروسيا in the headline",
  canonicalizeArNames(ARSENAL_H).text === "مواجهة أرسنال وبوروسيا دورتموند في دوري الأبطال",
  "got: " + canonicalizeArNames(ARSENAL_H).text);
check("E2 LIVE POST: canonicalizeArNames fixes بورسيا→بوروسيا in the body, recording the fix",
  (() => { const r = canonicalizeArNames(ARSENAL_B); return r.text.includes("بوروسيا دورتموند") && !r.text.includes("بورسيا") && r.fixed.includes("بورسيا→بوروسيا"); })(),
  "got: " + JSON.stringify(canonicalizeArNames(ARSENAL_B)));
check("E2 finalizeSlotText carries the fix through (headline + body)",
  (() => { const f = finalizeSlotText(ARSENAL_H, ARSENAL_B, ARSENAL_ITEM); return f.headline.includes("بوروسيا دورتموند") && f.body.includes("بوروسيا دورتموند") && f.fixed.includes("بورسيا→بوروسيا") && f.gender.ok; })(),
  "got: " + JSON.stringify(finalizeSlotText(ARSENAL_H, ARSENAL_B, ARSENAL_ITEM)));
check("E2 other near-misses: مانشستر ستي → مانشستر سيتي",
  correctNearMissTeamNames("فاز مانشستر ستي على ليفربول 2-0").text === "فاز مانشستر سيتي على ليفربول 2-0",
  "got: " + correctNearMissTeamNames("فاز مانشستر ستي على ليفربول 2-0").text);
check("E2 other near-misses: باريس سان جيرما → باريس سان جيرمان",
  correctNearMissTeamNames("تعادل باريس سان جيرما مع ريال مدريد 1-1").text === "تعادل باريس سان جيرمان مع ريال مدريد 1-1",
  "got: " + correctNearMissTeamNames("تعادل باريس سان جيرما مع ريال مدريد 1-1").text);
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