// the present in words outside the marker list fails and costs one
// re-pick — never a bad post. Grade C (re-pick, never repair).
const CURRENT_STATUS_WORDS = ["حاليا", "الان", "منذ", "اخر", "يلعب", "يجلس", "مستبعد", "مجمد", "يعاني", "يتدرب"];
const CURRENT_STATUS_PHRASES = ["هذا الموسم"];
function checkCurrentSituationCoverage(headline, body) {
  const h = normTemporalAr(headline || "");
  if (!/الحالية|وضعيته/.test(h)) return { ok: true };
  const text = normTemporalAr(body || "");
  if (CURRENT_STATUS_PHRASES.some((p) => text.includes(p))) return { ok: true };
  const words = text.split(/[^\u0600-\u06FF]+/).filter(Boolean).map(stripArPrefix);
  const hit = words.some((w) => CURRENT_STATUS_WORDS.some((m) => w === m || w.startsWith(m)));
  return hit ? { ok: true } : { ok: false, bad: ["headline-body-current"] };
}

// Technical-term grounding (fix 2026-11-25, Sports post 122114354751518080):
// Bellingham's 60' goal was a full VOLLEY (FotMob "stunning 60th-minute
// volley", Al Jazeera "flicked it up and then sliced a stunning volley");
// the post wrote "تسديدة نصف طائرة" (half-volley). Narrow check in the
// fact-check path, same pattern as AR_TYPO_DENY: "نصف طائرة" in the
// output must be grounded in the source ("half-volley"/"half volley"
// or Arabic "نصف طائرة"). A genuine half-volley story passes.
// Grade C (re-pick, never repair) via the fact-check path.
function checkTechnicalTermGrounding(headline, body, item) {
  const out = normTemporalAr((headline || "") + " " + (body || ""));
  if (!out.includes("نصف طائرة")) return { ok: true };
  const src = normTemporalAr((item?.title || "") + "\n" + slotSourceText(item || {})).toLowerCase();
  if (src.includes("half-volley") || src.includes("half volley") || src.includes("halfvolley") || src.includes("نصف طائرة")) return { ok: true };
  return { ok: false, bad: ["term:نصف-طائرة"] };
}

// --- Audit F4+F8 (28 Nov 2026, sports morning audit) -----------------
// F8 — the summariser over-specifies: Atlético's club statement says
// only "muscle injury in his right leg", the post wrote "إصابة في
// الفخذ" (thigh). F4 — the summariser reverses causality AND picks
// the minority minute: Karbalaa STARTED with 7 players (financial
// crisis); the injury cut them 7 -> 6; the post wrote "تقلص إلى 7
// لاعبين نتيجة الإصابات" and "بعد 15 دقيقة" for the 14th minute.
// Root cause, proven by reproduction on main ae1237e (both live
// drafts pass checkSlotFacts AND checkWriterMeaning): (a) no gate
// inspects RELATIONS between grounded facts — 7 and 15 both appear
// in the source (7 = "started with seven", 15 = "Round 15"), so the
// bag-of-numbers check passes a reversed causal claim; (b) the prompt
// rule "mention a number/date/name only if literally in the source"
// covers numbers/dates/names, NOT body parts or causal links; (c)
// "الفخذ" is not a number, so no numeric gate can ever see it.
// The three checks below close exactly those holes. All are pure
// functions; the body-part + minute checks run in checkSlotFacts
// (fact-check path: Grade C ladder, skip News/Haya, skip breaking)
// and the causality check runs in checkWriterMeaning (ladder +
// News/Haya + breaking via checkBreakingText).

