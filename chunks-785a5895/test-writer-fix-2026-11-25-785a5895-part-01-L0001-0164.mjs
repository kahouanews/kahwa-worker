// test-writer-fix-2026-11-25.mjs — radical fix for five live Sports-post
// writing errors from Tue 2026-11-24 (fix in code, never from the page).
// Post texts below are VERBATIM from the 25 Nov morning audit
// (~/workspace/goals/kahwa-sports-news-and-tech-pages/hidden_files/
// audit-2026-11-25-full.json, post_caption field).
//   ERROR 1 (post 122114067741518080, 11:35:36Z, Diallo/FIFA race):
//   the name renders with two Telugu letters (U+0C2A U+0C47) inside
//   Motsepe's name. The Arabic gate (ratio >= 0.7) cannot catch 2
//   foreign letters among hundreds of Arabic ones.
//   ERROR 2 (post 122114156865518080, 19:35:36Z, Arsenal/Dortmund):
//   "بورسيا دورتموند" TWICE — canonical "بوروسيا دورتموند".
//   ERROR 3 (post 122114017071518080, 08:49:02Z, deaf football):
//   bare "المنتخب الوطني" with NO country — readers read Algeria,
//   but Algeria is not in the tournament; the real announcement in
//   that window was Senegal's.
//   ERROR 4 (post 122114160069518080, 19:51:10Z, Galatasaray):
//   Gül's 77' goal AND a goalless draw "dominated" Galatasaray–Villa
//   after 75 minutes — a stale 0-0 snapshot mixed with the newer
//   goal. No separate roundup builder exists: the post is composed by
//   the slot/breaking LLM writer from a multi-match feed item.
//   ERROR 5a (post 122114119707518080, 15:35:38Z, Crystal Palace):
//   "خصم نقطتين" (2) — the real deduction is THREE points — and no
//   "للسيدات": it is Crystal Palace WOMEN (WSL), not the men's team.
//   ERROR 5b (post 122114102445518080, 13:55:02Z, Morocco/CAS):
//   "واقعة سبقت المباراة النهائية" — the alleged call was 22 Nov
//   2026, ~10 months AFTER the 18 Jan final, before the CAS verdict.
//   The existing stale-framing gate catches the post's OTHER clause
//   ("لضمان سير المواجهة النهائية") — but only if the breaking path
//   runs the meaning gates at all, which it did not.
// Run: node test-writer-fix-2026-11-25.mjs
import {
  foreignScriptLetters, checkScriptPurity, diagnoseSlotLlm, gradeSlotDiag,
  canonicalizeArNames, correctNearMissTeamNames, editDistIsOne, finalizeSlotText,
  checkNationalTeamCountry, detectSourceCountries, checkWriterMeaning,
  checkGoallessContradiction, checkWomensQualifier, checkPointsDeduction,
  checkSlotFacts, checkStaleFraming, checkBreakingText,
  LLM_SLOT_PROMPT, LLM_REPAIR_PROMPT, LLM_SYSTEM_PROMPT_SPORTS,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- Fixtures: live posts, verbatim ----------
// Telugu letters as escapes so the exact code points are unambiguous:
// "موتس" + U+0C2A + U+0C47 is the live rendering of Motsepe's name.
const GARBLED_NAME = "موتس" + "\u0C2A\u0C47";
const DIALLO_H = "تحديات صعبة تواجه فيليب ديالو في سباق رئاسة الاتحاد الدولي";
const DIALLO_B = "يواجه رئيس اتحاد كرة القدم الفرنسي فيليب ديالو صعوبات كبيرة في حشد الدعم لانتخابات رئاسة الاتحاد الدولي المقررة في شهر مارس. وشهد اجتماع الجمعية العمومية للاتحاد الإفريقي لكرة القدم مطالبة رئيسه باتريس " + GARBLED_NAME + " الحضور بمنح تحية وقوف لرئيس الاتحاد الدولي الحالي جاني إنفانتينو.";
const DIALLO_B_CLEAN = DIALLO_B.replace(GARBLED_NAME, "موتسيبي");

const ARSENAL_H = "مواجهة أرسنال وبورسيا دورتموند في دوري الأبطال";
const ARSENAL_B = "أشرك فريق بورسيا دورتموند اللاعب جوب بيلينغهام في خط الوسط خلال المباراة. أجرى فريق أرسنال ستة تغييرات على تشكيلته الأساسية بعد التعادل بهدفين لكل فريق مع نيوكاسل يونايتد.";
const ARSENAL_ITEM = {
  title: "Arsenal vs Borussia Dortmund: Bellingham starts in Champions League",
  description: "Borussia Dortmund include Jobe Bellingham in midfield. Arsenal made six changes to their starting lineup after a 2-2 draw with Newcastle United.",
  pubDate: "Tue, 24 Nov 2026 19:00:00 GMT",
  sourceName: "BBC",
};

const DEAF_B = "أعلنت اللجنة البارالمبية قائمة المنتخب الوطني لكرة القدم للصم استعداداً للتوجه إلى أديس أبابا وخوض منافسات كأس أمم إفريقيا. وتأتي هذه الخطوة في إطار مساعي الفريق لحصد اللقب القاري وتشريف الرياضة البارالمبية في البطولة المرتقبة.";
const DEAF_FIXED_B = "أعلنت اللجنة البارالمبية السنغالية قائمة المنتخب الوطني لكرة القدم للصم استعداداً للتوجه إلى أديس أبابا وخوض منافسات كأس أمم إفريقيا للصم.";
const SENEGAL_ITEM = {
  title: "Senegal deaf football team announces 23-player squad for Deaf AFCON in Addis Ababa",
  description: "The Association des Sports des Sourds du Sénégal published a 23-player list for the inaugural Deaf African Cup of Nations in Addis Ababa from 30 November to 13 December 2026.",
  pubDate: "Tue, 24 Nov 2026 08:00:00 GMT",
  sourceName: "Record Senegal",
};
const ALGERIA_ITEM = {
  title: "Algeria announces national team squad for the Deaf AFCON",
  description: "The Algerian Paralympic Committee announced the Algeria national team squad for the Deaf African Cup of Nations in Addis Ababa.",
  pubDate: "Tue, 24 Nov 2026 08:00:00 GMT",
  sourceName: "APS",
};

const GALA_B = "سجل دينيز غول هدفاً برأسية استغل فيها كرة مرتدة من زميله جاكسون إثر ركلة ركنية لصالح فريقه. وفي مباريات أخرى أقيمت ضمن نفس التوقيت، سيطرت التعادل السلبي على مواجهتي غلطة سراي مع أستون فيلا، وبودو/غليمت مع لاسك بعد مرور خمس وسبعين دقيقة من اللعب. تساهم هذه المواجهات في رسم ملامح الصراع المشتعل على المراكز المتقدمة في مرحلة الدوري من البطولة الأوروبية.";
const GALA_ITEM = {
  title: "Galatasaray 1-0 Aston Villa: Gul's late header seals Champions League win",
  description: "Deniz Gul scored a 77th-minute header as Galatasaray beat Aston Villa 1-0 in the Champions League at Rams Park. Bodo/Glimt beat LASK 1-0 with a late own goal.",
  pubDate: "Tue, 24 Nov 2026 19:20:00 GMT",
  sourceName: "Reuters",
};
const GALA_CLEAN_B = "فاز غلطة سراي على أستون فيلا 1-0 بهدف دينيز غول في الدقيقة 77. وتعادل بودو/غليمت مع لاسك سلبياً بدون أهداف.";
// Clean-roundup source: Bodo–LASK genuinely drew 0-0 here (unlike
// GALA_ITEM, where Bodo won 1-0 — a 0-0 claim about that match
// would be stale there too, and the gate rightly fires).
const GALA_CLEAN_ITEM = {
  title: "Galatasaray 1-0 Aston Villa; Bodo/Glimt 0-0 LASK",
  description: "Deniz Gul scored in the 77th minute as Galatasaray beat Aston Villa 1-0. Bodo/Glimt and LASK drew 0-0.",
  pubDate: "Tue, 24 Nov 2026 19:20:00 GMT",
  sourceName: "Reuters",
};
const GALA_HALFTIME_B = "انتهى الشوط الأول بالتعادل السلبي بين غلطة سراي وأستون فيلا. وسجل دينيز غول هدف الفوز في الدقيقة 77 لغلطة سراي.";

const PALACE_H = "خصم نقطتين من كريستال بالاس لاستخدامه أربع نوافذ تبديل";
const PALACE_B = "أعلن نادي كريستال بالاس عن خيبة أمله بعد قرار خصم نقطتين من رصيده. جاء هذا القرار بسبب استخدام الفريق أربع نوافذ تبديل خلال إحدى مبارياته.";
const PALACE_FIXED_H = "خصم ثلاث نقاط من كريستال بالاس للسيدات لاستخدامه أربع نوافذ تبديل";
const PALACE_FIXED_B = "أعلن نادي كريستال بالاس للسيدات عن خيبة أمله بعد قرار خصم ثلاث نقاط من رصيده. جاء هذا القرار بسبب استخدام الفريق أربع نوافذ تبديل خلال فوزه الافتتاحي على إيفرتون.";
const PALACE_ITEM = {
  title: "Crystal Palace Women docked three points for using four substitution windows",
  description: "Crystal Palace Women have been docked three points after using four substitution windows in their opening-day 1-0 win over Everton in the Women's Super League. The fourth window came in the 90th minute.",
  pubDate: "Tue, 24 Nov 2026 15:00:00 GMT",
  sourceName: "BBC",
};
const PALACE_BAD_SOURCE_ITEM = {
  title: "Crystal Palace docked two points for using four substitution windows",
  description: "Crystal Palace have been docked two points after using four substitution windows in their opening-day win.",
  pubDate: "Tue, 24 Nov 2026 15:00:00 GMT",
  sourceName: "AI Sports Wire",
};

const MOROCCO_B = "تقدم الاتحاد المغربي لكرة القدم بشكوى رسمية حول واقعة غير عادية سبقت المباراة النهائية لبطولة كأس أمم إفريقيا. وتأتي هذه الخطوة وسط توتر واختلافات في وجهات النظر حول تنظيم اللقاء الحاسم. ويترقب الشارع الرياضي القرار الرسمي للجهات المنظمة لضمان سير المواجهة النهائية في ظروف طبيعية وعادلة.";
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