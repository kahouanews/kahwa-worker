    }
    // POST /posts returns an ARRAY [{postId, integration}] live (9-step
    // test 2026-11-14 ~00:15 CET, step 5: 201 [{"postId":"..."}]); the
    // object shapes ({id}, {data:{id}}, {postId}) stay as fallbacks.
    // Without the array case postId came back null, so the dry-run
    // probe never deleted its test post and never set its marker.
    const id = j?.id || j?.data?.id || j?.postId || (Array.isArray(j) && j[0] ? j[0].postId || j[0].id : null) || null;
    return { ok: true, postId: id ? String(id) : null };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// WoopSocial (rank 2, TEST-FIRST — gated by WOOP_TEST_ENABLED="false"
// by default; see schedulerLegs). Free, unlimited Facebook posts,
// 2 social accounts on Free. API: POST
// https://api.woopsocial.com/v1/posts, Bearer WOOPSOCIAL_API_KEY.
// Text-only Facebook post: content [{text}], schedule
// SCHEDULE_FOR_LATER + scheduledFor (ISO 8601 UTC, must be in the
// future), socialAccounts [{platform: "FACEBOOK", socialAccountId,
// postType: "TEXT_ONLY"}]. Per-page account IDs are vars
// WOOPSOCIAL_ACCOUNT_ID_<PAGE> (sports: 193159089465851904).
// Response: the created post object; its id is the parent post id.
// Do NOT flip the flag until a live API test passes (a DRAFT post
// via the API, verified in the WoopSocial dashboard, then deleted).
async function callWoopSocial(env, page, message, dueAtMs) {
  const key = env.WOOPSOCIAL_API_KEY;
  const accountId = env["WOOPSOCIAL_ACCOUNT_ID_" + page.toUpperCase()];
  if (!key || !accountId) return { ok: false, code: "not_configured" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch("https://api.woopsocial.com/v1/posts", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        content: [{ text: message }],
        schedule: { type: "SCHEDULE_FOR_LATER", scheduledFor: new Date(dueAtMs).toISOString() },
        socialAccounts: [{ platform: "FACEBOOK", socialAccountId: accountId, postType: "TEXT_ONLY" }],
      }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 429) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: false, resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      return { ok: false, status: res.status };
    }
    const id = j?.id || null;
    if (!id) return { ok: false, status: 200, detail: "woopsocial: no post id returned" };
    return { ok: true, postId: String(id) };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// Flow legs (Activepieces rank 4, Make rank 5, Zapier rank 8):
// one generic webhook POST. The flow runs at call time and
// publishes immediately — there is no queue inside these legs.
// Payload carries the story_hash so the flow (or the Worker sweep)
// can dedup. A 2xx means the flow accepted the post (the flow's
// own publish result is not visible here — the sweep verifies the
// Page feed by story_hash).
// Generic webhook leg (Activepieces, Make, Zapier, OttoKit,
// Latenode, FastHook, Albato, Pipedream, IFTTT). Three payload
// shapes: "legacy" {page, message, story_hash} (the Worker's
// original shape — Activepieces, Make were built against it),
// "kahwa" {text, page_id} (the standard shape the new 2026-11-09
// legs were built against — OttoKit, Latenode, FastHook, Albato,
// Pipedream, IFTTT), and "zapier" {page_id, message, story_hash}
// (the Zapier Zap built 2026-11-10 maps Page <- page_id and
// Message <- message — it needs both). For "kahwa" and "zapier"
// the Page ID comes from CATEGORY_META[category] (env
// FB_PAGE_ID_NEWS/SPORTS/TECH).
async function callSchedulerWebhook(env, url, page, category, message, storyHash, payload = "legacy") {
  if (!url) return { ok: false, code: "not_configured" };
  let body;
  if (payload === "kahwa") {
    const meta = CATEGORY_META[category];
    const pageId = meta ? env[meta.pageIdVar] : "";
    if (!pageId) return { ok: false, code: "missing_page_binding", detail: meta ? meta.pageIdVar : "no category meta" };
    body = JSON.stringify({ text: message, page_id: pageId });
  } else if (payload === "zapier") {
    // The Zap (built 2026-11-10) maps Page <- page_id (numeric) and
    // Message <- message. It needs BOTH: "legacy" has message but no
    // page_id, "kahwa" has page_id but calls the text "text".
    const meta = CATEGORY_META[category];
    const pageId = meta ? env[meta.pageIdVar] : "";
    if (!pageId) return { ok: false, code: "missing_page_binding", detail: meta ? meta.pageIdVar : "no category meta" };
    body = JSON.stringify({ page_id: pageId, message, story_hash: storyHash });
  } else {
    body = JSON.stringify({ page, message, story_hash: storyHash });
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 429) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: false, resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      return { ok: false, status: res.status };
    }
    const j = await res.json().catch(() => null);
    const id = j?.id || j?.post_id || null;
    return { ok: true, postId: id ? String(id) : null };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// Status 200 Uploads (rank 6, emergency): REST API on Free, 30
