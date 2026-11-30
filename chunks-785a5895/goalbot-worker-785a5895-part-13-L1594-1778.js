      if ((await lvl()) >= 2) return; KV_STATS.w++; try { await kv.put(k, v, o); } catch (e) { kvErr(e); }
    },
    async delete(k) {
      memo.set(k, null);
      if (KV_ONLY.test(k)) return kvDel(k);
      if (!doDown) { try { await DO({ op: "kc_del", k }); return; } catch { doDown = true; } }
      if (kvb) { if (NO_FALLBACK.test(k) || KVB_MEM.test(k)) { DMEM.delete(k); return; } dmemSet(k, null, 3600); if (!kvbAllow(k)) return; }
      if ((await lvl()) < 2) { KV_STATS.d++; try { await kv.delete(k); } catch (e) { kvErr(e); } }
    },
    async list(o) { // never needed by goalbot code; guarded so a future caller can't burn the 1k/day list cap
      if (guard && (await lvl()) >= 1) return { keys: [], list_complete: true };
      KV_STATS.l++; try { return await kv.list(o); } catch (e) { kvErr(e); return { keys: [], list_complete: true }; }
    },
  };
  return { ...env, STATE: S };
}
// Durable Object side (QuotaDO storage, keys "kc:<key>" = {v, e(ms, 0 = none)} / {tomb, e})
async function kcHandle(st, b) {
  const now = Date.now(), K = (k) => "kc:" + k;
  if (b.op === "kc_mget") {
    const m = {}, keys = (b.keys || []).slice(0, 128);
    const got = await st.get(keys.map(K)); // Map
    for (const k of keys) { const e = got.get(K(k)); if (e && (!e.e || e.e > now)) m[k] = e.tomb ? { tomb: 1 } : { v: e.v }; }
    return { ok: true, m };
  }
  if (b.op === "kc_put") {
    await st.put(K(b.k), { v: String(b.v), e: b.ttl ? now + b.ttl * 1000 : 0 });
    KC_PUTS++; if (KC_PUTS % 300 === 0) await kcPrune(st, now);
    return { ok: true };
  }
  if (b.op === "kc_claim") { const e = await st.get(K(b.k)); if (e && !e.tomb && (!e.e || e.e > now)) return { ok: false, v: e.v }; await st.put(K(b.k), { v: String(b.v || "1"), e: now + (b.ttl || 43200) * 1000 }); return { ok: true }; } // atomic put-if-absent (DO is single-threaded)
  if (b.op === "kc_del") { await st.put(K(b.k), { tomb: 1, e: now + 30 * 86400000 }); return { ok: true }; }
  if (b.op === "kc_stats") { // per UTC day KV op counters + throttle level (self-measured; watchdog reports its own ops as ext.wd)
    const dk = "kvc:" + new Date(now).toISOString().slice(0, 10), cur = (await st.get(dk)) || { r: 0, w: 0, d: 0, err: 0 };
    let dirty = false;
    if (b.add) { for (const x of ["r", "w", "d", "l", "err", "q"]) cur[x] = (+cur[x] || 0) + (+b.add[x] || 0); if (b.add.lastErr) cur.lastErr = b.add.lastErr; dirty = true; }
    if (b.ext && b.src) { const sk = String(b.src).slice(0, 8), o = (cur.ext = cur.ext || {})[sk] || {}; for (const x of ["r", "w", "d", "l", "err"]) o[x] = (+o[x] || 0) + (+b.ext[x] || 0); cur.ext[sk] = o; dirty = true; } // per-tick increments from the watchdog
    const tot = {}, pct = {};
    for (const x of ["r", "w", "d", "l"]) { tot[x] = (+cur[x] || 0) + (KV_GW_RESERVE[x] || 0) + Object.values(cur.ext || {}).reduce((a, e) => a + (+e[x] || 0), 0); pct[x] = Math.round(100 * tot[x] / KV_LIMITS[x]); }
    pct.q = Math.round(100 * (+cur.q || 0) / KV_LIMITS.q);
    const mx = Math.max(pct.r, pct.w, pct.d, pct.l);
    let L = mx >= KV_THR[1] ? 2 : mx >= KV_THR[0] ? 1 : 0, why = L ? `${mx}% of a free KV cap` : "";
    if ((b.add && isLimitErr(b.add.lastErr)) || (b.ext && b.ext.limitHit)) { L = 2; why = "KV refused: " + String((b.add && b.add.lastErr) || "watchdog saw 429").slice(0, 80); }
    if (b.lvl != null && +b.lvl > L) { L = Math.min(2, +b.lvl); why = String(b.why || "set by watchdog").slice(0, 80); }
    if (L > (+cur.lvl || 0)) { cur.lvl = L; cur.why = why; cur.lvlAt = new Date(now).toISOString(); dirty = true; } // only rises within a UTC day
    if (dirty) await st.put(dk, cur);
    return { ok: true, day: dk.slice(4), ...cur, lvl: +cur.lvl || 0, tot, pct, reserve: KV_GW_RESERVE };
  }
  return { ok: false };
}
let KC_PUTS = 0;
async function kcPrune(st, now) { // drop expired cache rows/tombstones (rows read are cheap on SQLite DOs)
  try { const L = await st.list({ prefix: "kc:", limit: 2000 }); const dead = []; for (const [k, e] of L) if (e && e.e && e.e < now) dead.push(k);
    for (let i = 0; i < dead.length; i += 128) await st.delete(dead.slice(i, i + 128)); } catch {}
}
async function kvFlush(env) { // add this invocation's KV op counts (+ DO request count) to today's record (one DO call, no KV write); the DO raises the level itself
  const a = KV_STATS; KV_STATS = { r: 0, w: 0, d: 0, l: 0, err: 0, q: 0, lastErr: "" };
  if (!a.r && !a.w && !a.d && !a.l && !a.err && !a.q) return;
  a.q += 1; // this call
  try { const s = await quotaDO(env, { op: "kc_stats", add: a }); if (s && s.lvl > KV_LVL) { KV_LVL = s.lvl; KV_LVL_AT = Date.now(); KV_LVL_DAY = s.day; } } catch {}
}
async function kvUsage(env) { try { return await quotaDO(env, { op: "kc_stats" }); } catch (e) { return { err: String(e).slice(0, 80) }; } }

