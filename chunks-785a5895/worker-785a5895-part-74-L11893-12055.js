      const score = digits.length ? { a: digits[0].a, b: digits[0].b } : worded;
      const c1 = { clause: cl, framing: "score", pair: [pos[0].id, other].sort(), firstId: pos[0].id, score, teamGoals: null, goalsId: null, oriented: false };
      const r = await verifyScoreClaim(env, c1, pubTs);
      if (r.source) sources.add(r.source);
      if (r.ok) { checked++; if (r.shootout) shootoutUnverified = true; continue; }
      return fail(r.reason, r.bad, cl, undefined, r.facts || null);
    }
    return fail("result_unresolved", ["unknown-team:" + pos[0].id], cl);
  }
  for (const f of formClaims) {
    const r = await verifyFormClaim(env, f, pubTs);
    if (r.source) sources.add(r.source);
    if (r.ok) { checked++; continue; }
    return fail(r.reason, r.bad, f.clause, undefined, r.facts || null);
  }
  if (checked === 0) {
    log("slot_result_claims", { ...base, ok: true, checked: false, claims: 0, source: "no-claims" });
    return { ok: true, checked: false, claims: 0, source: "no-claims" };
  }
  log("slot_result_claims", { ...base, ok: true, checked: true, claims: checked, source: [...sources].join("+") || "none", ...(shootoutUnverified ? { shootout_tally_unverified: true } : {}) });
  return { ok: true, checked: true, claims: checked, source: [...sources].join("+") || "none", ...(shootoutUnverified ? { shootout_tally_unverified: true } : {}) };
}

// Pick the HIGHEST-SCORING fresh breaking item: published within
// BREAKING_MAX_AGE_MIN, unseen today, sports-clean, score >=
// BREAKING_MIN_SCORE, and not the same EVENT as a breaking post already
// made today (per-event dedupe — two outlets' wordings of one event
// post once). Ties -> freshest. Returns {picked, seen, unimportant,
// eventDupes, matchDupes} (unimportant = fresh clean items below the
// threshold, eventDupes = fresh important items skipped as same-event
// by title, matchDupes = fresh important items skipped because their
// team pair is already in the 72 h match registry).
async function pickBreakingItem(env, date, nowMs) {
  const tick = Math.floor(nowMs / 300000);
  const feeds = [BREAKING_FEEDS_GN, BREAKING_FEEDS_GN_UEFA,
    BREAKING_FEEDS_A[tick % BREAKING_FEEDS_A.length],
    BREAKING_FEEDS_B[tick % BREAKING_FEEDS_B.length]];
  const league = BREAKING_FOTMOB_LEAGUES[tick % BREAKING_FOTMOB_LEAGUES.length];
  // Parallel: one slow feed must not eat the tick (the LLM still needs ~7 s).
  const settled = await Promise.allSettled([
    ...feeds.map((f) => fetchFeed(f, BREAKING_MAX_ITEMS_PER_FEED).then((items) => items.map((it) => ({ ...it, sourceName: f.name })))),
    fetchFotMobNews(league).then((items) => items.map((it) => ({ ...it, sourceName: "FotMob — " + league.name }))),
  ]);
  let candidates = [];
  for (const r of settled) if (r.status === "fulfilled") candidates.push(...r.value);
  // Newest first (breaking = freshest, not first-unseen).
  candidates.sort((a, b) => breakingAgeMin(a, nowMs) - breakingAgeMin(b, nowMs));
  // F-WAVE F-7 (27 Nov 2026): fail CLOSED on a seen-read error — the
  // same duplicate-post shape as pickFreshItem above (a swallowed KV
  // error left `seen` empty and the top breaking item re-posted).
  let seenRaw;
  try {
    seenRaw = await env.KAHWA_STATE.get(seenKey(date));
  } catch {
    return { picked: null, reason: "seen-kv-unavailable", seen: new Set(), unimportant: 0, eventDupes: 0, matchDupes: 0 };
  }
  const seen = new Set(seenRaw ? JSON.parse(seenRaw) : []);
  // D13: today + yesterday's events (midnight rollover) + the 72 h
  // match registry the slot pick reads (breaking never read it).
  const events = await readBreakingEventsWindow(env, date, nowMs);
  const postedMatches = await loadPostedMatches(env, "sports");
  const postedMatchKeys = new Set(postedMatches.map((e) => e.m));
  let best = null, bestScore = -1, unimportant = 0, eventDupes = 0, matchDupes = 0;
  for (const it of candidates) {
    const age = breakingAgeMin(it, nowMs);
    if (age > BREAKING_MAX_AGE_MIN) continue;
    const hash = fnv1a((it.guid || it.link || it.title).trim());
    if (seen.has(hash)) continue;
    if (containsBannedSports(it.title + " " + it.description)) continue;
    const { score, reasons } = scoreBreakingItem(it);
    if (score < BREAKING_MIN_SCORE) { unimportant++; continue; }
    // Per-event dedupe, title layer: compare the CLEANED title (GN
    // " - outlet" suffix stripped, same as the stored titles) against
    // today's + yesterday's posted events. A second wording of a
    // posted event is skipped even though its item hash is new.
    // SHARED STORY-EVENT DEDUPE (fix 2026-11-26): the check is now
    // the shared matcher — same identity (entity + event class, e.g.
    // "fifa|cyberattack") OR title overlap >= 0.7 — over the union
    // window (legacy breaking events + the shared per-page set), so
    // a story a SLOT posted is also blocked here (breaking-after-
    // slot). Pure match posts yield no identity, so the identity
    // layer can never block a goal/HT/FT post; the title layer
    // applies to every candidate exactly as it did before.
    const cleanTitle = cleanBreakingTitle(it.title, it.sourceName);
    const candIdentity = extractStoryIdentity(cleanTitle, it.description);
    if (storyEventMatches(candIdentity, cleanTitle, events, nowMs)) { eventDupes++; continue; }
    // Per-event dedupe, match layer (D13): a result story whose team
    // pair is already in the 72 h registry is the same match even
    // when the wording shares no tokens with the posted title (AR vs
    // EN titles overlap 0). Non-match stories yield null and pass
    // through untouched — same semantics as the slot pick.
    const mk = extractMatchKey(cleanTitle + " " + (it.description || ""), "ar")
      || extractMatchKey(cleanTitle + " " + (it.description || ""), "en");
    if (mk && postedMatchKeys.has(mk)) { matchDupes++; continue; }
    if (score > bestScore || (score === bestScore && (!best || age < best.ageMin))) {
      best = it; bestScore = score;
      best.hash = hash; best.score = score; best.scoreReasons = reasons; best.ageMin = age;
    }
  }
  if (!best) return { picked: null, reason: "no fresh important breaking item", seen, unimportant, eventDupes, matchDupes };
  const title = cleanBreakingTitle(best.title, best.sourceName);
  return { picked: { ...best, title }, seen, unimportant, eventDupes, matchDupes };
}

