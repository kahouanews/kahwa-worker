// test-w6w25-minute-appt-dup.mjs — wave 6 w6w25 regression tests.
// Range: worker.js L4289-4477 (minute-word map, extractDraftMinutes,
// extractSourceMinutes, checkMatchMinute, checkAppointmentRecency,
// checkDuplicatedWords). Fixes:
//  (1) w28-F03: stoppage time "90+1" is the 91st minute (press
//      convention) — the source set now holds {90, 91}, never the
//      offset alone; a draft claiming minute 1 is refused, 91 passes.
//      The base 90 stays grounded: whether a draft claiming 90 for a
//      90+1 goal should also fail is still an open trio question
//      (w28-F03 secondary note) and is deliberately NOT decided here.
//  (2) w28-F04 (partial): masculine ordinals 16-19 added to
//      MINUTE_WORD_EXTRA ("السادس عشر" was read as 6). The compound-
//      tens half ("الخامسة والعشرون" -> 5, "الحادية والعشرون" -> [])
//      is still open under trio-briefs/kahwa-worker-w28-F04.md.
//  (3) w28-F05: "بعد مرور 15 دقيقة" is now extracted (was []).
//  (4) NEW (w6w25-A): English "minute 72" / "Minute 72:" in a source
//      now grounds a draft minute (was missed -> false refusal).
//  (5) NEW (w6w25-B): "تجديد" (renewal) no longer trips the
//      appointment-newness gate — the جديد test is word-bounded, the
//      same guard the عين arm already used; "تجديد عقد المدرب" passes
//      while a genuine unannounced new-coach claim is still refused.
//  (6) NEW (w6w25-C): Arabic punctuation attached to a duplicated
//      word ("نادي، النادي") no longer escapes checkDuplicatedWords —
//      tokens are stripped of leading/trailing ، ؛ ؟ before comparing.
// Run: node test-w6w25-minute-appt-dup.mjs
import {
  checkMatchMinute, checkAppointmentRecency, checkDuplicatedWords,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const src = (title, description = "") => ({ title, description, sourceName: "Wire" });

// ---------- (1) w28-F03 stoppage time ----------
const STOP_SRC = src("scored in the 90+1' minute");
check("F03a draft minute 91 passes vs a 90+1' source",
  checkMatchMinute("سجل في الدقيقة 91", "", STOP_SRC).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة 91", "", STOP_SRC)));
check("F03b draft minute 1 refused vs a 90+1' source (offset alone is not a minute)",
  (() => { const r = checkMatchMinute("سجل في الدقيقة 1", "", STOP_SRC); return !r.ok && r.bad.includes("minute:1"); })(),
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة 1", "", STOP_SRC)));
check("F03c draft minute 90 still passes vs a 90+1' source (trio question left open)",
  checkMatchMinute("سجل في الدقيقة 90", "", STOP_SRC).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة 90", "", STOP_SRC)));
check("F03d 45+2' grounds minute 47, not minute 2",
  checkMatchMinute("سجل في الدقيقة 47", "", src("goal in the 45+2' minute")).ok === true &&
  !checkMatchMinute("سجل في الدقيقة 2", "", src("goal in the 45+2' minute")).ok,
  "got47=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة 47", "", src("goal in the 45+2' minute"))) +
  " got2=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة 2", "", src("goal in the 45+2' minute"))));

