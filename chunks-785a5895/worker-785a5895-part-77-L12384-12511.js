    if (request.method === "POST" && url.pathname === "/burst") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") return Response.json({ ok: false, error: "invalid JSON body" }, { status: 400 });
      const page = typeof body.page === "string" ? body.page.toLowerCase() : "";
      const date = typeof body.date === "string" ? body.date : algiersDate(new Date());
      const wanted = Number(body.count);
      if (!PAGES.includes(page)) return Response.json({ ok: false, error: "page must be news|sports|haya" }, { status: 400 });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ ok: false, error: "date must be YYYY-MM-DD" }, { status: 400 });
      if (!Number.isInteger(wanted) || wanted < 1) return Response.json({ ok: false, error: "count must be a positive integer" }, { status: 400 });
      const cap = dailyTextCap(env);
      const count = await getDailyTextCount(env, page, date);
      const remaining = Math.max(0, cap - count);
      const planned = Math.min(wanted, burstMaxPerCall(env), remaining);
      if (planned <= 0) {
        return Response.json({ page, date, status: "cap-reached", cap, posted_today: count, requested: wanted, planned: 0 });
      }
      ctx.waitUntil(runBurst(env, page, date, planned));
      return Response.json({ page, date, status: "burst-started", cap, posted_today: count, requested: wanted, planned });
    }

    // --- POST /desk-post: desks leg (GLUE.md §3.1; P12-followup 2026-11-18) ---
    // Posts ONE staged desk story to the News page as a link post:
    // {page:"news", message, link, idempotency_key, desk?, date?,
    //  edition_date?, story_id?}. The caller is the desks workflow
    // (newsroom desk_publish.py stages the drafts); the worker is
    // the only path from a draft to Facebook. Guards, in order:
    // glueAuth -> field validation (400) -> already-posted short-
    // circuit (same idempotency_key never posts twice) -> kill
    // switches + daily desk cap (runDeskPost) -> dry-run record
    // while publishing is OFF -> claim-before-post, fail closed.
    // The message must be Arabic-only (URLs stripped first — the
    // desk format embeds the source URL in the message; a Latin
    // word outside a URL is rejected) and the link must be an
    // official .gov / .gov.cn host. Synchronous: the caller needs
    // the post_id back (like POST /run and /chat, unlike /burst).
    if (request.method === "POST" && url.pathname === "/desk-post") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") return Response.json({ ok: false, error: "invalid JSON body" }, { status: 400 });
      const page = typeof body.page === "string" ? body.page.toLowerCase() : "";
      const date = typeof body.date === "string" ? body.date : algiersDate(new Date());
      const desk = typeof body.desk === "string" ? body.desk.toLowerCase() : "";
      const message = typeof body.message === "string" ? body.message : "";
      const link = typeof body.link === "string" ? body.link : "";
      const idemKey = typeof body.idempotency_key === "string" ? body.idempotency_key : "";
      const editionDate = typeof body.edition_date === "string" ? body.edition_date : "";
      const storyId = typeof body.story_id === "string" ? body.story_id : "";
      if (page !== "news") return Response.json({ ok: false, error: "page must be news (desks are a News programme)" }, { status: 400 });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ ok: false, error: "date must be YYYY-MM-DD" }, { status: 400 });
      if (desk !== "" && desk !== "us" && desk !== "cn") return Response.json({ ok: false, error: "desk must be us|cn" }, { status: 400 });
      if (editionDate !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(editionDate)) return Response.json({ ok: false, error: "edition_date must be YYYY-MM-DD" }, { status: 400 });
      if (!message.trim() || message.length > 4000) return Response.json({ ok: false, error: "message must be a non-empty string of at most 4000 characters" }, { status: 400 });
      const msgOk = deskMessageOk(message);
      if (!msgOk.ok) return Response.json({ ok: false, error: msgOk.error }, { status: 400 });
      if (!link.startsWith("https://") || link.length > 2048 || !deskLinkHostOk(link)) return Response.json({ ok: false, error: "link must be an https URL on an official .gov / .gov.cn host" }, { status: 400 });
      if (!/^desk-[0-9a-f]{20}$/.test(idemKey)) return Response.json({ ok: false, error: "idempotency_key must match desk-<20 hex> (desk_publish.idempotency_key)" }, { status: 400 });
      if (storyId.length > 128) return Response.json({ ok: false, error: "story_id must be at most 128 characters" }, { status: 400 });
      // Already posted? A retry with the same key returns the
      // original post_id and posts nothing — even while live.
      const existing = await env.KAHWA_STATE.get(deskKey(idemKey), "json").catch(() => null);
      if (existing && existing.status === "done") {
        return Response.json({ page, date, status: "already-posted", post_id: existing.post_id || null, idempotency_key: idemKey });
      }
      const r = await runDeskPost(env, page, date, desk || null, message, link, idemKey, editionDate || null, storyId || null);
      return Response.json(r.body, { status: r.http });
    }

    if (request.method === "POST" && url.pathname === "/run") {
      // Manual run (deploy test / recovery). Protected by a secret
      // that is never in code: wrangler secret put WORKER_ADMIN_KEY.
      const auth = request.headers.get("Authorization") || "";
      if (!env.WORKER_ADMIN_KEY || auth !== `Bearer ${env.WORKER_ADMIN_KEY}`) {
        return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      }
      const body = await request.json().catch(() => ({}));
      const slot = Number(body.slot);
      const page = typeof body.page === "string" ? body.page.toLowerCase() : "news";
      if (!Number.isInteger(slot) || slot < 1 || slot > SLOT_COUNT) {
        return Response.json({ ok: false, error: "slot must be 1.." + SLOT_COUNT }, { status: 400 });
      }
      if (!PAGES.includes(page)) return Response.json({ ok: false, error: "page must be news|sports|haya" }, { status: 400 });
      const dryRun = body.dryRun === true ? true : undefined;
      if (dryRun !== undefined) {
        // One-off override for this call only (does not change env).
        const env2 = { ...env, DRY_RUN: "true" };
        const r = await runSlot(env2, page, slot, "manual");
        return Response.json({ ok: r.ok, ...r });
      }
      const r = await runSlot(env, page, slot, "manual");
      return Response.json({ ok: r.ok, ...r });
    }

    // --- POST /chat: generic LLM chat over the full leg chain (see the
    // header comment above the LLM_CHAT_* constants). Synchronous like
    // POST /run — the caller needs the text back. Auth: glueAuth.
    if (request.method === "POST" && url.pathname === "/chat") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") return Response.json({ ok: false, error: "invalid JSON body" }, { status: 400 });
      const messages = body.messages;
      if (!Array.isArray(messages) || messages.length === 0) return Response.json({ ok: false, error: "messages must be a non-empty array" }, { status: 400 });
      for (const m of messages) {
        if (!m || typeof m !== "object" || typeof m.content !== "string" || !m.content.trim()) return Response.json({ ok: false, error: "each message needs a non-empty string content" }, { status: 400 });
        if (m.role !== undefined && !["system", "user", "assistant", "model"].includes(m.role)) return Response.json({ ok: false, error: "message role must be system|user|assistant|model" }, { status: 400 });
      }
      // Normalize to OpenAI shape for the leg callers ("model" -> "assistant").
      const norm = messages.map((m) => ({ role: m.role === "model" ? "assistant" : (m.role || "user"), content: m.content }));
      let maxTokens = LLM_CHAT_MAX_TOKENS_DEFAULT;
      if (Number.isFinite(Number(body.maxTokens)) && Number(body.maxTokens) > 0) maxTokens = Math.min(LLM_CHAT_MAX_TOKENS_MAX, Math.floor(Number(body.maxTokens)));
      let temperature = 0.4;
      if (typeof body.temperature === "number" && Number.isFinite(body.temperature)) temperature = Math.min(1, Math.max(0, body.temperature));
      // Eval-only leg probe (2026-11-22): POST /chat with {"evalLeg":"nim"}
      // runs ONE eval-only leg directly, bypassing the ladder's evalOnly
      // gate for this admin-authenticated request only. No var, no
      // live-traffic effect: the ladder gates (callLLM / callLLMChat /
      // health) are untouched, and only legs with evalOnly:true can be
      // probed. This is the live-firing proof for the NIM chain
      // (nim_model_used in the tail) — the 64-var ceiling leaves no
      // slot for an NIM_EVAL_ONLY var, and /chat has no per-leg switch.
      if (typeof body.evalLeg === "string" && body.evalLeg.trim()) {
        const evalId = body.evalLeg.trim().toLowerCase();
        const evalLegs = llmLegs(env, await loadModelOverrides(env));
        const evalLeg = evalLegs.find((l) => l.id === evalId);
        if (!evalLeg) return Response.json({ ok: false, error: "unknown eval leg", leg: evalId }, { status: 400 });