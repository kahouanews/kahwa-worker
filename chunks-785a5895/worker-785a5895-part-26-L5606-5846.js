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
    // 2026-11-29 (Man City gate v2, trio TQ2/TQ4): ONE retry per
    // slot, shared by all picks and both legs. Fires only on an
    // RC fail with facts (strip left nothing or the re-run still
    // failed) while the 60 s deadline still holds. The retry draft
    // runs the FULL chain as a fresh pick; if it fails any gate
    // the pick is done (Grade C -> re-pick), never a second retry
    // and never a repair of the retry draft.
    if (g.failedAt === "rc" && resultRetryEligible(g.rc) && !resultRetryUsed && Date.now() < deadline) {
      resultRetryUsed = true;
      log("slot_result_retry", { ...base, pick: p + 1, reason: g.rc.reason, source: g.rc.facts.source, leg: "main" });
      const retryText = await callLLM(env, cur, { systemPrompt: LLM_SLOT_PROMPT + "\n\n" + resultFactsBlock(g.rc.facts), arabicOnly: true, returnBest: true });
      if (retryText) {
        llmText = retryText;
        const g2 = await runSlotPickChain(env, cur, base, p + 1, retryText, false, { matchKeySet, rejectedMatchKeys });
        if (g2.ok) {
          return { ok: true, picked: cur, seen: curSeen, message: buildMessage("sports", g2.headline, g2.body, cur.sourceName), llmText: retryText, matchKey: g2.matchKey || cur.matchKey || null, newerItems: ladNewer };
        }
        if (g2.failedAt === "facts") log("slot_fact_fail", { ...base, pick: p + 1, bad: (g2.factBad || []).join(",").slice(0, 120) });
        diag = { ok: false, reason: g2.reason, headline: g2.headline, body: g2.body, headlineRatio: g2.headlineRatio, bodyRatio: g2.bodyRatio };
        retryFailedThisPick = true;
        log("slot_result_retry_fail", { ...base, pick: p + 1, reason: g2.reason, source: g.rc.facts.source, leg: "main" });
      } else {
        log("slot_result_retry_fail", { ...base, pick: p + 1, reason: g.rc.reason, source: g.rc.facts.source, leg: "main" });
      }
    }
    const grade = gradeSlotDiag(diag);
    const ratio = Math.max(diag.headlineRatio || 0, diag.bodyRatio || 0);
    if (!best || ratio > best.ratio) best = { grade, ratio, leg: "main", reason: diag.reason };
    log("slot_grade", { ...base, pick: p + 1, grade, reason: diag.reason, ratio: +ratio.toFixed(2) });
    if (grade === "B" && llmText && repairs < SLOT_LADDER_MAX_REPAIRS && Date.now() < deadline && !retryFailedThisPick) {
      repairs++;
      const rep = await repairSlotLlm(env, cur, llmText);
      if (rep && rep.text) {
        // Man City gate v2 (TQ4/TQ5): the repaired draft runs the
        // same full chain as a fresh pick (repaired log tag), and
        // the retry fires on this leg too under the shared
        // one-per-slot budget.
        let rg = await runSlotPickChain(env, cur, base, p + 1, rep.text, true, { matchKeySet, rejectedMatchKeys });
        if (rg.ok) {
          return { ok: true, picked: cur, seen: curSeen, message: buildMessage("sports", rg.headline, rg.body, cur.sourceName), llmText: rep.text, matchKey: rg.matchKey || cur.matchKey || null, newerItems: ladNewer };
        }
        let rfs = repairFailState(rg, base, p + 1);
        let rdiag = rfs.rdiag;
        let rFactFailed = rfs.rFactFailed;
        let rMatchDup = rfs.rMatchDup;
        let rLiveFailed = rfs.rLiveFailed;
        let rLiveReason = rfs.rLiveReason;
        if (rg.failedAt === "rc" && resultRetryEligible(rg.rc) && !resultRetryUsed && Date.now() < deadline) {
          resultRetryUsed = true;
          log("slot_result_retry", { ...base, pick: p + 1, reason: rg.rc.reason, source: rg.rc.facts.source, leg: "repair" });
          const retryText2 = await callLLM(env, cur, { systemPrompt: LLM_SLOT_PROMPT + "\n\n" + resultFactsBlock(rg.rc.facts), arabicOnly: true, returnBest: true });
          if (retryText2) {
            const rg2 = await runSlotPickChain(env, cur, base, p + 1, retryText2, false, { matchKeySet, rejectedMatchKeys });
            if (rg2.ok) {
              return { ok: true, picked: cur, seen: curSeen, message: buildMessage("sports", rg2.headline, rg2.body, cur.sourceName), llmText: retryText2, matchKey: rg2.matchKey || cur.matchKey || null, newerItems: ladNewer };
            }
            rfs = repairFailState(rg2, base, p + 1);
            rdiag = rfs.rdiag; rFactFailed = rfs.rFactFailed; rMatchDup = rfs.rMatchDup; rLiveFailed = rfs.rLiveFailed; rLiveReason = rfs.rLiveReason;
            log("slot_result_retry_fail", { ...base, pick: p + 1, reason: rg2.reason, source: rg.rc.facts.source, leg: "repair" });
          } else {
            log("slot_result_retry_fail", { ...base, pick: p + 1, reason: rg.rc.reason, source: rg.rc.facts.source, leg: "repair" });
          }
        }
        const rgrade = rFactFailed ? "C" : gradeSlotDiag(rdiag);
        const rreason = rMatchDup ? "match-dup" : rLiveFailed ? rLiveReason : rFactFailed ? "fact-check" : rdiag.reason;
        const rratio = Math.max(rdiag.headlineRatio || 0, rdiag.bodyRatio || 0);
        if (rratio > best.ratio) best = { grade: rgrade, ratio: rratio, leg: rep.leg, reason: rreason };
        log("slot_grade", { ...base, pick: p + 1, grade: rgrade, reason: rreason, ratio: +rratio.toFixed(2), repaired: true });
      }
    }
    if (p === SLOT_LADDER_MAX_PICKS - 1) break;
    excluded.add(cur.hash);
    const r2 = await pickFreshItem(env, page, date, excluded, new Set([...rejectedMatchKeys, ...extraMatches]));
    if (!r2.picked) { log("slot_failed", { ...base, reason: "re-pick found no further candidate", picks: p + 1 }); break; }
    cur = r2.picked; curSeen = r2.seen;
    if (r2.allCandidates && r2.allCandidates.length) ladNewer = r2.allCandidates;
  }
  return { ok: false, reason: "arabic gate", grade: best ? best.grade : "C", bestRatio: best ? +best.ratio.toFixed(2) : 0, leg: best ? best.leg : "main", story: cur };
}