// Body-part normalisation for this section: hamza + alef folded,
// ة -> ه, ى -> ي, tashkeel stripped (ص stays ص, so stems below are
// written with ص: "اصاب", not "اساب").
const bpNorm = (s) => String(s || "").replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
// Specific body parts the writer may name ONLY when the source names
// them (Arabic surface stem, English equivalents). DELIBERATELY
// EXCLUDED as too ambiguous: الظهر (also "noon"), القدم (also the
// verb "presented"), الرأس ("رأس الحربة" = the striker, not a head
// injury), الساق/الرجل (generic "leg" — a source "right leg" grounds
// them, so they are not over-specification). A term is checked only
// inside an injury clause (same clause carries إصابة/ألم/كسر/تمزق/
// التواء/جراحة/عملية/علاج/تعاف/غياب) — "ركبة" in a non-injury clause
// is fail-open.
const BODY_PARTS = [
  { key: "thigh", ar: ["فخذ"], en: ["thigh"] },
  { key: "knee", ar: ["ركب"], en: ["knee"] },
  { key: "ankle", ar: ["كاحل"], en: ["ankle"] },
  { key: "shoulder", ar: ["كتف"], en: ["shoulder"] },
  { key: "hamstring", ar: ["العضله الخلفيه", "عضله خلفيه"], en: ["hamstring"] },
  { key: "cruciate", ar: ["صليبي"], en: ["cruciate", "acl"] },
  { key: "wrist", ar: ["رسغ"], en: ["wrist"] },
  { key: "elbow", ar: ["مرفق"], en: ["elbow"] },
  { key: "arm", ar: ["ذراع"], en: ["arm"] },
];
const INJURY_MARKER_STEMS = ["اصاب", "اصيب", "مصاب", "الم", "كسر", "تمزق", "التواء", "جراح", "عملي", "علاج", "تعاف", "غياب"];
// Token-based, like causeTokenMatches: a 3-letter stem ("الم", "كسر")
// must match a whole token (or its ending — "انكسر", "تألم"), never a
// substring — "المقبلة"/"المباراة"/"المدرب" all contain "الم" and must
// NOT mark a clause as an injury clause.
function clauseHasInjuryMarker(clause) {
  const toks = [...String(clause || "").matchAll(/[\u0600-\u06FF]+/g)].map((m) => bpNorm(stripArPrefix(m[0])));
  for (const t of toks) {
    for (const stem of INJURY_MARKER_STEMS) {
      if (stem.length <= 3 ? (t === stem || t.endsWith(stem)) : t.startsWith(stem)) return true;
    }
  }
  return false;
}
function checkBodyPartGrounding(headline, body, item) {
  const draft = bpNorm((headline || "") + "\n" + (body || ""));
  const clauses = draft.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  if (!clauses.some((c) => clauseHasInjuryMarker(c))) return { ok: true };
  const srcAr = bpNorm((item?.title || "") + "\n" + slotSourceText(item || {}));
  const srcEn = ((item?.title || "") + " " + slotSourceText(item || {})).toLowerCase();
  const srcEnWords = new Set(srcEn.split(/[^a-z]+/).filter(Boolean));
  for (const cl of clauses) {
    if (!clauseHasInjuryMarker(cl)) continue;
    for (const part of BODY_PARTS) {
      if (!part.ar.some((stem) => cl.includes(stem))) continue;
      const groundedAr = part.ar.some((stem) => srcAr.includes(stem));
      const groundedEn = part.en.some((e) => srcEnWords.has(e));
      if (!groundedAr && !groundedEn) return { ok: false, bad: ["bodypart:" + part.key] };
    }
  }
  return { ok: true };
}

