// test-w6w16-fact-gate-numbers.mjs — wave 6 w6w16 regression tests for the
// fact-gate number/date helpers (kahwa-worker worker.js L2630-2808).
// Fixes verified against live main 5a39d3423c7a7b27a440d1a58fe2f8febdbed056:
//   - w18-F01 (Q-002 P0-1): orthography bypass — hamza-less, double-prefixed
//     and vocalised number words were invisible to the invented-number gate
//     (trio-briefs/kahwa-worker-w18-F01.md) — STILL LIVE in wave 6, fixed here.
//   - w18-F02 / w19-F01 (Q-002 P2-10): wordNumsIn bigram double-count +
//     dead compounds 11-15 ("ثلاثة عشر" never produced 13).
//   - w18-F04: tables stop at 15 — 16-19 missing (AR + EN), incl. feminine
//     compounds ("ثلاث عشرة", "الخامسة عشرة") that MINUTE_WORD_EXTRA already
//     lists as minute vocabulary but the fact gate could not see.
//   - w19-F02 (Q-002 P2-10): scorePairsIn emitted season "2026-27" as a score.
//   - w19-F05 (Q-002 P2-8a): bareMonthsIn day/year skips were ASCII-only, so
//     Indic-digit days/years were re-judged as bare months.
//   - NEW (w6w16): "15-22 من نوفمبر" date range emitted as a score pair;
//     "15سبتمبر" (no space) escaped the day-qualified skip; "واحد"/"واحدة"
//     never matched (stripArPrefix eats the root و — the L11719 comment's
//     known behaviour) and vocalised "أَرْبَعَة" split at the tokeniser.
// Deliberately NOT covered here (still live, trio briefs on disk / new):
//   - w19-F04: bareMonthsIn 20-char marker window ("من العام/الموسم الماضي").
//   - scorePairsIn colon times ("20:30" -> {20, 30}) — new trio brief w6w16-F01.
//   - dateMentionsIn/enDatesIn year-blindness — new trio brief w6w16-F02.
//   - bare-month marker synonyms (المنصرم/الفائت/السابق/الآتي) — new trio
//     brief w6w16-F03 (vocabulary is shared with factDatePhrase, L3039+,
//     outside this range — the two lists must move together).
//   - feminine ordinals 1-10 ("الأولى".."العاشرة") deliberately NOT added:
//     they double as clock hours ("الثالثة عصراً") — pinned below.
// Run: node test-w6w16-fact-gate-numbers.mjs
import {
  wordNumsIn, allNumsIn, scorePairsIn, dateMentionsIn, bareMonthsIn,
  checkBareMonths, checkSlotFacts, checkEventDate,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const nums = (t) => wordNumsIn(t).map((x) => x.n);
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- w18-F01: orthography (was fail-open: invented 4 never seen) ----------
check("F01 wordNumsIn('اربعة اهداف') = [4]", eq(nums("اربعة اهداف"), [4]));
check("F01 wordNumsIn('فاز بالرباعية') = [4]", eq(nums("فاز بالرباعية"), [4]));
check("F01 wordNumsIn('فاز برباعية') still [4]", eq(nums("فاز برباعية"), [4]));
check("F01 wordNumsIn('أَرْبَعَة' vocalised) = [4]", eq(nums("أَرْبَعَة"), [4]));
check("F01 wordNumsIn('أَرْبَعَة') keeps its index", eq(wordNumsIn("x أَرْبَعَة"), [{ n: 4, i: 2 }]));
// (stripArPrefix itself is not exported; its stacked-prefix stages are
// verified here through wordNumsIn, which is what the gate uses.)
check("F01 wordNumsIn('بالرباعية') = [4] (double prefix stripped)", eq(nums("بالرباعية"), [4]));
check("F01 wordNumsIn('وبالثلاثة') = [3] (stacked و + ب + ال stripped)", eq(nums("وبالثلاثة"), [3]));
check("F01 wordNumsIn('للثلاثة') = [3] (stacked ل + ل stripped)", eq(nums("للثلاثة"), [3]));
check("F01 wordNumsIn('فبالرباعية') = [4] (stacked ف + ب + ال stripped)", eq(nums("فبالرباعية"), [4]));
check("F01 dateMentionsIn('22 ابريل') = [{22,4}]", eq(dateMentionsIn("22 ابريل"), [{ day: 22, month: 4, start: 0, end: 8 }]));
check("F01 dateMentionsIn('22 اكتوبر') = [{22,10}]", eq(dateMentionsIn("22 اكتوبر"), [{ day: 22, month: 10, start: 0, end: 9 }]));
check("F01 allNumsIn('اربعة اهداف') = [4]", eq([...allNumsIn("اربعة اهداف")], [4]));
check("F01 wordNumsIn('واحد') = [1] (root و, not a conjunction)", eq(nums("واحد"), [1]));
check("F01 wordNumsIn('واحدة') = [1]", eq(nums("واحدة"), [1]));
check("F01 wordNumsIn('بواحد') = [1] (via the 'واحد' strip stage)", eq(nums("بواحد"), [1]));
check("F01 wordNumsIn('فاز بواحد') = [1]", eq(nums("فاز بواحد"), [1]));

// ---------- w18-F02 / w19-F01: bigram double-count + dead compounds ----------
check("BIG wordNumsIn('أحد عشر') = [11], not [11,10]", eq(nums("أحد عشر"), [11]));
check("BIG wordNumsIn('اثنا عشر') = [12]", eq(nums("اثنا عشر"), [12]));
check("BIG wordNumsIn('حادي عشر') = [11]", eq(nums("حادي عشر"), [11]));
check("BIG wordNumsIn('ثلاثة عشر') = [13], not [3,10]", eq(nums("ثلاثة عشر"), [13]));
check("BIG wordNumsIn('خمسة عشر') = [15]", eq(nums("خمسة عشر"), [15]));
check("BIG wordNumsIn('واحد عشر') = [11] (و + أحد عشر)", eq(nums("واحد عشر"), [11]));
check("BIG wordNumsIn('عشرون ثلاثة') stays [20,3] (no such compound)", eq(nums("عشرون ثلاثة"), [20, 3]));

// ---------- w18-F04: 16-19 tables (AR masculine + feminine, EN) ----------
check("F04 wordNumsIn('ستة عشر هدفا') = [16]", eq(nums("ستة عشر هدفا"), [16]));
check("F04 wordNumsIn('سادس عشر') = [16]", eq(nums("سادس عشر"), [16]));
check("F04 wordNumsIn('تسعة عشر') = [19]", eq(nums("تسعة عشر"), [19]));
check("F04 wordNumsIn('سابع عشر') = [17]", eq(nums("سابع عشر"), [17]));
check("F04 wordNumsIn('sixteen goals') = [16]", eq(nums("sixteen goals"), [16]));
check("F04 wordNumsIn('seventeenth') = [17]", eq(nums("seventeenth"), [17]));
check("F04 wordNumsIn('nineteen') = [19]", eq(nums("nineteen"), [19]));
check("F04 wordNumsIn('ثلاث عشرة مباراة') = [13]", eq(nums("ثلاث عشرة مباراة"), [13]));
check("F04 wordNumsIn('الخامسة عشرة') = [15]", eq(nums("الخامسة عشرة"), [15]));
check("F04 wordNumsIn('إحدى عشرة') = [11]", eq(nums("إحدى عشرة"), [11]));
check("F04 wordNumsIn('اثنتا عشرة') = [12]", eq(nums("اثنتا عشرة"), [12]));
check("F04 wordNumsIn('تسع عشرة') = [19]", eq(nums("تسع عشرة"), [19]));
check("F04 wordNumsIn('ست عشرة') = [16]", eq(nums("ست عشرة"), [16]));
check("F04 dateMentionsIn('الثانية عشرة من نوفمبر') = [{12,11}]", eq(dateMentionsIn("الثانية عشرة من نوفمبر"), [{ day: 12, month: 11, start: 0, end: 22 }]));
check("F04 wordNumsIn('الجولة الثالثة') stays [] (hour trap: feminine 1-10 ordinals NOT added)", eq(nums("الجولة الثالثة"), []));
check("F04 wordNumsIn('في الثالثة عصرا') stays [] (3 o'clock, not a count)", eq(nums("في الثالثة عصرا"), []));
check("F04 wordNumsIn('الأولى') stays []", eq(nums("الأولى"), []));

// ---------- w19-F02: season-as-score + NEW "من نوفمبر" date-range tail ----------
check("SC0 scorePairsIn('موسم 2026-27') = [] (season, not a score)", eq(scorePairsIn("موسم 2026-27"), []));
check("SC0 scorePairsIn('فاز 2-0') still [{2,0}]", eq(scorePairsIn("فاز 2-0"), [{ a: 2, b: 0, start: 4, end: 7 }]));
check("SC0 scorePairsIn('2026-2027') still []", eq(scorePairsIn("2026-2027"), []));
check("SC0 scorePairsIn('15-22 من نوفمبر') = [] (date range)", eq(scorePairsIn("15-22 من نوفمبر"), []));
check("SC0 scorePairsIn('15-22 نوفمبر') still []", eq(scorePairsIn("15-22 نوفمبر"), []));
check("SC0 scorePairsIn('15-22 ابريل') = [] (hamza-less month tail)", eq(scorePairsIn("15-22 ابريل"), []));
check("SC0 scorePairsIn('فاز 2-0 في نوفمبر') still [{2,0}] (score before a month)", eq(scorePairsIn("فاز 2-0 في نوفمبر"), [{ a: 2, b: 0, start: 4, end: 7 }]));

// ---------- w19-F05: Indic digits in bareMonthsIn (+ NEW no-space skip) ----------
const NOV24 = { pubDate: "2026-11-24T10:00:00Z" };
check("IND bareMonthsIn('١٥ سبتمبر الجاري') = [] (Indic day-qualified)", eq(bareMonthsIn("١٥ سبتمبر الجاري"), []));
check("IND bareMonthsIn('15 سبتمبر الجاري') = [] (ASCII day-qualified)", eq(bareMonthsIn("15 سبتمبر الجاري"), []));
check("IND bareMonthsIn('15سبتمبر الجاري') = [] (no space)", eq(bareMonthsIn("15سبتمبر الجاري"), []));
check("IND bareMonthsIn('١٥سبتمبر الجاري') = [] (Indic, no space)", eq(bareMonthsIn("١٥سبتمبر الجاري"), []));
check("IND bareMonthsIn('١٥ من سبتمبر الجاري') = [] (Indic, من)", eq(bareMonthsIn("١٥ من سبتمبر الجاري"), []));
check("IND bareMonthsIn('في سبتمبر ٢٠٢٦ الجاري') = [] (Indic year-qualified)", eq(bareMonthsIn("في سبتمبر ٢٠٢٦ الجاري"), []));
check("IND checkBareMonths Nov pub, Indic day passes", checkBareMonths("", "١٥ سبتمبر الجاري", NOV24).ok === true);
check("IND checkBareMonths Nov pub, ASCII day passes", checkBareMonths("", "15 سبتمبر الجاري", NOV24).ok === true);
check("IND bareMonthsIn('في سبتمبر الماضي') still [{9,past}]", eq(bareMonthsIn("في سبتمبر الماضي").map((b) => [b.month, b.past]), [[9, true]]));

// ---------- controls: behaviour that must NOT change ----------
check("CTRL wordNumsIn('فاز برباعية') = [4]", eq(nums("فاز برباعية"), [4]));
check("CTRL wordNumsIn('أربعة أهداف') = [4]", eq(nums("أربعة أهداف"), [4]));
check("CTRL wordNumsIn('عشرون') = [20]", eq(nums("عشرون"), [20]));
check("CTRL wordNumsIn('twenty goals') = [20]", eq(nums("twenty goals"), [20]));
check("CTRL dateMentionsIn('22 أبريل') unchanged", eq(dateMentionsIn("22 أبريل"), [{ day: 22, month: 4, start: 0, end: 8 }]));
check("CTRL checkBareMonths: 'في سبتمبر الماضي' still fails (Nov pub)", checkBareMonths("", "لعب مع رافينا في سبتمبر الماضي.", NOV24).ok === false);
check("CTRL checkBareMonths: 'في نوفمبر الجاري' still passes", checkBareMonths("", "لعب مع رافينا في نوفمبر الجاري.", NOV24).ok === true);
check("CTRL checkBareMonths: 'في أكتوبر الماضي' still passes", checkBareMonths("", "لعب مع رافينا في أكتوبر الماضي.", NOV24).ok === true);
check("CTRL checkBareMonths: 'في سبتمبر 2015' still passes (year-qualified)", checkBareMonths("", "لعب آخر مباراة في سبتمبر 2015.", NOV24).ok === true);
check("CTRL checkBareMonths: 'في الشهر الماضي' still passes (no name)", checkBareMonths("", "عاد إلى الملاعب في الشهر الماضي.", NOV24).ok === true);
check("CTRL checkBareMonths: 'منذ سبتمبر' still passes", checkBareMonths("", "يلعب رونالدينيو مع رافينا منذ سبتمبر.", NOV24).ok === true);
check("CTRL checkBareMonths: unmarked 'في مارس' still passes (CAF)", checkBareMonths("السنغال تستعيد لقب كأس الأمم الإفريقية", "بعد أن سحب الكاف اللقب في مارس ومنحه للمغرب.", { pubDate: "Tue, 24 Nov 2026 12:00:00 GMT" }).ok === true);
check("CTRL checkBareMonths: no pubDate still fail-open", checkBareMonths("", "لعب مع رافينا في سبتمبر الماضي.", { pubDate: undefined }).ok === true);

// ---------- gate level: checkSlotFacts end-to-end ----------
// A 2-0 source: the invented "4" in the draft must now fail (was fail-open).
const SRC_2_0 = {
  title: "Arsenal 2-0 Chelsea: Gunners win at the Emirates",
  description: "Arsenal beat Chelsea 2-0 at the Emirates on Sunday, 22 November 2026. Saka (10') and Rice (55') scored the goals.",
  pubDate: "Sun, 22 Nov 2026 20:00:00 GMT",
  sourceName: "BBC",
};
check("GATE F01 draft 'فاز بالرباعية' vs 2-0 source now fails word:4",
  (() => { const r = checkSlotFacts("أرسنال يفوز بالرباعية", "فاز أرسنال بالرباعية على تشيلسي.", SRC_2_0); return r.ok === false && (r.bad || []).includes("word:4"); })(),
  JSON.stringify(checkSlotFacts("أرسنال يفوز بالرباعية", "فاز أرسنال بالرباعية على تشيلسي.", SRC_2_0)));
check("GATE F01 draft 'اربعة اهداف' (hamza-less) vs 2-0 source now fails word:4",
  (() => { const r = checkSlotFacts("أرسنال يسجل اربعة اهداف", "سجل أرسنال اربعة اهداف في مرمى تشيلسي.", SRC_2_0); return r.ok === false && (r.bad || []).includes("word:4"); })());
const SRC_11 = {
  title: "Al Hilal 11-0 Al Fateh: eleven-goal rout",
  description: "Al Hilal beat Al Fateh 11-0. Eleven goals were scored in the rout.",
  pubDate: "Sun, 22 Nov 2026 20:00:00 GMT",
  sourceName: "BBC",
};
check("GATE BIG draft 'أحد عشر هدفا' vs 11-goal source now passes (no phantom 10)",
  checkSlotFacts("سجل أحد عشر هدفا", "سجل الفريق أحد عشر هدفا في المباراة.", SRC_11).ok === true,
  JSON.stringify(checkSlotFacts("سجل أحد عشر هدفا", "سجل الفريق أحد عشر هدفا في المباراة.", SRC_11)));
const SRC_13 = {
  title: "Al Nassr 13-0 Al Raed: thirteen-goal rout",
  description: "Al Nassr beat Al Raed 13-0. Thirteen goals were scored in the rout.",
  pubDate: "Sun, 22 Nov 2026 20:00:00 GMT",
  sourceName: "BBC",
};
check("GATE BIG draft 'ثلاثة عشر هدفا' vs 13-goal source now passes (13, not 3+10)",
  checkSlotFacts("سجل ثلاثة عشر هدفا", "سجل الفريق ثلاثة عشر هدفا في المباراة.", SRC_13).ok === true,
  JSON.stringify(checkSlotFacts("سجل ثلاثة عشر هدفا", "سجل الفريق ثلاثة عشر هدفا في المباراة.", SRC_13)));
const SRC_16 = {
  title: "Al Ittihad 16-0 Al Khaleej: sixteen-goal rout",
  description: "Al Ittihad beat Al Khaleej 16-0. Sixteen goals were scored in the rout.",
  pubDate: "Sun, 22 Nov 2026 20:00:00 GMT",
  sourceName: "BBC",
};
check("GATE F04 draft 'ستة عشر هدفا' vs 16-goal source now passes",
  checkSlotFacts("سجل ستة عشر هدفا", "سجل الفريق ستة عشر هدفا في المباراة.", SRC_16).ok === true,
  JSON.stringify(checkSlotFacts("سجل ستة عشر هدفا", "سجل الفريق ستة عشر هدفا في المباراة.", SRC_16)));
const SRC_SEASON = {
  title: "Season 2026/27 preview: new campaign starts in August",
  description: "The 2026/27 season starts in August with a full fixture list.",
  pubDate: "Mon, 24 Aug 2026 12:00:00 GMT",
  sourceName: "BBC",
};
check("GATE SC0 draft 'موسم 2026-27' vs '2026/27' source now passes (no phantom score)",
  checkSlotFacts("موسم 2026-27 ينطلق", "موسم 2026-27 ينطلق في أغسطس.", SRC_SEASON).ok === true,
  JSON.stringify(checkSlotFacts("موسم 2026-27 ينطلق", "موسم 2026-27 ينطلق في أغسطس.", SRC_SEASON)));

// ---------- gate level: checkEventDate with a hamza-less month ----------
// Draft claims April (hamza-less "ابريل"); source says May: after the fix the
// guard fires (before: no draft claim at all, so it passed fail-open).
const SRC_MAY = {
  title: "Arsenal beat Chelsea 2-0 on 22 May 2026",
  description: "Arsenal beat Chelsea 2-0 on 22 May 2026 at the Emirates.",
  pubDate: "Fri, 22 May 2026 20:00:00 GMT",
  sourceName: "BBC",
};
check("GATE F01 checkEventDate: hamza-less '22 ابريل' vs May source now fails event-date:4vs5",
  (() => { const r = checkEventDate("فاز أرسنال 2-0 في 22 ابريل", "", SRC_MAY); return r.ok === false && (r.bad || []).some((b) => b.startsWith("event-date:4vs5")); })(),
  JSON.stringify(checkEventDate("فاز أرسنال 2-0 في 22 ابريل", "", SRC_MAY)));
const SRC_APR = {
  title: "Arsenal beat Chelsea 2-0 on 22 April 2026",
  description: "Arsenal beat Chelsea 2-0 on 22 April 2026 at the Emirates.",
  pubDate: "Wed, 22 Apr 2026 20:00:00 GMT",
  sourceName: "BBC",
};
check("GATE F01 checkEventDate: hamza-less '22 ابريل' vs April source passes",
  checkEventDate("فاز أرسنال 2-0 في 22 ابريل", "", SRC_APR).ok === true,
  JSON.stringify(checkEventDate("فاز أرسنال 2-0 في 22 ابريل", "", SRC_APR)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

