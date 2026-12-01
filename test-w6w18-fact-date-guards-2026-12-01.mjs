// test-w6w18-fact-date-guards-2026-12-01.mjs — wave 6 re-audit w6w18:
// background-fact date guard fixes in kahwa-worker/worker.js L2997-3200.
// Fixes: (1) bgNounsIn substring guards — يعقد/سيعقد/عقدة, شخصي/شخصية/
// شخصيات/شخصين/شخصان, عينين/عينان/عينيه/عيناه/عيناي no longer read as
// contract/diagnosis/appointment nouns (w21-F01, full fix); (2)
// factDateMarkersIn — "في هذا الشهر" / "خلال الشهر الجاري" / bare
// "الشهر الماضي" now produce markers, "مثل هذا الشهر" excluded
// (w21-F04, full fix); (3) factDatePhrase — qualifier up to 4 words
// after the month ("في نوفمبر من العام الماضي") is now located, so
// the deterministic repair works instead of failing to null (w21-F05);
// (4) feminine qualifiers الماضية/الجارية/الحالية are no longer
// truncated to the masculine form, which left a stray "ة" after
// stripping (new wave-6 finding w6w18-F01).
// NOT fixed here (left to the trio, still live): bare "شخص" = a person
// vs diagnosed "شُخّص", clause-initial "عقد" = held vs a contract
// (w20-F02 residue — need syntax); EN noun-link substrings ("ban" in
// "bank", w21-F02); licence-beats-contradiction precedence (w21-F03).
// Run: node test-w6w18-fact-date-guards-2026-12-01.mjs
// VARIANT for the w19-F04 branch: section (3) checks updated to the new
// bareMonthsIn attachment rule (see the section-3 comment). 42 checks,
// same count as the original file.
import {
  bgNounsIn, clauseKindAr, checkFactDate, factDateMarkersIn,
  stripFactDateMarkers, stripFactDateUnsupported,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const PUB = "2026-11-28T10:00:00Z";
const noDate = { title: "News", description: "Nothing dated here at all.", pubDate: PUB };
const has = (arr, ar0) => arr.some((n) => n.ar[0] === ar0);

// ---------- (1) bgNounsIn guards: false hits gone ----------
check("يعقد (holds a meeting) is not a contract", !has(bgNounsIn("يعقد المجلس جلسة طارئة"), "تجديد عقد"));
check("سيعقد (will hold) is not a contract", !has(bgNounsIn("سيعقد المجلس جلسة طارئة"), "تجديد عقد"));
check("العقدة (the knot) is not a contract", !has(bgNounsIn("زادت العقدة بعد الخسارة"), "تجديد عقد"));
check("عقدة (a knot) is not a contract", !has(bgNounsIn("عقدة كبيرة تواجه الفريق"), "تجديد عقد"));
check("شخصي (personal) is not a diagnosis", !has(bgNounsIn("اتخذ قرارا شخصيا بشأن مستقبله"), "تشخيص"));
check("شخصيات (personalities) is not a diagnosis", !has(bgNounsIn("حضر شخصيات بارزة الحفل"), "تشخيص"));
check("شخصين (two people) is not a diagnosis", !has(bgNounsIn("رأيت شخصين في الحفل"), "تشخيص"));
check("شخصان (two people) is not a diagnosis", !has(bgNounsIn("حضر شخصان الحفل"), "تشخيص"));
check("عينين (two eyes) is not an appointment", !has(bgNounsIn("إصابة في عينين اللاعب"), "تعيين"));
check("عينيه (his two eyes) is not an appointment", !has(bgNounsIn("يعاني من إصابة في عينيه"), "تعيين"));
check("عينان (two eyes) is not an appointment", !has(bgNounsIn("إصابة في عينان اللاعب"), "تعيين"));
// e2e: a يعقد clause is NEWS_EVENT now and keeps its month marker
check("يعقد-clause classifies NEWS_EVENT", clauseKindAr("يعقد المجلس جلسة في نوفمبر الجاري") === "NEWS_EVENT");
check("يعقد-clause passes checkFactDate undated source", checkFactDate("العنوان", "يعقد المجلس جلسة في نوفمبر الجاري.", noDate).ok === true);

// ---------- (1) controls: real hits must survive ----------
check("real diagnosis still hits", has(bgNounsIn("تم تشخيص إصابته بمرض خطير"), "تشخيص"));
check("diagnosed-with-a-disease still hits", has(bgNounsIn("شخص بمرض نادر"), "تشخيص"));
check("real renewal still hits", has(bgNounsIn("جدد اللاعب عقده مع النادي"), "تجديد عقد"));
check("العقد الجديد (the new contract) still hits", has(bgNounsIn("وقع اللاعب العقد الجديد"), "تجديد عقد"));
check("عقدين (two contracts) still hits", has(bgNounsIn("وقع عقدين جديدين"), "تجديد عقد"));
check("appointment verb still hits", has(bgNounsIn("عين المجلس مديرا جديدا"), "تعيين"));
check("تعيين (appointment) still hits", has(bgNounsIn("تم تعيينه مديرا في النادي"), "تعيين"));
check("عينه (his eye) still guarded", !has(bgNounsIn("تعرض لإصابة في عينه اليسرى"), "تعيين"));

// ---------- (2) factDateMarkersIn: هذا الشهر / خلال / bare الشهر ----------
const mHas = (cl, month, phrase) => factDateMarkersIn(cl, 11, 10).some((m) => m.month === month && m.phrase === phrase);
check("في هذا الشهر is a current-month marker", mHas("توفي والده في هذا الشهر", 11, "في هذا الشهر"));
check("خلال الشهر الجاري is a current-month marker", mHas("توفي والده خلال الشهر الجاري", 11, "خلال الشهر الجاري"));
check("خلال هذا الشهر is a current-month marker", mHas("توفي والده خلال هذا الشهر", 11, "خلال هذا الشهر"));
check("bare هذا الشهر is a current-month marker", mHas("توفي والده هذا الشهر", 11, "هذا الشهر"));
check("bare الشهر الماضي is a previous-month marker", mHas("توفي والده الشهر الماضي", 10, "الشهر الماضي"));
check("في الشهر الجاري still a marker (control)", mHas("توفي والده في الشهر الجاري", 11, "في الشهر الجاري"));
check("مثل هذا الشهر is NOT a marker (other year)", factDateMarkersIn("في مثل هذا الشهر من العام الماضي توفي والده", 11, 10).length === 0);
check("مثل هذا الشهر (bare) is NOT a marker", factDateMarkersIn("توفي والده في مثل هذا الشهر", 11, 10).length === 0);
// e2e: wrong-month هذا الشهر is now caught; right-month licensed
const octSrc = { title: "Obituary", description: "His father died in October.", pubDate: PUB };
const novSrc = { title: "Obituary", description: "His father died in November.", pubDate: PUB };
check("هذا الشهر vs October source contradicts", checkFactDate("العنوان", "توفي والده في هذا الشهر.", octSrc).why === "fact_month_contradicted");
check("هذا الشهر vs November source passes", checkFactDate("العنوان", "توفي والده في هذا الشهر.", novSrc).ok === true);

// ---------- (3) factDatePhrase: qualifier separated from the month ----------
// w19-F04 variant: "من العام/السنة الماضي(ة)" no longer marks the month —
// the marker must attach to the month itself. These 5 checks assert the
// NEW rule; the originals pinned the behaviour w19-F04 deliberately
// changes (see the w19-F04 PR body). The attached-marker control below
// is unchanged, and the strip-repair path keeps coverage in
// test-fact-date-2026-11-29.mjs / test-n1-rc-joint-2026-11-29.mjs.
check("w19-F04: من العام الماضي no longer marks November", !mHas("تم تشخيصه في نوفمبر من العام الماضي", 11, "في نوفمبر من العام الماضي"));
check("w19-F04: من السنة الماضية no longer marks November", !mHas("تم تشخيصه في نوفمبر من السنة الماضية", 11, "في نوفمبر من السنة الماضية"));
check("phrase still found for في نوفمبر الماضي (control)", mHas("تم تشخيصه في نوفمبر الماضي", 11, "في نوفمبر الماضي"));
const r3 = checkFactDate("العنوان", "تم تشخيص والده في نوفمبر من العام الماضي.", noDate);
check("w19-F04: non-adjacent marker passes the gate now", r3.ok === true);
check("w19-F04: no spans, strip leaves the body unchanged", stripFactDateMarkers("العنوان", "تم تشخيص والده في نوفمبر من العام الماضي.", r3.spans || []).body === "تم تشخيص والده في نوفمبر من العام الماضي.");
check("w19-F04: stripFactDateUnsupported returns null when the gate passes", stripFactDateUnsupported("العنوان", "تم تشخيص والده في نوفمبر من العام الماضي.", noDate) === null);

// ---------- (4) feminine qualifiers: no truncation, no stray ة ----------
check("phrase keeps الماضية whole", mHas("تم تشخيصه في نوفمبر الماضية", 11, "في نوفمبر الماضية"));
check("phrase keeps الجارية whole", mHas("توفي والده في الشهر الجارية", 11, "في الشهر الجارية"));
check("phrase keeps الحالية whole", mHas("تم تشخيصه في نوفمبر الحالية", 11, "في نوفمبر الحالية"));
const r4 = checkFactDate("العنوان", "تم تشخيص والده في نوفمبر الماضية.", noDate);
check("strip of الماضية leaves no stray ة", stripFactDateMarkers("العنوان", "تم تشخيص والده في نوفمبر الماضية.", r4.spans || []).body === "تم تشخيص والده.");
const r5 = checkFactDate("العنوان", "توفي والده في الشهر الجارية.", noDate);
check("strip of الجارية leaves no stray ة", stripFactDateMarkers("العنوان", "توفي والده في الشهر الجارية.", r5.spans || []).body === "توفي والده.");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
