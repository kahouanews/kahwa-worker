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
    if (AR_WORD_NUMS[w] !== undefined) { out.push({ n: AR_WORD_NUMS[w], i: toks[k].i }); continue; }
    const lw = toks[k].w.toLowerCase();
    if (EN_WORD_NUMS[lw] !== undefined) { out.push({ n: EN_WORD_NUMS[lw], i: toks[k].i }); continue; }
    if (k + 1 < toks.length) {
      const bi = stripArPrefix(toks[k].w) + " " + stripArPrefix(toks[k + 1].w);
      if (AR_WORD_NUMS[bi] !== undefined) out.push({ n: AR_WORD_NUMS[bi], i: toks[k].i });
    }
  }
  return out;
}
function allNumsIn(t) {
  // -> Set of every number present (digits + words).
  const s = normDigitsStr(t);
  const out = new Set();
  for (const m of s.matchAll(/\d+/g)) out.add(+m[0]);
  for (const w of wordNumsIn(s)) out.add(w.n);
  return out;
}
function scorePairsIn(t) {
  // -> [{a, b, start, end}] for "X-Y" / "X:Y" / "X–Y", skipping year
  // ranges and pairs followed by a month name (date ranges).
  const s = normDigitsStr(t);
  const out = [];
  const re = /(\d+)\s*[-–—:]\s*(\d+)/g;
  let m;
  while ((m = re.exec(s))) {
    const a = +m[1], b = +m[2];
    if (a >= 1000 && b >= 1000) continue;
    const tail = s.slice(m.index + m[0].length, m.index + m[0].length + 14).trimStart();
    if (Object.keys(AR_MONTHS).some((mo) => tail.startsWith(mo))) continue;
    out.push({ a, b, start: m.index, end: m.index + m[0].length });
  }
  return out;
}
function dateMentionsIn(t) {
  // -> [{day, month|null, start, end}] for "22 نوفمبر", "الأول من
  // نوفمبر" and "الرابع من الشهر (الجاري)". Ordinal keys are stored
  // without ال; match the longest first so "حادي عشر" wins over "حادي".
  const s = normDigitsStr(t);
  const out = [];
  const months = Object.keys(AR_MONTHS).join("|");
  let m;
  const re1 = new RegExp(`(\\d{1,2})\\s+(?:من\\s+)?(${months})`, "g");
  while ((m = re1.exec(s))) out.push({ day: +m[1], month: AR_MONTHS[m[2]], start: m.index, end: m.index + m[0].length });
  const ords = Object.keys(AR_WORD_NUMS).sort((a, b) => b.length - a.length).join("|");
  const re2 = new RegExp(`(?:ال)?(${ords})\\s+(?:من\\s+)?الشهر(?:\\s+الجاري)?`, "g");
  while ((m = re2.exec(s))) out.push({ day: AR_WORD_NUMS[m[1]], month: null, start: m.index, end: m.index + m[0].length });
  const re3 = new RegExp(`(?:ال)?(${ords})\\s+(?:من\\s+)?(${months})`, "g");
  while ((m = re3.exec(s))) out.push({ day: AR_WORD_NUMS[m[1]], month: AR_MONTHS[m[2]], start: m.index, end: m.index + m[0].length });
  return out;
}
// Bare-month mentions (fix 2026-11-25, Sports post 122114317233518080):
// Ronaldinho "لعب مع رافينا في سبتمبر الماضي" — WRONG. Ravenna–Forlì
// was Sunday 15 Nov 2026 (2-0, 45 min); September 2015 was his last
// match BEFORE the return. dateMentionsIn only sees day+month ("22
// نوفمبر"), so a BARE month was invisible to the pubDate check — and
// the prompt rule "mention only dates literally in the source" blessed
// the wrong month, since "September" IS literally in the source (the
// 2015 match). Rule, MARKER-CARRYING mentions only: "الماضي"/
// "الماضية" must equal the month before publication; "الجاري"/
// "الحالي" (and their feminine forms) must equal the publication
// month. Year-qualified ("سبتمبر 2015") is an explicit historical
// reference — exempt. "الشهر الماضي" with no name is already
// consistent — nothing to check. Missing/unparseable pubDate → pass
// (fail-open, like the existing date check). "منذ <month>" is exempt:
// it anchors a span starting in that month, not a point in it.
// NARROWED FROM THE FIRST DRAFT (25 Nov, before shipping): a bare
// month with NO marker is fail-open, NOT checked against the pub
// month — the no-marker reading is genuinely ambiguous and two live
// fixtures prove it: the PR #72 GOOD text "سحب الكاف اللقب في مارس"
// (March 2026, published 24 Nov 2026) and the Diallo post "المقررة
// في شهر مارس" (the March 2027 FIFA election, published 24 Nov 2026).
// Enforcing pub-month on unmarked months would re-pick both good
// posts. A writer that wants an unmarked bare month checked must add
// a marker, a year, or a day ("في مارس 2026", "في 15 مارس").
const normTemporalAr = (s) => String(s || "").replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي");
function bareMonthsIn(t) {
  // -> [{month, name, start, end, past}] for a month name with no day
  // number and no year nearby AND a temporal marker (الماضي/الجاري/
  // الحالي…). Hamza-normalised so "ابريل" matches "أبريل"; tashkeel
  // stripped. Day-qualified ("15 سبتمبر", "15 من سبتمبر") is
  // dateMentionsIn's territory — skipped here.
  const s = normTemporalAr(t);
  const names = Object.keys(AR_MONTHS).map((n) => normTemporalAr(n));
  const byName = new Map(names.map((n, i) => [n, AR_MONTHS[Object.keys(AR_MONTHS)[i]]]));
  const re = new RegExp(`(?<![\\p{L}])(${names.join("|")})(?![\\p{L}])`, "gu");
  const out = [];
  let m;
  while ((m = re.exec(s))) {
    const name = m[1], start = m.index, end = m.index + m[0].length;
    const before = s.slice(Math.max(0, start - 10), start);
    if (/\d{1,2}\s+(من\s+)?$/.test(before)) continue; // day-qualified
    if (/منذ\s*$/.test(before)) continue; // span start, not a point
    const after = s.slice(end, end + 20);
    if (/\b(19|20)\d{2}\b/.test(after)) continue; // year-qualified
    const marker = after.match(/الماضي|الماضية|الجاري|الجارية|الحالي|الحالية|المقبل|القادم/);
    if (!marker) continue; // no temporal marker — genuinely ambiguous (March 2026 strip / March 2027 election), fail open
    if (/المقبل|القادم/.test(marker[0])) continue; // future month — fail open
    out.push({ month: byName.get(name), name, start, end, past: /الماضي|الماضية/.test(marker[0]) });
  }
  return out;
}
function checkBareMonths(headline, body, item) {
  const pub = Date.parse(item?.pubDate || "");
  if (Number.isNaN(pub)) return { ok: true };
  const d = new Date(pub);
  const cur = d.getUTCMonth() + 1, prev = cur === 1 ? 12 : cur - 1;
  const bad = [];
  for (const bm of bareMonthsIn((headline || "") + " " + (body || ""))) {
    if (bm.month !== (bm.past ? prev : cur)) bad.push(`bare-month:${bm.month}`);
  }
  return bad.length === 0 ? { ok: true } : { ok: false, bad: [...new Set(bad)] };
}
// 2026-11-28 (audit F2+F3) — EVENT-DATE guard. checkBareMonths and
// the date check in checkSlotFacts anchor every month to the
// ARTICLE's pubDate — so a November article recalling an October
// match ("في نوفمبر الجاري" for Como 4-1 Man Utd, 21 Oct 2026)
// passes every gate: the month is right for the article and wrong
// for the event. This guard anchors the draft's month to the EVENT
// date the SOURCE itself states: when a source sentence about the
// same event (same scoreline, or same teams + a result word) carries
// a date in a different month — or the same month but a different
// day, for a day+month draft claim — the draft's date is refused.
// A linked sentence only CONTRADICTS when none of its dates supports
// the draft month (a sentence may mention both the appointment month
// and the match month). Fail-open when the source states no date for
// the event: the feed snippet is all the worker ever sees, so an
// undated recall cannot be verified deterministically — the prompt
// now also forbids dating an event the source does not date. Pure —
// wired into checkWriterMeaning. Grade C (re-pick, never repair).
const EN_MONTHS = { january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8, september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12 };
function enDatesIn(t) {
  // -> [{day|null, month}] for "21 October 2026", "October 21, 2026",
  // "21 Oct", and bare "October" (day null).
  const out = [];
  const names = Object.keys(EN_MONTHS).sort((a, b) => b.length - a.length).join("|");
  const s = String(t || "");
  let m;
  const re1 = new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s+(${names})\\b`, "gi");
  while ((m = re1.exec(s))) out.push({ day: +m[1], month: EN_MONTHS[m[2].toLowerCase()], start: m.index, end: m.index + m[0].length });
  const re2 = new RegExp(`\\b(${names})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "gi");
  while ((m = re2.exec(s))) {
    if (out.some((d) => d.start === m.index)) continue;
    out.push({ day: +m[2], month: EN_MONTHS[m[1].toLowerCase()], start: m.index, end: m.index + m[0].length });
  }
  const re3 = new RegExp(`\\b(${names})\\b`, "gi");
  while ((m = re3.exec(s))) {
    if (out.some((d) => m.index >= d.start && m.index < d.end)) continue;
    out.push({ day: null, month: EN_MONTHS[m[1].toLowerCase()], start: m.index, end: m.index + m[0].length });
  }
  return out;
}
const SRC_RESULT_WORD_RE = /\b(?:beat|beats|defeated|won|lost|win|victory|draw|drew|scored|goal)\b|فاز|خسر|تعادل|انتهت|انتهى|سجل|هدف|فوز|هزيمة/i;
function sourceSentenceLinks(sentence, draftClause, draftTeamIds) {
  // Same scoreline, or same teams + a result word. The result-word
  // requirement keeps appointment sentences ("appointed in June")
  // from linking to a match claim about the same club.
  const sPairs = scorePairsIn(sentence), dPairs = scorePairsIn(draftClause);
  for (const sp of sPairs) for (const dp of dPairs) {
    if ((sp.a === dp.a && sp.b === dp.b) || (sp.a === dp.b && sp.b === dp.a)) return true;
  }
  if (!SRC_RESULT_WORD_RE.test(sentence)) return false;
  for (const id of draftTeamIds || []) {
    const other = (draftTeamIds || []).find((x) => x !== id);
    if (sentenceMentionsTeam(sentence, id, other)) return true;
  }
  return false;
}
function checkEventDate(headline, body, item) {
  const src = cleanText(item?.title || "") + "\n" + slotSourceText(item || {});
  const text = (headline || "") + "\n" + (body || "");
  const clauses = text.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  const sentences = String(src || "").split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const cl of clauses) {
    const claims = [];
    for (const bm of bareMonthsIn(cl)) claims.push({ month: bm.month, day: null });
    for (const dm of dateMentionsIn(cl)) if (dm.month !== null) claims.push({ month: dm.month, day: dm.day });