// Minimal text check for chat replies. Deliberately NOT validLlmText():
// a brain JSON reply is thousands of chars and would fail the 600-char
// cap. Content validation stays with the brain's _ask check().
function validChatText(t) {
  return typeof t === "string" && t.trim().length >= 10;
}

// Template fallback — pure feed data, no LLM. This is what saves
// the slot when the LLM is down, slow, rate-limited or key-dead.
function templateText(item) {
  const body = firstSentence(item.description, 220) || item.title;
  return body;
}

// Scheduled slot posts carry NO source-credit line either (owner rule,
// 19 Nov 2026): the news is a public fact, not one outlet's property.
// A "المصدر:" line is reserved for exclusive posts only; there is no
// exclusive path yet, so no post carries one today. sourceName stays in
// the signature for that future exclusive path.
function buildMessage(category, headline, body, sourceName) {
  const meta = CATEGORY_META[category];
  let msg = `${meta.emoji} ${headline}\n\n${body}\n\n${meta.hashtag}`;
  if (msg.length > MAX_POST_CHARS) {
    // Trim the body first; headline stays intact.
    const over = msg.length - MAX_POST_CHARS;
    const cutBody = body.slice(0, Math.max(0, body.length - over - 1)).trimEnd() + "…";
    msg = `${meta.emoji} ${headline}\n\n${cutBody}\n\n${meta.hashtag}`;
  }
  return msg;
}

