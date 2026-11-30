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
  const src = (item?.title || "") + " " + slotSourceText(item || {});
  const isTotwSrc = AWARD_TOTW_SRC_RE.test(src) || /تشكيله/.test(normTemporalAr(src));
  if (!isTotwSrc) return null;
  const byNorm = new Map();
  for (const n of extractAwardLatinNames(item)) byNorm.set(normLatin(n), n);
  const ratings = extractSourceRatings(src);
  for (const [norm, r] of ratings) if (!byNorm.has(norm)) byNorm.set(norm, r.name);
  if (byNorm.size !== 11) return null;
  return { names: [...byNorm.values()], ratings };
}
// Skeleton-subsequence helper for the XI matcher (audit F5): the
// shorter skeleton (>= 3 chars) must appear in order inside the
// longer one — "bkn" inside "bshn" is false, but inside the "sh"->"k"
// variant "bkn" it is true (exact equality, handled by the caller).
function _skelSubseq(short, long) {
  if (!short || !long || short.length < 3) return false;
  let j = 0;
  for (let i = 0; i < long.length && j < short.length; i++) if (long[i] === short[j]) j++;
  return j === short.length;
}
// Surname-primary XI matching (audit F5 probes): the E5 lenient
// ANY-token rule conflates first names ("أنتوني" matches both
// "Anthony" and "Nathan" — both skeletonize to "ntn", so Gordon
// stood in for Ngoy) and near-identical surnames ("فيرنانديز" vs
// "هيرنانديز" differ by one consonant). A draft player matches a
// source player iff their SURNAMES match (last token). When the
// source name is a single token ("Alisson", "Nusa", "Isak" —
// ratings lists print surnames only), the draft's first OR last
// token may match it. Folds, XI-check only — the scorer matcher is
// untouched: (i) no leading-ال strip — "أليسون" reads as "اليسون"
// after normTemporalAr and arNameSkeleton strips its L ("lsn" ->
// "ysn"); (ii) ز for Latin S — "روزاريو" (rzr) vs "Rosario" (rsr),
// "إيزاك" (zk) vs "Isak" (sk); (iii) Latin "ch"->"sh" swallows the
// K Arabic writes — "بوكانان" (bkn) vs "Buchanan" (bshn), so a
// "sh"->"k" Latin variant is tried too. "≈" is exact equality or
// subsequence (either way); 2-letter skeletons must be exactly
// equal — a 2-letter subsequence would match anything.
function arNameSkeletonKeepAl(name) {
  const toks = String(name || "").replace(/[^\u0621-\u064A\u066E-\u06D3\s]/g, " ").split(/\s+/).filter(Boolean);
  return toks.map((t) => {
    let out = "";
    [...t].forEach((ch, i) => {
      if (i > 0 && (ch === "ي" || ch === "و")) return; // vocalic, dropped
      const m = AR_SKEL_MAP[ch];
      if (m) out += m;
    });
    return dedupeConsonants(out);
  }).filter(Boolean);
}
function _skelEqOrSubseq(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 3) return false;
  return _skelSubseq(a, b) || _skelSubseq(b, a);
}
function xiNameMatches(arName, latinName) {
  // NOTE: the E5 lenient ANY-token rule is deliberately NOT used
  // here — it conflates first names (Anthony/Nathan) and
  // near-identical surnames (Fernandes/Hernandez). Only the surname
  // rule below decides.
  // Fold (XI-check only): j→g, ز→s, ق→k — but 'h' is KEPT, unlike
  // awardSkel: awardSkel strips 'h', so Latin "ch"->"sh" becomes
  // "s" and the "sh"->"k" variant below can never be built
  // ("Buchanan" skeletons to "bsn", never "bkn").
  const fold = (s) => s.replace(/j/g, "g").replace(/z/g, "s").replace(/q/g, "k");
  const arToks = arNameSkeleton(arName).map(fold);
  const arToksKeepAl = arNameSkeletonKeepAl(arName).map(fold);
  const latRaw = latinNameSkeleton(latinName);
  const latToks = latRaw.map(fold);
  if (arToks.length === 0 || latToks.length === 0) return false;
  const arLast = new Set([...arToks.slice(-1), ...arToksKeepAl.slice(-1)]);
  const arFirst = new Set([...arToks.slice(0, 1), ...arToksKeepAl.slice(0, 1)]);
  const latLast = new Set();
  for (const t of latToks) { latLast.add(t); latLast.add(t.replace(/sh/g, "k")); }
  if (latToks.length === 1) {
    // Surname-only source ("Alisson", "Nusa"): the draft's first or
    // last token may match it.
    for (const a of [...arLast, ...arFirst]) for (const l of latLast) if (_skelEqOrSubseq(a, l)) return true;
    return false;
  }
  for (const a of arLast) for (const l of latLast) if (_skelEqOrSubseq(a, l)) return true;
  return false;
}
// Draft-side XI extraction: the list-shaped player names in the
// draft ("أليسون بيكر (ليفربول)" lines, comma/newline separated).
// Parenthetical clubs are stripped first; the headline segment
// ("تشكيلة الأسبوع ... حسب التقييمات"), the top-rated line and
// position headers are skipped; leading position words ("الدفاع:",
// "حارس المرمى") are stripped before taking the first two tokens.
// A one-token segment is kept only when it skeleton-matches a source
// XI name (surname-only listings: "جادو", "بوكانان") — a stray word
// cannot smuggle itself in that way. Returns null when fewer than 5
// players parse (prose draft, not list-shaped — fail open).
const AWARD_XI_SEG_SKIP = ["تشكيل", "الاسبوع", "الجولة", "الاعلي", "تقييم", "حسب", "دوري", "ابطال", "اوروبا"];
const AWARD_XI_POS_LEAD = ["حارس", "حراسه", "دفاع", "وسط", "هجوم", "خط"];
function extractDraftXiPlayers(headline, body, sourceNames = []) {
  const text = normTemporalAr((headline || "") + "\n" + (body || ""));
  const clean = text.replace(/\([^)]*\)/g, " ");
  const out = [];
  const stopish = (t) => {
    const k = normArKey(t).replace(/^ال/, "");
    return AWARD_AR_STOP.has(k) || awardTeamArToks().has(k) || AWARD_AR_STOP.has(normArKey(t)) || awardTeamArToks().has(normArKey(t));
  };
  for (const seg of clean.split(/[\n،,;؛]/)) {
    const toks = [...seg.matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
    if (toks.length === 0) continue;
    if (AWARD_XI_SEG_SKIP.some((w) => toks.join(" ").includes(w))) continue;
    let i = 0;
    while (i < toks.length && AWARD_XI_POS_LEAD.some((p) => normArKey(toks[i]) === normArKey(p) || normArKey(toks[i]) === normArKey("ال" + p))) i++;
    const rest = toks.slice(i);
    if (rest.length === 0) continue;
    if (rest.length === 1) {
      if (stopish(rest[0])) continue;
      // Surname-only: keep only on a source-XI match.
      if (sourceNames.some((ln) => xiNameMatches(rest[0], ln))) {
        if (!out.includes(rest[0])) out.push(rest[0]);
      }
      continue;
    }
    const name = rest.slice(0, 2);
    if (name.some((t) => stopish(t))) continue;
    const n = name.join(" ");
    if (!out.includes(n)) out.push(n);
  }
  return out.length >= 5 ? out : null;
}
// Top-rated claim check (audit F5). A draft saying "الأعلى تقييماً:
// <player> (<rating>)" must (a) name its ratings source in the draft
// (FotMob/Sofascore/LiveScore/Flashscore/WhoScored, Arabic or Latin —
// the F5 post named none, so the claim was unverifiable as written),
// (b) not contradict the source item's provider when the item names
// one (tolerant: only fires when the item names provider(s) and none
// of them is the draft's), and (c) when the source states ratings,
// the value must match that source for the player and the player
// must actually be sole-top on it (a tie refuses unless the draft
// says joint: "مناصفة"/"بالتساوي"/"مشترك"). (c) fails open when the
// source states no rating for the player. Returns {ok:true} or
// {ok:false, bad:[...]}. Pure function.
const AWARD_TOPRATED_RE = /الاعلي تقييما/;
const AWARD_JOINT_RE = /مناصفة|بالتساوي|مشترك|بالاشتراك/;
function draftRatingSource(draftNorm, draftRaw) {
  for (const s of AWARD_RATING_SOURCES) {
    if (s.latin.test(draftRaw)) return s.key;
    for (const a of s.ar) if (draftNorm.includes(normTemporalAr(a))) return s.key;
  }
  return null;
}
function checkTopRatedClaim(headline, body, item) {
  const draftNorm = normTemporalAr((headline || "") + " " + (body || ""));
  if (!AWARD_TOPRATED_RE.test(draftNorm)) return { ok: true };
  const draftRaw = (headline || "") + " " + (body || "");
  // The claim's source is the provider named in the top-rated line
  // itself ("الأعلى تقييماً حسب فلاش سكور: ..."); when the line
  // names none, the post's own label is the source (a post headed
  // "حسب تقييمات فلاش سكور" attributes its top rating to Flashscore
  // too). The line is searched first so a draft naming two providers
  // does not pick whichever happens to come first in list order.
  const tpAt = draftNorm.search(AWARD_TOPRATED_RE);
  const tpLine = tpAt >= 0 ? draftNorm.slice(tpAt) : draftNorm;
  const srcKey = draftRatingSource(tpLine, tpLine) || draftRatingSource(draftNorm, draftRaw);
  if (!srcKey) return { ok: false, bad: ["award:toprated-no-source"] };
  const srcEn = (item?.title || "") + " " + slotSourceText(item || {});
  const itemKeys = AWARD_RATING_SOURCES.filter((s) => s.latin.test(srcEn) || s.ar.some((a) => normTemporalAr(srcEn).includes(normTemporalAr(a)))).map((s) => s.key);
  if (itemKeys.length > 0 && !itemKeys.includes(srcKey)) return { ok: false, bad: ["award:toprated-source-mismatch"] };
  // Value: the first "Name (rating)" after the top-rated phrase — the
  // phrase may carry a source clause first ("الأعلى تقييماً حسب فلاش
  // سكور: كيليان مبابي (9.7)"), so the name is the 1–2 Arabic tokens
  // immediately before the parenthesised rating, not the words right
  // after the phrase.
  const tp = draftNorm.match(AWARD_TOPRATED_RE);
  const after = tp ? draftNorm.slice(tp.index + tp[0].length) : "";
  const m = after.match(/([\u0600-\u06FF]+(?: [\u0600-\u06FF]+)?)\s*\((\d{1,2}\.\d)\)/);
  if (!m) return { ok: true }; // no numeric value claimed: source naming is all we can check
  const claimedName = m[1].trim();
  const claimed = parseFloat(m[2]);
  const ratings = extractSourceRatings(srcEn);
  let claimedNorm = null, claimedEntry = null;
  for (const [norm, r] of ratings) {
    if (awardNameMatches(claimedName, r.name)) { claimedNorm = norm; claimedEntry = r; break; }
  }
  if (!claimedEntry) return { ok: true }; // source does not rate the player: fail open
  if (Math.abs(claimedEntry.rating - claimed) > 0.001) return { ok: false, bad: ["award:toprated-value"] };
  const joint = AWARD_JOINT_RE.test(draftNorm);
  for (const [norm, r] of ratings) {
    if (norm === claimedNorm) continue;
    if (r.rating > claimed) return { ok: false, bad: ["award:toprated-not-top"] };
    if (r.rating === claimed && !joint) return { ok: false, bad: ["award:toprated-tie"] };
  }
  return { ok: true };
}
function checkAwardNames(headline, body, item) {
  const draft = normTemporalAr((headline || "") + " " + (body || ""));
  const draftNums = normDigitsStr(draft);
  const srcEn = (item?.title || "") + " " + slotSourceText(item || {});
  const isAwardDraft = AWARD_AR_MARKERS.some((m) => draft.includes(normTemporalAr(m))) || hasXiMarker(draft);
  const srcAwardEn = AWARD_EN_MARKERS.some((re) => re.test(srcEn));
  const isAward = isAwardDraft || (srcAwardEn && /(جائزه|الافضل|توج)/.test(normArKey(draft)));
  // A bare top-rated line with no award marker still gets the claim