  if (!diag.ok) failedAt = "diagnose";
  // 2026-11-23 (posts 122113745997518080 + 122113770801518080):
  // canonicalize names + gender-agreement gate FIRST, so the fact
  // check, the match-dup check and the posted message all see the
  // fixed text. A gender fail is Grade C (re-pick, never repair).
  if (diag.ok) {
    const fin = finalizeSlotText(diag.headline, diag.body, cur);
    if (!fin.gender.ok) {
      log("slot_gender_fail", { ...base, pick: pickNo, bad: fin.gender.bad.join(",").slice(0, 120), ...tag });
      diag = { ...diag, ok: false, reason: "gender-check" };
      failedAt = "gender";
    } else {
      if (fin.fixed.length) log("slot_name_fix", { ...base, pick: pickNo, fixed: fin.fixed.join(","), ...tag });
      diag = { ...diag, headline: fin.headline, body: fin.body };
    }
  }
  if (diag.ok) {
    // 2026-11-24 (Senegal/CAS): restoration-verb + why-context +
    // staleness gates. Grade C (re-pick, never repair) — same
    // doctrine as fact/gender: the repair preserves wording literally.
    const wm = checkWriterMeaning(diag.headline, diag.body, cur);
    if (!wm.ok && wm.reason === "fact-date-unsupported") {
      // 2026-11-29 (audit Pass C N1): unsupported background month —
      // delete the marker deterministically and re-run the gate; the
      // post ships stripped, it is never dropped for this.
      const stripped = stripFactDateUnsupported(diag.headline, diag.body, cur);
      if (stripped) {
        log("fact_date_stripped", { ...base, pick: pickNo, bad: (wm.bad || []).join(",").slice(0, 120), ...tag });
        diag = { ...diag, headline: stripped.headline, body: stripped.body };
      } else {
        log("slot_fact_date_fail", { ...base, pick: pickNo, bad: (wm.bad || []).join(",").slice(0, 120), ...tag });
        diag = { ...diag, ok: false, reason: wm.reason };
        failedAt = "writer";
      }
    } else if (!wm.ok) {
      log(wm.reason === "stale-framing" || wm.reason === "stale-current-scores" ? "slot_stale_fail" : wm.reason === "headline-body-current" ? "slot_current_fail" : wm.reason === "fact-date" ? "slot_fact_date_fail" : "slot_restoration_fail", { ...base, pick: pickNo, bad: wm.bad.join(",").slice(0, 120), ...tag });
      diag = { ...diag, ok: false, reason: wm.reason };
      failedAt = "writer";
    }
  }
  if (diag.ok) {
    // 2026-11-29 (Man City audit): result-claims gate — verify a
    // finished scoreline / form count / manager pairing against the
    // live schedule (ESPN first, FotMob fallback) before the slot
    // is accepted. A fail is Grade C (re-pick, never repair), like
    // every other invented-fact gate. A strippable fail removes the
    // offending clause(s) and re-runs the writer + result gates
    // once on the stripped text (Opus strip-and-rerun).
    rc = await checkResultClaims(env, diag.headline, diag.body, cur, Date.now(), base);
    if (!rc.ok && rc.stripped) {
      log("slot_result_stripped", { ...base, pick: pickNo, reason: rc.reason, stripped: (rc.bad || []).join(",").slice(0, 120), ...tag });
      diag = { ...diag, headline: rc.stripped.headline, body: rc.stripped.body };
      const wm2 = checkWriterMeaning(diag.headline, diag.body, cur);
      if (!wm2.ok) {
        diag = { ...diag, ok: false, reason: wm2.reason };
        failedAt = "writer";
      } else {
        rc = await checkResultClaims(env, diag.headline, diag.body, cur, Date.now(), base);
      }
    }
    if (diag.ok && !rc.ok) {
      log("slot_result_claims_fail", { ...base, pick: pickNo, reason: rc.reason, bad: (rc.bad || []).join(",").slice(0, 120), ...tag });
      diag = { ...diag, ok: false, reason: rc.reason };
      failedAt = "rc";
    }
  }
  if (diag.ok) {
    const fc = checkSlotFacts(diag.headline, diag.body, cur);
    if (!fc.ok) {
      factBad = fc.bad;
      diag = { ...diag, ok: false, reason: "fact-check" };
      failedAt = "facts";
    } else {
      // 2026-11-25 (Gordon live-score incident): verify any score /
      // fixture claim against FotMob live data BEFORE the match-dedup
      // accept. A stale 1-0 presented as "current", or an unfinished
      // match presented as a finished result, is Grade C (re-pick,
      // never repair). Fetch failure fails OPEN (post as-is, logged).
      const live = await checkLiveMatchFacts(env, diag.headline, diag.body, cur, Date.now(), base);
      if (!live.ok) {
        log(live.reason === "fixture-pairing" ? "slot_fixture_fail" : "slot_live_score_fail", { ...base, pick: pickNo, bad: (live.bad || []).join(",").slice(0, 120), ...tag });
        diag = { ...diag, ok: false, reason: live.reason };
        failedAt = "live";
        liveReason = live.reason;
      } else {
        // MATCH-DEDUP post-time check (2026-11-23): the Arabic text's
        // pair. Catches the roundup case (feed item was a multi-match
        // article, so the pick-time check saw no pair) and any
        // pick-time miss. A hit is Grade C -> re-pick below.
        const mk = extractMatchKey(diag.headline + "\n" + diag.body, "ar");
        // F-WAVE F-18 (27 Nov 2026): check the KNOWN item key too.
        // The LLM text can use a team alias extractMatchKey misses
        // (null), so a text-only check let a posted match through
        // while cur.matchKey — stashed at pick time — was never
        // compared against the registry.
        const knownMk = cur.matchKey || null;
        if (knownMk && (matchKeySet.has(knownMk) || rejectedMatchKeys.has(knownMk))) {
          log("slot_match_dup", { ...base, pick: pickNo, key: knownMk, known: true, ...tag });
          rejectedMatchKeys.add(knownMk);
          diag = { ...diag, ok: false, reason: "match-dup" };
          failedAt = "match-dup";
          matchDup = true;
        } else if (mk) {
          acceptedMatchKey = mk;
          if (matchKeySet.has(mk) || rejectedMatchKeys.has(mk)) {
            log("slot_match_dup", { ...base, pick: pickNo, key: mk, ...tag });
            rejectedMatchKeys.add(mk);
            acceptedMatchKey = null;
            diag = { ...diag, ok: false, reason: "match-dup" };
            failedAt = "match-dup";
            matchDup = true;
          }
        }
      }
    }
  }
  if (diag.ok) return { ok: true, headline: diag.headline, body: diag.body, matchKey: acceptedMatchKey, headlineRatio: diag.headlineRatio, bodyRatio: diag.bodyRatio };
  return { ok: false, reason: diag.reason, rc, failedAt, matchDup, liveReason, factBad, headline: diag.headline, body: diag.body, headlineRatio: diag.headlineRatio, bodyRatio: diag.bodyRatio };
}

