  const src = cleanText(item?.title || "") + "\n" + slotSourceText(item || {});
  const text = (headline || "") + "\n" + (body || "");
  const clauses = text.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  const sentences = String(src || "").split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const cl of clauses) {
    const claims = [];
    for (const bm of bareMonthsIn(cl)) claims.push({ month: bm.month, day: null });
    for (const dm of dateMentionsIn(cl)) if (dm.month !== null) claims.push({ month: dm.month, day: dm.day });
    if (!claims.length) continue;
    const clTeams = arTeamPositions(cl).map((t) => t.id);
    for (const dc of claims) {
      for (const sent of sentences) {
        if (!sourceSentenceLinks(sent, cl, clTeams)) continue;
        const sDates = [
          ...enDatesIn(sent),
          ...dateMentionsIn(sent).filter((d) => d.month !== null).map((d) => ({ day: d.day, month: d.month })),
          ...bareMonthsIn(sent).map((b) => ({ day: null, month: b.month })),
        ];
        if (!sDates.length) continue;
        if (!sDates.some((d) => d.month === dc.month)) return { ok: false, bad: [`event-date:${dc.month}vs${sDates.map((d) => d.month).join(",")}`] };
        if (dc.day !== null) {
          const sameMonth = sDates.filter((d) => d.month === dc.month && d.day !== null);
          if (sameMonth.length && !sameMonth.some((d) => d.day === dc.day)) return { ok: false, bad: [`event-date:${dc.day}/${dc.month}vs${sameMonth.map((d) => d.day).join(",")}/${dc.month}`] };
        }
      }
    }
  }
  return { ok: true };
}
// 2026-11-29 (audit Pass C, N1) — BACKGROUND-FACT DATE guard.
// Strand Larsen post 122115205131518080 (28 Nov): "جاء ذلك بعد تشخيص
// إصابة والده أتل فيستر بمرض مميت في نوفمبر الجاري" — the diagnosis
// was in the SPRING (VG/Halden Arbeiderblad, Sep 2026); November is
// when the campaign + Guardian interview happened, not the diagnosis.
// Every gate passed it by design: checkBareMonths only checks the
// publication month; checkEventDate fails open on non-match stories
// (linking needs a scoreline or team names; this clause has neither);
// checkSlotFacts only sees day+month. There was NO per-fact date
// check for non-match background facts anywhere in the writer path.
// Convergent trio design (Opus 5.5 + Fable 5.2 + GPT-6.2 Astra,
// audit-passC-comparison.md): Fable's checkFactDate shape (blanket
// marker rule on BACKGROUND clauses) + GPT-6.2's enDateClaim
// relative-date resolution + Opus's closed-class discipline
// (fail-closed ONLY inside the BG class, fail-open elsewhere).
// Clause classification: BACKGROUND iff no team positions + no
// scoreline + (a BG connective OR a BG noun hit). News-event clauses
// keep today's checkBareMonths behaviour untouched, so the 4 correct
// November uses of 28 Nov survive. Noun table = UNION of the three
// models. Name skeleton: recall-only booster — it can only ADD a
// contradiction, it NEVER licenses a month (Fable: "never as the pass
// condition"). Seasons never license, only contradict.
// Verdicts: source dates the fact in the claimed month -> pass;
// different month/season -> fact_month_contradicted (hard fail, no
// repair retry); source dates nothing / "this year" only ->
// fact_month_unsupported -> REPAIR by deleting the month marker, the
// post ships stripped (stripFactDateUnsupported). Pure — wired into
// checkWriterMeaning right after checkEventDate, so the Sports ladder
// (first draft + repair), the News/Haya single-call path and breaking
// all get it.
const BG_FACT_NOUNS = [
  // Opus closed class
  { ar: ["تشخيص", "شخص"], en: ["diagnos", "terminal"] },
  { ar: ["مرض", "مصاب"], en: ["illness", "disease", "cancer"] },
  { ar: ["تعيين", "عين"], en: ["appoint", "named", "named as"] },
  { ar: ["إقالة", "استقالة"], en: ["sack", "dismiss", "fired", "resign"] },
  { ar: ["تولى تدريب"], en: ["took charge", "appoint"] },
  { ar: ["عملية جراحية", "جراحة", "خضع لجراحة", "عملية"], en: ["surgery", "operation", "operated"] },
  { ar: ["اعتزال", "تقاعد"], en: ["retir"] },
  { ar: ["تجديد عقد", "مدد عقده", "تمديد عقد", "عقد"], en: ["renew", "contract extension", "new contract", "contract"] },
  { ar: ["إيقاف", "عقوبة", "حكم قضائي"], en: ["ban", "suspend", "sentenc", "court"] },
  // GPT-6.2 12 keys (beyond Opus): award / transfer / injury / death / birth / marriage
  { ar: ["جائزة", "تكريم"], en: ["award", "honour", "honor", "won the"] },
  { ar: ["انتقال", "انضم"], en: ["transfer", "signed", "signing", "joined", "joins"] },
  { ar: ["إصابة"], en: ["injur"] },
  { ar: ["وفاة", "توفي", "رحل عن"], en: ["died", "death", "passed away"] },
  { ar: ["ولادة", "ولد"], en: ["born", "birth"] },
  { ar: ["زواج", "تزوج"], en: ["marri", "wedding"] },
];
const BG_CONNECTIVES = ["جاء ذلك بعد", "وكان قد", "كان قد", "سبق أن", "إثر", "بعدما كان", "في وقت سابق", "في أعقاب", "بعدما", "وذلك بعد", "منذ"];
const BG_NEWS_EVENT_NOUNS = ["مباراة", "هدف", "فوز", "فاز", "خسارة", "خسر", "هزيمة", "تعادل", "انتقال", "صفقة", "حملة", "مقابلة", "تصريح", "إعلان", "مؤتمر", "سجل", "أحرز", "تقدم"];
const SEASON_MONTHS = { spring: [3, 4, 5], summer: [6, 7, 8], autumn: [9, 10, 11], fall: [9, 10, 11], winter: [12, 1, 2] };
function enSeasonsIn(s) {
  // -> [{word, months}] for "in the spring" / "this fall" / "last winter".
  // A bare verb ("fall to defeat") must not read as a season, so a
  // determiner (in the / this / last) is required. Never a licence,
  // only a contradiction (see checkFactDate).
  const low = String(s || "").toLowerCase();
  const out = [];
  for (const [w, months] of Object.entries(SEASON_MONTHS)) {
    if (new RegExp(`\\b(?:in the|this|last)\\s+${w}\\b`).test(low)) out.push({ word: w, months });
  }
  return out;
}
function enDateClaim(sent, pubDate) {
  // GPT-6.2's enDateClaim: wraps/extends enDatesIn (:2800, whose
  // signature is kept for checkEventDate) with numeric/ISO dates and
  // relative-date resolution against the SOURCE pubDate.
  // -> { kind, months:Set, contradictsYear } where kind is
  // "date" (explicit month/day or numeric/ISO) | "relative" ("last
  // month"/"this month"/"today"/"last night"/"on Friday"/"this week")
  // | "season" | "year" ("this year"/"last year"/"in 2026": no month)
  // | "none". A year that differs from the pub year contradicts the
  // claim even when the month matches ("November 2025" is not "this
  // November").
  const s = String(sent || "");
  const months = new Set();
  for (const d of enDatesIn(s)) months.add(d.month);
  const iso = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (iso) months.add(+iso[2]);
  const dmy = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(s);
  if (dmy) months.add(+dmy[2]);
  const pubMs = Date.parse(pubDate || "");
  const pubYear = Number.isNaN(pubMs) ? null : new Date(pubMs).getUTCFullYear();
  const yearM = /\b(?:19|20)\d{2}\b/.exec(s);
  if (months.size) {
    if (yearM && pubYear !== null && +yearM[0] !== pubYear) return { kind: "date", months: new Set(), contradictsYear: true };
    return { kind: "date", months, contradictsYear: false };
  }
  const low = s.toLowerCase();
  if (!Number.isNaN(pubMs)) {
    const pub = new Date(pubMs);
    const pubMonth = pub.getUTCMonth() + 1;
    if (/\bthis month\b/.test(low)) months.add(pubMonth);
    else if (/\blast month\b/.test(low)) months.add(pubMonth === 1 ? 12 : pubMonth - 1);
    if (/\btoday\b/.test(low)) months.add(pubMonth);
    if (/\blast night\b/.test(low)) months.add(new Date(pubMs - 86400000).getUTCMonth() + 1);
    if (/\bthis week\b/.test(low)) months.add(pubMonth);
    const wdM = /\bon (sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(low);
    if (wdM) {
      const wd = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 }[wdM[1]];
      const back = (pub.getUTCDay() - wd + 7) % 7;
      months.add(new Date(pubMs - back * 86400000).getUTCMonth() + 1);
    }
    if (months.size) return { kind: "relative", months, contradictsYear: false };
    if (/\bearlier this year\b/.test(low)) {
      const range = new Set();
      for (let i = 1; i < pubMonth; i++) range.add(i);
      return { kind: "season", months: range, contradictsYear: false };
    }
  }
  const seasons = enSeasonsIn(s);
  if (seasons.length) {
    const all = new Set();
    for (const sn of seasons) for (const mm of sn.months) all.add(mm);
    return { kind: "season", months: all, contradictsYear: false };
  }
  if (/\bthis year\b|\blast year\b|\bin (?:19|20)\d{2}\b/.test(low)) return { kind: "year", months: new Set(), contradictsYear: false };
  return { kind: "none", months: new Set(), contradictsYear: false };
}
function bgNounsIn(clause) {
  // -> BG_FACT_NOUNS entries whose AR key occurs in the clause
  // (tashkeel/hamza-normalised). Substring guards: bare "شخص" must
  // not be "شخصية" (personality); bare "عقد" must not be "معقد"
  // (complicated) / "تعقد" (is held) / "انعقد" (convened); bare
  // "عين" must not be "عينه" (his eye) / "العين" (the eye, Al Ain).
  const norm = normTemporalAr(clause);
  const out = [];
  for (const n of BG_FACT_NOUNS) {
    let hit = false;
    for (const key of n.ar) {
      const k = normTemporalAr(key);
      let idx = norm.indexOf(k);
      while (idx !== -1) {
        if (k === "شخص" && norm.slice(idx, idx + 5) === "شخصية") { idx = norm.indexOf(k, idx + 1); continue; }
        if (k === "عقد" && idx > 0 && "متن".includes(norm[idx - 1])) { idx = norm.indexOf(k, idx + 1); continue; }