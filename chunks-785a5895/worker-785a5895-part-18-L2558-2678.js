  if (r === "fixture-pairing") return "C"; // 2026-11-25: named pairing is no real fixture that day — re-pick, never repair
  if (r === "result-no-score") return "C"; // 2026-11-26: result framed with no score ("بنتيجة غير معروفة") — re-pick, never repair
  if (r === "result-stale-event") return "C"; // 2026-11-26: finished match from an earlier day as fresh news — re-pick, never repair
  if (r === "appointment-unverified") return "C"; // 2026-11-26: "new" staff/appointment with no announcement in the source — re-pick, never repair
  if (r === "award-nameless") return "C"; // 2026-11-27 (audit E5): award post naming nobody — re-pick, never repair (the repair preserves wording literally)
  if (r === "award-count") return "C"; // 2026-11-27 (audit E5): claimed XI player count != named players — re-pick, never repair
  if (r === "award-unlabelled") return "C"; // 2026-11-27 (audit E5): XI post with no list label (UEFA/365) — re-pick, never repair
  if (r === "award-list-mix") return "C"; // 2026-11-27 (audit E5): XI attributed to the wrong list — re-pick, never repair
  if (r === "renewal-nameless") return "C"; // 2026-11-28 (audit F7): renewal post naming nobody — re-pick, never repair (the repair preserves wording literally)
  if (r === "appointment-nameless") return "C"; // 2026-11-28 (audit F7): appointment post naming nobody — re-pick, never repair
  if (r === "name-spelling") return "C"; // 2026-11-28 (audit F6): wrong spelling of a canonical name — re-pick, never repair
  if (r === "award-xi-mismatch") return "C"; // 2026-11-28 (audit F5): draft XI != the single source XI (omission/addition — a blend) — re-pick, never repair
  if (r === "award-toprated") return "C"; // 2026-11-28 (audit F5): top-rated claim with no source, wrong value, or a tie presented as sole-top — re-pick, never repair
  if (r === "causal-reversed") return "C"; // 2026-11-28 (audit F4): causal claim reversed vs the source ("reduced to 7 due to injuries" for a team that STARTED with 7) — re-pick, never repair
  if (r === "causal-unsupported") return "C"; // 2026-11-28 (audit F4): concrete cause the source never states — re-pick, never repair
  if (r === "result-direction") return "C"; // 2026-11-28 (audit F1): inverted scoreline (winner/loser flipped) — re-pick, never repair
  if (r === "event-date") return "C"; // 2026-11-28 (audit F3): event dated to the wrong month — re-pick, never repair
  if (r === "transfer-window") return "C"; // 2026-11-28 (audit F2): transfer dated to the wrong window — re-pick, never repair
  if (r === "fact-date") return "C"; // 2026-11-29 (audit Pass C N1): source dates the background fact to a different month/season — hard fail, re-pick, never repair
  if (r === "fact-date-unsupported") return "B"; // 2026-11-29 (audit Pass C N1): source dates nothing — the ladder strips the marker deterministically first (stripFactDateUnsupported); B is the fallback so an LLM repair leg can still try when the strip could not run
  if (r === "womens-qualifier") return "C"; // 2026-11-25: women's story without "للسيدات" — re-pick, never repair
  if (r === "stale-current-scores") return "C"; // 2026-11-25: "current results" from a >15-min-old source — re-pick, never repair
  if (r === "headline-body-current") return "C"; // 2026-11-25: headline promises the present, body is history only — re-pick, never repair
  if (r === "result_inverted") return "C"; // 2026-11-29 (Man City audit): claimed winner != real winner — re-pick, never repair
  if (r === "result_score_mismatch") return "C"; // 2026-11-29 (Man City audit): claimed scoreline != the fixture's scoreline — re-pick, never repair
  if (r === "result_month_mismatch") return "C"; // 2026-11-29 (Man City audit): claimed month/day != the fixture's date — re-pick, never repair
  if (r === "form_count_mismatch") return "C"; // 2026-11-29 (Man City audit): claimed W/D/L count != the last N — re-pick, never repair
  if (r === "manager_unverified") return "C"; // 2026-11-29 (Man City audit): verified manager paired with the wrong club — re-pick, never repair
  if (r === "result_unresolved") return "C"; // 2026-11-29 (Man City audit): result/form claim with no locatable fixture — re-pick, never repair
  if (r === "result_nodata") return "C"; // 2026-11-29 (Man City audit): both schedule legs down, claim unverifiable — re-pick, never repair
  if (r === "unparsed_result_claim") return "C"; // 2026-11-29 (Man City audit): result verb next to an unparseable number — re-pick, never repair
  return "C";
}

