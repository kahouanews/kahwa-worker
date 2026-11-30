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
        const gGoals = gIsHome ? homeScore : awayScore;
        if (gGoals !== c.teamGoals) {
          return { ok: false, reason: "goal-count", bad: ["goals:" + c.pair.join("|") + " claimed " + c.teamGoals + " live " + gGoals + (finished ? " FT" : " live")] };
        }
      }
      continue; // pairing verified, no scoreline to check
    }
    if (c.framing === "half") {
      if (!det) det = await fmDetails(env, entry.id);
      const ht = fmHalfTimeScore(det);
      if (!ht) { anyFailopen = true; continue; }
      const firstHt = firstIsHome === null ? null : (firstIsHome ? ht.home : ht.away);
      const secondHt = firstIsHome === null ? null : (firstIsHome ? ht.away : ht.home);
      if (firstHt === null || firstHt !== c.score.a || secondHt !== c.score.b) {
        return { ok: false, reason: "live-score", bad: ["ht:" + c.pair.join("|") + " claimed " + c.score.a + "-" + c.score.b + " ht " + firstHt + "-" + secondHt] };
      }
      continue;
    }
    if (homeScore === null || awayScore === null || firstIsHome === null) { anyFailopen = true; continue; }
    const firstScore = firstIsHome ? homeScore : awayScore;
    const secondScore = firstIsHome ? awayScore : homeScore;
    if (firstScore !== c.score.a || secondScore !== c.score.b) {
      return { ok: false, reason: "live-score", bad: ["score:" + c.pair.join("|") + " claimed " + c.score.a + "-" + c.score.b + " live " + firstScore + "-" + secondScore + (finished ? " FT" : " live")] };
    }
  }
  // Fail CLOSED on outage: a score claim that cannot be verified
  // because FotMob is unreachable must not post as-is (a missed post
  // beats a wrong score). Data-gap fail-open below is unchanged.
  if (verifyDown) return { ok: false, reason: "live-unverifiable", bad: ["fotmob-unreachable"] };
  if (anyFailopen) log("slot_live_failopen", { ...base, reason: "fotmob fetch/details unavailable for a claim, posted as-is" });
  return { ok: true, checked: true, failopen: anyFailopen };
}

// ---------- Man City result-claims gate (2026-11-29) ----------
// Trio design (mancity-comparison.md §5-§7 + §9 addendum): a finished
// result claim in a slot draft (scoreline + direction, month, form
// counts, manager+club) is verified against the live SCHEDULE —
// ESPN first, FotMob fallback — before the slot is accepted. The
// Man City post (27 Nov 2026, post 122115038163518080) inverted a
// result (Liverpool 0-3 City, 11 Oct 2026, posted as a 3-0 City
// defeat in November) and no gate saw it: checkFactDate (PR #91,
// not live on 27 Nov) is BG-scoped and passes this caption ([verify]
// 29 Nov: the real checkFactDate on the caption -> {ok:true}); the
// live gate only checks scores framed current/final against
// today/yesterday's FotMob bundles, and a 47-day-old fixture is
// outside its window. This gate closes that hole.
// Placement: slotLadder, right after the checkWriterMeaning block,
// before checkSlotFacts — checkFactDate does not exist on main
// (PR #91 unmerged), and checkWriterMeaning is sync so the async
// gate cannot live inside it. Fail is Grade C (re-pick, never
// repair), like every other invented-fact gate in this file.
// Scope limits (v1, documented in the PR body): the FotMob fallback
// is date-bounded (exact day, or today/yesterday — the day-bundle
// route has no team schedule, so a 90-day bundle scan would eat the
// subrequest budget); ESPN is the workhorse. Teams with no Latin
// name in MATCH_TEAMS_EN cannot be resolved by either leg — a
// result claim naming one fails closed (result_unresolved, Opus-2
// (e)); extending MATCH_TEAMS_EN for bra.1/por.1/tur.1/sco.1/arg.1
// clubs is the follow-up that shrinks that rate. R5 manager checks
// cover verified pairs only (Maresca+City); no live manager source
// exists (ESPN teams/382 returns coaches:null, FotMob /api/teams
// 404s). A shootout tally and the shootout winner are NOT verifiable
// (no shootout detail in the schedule payload) — the gate verifies
// the FT-draw premise + the month instead, and logs
// shootout_tally_unverified on a pass. Fable's retry-with-facts is NOT
// implemented in v1 (it needs a prompt change): when stripping
// leaves nothing, the ladder advances instead — the convergent
// effect (no bad post publishes) is the same. Opus's hold timings
// (15 min x2; Opus-2: 10 min x1) were considered and NOT adopted:
// the §6 pick is Fable/GPT-6.2 drop-and-advance.
// ESPN team ids, seeded 29 Nov 2026 from live site.api.espn.com
// league team lists, matched against the worker's LONGEST Latin
// name per Arabic id (arToLatinTeamMap returns the longest —
// only its espnTeamKey is ever queried at runtime).
// Key = espnTeamKey(longest Latin). Only CONFIDENT exact matches
// are embedded; ambiguous or unmatched teams stay unmapped and
// fall back to FotMob in checkResultClaims (fail-closed).
// Egypt (egy.1) and Algeria (alg.1) have NO ESPN league on
// site.api — those teams are unmapped by design.
// Refresh yearly: promotion/relegation rots this table.
const ESPN_TEAM_IDS = {
  "abha": ["ksa.1", "21833"], // Abha <- abha (ابها)
  "ajax": ["ned.1", "139"], // Ajax Amsterdam <- ajax (اياكس)
  "al ahli jeddah": ["ksa.1", "8346"], // Al Ahli <- al ahli jeddah (الاهلي)
  "al ettifaq": ["ksa.1", "8363"], // Al Ettifaq <- al ettifaq (الاتفاق)
  "al faisaly": ["ksa.1", "21446"], // Al Faisaly <- al faisaly (الفيسلي)
  "al fateh": ["ksa.1", "13033"], // Al Fateh <- al fateh fc (الفتح)
  "al fayha": ["ksa.1", "21827"], // Al Fayha <- al fayha (الفيحاء)
  "al hazem": ["ksa.1", "21964"], // Al Hazem <- al hazem (الحسم)
  "al hilal saudi": ["ksa.1", "929"], // Al Hilal <- al hilal saudi fc (الهلال)
  "al ittihad": ["ksa.1", "2276"], // Al Ittihad <- al ittihad fc (الاتحاد)
  "al khaleej": ["ksa.1", "21829"], // Al Khaleej <- al khaleej (الخليج)
  "al kholood": ["ksa.1", "22028"], // Al Kholood <- al kholood (الخلود)
  "al nassr": ["ksa.1", "817"], // Al Nassr <- al nassr fc (النسر)
  "al qadisiyah": ["ksa.1", "22022"], // Al Qadsiah <- al qadisiyah (القادسيه)
  "al riyadh": ["ksa.1", "21965"], // Al Riyadh <- al riyadh (الرياض)
  "al shabab": ["ksa.1", "793"], // Al Shabab <- al shabab (الشباب)
  "al taawoun": ["ksa.1", "18459"], // Al Taawoun <- al taawoun (التعاون)