// the pages connected in WoopSocial are covered (currently Kahwa
// sports only; connect a 2nd page in the WoopSocial dashboard to
// cover it). Buffer's key expires 2026-11-27; WoopSocial takes over
// as the effective rank-1 scheduler leg when Buffer is skipped.
// ------------------------------------------------------------------

// Webhook URLs for the scheduler legs — stored as ONE secret
// SCHED_WEBHOOKS (a JSON object) instead of one variable per leg.
// Reason (2026-11-09): the Worker already has 61 variables and the
// Free plan caps at 64 per Worker — 7 separate webhook secrets
// would make 68 and Cloudflare refuses the deploy. One JSON secret
// holds all 5 and costs a single slot (62/64). The JSON keys are:
// latenode, albato_news, albato_sports, albato_haya, ifttt.
// FastHook is deliberately NOT in the JSON (its
// Page token is a placeholder and its workflow is a Draft — its leg
// stays unwired until a real token exists). A malformed JSON parses
// to {} (all 5 legs skipped, logged) — the other legs still work.
// Individual env vars (e.g. OTTOKIT_WEBHOOK_URL) are still honoured
// as a fallback if present.
function schedWebhooks(env) {
  try { return JSON.parse(env.SCHED_WEBHOOKS || "{}"); } catch { return {}; }
}

