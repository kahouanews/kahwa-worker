// test-fix-w04-w28-f04-compound-2026-12-01.mjs — Round-3 w04 regression tests.
// Brief: trio-briefs/kahwa-worker-w28-F04.md, compound-tens half ONLY.
// The masculine 16-19 half was already fixed via merged PR #129; this file
// covers the compound tens ordinals (21-29, 31-39, ...) that truncated to
// the unit minute ("الخامسة والعشرون" -> 5, "الحادية والعشرون" -> []).
// Fix: in extractDraftMinutes, fold compound ordinals to digits BEFORE
// re1/re2, anchored to a minute context only (الدقيقة / بعد (مرور)).
// Every compound case has a STRICT refusal control: a vacuous pass
// (nothing extracted) also returns ok:true, so the positive check alone
// cannot prove extraction — the refusal vs the unit-minute source does.
// Run: node test-fix-w04-w28-f04-compound-2026-12-01.mjs
import { checkMatchMinute } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const src = (title, description = "") => ({ title, description, sourceName: "Wire" });
const refusedAs = (draft, title, n) => {
  const r = checkMatchMinute(draft, "", src(title));
  return !r.ok && r.bad.includes("minute:" + n);
};

// ---------- Feminine compounds (re2: الدقيقة ...) ----------
check("F21a 'الحادية والعشرون' grounds minute 21",
  checkMatchMinute("سجل في الدقيقة الحادية والعشرون", "", src("goal in the 21st minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة الحادية والعشرون", "", src("goal in the 21st minute"))));
