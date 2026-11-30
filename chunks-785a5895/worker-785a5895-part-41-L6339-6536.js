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
// a string id + path AND (when the API reports one) status "ready" —
// an unready media object cannot be posted yet, so that fails closed
// too. Auth header is the bare key (NO Bearer prefix) — same as /posts.
// Proven live 2026-11-14 ~00:15 CET (9-step test): 201 { id, path,
// status: "ready" } for the verified test image.
async function vohoUploadImage(base, key, url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(base + "/upload-from-url", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: key },
      body: JSON.stringify({ url }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 429) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter };
      }
      return { ok: false, status: res.status };
    }
    const id = j?.id;
    const path = j?.path;
    if (typeof id !== "string" || !id || typeof path !== "string" || !path) return { ok: false, status: 200, code: "bad_upload_shape" };
    if (j?.status && j.status !== "ready") return { ok: false, status: 200, code: "media_not_ready" };
    return { ok: true, id, path };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// Voholabs Studio (rank 3, TEST-FIRST — gated by VOHO_TEST_ENABLED).
// PHOTO PATH (added 2026-11-14, branch fix/voholabs-photo): when the
// caller supplies a media URL, the image is uploaded FIRST via
// vohoUploadImage and the returned media is attached as value[].image[]
// on POST /posts. The photo body is the exact shape proven live by the
// 9-step API test on 2026-11-14 ~00:15 CET (upload → 201 {id, path,
// status:"ready"}; post with settings {"__type":"facebook"} and
// plain-text content → 201, queued; a Facebook post costs 0 credits).
// The TEXT-ONLY path is byte-for-byte the pre-photo code (settings
// {post_type:"post", ...}, <p dir="auto"> wrapper, image: []) — its
// settings shape is still unproven live; if a dry-run slot ever shows
// it failing, switch it to the proven {"__type":"facebook"} settings
// (one-line change; see VOHO-PHOTO-BUILD.md §3).
// FAIL-CLOSED on upload failure: a caller that supplies a media URL
// asked for a PHOTO post. Silently downgrading to text would mark the
// slot "done" with the photo missing. So an upload failure returns
// failure (NO text post attempted) and the scheduler tries the next
// leg (Buffer / Make / ...) which may handle the photo; the slot
// retries on the next attempt. Auth/429 from the upload propagate
// with the same semantics as a /posts failure so the breaker treats
// them identically. The media URL is never logged (it may carry
// signed query params). Worst-case wall time for a photo call is
// ~2 × FETCH_TIMEOUT_MS (upload + post); the chain budget
// (SCHED_CHAIN_BUDGET_MS) is checked between legs, so a slow photo
// leg can only consume the remainder of the chain, never overrun it.
// Delete a scheduled Voholabs post by id (DELETE {base}/posts/<id>).
// Proven live 2026-11-14 (9-step API test): 200 {"id", "group"}.
async function vohoDeletePost(base, key, postId) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(base + "/posts/" + encodeURIComponent(postId), {
      method: "DELETE",
      signal: ctrl.signal,
      headers: { Authorization: key },
    });
    return { ok: res.ok, status: res.status };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// Dry-run photo probe: exercise the real Voholabs leg (upload + schedule)
// once, on a far-future date, then delete the scheduled post immediately.
// Proves the worker's callVoholabs end-to-end without publishing anything.
// Runs at most once per 7 days (KV marker kahwa:voho_probe_done).
// Fail-closed: any failure is logged and the marker is NOT set, so the
// next photo slot retries. The uploaded media object is left in the
// Voholabs library (one orphaned test image; the scheduled post — the
// part that matters — is deleted). The image URL is never logged.
const VOHO_PROBE_MARKER = "kahwa:voho_probe_done";
const VOHO_PROBE_DATE_MS = Date.parse("2027-06-01T00:00:00Z");
async function vohoDryRunPhotoProbe(env, page, imageUrl) {
  let done = null;
  try {
    done = await env.KAHWA_STATE.get(VOHO_PROBE_MARKER);
  } catch {
    // KV read failed: probe anyway (the marker is set only on success).
  }
  if (done) return;
  const channelId = env["VOHO_CHANNEL_ID_" + page.toUpperCase()] || "";
  if (!channelId) {
    log("voho_photo_probe_skip", { leg: "voholabs", reason: "no channel for page" });
    return;
  }
  const res = await callVoholabs(env, page, "[TEST — Kahwa] photo probe (dry-run, to be deleted)", VOHO_PROBE_DATE_MS, imageUrl);
  if (!res.ok) {
    log("voho_photo_probe_failed", { leg: "voholabs", status: res.status || 0, code: res.code || "" });
    return;
  }
  if (!res.postId) {
    log("voho_photo_probe_failed", { leg: "voholabs", status: 200, code: "no_post_id" });
    return;
  }
  const base = (env.VOHO_API_BASE || "").replace(/\/$/, "");
  const del = await vohoDeletePost(base, env.VOHO_API_KEY, res.postId);
  log("voho_photo_probe", { leg: "voholabs", postId: res.postId, deleted: !!del.ok, deleteStatus: del.status || 0 });
  if (del.ok) {
    await env.KAHWA_STATE.put(VOHO_PROBE_MARKER, "1", { expirationTtl: 7 * 24 * 3600 }).catch(() => {});
  }
}

async function callVoholabs(env, page, message, dueAtMs, mediaUrl) {
  const base = (env.VOHO_API_BASE || "").replace(/\/$/, "");
  const key = env.VOHO_API_KEY;
  if (!base || !key) return { ok: false, code: "not_configured" };
  const channelId = env["VOHO_CHANNEL_ID_" + page.toUpperCase()] || "";
  if (!channelId) return { ok: false, code: "missing_page_binding" };
  const media = typeof mediaUrl === "string" ? mediaUrl.trim() : "";
  let images = [];
  if (media) {
    if (!/^https:\/\/[^/\s]+/i.test(media) || media.length > 2048) {
      log("voho_photo_invalid_url", { leg: "voholabs" });
      return { ok: false, code: "invalid_media_url" };
    }
    const up = await vohoUploadImage(base, key, media);
    if (!up.ok) {
      log("voho_photo_upload_failed", { leg: "voholabs", status: up.status || 0, code: up.code || "" });
      if (up.authFailed) return { ok: false, status: up.status, authFailed: true };
      if (up.status === 429) {
        return { ok: false, status: 429, retryAfter: up.retryAfter, dailyExhausted: false, resetAt: up.retryAfter ? Date.now() + up.retryAfter * 1000 : 0 };
      }
      return { ok: false, status: up.status || 0, code: up.code || "photo_upload_failed" };
    }
    images = [{ id: up.id, path: up.path }];
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const safe = (message || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    // Photo posts use the live-proven body verbatim (settings
    // {"__type":"facebook"}, plain-text content). Text posts keep the
    // pre-photo body byte-for-byte (see the header comment above).
    const settings = images.length ? { __type: "facebook" } : { post_type: "post", url: "", title: "", text_format_preset_id: "" };
    const content = images.length ? message || "" : `<p dir="auto">${safe}</p>`;
    const res = await fetch(base + "/posts", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: key },
      body: JSON.stringify({
        type: "schedule",
        date: new Date(dueAtMs).toISOString(),
        shortLink: false,
        tags: [],
        posts: [
          {
            integration: { id: channelId },
            settings,
            value: [{ content, image: images }],
          },
        ],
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