// Maps a failed runSlotPickChain result onto the repair leg's
// bookkeeping (rFactFailed/rMatchDup/rLiveFailed/rLiveReason) and
// emits the slot_fact_fail log the chain deliberately withholds
// (the main leg logs it inline instead — see runSlotPickChain).
function repairFailState(g, base, pickNo) {
  const st = { rdiag: { ok: false, reason: g.reason, headline: g.headline, body: g.body, headlineRatio: g.headlineRatio, bodyRatio: g.bodyRatio }, rFactFailed: false, rMatchDup: false, rLiveFailed: false, rLiveReason: "" };
  if (g.failedAt === "facts") {
    log("slot_fact_fail", { ...base, pick: pickNo, bad: (g.factBad || []).join(",").slice(0, 120), repaired: true });
    st.rFactFailed = true;
  } else if (g.failedAt === "live") {
    st.rLiveFailed = true; st.rLiveReason = g.liveReason; st.rFactFailed = true;
  } else if (g.failedAt === "match-dup") {
    st.rMatchDup = true; st.rFactFailed = true;
  }
  return st;
}

async function slotLadder(env, page, date, picked, seen, base, attempt, extraMatches = new Set(), newerItems = []) {
  const deadline = Date.now() + SLOT_LADDER_DEADLINE_MS;
  let cur = picked, curSeen = seen;
  const excluded = new Set();
  let repairs = 0;
  // Man City gate v2 (TQ2): ONE retry per slot in total, shared by
  // all picks and both legs.
  let resultRetryUsed = false;
  let best = null;
  // MATCH-DEDUP (2026-11-23): the registry of team pairs posted in
  // the last 72 h, plus pairs posted by THIS burst call (in-memory),
  // plus pairs rejected earlier in THIS slot run (a rejected pick
  // never posts, so it is not in the registry yet, but a re-pick of
  // the same match in the same slot must still be blocked). A
  // match-dup is Grade C (re-pick, never repair: the repair prompt
  // preserves the match).
  const matches = await loadPostedMatches(env, page);
  const matchKeySet = new Set(matches.map((e) => e.m));
  for (const k of extraMatches) matchKeySet.add(k);
  const rejectedMatchKeys = new Set();
  // Audit E6 (27 Nov 2026): the developing-story pool rides along —
  // the initial pick's pool arrives in newerItems, each re-pick
  // refreshes it from its own pickFreshItem call, so the publish-time
  // freshness re-check in postPickedItem sees the freshest pool.
  let ladNewer = newerItems || [];
  for (let p = 0; p < SLOT_LADDER_MAX_PICKS; p++) {
    if (Date.now() > deadline) { log("slot_failed", { ...base, reason: "slot deadline (60s), ladder stopped", picks: p, repairs }); break; }
    // returnBest: the ladder grades the best failed draft itself (Grade B
    // -> repair, Grade C -> re-pick) instead of receiving a bare null.
    let llmText = await callLLM(env, cur, { systemPrompt: LLM_SLOT_PROMPT, arabicOnly: true, returnBest: true });
    let g = await runSlotPickChain(env, cur, base, p + 1, llmText, false, { matchKeySet, rejectedMatchKeys });
    if (g.ok) {
      return { ok: true, picked: cur, seen: curSeen, message: buildMessage("sports", g.headline, g.body, cur.sourceName), llmText, matchKey: g.matchKey || cur.matchKey || null, newerItems: ladNewer };
    }
    if (g.failedAt === "facts") log("slot_fact_fail", { ...base, pick: p + 1, bad: (g.factBad || []).join(",").slice(0, 120) });
    let diag = { ok: false, reason: g.reason, headline: g.headline, body: g.body, headlineRatio: g.headlineRatio, bodyRatio: g.bodyRatio };
    let retryFailedThisPick = false;