// ===== WoopSocial (3rd publisher, free, unlimited posts, max 5 concurrent req/key). Media must be uploaded to its library first.
// Success ONLY when socialAccountPosts[].deliveryStatus == PUBLISHED. Secret WOOP_KEY; vars WOOP_ON, WOOP_ACCOUNT, WOOP_PROJECT. KV wskip / wok / werr.
async function woopPost(env, text, image = "", video = "", fbType = "post") {
  if (env.WOOP_ON !== "true" || !env.WOOP_KEY) return false;
  if (await env.STATE.get("wskip")) return false;
  const media = video || image;
  const ptype = fbType === "story" ? "STORY" : fbType === "reel" ? "REEL" : video ? "VIDEO" : image ? "IMAGE" : "TEXT_ONLY";
  if (ptype !== "TEXT_ONLY" && !media) return false;
  const base = "https://api.woopsocial.com/v1", acct = env.WOOP_ACCOUNT || "188444449943060480", proj = env.WOOP_PROJECT || "188444136934735872";
  const A = { authorization: "Bearer " + env.WOOP_KEY.trim(), "user-agent": "kahwa-goalbot" };
  const call = async (url, init = {}) => { for (let i = 0; i < 3; i++) { const r = await fetch(url, { ...init, headers: { ...A, ...(init.headers || {}) } }); if (r.status !== 429) return r; await new Promise((res) => setTimeout(res, 1500)); } return fetch(url, { ...init, headers: { ...A, ...(init.headers || {}) } }); };
  const fbOf = (p) => (p?.socialAccountPosts || []).find((x) => x.socialAccountId === acct || x.platform === "FACEBOOK") || {};
  let ok = false, why = "", pid = null, wSent = false;
  try {
    const item = { text };
    if (media) {
      item.media = [];
      for (const one of video ? [video] : asList(image)) { // album = several images, uploaded one by one
        const m = await fetch(one, { signal: AbortSignal.timeout(30000) });
        if (!m.ok) throw new Error("media fetch " + m.status);
        const fd = new FormData();
        fd.append("file", new Blob([await m.arrayBuffer()], { type: m.headers.get("content-type") || (video ? "video/mp4" : "image/jpeg") }), video ? "media.mp4" : "media.jpg");
        const u = await call(`${base}/media?projectId=${proj}`, { method: "POST", body: fd, signal: AbortSignal.timeout(60000) });
        const mid = (await u.json().catch(() => ({})))?.mediaId;
        if (!mid) throw new Error("media upload " + u.status);
        item.media.push({ type: "MEDIA_LIBRARY", mediaId: mid });
      }
    }
    const body = { content: [item], schedule: { type: "PUBLISH_NOW" }, socialAccounts: [{ platform: "FACEBOOK", socialAccountId: acct, postType: ptype }], autoDeleteMediaAfterPublish: true };
    wSent = true;
    const r = await call(`${base}/posts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(45000) });
    const d = await r.json().catch(() => ({}));
    pid = d?.id;
    if (![200, 201].includes(r.status) || !pid) throw new Error(`${r.status} ${JSON.stringify(d).slice(0, 250)}`);
    let st = fbOf(d).deliveryStatus, err = fbOf(d).errorMessage;
    for (let i = 0; i < 5 && !["PUBLISHED", "FAILED"].includes(st); i++) {
      await new Promise((res) => setTimeout(res, 6000));
      try { const p = await (await call(`${base}/posts/${pid}`, { signal: AbortSignal.timeout(10000) })).json(); if (fbOf(p).deliveryStatus) { st = fbOf(p).deliveryStatus; err = fbOf(p).errorMessage; } } catch {}
    }
    if (st === "PUBLISHED") ok = true;
    else if (st === "FAILED") why = "FAILED " + String(err || "").slice(0, 250);
    else { // only NOT_STARTED can be deleted; SENDING = going out -> count as published so Make does not duplicate it
      const r3 = await call(`${base}/posts/${pid}`, { method: "DELETE", signal: AbortSignal.timeout(10000) }).catch(() => null);
      if (r3 && r3.status === 204) why = "timeout " + st + ", cancelled"; else { ok = true; why = "assumed (still " + st + ")"; }
    }
  } catch (e) { why = why || String(e).slice(0, 300);
    if (wSent && !pid && !/^(?:Error: )?\d{3} /.test(why)) { ok = true; why = "assumed (POST sent, no answer): " + why; } // never let the next publisher duplicate it
  }
  if (!ok) await env.STATE.put("werr", JSON.stringify({ t: new Date().toISOString(), why, pid, type: fbType, text: text.slice(0, 80) }), { expirationTtl: 1209600 });
  else await env.STATE.put("wok", JSON.stringify({ t: new Date().toISOString(), pid, type: fbType, note: why }), { expirationTtl: 1209600 });
  return ok;
}
// ===== Zernio (2nd publisher, free: 100 FB posts/day, 25/h, 60 req/min). Success ONLY when the Facebook entry is "published" =====
// Secret ZERNIO_KEY (profile-scoped key "kahwa-goalbot-worker"), var ZERNIO_ON=true, ZERNIO_ACCOUNT, ZERNIO_DAILY. KV zskip / zday:<date> / zok / zerr.
async function zernioFind(api, H, text, why) { // -> {ok, pid, why}; found & not failed = published/going out; lookup impossible = assumed (never risk a duplicate)
  const fb = (p) => (p?.platforms || []).find((x) => x.platform === "facebook") || {};
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(`${api}?limit=10`, { headers: H, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error("list " + r.status);
      const L = (await r.json())?.posts || [];
      const hit = L.find((p) => String(p.content || "").trim() === String(text).trim() && Date.now() - Date.parse(p.createdAt || 0) < 900e3);
      if (hit) { const st = fb(hit).status || hit.status; return st === "failed" || st === "cancelled" ? { ok: false, pid: hit._id, why: why + " | found " + st } : { ok: true, pid: hit._id, why: "found after error (" + st + ")" }; }
    } catch (e) { return { ok: true, pid: null, why: "assumed (no response, lookup failed): " + why }; }
    if (!i) await new Promise((res) => setTimeout(res, 6000));
  }
  return { ok: false, pid: null, why: why + " | not created" };
}
async function zernioPost(env, text, image = "", video = "", fbType = "post") {
  if (env.ZERNIO_ON !== "true" || !env.ZERNIO_KEY) return false;
  if (await env.STATE.get("zskip")) return false; // 429 cooldown
  const day = "zday:" + new Date().toISOString().slice(0, 10);
  const n = parseInt((await env.STATE.get(day)) || "0");
  if (n >= parseInt(env.ZERNIO_DAILY || "95")) return false;
  const media = video || image;
  if (fbType === "story" && !media) return false;
  const ent = { platform: "facebook", accountId: env.ZERNIO_ACCOUNT || "6adfe7ed36dd6c3b8548414a" };
  if (fbType === "story" || fbType === "reel") ent.platformSpecificData = { contentType: fbType };
  const body = { content: text, platforms: [ent], publishNow: true };
  if (media) body.mediaItems = video ? [{ type: "video", url: video }] : asList(image).map((u) => ({ type: "image", url: u })); // album = several images
  const H = { "content-type": "application/json", authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" };
  const fb = (p) => (p?.platforms || []).find((x) => x.platform === "facebook") || {};
  const api = "https://zernio.com/api/v1/posts";
  let ok = false, why = "", pid = null, zResp = false;
  try {
    const r = await fetch(api, { method: "POST", signal: AbortSignal.timeout(45000), headers: { ...H, "idempotency-key": crypto.randomUUID() }, body: JSON.stringify(body) });
    zResp = true;
    const d = await r.json().catch(() => ({}));
    pid = d?.post?._id;
    let st = fb(d?.post).status, err = fb(d?.post).errorMessage;
    if (r.status === 409 && d?.details?.existingPostId) { // same content already sent within 24h: success only if that one is published
      const r2 = await fetch(`${api}/${d.details.existingPostId}`, { headers: H, signal: AbortSignal.timeout(10000) });
      st = fb((await r2.json().catch(() => ({})))?.post).status; ok = st === "published"; why = "409 dup " + st;
    } else if (r.status === 429) {
      const ra = Math.max(60, Math.min(3600, parseInt(r.headers.get("retry-after") || "300") || 300));
      await env.STATE.put("zskip", "429", { expirationTtl: ra }); why = "429 " + JSON.stringify(d).slice(0, 250);
    } else if (![200, 201, 207].includes(r.status) || !pid) {
      why = `${r.status} ${JSON.stringify(d).slice(0, 250)}`;
    } else {
      for (let i = 0; i < 4 && !["published", "failed", "cancelled"].includes(st); i++) { // poll the platform status (a refusal can come as 207/200 + failed)
        await new Promise((res) => setTimeout(res, 5000));
        try { const r2 = await fetch(`${api}/${pid}`, { headers: H, signal: AbortSignal.timeout(10000) }); const p = (await r2.json().catch(() => ({})))?.post; if (fb(p).status) { st = fb(p).status; err = fb(p).errorMessage; } } catch {}
      }
      if (st === "published") ok = true;
      else if (st === "failed" || st === "cancelled") why = `${r.status} ${st} ${String(err || "").slice(0, 250)}`;
      else { // still pending: cancel so Make does not double-post; a published post cannot be deleted (400) -> it went out
        const r3 = await fetch(`${api}/${pid}`, { method: "DELETE", headers: H, signal: AbortSignal.timeout(10000) }).catch(() => null);
        const t3 = r3 ? await r3.text().catch(() => "") : "";
        if (r3 && r3.status === 400 && /publish/i.test(t3)) ok = true; else why = `timeout status ${st}; delete ${r3 && r3.status}`;
      }
    }
  } catch (e) { why = String(e).slice(0, 300);
    if (!zResp) ({ ok, pid, why } = await zernioFind(api, H, text, why)); // timeout/network: it may have been published (2026-10-27 15:01 duplicate)
  }
  await env.STATE.put(day, String(n + 1), { expirationTtl: 172800 });
  if (!ok) await env.STATE.put("zerr", JSON.stringify({ t: new Date().toISOString(), why, pid, type: fbType, text: text.slice(0, 80) }), { expirationTtl: 1209600 });
  else await env.STATE.put("zok", JSON.stringify({ t: new Date().toISOString(), pid, type: fbType }), { expirationTtl: 1209600 });
  return ok;
}
// ===== Publisher chain v2 (2026-10-27 17:00 CET, user OK): Buffer -> Zernio -> WoopSocial -> ShapelessAI -> Hermoso -> Make (Make in callers, ALWAYS last).
// Stories: Zernio -> Buffer only (WoopSocial/ShapelessAI/Hermoso have no Facebook story route; Make never). Reels: Buffer -> Zernio -> WoopSocial
// as reels; ShapelessAI/Hermoso publish the video as a normal video post (reel slot released, like Make).