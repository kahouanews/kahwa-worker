const FM_NM_W = new Set(["women", "woman", "w", "wfc", "femenino", "feminin", "feminine", "femminile", "frauen", "ladies", "fem"]);
const fmNmBase = (s) => String(s || "").replace(/ø/g, "o").replace(/Ø/g, "O").replace(/æ/g, "ae").replace(/Æ/g, "Ae").replace(/ß/g, "ss").replace(/[łŁ]/g, "l").replace(/[đĐ]/g, "d").replace(/ı/g, "i").replace(/œ/g, "oe").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function fmTeamKey(s) {
  const toks = fmNmBase(s).replace(/[-.]/g, " ").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean)
    .map((t) => (t === "st" || t === "ste" ? "saint" : t));
  const women = toks.some((t) => FM_NM_W.has(t));
  const body = toks.filter((t) => !FM_NM_DROP.has(t) && !FM_NM_W.has(t) && !/^u1[789]$|^u2[0123]$/.test(t)).join(" ");
  return { k: body.replace(/^1\.?\s+/, ""), women };
}
async function fmFindMatchEntry(env, homeLatin, awayLatin, dates) {
  // Same lookup as fmFindMatch, but returns the whole day-bundle
  // entry ({id, home:{name, score}, away:{name, score}, status})
  // so a caller can read the live/final score without a second fetch.
  // 2026-11-25: split out of fmFindMatch for the live-score gates.
  const hk = fmTeamKey(homeLatin), ak = fmTeamKey(awayLatin);
  if (!hk.k || !ak.k) return { entry: null, fetchFailed: false, entryDate: null };
  let fetchFailed = false;
  const bundles = await Promise.all(dates.map(async (d) => {
    const j = await fmDayBundle(env, d);
    if (!j) fetchFailed = true;
    return { d, j };
  }));
  const pref = (a, b) => a && b && (a === b || a.startsWith(b + " ") || b.startsWith(a + " "));
  const pool = [];
  for (const { d, j } of bundles) {
    if (!j) continue;
    for (const lg of (j.leagues || [])) for (const m of (lg.matches || [])) {
      const mh = fmTeamKey(m.home?.name || ""), ma = fmTeamKey(m.away?.name || "");
      if (mh.women !== hk.women || ma.women !== ak.women) continue;
      if ((mh.k === hk.k && ma.k === ak.k) || (mh.k === ak.k && ma.k === hk.k)) return { entry: m, fetchFailed: false, entryDate: d };
      if (mh.k && ma.k) pool.push({ id: m.id, mh, ma, entry: m, date: d });
    }
  }
  // Unique short-name prefix pass (goalbot pattern): the found match
  // must be the ONLY one whose team keys prefix-match both sides.
  const cands = pool.filter(({ mh, ma }) =>
    (pref(mh.k, hk.k) && pref(ma.k, ak.k)) || (pref(mh.k, ak.k) && pref(ma.k, hk.k)));
  if (cands.length === 1) return { entry: cands[0].entry, fetchFailed: false, entryDate: cands[0].date };
  return { entry: null, fetchFailed: cands.length === 0 ? fetchFailed : false, entryDate: null };
}
async function fmFindMatch(env, homeLatin, awayLatin, dates) {
  const r = await fmFindMatchEntry(env, homeLatin, awayLatin, dates);
  return { mid: r.entry ? r.entry.id : null, fetchFailed: r.fetchFailed };
}
// Half-time score from a matchDetails payload: goals with minute <= 45
// (a 45+2' goal carries time 45 + overloadTime, so it still counts as
// first half; second-half goals carry time >= 46). Returns null when
// the payload has no event list at all.
function fmHalfTimeScore(det) {
  const evs = det?.content?.matchFacts?.events?.events;
  if (!Array.isArray(evs)) return null;
  let home = 0, away = 0;
  for (const e of evs) {
    if (!e || e.type !== "Goal") continue;
    if (typeof e.time === "number" && e.time <= 45) { if (e.isHome) home++; else away++; }
  }
  return { home, away };
}
function fmScorerCounts(det) {
  const evs = (det?.content?.matchFacts?.events?.events || []).filter((x) => x && x.type === "Goal");
  const counts = new Map();
  const teamGoals = { home: 0, away: 0 };
  for (const e of evs) {
    teamGoals[e.isHome ? "home" : "away"]++;
    if (e.ownGoal === true || e.suffix === "OG") continue; // OG: credited to the TEAM, not the player's tally
    const nm = (e.player && e.player.name) || "";
    if (!nm) continue;
    counts.set(nm, (counts.get(nm) || 0) + 1);
  }
  return { counts, teamGoals };
}

// --- Arabic <-> Latin name skeleton matcher (conservative) ---
// Arabic: consonants only (ا أ إ آ ة ى ع ء dropped; word-initial ي/و kept);
// Latin: vowels dropped, ph->v, gh->g, th->t, dh->d, sh->sh, kh->kh,
// ch->sh, p/b->b, f/v->v, c->s before e/i/y else k, x->ks; g stays g
// (Egyptian ج for /g/ is the exception, not the rule — "Erling" must
// stay "rlng" like Arabic "إرلينغ"); y/w are vocalic except
// word-initially ("Harry" -> "hr" like "هاري", "Yamal" -> "yml").
// Both sides dedupe consecutive duplicate letters ("Mohammed"->"mhmd",
// "Messi"->"ms" like Arabic "ميسي"). A claim links only when EVERY
// Arabic token matches a Latin token in order; a failed link drops
// the claim, never confirms a wrong player.
const AR_SKEL_MAP = { "ب": "b", "ت": "t", "ث": "t", "ج": "j", "ح": "h", "خ": "kh", "د": "d", "ذ": "d", "ر": "r", "ز": "z", "س": "s", "ش": "sh", "ص": "s", "ض": "d", "ط": "t", "ظ": "z", "غ": "g", "ف": "v", "ق": "q", "ك": "k", "ل": "l", "م": "m", "ن": "n", "ه": "h", "و": "w", "ي": "y", "ؤ": "w", "ئ": "y" };
function dedupeConsonants(s) { return s.replace(/(.)\1+/g, "$1"); }
function arNameSkeleton(name) {
  const toks = String(name || "").replace(/[^\u0621-\u064A\u066E-\u06D3\s]/g, " ").split(/\s+/).filter(Boolean)
    .map((t) => (t.length > 3 && t.startsWith("ال") ? t.slice(2) : t));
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
function latinNameSkeleton(name) {
  const toks = normLatin(name).split(/[^a-z0-9]+/).filter(Boolean)
    .filter((t) => t !== "al" && t !== "el");
  return toks.map((t) => {
    let out = "", i = 0;
    while (i < t.length) {
      const two = t.slice(i, i + 2);
      if (two === "ph") { out += "v"; i += 2; continue; }
      if (two === "gh") { out += "g"; i += 2; continue; }
      if (two === "th") { out += "t"; i += 2; continue; }
      if (two === "dh") { out += "d"; i += 2; continue; }
      if (two === "sh") { out += "sh"; i += 2; continue; }
      if (two === "kh") { out += "kh"; i += 2; continue; }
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