// Breaking budget: which lane, if any, may post this item?
// Reads the four block counts + flex + major counts for today in
// one parallel batch. Deterministic: same counts + same score +
// same hour -> same lane. Rollover: unspent slots of EARLIER
// blocks become flex capacity, so a quiet morning's slots are not
// wasted — but a burst can never spend a LATER block's slots.
async function breakingBudget(env, date, block) {
  const keys = [0, 1, 2, 3].map((b) => BREAKING_BLOCK_COUNT_KEY(date, b));
  keys.push(BREAKING_FLEX_COUNT_KEY(date), BREAKING_MAJOR_COUNT_KEY(date));
  const raws = await Promise.all(keys.map((k) => env.KAHWA_STATE.get(k).catch(() => null)));
  const blocks = raws.slice(0, 4).map((r) => Number(r || 0));
  const flex = Number(raws[4] || 0);
  const major = Number(raws[5] || 0);
  const ordinaryTotal = blocks.reduce((a, b) => a + b, 0) + flex;
  const unspentPast = blocks.slice(0, block).reduce((a, c, i) => a + Math.max(0, BREAKING_BLOCK_SLOTS[i] - c), 0);
  const flexCap = BREAKING_FLEX_BASE + unspentPast;
  return { blocks, flex, major, ordinaryTotal, flexCap, block };
}

// Lane for a picked item (score >= BREAKING_MIN_SCORE, fresh).
// MAJOR first (score >= 75, own cap 3/day, bypasses everything);
// then the current block's slots; then flex (shared, rollover,
// daily total backstop). Returns "block" | "flex" | "major" | null.
function breakingLaneFor(score, budget) {
  if (score >= BREAKING_MAJOR_MIN_SCORE && budget.major < BREAKING_MAJOR_MAX_PER_DAY) return "major";
  if (budget.blocks[budget.block] < BREAKING_BLOCK_SLOTS[budget.block]) return "block";
  if (budget.flex < budget.flexCap && budget.ordinaryTotal < BREAKING_MAX_PER_DAY) return "flex";
  return null;
}

async function runBreaking(env, opts = {}) {
  const nowMs = Date.now();
  const now = new Date(nowMs);
  const date = algiersDate(now);
  // Preview mode (GET /breaking-check while BREAKING_ENABLED is
  // off): poll + score + draft and report what WOULD post, without
  // posting. The caller forces the dry-run env (see the endpoint);
  // preview only bypasses the BREAKING_ENABLED gate here.
  const preview = opts.preview === true;
  const base = { breaking: true, at_utc: now.toISOString(), ...(preview ? { preview: true } : {}) };
  if (!preview && (env.BREAKING_ENABLED || "false") !== "true") {
    log("breaking_skip", { ...base, reason: "BREAKING_ENABLED off" });
    return { ok: false, reason: "breaking disabled" };
  }
  // Budget (cap-exhaustion fix): the cap check happens AFTER the
  // pick, not before — a MAJOR story must be found even on a tick
  // where the ordinary budget is exhausted, so the tick always
  // polls. The LLM is only called when a lane exists (a post will
  // actually happen); a capped ordinary item costs one poll, no LLM.
  const block = breakingBlockOf(now.getUTCHours());
  const { picked, seen, unimportant, eventDupes, matchDupes } = await pickBreakingItem(env, date, nowMs);
  if (!picked) {
    log("breaking_none", { ...base, unimportant: unimportant || 0, event_dupes: eventDupes || 0, match_dupes: matchDupes || 0 });
    return { ok: false, reason: "no fresh breaking item" };
  }
  const budget = await breakingBudget(env, date, block);
  const lane = breakingLaneFor(picked.score, budget);
  log("breaking_pick", { ...base, score: picked.score, reasons: (picked.scoreReasons || []).join(","), source: picked.sourceName, age_min: Math.round(picked.ageMin * 10) / 10, lane: lane || "none", block, ordinary_total: budget.ordinaryTotal, major: budget.major });
  if (!lane) {