// ---------- (2) w28-F04 masculine ordinals 16-19 ----------
const MIN16_SRC = src("goal in the 16th minute");
check("F04a 'الدقيقة السادس عشر' grounds minute 16",
  checkMatchMinute("سجل في الدقيقة السادس عشر", "", MIN16_SRC).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة السادس عشر", "", MIN16_SRC)));
check("F04b 'الدقيقة السابع عشر' refused vs a 16th-minute source (minute:17, not 7)",
  (() => { const r = checkMatchMinute("سجل في الدقيقة السابع عشر", "", MIN16_SRC); return !r.ok && r.bad.includes("minute:17"); })(),
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة السابع عشر", "", MIN16_SRC)));
check("F04c 'بعد السادس عشر دقيقة' (re1 shape) grounds minute 16",
  checkMatchMinute("سجل بعد السادس عشر دقيقة", "", MIN16_SRC).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل بعد السادس عشر دقيقة", "", MIN16_SRC)));
check("F04d 'بعد السادس عشر دقيقة' refused vs a 14th-minute source (strict: proves the minute was extracted, not vacuously passed)",
  (() => { const r = checkMatchMinute("سجل بعد السادس عشر دقيقة", "", src("goal in the 14th minute")); return !r.ok && r.bad.includes("minute:16"); })(),
  "got=" + JSON.stringify(checkMatchMinute("سجل بعد السادس عشر دقيقة", "", src("goal in the 14th minute"))));

// ---------- (3) w28-F05 بعد مرور ----------
const MIN15_SRC = src("goal in the 15th minute");
check("F05a 'بعد مرور 15 دقيقة' is extracted and grounded",
  checkMatchMinute("سجل بعد مرور 15 دقيقة", "", MIN15_SRC).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل بعد مرور 15 دقيقة", "", MIN15_SRC)));
check("F05b 'بعد مرور 15 دقيقة' refused vs a 14th-minute source",
  (() => { const r = checkMatchMinute("سجل بعد مرور 15 دقيقة", "", src("goal in the 14th minute")); return !r.ok && r.bad.includes("minute:15"); })(),
  "got=" + JSON.stringify(checkMatchMinute("سجل بعد مرور 15 دقيقة", "", src("goal in the 14th minute"))));

// ---------- (4) NEW-A "minute N" in the source ----------
const MIN72_SRC = src("goal in minute 72");
check("A1 'minute 72' source grounds draft minute 72",
  checkMatchMinute("سجل في الدقيقة 72", "", MIN72_SRC).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة 72", "", MIN72_SRC)));
check("A2 'Minute 72:' live-blog source grounds draft minute 72",
  checkMatchMinute("سجل في الدقيقة 72", "", src("Minute 72: substitution made")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة 72", "", src("Minute 72: substitution made"))));

// ---------- (5) NEW-B تجديد is not a new appointment ----------
check("B1 contract renewal 'تجديد عقد المدرب' passes (not a new appointment)",
  checkAppointmentRecency("تجديد عقد المدرب لموسمين", "", src("النادي يجدد عقد مدربه", "تم تجديد عقد المدرب")).ok === true,
  "got=" + JSON.stringify(checkAppointmentRecency("تجديد عقد المدرب لموسمين", "", src("النادي يجدد عقد مدربه", "تم تجديد عقد المدرب"))));
check("B2 genuine unannounced new-coach claim still refused",
  (() => { const r = checkAppointmentRecency("الجهاز الفني الجديد يستعد للموسم", "", src("الجهاز الفني", "صفحة الطاقم")); return !r.ok && r.bad.includes("appointment:unverified"); })(),
  "got=" + JSON.stringify(checkAppointmentRecency("الجهاز الفني الجديد يستعد للموسم", "", src("الجهاز الفني", "صفحة الطاقم"))));
check("B3 genuine announced appointment still passes",
  checkAppointmentRecency("تعيين مدرب جديد للفريق", "", src("النادي يعلن تعيين مدرب جديد")).ok === true,
  "got=" + JSON.stringify(checkAppointmentRecency("تعيين مدرب جديد للفريق", "", src("النادي يعلن تعيين مدرب جديد"))));

// ---------- (6) NEW-C punctuation-attached duplicates ----------
check("C1 'نادي، النادي' (comma attached) flagged",
  (() => { const r = checkDuplicatedWords("وفد نادي، النادي الأفريقي التونسي", ""); return !r.ok && r.bad.includes("dup:نادي"); })(),
  "got=" + JSON.stringify(checkDuplicatedWords("وفد نادي، النادي الأفريقي التونسي", "")));
check("C2 'النادي، النادي' (comma attached) flagged",
  (() => { const r = checkDuplicatedWords("وصل النادي، النادي إلى الملعب", ""); return !r.ok && r.bad.includes("dup:النادي"); })(),
  "got=" + JSON.stringify(checkDuplicatedWords("وصل النادي، النادي إلى الملعب", "")));
check("C3 'النادي؟ النادي' (question mark attached) flagged",
  (() => { const r = checkDuplicatedWords("هل فاز النادي؟ النادي فاز", ""); return !r.ok && r.bad.includes("dup:النادي"); })(),
  "got=" + JSON.stringify(checkDuplicatedWords("هل فاز النادي؟ النادي فاز", "")));
check("C4 control: plain 'نادي النادي' still flagged",
  (() => { const r = checkDuplicatedWords("وفد نادي النادي الأفريقي", ""); return !r.ok && r.bad.includes("dup:نادي"); })(),
  "got=" + JSON.stringify(checkDuplicatedWords("وفد نادي النادي", "")));
check("C5 control: clean text passes, 'جدا جدا' allowlisted",
  checkDuplicatedWords("وفد النادي الأفريقي التونسي وصل", "").ok === true &&
  checkDuplicatedWords("سريع جدا جدا", "").ok === true,
  "got=" + JSON.stringify(checkDuplicatedWords("وفد النادي الأفريقي التونسي وصل", "")));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