// Match-minute grounding. The bare number check in checkSlotFacts
// treats numbers as a bag: "بعد 15 دقيقة" passed because the source
// contains "Round 15". A minute claim ("بعد N دقيقة", "في الدقيقة N")
// must appear in the source IN A MINUTE CONTEXT: English "Nth
// minute" / "after N minutes" / "N minutes" / "N'" / word ordinals,
// Arabic "الدقيقة N" / "بعد N دقيقة" (digits or words, masculine and
// feminine ordinals — "الخامسة عشرة" was invisible to wordNumsIn).
// Fail-closed where the source states no minute at all: a minute the
// source never states is unverified precision. Known limits: a source
// stating the minute only as "Mbule (5)" (bare parenthesis, no ')
// does not ground "الدقيقة 5"; "بعد 15 دقيقة من الشوط الثاني" (15
// into the second half = the 60th minute) is read as minute 15.
const MINUTE_WORD_EXTRA = {
  "الأولى": 1, "الثانية": 2, "الثالثة": 3, "الرابعة": 4, "الخامسة": 5,
  "السادسة": 6, "السابعة": 7, "الثامنة": 8, "التاسعة": 9, "العاشرة": 10,
  "الحادية عشرة": 11, "الثانية عشرة": 12, "الثالثة عشرة": 13,
  "الرابعة عشرة": 14, "الخامسة عشرة": 15, "السادسة عشرة": 16,
  "السابعة عشرة": 17, "الثامنة عشرة": 18, "التاسعة عشرة": 19,
  "خمس عشرة": 15, "أربع عشرة": 14, "ثلاث عشرة": 13, "ست عشرة": 16,
  "سبع عشرة": 17, "ثماني عشرة": 18, "تسع عشرة": 19,
  "إحدى عشرة": 11, "اثنتا عشرة": 12,
  "الأول": 1, "الثاني": 2, "الثالث": 3, "الرابع": 4, "الخامس": 5,
  "السادس": 6, "السابع": 7, "الثامن": 8, "التاسع": 9, "العاشر": 10,
  "الحادي عشر": 11, "الثاني عشر": 12, "الثالث عشر": 13,
  "الرابع عشر": 14, "الخامس عشر": 15,
};
let _minuteWordMap = null;
function minuteWordMap() {
  if (_minuteWordMap) return _minuteWordMap;
  const m = new Map();
  for (const [k, v] of Object.entries(AR_WORD_NUMS)) m.set(normTemporalAr(k), v);
  for (const [k, v] of Object.entries(MINUTE_WORD_EXTRA)) m.set(normTemporalAr(k), v);
  // "الخامسة عشرة" must also match after the regex's optional ال
  // has eaten it: store the ال-less form too.
  for (const [k, v] of [...m.entries()]) if (k.startsWith("ال")) m.set(k.slice(2), v);
  _minuteWordMap = m;
  return m;
}
function minuteWordsAlt() {
  return [...minuteWordMap().keys()].sort((a, b) => b.length - a.length).join("|");
}
function extractDraftMinutes(text) {
  const t = normDigitsStr(normTemporalAr(text || ""));
  const words = minuteWordsAlt();
  const out = [];
  const num = (tok) => /^\d+$/.test(tok) ? +tok : minuteWordMap().get(tok);
  const re1 = new RegExp(`بعد\\s+(\\d+|${words})\\s+دقيق[ةه]`, "g");
  const re2 = new RegExp(`الدقيق[ةه]\\s+(?:ال)?(\\d+|${words})`, "g");
  let m;
  while ((m = re1.exec(t))) { const n = num(m[1]); if (n !== undefined) out.push(n); }
  while ((m = re2.exec(t))) { const n = num(m[1]); if (n !== undefined) out.push(n); }
  return out;
}
function extractSourceMinutes(text) {
  const s = normDigitsStr(text || "");
  const set = new Set();
  const low = s.toLowerCase();
  let m;
  // NOTE: each regex MUST be stored in a const before the loop — an
  // inline literal in the while condition re-creates the regex on
  // every iteration, exec restarts at index 0 and the loop never ends
  // (caught by the first post-patch run hanging, 28 Nov 2026).
  const reOrd = /(\d+)(?:st|nd|rd|th)\s+minute/g;
  while ((m = reOrd.exec(low))) set.add(+m[1]);
  const reMin = /(\d+)\s+minutes?\b/g;
  while ((m = reMin.exec(low))) set.add(+m[1]);
  const reApos = /(\d+)'/g;
  while ((m = reApos.exec(low))) set.add(+m[1]);
  const reStop = /(\d+)\s*\+\s*\d+/g;
  while ((m = reStop.exec(low))) set.add(+m[1]); // stoppage-time base: "90+1" -> 90
  const enWords = Object.keys(EN_WORD_NUMS).sort((a, b) => b.length - a.length).join("|");
  const reEn = new RegExp(`\\b(${enWords})\\s+minutes?\\b`, "g");
  while ((m = reEn.exec(low))) set.add(EN_WORD_NUMS[m[1]]);
  for (const n of extractDraftMinutes(s)) set.add(n); // Arabic minute contexts in the source
  return set;
}
function checkMatchMinute(headline, body, item) {
  const draft = extractDraftMinutes((headline || "") + " " + (body || ""));
  if (draft.length === 0) return { ok: true };
  const srcMin = extractSourceMinutes((item?.title || "") + "\n" + slotSourceText(item || {}));
  for (const n of draft) {
    if (!srcMin.has(n)) return { ok: false, bad: ["minute:" + n] };
  }
  return { ok: true };
}

