    // Page DYNAMIC from payload page_id. Payload: kahwa
    // {text, page_id}. Webhook stored as secret FASTHOOK_WEBHOOK_URL.
    { id: "fasthook", rank: 7, status: "proven", kind: "webhook", payload: "kahwa",
      webhookUrl: env.FASTHOOK_WEBHOOK_URL || "" },
    // Rank 8 — Albato (added 2026-11-09): Free, 100 transactions/mo,
    // 5 active automations, 2 steps/automation. Webhook trigger →
    // Facebook Pages "Create publication". LIMIT: the action does
    // NOT support a dynamic page — ONE automation per page (3
    // automations, within the 5-automation Free limit). So the
    // webhook URL is PER PAGE: ALBATO_WEBHOOK_URL_NEWS/SPORTS/HAYA.
    // Payload: kahwa {text, page_id} (page_id is declared but the
    // action ignores it — the page is fixed per automation).
    // Trial auto-applied at signup, ends 2026-11-16 → reverts to Free.
    { id: "albato", rank: 8, status: "proven", kind: "webhook", payload: "kahwa",
      webhookUrlByPage: {
        news: wh.albato_news || env.ALBATO_WEBHOOK_URL_NEWS || "",
        sports: wh.albato_sports || env.ALBATO_WEBHOOK_URL_SPORTS || "",
        haya: wh.albato_haya || env.ALBATO_WEBHOOK_URL_HAYA || "",
      } },
    // REMOVED 2026-11-14 (dormant-legs package, approved by Momo): rank 9 Pipedream — Workflows shut down 2027-03-31, no workflow ever created. Ranks are not renumbered.
    // Rank 9 — Hermoso (added 2026-11-14, owner order: the leg must
    // serve ALL THREE pages). Free: 5 posts per calendar month,
    // SHARED across all pages (enforced in code — see callHermoso).
    // All 3 Pages are ticked in the tffh account's Meta connector
    // (verified 2026-11-14); the leg addresses the page by its
    // Facebook Page ID (FB_PAGE_ID_<PAGE> var, with the verified IDs
    // as the hardcoded fallback in HERMOSO_PAGE_BY_PAGE — the vars
    // are still REPLACE_WITH_* placeholders live). TEST-FIRST: flag
    // HERMOSO_TEST_ENABLED="true" REQUIRED. Do NOT flip it until the
    // dry-run proof passes (far-future 2027 DRAFT created + read back
    // + deleted — see hermosoDryRunProbe). Rank 9 reuses the vacated
    // Pipedream rank. VALUE WARNING (stated plainly, as ordered):
    // 5 posts/month TOTAL is ~1 post per page every 18 days — this
    // leg is a near-emergency spare, not volume. It is built because
    // the owner ordered parity across all three pages, and it costs
    // nothing while idle. Placed at rank 9 on purpose: it fires only
    // when ranks 0–8 all fail, so the 5/month is not burned on the
    // first 5 posts of the month.
    { id: "hermoso", rank: 9, status: "test-first", kind: "hermoso", testFlag: "HERMOSO_TEST_ENABLED",
      key: env.HERMOSO_KEY },
    // Rank 10 — IFTTT (added 2026-11-09): Free, 1,000 credits/mo.
    // Webhooks event "kahwa_publish" → Facebook Pages "Create a
    // status message". Filter code parses JSON → post text = the
    // "text" field. LIMITS: (1) Page FIXED to Kahwa News (dynamic
    // page NOT supported) — only the news page has a URL, so this
    // leg is skipped for sports/haya. (2) COST: 90 credits/run
    // (trigger 20 + filter 30 + action 40) = ~11 posts/month —
    // EMERGENCY leg only, very low volume. Payload: kahwa
    // {text, page_id}. Webhook stored as secret IFTTT_WEBHOOK_URL.
    { id: "ifttt", rank: 10, status: "proven", kind: "webhook", payload: "kahwa",
      webhookUrlByPage: { news: wh.ifttt || env.IFTTT_WEBHOOK_URL || "" } },
    // Rank 11 — Make (1,000 credits/mo free, no card; Facebook Pages
    // module exists; native scheduling UNVERIFIED — the schedule
    // trigger publishes at slot time instead). 2 active scenarios,
    // 15-min minimum interval. Covers 139% of the 720/mo need.
    // LAST RESORT by owner decision (2026-11-09): Make is the last
    // option — every other leg is tried first. Payload: legacy
    // {page, message, story_hash}.
    { id: "make", rank: 11, status: "proven", kind: "webhook", payload: "legacy",
      webhookUrl: env.MAKE_WEBHOOK_URL || "" },
    // Rank 12 — Status 200 Uploads (NEW, Oct 2026; emergency only):
    // free forever, no card, REST API on Free with unlimited keys
    // and NO monthly request cap, 30 successful posts/mo (all
    // networks combined; failed posts don't count). Scheduling via
    // API up to 365 days, dryRun mode, Idempotency-Key. 31st post
    // in a calendar month (UTC) → 429 monthly_limit_reached with
    // error.resets_at = 1st of next month. 1 profile per network on
    // Free = 1 Facebook Page only (Kahwa news — see the News-only
    // guard in publishViaScheduler). Endpoint is a var
    // (STATUS200_ENDPOINT). Shape verified 2026-11-10 from the
    // OpenAPI spec (status200uploads.com/openapi.yaml): POST
    // /api/v2/posts, Bearer <rl_key>, body {post:{accountId:
    // "@salsalo", platform:"facebook", content:{text}, scheduledFor?}}.
    { id: "status200", rank: 12, status: "proven", kind: "status200",
      endpoint: env.STATUS200_ENDPOINT || "", key: env.STATUS200_API_KEY },
    // Rank 13 — Ampli (emergency only): free $0, 2 channels, 30
    // published posts/mo, MCP + public API on every plan (1 API key
    // on Free). Only 2 of the 3 Pages (news 1986, sports 1987;
    // Haya is not connected — see the guard in publishViaScheduler).
    // Endpoint is a var (AMPLI_ENDPOINT). Shape verified 2026-11-10
    // from useampli.com/docs: POST /api/v1/posts, Bearer <vf_key>,
    // body {socialAccountIds:[id], caption, publishNow:true}.
    { id: "ampli", rank: 13, status: "proven", kind: "ampli",
      endpoint: env.AMPLI_ENDPOINT || "", key: env.AMPLI_API_KEY },
    // Rank 14 — Zapier (100 tasks/mo free, no card; Facebook Pages
    // is a standard app). Micro-emergency only (~4 days at 24/day).
    // NOTE: Webhooks by Zapier is a Premium app — the Zap runs on
    // the 14-day Pro trial that came free with sign-up (ends ~24 Nov
    // 2026); after the trial it may stop on the Free plan unless
    // upgraded. Payload "zapier" {page_id, message} matches the Zap.
    { id: "zapier", rank: 14, status: "proven", kind: "webhook", payload: "zapier",
      webhookUrl: env.ZAPIER_WEBHOOK_URL || "" },
    // Rank 15 — Metricool (manual-only): free, no card, 1 brand,
    // 20 posts/mo — but NO API on Free (API on Advanced/Custom
    // only). Dashboard only, so it cannot be automated. No call
    // shape — the dispatcher logs and skips it. LAST-RESORT ONLY:
    // used only if all automated legs fail.
    { id: "metricool", rank: 15, status: "manual", kind: "none" },
    // Rank 16 — Manual floor (Business Suite / Publer dashboard).
    // No call shape — the dispatcher logs and skips it. The Graph
    // API buffer (≥24 h deep) covers the outage while a human
    // queues. LAST-RESORT ONLY: used only if all automated legs fail.
    { id: "manual", rank: 16, status: "manual", kind: "none" },
  ];
}

