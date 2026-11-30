const AWARD_AR_STOP_RAW = ["في", "من", "إلى", "على", "أن", "إن", "كان", "كانت", "هذا", "هذه", "الذي", "التي", "ما", "لا", "لم", "لن", "قد", "هو", "هي", "هم", "نحن", "مع", "بعد", "قبل", "عند", "بين", "دون", "غير", "كل", "أي", "أو", "ثم", "كما", "لكن", "حيث", "منذ", "حتى", "عن", "لدى", "نحو", "ضد", "خلال", "أمام", "خلف", "فوق", "تحت", "بلا", "سوى", "إذا", "عندما", "بينما", "رغم", "مباراة", "المباراة", "مباريات", "فريق", "الفريق", "نادي", "النادي", "منتخب", "المنتخب", "دوري", "الدوري", "بطولة", "البطولة", "هدف", "الهدف", "أهداف", "جولة", "الجولة", "موسم", "الموسم", "لاعب", "اللاعب", "لاعبين", "لاعبان", "مدرب", "المدرب", "حارس", "دفاع", "هجوم", "وسط", "تشكيلة", "التشكيلة", "جائزة", "الجائزة", "أسبوع", "الأسبوع", "شهر", "الشهر", "كرة", "الكرة", "ذهبية", "الذهبية", "أفضل", "نجم", "النجم", "نجوم", "مهاجم", "المهاجم", "لاعبة", "اللاعبة", "نجمة", "النجمة", "قائد", "القائد", "قائدة", "كابتن", "مرمى", "شباك", "ملعب", "الملعب", "جماهير", "الجماهير", "نتيجة", "النتيجة", "فوز", "الفوز", "خسارة", "الخسارة", "تعادل", "التعادل", "صدارة", "الصدارة", "ترتيب", "الترتيب", "نقاط", "النقاط", "تصفيات", "نهائي", "النهائي", "نصف", "ربع", "أوروبا", "أبطال", "سجل", "سجلت", "فاز", "فازت", "خسر", "خسرت", "قاد", "قادت", "أعلن", "أعلنت", "أكد", "قال", "قالت", "أضاف", "حقق", "حققت", "تألق", "شارك", "شاركت", "لعب", "لعبت", "غاب", "غابت", "عاد", "عادت", "انتقل", "وقع", "وقعت", "جدد", "توج", "توجت", "نال", "نالت", "حصد", "حصل", "حصلت", "قدم", "قدمت", "ساهم", "اختير", "تم", "يتم", "جرت", "أقيمت", "واحد", "واحدة", "اثنان", "اثنين", "ثلاثة", "ثلاث", "أربعة", "أربع", "خمسة", "خمس", "ستة", "ست", "سبعة", "سبع", "ثمانية", "ثمان", "تسعة", "تسع", "عشرة", "عشر", "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر", "متفوق", "متفوقا", "متفوقة", "تفوق", "الماضي", "الماضية", "الجاري", "المقبل", "المقبلة", "الحالي", "الحالية", "السابق", "السابقة", "الأخير", "الأخيرة", "القادم", "القادمة", "تألق", "تألقه", "ثنائيته", "ثنائية", "ثلاثية", "رباعية", "خماسية"];
const AWARD_AR_STOP = new Set(AWARD_AR_STOP_RAW.map((w) => normArKey(w)));
let _awardTeamAr = null;
function awardTeamAr() {
  if (!_awardTeamAr) {
    _awardTeamAr = new Set();
    for (const [phrase] of MATCH_TEAMS_AR) {
      for (const part of String(phrase).split("|")) _awardTeamAr.add(normArKey(part.trim()));
    }
    for (const org of STORY_ORGS_AR) for (const a of org.aliases) _awardTeamAr.add(normArKey(a));
  }
  return _awardTeamAr;
}
let _awardTeamArToks = null;
function awardTeamArToks() {
  if (!_awardTeamArToks) {
    _awardTeamArToks = new Set();
    for (const w of awardTeamAr()) for (const t of w.split(/\s+/).filter(Boolean)) _awardTeamArToks.add(t);
  }
  return _awardTeamArToks;
}
function extractAwardArWindows(text) {
  const toks = [...normTemporalAr(text).matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
  const out = new Set();
  for (let i = 0; i + 1 < toks.length; i++) {
    if (AWARD_AR_STOP.has(normArKey(toks[i])) || AWARD_AR_STOP.has(normArKey(toks[i + 1]))) continue;
    const w = toks[i] + " " + toks[i + 1];
    if (awardTeamAr().has(normArKey(w))) continue;
    out.add(normArKey(w));
  }
  return out;
}
// Shared person-name matching (audit F7, 28 Nov 2026): how many of the
// persons the source names does the Arabic draft reproduce? Returns
// { named, sourceCount } where sourceCount is how many persons the
// source names at all (0 = the source names nobody). Latin sources:
// capitalised multi-word phrases (team names + generics excluded),
// matched with the worker's own lenient skeleton matcher (any token
// may match) or as a Latin draft phrase. Arabic sources: verbatim
// person-name windows from the source text (stopwords + team names
// excluded), falling back to a distinctive single token. This is
// verbatim the E5 checkAwardNames §(1) logic, factored out so the
// renewal/appointment guard (checkNamedPersonRequired, below) shares
// it instead of duplicating it — checkAwardNames behaviour is
// unchanged (its §(1) now calls this; the E5 suite pins it).
function countNamedSourcePersons(headline, body, item) {
  const draft = normTemporalAr((headline || "") + " " + (body || ""));
  const srcEn = (item?.title || "") + " " + slotSourceText(item || {});
  const latinNames = extractAwardLatinNames(item);
  // Surname-only source names (audit F5 probe): ratings lists print
  // "Bellingham 8.9", so extractAwardLatinNames (2+ tokens) sees
  // only "Logan Costa" in a Sofascore XI and a draft sharing 5
  // players with it scores named=0 — refused as nameless for the
  // wrong reason. The "Name rating" pairs supply the missing names;
  // the XI-set check below is the one that must judge the draft.
  for (const [norm, r] of extractSourceRatings(srcEn)) {
    if (!latinNames.some((n) => normLatin(n) === norm)) latinNames.push(r.name);
  }
  let named = 0;
  if (latinNames.length > 0) {
    const draftLatin = ((headline || "") + " " + (body || "")).match(/\p{Lu}\p{Ll}{2,}(?: \p{Lu}\p{Ll}{2,})+/gu) || [];
    const draftArToks = [...draft.matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
    const windows = [];
    for (let i = 0; i < draftArToks.length; i++) {
      windows.push(draftArToks[i]);
      if (i + 1 < draftArToks.length) windows.push(draftArToks[i] + " " + draftArToks[i + 1]);
    }
    for (const ln of latinNames) {
      let hit = windows.some((w) => awardNameMatches(w, ln));
      if (!hit) hit = draftLatin.some((dl) => {
        const a = normLatin(dl), b = normLatin(ln);
        return a === b || a.includes(b) || b.includes(a);
      });
      if (hit) named++;
    }
    return { named, sourceCount: latinNames.length };
  }
  // Arabic-source fallback: the draft must reproduce a person-name
  // window (or a distinctive single token, >= 5 letters, not a
  // stopword or team token) from the source text.
  const srcWins = extractAwardArWindows(srcEn);
  const draftWins = extractAwardArWindows(draft);
  for (const w of draftWins) if (srcWins.has(w)) named++;
  let sourceCount = srcWins.size;
  if (named === 0) {
    const srcSingles = new Set([...normTemporalAr(srcEn).matchAll(/[\u0600-\u06FF]{5,}/g)].map((m) => normArKey(m[0])).filter((t) => !AWARD_AR_STOP.has(t) && !awardTeamArToks().has(t)));
    sourceCount = Math.max(sourceCount, srcSingles.size);
    for (const t of [...draft.matchAll(/[\u0600-\u06FF]{5,}/g)].map((m) => normArKey(m[0]))) {
      if (srcSingles.has(t)) { named++; break; }
    }
  }
  return { named, sourceCount };
}
// ---- Audit F5 (28 Nov 2026): single-source TOTW completeness + top-rated claim ----
// The five ratings providers the worker recognises as a ratings
// source. Arabic forms are the transliterations the Arabic-only
// draft can carry ("فوت موب", "سوفا سكور", ...); Latin forms cover a
// draft that kept the provider name in Latin.
const AWARD_RATING_SOURCES = [
  { key: "fotmob", latin: /fotmob/i, ar: ["فوت موب", "فوتموب"] },
  { key: "sofascore", latin: /sofascore/i, ar: ["سوفا سكور", "سوفاسكور"] },
  { key: "livescore", latin: /livescore/i, ar: ["لايف سكور", "لايفسكور"] },
  { key: "flashscore", latin: /flashscore/i, ar: ["فلاش سكور", "فلاشسكور"] },
  { key: "whoscored", latin: /whoscored/i, ar: ["هو سكورد", "هوسكورد"] },
];
// "Name 9.5" pairs in a source text (TOTW articles list a rating per
// player; match reports list ratings the same way). A name may carry
// an optional parenthetical club — "Mbuyamba (LASK) 8.4". Team names
// and generic words are filtered out the same way as in
// extractAwardLatinNames. Returns Map normLatin(name) -> {name, rating}
// (first occurrence wins). Pure function.
function extractSourceRatings(text) {
  const out = new Map();
  const re = /(\p{Lu}\p{Ll}{2,}(?: \p{Lu}\p{Ll}{2,})?)(?: \([^)]*\))?\s+(\d{1,2}\.\d)/gu;
  for (const m of String(text || "").matchAll(re)) {
    const name = m[1];
    const norm = normLatin(name);
    if (awardTeamLatin().has(norm)) continue;
    const toks = norm.split(/[^a-z0-9]+/).filter(Boolean);
    if (toks.length === 0) continue;
    if (toks.some((t) => AWARD_NAME_STOP.has(t))) continue;
    if (!out.has(norm)) out.set(norm, { name, rating: parseFloat(m[2]) });
  }
  return out;
}
// Parse the source item's XI, or null when it cannot be parsed
// (fail-open). Parseable = the item is a TOTW article (English "Team
// of the Week/Month/Round/Season" in title/description, or "تشكيلة"
// in an Arabic source) AND the union of its full Latin names and its
// "Name rating" pairs is exactly 11 distinct players. The rating
// pairs matter because ratings lists print surnames only ("Alisson
// 8.6", "Nusa 9.0", "Buchanan 8.4") — the full-name extractor alone
// sees only "Logan Costa" there. A snippet, a roundup, or an article
// that names extra players in prose yields != 11 and fails open.
const AWARD_TOTW_SRC_RE = /team of the (?:week|month|round|season)/i;
function extractSourceXi(item) {