// successful posts/mo. Idempotency-Key = the story_hash (a retry
// of the same post is a no-op server-side). 429 monthly_limit_reached
// carries error.resets_at = 1st of next month — honour it.
// Endpoint is a var (STATUS200_ENDPOINT, empty = skipped) — verify
// the exact path at deploy.
async function callStatus200(env, page, message, storyHash, dueAtMs) {
  const endpoint = env.STATUS200_ENDPOINT || "";
  const key = env.STATUS200_API_KEY;
  if (!endpoint || !key) return { ok: false, code: "not_configured" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "Idempotency-Key": storyHash },
      // Real API shape (verified 2026-11-10 from the OpenAPI spec
      // status200uploads.com/openapi.yaml): POST /api/v2/posts with
      // body {post:{accountId, platform, content:{text}, scheduledFor?}}.
      // accountId "@salsalo" is the profile handle (Free = 1 profile =
      // Kahwa news only). Media is not required for a Facebook text
      // post. scheduledFor = dueAt (now+5m) schedules it for 5 min out.
      body: JSON.stringify({ post: { accountId: "@salsalo", platform: "facebook", content: { text: message }, scheduledFor: new Date(dueAtMs).toISOString() } }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 429) {
        const resetsAt = j?.error?.resets_at ? Date.parse(j.error.resets_at) : 0;
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: true, resetAt: Number.isFinite(resetsAt) && resetsAt > 0 ? resetsAt : (retryAfter ? Date.now() + retryAfter * 1000 : 0) };
      }
      return { ok: false, status: res.status };
    }
    const id = j?.id || j?.data?.id || null;
    return { ok: true, postId: id ? String(id) : null };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// Ampli (rank 6, emergency): free $0, 2 channels, 30 published
// posts/mo, public API on every plan (1 API key on Free). Only 2 of
// the 3 Pages. Endpoint is a var (AMPLI_ENDPOINT, empty = skipped)
// — verify the exact path at deploy.
// Ampli social account ids (GET /api/v1/accounts, 2026-11-10; Haya connected
// 2026-11-22, id 2125 — Free plan allows 3 channels, verified live in the
// Ampli dashboard: 3/3 channels, 30 posts/month):
// Kahwa news = 1986, Kahwa sports = 1987, Haya tech = 2125. A page with
// no id here is skipped by the dispatcher (see the ampli guard
// in publishViaScheduler) — it is never a leg failure.
const AMPLI_ACCOUNT_BY_PAGE = { news: "1986", sports: "1987", haya: "2125" };
async function callAmpli(env, page, message, storyHash, dueAtMs) {
  const endpoint = env.AMPLI_ENDPOINT || "";
  const key = env.AMPLI_API_KEY;
  if (!endpoint || !key) return { ok: false, code: "not_configured" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      // Real API shape (verified 2026-11-10 from useampli.com/docs):