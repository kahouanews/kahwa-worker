        publishingEnabled: (env.PUBLISHING_ENABLED || "false") === "true",
        dryRun: (env.DRY_RUN || "true") === "true",
        fbBlocked: !!(fbBlock && fbBlock.until > now),
      });
    }

    // --- GET /slot-check: T+30 backup check (GLUE.md §3.1) ---
    if (request.method === "GET" && url.pathname === "/slot-check") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      const p = parseSlotParams(url);
      if (!p.ok) return Response.json({ ok: false, error: p.error }, { status: 400 });
      const state = await readSlotState(env, p.page, p.date, p.slot);
      const live = isLive(env);
      if (state?.status === "done" || (state?.status === "dry-run-done" && !live)) {
        return Response.json({ slot: p.slot, date: p.date, page: p.page, status: "already-done", leg: state.leg || null, post_id: state.post_id || null });
      }
      if (state?.status === "claimed" && Date.now() - (state.updated_utc || 0) < CLAIM_STALE_MS) {
        // CircleCI is mid-run: the slot is being handled, do not post.
        return Response.json({ slot: p.slot, date: p.date, page: p.page, status: "already-done", leg: state.leg || null, post_id: null });
      }
      // No per-page skip here: runSlot step 3b (HAYA_POST_ENABLED)
      // is the single gate for Haya — "false" returns haya-no-publish
      // with no record, "true" runs the backup like any page.
      // (Before this fix /slot-check hardcoded a Haya refusal, so the
      // cron-job.org check jobs could never recover a missed Haya
      // slot even after the flag flipped to "true".)
      // Slow work after the response (5-second rule): runSlot does
      // the feeds + LLM + Facebook post in waitUntil.
      ctx.waitUntil(runSlot(env, p.page, p.slot, "slot-check", p.date));
      const status = live ? "backup-started" : "backup-skipped-dry-run";
      return Response.json({ slot: p.slot, date: p.date, page: p.page, status, leg: "workers", post_id: null });
    }

    // --- GET /breaking-check: HTTP trigger for the breaking robot
    // (cron-job.org every 5 min). The Workers Free account is at the
    // 5/5 cron-trigger cap (code 10072), so the */5 trigger cannot
    // land — this endpoint IS the trigger. Auth: ?t=<WORKER_ADMIN_KEY>
    // (same secret as POST /run; goalbot ?t=BULLETIN_TOKEN pattern).
    // Unauthenticated calls do NOTHING (401, no fetch, no LLM, no
    // KV). While BREAKING_ENABLED is off the sweep runs in PREVIEW
    // mode: it polls + scores + drafts and reports what WOULD post,
    // without posting (the env override forces the dry-run path in
    // postPickedItem, exactly like POST /run's dryRun override).
    // When the flags are live, the real sweep runs and may post.
    // Synchronous like POST /run and /chat — the caller needs the
    // result back (feeds ~1-8 s + one LLM call ~2-10 s, inside
    // cron-job.org's 30 s request timeout).
    if (request.method === "GET" && url.pathname === "/breaking-check") {
      if (!env.WORKER_ADMIN_KEY || url.searchParams.get("t") !== env.WORKER_ADMIN_KEY) {
        return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      }
      const preview = (env.BREAKING_ENABLED || "false") !== "true";
      const runEnv = preview ? { ...env, DRY_RUN: "true", PUBLISHING_ENABLED: "false" } : env;
      const res = await runBreaking(runEnv, preview ? { preview: true } : {});
      const ran = res.reason !== "daily cap reached";
      return Response.json({
        ok: res.ok,
        ran,
        posted: res.reason === "posted",
        preview,
        reason: res.reason,
        ...(res.postId ? { post_id: res.postId } : {}),
        ...(res.message ? { message: res.message } : {}),
      });
    }

    // --- POST /mark-done: CircleCI reports a finished slot ---
    if (request.method === "POST" && url.pathname === "/mark-done") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") return Response.json({ ok: false, error: "invalid JSON body" }, { status: 400 });
      const date = typeof body.date === "string" ? body.date : "";
      const slot = Number(body.slot);
      const page = typeof body.page === "string" ? body.page.toLowerCase() : "";
      const status = typeof body.status === "string" ? body.status : "";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ ok: false, error: "date must be YYYY-MM-DD" }, { status: 400 });
      if (!Number.isInteger(slot) || slot < 1 || slot > SLOT_COUNT) return Response.json({ ok: false, error: "slot must be 1.." + SLOT_COUNT }, { status: 400 });
      if (!PAGES.includes(page)) return Response.json({ ok: false, error: "page must be news|sports|haya" }, { status: 400 });
      if (!["done", "dry-run-done", "failed", "claimed"].includes(status)) return Response.json({ ok: false, error: "status must be done|dry-run-done|failed|claimed" }, { status: 400 });
      const key = slotKey(page, date, slot);
      // Never let a late "claimed" overwrite a finished slot.
      const existing = await readSlotState(env, page, date, slot);
      if (status === "claimed" && (existing?.status === "done" || existing?.status === "dry-run-done")) {
        return Response.json({ recorded: false, key, reason: "slot already done" });
      }
      const value = {
        page, status,
        leg: typeof body.leg === "string" ? body.leg : "circleci",
        post_id: typeof body.post_id === "string" ? body.post_id : null,
        story_hash: typeof body.story_hash === "string" ? body.story_hash : null,
        story_title: typeof body.story_title === "string" ? body.story_title : null,
        pipeline_id: typeof body.pipeline_id === "string" ? body.pipeline_id : null,
        updated_utc: Date.now(),
      };
      await env.KAHWA_STATE.put(key, JSON.stringify(value), { expirationTtl: KV_TTL_SLOT_S });
      return Response.json({ recorded: true, key });
    }

    // --- GET /slot-state: read-only KV lookup (CircleCI slot gate) ---
    if (request.method === "GET" && url.pathname === "/slot-state") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      const p = parseSlotParams(url);
      if (!p.ok) return Response.json({ ok: false, error: p.error }, { status: 400 });
      const state = await readSlotState(env, p.page, p.date, p.slot);
      if (!state) return Response.json({ slot: p.slot, date: p.date, page: p.page, status: "missing", leg: null, post_id: null, story_hash: null });
      return Response.json({ slot: p.slot, date: p.date, page: p.page, status: state.status, leg: state.leg || null, post_id: state.post_id || null, story_hash: state.story_hash || null, updated_utc: state.updated_utc || null });
    }

    // --- GET /sweep: retry + reconciliation pass (GLUE.md §3.1) ---
    if (request.method === "GET" && url.pathname === "/sweep") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      const date = url.searchParams.get("date") || algiersDate(new Date());
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ ok: false, error: "date must be YYYY-MM-DD" }, { status: 400 });
      const now = Date.now();
      const states = await Promise.all(
        PAGES.flatMap((page) =>
          Array.from({ length: SLOT_COUNT }, (_, i) => readSlotState(env, page, date, i + 1).then((s) => ({ page, slot: i + 1, s }))),
        ),
      );
      const toRecover = states
        .filter(({ s, slot }) => {
          // F3 (2026-11-21): a "done" slot is trusted only when the post
          // was VERIFIED on Facebook (verified:"fb-id"). A queued /
          // legacy "done" (scheduler-leg acceptance, never confirmed)
          // is re-checked past T+90 like any missed slot — the 13:30
          // slot (Voholabs id recorded as done, no post on the page)
          // was invisible to the sweep because every "done" was skipped.
          if (s?.status === "dry-run-done") return false;
          if (s?.status === "done" && s?.verified === "fb-id") return false;
          if (s?.status === "claimed" && now - (s.updated_utc || 0) < CLAIM_STALE_MS) return false;
          // Only slots more than 90 minutes past their start.
          return now > slotStartUtcMs(date, slot) + 90 * 60 * 1000;
        })
        .map(({ page, slot }) => ({ page, slot }));
      // Recovery runs after the response (5-second rule); outcomes
      // land in KV and are visible via /health. "still_missed" here
      // = slots still missed at response time.
      if (toRecover.length > 0) ctx.waitUntil(sweepRecover(env, date, toRecover));
      return Response.json({ date, checked: PAGES.length * SLOT_COUNT, recovery_started: toRecover.length, still_missed: toRecover });
    }

    // --- POST /burst: capacity leg (GLUE.md §3.1) ---
    // Posts up to BURST_MAX_PER_CALL fresh text posts for one page,
    // under the daily cap DAILY_TEXT_CAP_PER_PAGE. This is the
    // HEADROOM above the scheduled 12 slots/day per page: the cap
    // defaults to 12 (the scheduled rate) and is raised only by
    // the owner, deliberately, with measurement. Scale comes from
    // FREQUENCY (cron-job.org firing this endpoint often), not from
    // bigger calls (CPU: ~2–4 ms per post of a 10 ms cap).
    // Answers fast; the posts run after the response via waitUntil.
    // Outcomes land in KV (kahwa:seen: + kahwa:count: — burst:
    // record keys are no longer written, KV reduction 2026-11-26)
    // and are visible via /health. Backoff: runBurst stops at the first
    // failure, the first empty pick, or the cap — it never hammers
    // a failing leg.