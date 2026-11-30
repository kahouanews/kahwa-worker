// post-finalize text in checkWriterMeaning, so listed forms are
// already fixed and it only fires on variants canonicalize missed.
// Prefixes (ال, و/ف/ب/ل/ك) are stripped for both comparisons, so
// "ورينيه سليغرز" is caught and "ورينيه سليغرس" passes.
// KNOWN LIMIT: variants differing outside the folded families
// (ج/غ, other consonants, dropped letters — e.g. "لامين يمال") have
// a different skeleton and are NOT caught; only the AR_NAME_FIXES
// entry covers those. FEMALE_PLAYERS_AR names are not covered —
// that list holds correct spellings only and has no wrong→right
// pairs to guard against.
function checkNameSpelling(headline, body) {
  const text = normTemporalAr((headline || "") + " " + (body || ""));
  const toks = [...text.matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
  for (const [, good] of AR_NAME_FIXES) {
    const goodToks = [...normTemporalAr(good).matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
    if (!goodToks.length) continue;
    const goodSkel = goodToks.map((t) => normArKey(stripArPrefix(t))).join(" ");
    const goodRaw = goodToks.map((t) => stripArPrefix(t)).join(" ");
    for (let i = 0; i + goodToks.length <= toks.length; i++) {
      const win = toks.slice(i, i + goodToks.length);
      const winSkel = win.map((t) => normArKey(stripArPrefix(t))).join(" ");
      if (winSkel !== goodSkel) continue;
      const winRaw = win.map((t) => stripArPrefix(t)).join(" ");
      if (winRaw !== goodRaw) {
        return { ok: false, reason: "name-spelling", bad: ["name:spelling:" + winRaw + "!=" + goodRaw] };
      }
    }
  }
  return { ok: true };
}

// Developing-story freshness (audit E6, post [40]): the slot posted
// the earlier "request" story at 17:01 CET while the CAF approval +
// victims' identity had published at 16:56 CET. The picked item's
// own age was legal, so checkPublishFreshness passed it — the leg
// must prefer the latest update on the same story when one is in the
// candidate pool. Same story = same story identity, title overlap
// >= 0.7, or same entity + >= 2 shared distinctive title tokens
// (entity tokens excluded from the count, so "CAF fines Zamalek" is
// not the same story as "CAF approves Zamalek"). A newer update
// counts only when it is >= 5 min newer (same-wire re-posts share a
// timestamp), not future-dated, and itself within the slot age limit.
const DEV_STORY_EN_STOP = new Set(["the", "a", "an", "and", "or", "of", "to", "in", "on", "at", "for", "with", "after", "before", "over", "from", "into", "ahead", "amid", "says", "say", "said", "new", "latest", "breaking", "live", "report", "reports", "confirms", "confirmed", "announces", "announced"]);
function sameDevelopingStory(a, b) {
  const ida = extractStoryIdentity(a.title, a.description);
  const idb = extractStoryIdentity(b.title, b.description);
  if (ida && idb && ida === idb) return true;
  if (tokenOverlap(a.title || "", b.title || "") >= 0.7) return true;
  const entA = storyEntity((a.title || "") + " " + (a.description || ""), a.title || "");
  const entB = storyEntity((b.title || "") + " " + (b.description || ""), b.title || "");
  if (!entA || entA !== entB) return false;
  const entToks = new Set(String(entA).toLowerCase().split(/[^a-z0-9\u0600-\u06FF]+/).filter(Boolean));
  const toks = (t) => new Set(normTokens(t).filter((w) => !DEV_STORY_EN_STOP.has(w) && !entToks.has(w)));
  const ta = toks(a.title || ""), tb = toks(b.title || "");
  let shared = 0;
  for (const w of ta) if (tb.has(w)) shared++;
  return shared >= 2;
}
function checkDevelopingStoryFreshness(picked, candidates, nowMs, maxAgeMin = 240) {
  const pub = Date.parse(picked?.pubDate || "");
  if (Number.isNaN(pub)) return { ok: true }; // undated pick: the age check owns it
  const now = nowMs === undefined ? Date.now() : nowMs;
  for (const c of candidates || []) {
    if (c === picked) continue;
    const cp = Date.parse(c?.pubDate || "");
    if (Number.isNaN(cp)) continue;
    if (cp <= pub + 5 * 60000) continue; // not newer (5-min grace for same-wire re-posts)
    if (cp > now) continue; // future-dated update is unverifiable
    if (now - cp > maxAgeMin * 60000) continue; // the update itself is stale
    if (sameDevelopingStory(picked, c)) return { ok: false, bad: ["publish-stale:newer-update"], newer: { title: c.title || "", pubDate: c.pubDate || "" } };
  }
  return { ok: true };
}
// Causality guard (audit F4, post 122115029925518080): the draft wrote
// "تقلص إلى 7 لاعبين فقط نتيجة الإصابات" — but Karbalaa STARTED with
// 7 players (financial crisis); the injury cut them 7 -> 6. The
// bag-of-numbers check cannot see this: 7 and "injuries" both appear
// in the source, only the DIRECTION of the causal link is wrong.
// (a) Reversed-count causality: a draft clause claiming a team was
// "reduced to N players" under a causal marker (بسبب/نتيجة/أدى إلى/...)
// while the source states the team STARTED with N players is a
// reversal — the team never had more than N to be reduced from.
// The marker must sit in the same clause or the next one, so a
// roundup sentence about another match cannot trip it. (b) Unsupported
// concrete cause: a causal claim naming a CONCRETE cause (injury, red
// card, financial crisis, rain, suspension, illness, absence, crowd
// trouble, referee decision, weather, technical fault) must have that
// cause grounded in the source (Arabic stem or English equivalent).
// Vague causes ("بسبب تألقه", "بسبب الأداء") carry no lexicon concept
// and are fail-open — they cannot be verified deterministically and a
// refusal would cost good posts. Grade C (re-pick, never repair).
const CAUSAL_MARKER_RE = /(بسبب|نتيجة|ادي الي|ادت الي|مما ادي|تسبب|جراء)/;
const CAUSE_LEXICON = [
  { key: "injury", ar: ["اصاب", "اصيب", "مصاب"], en: ["injur"] },
  { key: "financial-crisis", ar: ["ازمه", "ماليه"], en: ["financial", "crisis"] },
  { key: "red-card", ar: ["طرد"], en: ["red", "sent", "dismiss"] },
  { key: "rain", ar: ["امطار"], en: ["rain"] },
  { key: "suspension", ar: ["ايقاف"], en: ["suspens", "ban"] },
  { key: "illness", ar: ["مرض"], en: ["ill", "sick"] },
  { key: "absence", ar: ["غياب"], en: ["absen", "missing", "unavailable"] },
  { key: "crowd-trouble", ar: ["شغب"], en: ["violence", "trouble", "clash"] },
  { key: "referee-decision", ar: ["قرار", "حكم"], en: ["decision", "referee"] },
  { key: "weather", ar: ["طقس"], en: ["weather"] },
  { key: "technical-fault", ar: ["عطل"], en: ["fault", "failure"] },
];
function causeTokenMatches(tok, stems) {
  const t = bpNorm(stripArPrefix(tok));
  for (const stem of stems) {
    if (stem.length <= 3 ? t.includes(stem) : t.startsWith(stem)) return true;
  }
  return false;
}
function causeEnMatches(word, stems) {
  const w = String(word || "").toLowerCase();
  for (const stem of stems) {
    if (stem.length >= 4 ? w.startsWith(stem) : w === stem) return true;
  }
  return false;
}
function parseNumToken(tok) {
  if (/^\d+$/.test(tok)) return +tok;
  const a = AR_WORD_NUMS[normTemporalAr(tok)];
  if (a !== undefined) return a;
  const e = EN_WORD_NUMS[String(tok).toLowerCase()];
  return e !== undefined ? e : null;
}
function extractStartedWithPlayers(srcText) {
  const s = String(srcText || "");
  const low = s.toLowerCase();
  const enAlt = Object.keys(EN_WORD_NUMS).sort((a, b) => b.length - a.length).join("|");
  const enRes = [
    new RegExp(`start(?:ed|s|ing)?\\s+(?:the\\s+)?(?:game|match)?\\s*with\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
    new RegExp(`took to the field with\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
    new RegExp(`began\\s+(?:the\\s+)?(?:game|match)?\\s*with\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
    new RegExp(`fielded\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
    new RegExp(`lined up with\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
  ];
  for (const re of enRes) {
    const m = low.match(re);
    if (m) { const n = parseNumToken(m[1]); if (n !== null) return n; }
  }
  const t = normTemporalAr(s);
  const arAlt = [...minuteWordMap().keys()].sort((a, b) => b.length - a.length).join("|");
  const arRes = [
    new RegExp(`بدا(?:ت|وا)?\\s+(?:\\S+\\s+){0,3}ب\\s+(?:فقط\\s+)?(\\d+|${arAlt})\\s+لاعب`),
    new RegExp(`دخل(?:ت)?\\s+(?:\\S+\\s+){0,3}ب\\s+(?:فقط\\s+)?(\\d+|${arAlt})\\s+لاعب`),
  ];
  for (const re of arRes) {
    const m = t.match(re);
    if (m) { const n = parseNumToken(m[1]); if (n !== null) return n; }
  }
  return null;
}
function checkCausalClaims(headline, body, item) {
  const draft = normTemporalAr((headline || "") + " " + (body || ""));
  const clauses = draft.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  const srcText = (item?.title || "") + "\n" + slotSourceText(item || {});
  // (a) Reversed-count causality.
  const started = extractStartedWithPlayers(srcText);
  if (started !== null) {
    const arAlt = [...minuteWordMap().keys()].sort((a, b) => b.length - a.length).join("|");
    const reducedRe = new RegExp(`(تقلص|انخفض|تراجع|نقص|هبط|بقي|تبقي|اصبح)\\s+(?:الي\\s+)?(?:فقط\\s+)?(\\d+|${arAlt})\\s+لاعب`);
    for (let i = 0; i < clauses.length; i++) {
      const m = clauses[i].match(reducedRe);
      if (!m) continue;
      const n = parseNumToken(m[2]);
      if (n === null || n !== started) continue;
      const window = clauses[i] + " " + (clauses[i + 1] || "");
      if (CAUSAL_MARKER_RE.test(window)) return { ok: false, reason: "causal-reversed", bad: ["causal:reversed-to-" + n] };
    }
  }
  // (b) Unsupported concrete cause.
  const srcArToks = [...bpNorm(srcText).matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
  const srcEnToks = srcText.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  for (const cl of clauses) {