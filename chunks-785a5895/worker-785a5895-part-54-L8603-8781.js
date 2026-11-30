  const fresh = await getDeskCount(env, page, date);
  await env.KAHWA_STATE.put(deskCountKey(page, date), String(Math.max(fresh, count + 1)), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});
  log("desk_posted", { ...base, postId: fb.postId });
  return { http: 200, body: { page, date, status: "posted", post_id: fb.postId, idempotency_key: idemKey } };
}

// ------------------------------------------------------------------
// One slot — the whole pipeline. Idempotent: safe to run twice
// (cron :30 + sweep T+90 + manual), KV decides what happens.
// ------------------------------------------------------------------

async function runSlot(env, page, slot, attempt, dateOverride) {
  // page is the GLUE page name (news|sports|haya); category is the
  // Worker's internal name for feeds/Facebook bindings ("tech" for
  // Haya). The KV key and the KV value's page field use the GLUE
  // name, so CircleCI and this Worker agree on the key.
  const now = Date.now();
  const date = dateOverride || algiersDate(new Date(now));
  const category = pageToCategory(page);
  const base = { slot, date, page, category, attempt };
  const live = isLive(env);

  // 0. Worker itself must exist and be enabled.
  if (!env.KAHWA_STATE) { log("slot_abort", { ...base, reason: "no KV binding" }); return { ok: false, reason: "no KV binding" }; }
  if ((env.WORKER_ENABLED || "true") !== "true") { log("slot_skip", { ...base, reason: "WORKER_ENABLED=false" }); return { ok: false, reason: "worker disabled" }; }

  // 1. Operator kill flag (KV, no redeploy needed).
  const off = await env.KAHWA_STATE.get("kahwa:off").catch(() => null);
  if (off === "1") { log("slot_skip", { ...base, reason: "kahwa:off flag set" }); return { ok: false, reason: "operator off flag" }; }

  // 2. Facebook-block flag (set on error 368, 48 h).
  const fbBlock = await env.KAHWA_STATE.get("kahwa:fb_block", "json").catch(() => null);
  if (fbBlock && fbBlock.until > now) { log("slot_skip", { ...base, reason: "fb_block active", until: fbBlock.until }); return { ok: false, reason: "facebook blocked" }; }

  // 3. Dedup: has this slot been handled already?
  let slotState = await env.KAHWA_STATE.get(slotKey(page, date, slot), "json").catch(() => null);
  if (slotState?.status === "done") { log("slot_skip", { ...base, reason: "already done", leg: slotState.leg, postId: slotState.post_id }); return { ok: true, reason: "already done" }; }
  // A "dry-run-done" record blocks only while publishing is OFF.
  // Once publishing is on, a slot that was only dry-run may still post.
  if (slotState?.status === "dry-run-done" && !live) { log("slot_skip", { ...base, reason: "dry-run-done, publishing off" }); return { ok: true, reason: "dry-run-done" }; }
  if (slotState?.status === "claimed" && now - (slotState.updated_utc || 0) < CLAIM_STALE_MS) {
    log("slot_skip", { ...base, reason: "fresh claim by " + (slotState.leg || "?") });
    return { ok: true, reason: "claimed by other leg" };
  }
  if (slotState?.status === "failed" && (slotState.attempts || 0) >= 2) {
    log("slot_skip", { ...base, reason: "failed twice, giving up for this slot" });
    return { ok: false, reason: "failed twice" };
  }
  const attempts = (slotState?.attempts || 0) + 1;

  // 3b. Haya (tech) gate — the SINGLE gate for Haya posting
  // (GLUE.md §1.2). HAYA_POST_ENABLED "false" = CHECK-ONLY: the
  // Worker never posts for Haya (no verified Haya publish step).
  // "true" = the Worker may post/dry-run Haya like any page. The
  // recovery paths (/slot-check, sweepRecover) no longer duplicate
  // this skip — they call runSlot and this check decides. Flip the
  // flag back to "false" (wrangler.toml [vars]) to re-disable Haya
  // posting everywhere at once.
  if (page === "haya" && (env.HAYA_POST_ENABLED || "false") !== "true") {
    log("slot_skip", { ...base, reason: "haya-no-publish (check-only)" });
    return { ok: false, reason: "haya-no-publish" };
  }

  // 3c. News stop (owner order 21 Nov 2026 19:37 CET) — mirrors the
  // Haya gate above. NEWS_POST_ENABLED "false" = the Worker never
  // posts for News (slots, /slot-check, sweep, /run, manual).
  // Default "true" so a missing var never blocks News by accident.
  // Flip back to "true" only on the owner's order.
  if (page === "news" && (env.NEWS_POST_ENABLED || "true") !== "true") {
    log("slot_skip", { ...base, reason: "news-no-publish" });
    return { ok: false, reason: "news-no-publish" };
  }

  // 4+5. Pick the next fresh, clean story (shared core — see
  // pickFreshItem above; the burst leg uses the same function).
  const { picked, seen, feedsChecked, allCandidates } = await pickFreshItem(env, page, date);
  if (!picked) {
    // KV REDUCTION (2026-11-26, R2): no `empty` record write.
    // status "empty" is in no skip list (runSlot dedups only on
    // done / fresh claimed / failed>=2 / dry-run-done-while-off),
    // /health treats missing the same as empty, the sweep recovers
    // missing slots the same as empty ones, and the `attempts`
    // increment was unused (the failed-twice cap needs "failed").
    // The log stays — the empty slot is still visible in logs.
    log("slot_empty", { ...base, attempts, feedsChecked });
    return { ok: false, reason: "no fresh clean item" };
  }

  // 6–8. Build the text and publish it (or dry-run it) — shared core.
  // Audit E6 (27 Nov 2026): the pick pool rides along so the
  // publish-time freshness re-check can refuse a pick superseded by
  // a newer update on the same story.
  const r = await postPickedItem(env, page, date, picked, seen, slotKey(page, date, slot), base, attempts, { newerItems: allCandidates || [] });
  return { ...r, slot, category };
}

