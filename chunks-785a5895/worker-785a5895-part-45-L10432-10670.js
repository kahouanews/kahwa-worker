  try { det = await fmDetails(env, found.mid); } catch { det = null; }
  if (!det) {
    log("breaking_fotmob_check", { ...base, action: "failopen", reason: "fotmob-details-failed" });
    return { text: body, action: "failopen" };
  }
  if (det?.header?.status?.finished !== true) {
    log("breaking_fotmob_check", { ...base, action: "live-match", matchId: found.mid });
    return { text: body, action: "live-match" };
  }
  const { counts, teamGoals } = fmScorerCounts(det);
  const verdicts = ext.claims.map((c) => {
    if (c.player) {
      let linked = null;
      for (const [nm, g] of counts) if (scorerNamesMatch(c.player, nm)) { linked = { nm, g }; break; }
      if (!linked) return { claim: c, action: "drop" };
      if (linked.g === c.count) return { claim: c, action: "keep" };
      if (linked.g >= 1 && linked.g <= 5) return { claim: c, action: "correct", newCount: linked.g };
      return { claim: c, action: "drop" };
    }
    // Nameless (team) claim: keep only if some team scored exactly N.
    return (teamGoals.home === c.count || teamGoals.away === c.count)
      ? { claim: c, action: "keep" }
      : { claim: c, action: "drop" };
  });
  const r = applyClaimVerdicts(ext, verdicts);
  const kept = verdicts.filter((v) => v.action === "keep").length;
  const corrected = verdicts.filter((v) => v.action === "correct").length;
  const dropped = verdicts.filter((v) => v.action === "drop").length;
  log("breaking_fotmob_check", { ...base, action: "checked", matchId: found.mid, kept, corrected, dropped });
  if (r.text.length < 20) return { text: null, action: "skip" };
  return { text: r.text, action: corrected ? "corrected" : (dropped ? "dropped" : "kept") };
}

// --- LIVE-SCORE / RESULT-FINALITY gates (2026-11-25, Gordon incident) ---
// Post 122114400597518080 (25 Nov 2026 20:05 CET) claimed "النتائج
// الحالية: برشلونة على صباح 1-0" and "تعادل سلافيا براغ مع فياريال
// بدون أهداف". Reality at post time: Sabah 0-4 Barcelona (63',
// Gordon 31' + 51', Adeyemi 55', Jesus 60'; final 1-4, Mickels 63')
// and Slavia-Villarreal live 0-0 in the 62nd minute (final 0-1,
// Buchanan 62'). PR #74's freshness gate checks source AGE only
// (<= 15 min) and never looks at a live score; checkSlotFacts cannot
// see worded scores (no digits). So the verbatim post passed every
// pure gate with a fresh source. These gates close that gap by
// verifying score/fixture claims against FotMob live data, reusing
// the PR #71 breaking machinery (fmDayBundle / fmDetails /
// fmFindMatchEntry / arToLatinTeamMap). No new endpoints, no new
// secrets, no ESPN helper (none exists in this file — grep espn: zero
// hits; FotMob only).
// Doctrine (same as breaking): fetch failure -> FAIL OPEN (never block
// publishing on a dead fetch); live data reachable but the pairing is
// absent or the score is contradicted -> Grade C fail (re-pick / skip,
// NEVER repair). Difference from breaking: a LIVE match is NOT
// confirm-only here — the Gordon error IS a live match (claimed HT
// 1-0 vs live 63' 0-4), so a live scoreline is compared against the
// live score, and a final-framed claim ("تعادل"/"فاز"/"انتهت") on an
// unfinished match fails even when the live score happens to match —
// a pairing-existence check alone would NOT have caught the Slavia
// error (the pairing existed; the error was presenting an unfinished
// match as a finished draw). Budget: <= 2 day bundles (parallel,
// per-invocation cached) + 1 matchDetails, only when the draft
// actually asserts a score/fixture; most slots cost zero fetches.