check("F21b 'الحادية والعشرون' refused vs a 1st-minute source (minute:21, not 1, not vacuous)",
  refusedAs("سجل في الدقيقة الحادية والعشرون", "goal in the 1st minute", 21),
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة الحادية والعشرون", "", src("goal in the 1st minute"))));
check("F25a 'الخامسة والعشرون' grounds minute 25",
  checkMatchMinute("سجل في الدقيقة الخامسة والعشرون", "", src("goal in the 25th minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة الخامسة والعشرون", "", src("goal in the 25th minute"))));
check("F25b 'الخامسة والعشرون' refused vs a 5th-minute source (minute:25, not 5)",
  refusedAs("سجل في الدقيقة الخامسة والعشرون", "goal in the 5th minute", 25),
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة الخامسة والعشرون", "", src("goal in the 5th minute"))));
check("F32a 'الثانية والثلاثون' grounds minute 32",
  checkMatchMinute("سجل في الدقيقة الثانية والثلاثون", "", src("goal in the 32nd minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة الثانية والثلاثون", "", src("goal in the 32nd minute"))));
check("F32b 'الثانية والثلاثون' refused vs a 2nd-minute source (minute:32, not 2)",
  refusedAs("سجل في الدقيقة الثانية والثلاثون", "goal in the 2nd minute", 32),
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة الثانية والثلاثون", "", src("goal in the 2nd minute"))));
check("F49a 'التاسعة والأربعون' grounds minute 49",
  checkMatchMinute("سجل في الدقيقة التاسعة والأربعون", "", src("goal in the 49th minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة التاسعة والأربعون", "", src("goal in the 49th minute"))));
check("F49b 'التاسعة والأربعون' refused vs a 9th-minute source (minute:49, not 9)",
  refusedAs("سجل في الدقيقة التاسعة والأربعون", "goal in the 9th minute", 49),
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة التاسعة والأربعون", "", src("goal in the 9th minute"))));
// Oblique (-ين) case form, the common press form after في: "في الدقيقة الخامسة والعشرين"
check("F25c oblique 'الخامسة والعشرين' grounds minute 25",
  checkMatchMinute("سجل في الدقيقة الخامسة والعشرين", "", src("goal in the 25th minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة الخامسة والعشرين", "", src("goal in the 25th minute"))));
check("F25d oblique 'الخامسة والعشرين' refused vs a 5th-minute source (minute:25)",
  refusedAs("سجل في الدقيقة الخامسة والعشرين", "goal in the 5th minute", 25),
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة الخامسة والعشرين", "", src("goal in the 5th minute"))));

// ---------- Masculine compounds ----------
check("M21a 'الحادي والعشرون' grounds minute 21",
  checkMatchMinute("سجل في الدقيقة الحادي والعشرون", "", src("goal in the 21st minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة الحادي والعشرون", "", src("goal in the 21st minute"))));
check("M21b 'الحادي والعشرون' refused vs a 1st-minute source (minute:21, not vacuous)",
  refusedAs("سجل في الدقيقة الحادي والعشرون", "goal in the 1st minute", 21),
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة الحادي والعشرون", "", src("goal in the 1st minute"))));
check("M27a 'السابع والعشرون' grounds minute 27",
  checkMatchMinute("سجل في الدقيقة السابع والعشرون", "", src("goal in the 27th minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة السابع والعشرون", "", src("goal in the 27th minute"))));
check("M27b 'السابع والعشرون' refused vs a 7th-minute source (minute:27, not 7)",
  refusedAs("سجل في الدقيقة السابع والعشرون", "goal in the 7th minute", 27),
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة السابع والعشرون", "", src("goal in the 7th minute"))));
check("M38a 'الثامن والثلاثون' grounds minute 38",
  checkMatchMinute("سجل في الدقيقة الثامن والثلاثون", "", src("goal in the 38th minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة الثامن والثلاثون", "", src("goal in the 38th minute"))));
check("M38b 'الثامن والثلاثون' refused vs an 8th-minute source (minute:38, not 8)",
  refusedAs("سجل في الدقيقة الثامن والثلاثون", "goal in the 8th minute", 38),
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة الثامن والثلاثون", "", src("goal in the 8th minute"))));
check("M99a 'التاسع والتسعون' grounds minute 99",
  checkMatchMinute("سجل في الدقيقة التاسع والتسعون", "", src("goal in the 99th minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة التاسع والتسعون", "", src("goal in the 99th minute"))));

// ---------- re1 shape: بعد (مرور) ... دقيقة ----------
check("R25a 'بعد الخامسة والعشرون دقيقة' grounds minute 25",
  checkMatchMinute("سجل بعد الخامسة والعشرون دقيقة", "", src("goal in the 25th minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل بعد الخامسة والعشرون دقيقة", "", src("goal in the 25th minute"))));
check("R25b 'بعد الخامسة والعشرون دقيقة' refused vs a 5th-minute source (minute:25, not vacuous)",
  refusedAs("سجل بعد الخامسة والعشرون دقيقة", "goal in the 5th minute", 25),
  "got=" + JSON.stringify(checkMatchMinute("سجل بعد الخامسة والعشرون دقيقة", "", src("goal in the 5th minute"))));
check("R21a 'بعد مرور الحادي والعشرون دقيقة' grounds minute 21",
  checkMatchMinute("سجل بعد مرور الحادي والعشرون دقيقة", "", src("goal in the 21st minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل بعد مرور الحادي والعشرون دقيقة", "", src("goal in the 21st minute"))));

// ---------- Source side: an Arabic-word compound in the source grounds a digit draft ----------
check("S25a digit draft 25 grounded by an Arabic compound source ('الدقيقة الخامسة والعشرون')",
  checkMatchMinute("سجل في الدقيقة 25", "", src("سجل في الدقيقة الخامسة والعشرون")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة 25", "", src("سجل في الدقيقة الخامسة والعشرون"))));

// ---------- Minute-context anchor: no fold outside الدقيقة / بعد ----------
// "الجولة الخامسة والعشرون" must NOT become a minute: no minute is
// extracted, so checkMatchMinute passes vacuously even vs a 5th-minute source.
check("G1 'الجولة الخامسة والعشرون' is not a minute (vacuous pass vs a 5th-minute source)",
  checkMatchMinute("انتهت الجولة الخامسة والعشرون بفوز الفريق", "", src("goal in the 5th minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("انتهت الجولة الخامسة والعشرون بفوز الفريق", "", src("goal in the 5th minute"))));

// ---------- Controls: already-fixed half + existing behaviour ----------
check("K1 control: masculine 16 still grounds minute 16 (#129 half)",
  checkMatchMinute("سجل في الدقيقة السادس عشر", "", src("goal in the 16th minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة السادس عشر", "", src("goal in the 16th minute"))));
check("K2 control: feminine 15 still grounds minute 15",
  checkMatchMinute("سجل في الدقيقة الخامسة عشرة", "", src("goal in the 15th minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة الخامسة عشرة", "", src("goal in the 15th minute"))));
check("K3 control: round tens 'العشرون' still grounds minute 20",
  checkMatchMinute("سجل في الدقيقة العشرون", "", src("goal in the 20th minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة العشرون", "", src("goal in the 20th minute"))));
check("K4 control: digit 25 still grounds minute 25",
  checkMatchMinute("سجل في الدقيقة 25", "", src("goal in the 25th minute")).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("سجل في الدقيقة 25", "", src("goal in the 25th minute"))));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
