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
  const ph = phrase.split(" ").map(esc).join("\\s+");
  const norm = normArKey(clause);
  // Verbs AND prepositions are normArKey-folded before matching
  // ("فاز" is "فاس" after folding — testing the raw verb against
  // folded text never matches).
  const verbs = normArKey("فاز|فازت|خسر|خسرت|انتصر|انتصرت|تغلب|تغلبت|اكتسح|اكتسحت|سحق|سحقت|حسم|حسمت|سقط|سقطت|تلقى|تلقت");
  const preps = normArKey("أمام|امام|على|علي|ضد|من");
  const subj = new RegExp(`(?:${verbs})\\s+(?:ال)?${ph}`).test(norm);
  const opp = new RegExp(`(?:${preps})\\s+(?:ال)?${ph}`).test(norm);
  if (subj && !opp) return isWin ? namedId : otherId;
  if (opp && !subj) return isWin ? otherId : namedId;
  return null;
}
function draftDigitCrossClaims(headline, body) {
  const text = (headline || "") + "\n" + (body || "");
  const clauses = text.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  const draftTeams = arTeamPositions(text);
  const draftIds = [...new Set(draftTeams.map((t) => t.id))];
  if (draftIds.length !== 2) return [];
  const out = [];
  for (const cl of clauses) {
    const digits = scorePairsIn(cl);
    if (!digits.length) continue;
    if (extractMatchTeams(cl, "ar")) continue; // paired already — covered by extractScoreClaims above
    const pos = arTeamPositions(cl);
    if (pos.length !== 1) continue;
    const named = pos[0].id;
    const other = draftIds.find((id) => id !== named);
    if (!other) continue;
    const win = AR_WIN_VERB_RE.test(cl);
    const lose = AR_LOSE_VERB_RE.test(cl);
    if (win === lose) continue;
    const winner = digitCrossWinner(cl, named, other, win);
    if (!winner) continue;
    out.push({ pair: [named, other].sort(), score: digits[0], winner });
  }
  return out;
}
// Roundup framing: the draft says it is reporting PAST results
// ("نتائج الأمس"), so a yesterday-bundle match is legitimate there.
// NOTE: matched against normTemporalAr output (أ->ا, ى->ي, tashkeel
// stripped), so the patterns use ا/ي forms, never أ/ى.
const ROUNDUP_MARKER_RE = /(نتائج (الامس|الليلة|امس)|حصيلة|مباريات الامس)/;
function isRoundupDraft(headline, body) {
  const t = normTemporalAr((headline || "") + " " + (body || ""));
  if (ROUNDUP_MARKER_RE.test(t)) return true;
  return /(^|[^\u0600-\u06FF])امس([^\u0600-\u06FF]|$)/.test(t);
}
// Async live gate: verify every score/fixture claim in the draft
// against FotMob. Returns {ok:true, checked} or {ok:false, reason,
// bad} with reason in live-score | result-finality | fixture-pairing
// | goal-count | result-no-score | result-stale-event
// | goal-count (all Grade C — see gradeSlotDiag). Never throws; a
// fetch failure fails OPEN ({ok:true, checked:false, failopen:true}
// + a slot_live_failopen log from the caller-side log below).
// 2026-11-26 (radical freshness fix, audit B H5): EXCEPT a FotMob
// bundle-fetch failure, which now fails CLOSED as
// {ok:false, reason:"live-unverifiable"} — see verifyDown below.
async function checkLiveMatchFacts(env, headline, body, item, nowMs, base = {}) {
  const claims = extractScoreClaims(headline, body);
  if (!claims.length) return { ok: true, checked: false };
  // 2026-11-26 (Lille post 122114555499518080): a result framed with
  // NO score at all ("بنتيجة غير معروفة") — a result post MUST carry
  // a verified score. Applied per claim INSIDE the loop (after the
  // result-finality + stale-event blocks), so the reason stays
  // precise: live -> result-finality, stale -> result-stale-event,
  // finished + fresh -> result-no-score. Roundup drafts are exempt
  // (a scoreless draw line is a legitimate roundup line), same as
  // the stale rule. Grade C (re-pick, never repair).
  const roundup = isRoundupDraft(headline, body);
  // scorelessResultPairs returns sorted-joined key strings
  // ("بايرن ميونخ|ليل"); pairKey must produce the same shape.
  const pairKey = (pr) => [...pr].sort().join("|");
  const scoreless = new Set(scorelessResultPairs(headline, body));
  const dates = fmSearchDates(nowMs === undefined ? Date.now() : nowMs);
  const todayStr = fmDateStr(new Date(nowMs === undefined ? Date.now() : nowMs));
  const latin = arToLatinTeamMap();
  let anyFailopen = false;
  // 2026-11-26 (radical freshness fix, audit B H5): verifyDown is set
  // ONLY when the FotMob bundle fetch itself fails (service down).
  // Unmapped teams / missing details stay fail-open (data gap, not
  // outage) — see the slot_live_failopen log below.
  let verifyDown = false;
  for (const c of claims) {
    const lats = c.pair.map((id) => latin.get(id)).filter(Boolean);
    if (lats.length !== 2) { anyFailopen = true; continue; }
    const firstLatin = latin.get(c.firstId);
    const { entry, fetchFailed, entryDate } = await fmFindMatchEntry(env, lats[0], lats[1], dates);
    if (fetchFailed && !entry) { verifyDown = true; anyFailopen = true; continue; }
    if (!entry) {
      return { ok: false, reason: "fixture-pairing", bad: ["fixture:" + c.pair.join("|")] };
    }
    // Live/final score from the day-bundle entry; matchDetails only
    // when the bundle carries no scores (unstarted match, thin feed).
    let finished = entry.status?.finished;
    let homeScore = typeof entry.home?.score === "number" ? entry.home.score : null;
    let awayScore = typeof entry.away?.score === "number" ? entry.away.score : null;
    let det = null;
    if (homeScore === null || awayScore === null) {
      det = await fmDetails(env, entry.id);
      if (det) {
        const t = det.header?.teams || [];
        if (typeof t[0]?.score === "number") homeScore = t[0].score;
        if (typeof t[1]?.score === "number") awayScore = t[1].score;
        if (typeof det.header?.status?.finished === "boolean") finished = det.header.status.finished;
      }
    }
    // Which side is the first-named team? (FotMob home/away order is
    // the fixture's, not the draft's.)
    const firstKey = firstLatin ? fmTeamKey(firstLatin).k : "";
    const homeKey = fmTeamKey(entry.home?.name || "").k;
    const awayKey = fmTeamKey(entry.away?.name || "").k;
    let firstIsHome = null;
    if (firstKey && firstKey === homeKey) firstIsHome = true;
    else if (firstKey && firstKey === awayKey) firstIsHome = false;
    if (c.framing === "final" && finished !== true) {
      // Unfinished match presented as a finished result — fails even
      // when the live score happens to match (Gordon/Slavia: live
      // 0-0 at post time, final 0-1). No score needed for this verdict.
      return { ok: false, reason: "result-finality", bad: ["unfinished:" + c.pair.join("|")] };
    }
    if (finished === true && entryDate && entryDate < todayStr && !isRoundupDraft(headline, body)) {
      // 2026-11-26 (Lille post): the match finished 25 Nov ~22:00Z
      // and the post went out 26 Nov 09:36Z as fresh news — the slot
      // age gate only keys on the ARTICLE's pubDate, never the event.
      // A finished match from an earlier FotMob bundle is stale as a
      // standalone result post; a roundup ("نتائج الأمس") is exempt.
      // Grade C (re-pick, never repair).
      return { ok: false, reason: "result-stale-event", bad: ["stale-event:" + c.pair.join("|") + " " + entryDate] };
    }
    if (!roundup && scoreless.has(pairKey(c.pair))) {
      // 2026-11-26 (Lille post): a result post must carry a verified
      // score. Fires here, after finality + stale, so a live match
      // still reports result-finality and a stale match still
      // reports result-stale-event. Roundups exempt.
      const bad = ["no-score:" + pairKey(c.pair)];
      log("slot_live_score_fail", { reason: "result-no-score", bad });
      return { ok: false, reason: "result-no-score", bad };
    }
    if (!c.score) {
      // Bare goal-count claim (2026-11-26, Isak post): the named
      // team's total goals, verified against the live/final score
      // already fetched — same data, no extra call. A mismatch is
      // Grade C (re-pick, never repair), same as live-score.
      if (c.teamGoals !== null && c.teamGoals !== undefined) {
        if (homeScore === null || awayScore === null) { anyFailopen = true; continue; }
        const gLatin = c.goalsId ? latin.get(c.goalsId) : null;
        const gKey = gLatin ? fmTeamKey(gLatin).k : firstKey;
        let gIsHome = null;
        if (gKey && gKey === homeKey) gIsHome = true;
        else if (gKey && gKey === awayKey) gIsHome = false;
        if (gIsHome === null) { anyFailopen = true; continue; }