// 2026-11-23 (sports audit) — deterministic fact check for slot LLM
// output. The Arabic gate grades language only; it never checked whether
// the numbers/dates the model wrote are in the source at all, so four
// Sports posts invented facts (Man Utd "بثلاثة أهداف" for a 4-0,
// "الرابع من الشهر" for 22 Nov, "Amelia Shaw 12'" for Khadija Shaw 10',
// 1 Nov for a 22 Nov match). Every number/date in the LLM output must
// appear in the source (title + full description). Pure function.
// - Digits: Arabic-Indic (٠-٩) and Eastern Arabic-Indic (۰-۹) normalised
//   to Western on both sides; thousand commas stripped.
// - Number words on both sides: Arabic in the output, English in the
//   source ("four" -> 4, "tenth" -> 10), cardinals and ordinals.
// - Scores are checked as PAIRS ("4-0" must appear as 4-0 in the source,
//   separators normalised) so a hallucinated 2-1 cannot hide behind the
//   small-number exemption.
// - Dates: a day+month ("22 نوفمبر") or an ordinal+"من الشهر" ("الرابع
//   من الشهر الجاري") must match the item's publish date (that day or
//   the day before — a match played yesterday is reported today).
// - Exempt: 0-2 (too generic — "هدفان", "فريقان"), years 1900-2099.
// - Names are NOT checked deterministically (Arabic vs English source
//   needs transliteration) — the invented minute/score/date is what this
//   catches. Known limit: a number that appears ANYWHERE in the source
//   passes even in a different sense ("lost by three goals" passes if
//   the snippet contains a "3-0" — the margin sense is not checked).
//   2026-11-28 (audit F1): the direction half of this limit is now
//   covered by checkResultDirection in checkWriterMeaning (the
//   draft's winner, read off the result verb, is verified against
//   the winner stated in the source); the number-presence check
//   itself is unchanged.
//   A fail is Grade C in the ladder: re-pick, never repair (the repair
//   prompt keeps numbers literally, so it would preserve the invention).
//   2026-11-28 (audit F4): the "appears ANYWHERE" rule above let a
//   MINUTE hide behind a different sense of the same number ("بعد 15
//   دقيقة" passed because the source contains "Round 15"). Minute
//   claims are now sense-checked separately by checkMatchMinute below:
//   a draft minute must appear in the source in a minute context
//   ("14th minute", "after 14 minutes", "الدقيقة 14"), never just as
//   a round number. Other numbers keep the anywhere rule (documented
//   residual: a margin can still hide behind a score).
const AR_WORD_NUMS = {
  "واحد": 1, "واحدة": 1, "اثنان": 2, "اثنين": 2, "اثنتان": 2,
  "ثلاثة": 3, "ثلاث": 3, "أربعة": 4, "أربع": 4, "خمسة": 5, "خمس": 5,
  "ستة": 6, "ست": 6, "سبعة": 7, "سبع": 7, "ثمانية": 8, "ثمان": 8,
  "تسعة": 9, "تسع": 9, "عشرة": 10, "عشر": 10,
  "أحد عشر": 11, "اثنا عشر": 12, "ثلاثة عشر": 13, "أربعة عشر": 14, "خمسة عشر": 15,
  "عشرون": 20, "ثلاثون": 30, "أربعون": 40, "خمسون": 50, "ستون": 60,
  "سبعون": 70, "ثمانون": 80, "تسعون": 90, "مئة": 100, "مائة": 100,
  // Sports -ية forms: "فاز برباعية" = won 4-0, "خسر بثلاثية" = lost by 3.
  "ثنائية": 2, "ثلاثية": 3, "رباعية": 4, "خماسية": 5, "سداسية": 6,
  "سباعية": 7, "تساعية": 9, "عشارية": 10,
  "أول": 1, "ثاني": 2, "ثالث": 3, "رابع": 4, "خامس": 5, "سادس": 6,
  "سابع": 7, "ثامن": 8, "تاسع": 9, "عاشر": 10,
  "حادي عشر": 11, "ثاني عشر": 12, "ثالث عشر": 13, "رابع عشر": 14, "خامس عشر": 15,
};
const EN_WORD_NUMS = {
  "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
  "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13,
  "fourteen": 14, "fifteen": 15, "twenty": 20, "thirty": 30, "forty": 40,
  "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90,
  "hundred": 100,
  "first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5, "sixth": 6,
  "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10, "eleventh": 11,
  "twelfth": 12, "thirteenth": 13, "fourteenth": 14, "fifteenth": 15,
};
const AR_MONTHS = {
  "يناير": 1, "فبراير": 2, "مارس": 3, "أبريل": 4, "مايو": 5, "يونيو": 6,
  "يوليو": 7, "أغسطس": 8, "سبتمبر": 9, "أكتوبر": 10, "نوفمبر": 11, "ديسمبر": 12,
};
function normDigitsStr(t) {
  const ar = "٠١٢٣٤٥٦٧٨٩", fa = "۰۱۲۳۴۵۶۷۸۹";
  return String(t || "")
    .replace(/[٠-٩]/g, (d) => String(ar.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(fa.indexOf(d)))
    .replace(/(\d),(\d)/g, "$1$2");
}
function stripArPrefix(w) {
  let s = w;
  if (s.startsWith("ال")) s = s.slice(2);
  if (/^[بوفلك]/.test(s) && s.length > 3) s = s.slice(1);
  return s;
}
function wordNumsIn(t) {
  // -> [{n, index}] numbers written as words (Arabic or English).
  const s = normDigitsStr(t);
  const out = [];
  const toks = [...s.matchAll(/[\p{L}]+/gu)].map((m) => ({ w: m[0], i: m.index }));
  for (let k = 0; k < toks.length; k++) {
    const w = stripArPrefix(toks[k].w);