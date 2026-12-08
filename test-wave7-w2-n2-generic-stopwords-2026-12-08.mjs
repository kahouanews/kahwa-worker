// Regression test for Wave 7 W7-W2-N2 / Q-012 (kahwa-worker worker.js
// `sameDevelopingStory`): two different stories from the same org matched
// as the same developing story on TWO GENERIC tokens ("يعلن" + "موعد"),
// so a fresh pick was refused as `publish-stale:newer-update`.
// Implements the trio brief's option (a): Arabic generic-announcement
// words filtered exactly like the existing DEV_STORY_EN_STOP set — the
// English half (announces/announced, confirms/confirmed, report/reports,
// new/latest...) already existed; the Arabic half was missing. Entries are
// stored normArKey-folded and the check folds the token + strips a leading
// ال, so spelling variants and definite forms (الموعد, الإعلان, التفاصيل)
// are covered. Threshold stays `shared >= 2`; the identity branch and the
// tokenOverlap >= 0.7 branch are untouched, so short titles and reworded
// same-story titles still match.
// Usage: node test-wave7-w2-n2-generic-stopwords-2026-12-08.mjs
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { sameDevelopingStory, tokenOverlap } from "./worker.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const A = (title, description) => ({ title, description });

// --- Bug pairs: different stories, must be false after the fix ---
check("W2-N2 probe9: season kickoff vs cup draw (shared only يعلن+موعد)",
  sameDevelopingStory(
    A("الدوري الإسباني يعلن موعد انطلاق الموسم الجديد بمشاركة عشرين فريقا", "رابطة الدوري الإسباني تحدد موعد انطلاق الموسم"),
    A("الدوري الإسباني يعلن موعد قرعة الدور المقبل من كأس الملك", "رابطة الدوري الإسباني تكشف عن موعد القرعة")) === false);
check("W2-N2 probe8: موعد الكلاسيكو vs موعد الجولة",
  sameDevelopingStory(
    A("الدوري الإسباني يعلن موعد الكلاسيكو بين ريال مدريد وبرشلونة", "رابطة الدوري الإسباني تحدد موعد الكلاسيكو"),
    A("الدوري الإسباني يعلن موعد مباريات الجولة المقبلة", "رابطة الدوري الإسباني تكشف عن مواعيد الجولة")) === false);
check("W2-N2 short titles: يعلن موعد الكلاسيكو vs يعلن موعد الجولة",
  sameDevelopingStory(
    A("يعلن موعد الكلاسيكو", "رابطة الدوري الإسباني تحدد موعد الكلاسيكو"),
    A("يعلن موعد الجولة", "رابطة الدوري الإسباني تكشف مواعيد الجولة")) === false);
check("W2-N2 definite forms: {يعلن, الموعد, الرسمي} shared, different stories",
  sameDevelopingStory(
    A("الدوري الإسباني يعلن الموعد الرسمي لانطلاق الموسم الجديد بمشاركة عشرين فريقا", "رابطة الدوري الإسباني تحدد موعد انطلاق الموسم"),
    A("الدوري الإسباني يعلن الموعد الرسمي لقرعة الدور المقبل من كأس الملك بعد اجتماع طويل", "رابطة الدوري الإسباني تكشف عن موعد القرعة")) === false);
check("W2-N2 folded forms: {يكشف, تفاصيل, موعد} shared, different stories",
  sameDevelopingStory(
    A("الدوري الإسباني يكشف تفاصيل موعد الكلاسيكو بين ريال مدريد وبرشلونة في ملعب سانتياغو برنابيو", "رابطة الدوري الإسباني تكشف تفاصيل الكلاسيكو"),
    A("الدوري الإسباني يكشف تفاصيل موعد الجولة المقبلة بمشاركة عشرين فريقا في مختلف الملاعب", "رابطة الدوري الإسباني تكشف تفاصيل الجولة")) === false);

// --- Controls: must stay false (were false before the fix) ---
check("W2-N2 probe9 control: only ONE generic token shared",
  sameDevelopingStory(
    A("الدوري الإسباني يعلن موعد انطلاق الموسم الجديد بمشاركة عشرين فريقا", "رابطة الدوري الإسباني تحدد موعد انطلاق الموسم"),
    A("الدوري الإسباني يحدد ملاعب مباريات الجولة المقبلة بعد اجتماع طويل", "رابطة الدوري الإسباني تكشف عن ملاعب الجولة")) === false);
check("W2-N2 probe8: different Barcelona stories (overlap 0.30)",
  sameDevelopingStory(
    A("برشلونة يعلن إصابة لاعبه في الدوري الإسباني ويغيب شهرا كاملا عن الملاعب", "برشلونة يعلن غياب لاعبه شهرا بسبب الإصابة"),
    A("برشلونة يفوز في الدوري الإسباني ويتقدم للصدارة بثنائية نظيفة أمام منافسه", "برشلونة يحقق فوزا مهما ويتقدم للصدارة")) === false);
check("W2-N2 English lockstep: announces pair (already filtered before)",
  sameDevelopingStory(
    A("LaLiga announces date for season kickoff with twenty teams", "LaLiga announces kickoff date"),
    A("LaLiga announces date for cup draw next round", "LaLiga announces draw date")) === false);

// --- Must stay true: the fix must not break same-story detection ---
check("W2-N2 probe8: same story reworded long titles (shared مبابي+سنوات)",
  sameDevelopingStory(
    A("ريال مدريد يتعاقد مع مبابي رسميا بعد سنوات من المفاوضات الطويلة", "ريال مدريد يعلن التعاقد مع كيليان مبابي"),
    A("رسميا مبابي لاعبا لريال مدريد بعقد يمتد خمس سنوات قادما من باريس", "ريال مدريد يضم كيليان مبابي رسميا")) === true);
check("W2-N2 short titles: same story via the untouched overlap>=0.7 branch",
  sameDevelopingStory(
    A("مبابي يسجل هدف الفوز", "ريال مدريد مبابي يسجل هدف الفوز"),
    A("مبابي يسجل هدف الفوز لريال مدريد", "ريال مدريد مبابي يسجل هدف الفوز")) === true
  && tokenOverlap("مبابي يسجل هدف الفوز", "مبابي يسجل هدف الفوز لريال مدريد") >= 0.7);
check("W2-N2 same date story reworded: موعد الكلاسيكو, same distinctive tokens",
  sameDevelopingStory(
    A("موعد الكلاسيكو بين ريال مدريد وبرشلونة يوم الأحد", "رابطة الدوري الإسباني تحدد موعد الكلاسيكو"),
    A("الكلاسيكو بين ريال مدريد وبرشلونة الأحد المقبل", "رابطة الدوري الإسباني تحدد موعد الكلاسيكو")) === true);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
