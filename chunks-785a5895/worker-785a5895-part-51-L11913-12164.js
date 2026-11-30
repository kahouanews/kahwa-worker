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
    log("breaking_skip", { ...base, reason: "daily cap reached", block, ordinary_total: budget.ordinaryTotal, major: budget.major });
    return { ok: false, reason: "daily cap reached" };
  }
  // D13: claim the event BEFORE the LLM/post window so a second tick
  // inside it cannot pick the same event. A failed claim put only
  // logs — the post still records the event afterwards.
  // SHARED STORY-EVENT DEDUPE (fix 2026-11-26): the claim carries
  // the title + description so the identity is computed from the
  // full item, not the title alone.
  const claimed = await claimBreakingEvent(env, date, picked.title, picked.hash, nowMs, picked.title + " " + (picked.description || ""));
  if (!claimed) log("breaking_claim_fail", { ...base, title: (picked.title || "").slice(0, 80) });
  const recordKey = BREAKING_RECORD_KEY(date, picked.hash);
  const res = await postPickedItem(env, "sports", date, picked, seen, recordKey,
    { ...base, story_hash: picked.hash }, 1,
    { systemPrompt: LLM_SYSTEM_PROMPT_SPORTS, bannedCheck: containsBannedSports, breakingRewrite: true });
  if (res.ok && res.reason !== "dry-run") {
    // Real post only: increment the lane's own counter (a dry-run /
    // preview never consumes budget). Same read-increment pattern as
    // the old single counter; the 5-min cadence makes concurrent
    // ticks unlikely.
    const laneKey = lane === "major" ? BREAKING_MAJOR_COUNT_KEY(date)
      : lane === "flex" ? BREAKING_FLEX_COUNT_KEY(date)
      : BREAKING_BLOCK_COUNT_KEY(date, block);
    const laneCount = lane === "major" ? budget.major
      : lane === "flex" ? budget.flex
      : budget.blocks[block];
    await env.KAHWA_STATE.put(laneKey, String(laneCount + 1), { expirationTtl: KV_TTL_SEEN_S }).catch(() => {});
    // Per-event dedupe: record the posted event (cleaned title) so a
    // second outlet's wording of the same event is skipped on later
    // ticks. Real posts only — dry-run / preview record nothing.
    // A failed record put is logged (the claim above already expired
    // or will; Hermes sees the gap instead of it failing silently).
    // SHARED STORY-EVENT DEDUPE (fix 2026-11-26): the record carries
    // the title + description so the identity is computed from the
    // full item; recordBreakingEvent mirrors it into the shared set.
    const recorded = await recordBreakingEvent(env, date, picked.title, picked.hash, picked.title + " " + (picked.description || ""));
    if (!recorded) log("breaking_event_record_fail", { ...base, title: (picked.title || "").slice(0, 80) });
  }
  return res;
}

export default {
  async scheduled(controller, env, ctx) {
    const t = new Date(controller.scheduledTime);
    const hour = t.getUTCHours();
    const minute = t.getUTCMinutes();
    try {
      // BREAKING (sports robot): the 5-minute cron runs the breaking
      // sweep only; the hourly cron keeps the slot routing below.
      // controller.cron is the trigger expression — the :30 firing of
      // the 5-min cron is a DIFFERENT invocation from the hourly cron,
      // so they never collide.
      if (controller.cron === "*/5 * * * *") {
        await runBreaking(env);
        return;
      }
      if (minute === 30 && hour === 5) {
        await healthCheck(env);
      } else if (minute === 30 && hour >= 7 && hour <= 22) {
        // T+30 check for the slot starting this hour (if any) AND
        // T+90 sweep for the slot whose 90-min mark falls this hour
        // (if any), for EVERY page (each page has its own slots —
        // one cron invocation covers all pages for the slot time).
        // NOTE: one invocation now runs up to 6 runSlots
        // sequentially (3 pages x fresh + 3 pages x sweep); the
        // typical case is cheap (KV dedup short-circuit per page,
        // ~0.1 ms each) — only pages CircleCI actually missed do
        // the expensive feed+LLM+post path, and those are also
        // covered individually by cron-job.org's per-page
        // /slot-check jobs (each its own invocation/budget).
        // CPU RISK (2026-11-14, measure after deploy): if all 3
        // pages miss BOTH the fresh and the sweep slot in one hour,
        // 6 full feed+LLM+post paths run in one invocation — the
        // 10 ms CPU cap (1102) may trip. The pre-existing worst
        // case (3 missed pages, one slot) already flirted with it;
        // watch the tail for 1102s in the first dry-run days and
        // split the sweep into its own cron trigger if they appear.
        const fresh = slotForHour(hour);
        if (fresh !== null) for (const page of PAGES) await runSlot(env, page, fresh, "cron");
        const sweep = slotForSweepHour(hour);
        if (sweep !== null && sweep !== fresh) for (const page of PAGES) await runSlot(env, page, sweep, "sweep");
      } else {
        log("scheduled_ignored", { cron: controller.cron, at: t.toISOString() });
      }
    } catch (e) {
      // A cron invocation must never throw silently: log the error so
      // the failure is visible in Workers Logs. The slot is simply
      // retried by the T+90 sweep (idempotent via KV).
      log("scheduled_error", { at: t.toISOString(), error: String(e?.message || e).slice(0, 200) });
    }
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // --- GET /ping: public liveness probe (no auth, no data) ---
    // UptimeRobot free tier treats any non-2xx status as DOWN before
    // keyword matching, so the worker needs one unauthenticated 200
    // endpoint for external monitoring. Returns nothing but {"ok":true}.
    if (request.method === "GET" && url.pathname === "/ping") {
      return Response.json({ ok: true }, { status: 200 });
    }

    // --- GET /search-probe: admin-gated search-leg probe (no post) ---
    // Proves a search leg fires: one search for the page, normalized
    // exactly like the slot fallback, read-only. Never posts.
    // ?leg=keenable (default) or ?leg=serper or ?leg=youcom — same endpoint, no duplicate.
    if (request.method === "GET" && url.pathname === "/search-probe") {
      if (!env.WORKER_ADMIN_KEY || url.searchParams.get("t") !== env.WORKER_ADMIN_KEY) {