// Appointment-recency (fix 2026-11-26, breaking post
// 122114555685518080): Al-Ahly's official-site STAFF PAGE (a standing
// page, Mosimane era 2020-2022) was surfaced fresh by Google News;
// the breaking scorer gave it +30 "official" for the word "رسمي" in
// the title, and the writer presented the 5-year-old staff as NEW
// ("الجهاز الفني الجديد... استعدادًا للموسم الجديد"). Rule: a draft
// claiming NEWNESS of a staff/appointment must be grounded in an
// ANNOUNCEMENT in the source (أعلن/تعيين/عين...) — a standing page
// carries none. A genuine announcement passes (its source says
// "يعلن/تعيين"); an unannounced leak is skipped (a missed post beats
// a false appointment). Grade C (re-pick, never repair). Pure
// function — runs in the ladder AND in breaking via checkBreakingText.
const APPOINTMENT_NEWNESS_RE = /(الجهاز الفني الجديد|المدير الفني الجديد|الطاقم الفني الجديد|مدرب(?:ًا|ا)? جديد|تعيين جديد|تشكيل الجهاز الفني الجديد)/;
const APPOINTMENT_ROLE_NEW_RE = /(الجهاز الفني|المدير الفني|الطاقم الفني|مدرب|تعيين)/;
// NOTE: matched against normTemporalAr output, so أعلن/عُيّن are
// written اعلن/عين; bare عين is word-bounded (العين must not match).
const APPOINTMENT_ANNOUNCE_RE = /(اعلن|اعلنت|يعلن|تعلن|تعيين|كشف عن|قرر تعيين|(^|[^\u0600-\u06FF])عين([^\u0600-\u06FF]|$))/;
function checkAppointmentRecency(headline, body, item) {
  const out = normTemporalAr((headline || "") + " " + (body || ""));
  const claimsNew = APPOINTMENT_NEWNESS_RE.test(out) ||
    (APPOINTMENT_ROLE_NEW_RE.test(out) && /(الجديد|الجديدة|جديد)/.test(out));
  if (!claimsNew) return { ok: true };
  const src = normTemporalAr((item?.title || "") + "\n" + slotSourceText(item || {}));
  if (APPOINTMENT_ANNOUNCE_RE.test(src)) return { ok: true };
  return { ok: false, bad: ["appointment:unverified"] };
}
// --- Audit E5+E6 (27 Nov 2026, sports morning audit) -----------------
// E5 — UCL POTW/TOTW posts named NO players ([18] vague-but-true,
// [10] "لاعبان" undercounts the official three). The summariser
// dropped the names (and the count); the news leg must refuse a
// nameless award post and must verify the named winners + the count
// before posting. E6 — the paraphrase introduced "نادي النادي" and a
// developing story posted a stale reason; the duplicated-word guard
// lives in checkSlotFacts (next to checkArabicTypos) and the
// freshness guard in checkPublishFreshness (below). All three new
// checks are pure functions; checkWriterMeaning / checkSlotFacts /
// checkPublishFreshness wire them into the ladder AND the News/Haya
// single-call path AND breaking (via checkBreakingText).

// Duplicated-word guard (audit E6, post [39]): the post wrote "وفد
// نادي النادي الأفريقي التونسي" — the source text is clean, the
// garble is the paraphrase's own slip. Adjacent identical Arabic
// words are never legitimate news prose, except emphatic reduplication
// of a small adjective/adverb allowlist ("جدا جدا"). Comparison is
// modulo attached prefixes (ال, و/ف/ب/ل/ك, transitively — "نادي",
// "النادي", "والنادي" are one word), but a strip only counts when it
// lands on a form the OTHER token also has: blindly stripping ف from