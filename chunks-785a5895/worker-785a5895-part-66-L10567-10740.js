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
    if (!score && (framing === "final" || framing === "current")) {
      const n = goalCountClaimIn(cl);
      if (n !== null) {
        if (/خسر|خسرت/.test(cl)) { teamGoals = n; goalsId = pos.length > 1 ? pos[1].id : pair[1]; }
        else if (/فاز|فازت|تغلب|انتصر|اكتسح|سحق|حسم|تعادل|يتقدم|يتفوق|تتقدم|تتفوق/.test(cl)) { teamGoals = n; goalsId = firstId; }
      }
    }
    out.push({ clause: cl, framing, pair, firstId, score, teamGoals, goalsId, oriented: false });
  }
  // 2026-11-28 (audit F1) — CROSS-CLAUSE pair resolution: a worded
  // score in a clause that names one team, when the whole draft
  // names exactly TWO teams (so the pair is unambiguous). The other
  // team is the draft's subject (headline / other clause). Worded
  // scores are winner-first ("بثلاثة أهداف دون رد" = the winner's
  // three), so firstId is the WINNER: a win verb means the subject
  // (the team NOT in the clause) won; a defeat verb means the named
  // team won. A clause with both verbs, or neither, is ambiguous
  // and stays unresolved (fail open, as before). DIGIT pairs are
  // NOT resolved here: "خسر 3-0" vs "خسر 0-3" are both live
  // conventions and the order cannot be disambiguated from the
  // clause alone — the pure direction guard (checkResultDirection)
  // covers digit pairs verb-first instead, with no digit-order
  // assumption. A roundup (4+ teams) never resolves: the pair would
  // be a guess.
  if (unpaired.length) {
    const draftTeams = arTeamPositions(text);
    const draftIds = [...new Set(draftTeams.map((t) => t.id))];
    if (draftIds.length === 2) {
      for (const u of unpaired) {
        if (!u.score || !u.worded) continue;
        if (u.pos.length !== 1) continue;
        const named = u.pos[0].id;
        const other = draftIds.find((id) => id !== named);
        if (!other) continue;
        const win = AR_WIN_VERB_RE.test(u.cl);
        const lose = AR_LOSE_VERB_RE.test(u.cl);
        if (win === lose) continue;
        let framing = u.framing;
        if (!framing && u.score) framing = "score";
        if (!framing || framing === "half") continue;
        out.push({ clause: u.cl, framing, pair: [named, other].sort(), firstId: win ? other : named, score: u.score, teamGoals: null, goalsId: null, oriented: true });
      }
    }
  }
  return out;
}
// Pairs whose result claims carry NO score anywhere in the draft —
// the scoreless-result shape ("بنتيجة غير معروفة"). Per-PAIR, not
// per-claim: a headline ("ليفربول يفوز على أرسنال") routinely omits
// the score the body carries, so a pair fails only when NONE of its
// claims (headline + body) has a score or a goal count. A preview
// ("يواجه/يستضيف") has no final/current framing, so it never
// triggers. Pure — shared by the FotMob-backed gate below (draft
// level, before any fetch) and the breaking path's pure check.
function scorelessResultPairs(headline, body) {
  const claims = extractScoreClaims(headline, body);
  const scored = new Set(), all = new Set();
  for (const c of claims) {
    if (c.framing !== "final" && c.framing !== "current") continue;
    const k = [...c.pair].sort().join("|");
    all.add(k);
    if (c.score || (c.teamGoals !== null && c.teamGoals !== undefined)) scored.add(k);
  }
  return [...all].filter((k) => !scored.has(k));
}
// Pure no-score check for paths without a FotMob lookup (breaking):
// a result post must carry a score, even when the match cannot be
// looked up. Returns {ok:true} or {ok:false, bad}.
function checkResultHasScore(headline, body) {
  const bad = scorelessResultPairs(headline, body);