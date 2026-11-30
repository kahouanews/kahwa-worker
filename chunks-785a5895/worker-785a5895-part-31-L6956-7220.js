// Hermoso (rank 9, TEST-FIRST — gated by HERMOSO_TEST_ENABLED).
// Shape copied from the goalbot's hermosoPost (live): media must be
// Hermoso-hosted first (POST {base}/media?url=, idempotency-key,
// returns {url}); create POST {base}/posts with
// {channels:["facebook"], caption, targets:{pageId}, media?}.
// Publish is IMMEDIATE (no scheduled_at — see the section header).
// 402 / insufficient_credits → dailyExhausted until the 1st of next
// month; 429 → retryAfter; 401 / connector_error /
// authentication_error → authFailed. Media hosting failure FAILS
// CLOSED (no text downgrade). Budget: 5 posts/calendar month,
// SHARED across pages — the claim is made before the create call
// and refunded only on 402/429/auth/no-id (goalbot rule).
async function callHermoso(env, page, message, dueAtMs, mediaUrl) {
  const key = env.HERMOSO_KEY;
  const pageId = hermosoPageIdFor(env, page);
  if (!key || !pageId) return { ok: false, code: !key ? "not_configured" : "missing_page_binding" };
  const monthKey = "kahwa:hermoso-month:" + utcMonthKey();
  if ((await budgetRead(env, monthKey)) >= HERMOSO_MONTH_CAP) {
    return { ok: false, status: 402, dailyExhausted: true, resetAt: nextMonthStartMs(Date.now()), detail: "hermoso: monthly cap reached" };
  }
  const base = "https://app.hermoso.ai/v1";
  const A = { authorization: "Bearer " + String(key).trim(), "user-agent": "kahwa-worker" };
  const media = typeof mediaUrl === "string" ? mediaUrl.trim() : "";
  let mediaArr = [];
  if (media) {
    // Single image (worker passes picked.image). Hermoso hosts it
    // first; any failure fails closed (no text downgrade).
    try {
      const u = await fetchWithTimeout(`${base}/media?url=${encodeURIComponent(media)}`, {
        method: "POST",
        headers: { ...A, "idempotency-key": crypto.randomUUID() },
      });
      const uj = await u.json().catch(() => ({}));
      if (u.status === 401 || u.status === 403) return { ok: false, status: u.status, authFailed: true };
      if (u.status === 429) {
        const retryAfter = parseRetryAfter(u.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: false, resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      if (!uj?.url) return { ok: false, status: u.status, code: "media_upload_failed" };
      mediaArr = [{ url: uj.url, type: "image" }];
    } catch (e) {
      return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
    }
  }
  await budgetClaim(env, monthKey, 40 * 24 * 3600);
  const refund = async () => { await budgetRefund(env, monthKey, 40 * 24 * 3600); };
  try {
    const body = { channels: ["facebook"], caption: message, targets: { pageId } };
    if (mediaArr.length) body.media = mediaArr;
    const res = await fetchWithTimeout(`${base}/posts`, {
      method: "POST",
      headers: { ...A, "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => null);
    const errType = j?.error?.type || "";
    const errCode = j?.error?.code || "";
    if (!res.ok || !j?.id) {
      if (res.status === 401 || res.status === 403 || errType === "connector_error" || errType === "authentication_error") {
        await refund();
        return { ok: false, status: res.status, authFailed: true };
      }
      if (res.status === 429) {
        await refund();
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: false, resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      if (res.status === 402 || errType === "insufficient_credits") {
        await refund();
        return { ok: false, status: 402, dailyExhausted: true, resetAt: nextMonthStartMs(Date.now()) };
      }
      if (res.ok && !j?.id) { await refund(); return { ok: false, status: 200, detail: "hermoso: no post id returned" }; }
      return { ok: false, status: res.status, detail: errCode ? String(errCode).slice(0, 80) : undefined };
    }
    return { ok: true, postId: String(j.id) };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  }
}

// Dry-run probes (mirror the goalbot's ?ptest=sched shapes, which are
// live-proven): a far-future 2027 post/draft is created, read back,
// then deleted — nothing public. Each runs at most once per marker
// TTL (7 days Shapeless, 30 days Hermoso — the Hermoso proof costs
// 1 of the 5 monthly posts IF the provider counts drafts, so it is
// monthly at most). Never blocks the slot. The probes do NOT touch
// the shared-budget counters (a probe is not a published post).
const SHAPELESS_PROBE_MARKER = "kahwa:shapeless_probe_done";
const HERMOSO_PROBE_MARKER = "kahwa:hermoso_probe_done";
const LEG_PROBE_DATE_ISO = "2027-06-01T10:00:00Z";

async function shapelessDryRunProbe(env, page) {
  let done = null;
  try { done = await env.KAHWA_STATE.get(SHAPELESS_PROBE_MARKER); } catch { /* marker read failed: probe anyway */ }
  if (done) return;
  const key = env.SHAPELESS_KEY;
  const conn = shapelessConnFor(env, page);
  if (!key || !conn) {
    log("shapeless_probe_skip", { leg: "shapeless", reason: "no key/connection for page" });
    return;
  }
  const A = { authorization: "Bearer " + String(key).trim(), "user-agent": "kahwa-worker", "content-type": "application/json" };
  const AH = { authorization: A.authorization, "user-agent": A["user-agent"] };
  try {
    const r = await fetchWithTimeout("https://shapelessai.com/api/posts", {
      method: "POST", headers: A,
      body: JSON.stringify({ connectionId: conn, postText: "[TEST — Kahwa] dry-run probe (2027, deleted immediately)", scheduledAt: LEG_PROBE_DATE_ISO }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d?.id) {
      log("shapeless_probe_failed", { leg: "shapeless", status: r.status, code: "no_post_id" });
      return;
    }
    const g = await fetchWithTimeout("https://shapelessai.com/api/posts/" + encodeURIComponent(d.id), { headers: AH });
    const gd = await g.json().catch(() => ({}));
    const x = await fetchWithTimeout("https://shapelessai.com/api/posts/" + encodeURIComponent(d.id), { method: "DELETE", headers: AH });
    log("shapeless_probe", { leg: "shapeless", postId: String(d.id), readBack: g.status, readStatus: (gd?.post?.status || gd?.status || ""), deleted: x.ok, deleteStatus: x.status });
    if (x.ok) await env.KAHWA_STATE.put(SHAPELESS_PROBE_MARKER, "1", { expirationTtl: 7 * 24 * 3600 }).catch(() => {});
  } catch (e) {
    log("shapeless_probe_failed", { leg: "shapeless", code: "network", detail: String(e?.name || e).slice(0, 80) });
  }
}

async function hermosoDryRunProbe(env, page) {
  let done = null;
  try { done = await env.KAHWA_STATE.get(HERMOSO_PROBE_MARKER); } catch { /* marker read failed: probe anyway */ }
  if (done) return;
  const key = env.HERMOSO_KEY;
  const pageId = hermosoPageIdFor(env, page);
  if (!key || !pageId) {
    log("hermoso_probe_skip", { leg: "hermoso", reason: "no key/page for page" });
    return;
  }
  const A = { authorization: "Bearer " + String(key).trim(), "user-agent": "kahwa-worker", "content-type": "application/json" };
  const AH = { authorization: A.authorization, "user-agent": A["user-agent"] };
  try {
    const r = await fetchWithTimeout("https://app.hermoso.ai/v1/posts", {
      method: "POST", headers: A,
      body: JSON.stringify({ channels: ["facebook"], caption: "[TEST — Kahwa] dry-run probe (2027 draft, deleted immediately)", scheduled_at: LEG_PROBE_DATE_ISO, visibility: "draft", targets: { pageId } }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d?.id) {
      log("hermoso_probe_failed", { leg: "hermoso", status: r.status, code: "no_post_id" });
      return;
    }
    const g = await fetchWithTimeout("https://app.hermoso.ai/v1/posts/" + encodeURIComponent(d.id), { headers: AH });
    const gd = await g.json().catch(() => ({}));
    const x = await fetchWithTimeout("https://app.hermoso.ai/v1/posts/" + encodeURIComponent(d.id), { method: "DELETE", headers: AH });
    log("hermoso_probe", { leg: "hermoso", postId: String(d.id), readBack: g.status, readStatus: (gd?.status || ""), deleted: x.ok, deleteStatus: x.status });
    if (x.ok) await env.KAHWA_STATE.put(HERMOSO_PROBE_MARKER, "1", { expirationTtl: 30 * 24 * 3600 }).catch(() => {});
  } catch (e) {
    log("hermoso_probe_failed", { leg: "hermoso", code: "network", detail: String(e?.name || e).slice(0, 80) });
  }
}

// Check whether a story is already on the Page's feed — the sweep's
// story_hash check (research report §5.3 rule 4). The KV record
// holds the story_hash + story_title; the Page feed holds the post
// messages (the title is embedded in every Worker-built message).
// A match means the post DID publish (via a scheduler leg that never
// marked KV) — the sweep must NOT re-create it. A feed-fetch
// failure FAILS OPEN (recovery proceeds; the Worker's claim/seen
// dedup still protects against a Worker double-post). The needle is
// the first 80 characters of the title (distinctive, robust to
// message truncation).
async function pageFeedHasStory(env, category, storyTitle) {
  const meta = CATEGORY_META[category];
  const pageId = env[meta.pageIdVar];
  const token = env[meta.tokenVar];
  if (!pageId || !token || !storyTitle) return false;
  const needle = String(storyTitle).slice(0, 80);
  if (needle.length < 10) return false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(`https://graph.facebook.com/${env.FB_API_VERSION || "v26.0"}/${pageId}/posts?fields=message&limit=25&access_token=${encodeURIComponent(token)}`, { signal: ctrl.signal });
      if (!res.ok) return false;
      const j = await res.json().catch(() => null);
      const posts = j?.data || [];
      return posts.some((p) => typeof p.message === "string" && p.message.includes(needle));
    } finally {
      clearTimeout(timer);
    }
  } catch { return false; }
}

// F3 (2026-11-21): confirm a Graph-API post id really exists on
// Facebook. GET /{post-id}?fields=id with the page token. Any failure
// (404, 400, network, no token) is false — fail closed, never assume.
// Only the Graph leg returns a real Facebook object id; every scheduler
// leg returns a queue id, so this check applies to graph-api only.
async function verifyFbPostId(env, category, postId) {
  const meta = CATEGORY_META[category];
  const pageId = env[meta.pageIdVar];
  const token = env[meta.tokenVar];
  if (!pageId || !token || !postId) return false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(`https://graph.facebook.com/${env.FB_API_VERSION || "v26.0"}/${encodeURIComponent(String(postId))}?fields=id&access_token=${token}`, { signal: ctrl.signal });
      if (!res.ok) return false;
      const j = await res.json().catch(() => null);
      return !!j?.id;
    } finally { clearTimeout(timer); }
  } catch { return false; }
}

// F3 test surface (2026-11-21): named exports for the node test harness
// (test-f3-false-done.mjs) only; no runtime behaviour. (postPickedItem /
// runSlot are exercised through the default export's /slot-check and
// /sweep endpoints, so this patch does not re-export them — the F2 patch
// already exports them and a duplicate export would be a SyntaxError.)
export { verifyFbPostId, pageFeedHasStory, sweepRecover };

// ------------------------------------------------------------------
// Shared publish core — used by BOTH the slot path (runSlot) and the
// capacity path (runBurst, POST /burst). One implementation, two
// callers: a fix here fixes both legs.
// ------------------------------------------------------------------

// Kill switches shared by every publishing path: KV binding, the
// WORKER_ENABLED var, the operator off flag, the Facebook 368 block.
// Returns {ok:true} or {ok:false, reason}. NEVER posts when false.
// (runSlot keeps its own inline steps 0–2 verbatim so its verified
// behavior does not change; runBurst uses this helper.)
async function checkKillSwitches(env) {
  const now = Date.now();
  if (!env.KAHWA_STATE) return { ok: false, reason: "no KV binding" };
  if ((env.WORKER_ENABLED || "true") !== "true") return { ok: false, reason: "worker disabled" };
  const off = await env.KAHWA_STATE.get("kahwa:off").catch(() => null);
  if (off === "1") return { ok: false, reason: "operator off flag" };
  const fbBlock = await env.KAHWA_STATE.get("kahwa:fb_block", "json").catch(() => null);
  if (fbBlock && fbBlock.until > now) return { ok: false, reason: "facebook blocked" };
  return { ok: true };
}

// Pick the next fresh, clean story for a page: fetch both feeds,
// corroborate, skip seen/banned items. Returns {picked, seen,
// feedsChecked} or {picked: null, reason, seen, feedsChecked}.
// `seen` is the day's seen-hash set (shared across slot and burst
// posts for the page — a story is posted at most once per day,
// whichever leg posts it). `extraSeen` holds hashes posted by the
// current invocation but not yet written to KV (burst batching —
// see runBurst); they are skipped exactly like seen ones.
// ------------------------------------------------------------------
// Slot news-worthiness (fix 2026-11-20, slot-quality): the slot path
// used to take the FIRST passing item in feed order — BBC's top 5 are
// all soft features, so the pick was systematically a feature, not
// news (the 12:30 ghost post: a 5h22m-old feature, no facts, 240 px
// photo). Score title+description; the pick is the highest scorer,
// and a slot needs >= SLOT_MIN_SCORE to post at all. Slots are hourly,
// so an item older than SLOT_MAX_AGE_MIN is not news any more.
// ------------------------------------------------------------------
const SLOT_MIN_SCORE = 25;
// Slot age window (fix 2026-11-21, slot-empty): 120 min starved Haya —
// Ars Technica publishes ~5/day, so its freshest item is usually
// >120 min old and every Haya slot went empty. 240 min keeps an item
// "news" for one slot cycle + the T+90 sweep retry while still
// excluding yesterday's stories (the F1 age tests now use 300 min
// for "stale"). Slots are hourly; breaking keeps its own 30-min gate.
const SLOT_MAX_AGE_MIN = 240;
const SLOT_SCORE_RE = /\d+\s*-\s*\d+/; // "2-1"
const SLOT_DIGIT_RE = /[\d\u0660-\u0669\u06F0-\u06F9]/; // Latin + Arabic-Indic digits