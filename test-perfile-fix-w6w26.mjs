// test-perfile-fix-w6w26.mjs — wave 6 re-audit agent w6w26:
// kahwa-worker worker.js L4478-4598 (award guards).
// Fixes: w29-F01 hasXiMarker dead regex arms (ة/ه + elided-alif li-form),
// w29-F02 AWARD_COUNT_RES mid-word + dual-generic + dead hamza أربعة arm,
// w29-F03 AWARD_LABEL_RE negation, w30-F02 duplicate تألق (no test: not
// exported, behaviour-neutral — verified by probe, 235 -> 234 entries),
// NEW-1 extractAwardLatinNames title/description boundary phantom,
// NEW-2 extractAwardArWindows cross-sentence/dash phantom windows.
// Run: node test-perfile-fix-w6w26.mjs
import {
  hasXiMarker, checkAwardNames, checkNamedPersonRequired, extractSourceXi,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- Fixtures (TOTW_SRC verbatim from the E5 suite) ----------
const TOTW_SRC = {
  title: "UEFA Champions League Team of the Week: Matchday 5",
  description: "The UEFA Team of the Week for Matchday 5 features Kylian Mbappé and Jude Bellingham of Real Madrid and Anthony Gordon of Barcelona, plus nine more stars from across Europe.",
  sourceName: "UEFA",
};
const FLASH_XI_DESC = "Alisson Becker 8.8; Angel Ortiz 9.0, Federico Valverde 9.0, Jacobo Ramon 9.1, David Raum 8.7; Jude Bellingham 8.8, Pablo Rosario 9.1, Luis Milla 8.7, Antonio Nusa 9.1; Alexander Isak 9.3, Kylian Mbappe 9.7. The best XI of Matchday 5 by Flashscore ratings.";

// ---------- (1) F01: hasXiMarker regex arms live ----------
// The w29 probe strings: the li-form ("للأسبوع"/"للموسم") is the
// elided-alif spelling — the old \S*الاسبوع tail could never match it.
check("1a F01: 'التشكيلة المميزة للأسبوع' IS an XI marker",
  hasXiMarker("التشكيلة المميزة للأسبوع") === true);
check("1b F01: 'تشكيلة النجوم للموسم' IS an XI marker",
  hasXiMarker("تشكيلة النجوم للموسم") === true);
check("1c F01: ه-spelled 'تشكيله النجوم للموسم' IS an XI marker",
  hasXiMarker("تشكيله النجوم للموسم") === true);
check("1d F01 control: list-arm 'التشكيلة الرسمية للأسبوع' still true",
  hasXiMarker("التشكيلة الرسمية للأسبوع في دوري أبطال أوروبا") === true);
check("1e F01 control: non-XI still false",
  hasXiMarker("فاز ريال مدريد على أيندهوفن في دوري أبطال أوروبا") === false);

// ---------- (2) F02: AWARD_COUNT_RES via checkAwardNames ----------
// Source names 3 (Mbappé, Bellingham, Gordon); drafts name 3 unless noted.
const H_XI = "التشكيلة المثالية لدوري أبطال أوروبا";
const B_3UEFA = "دخل التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.";
check("2a F02: 'لاعبي الأسبوع' claims no count (names 3, label UEFA) -> ok",
  (() => { const r = checkAwardNames(H_XI, "أعلن اليويفا عن لاعبي الأسبوع ضمن التشكيلة المثالية لدوري أبطال أوروبا: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.", TOTW_SRC); return r.ok === true; })(),
  "got=" + JSON.stringify(checkAwardNames(H_XI, "أعلن اليويفا عن لاعبي الأسبوع ضمن التشكيلة المثالية لدوري أبطال أوروبا: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.", TOTW_SRC)));
check("2b F02: 'ليست لاعبة' claims no count (names 3, label UEFA) -> ok",
  (() => { const r = checkAwardNames(H_XI, B_3UEFA + " والتشكيلة ليست لاعبة عادية بل الأفضل في أوروبا.", TOTW_SRC); return r.ok === true; })(),
  "got=" + JSON.stringify(checkAwardNames(H_XI, B_3UEFA + " والتشكيلة ليست لاعبة عادية بل الأفضل في أوروبا.", TOTW_SRC)));
check("2c F02 control: 'الثلاثة لاعبين' still claims 3 (names 2) -> award-count",
  (() => { const r = checkAwardNames("الثلاثة لاعبين في التشكيلة المثالية", "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام.", TOTW_SRC); return !r.ok && r.reason === "award-count"; })(),
  "got=" + JSON.stringify(checkAwardNames("الثلاثة لاعبين في التشكيلة المثالية", "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام.", TOTW_SRC)));
check("2d F02 NEW: 'أربعة لاعبين' claims 4 (names 2) -> award-count",
  (() => { const r = checkAwardNames("أربعة لاعبين في التشكيلة المثالية", "دخل أربعة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام.", TOTW_SRC); return !r.ok && r.reason === "award-count"; })(),
  "got=" + JSON.stringify(checkAwardNames("أربعة لاعبين في التشكيلة المثالية", "دخل أربعة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام.", TOTW_SRC)));
check("2e F02 control: bare dual 'لاعبان' still claims 2 (names 3) -> award-count",
  (() => { const r = checkAwardNames(H_XI, "دخل لاعبان ضمن التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.", TOTW_SRC); return !r.ok && r.reason === "award-count"; })(),
  "got=" + JSON.stringify(checkAwardNames(H_XI, "دخل لاعبان ضمن التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.", TOTW_SRC)));

// ---------- (3) F03: AWARD_LABEL_RE negation via checkAwardNames ----------
check("3a F03: 'غير الرسمية' names no list -> award-unlabelled",
  (() => { const r = checkAwardNames("التشكيلة المثالية غير الرسمية للأسبوع", "دخل التشكيلة المثالية: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.", TOTW_SRC); return !r.ok && r.reason === "award-unlabelled"; })(),
  "got=" + JSON.stringify(checkAwardNames("التشكيلة المثالية غير الرسمية للأسبوع", "دخل التشكيلة المثالية: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.", TOTW_SRC)));
check("3b F03 control: 'الرسمية' still labels (UEFA source) -> ok",
  (() => { const r = checkAwardNames("التشكيلة المثالية الرسمية للأسبوع", "دخل التشكيلة المثالية الرسمية: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.", TOTW_SRC); return r.ok === true; })(),
  "got=" + JSON.stringify(checkAwardNames("التشكيلة المثالية الرسمية للأسبوع", "دخل التشكيلة المثالية الرسمية: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.", TOTW_SRC)));

// ---------- (4) NEW-1: title/description boundary phantom via extractSourceXi ----------
const XI_BOUNDARY = {
  title: "Flashscore Team of the Week: Jude Bellingham",
  description: FLASH_XI_DESC,
  sourceName: "Flashscore",
};
const XI_PLAIN = {
  title: "Flashscore Team of the Week",
  description: FLASH_XI_DESC,
  sourceName: "Flashscore",
};
check("4a NEW-1: title ending in a winner name still parses the 11-name XI",
  (() => { const xi = extractSourceXi(XI_BOUNDARY); return xi !== null && xi.names.length === 11; })(),
  "got=" + JSON.stringify(extractSourceXi(XI_BOUNDARY)));
check("4b NEW-1 control: plain title parses the 11-name XI",
  (() => { const xi = extractSourceXi(XI_PLAIN); return xi !== null && xi.names.length === 11; })(),
  "got=" + JSON.stringify(extractSourceXi(XI_PLAIN)));

// ---------- (5) NEW-2: cross-sentence phantom window via checkNamedPersonRequired ----------
const RENEW_H = "محمد صلاح يمدد عقده مع الفريق";
const RENEW_B = "مدد محمد صلاح عقده مع الفريق لثلاث سنوات.";
// NOTE on 5a: the sentence boundary must sit INSIDE one source field.
// countNamedSourcePersons joins title + " " + description with a bare
// space (out of this range, p027's), so a name split across the
// title/description join still forges a window there — flagged in the
// w6w26 report, not fixed here. This test pins the in-range half:
// segmentation within a text field.
check("5a NEW-2: source naming محمد. صلاح across sentences does NOT name 'محمد صلاح' -> renewal-nameless",
  (() => { const r = checkNamedPersonRequired(RENEW_H, RENEW_B, { title: "أخبار النادي", description: "الجائزة ذهبت إلى محمد. صلاح كان الأفضل.", sourceName: "beIN" }); return !r.ok && r.reason === "renewal-nameless"; })(),
  "got=" + JSON.stringify(checkNamedPersonRequired(RENEW_H, RENEW_B, { title: "أخبار النادي", description: "الجائزة ذهبت إلى محمد. صلاح كان الأفضل.", sourceName: "beIN" })));
check("5b NEW-2 control: source naming 'محمد صلاح' in one sentence passes",
  (() => { const r = checkNamedPersonRequired(RENEW_H, RENEW_B, { title: "محمد صلاح يمدد عقده", description: "مدد محمد صلاح عقده مع الفريق.", sourceName: "beIN" }); return r.ok === true; })(),
  "got=" + JSON.stringify(checkNamedPersonRequired(RENEW_H, RENEW_B, { title: "محمد صلاح يمدد عقده", description: "مدد محمد صلاح عقده مع الفريق.", sourceName: "beIN" })));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
