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
  // drops the photo there; slots refuse text-only before reaching
  // here unless TEXT_ONLY bypasses that gate).
  const legs = schedulerLegs(env);
  const PHOTO_LEGS = new Set(["voholabs", "shapeless", "hermoso"]);
  const orderedLegs = mediaUrl
    ? [...legs.filter((l) => PHOTO_LEGS.has(l.id)), ...legs.filter((l) => !PHOTO_LEGS.has(l.id))]
    : legs;
  const breakers = await loadSchedBreakers(env);
  const t0 = Date.now();
  const dueAtMs = Date.now() + 5 * 60 * 1000;
  let dirty = false;

  for (const leg of orderedLegs) {
    if (Date.now() - t0 > SCHED_CHAIN_BUDGET_MS) {
      log("sched_budget", { reason: "chain budget exceeded" });
      break;
    }
    if (leg.testFlag && (env[leg.testFlag] || "false") !== "true") {
      log("sched_skip", { leg: leg.id, reason: "test-first flag off" });
      continue;
    }
    if (leg.kind === "none") {
      log("sched_skip", { leg: leg.id, reason: "manual leg — human only, last resort" });
      continue;
    }
    // Per-kind configuration check (an unconfigured leg costs nothing).
    if (leg.kind === "buffer" && (!leg.key || !env["BUFFER_CHANNEL_ID_" + page.toUpperCase()])) {
      log("sched_skip", { leg: leg.id, reason: "no key/channel configured" });
      continue;
    }
    if (leg.kind === "voholabs" && (!leg.key || !leg.endpoint)) {
      log("sched_skip", { leg: leg.id, reason: "no key/endpoint configured" });
      continue;
    }
    if (leg.kind === "woopsocial" && (!leg.key || !env["WOOPSOCIAL_ACCOUNT_ID_" + page.toUpperCase()])) {
      log("sched_skip", { leg: leg.id, reason: "no key/account configured" });
      continue;
    }
    // Shapeless/Hermoso (ranks 5/9, added 2026-11-14): per-page
    // connection (Shapeless) / Page ID (Hermoso) — both legs cover
    // all 3 pages, so there is NO page-coverage guard here (unlike
    // Status200/Ampli below); a page with no mapping is a config
    // skip, never a leg failure.
    if (leg.kind === "shapeless" && (!leg.key || !shapelessConnFor(env, page))) {
      log("sched_skip", { leg: leg.id, reason: "no key/connection configured" });
      continue;
    }
    if (leg.kind === "hermoso" && (!leg.key || !hermosoPageIdFor(env, page))) {
      log("sched_skip", { leg: leg.id, reason: "no key/page configured" });
      continue;
    }
    // Webhook legs: resolve the URL. A leg may carry a single
    // webhookUrl (dynamic-page legs: OttoKit, Latenode, FastHook,
    // Pipedream, Activepieces, Make, Zapier) or a per-page map
    // webhookUrlByPage (fixed-page legs: Albato has one automation
    // per page; IFTTT is News-only). No URL for this page = skip.
    let webhookUrl = "";
    if (leg.kind === "webhook") {
      webhookUrl = leg.webhookUrlByPage ? (leg.webhookUrlByPage[page] || "") : (leg.webhookUrl || "");
      if (!webhookUrl) {
        log("sched_skip", { leg: leg.id, reason: "no webhook URL configured for page " + page });
        continue;
      }
    }
    if ((leg.kind === "status200" || leg.kind === "ampli") && (!leg.key || !leg.endpoint)) {
      log("sched_skip", { leg: leg.id, reason: "no key/endpoint configured" });
      continue;
    }
    // Page coverage (verified 2026-11-10): Status 200 Free = 1 profile,
    // so it can only post to Kahwa news. Ampli Free = 2 accounts
    // (news 1986, sports 1987); Haya tech is not connected. A leg
    // that cannot serve this page is SKIPPED, never a failure — the
    // breaker must not open for a page the leg never served.
    if (leg.kind === "status200" && page !== "news") {
      log("sched_skip", { leg: leg.id, reason: "Status200 is News-only on Free (1 profile)" });
      continue;
    }
    if (leg.kind === "ampli" && !AMPLI_ACCOUNT_BY_PAGE[page]) {
      log("sched_skip", { leg: leg.id, reason: "no Ampli account for page " + page });
      continue;
    }
    const br = breakers[leg.id];
    if (br && br.openUntil > Date.now()) {
      log("sched_skip", { leg: leg.id, reason: "breaker OPEN", openUntil: br.openUntil });
      continue;
    }

    let res;
    try {
      if (leg.kind === "graph") res = await postToFacebook(env, category, message);
      else if (leg.kind === "buffer") res = await callBuffer(env, page, message, dueAtMs);
      else if (leg.kind === "voholabs") res = await callVoholabs(env, page, message, dueAtMs, mediaUrl);
      else if (leg.kind === "woopsocial") res = await callWoopSocial(env, page, message, dueAtMs);
      else if (leg.kind === "shapeless") res = await callShapeless(env, page, message, dueAtMs, mediaUrl);
      else if (leg.kind === "hermoso") res = await callHermoso(env, page, message, dueAtMs, mediaUrl);
      else if (leg.kind === "webhook") res = await callSchedulerWebhook(env, webhookUrl, page, category, message, storyHash, leg.payload || "legacy");
      else if (leg.kind === "status200") res = await callStatus200(env, page, message, storyHash, dueAtMs);
      else if (leg.kind === "ampli") res = await callAmpli(env, page, message, storyHash, dueAtMs);
    } catch (e) {
      res = { ok: false, status: 0 };
      log("sched_error", { leg: leg.id, reason: String(e?.name || e).slice(0, 80) });
    }
    if (res.ok) {
      if (breakers[leg.id]) { delete breakers[leg.id]; dirty = true; }
      if (dirty) await saveSchedBreakers(env, breakers);
      log("sched_ok", { leg: leg.id });
      return { ok: true, postId: res.postId || null, leg: leg.id };
    }
    // Error 368: global pause — try NO other leg.
    if (res.isBlock) return { ok: false, isBlock: true, code: res.code, detail: res.detail };
    if (res.code === "missing_page_binding") {
      log("sched_skip", { leg: leg.id, reason: "missing page binding" });
      continue;
    }
    // Queue full: skip this leg for THIS post only — do not OPEN
    // the breaker, do not count a failure (it drains as posts publish).
    if (res.queueFull) {
      log("sched_queue_full", { leg: leg.id, reason: "queue full — this post only" });
      continue;
    }
    // Failure: record it, open the breaker per the rule, move on.
    const prev = breakers[leg.id] || { failures: 0, openUntil: 0 };
    const failures = prev.failures + 1;
    let openUntil = 0;
    if (res.authFailed) {
      // 401/403: key expired/revoked — human step needed; probe hourly.
      openUntil = Date.now() + SCHED_AUTH_OPEN_MS;
      log("sched_auth_expired", { leg: leg.id, reason: "key expired — human step needed" });
    } else if (res.dailyExhausted) {
      openUntil = res.resetAt || Date.now() + SCHED_BREAKER_OPEN_MS;
    } else if (failures >= 3) {
      const waitMs = res.retryAfter ? res.retryAfter * 1000 : 0;
      openUntil = Date.now() + Math.max(SCHED_BREAKER_OPEN_MS, waitMs);
    }
    breakers[leg.id] = { failures, openUntil };
    dirty = true;
    log("sched_fail", { leg: leg.id, status: res.status || 0, failures, openUntil });
  }
  if (dirty) await saveSchedBreakers(env, breakers);
  return { ok: false, reason: "all scheduler legs failed or skipped" };
}