// Ordered scheduler leg table — BEST → WEAKEST. Statuses:
// "proven" (verified free tier), "test-first" (unproven,
// flag-gated — skipped until a live test passes), "manual" (no call
// shape, human only — last-resort). Legs with no key (or no
// endpoint/webhook) configured are skipped with a log — an
// unconfigured leg costs nothing and breaks nothing.
function schedulerLegs(env) {
  const wh = schedWebhooks(env);
  return [
    // Rank 0 — PRIMARY: Facebook Graph API direct (postToFacebook).
    // Scheduled posts live on Facebook's own servers; the buffer IS
    // the first failover. No published daily cap (Business Use Case
    // rate limit 4,800 × engaged users/24 h is the known unquantified
    // risk on this leg — a new page with ~0 engaged users formulas
    // to ~0; see the 100/day research).
    { id: "graph-api", rank: 0, status: "proven", kind: "graph" },
    // Rank 1 — Buffer Free (stays rank 1 until its key expires
    // 2026-11-27 or it fails; key regeneration is a human step,
    // then it auto-returns). 3 channels, 10 scheduled per channel
    // at a time (refillable queue — posts publish, slots free up;
    // NOT a monthly cap). API on Free via GraphQL since 27 May 2026
    // (single endpoint https://api.buffer.com, always POST, Bearer
    // personal API key). Limits (official dev docs, crawled
    // 2026-11-07): 150 req/15 min, 600/24 h, 1,000 per channel up
    // to 3,000/30 days. The 27 Nov 2026 expiry matches a 30-day key
    // — at regeneration (24–26 Nov, human step) choose 1 YEAR.
    // Media: NO file-upload endpoint — images/video must be hosted
    // at a public, stable HTTPS URL.
    { id: "buffer", rank: 1, status: "proven", kind: "buffer",
      endpoint: "https://api.buffer.com", key: env.BUFFER_API_KEY },
    // Rank 2 — WoopSocial — TEST-FIRST ONLY, never the default until
    // a live API test passes. Free, unlimited Facebook posts, API +
    // MCP on Free, 2 social accounts (only the pages connected in
    // WoopSocial are covered — currently Kahwa sports only; connect
    // a 2nd page in the dashboard to cover it). Secret
    // WOOPSOCIAL_API_KEY, flag WOOP_TEST_ENABLED="true" REQUIRED —
    // same pattern as VOHO_TEST_ENABLED. Per-page social account IDs
    // are vars WOOPSOCIAL_ACCOUNT_ID_<PAGE> (sports:
    // 193159089465851904, the WoopSocial social account ID for Kahwa
    // sports). The Buffer replacement: when Buffer's key expires
    // 2026-11-27, this leg becomes the effective rank-1 scheduler.
    // Do NOT flip the flag until a live API test passes (a DRAFT post
    // via the API, verified in the WoopSocial dashboard, then
    // deleted — see callWoopSocial). API docs:
    // https://docs.woopsocial.com/api-reference/posts/create-post
    { id: "woopsocial", rank: 2, status: "test-first", kind: "woopsocial", testFlag: "WOOP_TEST_ENABLED",
      endpoint: "https://api.woopsocial.com/v1", key: env.WOOPSOCIAL_API_KEY },
    // Rank 3 — Voholabs Studio — TEST-FIRST ONLY, never the default
    // until a live test passes. Free, unlimited channels + unlimited
    // scheduled posts + public API + MCP + 30 webhooks, no card, no
    // trial — THE single best replacement ON PAPER, but the claim is
    // vendor-only (voholabs.com, Nov 2026; no independent
    // verification, no uptime promise, free plan weeks old). Secret
    // VOHO_API_KEY, flag VOHO_TEST_ENABLED="true" REQUIRED — same
    // pattern as the Z.ai ZAI_TEST_ENABLED gate. Do NOT flip it
    // until the live test (§7 checklist in the research report)
    // passes: signup with no card/phone, a Page connects, a post is
    // scheduled via the public API, it publishes, the queue lists
    // via API, no cap, no fast-expiring credential. The API base
    // URL + exact call shape were RECORDED BY THE LIVE TEST on
    // 2026-11-11 (see callVoholabs): auth has NO Bearer prefix, the
    // channel ID comes from VOHO_CHANNEL_ID_<PAGE>. An empty base
    // means the leg is skipped. Re-check Voholabs pricing in early
    // Dec 2026 (the free plan is the most likely to change).
    { id: "voholabs", rank: 3, status: "test-first", kind: "voholabs", testFlag: "VOHO_TEST_ENABLED",
      endpoint: (env.VOHO_API_BASE || "").replace(/\/$/, ""), key: env.VOHO_API_KEY },
    // Rank 4 — Activepieces, the LIVE fallback (1,000 runs/mo free,
    // no card; Facebook Pages piece verified, Nov 2026: Create Page
    // Post/Photo/Video, OAuth). Wired as 1 flow + router covering
    // all 3 Pages, so it works under either the "unlimited flows"
    // or the "2 active flows" reading (sources conflict). The flow
    // runs at call time and publishes immediately — there is no
    // queue inside this leg, so failover is just "call the next
    // leg's webhook instead". Covers 139% of the 720/mo need.
    // Payload: legacy {page, message, story_hash} (the flow was
    // built against the Worker's original webhook shape).
    { id: "activepieces", rank: 4, status: "proven", kind: "webhook", payload: "legacy",
      webhookUrl: env.ACTIVEPIECES_WEBHOOK_URL || "" },
    // REMOVED 2026-11-14 (dormant-legs package, approved by Momo): rank 5 OttoKit — Free is 250 tasks/mo, account never opened. Ranks are not renumbered.
    // Rank 5 — ShapelessAI (added 2026-11-14, owner order: the leg
    // must serve ALL THREE pages). Free: 10 posts per UTC day + 125
    // credits/month, SHARED across all pages (the budget is enforced
    // in code — see callShapeless — never per page). All 3 Pages are
    // connected in the tffh account (verified 2026-11-14): the
    // connection IDs are vars SHAPELESS_CONN_<PAGE>, with the verified
    // IDs as the hardcoded fallback in SHAPELESS_CONN_BY_PAGE.
    // TEST-FIRST: flag SHAPELESS_TEST_ENABLED="true" REQUIRED. Do NOT
    // flip it until the dry-run proof passes (far-future 2027 post
    // created + read back + deleted — see shapelessDryRunProbe).
    // Rank 5 reuses the vacated OttoKit rank (the number is free;
    // ranks are not renumbered elsewhere). Placed after Activepieces
    // on purpose: a scarce shared budget must be FAILOVER capacity,
    // not the primary path — it fires only when Buffer / WoopSocial /
    // Voholabs / Activepieces all fail, so the 10/day is not burned
    // on posts Activepieces could have carried.
    { id: "shapeless", rank: 5, status: "test-first", kind: "shapeless", testFlag: "SHAPELESS_TEST_ENABLED",
      key: env.SHAPELESS_KEY },
    // Rank 6 — Latenode (added 2026-11-09): Free, 10,000 CPU-sec/mo.
    // Webhook trigger → Facebook Pages "Create Post". KEY: Page
    // DYNAMIC from payload ({{1.body.page_id}}) — ONE scenario
    // covers all 3 pages. Sal opted in to ALL current + future
    // Pages/Businesses. Payload: kahwa {text, page_id}. No fixed
    // fallback — a payload without page_id fails (the Worker always
    // sends one). Webhook (prod):
    // https://webhook.latenode.com/121736/prod/ca86cd01-3b7f-4803-a25c-d3744a253dbf
    // (stored as secret LATENODE_WEBHOOK_URL).
    { id: "latenode", rank: 6, status: "proven", kind: "webhook", payload: "kahwa",
      webhookUrl: wh.latenode || env.LATENODE_WEBHOOK_URL || "" },
    // Rank 7 — FastHook (added 2026-11-09): Free, 5,000 credits/mo,
    // 3 active workflows, webhook trigger on Free (0 credits).
    // NO native Facebook Pages — the workflow calls the Graph API
    // directly (POST /{page_id}/feed, message from payload text).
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