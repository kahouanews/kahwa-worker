      if (two === "ch") { out += "sh"; i += 2; continue; }
      const ch = t[i];
      if ("aeiou".includes(ch)) { i++; continue; }
      // y/w are vocalic except word-initially (mirrors the Arabic
      // rule: "Harry" -> "hr" like "هاري", "Yamal" -> "yml").
      if ((ch === "y" || ch === "w") && i > 0) { i++; continue; }
      if (ch === "c") { out += (t[i + 1] === "e" || t[i + 1] === "i" || t[i + 1] === "y") ? "s" : "k"; i++; continue; }
      if (ch === "p" || ch === "b") { out += "b"; i++; continue; }
      if (ch === "f" || ch === "v") { out += "v"; i++; continue; }
      if (ch === "x") { out += "ks"; i++; continue; }
      out += ch; i++;
    }
    return dedupeConsonants(out);
  }).filter(Boolean);
}
function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
function skelTokenMatch(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (Math.min(a.length, b.length) >= 5 && levenshtein(a, b) <= 1) return true;
  if (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
  return false;
}
function scorerNamesMatch(arName, latinName) {
  const at = arNameSkeleton(arName), lt = latinNameSkeleton(latinName);
  if (!at.length || !lt.length) return false;
  let li = 0;
  for (const a of at) {
    let ok = false;
    while (li < lt.length) {
      if (skelTokenMatch(a, lt[li])) { ok = true; li++; break; }
      li++;
    }
    if (!ok) return false;
  }
  return true;
}

// --- Scorer-claim extraction (pure) ---
// Claim = a scorer-count assertion of N>=2 in one sentence: verb kind
// ("سجلت ماتيلدا فينبرج هدفين", "ماتيلدا سجلت هدفين") or noun kind
// ("ثنائية ماتيلدا فينبرج", "قادت فينبرج توتنهام بثنائية").
// N=1 ("سجل هدفا") is not a claim — nothing to overstate. Team names
// and generic words are NOT players: a team-level "brace" becomes a
// nameless claim, verified against the TEAM's goal total.
const AR_DIAC = "\\u064B-\\u0652\\u0670\\u0640";
function arLetterRe(ch) {
  if ("اأإآ".includes(ch)) return "[اأإآ]";
  if ("يى".includes(ch)) return "[يى]";
  if ("ةه".includes(ch)) return "[ةه]";
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function arWordRe(word) {
  return [...word].map((ch) => arLetterRe(ch) + `[${AR_DIAC}]*`).join("");
}
function countWordRe(word) {
  const parts = word.split(/\s+/).map(arWordRe);
  const core = parts.join("\\s+");
  return parts.length === 1 ? `(?:ال)?${core}` : core;
}
const SCORER_VERBS = ["سجل", "سجلت", "أحرز", "أحرزت"];
const VERB_ALT = SCORER_VERBS.map(arWordRe).join("|");
const VERB_COUNTS = [
  { n: 2, re: countWordRe("هدفين") }, { n: 2, re: countWordRe("هدفان") },
  { n: 3, re: countWordRe("ثلاثة أهداف") }, { n: 4, re: countWordRe("أربعة أهداف") },
  { n: 5, re: countWordRe("خمسة أهداف") },
];
const NOUN_COUNTS = [
  { n: 2, re: `ب?${countWordRe("ثنائية")}` },
  { n: 3, re: `ب?${countWordRe("ثلاثية")}` }, { n: 3, re: `ب?${countWordRe("هاتريك")}` },
  { n: 4, re: `ب?${countWordRe("رباعية")}` }, { n: 4, re: `ب?${countWordRe("سوبر هاتريك")}` },
  { n: 5, re: `ب?${countWordRe("خماسية")}` },
];
const VERB_COUNT_WORD = { 1: "هدفًا", 2: "هدفين", 3: "ثلاثة أهداف", 4: "أربعة أهداف", 5: "خمسة أهداف" };
const NOUN_COUNT_WORD = { 1: "هدف", 2: "ثنائية", 3: "ثلاثية", 4: "رباعية", 5: "خماسية" };
// Verb patterns (A/B) accept EITHER count kind: "سجل هالاند هدفين"
// and "سجل هالاند هاتريك" are both natural Arabic.
const ALL_COUNTS = [
  ...VERB_COUNTS.map((c) => ({ ...c, kind: "verb" })),
  ...NOUN_COUNTS.map((c) => ({ ...c, kind: "noun" })),
];
const AR_LETTER = "[\\u0621-\\u064A\\u066E-\\u06D3]";
const AR_TOKEN_RE = AR_LETTER + "+";
const NAME_G = `(${AR_TOKEN_RE}(?:\\s+${AR_TOKEN_RE}){0,2})`;
// A name never starts with a leading verb ("قادت ماتيلدا…"): the
// negative lookahead forces patterns B/D to start the name at the
// player, not at the verb. The inner lookahead is a whole-word
// boundary, so a surname like "قادري" is NOT blocked.
const LEAD_VERBS = ["قاد", "قادت", "يقود", "تقود", "سجل", "سجلت", "أحرز", "أحرزت"];
const LEAD_NOT = `(?!${LEAD_VERBS.map(arWordRe).join("|")}(?!${AR_LETTER}))`;
// A match must start at a word boundary: without this the engine
// slides one character into "قادت" and captures "ادت ماتيلدا…".
const WORD_START = `(?<!${AR_LETTER})`;
const CLAIM_GENERIC_TITLES = ["النجم", "النجمة", "النجمه", "اللاعب", "اللاعبة", "اللاعبه", "القائد", "القائدة", "القائده", "الهداف", "الهدافة", "الهدافه", "المهاجم", "المهاجمة", "المهاجمه", "نجم", "نجمة", "نجمه"];
const NAME_STOP = new Set(["في", "على", "إلى", "الى", "من", "مع", "و", "بعد", "قبل", "خلال", "أمام", "امام", "ضد", "بين", "حين", "عند", "لدى", "فى", "الفوز", "المباراة", "اللقاء", "المواجهة", "الدوري", "الجولة", "البطولة", "الكأس", "الهدف", "هدف", "هدفا", "هدفين", "أهداف", "اهداف", "الشباك", "المرمى", "الدقيقة", "الموسم", "اليوم", "أمس", "غدا", "الليلة", "الليله", "نظيفة", "نظيفه", "نظيف", "رائعة", "رائعه", "رائع", "مذهلة", "مذهله", "مذهل", "جميلة", "جميله", "جميل", "كبيرة", "كبيره", "كبير", "تاريخية", "تاريخيه", "تاريخي", "مثالية", "مثاليه", "مثالي", "خارقة", "ساحقة", "مبهرة", "مبهره", "مبهر", "قاتلة", "قاتله", "قاتل", "يقود", "تقود", "قاد", "قادت", "يمنح", "تمنح", "يحسم", "تحسم", "يهدي", "تهدي", "يحقق", "تحقق", "يصنع", "تصنع", "يهز", "تهز", "يخطف", "تخطف", "يؤهل", "تؤهل", "يضع", "تضع", "يساهم", "تساهم"]);
function normArLoose(s) {
  return String(s || "").replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, " ").trim();
}
let _teamPhrasesAr = null;
function teamPhrasesAr() {
  if (!_teamPhrasesAr) {
    _teamPhrasesAr = new Set();
    for (const [phrase] of MATCH_TEAMS_AR) _teamPhrasesAr.add(normArLoose(phrase));
    for (const [, ar] of MATCH_TEAMS_EN) _teamPhrasesAr.add(normArLoose(ar));
  }
  return _teamPhrasesAr;
}
function isTeamPhrase(name) { return teamPhrasesAr().has(normArLoose(name)); }
function cleanClaimName(raw) {
  if (!raw) return null;
  let toks = String(raw).trim().split(/\s+/).filter(Boolean);
  const cut = [];
  for (const t of toks) { if (NAME_STOP.has(normArLoose(t))) break; cut.push(t); }
  toks = cut;
  while (toks.length > 1 && CLAIM_GENERIC_TITLES.includes(normArLoose(toks[0]))) toks.shift();
  while (toks.length > 2 && isTeamPhrase(toks.slice(0, 2).join(" "))) toks.splice(0, 2);
  while (toks.length > 1 && isTeamPhrase(toks[0])) toks.shift();
  while (toks.length > 2 && isTeamPhrase(toks.slice(-2).join(" "))) toks.splice(-2, 2);
  while (toks.length > 1 && isTeamPhrase(toks[toks.length - 1])) toks.pop();
  const name = toks.join(" ").trim();
  if (!name) return null;
  if (isTeamPhrase(name)) return null;
  return name;
}
function splitSentences(text) {
  const parts = String(text || "").match(/[^.!؟\n]+[.!؟\n]*/g) || [];
  return parts.map((p) => p.trim()).filter(Boolean);
}
function extractScorerClaims(text) {
  const sentences = splitSentences(text);
  const claims = [];
  const seenSpans = new Map();
  const add = (sentence, si, playerRaw, count, kind, m) => {
    const span = m.indices.groups.count;
    const key = `${si}:${span[0]}:${span[1]}`;
    const countWord = sentence.slice(span[0], span[1]);
    const player = cleanClaimName(playerRaw);
    const prev = seenSpans.get(key);
    if (prev !== undefined) {
      // Same count word matched by two patterns (e.g. noun-after
      // "بثنائية نظيفة" + noun-before "… بثنائية"): keep the claim
      // WITH a player name over a nameless one.
      if (claims[prev].player === null && player !== null) {
        claims[prev] = { ...claims[prev], player, kind, countWord, prefix: kind === "noun" && countWord.startsWith("ب") ? "ب" : "" };
      }
      return;
    }
    seenSpans.set(key, claims.length);
    claims.push({
      sentenceIdx: si,
      player,
      count, kind,
      countStart: span[0], countEnd: span[1],
      countWord,
      prefix: kind === "noun" && countWord.startsWith("ب") ? "ب" : "",
    });
  };
  sentences.forEach((sentence, si) => {
    // A: verb name count — "سجلت ماتيلدا فينبرج هدفين" / "سجل هالاند هاتريك"
    for (const c of ALL_COUNTS) {
      const re = new RegExp(`${WORD_START}(?:${VERB_ALT})\\s+${NAME_G}\\s+(?<count>${c.re})`, "gdu");
      for (const m of sentence.matchAll(re)) add(sentence, si, m[1], c.n, c.kind, m);
    }
    // B: name verb count — "ماتيلدا فينبرج سجلت هدفين" / "هالاند سجل هاتريك"
    for (const c of ALL_COUNTS) {
      const re = new RegExp(`${WORD_START}${LEAD_NOT}${NAME_G}\\s+(?:${VERB_ALT})\\s+(?<count>${c.re})`, "gdu");
      for (const m of sentence.matchAll(re)) add(sentence, si, m[1], c.n, c.kind, m);
    }
    // C: count name — "ثنائية ماتيلدا فينبرج" / "بثنائية فينبرج"
    for (const c of NOUN_COUNTS) {
      const re = new RegExp(`${WORD_START}(?<count>${c.re})\\s+${NAME_G}`, "gdu");
      for (const m of sentence.matchAll(re)) add(sentence, si, m[2], c.n, "noun", m);
    }
    // D: name ... count — "قادت فينبرج توتنهام بثنائية"
    for (const c of NOUN_COUNTS) {
      const re = new RegExp(`${WORD_START}${LEAD_NOT}${NAME_G}\\s+(?:${AR_TOKEN_RE}\\s+){0,2}(?<count>${c.re})`, "gdu");
      for (const m of sentence.matchAll(re)) add(sentence, si, m[1], c.n, "noun", m);
    }
  });
  return { sentences, claims };
}
function applyClaimVerdicts(ext, verdicts) {
  const dropSentences = new Set();
  const replacements = [];
  for (const v of verdicts) {
    if (v.action === "drop") { dropSentences.add(v.claim.sentenceIdx); continue; }
    if (v.action === "correct") {
      const c = v.claim;
      const rep = c.kind === "verb" ? VERB_COUNT_WORD[v.newCount] : (c.prefix || "") + NOUN_COUNT_WORD[v.newCount];
      if (!rep) { dropSentences.add(c.sentenceIdx); continue; }
      replacements.push({ sentenceIdx: c.sentenceIdx, start: c.countStart, end: c.countEnd, text: rep });
    }
  }
  const out = [];
  ext.sentences.forEach((s, si) => {
    if (dropSentences.has(si)) return;
    let t = s;
    const reps = replacements.filter((r) => r.sentenceIdx === si).sort((a, b) => b.start - a.start);
    for (const r of reps) t = t.slice(0, r.start) + r.text + t.slice(r.end);
    out.push(t);
  });
  const text = out.join(" ").replace(/\s+/g, " ").trim();
  return { text, dropped: dropSentences.size, corrected: replacements.filter((r) => !dropSentences.has(r.sentenceIdx)).length };
}

// --- Team pair for the FotMob lookup (Arabic id -> longest Latin) ---
let _arToLatinTeam = null;
// 2026-11-26 (Lille post): two map defects, fixed surgically.
// (a) "losc lille" keyed to "losc lille", which never matches
// FotMob's "Lille" — "losc" is now in FM_NM_DROP (below), so the
// key is "lille" and the match is exact. (b) longest-wins picked
// "bayern munchen" (German spelling) over "bayern munich" (FotMob's
// spelling) — forced by LATIN_FORCE below. Longest-wins itself is
// CORRECT and must stay: a fewest-words rule demotes the EXACT
// "tottenham hotspur women" to prefix-only "tottenham women", which
// goes ambiguous when the same match sits in two day bundles (broke
// the Vinberg + team-brace e2e tests).
const LATIN_FORCE = new Map([["بايرن ميونخ", "bayern munich"]]);
function arToLatinTeamMap() {
  if (!_arToLatinTeam) {
    _arToLatinTeam = new Map();
    for (const [latin, ar] of MATCH_TEAMS_EN) {
      const cur = _arToLatinTeam.get(ar);
      if (!cur || latin.length > cur.length) _arToLatinTeam.set(ar, latin);
    }
    for (const [ar, latin] of LATIN_FORCE) _arToLatinTeam.set(ar, latin);
  }
  return _arToLatinTeam;
}
function breakingLatinTeams(picked, body) {
  const src = ((picked?.title || "") + " " + (picked?.description || "")).trim();
  const ids = extractMatchTeams(src, "en") || extractMatchTeams(src, "ar")
    || extractMatchTeams(body, "ar") || extractMatchTeams(body, "en");
  if (!ids) return null;
  const m = arToLatinTeamMap();
  const latins = ids.map((id) => m.get(id)).filter(Boolean);
  return latins.length === 2 ? latins : null;
}

// --- Orchestrator: verify a breaking draft's scorer claims ---
// Returns { text, action }: "no-claim" (nothing to check), "kept",
// "corrected", "dropped" (claims removed, rest posts), "failopen"
// (FotMob fetch failed — post as-is, old prompt-rule behaviour),
// "live-match" (match not finished — confirm-only, post as-is),
// "skip" (text null — nothing postable remains after dropping).
async function crosscheckBreakingScorers(env, body, picked, base) {
  const ext = extractScorerClaims(body);
  if (!ext.claims.length) return { text: body, action: "no-claim" };
  const teamPair = breakingLatinTeams(picked, body);
  if (!teamPair) {
    const r = applyClaimVerdicts(ext, ext.claims.map((c) => ({ claim: c, action: "drop" })));
    log("breaking_fotmob_check", { ...base, action: "no-teams", claims: ext.claims.length, droppedSentences: r.dropped });
    return r.text.length >= 20 ? { text: r.text, action: "dropped" } : { text: null, action: "skip" };
  }
  const dates = fmSearchDates();
  let found;
  try { found = await fmFindMatch(env, teamPair[0], teamPair[1], dates); }
  catch { found = { mid: null, fetchFailed: true }; }
  if (found.fetchFailed) {
    log("breaking_fotmob_check", { ...base, action: "failopen", reason: "fotmob-fetch-failed" });
    return { text: body, action: "failopen" };
  }
  if (!found.mid) {
    const r = applyClaimVerdicts(ext, ext.claims.map((c) => ({ claim: c, action: "drop" })));
    log("breaking_fotmob_check", { ...base, action: "no-match", claims: ext.claims.length, droppedSentences: r.dropped });
    return r.text.length >= 20 ? { text: r.text, action: "dropped" } : { text: null, action: "skip" };
  }
  let det = null;