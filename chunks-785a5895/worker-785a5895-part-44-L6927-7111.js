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