// Buffer Free (rank 1): GraphQL, single endpoint, always POST,
// Bearer personal API key. createPost with dueAt +
// schedulingType "scheduled". Errors arrive inside HTTP 200 as an
// errors array AND as typed mutation errors (LimitReachedError =
// queue full, 10/channel) — handle both shapes. A 429 carries
// Retry-After + a named window (RATE_LIMIT_EXCEEDED, window
// "15m"/"1day"/"30days"); a 429 does NOT consume quota. Buffer's
// own retry guidance: MAX_ATTEMPTS 3, MAX_WAIT 900 s (a 30d
// Retry-After can be weeks away — honour it, never retry into a
// monthly window). VERIFY the exact mutation shape against
// developers.buffer.com at deploy (the shape below follows the
// documented createPost + dueAt + schedulingType fields).
async function callBuffer(env, page, message, dueAtMs) {
  const key = env.BUFFER_API_KEY;
  const channelId = env["BUFFER_CHANNEL_ID_" + page.toUpperCase()];
  if (!key || !channelId) return { ok: false, code: "not_configured" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch("https://api.buffer.com", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        query: "mutation($input: CreatePostInput!) { createPost(input: $input) { id } }",
        variables: { input: { channelId, text: message, dueAt: new Date(dueAtMs).toISOString(), schedulingType: "scheduled" } },
      }),
    });
    const j = await res.json().catch(() => null);
    const errText = JSON.stringify(j?.errors || j?.error || "");
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 429) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: /30days|1day/.test(errText), resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      return { ok: false, status: res.status };
    }
    if (j?.errors?.length) {
      if (/LimitReachedError/.test(errText)) return { ok: false, code: "queue_full", queueFull: true };
      if (/RATE_LIMIT_EXCEEDED/.test(errText)) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: /30days|1day/.test(errText), resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      return { ok: false, status: 200, detail: String(j.errors[0]?.message || "buffer error").slice(0, 200) };
    }
    const id = j?.data?.createPost?.id;
    if (!id) return { ok: false, status: 200, detail: "buffer: no post id returned" };
    return { ok: true, postId: String(id) };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// Voholabs Studio (rank 3, TEST-FIRST — gated by
// VOHO_TEST_ENABLED="false" by default; see schedulerLegs).
// Call shape VERIFIED 2026-11-11 from the live public API docs
// (voholabs.com/docs/api) + the Studio live test (a [TEST — Kahwa]
// post scheduled +5 min published on the Haya Tech page 01:37 CET):
// auth is `Authorization: <key>` with NO Bearer prefix; POST
// {base}/posts with {"type":"schedule","date": ISO-8601 UTC,
// "shortLink": false, "tags": [], "posts": [{"integration": {"id":
// CHANNEL_ID from GET /integrations}, "settings": {post_type:
// "post", url: "", title: "", text_format_preset_id: ""}, "value":
// [{"content": "<p dir=\"auto\">MESSAGE</p>", "image": []}]}]}.
// Channel IDs are plain-text vars VOHO_CHANNEL_ID_<PAGE> (public
// IDs, not secrets). Only Haya has a channel so far — News/Sports
// return missing_page_binding and the scheduler tries the next leg.
// Do NOT flip the flag until the Worker-leg live proof passes.
// Upload one image URL to the Voholabs media library
// (POST {base}/upload-from-url). Returns { ok: true, id, path } on 2xx
// with a usable body, else { ok: false, status, code, authFailed?,
// retryAfter? }. The media is only attached when the response carries