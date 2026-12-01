// test-w6w24-gates.mjs — wave-6 w6w24 regression tests for worker.js L4147-4288
// (kahwa-worker @ 5a39d342). Every fix proven live on verbatim main bytes
// before implementation (work/wave6/w6w24/verify-w6w24.mjs, 60/62 probes as
// hypothesised; the 2 surprises were a bad probe + the "ألم" ordering bug,
// both now covered here).
// Fixes:
//  - w28-F01 (B): checkBodyPartGrounding split on the Arabic comma, so an
//    injury marker before "،" and the body part after it were never checked
//    together ("تعرض لإصابة قوية، في الركبة" passed ungrounded).
//  - w28-F02 (B): plural grounding — EN singular-only Set ("knees" never
//    grounded "knee") and AR broken plurals ("الأكتاف" has no "كتف"
//    substring); same gap on the DRAFT side (N5: "أصيب في الأكتاف" escaped
//    the check entirely).
//  - w28-F06 (C): "الم" endsWith marked "العالم"/"سالم" as injury markers.
//  - N7b (B): bare "ألم" never registered — the draft is pre-normalised
//    (ألم -> الم) and stripArPrefix then eats the "ال", leaving "م".
//  - N1 (B): checkCurrentSituationCoverage trigger missed masculine
//    "الحالي" ("الوضع الحالي") and "وضعه"/"وضعها".
//  - N3 (C): checkTechnicalTermGrounding missed the ه spelling ("طائره")
//    on both the draft and the source side.
//  - N4 (B): checkCurrentScoresFreshness missed hamza-less triggers /
//    worded scores ("حتى الان", "دون اهداف") and all worded scores past
//    3 goals + دون رد / دون مقابل / وحيد / لمثله / نظيفة forms.
// Deliberately NOT changed here (trio design questions, still live):
//  w27-F01 (prefix fail-open + dead الان — ambiguous "آخر"/"أخرى"),
//  w27-F02 (fixed by open PR #118, w6w23), w27-F03 (GOAL_WORDS_AR noun
//  senses), N2 ("كان يلعب" past-tense verbs satisfy current markers),
//  N6 ("اكتفى" contains "كتف" — needs token-based draft matching),
//  N7a ("يعاني"/"آلام" absent from INJURY_MARKER_STEMS).
// Run: node test-w6w24-gates.mjs
import {
  checkCurrentScoresFreshness,
  checkCurrentSituationCoverage,
  checkTechnicalTermGrounding,
  checkBodyPartGrounding,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const show = (v) => JSON.stringify(v);
const now = Date.now();
const oldItem = { title: "scores", description: "x", pubDate: new Date(now - 20 * 60 * 1000).toISOString() };
const freshItem = { title: "scores", description: "x", pubDate: new Date(now - 5 * 60 * 1000).toISOString() };
const muscle = { title: "muscle injury", description: "player out with a muscle injury" };
const HISTORY = "في نوفمبر 2023 انتقل غارناتشو، وفي مايو 2024 لعب مباراته الأولى";

// ---------- N4: freshness — worded scores past 3 goals ----------
const stale = (body, item = oldItem, head = "النتائج الحالية") =>
  checkCurrentScoresFreshness(head, "النتائج حتى الآن تشير إلى " + body, item);
check("N4: stale 'بأربعة أهداف مقابل هدف' refused", stale("فوز ريال مدريد بأربعة أهداف مقابل هدف").ok === false);
check("N4: stale 'بخمسة أهداف مقابل هدفين' refused", stale("فوز ريال مدريد بخمسة أهداف مقابل هدفين").ok === false);
check("N4: stale 'بستة أهداف مقابل هدف' refused", stale("فوز برشلونة بستة أهداف مقابل هدف").ok === false);
check("N4: stale 'بسبعة أهداف مقابل لا شيء' refused", stale("فوز برشلونة بسبعة أهداف مقابل لا شيء").ok === false);
check("N4: stale 'بهدف دون رد' refused", stale("فوز برشلونة بهدف دون رد").ok === false);
check("N4: stale 'بهدفين دون رد' refused", stale("فوز برشلونة بهدفين دون رد").ok === false);
check("N4: stale 'بثلاثة أهداف دون رد' refused", stale("فوز ريال مدريد بثلاثة أهداف دون رد").ok === false);
check("N4: stale 'بهدف وحيد' refused", stale("فوز برشلونة بهدف وحيد").ok === false);
check("N4: stale 'تعادل بهدف لمثله' refused", stale("تعادل الفريقين بهدف لمثله").ok === false);
check("N4: stale 'بهدفين لمثلهما' refused", stale("تعادل الفريقين بهدفين لمثلهما").ok === false);
check("N4: stale 'بثلاثة أهداف نظيفة' refused", stale("فوز ريال مدريد بثلاثة أهداف نظيفة").ok === false);
check("N4: stale 'بهدف دون مقابل' refused", stale("فوز برشلونة بهدف دون مقابل").ok === false);
check("N4: stale 'بهدفين دون مقابل' refused", stale("فوز برشلونة بهدفين دون مقابل").ok === false);
check("N4: stale 'بثلاثة أهداف دون مقابل' refused", stale("فوز ريال مدريد بثلاثة أهداف دون مقابل").ok === false);
check("N4: stale body-only hamza-less trigger 'حتى الان' refused",
  checkCurrentScoresFreshness("ملخص المباراة", "النتائج حتى الان تشير إلى تعادل الفريقين دون أهداف", oldItem).ok === false);
check("N4: stale hamza-less worded score 'دون اهداف' refused",
  checkCurrentScoresFreshness("النتائج الحالية", "النتائج حتى الآن تشير إلى تعادل الفريقين دون اهداف", oldItem).ok === false);
check("N4: control covered 'دون أهداف' still refused when stale",
  checkCurrentScoresFreshness("النتائج الحالية", "النتائج حتى الآن تشير إلى تعادل الفريقين دون أهداف", oldItem).ok === false);
check("N4: control 'بهدف مقابل لا شيء' still refused when stale",
  checkCurrentScoresFreshness("النتائج الحالية", "النتائج حتى الآن تشير إلى تقدم برشلونة بهدف مقابل لا شيء", oldItem).ok === false);
check("N4: control fresh worded scores pass",
  checkCurrentScoresFreshness("النتائج الحالية", "النتائج حتى الآن تشير إلى تعادل الفريقين دون أهداف", freshItem).ok === true);
check("N4: control no trigger passes even stale",
  checkCurrentScoresFreshness("ملخص المباراة", "تعادل الفريقان دون أهداف", oldItem).ok === true);
check("N4: control undated refused",
  checkCurrentScoresFreshness("النتائج الحالية", "النتائج حتى الآن تشير إلى تعادل الفريقين دون أهداف", { title: "x", description: "x" }).ok === false);

// ---------- N1: current-situation trigger — masculine forms ----------
check("N1: 'الوضع الحالي' headline + history body refused",
  checkCurrentSituationCoverage("الوضع الحالي لغارناتشو في أستون فيلا", HISTORY).ok === false);
check("N1: 'وضع غارناتشو الحالي' headline + history body refused",
  checkCurrentSituationCoverage("وضع غارناتشو الحالي في أستون فيلا", HISTORY).ok === false);
check("N1: 'وضعه في الفريق' headline + history body refused",
  checkCurrentSituationCoverage("وضعه في الفريق بعد الانتقال", HISTORY).ok === false);
check("N1: 'وضعها في الفريق' headline + history body refused",
  checkCurrentSituationCoverage("وضعها في الفريق بعد الانتقال", HISTORY).ok === false);
check("N1: control headline without a current promise still passes",
  checkCurrentSituationCoverage("غارناتشو ينتقل إلى أستون فيلا", HISTORY).ok === true);
check("N1: control good current body passes",
  checkCurrentSituationCoverage("الوضع الحالي لغارناتشو في أستون فيلا", "هذا الموسم يلعب أساسيا مع الفريق").ok === true);

// ---------- N3: half-volley ة/ه ----------
const volleySrc = { title: "Bellingham stunning volley", description: "Real Madrid win" };
check("N3: draft 'نصف طائره' (ه) ungrounded refused",
  checkTechnicalTermGrounding("", "سجل بيلينغهام هدفا بتسديدة نصف طائره رائعة", volleySrc).ok === false);
check("N3: source 'نصف طائره' (ه) grounds the correct draft",
  checkTechnicalTermGrounding("", "تسديدة نصف طائرة", { title: "هدف بتسديدة نصف طائره", description: "" }).ok === true);
check("N3: control ة draft ungrounded refused",
  checkTechnicalTermGrounding("", "سجل بيلينغهام هدفا بتسديدة نصف طائرة رائعة", volleySrc).ok === false);
check("N3: control ة source grounds",
  checkTechnicalTermGrounding("", "تسديدة نصف طائرة", { title: "هدف بتسديدة نصف طائرة", description: "" }).ok === true);
check("N3: control EN half-volley grounds",
  checkTechnicalTermGrounding("", "تسديدة نصف طائرة", { title: "half-volley goal", description: "" }).ok === true);
check("N3: control body without the term passes",
  checkTechnicalTermGrounding("", "سجل بيلينغهام هدفا بتسديدة طائرة رائعة", volleySrc).ok === true);

// ---------- w28-F01: body-part comma split ----------
check("F01: comma-split knee refused", (() => { const r = checkBodyPartGrounding("تعرض لإصابة قوية، في الركبة", "", muscle); return !r.ok && r.bad.includes("bodypart:knee"); })(),
  show(checkBodyPartGrounding("تعرض لإصابة قوية، في الركبة", "", muscle)));
check("F01: control same-clause knee refused", (() => { const r = checkBodyPartGrounding("أصيب في الركبة", "", muscle); return !r.ok && r.bad.includes("bodypart:knee"); })());
check("F01: control non-injury 'ركبة الفريق' still fail-open",
  checkBodyPartGrounding("ركبة الفريق", "اعتمد المدرب على ركبة الفريق في خطته للمباراة المقبلة.", muscle).ok === true);
check("F01: F8 founding thigh draft still refused", (() => { const r = checkBodyPartGrounding("إصابة سورلوث في الفخذ", "تعرض سورلوث لإصابة في الفخذ خلال المباراة.", muscle); return !r.ok && r.bad.includes("bodypart:thigh"); })());
check("F01: 'right leg' draft still passes",
  checkBodyPartGrounding("إصابة سورلوث", "تعرض سورلوث لإصابة عضلية في ساقه اليمنى خلال المباراة.", muscle).ok === true);

// ---------- w28-F02 + N5: plural grounding, both sides ----------
const enPlural = (draft, title) => checkBodyPartGrounding(draft, "", { title, description: "" }).ok === true;
check("F02: EN 'knees' grounds knee", enPlural("أصيب في الركبة", "he injured his knees in training"));
check("F02: EN 'shoulders' grounds shoulder", enPlural("أصيب في كتفه", "he hurt his shoulders in training"));
check("F02: EN 'thighs' grounds thigh", enPlural("أصيب في الفخذ", "a muscle injury in his thighs"));
check("F02: EN 'hamstrings' grounds hamstring", enPlural("أصيب في العضلة الخلفية", "he tore both hamstrings"));
check("F02: EN 'ankles' grounds ankle", enPlural("أصيب في كاحله", "he sprained his ankles in training"));
check("F02: EN 'elbows' grounds elbow", enPlural("أصيب في مرفقه", "he hurt his elbows in training"));
check("F02: EN 'wrists' grounds wrist", enPlural("أصيب في رسغه", "he sprained his wrists in training"));
check("F02: EN 'arms' grounds arm", enPlural("أصيب في ذراعه", "he broke his arms in training"));
const arPlural = (draft, title) => checkBodyPartGrounding(draft, "", { title, description: "" }).ok === true;
check("F02: AR 'الأكتاف' grounds shoulder", arPlural("أصيب في كتفه", "يعاني من آلام في الأكتاف"));
check("F02: AR 'المرافق' grounds elbow", arPlural("أصيب في مرفقه", "كسر في المرافق"));
check("F02: AR 'الأرساغ' grounds wrist", arPlural("أصيب في رسغه", "التواء في الأرساغ"));
check("F02: AR 'الأذرع' grounds arm", arPlural("أصيب في ذراعه", "كسر في الأذرع"));
check("F02: AR 'الأفخاذ' grounds thigh", arPlural("أصيب في الفخذ", "إصابة في الأفخاذ"));
check("F02: AR 'الكواحل' grounds ankle", arPlural("أصيب في كاحله", "التواء في الكواحل"));
check("F02: AR 'العضلات الخلفية' grounds hamstring", arPlural("أصيب في العضلة الخلفية", "تمزق في العضلات الخلفية"));
check("F02: control EN singular still grounds", enPlural("أصيب في الركبة", "he injured his knee in training"));
check("F02: control AR singular still grounds", arPlural("أصيب في كتفه", "ألم في الكتف"));
check("F02: control AR dual still grounds", arPlural("أصيب في الركبة", "ألم في الركبتين"));
const draftPluralRefused = (draft, key) => { const r = checkBodyPartGrounding(draft, "", muscle); return !r.ok && r.bad.includes("bodypart:" + key); };
check("N5: draft 'الأكتاف' now checked (refused)", draftPluralRefused("أصيب في الأكتاف", "shoulder"));
check("N5: draft 'المرافق' now checked (refused)", draftPluralRefused("أصيب في المرافق", "elbow"));
check("N5: draft 'الأرساغ' now checked (refused)", draftPluralRefused("أصيب في الأرساغ", "wrist"));
check("N5: draft 'الأذرع' now checked (refused)", draftPluralRefused("أصيب في الأذرع", "arm"));
check("N5: draft 'الأفخاذ' now checked (refused)", draftPluralRefused("أصيب في الأفخاذ", "thigh"));
check("N5: draft 'الكواحل' now checked (refused)", draftPluralRefused("أصيب في الكواحل", "ankle"));
check("N5: draft 'العضلات الخلفية' now checked (refused)", draftPluralRefused("أصيب في العضلات الخلفية", "hamstring"));
check("N5: control draft 'الركب' still checked", draftPluralRefused("أصيب في الركب", "knee"));

// ---------- w28-F06 + N7b: الم marker precision + ألم registration ----------
check("F06: 'سالم' no longer an injury marker (scenario passes)",
  checkBodyPartGrounding("سالم الدوسري قاد الفريق بذراعه القوية", "", { title: "Salem leads the team", description: "Salem Al-Dawsari led the team to victory" }).ok === true);
check("F06: 'العالم' no longer an injury marker",
  checkBodyPartGrounding("أفضل لاعب في العالم قاد الفريق بذراعه القوية", "", { title: "Best player in the world", description: "He led the team to victory" }).ok === true);
check("F06: control 'تألم' still a marker (refused)",
  (() => { const r = checkBodyPartGrounding("تألم اللاعب في ذراعه", "", muscle); return !r.ok && r.bad.includes("bodypart:arm"); })());
check("F06: control 'يتألم' still a marker (refused)",
  (() => { const r = checkBodyPartGrounding("يتألم اللاعب في ركبته", "", muscle); return !r.ok && r.bad.includes("bodypart:knee"); })());
check("F06: control 'المتألم' still a marker (refused)",
  (() => { const r = checkBodyPartGrounding("اللاعب المتألم في ركبته يغيب", "", muscle); return !r.ok && r.bad.includes("bodypart:knee"); })());
check("N7b: bare 'ألم في الركبة' now registers (refused)",
  (() => { const r = checkBodyPartGrounding("ألم في الركبة يبعد اللاعب", "", muscle); return !r.ok && r.bad.includes("bodypart:knee"); })());
check("N7b: control grounded 'ألم في الكتف' passes",
  checkBodyPartGrounding("ألم في الكتف يبعد اللاعب", "", { title: "ألم في الكتف", description: "" }).ok === true);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