// ------------------------------------------------------------------
// Facebook Graph API — POST /{page-id}/feed (immediate publish).
// The Worker posts IMMEDIATELY (published: true): it fires 30 min
// after the slot start, so the slot time has already passed and
// scheduling would only add delay. The scheduled-post buffer role
// belongs to the CircleCI primary leg. (Shape verified 2026-11-07:
// Graph API v26.0; scheduled_publish_time window 10 min–30 days
// per the Posts guide, 75 days per the API reference — plan on 30.)
// Error 368 (spam block) -> set the 48 h KV block flag, HANDOVER §3.
// ------------------------------------------------------------------

async function postToFacebook(env, category, message, link) {
  const meta = CATEGORY_META[category];
  const pageId = env[meta.pageIdVar];
  const token = env[meta.tokenVar];
  if (!pageId || !token) return { ok: false, code: "missing_page_binding", detail: meta.pageIdVar + "/" + meta.tokenVar };
  const version = env.FB_API_VERSION || "v26.0";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    // `link` is optional (slot/burst posts pass none). Desk posts
    // pass the primary official source URL: Facebook attaches it as
    // the link preview (P12-followup 2026-11-18, POST /desk-post).
    const params = new URLSearchParams({ message, access_token: token });
    if (link) params.set("link", link);
    const res = await fetch(`https://graph.facebook.com/${version}/${pageId}/feed`, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.id) {
      const err = j?.error || {};
      return { ok: false, code: String(err.code || res.status), detail: String(err.message || "facebook error").slice(0, 200), isBlock: err.code === 368 };
    }
    return { ok: true, postId: j.id };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------------
// SCHEDULER legs — the publishing/scheduling chain (REVISED
// 2026-11-08, Buffer-alternative research:
// ~/workspace/research_notes/buffer-alternative-free-replacement-20261107-2316/report.md).
// Ordered BEST → WEAKEST, automatic failover, same shape as the LLM
// legs (llmLegs): a leg is skipped when its test-first flag is off,
// it has no key/endpoint/webhook configured, or its breaker is OPEN.
// Rank 0 is the Graph API direct post (postToFacebook above — the
// Worker already posts this way; scheduled posts live on Facebook's
// own servers, so the buffer IS the first failover). Ranks 1–8 are
// the scheduler tools that hold/queue a post for a future time.
// Ranks 9–10 are manual-only LAST-RESORT legs (no call shape — no
// API on Free, so they cannot be automated; a human queues while
// the Graph API buffer covers the outage). They are used ONLY if
// all automated legs fail (owner decision 2026-11-08: if the manual
// legs cannot be made automatic, keep them manual).
// (720/mo): Activepieces + Make together = 2,000/mo (~3× need);
// the three micro-emergency legs combined (Status200 30 + Ampli 30
// + Zapier 100) = 160 posts ≈ 6.7 days. The Graph API buffer is
// kept ≥24 h deep at all times (GLUE.md §6). Already-queued posts
// are NEVER moved between legs (double-post risk): a leg's queue is
// that leg's responsibility; the sweep (GET /sweep) checks the Page
// feed by story_hash and only re-creates posts that actually missed.
// Do NOT change this order without re-reading the research report
// (its RANKED LIST is authoritative: Buffer → WoopSocial → Voholabs
// → Activepieces → Make → Status 200 → Ampli → Zapier → Metricool).
// WoopSocial (rank 2, added 2026-11-09) is the Buffer replacement:
// free, unlimited Facebook posts, 2 social accounts on Free — only