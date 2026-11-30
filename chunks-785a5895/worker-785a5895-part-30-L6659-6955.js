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
      // POST /api/v1/posts with body {socialAccountIds:[id], caption,
      // publishNow:true}. socialAccountIds are Ampli's own ids (GET
      // /accounts), NOT the Facebook Page id. publishNow posts at once.
      body: JSON.stringify({ socialAccountIds: [AMPLI_ACCOUNT_BY_PAGE[page]], caption: message, publishNow: true, timezone: "Africa/Algiers" }),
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
    const id = j?.id || j?.data?.id || null;
    return { ok: true, postId: id ? String(id) : null };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// ==================================================================
// ShapelessAI + Hermoso scheduler legs (added 2026-11-14, owner
// order: both legs serve ALL THREE pages — parity, not Sports-only).
// API shapes are copied from the goalbot's proven publishers
// (kahwa-goalbot worker.js: shapelessPost / hermosoPost, live since
// Oct 2026; the goalbot's ?sstat=1 / ?hstat=1 show both legs keyed
// and healthy). The worker adapts them to the scheduler result shape
// ({ok, postId, status, authFailed, queueFull, dailyExhausted,
// resetAt, retryAfter, isBlock, code, detail}) so the breaker and
// the chain-budget rules apply unchanged.
// BOTH legs publish IMMEDIATELY (no scheduledAt): that is the shape
// the goalbot proves live (Ampli, rank 13, does the same with
// publishNow:true). The worker's other scheduled legs post at dueAt
// (now+5 min); a slot runs at its slot time, so immediate publish is
// on-time publish, and the sweep still verifies the Page feed by
// story_hash. dueAtMs is accepted for the dispatcher signature and
// ignored — documented, not accidental.
// SHARED BUDGETS (one counter per leg for ALL pages, in KAHWA_STATE):
// Shapeless 10 posts/UTC day + 125 credits/month (1 credit per post
// attempt — the credit/post relation is UNVERIFIED; the provider's
// 402 free_daily_cap is the hard backstop); Hermoso 5 posts/calendar
// month. A claim is made AFTER the media upload and BEFORE the
// create call, and refunded (best-effort) ONLY on 402/429/auth/
// no-id — exactly the goalbot's rule ("a failed post keeps its
// slot": other failures keep the claim). KV read-modify-write can
// race by ±1 under concurrent slots; the provider cap is the
// backstop, and the volume (36 slots/day) makes a race harmless.
// ==================================================================

// Shapeless connection IDs (GET /api/connections, verified
// 2026-11-14, browser task): public IDs, not secrets. Vars
// SHAPELESS_CONN_<PAGE> override; the map is the verified fallback.
// The IDs are NOT in wrangler.toml on purpose: the worker is at
// ~62/64 bindings (Free cap) — adding 3 more vars is not free.
const SHAPELESS_CONN_BY_PAGE = {
  news: "c27c9864-3383-4e89-8ee1-0d964eb0660f",
  sports: "156f60a5-0199-483a-9dba-3d399b14c51d",
  haya: "be80bab3-0559-450e-aa4f-15f5006e9bbf",
};
// Hermoso page IDs (Facebook Page IDs, public): the leg addresses
// the page directly. FB_PAGE_ID_<PAGE> vars override; the map is the
// verified fallback — load-bearing while the vars are still
// REPLACE_WITH_* placeholders live.
const HERMOSO_PAGE_BY_PAGE = {
  news: "1421674611030655",
  sports: "1376897938841799",
  haya: "1319960804543916",
};

const SHAPELESS_DAY_CAP = 10;    // Free: 10 posts per UTC day, all pages
const SHAPELESS_MONTH_CAP = 125; // Free: 125 credits/month, all pages
const HERMOSO_MONTH_CAP = 5;     // Free: 5 posts per calendar month, all pages

function shapelessConnFor(env, page) {
  const v = env["SHAPELESS_CONN_" + String(page || "").toUpperCase()] || "";
  if (v && !v.startsWith("REPLACE_WITH_")) return v;
  return SHAPELESS_CONN_BY_PAGE[page] || "";
}
function hermosoPageIdFor(env, page) {
  const v = env["FB_PAGE_ID_" + String(page || "").toUpperCase()] || "";
  if (v && !v.startsWith("REPLACE_WITH_")) return v;
  return HERMOSO_PAGE_BY_PAGE[page] || "";
}

// Shared-budget counters (KAHWA_STATE). Keys:
//   kahwa:shapeless-day:<YYYY-MM-DD UTC>   (TTL 48 h)
//   kahwa:shapeless-month:<YYYY-MM UTC>     (TTL 40 d)
//   kahwa:hermoso-month:<YYYY-MM UTC>       (TTL 40 d)
async function budgetRead(env, key) {
  if (!env.KAHWA_STATE) return 0;
  try {
    const n = parseInt((await env.KAHWA_STATE.get(key)) || "0", 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch { return 0; }
}
async function budgetClaim(env, key, ttlS) {
  if (!env.KAHWA_STATE) return 1;
  const n = (await budgetRead(env, key)) + 1;
  try { await env.KAHWA_STATE.put(key, String(n), { expirationTtl: ttlS }); } catch { /* best-effort; provider cap is the backstop */ }
  return n;
}
async function budgetRefund(env, key, ttlS) {
  if (!env.KAHWA_STATE) return;
  const n = Math.max(0, (await budgetRead(env, key)) - 1);
  try { await env.KAHWA_STATE.put(key, String(n), { expirationTtl: ttlS }); } catch { /* best-effort */ }
}
function utcDayKey() { return new Date().toISOString().slice(0, 10); }
function utcMonthKey() { return new Date().toISOString().slice(0, 7); }
function nextUtcMidnightMs(nowMs) {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0);
}
function nextMonthStartMs(nowMs) {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0);
}
// One fetch with the worker's standard timeout (used by the probes).
async function fetchWithTimeout(url, init = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try { return await fetch(url, { ...init, signal: ctrl.signal }); }
  finally { clearTimeout(timer); }
}

