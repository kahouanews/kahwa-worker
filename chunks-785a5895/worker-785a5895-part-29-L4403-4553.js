// نادي النادي الأفريقي التونسي" — the source text is clean, the
// garble is the paraphrase's own slip. Adjacent identical Arabic
// words are never legitimate news prose, except emphatic reduplication
// of a small adjective/adverb allowlist ("جدا جدا"). Comparison is
// modulo attached prefixes (ال, و/ف/ب/ل/ك, transitively — "نادي",
// "النادي", "والنادي" are one word), but a strip only counts when it
// lands on a form the OTHER token also has: blindly stripping ف from
// "فريق" gives "ريق", which is a different word. The reported form is
// the longest form both tokens share ("فريق", not "ريق"). Tokens
// shorter than 3 letters are skipped ("التي التي", "لا لا").
const DUP_WORD_ALLOW = new Set(["جدا", "كثير", "كبير", "صغير", "سريع", "قوي", "طويل", "قصير", "جميل", "رائع", "مهم", "جيد", "حلو", "سعيد", "حزين", "قليل"]);
function checkDuplicatedWords(headline, body) {
  const text = normTemporalAr((headline || "") + " " + (body || ""));
  const toks = [...text.matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
  const strip1 = (w) => {
    const out = [];
    if (w.startsWith("ال") && w.length > 4) out.push(w.slice(2));
    if ("وفبلك".includes(w[0]) && w.length > 4) out.push(w.slice(1));
    return out;
  };
  const forms = (w) => {
    const out = new Set([w]);
    const q = [w];
    for (let k = 0; k < 2 && q.length; k++) {
      const cur = q.shift();
      for (const s of strip1(cur)) if (!out.has(s)) { out.add(s); q.push(s); }
    }
    return out;
  };
  const dupForm = (a, b) => {
    const fa = forms(a), fb = forms(b);
    let best = null;
    for (const f of fa) if (fb.has(f) && (!best || f.length > best.length)) best = f;
    return best;
  };
  const bad = [];
  for (let i = 1; i < toks.length; i++) {
    const f = dupForm(toks[i - 1], toks[i]);
    if (f && f.length >= 3 && !DUP_WORD_ALLOW.has(f) && !bad.includes("dup:" + f)) bad.push("dup:" + f);
  }
  return bad.length === 0 ? { ok: true } : { ok: false, bad };
}

// Award-name gate (audit E5). A draft about an award (POTW / TOTW /
// Ballon d'Or / best player) must NAME its winner(s):
// (1) nameless — the draft reproduces none of the winners the source
// names (Latin source names are matched with the worker's own
// consonant-skeleton matcher, lenient: ج/غ folded, h dropped, ANY
// token may match, so "جوردون" matches "Gordon" and "أنتوني" matches
// "Anthony"; Arabic sources fall back to verbatim person-name
// windows from the source text, stopwords + team names excluded);
// (2) count — an XI draft claiming N players ("لاعبان", "ثلاثة
// لاعبين") must name exactly N; (3) label — an XI draft must say
// which list it is (اليويفا الرسمية / 365); (4) list-mix — a draft
// attributing the XI to 365 when the source is UEFA (or vice versa)
// mixes the two XIs, which must never happen. When the source itself
// names no winners, the check passes (fail-open: nothing to verify).
// Audit F5 (28 Nov 2026) adds (5) single-source completeness —
// when the source item parses as a full XI (exactly 11 names), the
// draft's XI must match it exactly: no omissions (Bellingham was in
// all five published MD5 XIs yet missing from the post), no additions
// (Güler was in NO published MD5 XI; Hermoso only in UEFA's expert
// XI, not a ratings XI). A blend passes (1)–(4) with a single label
// word ("الرسمية") and a list of 11 names, so only the set comparison
// kills it. Fail-open when the source XI cannot be parsed (snippet,
// roundup, Arabic source) or the draft is not list-shaped (prose
// drafts stay with the count guard). (6) top-rated claim —
// "الأعلى تقييماً: مبابي (9.5)" must name its ratings source and the
// value must match that source, and sole-top must actually be sole
// on that source (Sofascore ties Mbappé with Isak at 9.5;
// Flashscore has 9.7, WhoScored 9.69). Fail-open on the value/tie
// when the source states no ratings; the source-naming requirement
// itself never fails open.
// Grade C everywhere (re-pick, never repair — the repair preserves
// wording literally).
const AWARD_AR_MARKERS = ["لاعب الأسبوع", "لاعب الشهر", "لاعب الموسم", "التشكيلة المثالية", "تشكيلة الأسبوع", "التشكيلة الرسمية", "فريق الأسبوع", "تشكيلة الموسم", "أفضل لاعب", "جائزة أفضل", "الكرة الذهبية"];
const AWARD_XI_MARKERS = ["التشكيلة المثالية", "تشكيلة الأسبوع", "التشكيلة الرسمية", "فريق الأسبوع", "تشكيلة الموسم"];
const AWARD_EN_MARKERS = [/player of the (?:week|month|season)/i, /team of the (?:week|month|round|season)/i, /golden boot/i, /ballon d.?or/i, /named (?:the )?player of/i];
// Marker fragility (audit F5 probe): "التشكيلة الرسمية للأسبوع" does
// not contain the substring "تشكيلة الأسبوع", so on main the E5 award
// gate never even ran on the relabelled F5 draft — isAward was false
// and the blended XI passed every guard by dodging them. An XI marker
// also matches when "التشكيلة" and "الأسبوع"/"الموسم" appear within
// two words of each other ("التشكيلة الرسمية للأسبوع").
function hasXiMarker(draftNorm) {
  const d = normTemporalAr(draftNorm); // idempotent: callers pass raw or normalised text
  if (AWARD_XI_MARKERS.some((m) => d.includes(normTemporalAr(m)))) return true;
  return /تشكيله(?:\s+[\u0600-\u06FF]+){0,2}\s+\S*الاسبوع/.test(d)
    || /تشكيله(?:\s+[\u0600-\u06FF]+){0,2}\s+\S*الموسم/.test(d);
}
const AWARD_COUNT_RES = [
  // Number-word counts FIRST: "ثلاثة لاعبين" contains "لاعبين", so
  // the dual pattern below must never run before these (audit E5:
  // "ثلاثة لاعبين" was read as 2).
  { n: 3, re: /(ثلاثة|ثلاث) لاعب/ },
  { n: 4, re: /(أربعة|أربع) لاعب/ },
  { n: 5, re: /(خمسة|خمس) لاعب/ },
  { n: 6, re: /(ستة|ست) لاعب/ },
  { n: 2, re: /(لاعبان|لاعبين|لاعبا|لاعبي)(?![\u0600-\u06FF])/ },
];
const AWARD_LABEL_RE = /(يويفا|رسمي|365|فوت موب|فوتموب|سوفا سكور|سوفاسكور|لايف سكور|لايفسكور|فلاش سكور|فلاشسكور|هو سكورد|هوسكورد|fotmob|sofascore|livescore|flashscore|whoscored)/;
const AWARD_NAME_STOP = new Set(["the", "champions", "league", "player", "team", "week", "month", "season", "award", "awards", "club", "cup", "football", "soccer", "news", "breaking", "live", "official", "uefa", "fifa", "caf", "golden", "boot", "ballon", "dor", "year", "years", "world", "europa", "conference", "premier", "serie", "bundesliga", "ligue", "la", "liga", "group", "stage", "matchday", "round"]);
let _awardTeamLatin = null;
function awardTeamLatin() {
  if (!_awardTeamLatin) {
    _awardTeamLatin = new Set();
    for (const [en] of MATCH_TEAMS_EN) _awardTeamLatin.add(normLatin(en));
  }
  return _awardTeamLatin;
}
function extractAwardLatinNames(item) {
  const src = (item?.title || "") + " " + slotSourceText(item || {});
  const phrases = src.match(/\p{Lu}\p{Ll}{2,}(?: \p{Lu}\p{Ll}{2,})+/gu) || [];
  const out = [];
  for (const p of phrases) {
    const norm = normLatin(p);
    if (awardTeamLatin().has(norm)) continue;
    const toks = norm.split(/[^a-z0-9]+/).filter(Boolean);
    if (toks.length < 2) continue;
    if (toks.some((t) => AWARD_NAME_STOP.has(t))) continue;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}
function awardSkel(s) { return String(s || "").replace(/j/g, "g").replace(/h/g, ""); }
function awardNameMatches(arWindow, latinName) {
  // Audit F5: also try the no-ال-strip skeletons ("أليسون" reads as
  // "اليسون" after normTemporalAr and loses its L) and fold ز→س /
  // ق→ك (Arabic writes Latin S as ز in "روزاريو"/"إيزاك" and Latin K
  // as ق in "شرقي" for Cherki). Only adds matches — a draft naming
  // nobody still scores named=0.
  const fold = (t) => awardSkel(t).replace(/z/g, "s").replace(/q/g, "k");
  const at = [...arNameSkeleton(arWindow), ...arNameSkeletonKeepAl(arWindow)].map(fold);
  const lt = latinNameSkeleton(latinName).map(fold);
  for (const na of at) {
    if (na.length < 2) continue;
    for (const nl of lt) {
      if (nl.length < 2) continue;
      if (skelTokenMatch(na, nl)) return true;
    }
  }
  return false;
}
// Arabic-source fallback stopwords: function words, football generics
// ("نجم", "مهاجم" — the nameless audit drafts hide behind those),
// common verbs, number words, months. The set is stored in normArKey
// form (أ→ا, ة→ه, ى→ي) and every lookup normalises the same way —
// a raw "الأسبوع" entry would never match the normalised "الاسبوع"
// token, which let the word "week" itself count as a name (audit E5
// probe: the Arabic-source nameless draft passed on "متفوقا" and
// "الاسبوع" before this was fixed).