// ------------------------------------------------------------------
// Daily token-health check (05:30 UTC trigger). Log-only: verifies
// each Page token still works and the LLM model is still served.
// Never posts. A failure here is the early warning that the day's
// slots will fail — check the logs every morning until the
// Cloudflare watchdog / alerting exists.
// ------------------------------------------------------------------

async function healthCheck(env) {
  const results = {};
  for (const category of Object.keys(CATEGORY_META)) {
    const meta = CATEGORY_META[category];
    const pageId = env[meta.pageIdVar];
    const token = env[meta.tokenVar];
    if (!pageId || !token) { results[category] = "missing binding"; continue; }
    try {
      const res = await fetch(`https://graph.facebook.com/${env.FB_API_VERSION || "v26.0"}/${pageId}?fields=id,name&access_token=${encodeURIComponent(token)}`);
      results[category] = res.ok ? "ok" : `http ${res.status}`;
    } catch {
      results[category] = "network error";
    }
  }
  // LLM health: the FIRST CONFIGURED leg in the ordered chain
  // (best→weakest — the leg that would actually run first), plus
  // how many legs are configured at all. A leg counts as configured
  // when its key secret is set (and, for test-first legs, its flag
  // is on; for Workers AI, the AI binding exists). Known-dead legs
  // count too: they are wired, they just fail fast when tried.
  // Gemini Flash-Lite 3.5 is the production primary (rank 0); Groq
  // (ranks 7–9) is the aspirational #1, skipped while its signup
  // is blocked. Z.ai is paper #1 / prototype-only and counts only behind
  // ZAI_TEST_ENABLED="true". Mistral and the other old legs are
  // restored last-resort legs — they count when configured.
  let llm = "skipped (0 legs configured)";
  const overrides = await loadModelOverrides(env);
  if (Object.keys(overrides).length) log("llm_model_override", { overrides });
  const legs = llmLegs(env, overrides);
  const configured = legs.filter((l) => {
    if (l.kind === "none") return false;
    if (l.testFlag && (env[l.testFlag] || "false") !== "true") return false;
    if (l.evalOnly && env.NIM_EVAL_ONLY !== "true") return false;
    if (l.kind === "workers-ai") return !!env.AI;
    if (!l.key && !l.noKey) return false;
    if (l.kind === "openai" && (!l.endpoint || !l.model)) return false;
    if (l.kind === "gemini" && !l.model) return false;
    return true;
  });
  const first = configured[0];
  if (first) {
    // Model-list probe, OpenAI-compatible legs only. Gemini and
    // Workers AI have no equivalent cheap probe — report "key set".
    if (first.kind === "openai") {
      const modelsUrl = first.endpoint.replace(/\/chat\/completions\/?$/, "/models");
      try {
        const res = await fetch(modelsUrl, { headers: { Authorization: `Bearer ${first.key}` } });
        if (res.ok) {
          const j = await res.json().catch(() => null);
          const ids = (j?.data || []).map((m) => m.id);
          llm = ids.includes(first.model)
            ? `${first.id}: ok, model served (${configured.length} legs configured)`
            : `${first.id}: key ok, MODEL NOT SERVED: ${first.model} (${configured.length} legs configured)`;
        } else llm = `${first.id}: http ${res.status} (${configured.length} legs configured)`;
      } catch { llm = `${first.id}: network error (${configured.length} legs configured)`; }
    } else {
      llm = `${first.id}: key set (${configured.length} legs configured)`;
    }
  }
  try {
    await env.KAHWA_STATE.put("kahwa:health:ping", String(Date.now()), { expirationTtl: 3600 });
    await env.KAHWA_STATE.get("kahwa:health:ping");
    results.kv = "ok";
  } catch { results.kv = "error"; }
  log("health_check", { pages: results, llm });
  return { pages: results, llm };
}

// ------------------------------------------------------------------
// Entry points.
// scheduled(): routes ONLY on scheduledTime (UTC), minute 30:
//   05:30          = daily token-health check (log-only)
//   hour 7..22     = BOTH the T+30 check for the slot starting this
//                    hour (if any) AND the T+90 sweep for the slot
//                    whose 90-min mark falls this hour (if any), for