// Goal-count nouns that are ordinals, not counts ("الهدف الثاني" is
// the second goal, not two goals) — excluded from liveGoalsCount.
const LIVE_ORDINAL_WORDS = new Set(["أول", "ثاني", "ثالث", "رابع", "خامس", "سادس", "سابع", "ثامن", "تاسع", "عاشر", "حادي عشر", "ثاني عشر", "ثالث عشر", "رابع عشر", "خامس عشر"]);
// Number of goals in a short Arabic phrase ("بهدف" -> 1, "بهدفين" ->
// 2, "بثلاثة أهداف" -> 3, "لا شيء" -> 0). Tokens are prefix-stripped
// the same way the fact gate does it (stripArPrefix), so "بأربعة"
// reads as "أربعة". Returns null when the phrase carries no goal count.
function liveGoalsCount(ph) {
  if (!ph) return null;
  const toks = [...normDigitsStr(ph).matchAll(/[\p{L}0-9]+/gu)].map((m) => stripArPrefix(m[0]));
  const s = " " + toks.join(" ") + " ";
  const dm = s.match(/ (\d+) /);
  if (dm) return +dm[1];
  const words = Object.keys(AR_WORD_NUMS).filter((w) => !LIVE_ORDINAL_WORDS.has(w)).sort((a, b) => b.length - a.length);
  for (const w of words) if (s.includes(" " + w + " ")) return AR_WORD_NUMS[w];
  if (/ هدفين /.test(s) || / ثنائية /.test(s)) return 2;
  if (/ هدف /.test(s) || / هدفا /.test(s)) return 1;
  if (/ لا شيء | دون رد | دون مقابل | صفر | بدون /.test(s)) return 0;
  return null;
}
// Worded scoreline in one clause, in FIRST-NAMED-team order:
// "بهدف مقابل لا شيء" -> {a:1,b:0}, "بهدفين مقابل هدف" -> {a:2,b:1},
// "تعادل بدون أهداف" -> {a:0,b:0}, "بهدف لمثله" -> {a:1,b:1},
// "بهدفين نظيفين" -> {a:2,b:0}. Returns null when the clause states
// no scoreline (a bare "يتقدم X على Y" with no score is a pairing
// claim, not a score claim — the pairing check still applies).
function wordedScoreIn(cl) {
  const s = normDigitsStr(cl || "");
  if (!s) return null;
  if (/تعادل/.test(s) && /(بدون أهداف|دون أهداف|سلبي)/.test(s)) return { a: 0, b: 0 };
  let m = s.match(/ب(هدفين|هدف)\s+لمثل(?:ه|ها|هما)/);
  if (m) { const n = m[1] === "هدفين" ? 2 : 1; return { a: n, b: n }; }
  m = s.match(/ب(\S+)\s+أهداف\s+لمثل(?:ه|ها|هما)/);
  if (m) { const n = liveGoalsCount(m[1]); if (n !== null) return { a: n, b: n }; }
  // "ب<N> مقابل <M>": the left side is at most the 3 tokens before
  // مقابل, the right side at most the 3 tokens after it — so a team
  // name earlier in the clause can never leak its own number in.
  const mi = s.indexOf("مقابل");
  if (mi >= 0) {
    const left = s.slice(0, mi).trim().split(/\s+/).slice(-3).join(" ");
    const right = s.slice(mi + "مقابل".length).trim().split(/[،,؛.!؟\n]/)[0].trim().split(/\s+/).slice(0, 3).join(" ");
    const a = liveGoalsCount(left), b = liveGoalsCount(right);
    if (a !== null && b !== null) return { a, b };
  }
  // "بهدفين لهدف" -> 2-1.
  m = s.match(/ب(\S+(?:\s+\S+)?)\s+لهدف(ين)?(?:[،,؛.!؟\n\s]|$)/);
  if (m) { const a = liveGoalsCount(m[1]); if (a !== null) return { a, b: m[2] ? 2 : 1 }; }
  // "بهدفين نظيفين" / "بهدف دون رد" / "بهدف وحيد" -> N-0. (Note: \w
  // is ASCII-only in JS, so the نظيف suffix is spelled out.)
  m = s.match(/ب(\S+(?:\s+\S+)?)\s+(نظيف(?:ة|ين|ان)?|وحيد|وحيدة|دون رد|دون مقابل)(?:[،,؛.!؟\n\s]|$)/);
  if (m) { const a = liveGoalsCount(m[1]); if (a !== null) return { a, b: 0 }; }
  // "-ية نظيفة": "بثنائية نظيفة" -> 2-0.
  m = s.match(/(ثنائية|ثلاثية|رباعية|خماسية|سداسية|سباعية)\s+نظيف/);
  if (m) return { a: AR_WORD_NUMS[m[1]], b: 0 };
  return null;
}
// How a clause frames its score: "half" (الشوط الأول — a fact about
// the first half, verified against the HT score), "current" (النتائج
// الحالية / حتى الآن / يتقدم — verified against the live score),
// "final" (تعادل / فاز / انتهت / حسم … — requires the match finished
// AND the scoreline to match). Half is checked first: "يحسم الشوط
// الأول" is a half-time frame, not a final result.
function scoreFraming(cl) {
  if (/الشوط الأول/.test(cl)) return "half";
  if (/النتائج الحالية|النتائج حتى الآن|حتى الآن|يتقدم|تتقدم|يتفوق|النتيجة الحالية/.test(cl)) return "current";
  if (/تعادل|فاز|فازت|انتهت|انتهى|حسم|حسمت|خسر|خسرت|تغلب|اكتسح|سحق|انتصار|فازا|تعادلا|تعادلت|فازوا|تعادلوا|هزم|يهزم|هزمت|هزموا|يهزمون|انتصر|ينتصر|يفوز/.test(cl)) return "final";
  return null;
}
// Team ids in a clause in FIRST-NAMED order — same phrase scan as
// extractMatchTeams, but recording each phrase's token position, so a
// claimed scoreline can be mapped to the right side (the pair itself
// comes back sorted, which loses the order the draft named them in).
function arTeamPositions(text) {
  const tt = arTeamTokens();
  const toks = toksAr(text).map((t) => stripArTeamPrefix(t, tt));
  const idx = matchIndex("ar");
  const found = [];
  const used = new Array(toks.length).fill(false);
  for (let i = 0; i < toks.length; i++) {
    if (used[i]) continue;
    const cands = idx.get(toks[i]);
    if (!cands) continue;
    for (const [pt, id] of cands) {
      if (i + pt.length > toks.length) continue;
      if (used.slice(i, i + pt.length).some(Boolean)) continue;
      let ok = true;
      for (let j = 0; j < pt.length; j++) if (toks[i + j] !== pt[j]) { ok = false; break; }
      if (!ok) continue;
      for (let j = 0; j < pt.length; j++) used[i + j] = true;
      if (!found.some((f) => f.id === id)) found.push({ id, pos: i });
      break;
    }
  }
  return found;
}
// Bare goal-count claim in one clause: "بهدفين سجلهما X Y",
// "بثلاثة أهداف سجلها X", "بهدف سجله X". The count is the TOTAL
// goals of ONE team — not a scoreline (no مقابل / نظيفين / لمثله),
// so wordedScoreIn returns null and the PR #75 gate skipped it.
// 2026-11-26 (Sports post 122114436717518080, 23:35 CET 25 Nov):
// "فاز فريق ليفربول على نادي كلوب بروج بهدفين سجلهما ألكسندر
// إيزاك فلوريان فيرتز" — real FT 0-3 (Isak 13', Wirtz 79', Isak
// 82'). The headline "ثنائية إيزاك" was right; the body's bare
// "بهدفين" understated the 3-0 win. Only the count + scoring-verb
// shape counts: a bare "فاز بهدفين" with no verb is a margin, not
// a total, and is left alone. Returns the claimed total or null.
// Tashkeel stripped before matching (سجّل == سجل). Which team the
// count belongs to is decided by the caller (winner-first verb ->
// first-named team; خسر -> second-named team, the winner).
function goalCountClaimIn(cl) {
  const s = normDigitsStr(cl || "").replace(/[\u064B-\u0652\u0670]/g, "");
  if (!s) return null;
  // The count phrase must START with a number (digit, dual, or a
  // number word) — a bare "ب" anchor would also match the first
  // letter of any word ("بروج", "برشلونة") and mis-scope the count.
  const NUM = "(?:\\d+|هدفين|هدف|واحد|واحدة|اثنان|اثنين|ثلاثة|أربعة|خمسة|ستة|سبعة|ثمانية|تسعة|عشرة|أحد عشر|اثنا عشر)";
  const m = s.match(new RegExp("(?:^|[\\s،؛])ب(" + NUM + "(?:\\s+(?:أهداف|هدفا))?(?:\\s+(?:نظيف(?:ة|ين|ان)?|وحيد|وحيدة))?)\\s+(?:سجل(?:ها|هما|ه|ت|وا)?|أحرز(?:ها|هما|ه|ت|وا)?)(?:[\\s،؛.!؟\\n]|$)"));
  if (!m) return null;
  return liveGoalsCount(m[1]);
}
// Score/fixture claims in a draft, one per clause (split on ، too —
// extractMatchKey splits sentences only, so a two-match sentence
// like the Gordon post yields no pair there; the clause split is
// what scopes each claim to its own pair). Each claim:
// {clause, framing, pair, firstId, score|null, teamGoals|null,
// goalsId|null} with the score in first-named-team order. A claim
// with no score still counts for the pairing check when framed
// current/final ("تعادل X مع Y" asserts a fixture even without a
// scoreline); a half-time mention without a score has nothing to
// verify and is skipped. teamGoals/goalsId (2026-11-26) is a bare
// goal-count claim ("بهدفين سجلهما X Y") — one team's total goals,
// verified against FotMob even though there is no scoreline.
// Win/defeat verbs for result-direction reasoning (2026-11-28,
// audit F1): who won is read off the VERB, never off digit order —
// Arabic writers use both "خسر 3-0" (winner-first) and "خسر 0-3"
// (subject-first) for the same defeat, so a digit pair alone cannot
// say who won. "فوز/انتصار" nouns count as win verbs ("في فوز
// فريقه" = the subject won); "هزيمة/خسارة" nouns count as defeat.
const AR_WIN_VERB_RE = /فاز|فازت|انتصر|انتصرت|تغلب|تغلبت|اكتسح|اكتسحت|سحق|سحقت|حسم|حسمت|فوز|انتصار/;
const AR_LOSE_VERB_RE = /خسر|خسرت|هزيمة|الهزيمة|خسارة|الخسارة|سقط|سقطت|تلقى[^،.!؟\n]{0,24}هزيمة|تلقت[^،.!؟\n]{0,24}هزيمة/;
function extractScoreClaims(headline, body) {
  const text = (headline || "") + "\n" + (body || "");
  const clauses = text.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  const out = [];
  const unpaired = [];
  for (const cl of clauses) {
    const pair = extractMatchTeams(cl, "ar");
    let framing = scoreFraming(cl);
    let score = null;
    const digits = scorePairsIn(cl);
    let worded = false;
    if (digits.length) score = { a: digits[0].a, b: digits[0].b };
    else { score = wordedScoreIn(cl); worded = score !== null; }
    if (!pair) {
      // 2026-11-28 (audit F1): a score-bearing clause that names only
      // ONE team is remembered for the cross-clause pass below — the
      // old code dropped it here, so the FotMob gate never saw the
      // claim at all (City in the headline, Liverpool alone in the
      // score clause -> claims [] -> live gate blind).
      if (score) unpaired.push({ cl, framing, score, worded, pos: arTeamPositions(cl) });
      continue;
    }
    if (!framing && score) framing = "score";
    if (!framing) continue;
    if (framing === "half" && !score) continue;
    const pos = arTeamPositions(cl);
    const firstId = pos.length ? pos[0].id : pair[0];
    // 2026-11-26 (Isak post): a bare goal-count claim in a
    // finished/current claim — "بهدفين سجلهما X Y" — carries no
    // scoreline for wordedScoreIn, so it needs its own field:
    // {teamGoals, goalsId} = the claimed total of ONE team, checked
    // against FotMob in checkLiveMatchFacts. Winner-first verbs
    // (فاز/تغلب/تعادل/يتقدم/…) attach the count to the first-named
    // team; خسر attaches it to the second-named team (the winner).
    // A bare "فاز بهدفين" with no scoring verb is a margin, not a
    // total — goalCountClaimIn returns null and nothing is claimed.
    let teamGoals = null, goalsId = null;