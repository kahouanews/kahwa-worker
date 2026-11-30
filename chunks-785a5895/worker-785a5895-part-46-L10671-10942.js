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
  return bad.length ? { ok: false, bad: ["result-no-score:" + bad[0]] } : { ok: true };
}
// 2026-11-28 (audit F1) — SCORELINE-DIRECTION guard. The FotMob
// gate can only check a claim it extracts, and checkSlotFacts only
// checks that numbers appear SOMEWHERE in the source — neither ever
// checks WHO won. The live F1 post ("تلقى هزيمة بثلاثة أهداف دون رد
// أمام ليفربول") inverted a real 3-0 WIN into a defeat and every
// gate passed it. This guard compares the draft's winner — derived
// from the RESULT VERB, never from digit order (Arabic writers use
// both "خسر 3-0" and "خسر 0-3" for the same defeat) — against the
// winner stated in the SOURCE text (scoreline listing "Liverpool
// 0-3 Man City", "3-0 win over Liverpool", "City beat Liverpool
// 3-0", Arabic equivalents). It refuses ONLY when both winners are
// known and disagree; any unparseable side fails OPEN (the FotMob
// gate is the backstop for in-window matches). Pure — wired into
// checkWriterMeaning, so the ladder, the News/Haya path and breaking
// all get it. Grade C (re-pick, never repair).
function teamNameTokens(id) {
  const latin = arToLatinTeamMap().get(id) || "";
  return { lat: toksLatin(latin), ar: toksAr(id) };
}
function tokensContainSeq(hay, needle) {
  if (!needle.length) return false;
  for (let i = 0; i + needle.length <= hay.length; i++) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) { ok = false; break; }
    if (ok) return true;
  }
  return false;
}
function sentenceMentionsTeam(sentence, id, otherId) {
  const t = teamNameTokens(id);
  if (t.lat.length && tokensContainSeq(toksLatin(sentence), t.lat)) return true;
  if (t.ar.length && tokensContainSeq(toksAr(sentence), t.ar)) return true;
  // Distinctive single-token fallback ("City" for Manchester City,
  // "Como" for Como 1907): a token of this team that the OTHER team
  // does not share, so "United" can never stand for both Man Utd
  // and Newcastle United in the same pair.
  const other = teamNameTokens(otherId || "");
  const otherToks = new Set([...other.lat, ...other.ar]);
  const singles = [...new Set([...t.lat, ...t.ar])].filter((x) => x.length >= 4 && !otherToks.has(x));
  const hayLat = toksLatin(sentence), hayAr = toksAr(sentence);
  for (const x of singles) if (hayLat.includes(x) || hayAr.includes(x)) return true;
  return false;
}
function teamAltPatterns(id, otherId) {
  // Regex alternations matching the team in a source sentence:
  // {lat} for Latin text ("manchester city", "City"), {ar} for
  // Arabic text. BOTH sides are norm-folded the same way the text
  // they match is folded (toksLatin / normArKey), so a team with a
  // folded letter ("الزمالك" -> "السمالك") still matches. The Arabic
  // phrase is also tried without a leading ال (sources write
  // "لمانشستر سيتي" with the ل prefix attached).
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const t = teamNameTokens(id);
  const other = teamNameTokens(otherId || "");
  const otherToks = new Set([...other.lat, ...other.ar]);
  const latParts = [], arParts = [];
  if (t.lat.length > 1) latParts.push(t.lat.map(esc).join("\\s+"));
  else if (t.lat.length === 1) latParts.push(esc(t.lat[0]));
  if (t.ar.length > 1) arParts.push(t.ar.map(esc).join("\\s+"));
  else if (t.ar.length === 1) arParts.push(esc(t.ar[0]));
  if (t.ar.length > 1) {
    const noAl = [...t.ar];
    if (noAl[0].startsWith("ال")) noAl[0] = noAl[0].slice(2);
    if (noAl[0] !== t.ar[0]) arParts.push(noAl.map(esc).join("\\s+"));
  }
  for (const x of [...new Set([...t.lat])]) if (x.length >= 4 && !otherToks.has(x)) latParts.push(esc(x));
  for (const x of [...new Set([...t.ar])]) if (x.length >= 4 && !otherToks.has(x)) arParts.push(esc(x));
  return {
    lat: latParts.length ? "(?:" + latParts.join("|") + ")" : null,
    ar: arParts.length ? "(?:" + arParts.join("|") + ")" : null,
  };
}
function sourceWinnerForScore(src, pair, score) {
  // Winner of the given scoreline as stated in the source text, or
  // null when the source does not state it unambiguously. The
  // sentence must contain the same score pair (either orientation);
  // votes from every pattern must agree, else null (fail open).
  // Latin patterns run on the raw sentence, Arabic patterns on the
  // normArKey-folded sentence (verbs AND team names folded the same
  // way — "فاز" is "فاس" after folding, "الزمالك" is "السمالك").
  if (!score || score.a === score.b) return null;
  const [t1, t2] = pair;
  const a1 = teamAltPatterns(t1, t2), a2 = teamAltPatterns(t2, t1);
  const p1 = a1.lat, p2 = a2.lat, q1 = a1.ar, q2 = a2.ar;
  if ((!p1 || !p2) && (!q1 || !q2)) return null;
  const AR_WIN = normArKey("فاز|فازت|تغلب|تغلبت|انتصر|انتصرت|اكتسح|اكتسحت");
  const AR_LOSE = normArKey("خسر|خسرت");
  const AR_ON = normArKey("على|علي");
  const AR_AGAINST = normArKey("أمام|امام|من");
  const votes = new Set();
  const sentences = String(src || "").split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const raw of sentences) {
    const s = normDigitsStr(raw);
    const sn = normArKey(s);
    // The sentence must state the same scoreline — as digits
    // ("Liverpool 0-3 Man City") or in words (Arabic "بثلاثة أهداف
    // دون رد"). A worded source score has no digits to list, but the
    // verb patterns below still read the winner off it.
    const sWorded = wordedScoreIn(s);
    const hasScore = scorePairsIn(s).some((p) => (p.a === score.a && p.b === score.b) || (p.a === score.b && p.b === score.a))
      || (sWorded !== null && ((sWorded.a === score.a && sWorded.b === score.b) || (sWorded.a === score.b && sWorded.b === score.a)));
    if (!hasScore) continue;
    let m;
    // Listing: "Liverpool 0-3 Man City" / "Man City 3-0 Liverpool" (either script).
    if (p1 && p2) {
      m = s.match(new RegExp(p1 + "\\W{0,16}(\\d+)\\s*[-–:]\\s*(\\d+)\\W{0,16}" + p2, "iu"));
      if (m) votes.add(+m[1] > +m[2] ? t1 : +m[2] > +m[1] ? t2 : null);
      m = s.match(new RegExp(p2 + "\\W{0,16}(\\d+)\\s*[-–:]\\s*(\\d+)\\W{0,16}" + p1, "iu"));
      if (m) votes.add(+m[1] > +m[2] ? t2 : +m[2] > +m[1] ? t1 : null);
    }
    if (q1 && q2) {
      m = sn.match(new RegExp(q1 + "\\W{0,16}(\\d+)\\s*[-–:]\\s*(\\d+)\\W{0,16}" + q2, "u"));
      if (m) votes.add(+m[1] > +m[2] ? t1 : +m[2] > +m[1] ? t2 : null);
      m = sn.match(new RegExp(q2 + "\\W{0,16}(\\d+)\\s*[-–:]\\s*(\\d+)\\W{0,16}" + q1, "u"));
      if (m) votes.add(+m[1] > +m[2] ? t2 : +m[2] > +m[1] ? t1 : null);
    }
    if (p1 && p2) {
      // "3-0 win over Liverpool" — the named team LOST.
      m = s.match(new RegExp("(\\d+)\\s*[-–:]\\s*(\\d+)\\s+(?:win|victory|triumph)\\s+(?:over|against|versus|vs\\.?)\\s+" + p1, "iu"));
      if (m) votes.add(t2);
      m = s.match(new RegExp("(\\d+)\\s*[-–:]\\s*(\\d+)\\s+(?:win|victory|triumph)\\s+(?:over|against|versus|vs\\.?)\\s+" + p2, "iu"));
      if (m) votes.add(t1);
      // "Man City beat Liverpool 3-0" (score elsewhere in the sentence).
      m = s.match(new RegExp(p1 + "\\s+(?:beat|beats|defeated|thrashed|edged|downed|overcame)\\s+" + p2, "iu"));
      if (m) votes.add(t1);
      m = s.match(new RegExp(p2 + "\\s+(?:beat|beats|defeated|thrashed|edged|downed|overcame)\\s+" + p1, "iu"));
      if (m) votes.add(t2);
      // "Liverpool lost 3-0 to Man City" — the named team LOST.
      m = s.match(new RegExp(p1 + "\\s+(?:lost|fell)\\s+(?:\\d+\\s*[-–:]\\s*\\d+\\s+)?to\\s+" + p2, "iu"));
      if (m) votes.add(t2);
      m = s.match(new RegExp(p2 + "\\s+(?:lost|fell)\\s+(?:\\d+\\s*[-–:]\\s*\\d+\\s+)?to\\s+" + p1, "iu"));
      if (m) votes.add(t1);
    }
    if (q1 && q2) {
      // Arabic is verb-first: "فاز مانشستر سيتي على ليفربول" /
      // "خسر ليفربول أمام مانشستر سيتي".
      m = sn.match(new RegExp(`(?:${AR_WIN})\\s+${q1}\\s+(?:${AR_ON})\\s+${q2}`, "u"));
      if (m) votes.add(t1);
      m = sn.match(new RegExp(`(?:${AR_WIN})\\s+${q2}\\s+(?:${AR_ON})\\s+${q1}`, "u"));
      if (m) votes.add(t2);
      m = sn.match(new RegExp(`(?:${AR_LOSE})\\s+${q1}\\s+(?:${AR_AGAINST})\\s+${q2}`, "u"));
      if (m) votes.add(t2);
      m = sn.match(new RegExp(`(?:${AR_LOSE})\\s+${q2}\\s+(?:${AR_AGAINST})\\s+${q1}`, "u"));
      if (m) votes.add(t1);
    }
  }
  votes.delete(null);
  if (votes.size !== 1) return null;
  return [...votes][0];
}
function draftWinnerForClaim(claim) {
  // Winner implied by the DRAFT claim, or null when it cannot be
  // determined. Worded scores are winner-first ("بهدفين نظيفين" =
  // the winner's two): a win verb means the first-named/subject team
  // won, a defeat verb means the OTHER team won. Digit pairs are
  // written in first-named-team order (existing convention), so the
  // winner is simply the side with more goals. Cross-clause claims
  // (oriented: true) already carry firstId = winner.
  const { score, pair, firstId, clause } = claim;
  if (!score || score.a === score.b) return null;
  const other = pair.find((id) => id !== firstId) || null;
  if (!other) return null;
  if (claim.oriented) return score.a > score.b ? firstId : other;
  if (scorePairsIn(clause).length) return score.a > score.b ? firstId : other;
  const win = AR_WIN_VERB_RE.test(clause);
  const lose = AR_LOSE_VERB_RE.test(clause);
  if (win && !lose) return firstId;
  if (lose && !win) return other;
  return null;
}
function checkResultDirection(headline, body, item) {
  const claims = extractScoreClaims(headline, body);
  const src = cleanText(item?.title || "") + "\n" + slotSourceText(item || {});
  for (const c of claims) {
    const dw = draftWinnerForClaim(c);
    if (!dw) continue;
    const sw = sourceWinnerForScore(src, c.pair, c.score);
    if (!sw) continue;
    if (sw !== dw) return { ok: false, bad: [`direction:${c.pair.join("|")} draft-winner=${dw} source-winner=${sw}`] };
  }
  // Digit cross-clause claims: extractScoreClaims deliberately does
  // NOT resolve digit pairs across clauses (ambiguous conventions),
  // so they are scanned here — the winner comes from the VERB alone,
  // never from the digit order, and the source winner from the
  // source listing/verb patterns. Same refusal shape as above.
  for (const dc of draftDigitCrossClaims(headline, body)) {
    const sw = sourceWinnerForScore(src, dc.pair, dc.score);
    if (!sw) continue;
    if (sw !== dc.winner) return { ok: false, bad: [`direction:${dc.pair.join("|")} draft-winner=${dc.winner} source-winner=${sw}`] };
  }
  return { ok: true };
}
// Digit score in a clause naming one team, draft naming exactly two:
// {pair, score, winner}. The winner is read off the verb + the named
// team's role: subject ("فاز ليفربول 3-0") vs opponent ("فاز 3-0 على
// ليفربول" / "تلقى هزيمة 3-0 أمام ليفربول"). Unknown role -> skipped
// (fail open). The digit order itself is never trusted.
function digitCrossWinner(clause, namedId, otherId, isWin) {
  const phrase = toksAr(namedId).join(" ");
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");