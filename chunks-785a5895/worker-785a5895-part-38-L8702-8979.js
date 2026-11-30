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
//                    EVERY page. Slots 1-8 start on odd hours
//                    (CircleCI slots; the T+30 is the Worker backup
//                    if CircleCI missed); slots 9-12 start on even
//                    hours 8/12/16/20 (Worker-only extras; the T+30
//                    is the Worker post itself). The old odd/even
//                    parity router took only one branch per hour, so
//                    it cannot express this: every hour is now both
//                    a fresh hour and a sweep hour.
// Routing on the clock, not on the cron string, so the wrangler.toml
// patterns can change without touching this code. One cron invocation
// covers all pages for its slot time (see the fan-out note in
// scheduled() — typical cost is ~0.1 ms per page, dedup short-circuit).
// fetch(): the GLUE.md §3.1 contract — all endpoints require the
//   KAHWA_GLUE_TRIGGER_KEY Bearer secret, EXCEPT POST /run (which
//   uses WORKER_ADMIN_KEY) and GET /breaking-check (which uses
//   WORKER_ADMIN_KEY via ?t=, the goalbot ?t=BULLETIN_TOKEN pattern):
//   GET  /health     — watchdog heartbeat (GLUE shape + diagnostics)
//   GET  /slot-check — T+30 backup check (cron-job.org or self-cron)
//   GET  /breaking-check — HTTP trigger for the breaking robot
//                          (cron-job.org every 5 min; the account is
//                          at the 5/5 Free cron-trigger cap, so the
//                          */5 trigger cannot land)
//   POST /mark-done  — CircleCI reports a finished slot (KV write)
//   GET  /slot-state — read-only KV lookup (CircleCI slot gate)
//   GET  /sweep      — retry + reconciliation pass
//   POST /burst      — capacity leg: post up to BURST_MAX_PER_CALL
//                      fresh text posts for one page, under the daily
//                      cap DAILY_TEXT_CAP_PER_PAGE (see "Capacity" below)
//   POST /desk-post  — desks leg: post ONE staged desk story
//                      (Arabic message + official source link) to
//                      the News page, under the daily cap
//                      DESK_MAX_PER_DAY, deduped by idempotency_key
//   POST /run        — manual slot run (deploy test / recovery)
// Every endpoint answers within 5 s; slow work (LLM, Facebook,
// CircleCI re-fire) runs after the response via ctx.waitUntil().
// ------------------------------------------------------------------
//
// CAPACITY vs SCHEDULE (read this before changing any number):
//   SCHEDULE (what actually runs every day): 12 slots/day per page
//   — 8 via CircleCI (24 full posts/day total, text + cards +
//   reels) + 4 Worker-only text extras (36 posts/day total).
//   That is the credit-bound ceiling for FULL posts — more would
//   need paid compute; no free way exists. The +4 are TEXT-ONLY:
//   cards and reels still stop at 8/page/day.
//   Activepieces 1,000/mo is the shared leg budget: 12/page/day
//   = 36/day = 1,080/mo IF Activepieces carries every post (it
//   runs out ~day 28); the chain is first-success-wins with
//   WoopSocial ranked above it, so the rate holds if WoopSocial
//   carries its share. 11/page/day (990/mo) is the Activepieces-only
//   sustained floor. 16/page/day needs a leg that lifts the
//   Activepieces bind (see the slot config comment above).
//   CAPACITY (what the system is ABLE to do): the Worker text leg
//   can post far more than 100 text posts/page/day (see POST /burst
//   and the DAILY_TEXT_CAP_PER_PAGE var). Capacity is NOT the
//   schedule: the cap defaults to the scheduled rate (12/page)
//   and is raised only by the owner, deliberately, with measurement.
//   Walls that bound real capacity (not code): the free LLM quota
//   for 300 generations/day (UNVERIFIED — measure after deploy;
//   template fallback needs no LLM at all), Facebook's tolerance
//   for high-frequency posting (a restricted Page posts ZERO), and
//   the supply of fresh distinct stories in the feeds.
// ------------------------------------------------------------------

// CircleCI API v2 trigger (used by the sweep to re-fire a missed
// slot). Repo slug per page — the `gh/` form is the GitHub OAuth
// integration form. D5 RESOLVED 2026-11-07: the org uses GitHub
// OAuth (verified in the CircleCI UI), so the `gh/` slugs below
// are correct; if the org ever moves to the GitHub App the slug
// becomes `circleci/<org-uuid>/<project-uuid>` and re-fires 404.
const CIRCLECI_PROJECT_SLUG = {
  news: "gh/kahouanews/kahwa-news-publisher",
  sports: "gh/kahouanews/kahwa-bulletin",
  haya: "gh/kahouanews/haya-tech-agent",
};
const CIRCLECI_API = "https://circleci.com/api/v2/project";

function glueAuth(request, env) {
  // All glue endpoints share one trigger key (GLUE.md §3.1), stored
  // as a Workers Secret named KAHWA_GLUE_TRIGGER_KEY. No key
  // configured = the endpoint is not usable yet (503, diagnosable,
  // not confused with a wrong key).
  if (!env.KAHWA_GLUE_TRIGGER_KEY) return { ok: false, status: 503, error: "glue key not configured" };
  const auth = request.headers.get("Authorization") || "";
  if (auth !== `Bearer ${env.KAHWA_GLUE_TRIGGER_KEY}`) return { ok: false, status: 401, error: "unauthorized" };
  return { ok: true };
}