// Scheduler circuit-breaker state (KV, one key for all legs):
//   kahwa:sched-breakers = { "<legId>": { failures, openUntil } }
// Same shape as the LLM breakers: loaded once per publishViaScheduler
// invocation (one KV read); written back ONLY when a leg's state
// changed — the common case (the first leg works) costs no extra
// write, so the 1,000/day KV write budget is untouched. A passed
// openUntil is a half-open probe: exactly the one call that follows
// decides whether the leg is healthy again (a probe success CLOSES
// the leg automatically — no human step to re-enable).
const SCHED_BREAKERS_KEY = "kahwa:sched-breakers";
const SCHED_CHAIN_BUDGET_MS = 20000; // stop walking after this long
const SCHED_BREAKER_OPEN_MS = 15 * 60 * 1000; // 3×5xx/timeout → OPEN 15 min
const SCHED_AUTH_OPEN_MS = 60 * 60 * 1000; // 401/403 (key expired) → probe hourly

async function loadSchedBreakers(env) {
  if (!env.KAHWA_STATE) return {};
  try {
    const raw = await env.KAHWA_STATE.get(SCHED_BREAKERS_KEY).catch(() => null);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

async function saveSchedBreakers(env, map) {
  if (!env.KAHWA_STATE) return;
  try { await env.KAHWA_STATE.put(SCHED_BREAKERS_KEY, JSON.stringify(map)); } catch { /* breaker state is best-effort; the chain works without it */ }
}

// Walk the ordered scheduler legs top→bottom and return the first
// successful publish, or { ok: false }. Rules (research report §5.2):
// - 401/403 → key expired/revoked: OPEN immediately (probe hourly),
//   alert "key expired — human step needed". NEVER retry. Do NOT
//   delete/re-queue that leg's already-queued posts.
// - 429 with a named window → OPEN until the stated reset (Buffer
//   Retry-After; Status200 resets_at). Never retry into a monthly
//   window.
// - Buffer LimitReachedError (queue full) → skip this leg for THIS
//   post only (do not OPEN the leg — it drains as posts publish).
// - 3 consecutive 5xx/timeouts → OPEN 15 min, then half-open probe.
// - Error 368 (Facebook spam block) → global pause of ALL legs:
//   return immediately with isBlock, try NO other leg.
// - A leg is skipped when: its test-first flag is off, it has no
//   key/endpoint/webhook configured, or its breaker is OPEN.
// Scheduled legs (Buffer/Voholabs/Status200/Ampli) get dueAt = now +
// 5 min: the post is due now, so it is scheduled as soon as the
// leg allows (Buffer needs a future dueAt).
async function publishViaScheduler(env, page, category, message, storyHash, mediaUrl) {
  // mediaUrl: a photo URL for this post, threaded through to legs
  // that can carry a photo (Voholabs, Shapeless, Hermoso). When a
  // photo is present the photo legs are tried FIRST — the old order
  // let the text-only Graph leg win and "succeed" before any photo
  // leg was tried, so a photo post could never happen. Callers pass
  // undefined for posts that are allowed text-only: breaking posts,
  // and — while TEXT_ONLY is on — every slot too (postPickedItem