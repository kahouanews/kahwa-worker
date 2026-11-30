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
        return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      }
      const page = (url.searchParams.get("page") || "news").toLowerCase();
      const leg = (url.searchParams.get("leg") || "keenable").toLowerCase();
      const items = leg === "serper" ? await searchSerper(env, page) : leg === "youcom" ? await searchYoucom(env, page) : await searchKeenable(env, page);
      return Response.json({ ok: true, leg: leg === "serper" ? "serper" : leg === "youcom" ? "youcom" : "keenable", page, count: items.length,
        top: items.slice(0, 3).map((it) => ({ title: it.title, url: it.link, pubDate: it.pubDate })) });
    }

    // --- GET /health: watchdog heartbeat (GLUE.md §3.1) ---
    if (request.method === "GET" && url.pathname === "/health") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      if (!env.KAHWA_STATE) return Response.json({ ok: false, error: "no KV binding" }, { status: 503 });
      const now = Date.now();
      const date = algiersDate(new Date(now));
      const fbBlock = await env.KAHWA_STATE.get("kahwa:fb_block", "json").catch(() => null);
      // Read today's slot keys in one batch: one per (page, slot) —
      // PAGES.length * SLOT_COUNT keys. Counts are parameterized,
      // not hardcoded. Entries are ordered by slot time, then page.
      const entries = [];
      for (let slot = 1; slot <= SLOT_COUNT; slot++) {
        for (const page of PAGES) entries.push({ page, slot });
      }
      const states = await Promise.all(
        entries.map(({ page, slot }) => readSlotState(env, page, date, slot)),
      );
      // A slot is "expected" once its start + 30 min has passed.
      const expected = entries.map(({ slot }) => now > slotStartUtcMs(date, slot) + 30 * 60 * 1000);
      const done = states.map((s) => s?.status === "done" || s?.status === "dry-run-done");
      const todayDone = done.filter(Boolean).length;
      const missedSlots = entries
        .filter((_, i) => expected[i] && !done[i] && states[i]?.status !== "claimed")
        .map(({ page, slot }) => ({ page, slot }));
      const lastDoneIdx = done.lastIndexOf(true);
      const lastSlot = lastDoneIdx >= 0
        ? { date, slot: entries[lastDoneIdx].slot, page: entries[lastDoneIdx].page, leg: states[lastDoneIdx]?.leg || null, at_utc: states[lastDoneIdx]?.updated_utc ? new Date(states[lastDoneIdx].updated_utc).toISOString() : null }
        : null;
      // ok=false only inside the day window (07:00–22:00 UTC): the
      // 10-hour overnight gap (22:00 -> 08:00 CET) is expected, and
      // must not page the owner every night (GLUE.md §5.1). Inside
      // the window, more than 2 slot-times with no success means
      // the stream is dead — with one entry per page per slot time,
      // that is PAGES.length * 2 expected entries since the last
      // success. (Slot-times are now 1 h apart on the interleaved
      // grid, so 2 slot-times is ~2 h of silence, not ~4 h as
      // before — the watchdog alerts sooner, deliberately.)
      const hourUtc = new Date(now).getUTCHours();
      const inDayWindow = hourUtc >= 7 && hourUtc < 22;
      const latestExpectedIdx = expected.lastIndexOf(true);
      const gap = latestExpectedIdx >= 0 && lastDoneIdx >= 0 ? latestExpectedIdx - lastDoneIdx : (latestExpectedIdx >= 0 ? latestExpectedIdx + 1 : 0);
      const ok = !inDayWindow || gap <= PAGES.length * 2;
      return Response.json({
        ok,
        now_utc: new Date(now).toISOString(),
        last_slot: lastSlot,
        today_done: todayDone,
        today_missed: missedSlots.length,
        missed_slots: missedSlots,
        worker: "up",