function parseSlotParams(url, nowMs = Date.now()) {
  // date = Algiers date of the slot (GLUE.md §1.2), slot 1..SLOT_COUNT,
  // page is REQUIRED and is the GLUE page name (news|sports|haya).
  // Slots are per-page now: any page may use any slot number — there
  // is no fixed page-per-slot table to validate against. The returned
  // page is the GLUE name (callers that need the Worker's internal
  // category use pageToCategory()).
  //
  // Date resolution (cron-job.org offers NO date variable — only
  // %cjo:unixtime% and %cjo:uuid4% — so the 24 check jobs cannot pass
  // a hardcoded date; GLUE.md §3.3):
  //   1. explicit `date=YYYY-MM-DD` wins when present and valid;
  //   2. else `ts=<unix timestamp>` — seconds, as %cjo:unixtime%
  //      emits (milliseconds accepted too) — converted to the
  //      ALGIERS date of that instant;
  //   3. else today's Algiers date (check jobs fire at slot time
  //      +30 min, always for today's slot).
  // A bad explicit date or a bad ts is still a 400 — a wrong date
  // must fail loudly, never silently resolve to the wrong slot.
  const rawDate = url.searchParams.get("date") || "";
  const rawTs = url.searchParams.get("ts");
  let date = rawDate;
  if (!date && rawTs !== null && rawTs !== "") {
    const ts = Number(rawTs);
    if (!Number.isFinite(ts) || ts <= 0) return { ok: false, error: "ts must be a unix timestamp" };
    // %cjo:unixtime% is seconds; accept milliseconds too (>= 1e12
    // cannot be seconds before year 33658, so it must be ms).
    const ms = ts >= 1e12 ? ts : ts * 1000;
    date = algiersDate(new Date(ms));
  }
  if (!date) date = algiersDate(new Date(nowMs));
  const slot = Number(url.searchParams.get("slot"));
  const page = (url.searchParams.get("page") || "").toLowerCase();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: "date must be YYYY-MM-DD" };
  if (!Number.isInteger(slot) || slot < 1 || slot > SLOT_COUNT) return { ok: false, error: "slot must be 1.." + SLOT_COUNT };
  if (!PAGES.includes(page)) return { ok: false, error: "page must be news|sports|haya" };
  return { ok: true, date, slot, page };
}

function slotStartUtcMs(date, slot) {
  // Slots 1-8 start at 07:00 + (N-1)*2 UTC; Worker-only extras
  // 9-12 start at their WORKER_EXTRA_SLOT_HOUR, on the given
  // (Algiers) date.
  const [y, m, d] = date.split("-").map(Number);
  const hour = slot <= CIRCLECI_SLOT_COUNT
    ? SLOT_START_HOUR + (slot - 1) * SLOT_INTERVAL_HOURS
    : WORKER_EXTRA_SLOT_HOUR[slot];
  return Date.UTC(y, m - 1, d, hour, 0, 0);
}

async function readSlotState(env, page, date, slot) {
  return env.KAHWA_STATE.get(slotKey(page, date, slot), "json").catch(() => null);
}

async function reFireCircleCI(env, date, slot, page) {
  // One CircleCI pipeline re-fire (sweep only). Returns true on 2xx.
  // No token configured = cannot re-fire (caller falls back to the
  // Worker backup). The token is never logged or returned.
  const token = env.CIRCLECI_PERSONAL_TOKEN;
  if (!token) { log("sweep_no_token", { date, slot, page }); return false; }
  const slug = CIRCLECI_PROJECT_SLUG[page];
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(`${CIRCLECI_API}/${slug}/pipeline`, {
        method: "POST",
        signal: ctrl.signal,
        headers: { "Circle-Token": token, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          branch: "main",
          parameters: { slot, page, run_date: date, trigger_source: "api" },
        }),
      });
      log("sweep_refire", { date, slot, page, status: res.status });
      return res.status >= 200 && res.status < 300;
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    log("sweep_refire_error", { date, slot, page, reason: String(e?.name || e).slice(0, 80) });
    return false;
  }
}

async function sweepRecover(env, date, jobs) {
  // Runs AFTER the /sweep response (ctx.waitUntil): CircleCI re-fire
  // first, Worker text backup only if the re-fire fails. Never both
  // for the same slot. Haya slots fall through to the same Worker
  // backup as any page — runSlot step 3b (HAYA_POST_ENABLED) is the
  // SINGLE gate for Haya posting: "false" = check-only, no backup;
  // "true" = backup runs. (Before this fix the sweep hardcoded a
  // Haya skip here, so a missed Haya slot was unrecoverable even
  // after the flag flipped to "true" — Haya 1-2, 2026-11-14.)
  // jobs are {page, slot} pairs (page = GLUE name).
  for (const { page, slot } of jobs) {
    // Story-hash check FIRST: if the post is already on the Page
    // (published by a scheduler leg that never marked KV), mark the
    // slot done and re-create NOTHING — already-queued or
    // already-published posts are NEVER moved (double-post risk).
    const state = await readSlotState(env, page, date, slot);
    // F3 (2026-11-21): match the stored Arabic HEADLINE (the message's
    // first line), not the English source title — an Arabic post never
    // contains the English title, so the old check always missed and the
    // sweep re-posted. Legacy records without a headline fall back to
    // the title (same behaviour as before for those).
    if (state?.story_hash && (state?.headline || state?.story_title)) {
      const category = pageToCategory(page);
      if (await pageFeedHasStory(env, category, state.headline || state.story_title)) {
        // F3: the post IS on the Page — the record is now verified, so
        // a later sweep trusts it and never re-checks this slot.