// ShapelessAI (rank 5, TEST-FIRST — gated by SHAPELESS_TEST_ENABLED).
// Shape copied from the goalbot's shapelessPost (live): media upload
// PUT {base}/studio/attachments/<name> returns
// {attachment:{mediaKey}}; create POST {base}/posts with
// {connectionId, postText, mediaKeys?} returns {id, status}.
// Publish is IMMEDIATE (no scheduledAt — see the section header).
// 402 free_daily_cap / trial_exhausted → dailyExhausted until the
// UTC reset (resetsAt honoured when parseable); 429 → retryAfter;
// 401/403 → authFailed (probe hourly). Media upload failure FAILS
// CLOSED (no text downgrade — a photo slot marked done without its
// photo would be a silent loss, same rule as the Voholabs photo
// path). A failed create keeps the budget claim (goalbot rule),
// except 402/429/auth/no-id, which refund it.
async function callShapeless(env, page, message, dueAtMs, mediaUrl) {
  const key = env.SHAPELESS_KEY;
  const conn = shapelessConnFor(env, page);
  if (!key || !conn) return { ok: false, code: !key ? "not_configured" : "missing_page_binding" };
  const dayKey = "kahwa:shapeless-day:" + utcDayKey();
  const monthKey = "kahwa:shapeless-month:" + utcMonthKey();
  if ((await budgetRead(env, dayKey)) >= SHAPELESS_DAY_CAP) {
    return { ok: false, status: 402, dailyExhausted: true, resetAt: nextUtcMidnightMs(Date.now()), detail: "shapeless: daily cap reached" };
  }
  if ((await budgetRead(env, monthKey)) >= SHAPELESS_MONTH_CAP) {
    return { ok: false, status: 402, dailyExhausted: true, resetAt: nextMonthStartMs(Date.now()), detail: "shapeless: monthly credit cap reached" };
  }
  const base = "https://shapelessai.com/api";
  const A = { authorization: "Bearer " + String(key).trim(), "user-agent": "kahwa-worker" };
  const media = typeof mediaUrl === "string" ? mediaUrl.trim() : "";
  let mediaKeys = [];
  if (media) {
    // Image only — the worker passes picked.image (a single image
    // URL). Upload first (goalbot shape); any failure fails closed.
    const mCtrl = new AbortController();
    const mTimer = setTimeout(() => mCtrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const m = await fetch(media, { signal: mCtrl.signal });
      if (!m.ok) return { ok: false, status: m.status, code: "media_fetch_failed" };
      const buf = await m.arrayBuffer();
      if (buf.byteLength > 10e6) return { ok: false, code: "media_too_big" };
      const ext = /png/i.test(m.headers.get("content-type") || "") ? "png" : "jpg";
      const fn = `kahwa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const u = await fetch(`${base}/studio/attachments/${fn}`, {
        method: "PUT", signal: mCtrl.signal,
        headers: { ...A, "content-type": m.headers.get("content-type") || "image/jpeg" },
        body: buf,
      });
      const uj = await u.json().catch(() => ({}));
      if (u.status === 401 || u.status === 403) return { ok: false, status: u.status, authFailed: true };
      const mediaKey = uj?.attachment?.mediaKey;
      if (!mediaKey) return { ok: false, status: u.status, code: "media_upload_failed" };
      mediaKeys = [mediaKey];
    } catch (e) {
      return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
    } finally {
      clearTimeout(mTimer);
    }
  }
  await budgetClaim(env, dayKey, 48 * 3600);
  await budgetClaim(env, monthKey, 40 * 24 * 3600);
  const refund = async () => {
    await budgetRefund(env, dayKey, 48 * 3600);
    await budgetRefund(env, monthKey, 40 * 24 * 3600);
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const body = { connectionId: conn, postText: message };
    if (mediaKeys.length) body.mediaKeys = mediaKeys;
    const res = await fetch(`${base}/posts`, {
      method: "POST", signal: ctrl.signal,
      headers: { ...A, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) { await refund(); return { ok: false, status: res.status, authFailed: true }; }
      if (res.status === 429) {
        await refund();
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: false, resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      if (res.status === 402) {
        await refund();
        const resetsAt = j?.resetsAt ? Date.parse(j.resetsAt) : 0;
        return { ok: false, status: 402, dailyExhausted: true, resetAt: Number.isFinite(resetsAt) && resetsAt > 0 ? resetsAt : nextUtcMidnightMs(Date.now()) };
      }
      return { ok: false, status: res.status };
    }
    const id = j?.id || null;
    if (!id) { await refund(); return { ok: false, status: 200, detail: "shapeless: no post id returned" }; }
    return { ok: true, postId: String(id) };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}
