// kahwa-bulletin-gw — key gateway for the free GitHub Actions bulletins (no secrets in the public code).
// Auth: header X-Kahwa-Key == env.KAHWA_KEY (secret).
// Gemini goes through service binding VOICE (kahwa-voice holds GEMINI_KEY).
// v3 (2026-10-27): /post kind=reel publishes the video as a Facebook REEL: Buffer -> Zernio -> WoopSocial (reel), then
// goalbot /bulletin (normal video: Buffer -> Zernio -> WoopSocial -> ShapelessAI -> Hermoso -> Make, Make last).
// The reel slot is reserved first in the page quota (goalbot /quota, Durable Object, 30 reels / 24 h) and released when the
// video did not go out as a reel. Then ONE story per video (story_video, else cover image) through the story gate:
// goalbot /storyplan (central plan: 12/day, 15 big days, 20-min spacing) + /quota?kind=story (30/24h ceiling), Zernio -> Buffer (never Make).
// kind=image: photo post Buffer -> Zernio -> WoopSocial (night results card). Dedupe per key "posted:<key>".
// Shared skip flags / daily counters (bskip, bday, zskip, zday, wskip) live in the goalbot KV (binding GS) so limits are shared.
// v4 dedupe (2026-10-27 evening, after the 15:01/15:02 duplicate kickoff): every item is CLAIMED atomically in the ClaimDO Durable Object
// ("item:<key>", "story:<key>") BEFORE any publisher is called; a 2nd/parallel call gets busy (409) or dup. Buffer/Zernio timeout / 5xx after
// the request was sent -> that publisher's recent-posts list is checked for the same text before the next publisher; list unreachable -> assumed
// published (stop). WoopSocial POST sent without answer / 5xx = assumed published. After any provider accepted, no other provider is called.
// Claim kept when something (maybe) went out; deleted only when every provider definitely failed. POST /claim = same store for sandbox scripts.
// Layer 2 Sports stop (2026-12-04, follows Layer 1 #473): postItem() and SchedDO.run() both require
// goalbot /ping "enabled":true (sportsGateOpen, fail closed); a held /post answers 200 via "sports_stopped"
// with no claim taken, a held scheduled job is re-placed inside its window.
const J = (o, s = 200) => Response.json(o, { status: s });
const today = () => new Date(Date.now() + 3600000).toISOString().slice(0, 10); // Africa/Algiers (UTC+1, no DST)
const KEY_RE = /^\d{4}-\d{2}-\d{2}(-[a-z0-9]+){0,6}$/; // v5: album/spotlight keys like 2026-11-02-album-ucl-md5
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = (ms) => AbortSignal.timeout(ms);

// KV-safe (proposal 2026-10-28, KV guard v2): a KV refusal (429 / daily cap) never fails a /post or a scheduled job.
// Reads -> null, writes/deletes dropped. Safe because every dedupe decision is taken by ClaimDO first (posted:/story: KV marks are secondary).
function kvSafe(env) {
  const wrap = (kv) => (!kv || kv.__safe) ? kv : { __safe: true,
    get: async (k, t) => { try { return await kv.get(k, t); } catch { return null; } },
    put: async (k, v, o) => { try { return await kv.put(k, v, o); } catch {} },
    delete: async (k) => { try { return await kv.delete(k); } catch {} },
    list: async (o) => { try { return await kv.list(o); } catch { return { keys: [], list_complete: true }; } } };
  return { ...env, KV: wrap(env.KV), GS: env.GS ? wrap(env.GS) : env.GS };
}
async function log(env, k, o) { try { await env.KV.put(k, JSON.stringify({ t: new Date().toISOString(), ...o }).slice(0, 2000), { expirationTtl: 1209600 }); } catch {} }
const G = (env) => env.GS || env.KV;

// ---------------------------------------------------------------- atomic claims (Durable Object, single-threaded = put-if-absent is atomic)
export class ClaimDO {
  constructor(state) { this.st = state.storage; }
  async fetch(req) {
    const b = await req.json().catch(() => ({})), now = Date.now(), k = "c:" + String(b.k || "");
    if (!b.k) return Response.json({ ok: false, err: "k" }, { status: 400 });
    const cur = await this.st.get(k), live = cur && (!cur.e || cur.e > now) ? cur : null;
    if (b.op === "claim") {
      if (live) return Response.json({ ok: false, v: live.v, t: live.t });
      await this.st.put(k, { v: String(b.v || "pending"), t: now, e: now + (+b.ttl || 86400) * 1000 });
      return Response.json({ ok: true });
    }
    if (b.op === "get") return Response.json({ ok: true, v: live ? live.v : null, t: live ? live.t : null });
    if (b.op === "set") { await this.st.put(k, { v: String(b.v || "1"), t: now, e: now + (+b.ttl || 2592000) * 1000 }); return Response.json({ ok: true }); }
    if (b.op === "del") { await this.st.delete(k); return Response.json({ ok: true }); }
    return Response.json({ ok: false, err: "op" }, { status: 400 });
  }
}
async function cdo(env, body) {
  const stub = env.CLAIM.get(env.CLAIM.idFromName("claims"));
  const r = await stub.fetch("https://claim/", { method: "POST", body: JSON.stringify(body) });
  return r.json();
}
// -> {ok:true} claimed by us | {ok:false, v} already claimed (v = "pending:<ms>" or the publisher / "assumed:...")
async function claim(env, k, ttl, v = "pending:" + Date.now()) {
  if (env.CLAIM) try { const r = await cdo(env, { op: "claim", k, ttl, v }); if (r && typeof r.ok === "boolean") return r; } catch {}
  try { const o = await env.KV.get("claim:" + k); if (o) return { ok: false, v: o, fallback: "kv" }; await env.KV.put("claim:" + k, v, { expirationTtl: Math.max(60, ttl) }); } catch {} // DO down: best effort
  return { ok: true, fallback: "kv" };
}
async function claimSet(env, k, v, ttl = 2592000) { if (env.CLAIM) try { await cdo(env, { op: "set", k, v, ttl }); } catch {} try { await env.KV.put("claim:" + k, v, { expirationTtl: ttl }); } catch {} }
async function claimDel(env, k) { if (env.CLAIM) try { await cdo(env, { op: "del", k }); } catch {} try { await env.KV.delete("claim:" + k); } catch {} }
async function claimGet(env, k) { if (env.CLAIM) try { const r = await cdo(env, { op: "get", k }); if (r && r.ok) return r.v; } catch {} try { return await env.KV.get("claim:" + k); } catch { return null; } }
const recent = (iso) => { const t = Date.parse(iso || ""); return isNaN(t) || Date.now() - t < 900e3; }; // unparsable date -> rely on the text match
const same = (a, b) => String(a || "").trim() === String(b || "").trim();

// Live-verified Sports channel (Buffer, 2026-12-04). The previous fallback
// was a dead id (Buffer: NOT_FOUND) and broke the Buffer leg on every
// bulletin post. Gateway serves Sports only, so the Sports channel is the
// correct fallback; env.BUFFER_CHANNEL still overrides when set.
const BUFFER_CHANNEL_FALLBACK = "6b083dab8541f09ecbb01000";

// Live-verified WoopSocial project + Sports account (tffh account,
// dashboard-verified 2026-12-08). The previous fallbacks were monobb558-era
// ids (migration commit 6999a8bce1, 9 Nov 2026): the project does not exist
// in this key's org (WoopSocial 404 "project not found"), so the woop leg
// failed on every probe/post. Gateway serves Sports only, so the Sports
// account is the correct fallback; env.WOOP_PROJECT / env.WOOP_ACCOUNT
// still override when set. No Haya page is connected on this WoopSocial
// account — do not add a Haya id here.
const WOOP_PROJECT_FALLBACK = "191216853639495680";
const WOOP_ACCOUNT_FALLBACK = "193159089465851904";

// Buffer: was this text created on the channel in the last 15 min? -> {ok, why}; list unreachable -> assumed published
// The org id comes from env.BUFFER_ORG_ID (live plain var, same as
// kahwa-worker). The previous hardcoded id was a STALE org (Buffer:
// FORBIDDEN) and made this lookup fail on every ambiguous send, so every
// ambiguous Buffer send was recorded "assumed posted" and never retried.
// Never hardcode an org id here again — it goes stale silently.
async function bufferFind(env, text, why) {
  const q = `query { posts(first: 10, input:{organizationId:"${env.BUFFER_ORG_ID}", filter:{channelIds:[${JSON.stringify(env.BUFFER_CHANNEL || BUFFER_CHANNEL_FALLBACK)}]}, sort:[{field: dueAt, direction: desc}]}) { edges { node { id status text createdAt } } } }`;
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch("https://api.buffer.com", { method: "POST", signal: T(12000), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: q }) });
      const E = (await r.json())?.data?.posts?.edges; if (!r.ok || !E) throw new Error("list " + r.status);
      const hit = E.map((x) => x.node).find((p) => same(p.text, text) && recent(p.createdAt));
      if (hit) return /error|fail/i.test(hit.status || "") ? { ok: false, pid: hit.id, why: why + " | found " + hit.status } : { ok: true, pid: hit.id, why: "found after ambiguous answer (" + hit.status + ")" };
    } catch (e) { return { ok: true, pid: null, why: "assumed (ambiguous, lookup failed): " + why }; }
    if (!i) await sleep(6000);
  }
  return { ok: false, pid: null, why: why + " | not created" };
}
async function zernioFind(env, H, text, why) {
  const fb = (p) => (p?.platforms || []).find((x) => x.platform === "facebook") || {};
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch("https://zernio.com/api/v1/posts?limit=10", { headers: H, signal: T(12000) });
      if (!r.ok) throw new Error("list " + r.status);
      const L = (await r.json())?.posts; if (!Array.isArray(L)) throw new Error("list shape");
      const hit = L.find((p) => same(p.content, text) && recent(p.createdAt));
      if (hit) { const st = fb(hit).status || hit.status; return st === "failed" || st === "cancelled" ? { ok: false, pid: hit._id, why: why + " | found " + st } : { ok: true, pid: hit._id, why: "found after ambiguous answer (" + st + ")" }; }
    } catch (e) { return { ok: true, pid: null, why: "assumed (ambiguous, lookup failed): " + why }; }
    if (!i) await sleep(6000);
  }
  return { ok: false, pid: null, why: why + " | not created" };
}

// ---------------------------------------------------------------- quota / story gate (goalbot)
async function goal(env, path, init = {}) {
  const r = await env.GOAL.fetch("https://goal" + path, { ...init, headers: { "x-kahwa-key": (env.QUOTA_KEY || "").trim(), "content-type": "application/json", "user-agent": "kahwa-bulletin-gw", ...(init.headers || {}) } });
  return r.json().catch(() => ({ ok: false, http: r.status }));
}
async function reserve(env, kind, note) {
  try {
    return await goal(env, `/quota?kind=${kind}&op=reserve&note=${encodeURIComponent(note)}`, { method: "POST" });
  } catch (e) { return { ok: kind === "reel", err: String(e).slice(0, 120), ungated: true }; } // gate down: reel may go (counted later by seed), story skipped
}
async function release(env, kind, ts) {
  if (!ts) return;
  try {
    await goal(env, `/quota?kind=${kind}&op=release&ts=${ts}`, { method: "POST" });
  } catch {}
}

// Layer 2 — Sports stop (2026-12-04, bulletin structural fix, follows Layer 1 #473):
// Sports publishing is ON only while the goalbot live gate is ON (goalbot /ping "enabled":true).
// Fail CLOSED: any fetch failure, timeout (10 s), HTTP error, unparsable body, or enabled !== true
// (strict JSON boolean — the string "true" fails) -> false (HOLD, never post). Uses the existing
// GOAL service binding via goal() — the same signal Layer 1 reads over HTTPS.
async function sportsGateOpen(env) {
  try {
    const b = await goal(env, "/ping", { signal: T(10000) });
    return !!(b && b.enabled === true);
  } catch { return false; }
}

// ---------------------------------------------------------------- providers (success = confirmed Facebook publish)
async function bufferPost(env, text, image, video, fbType) {
  if (!env.BUFFER_KEY || env.BUFFER_ON === "false") return { ok: false, why: "no key" };
  if (await G(env).get("bskip")) return { ok: false, why: "bskip" };
  const day = "bday:" + today(), n = parseInt((await G(env).get(day)) || "0"); // wk-bulletin-gw-F03: Algiers day (today()), not UTC — the cap window must match the Algiers-day slots/status counters
  if (n >= 230) return { ok: false, why: "daily cap" };
  const assets = video ? [{ video: { url: video } }] : image ? [{ image: { url: image } }] : [];
  const H = { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() };
  const query = `mutation P($i: CreatePostInput!) { createPost(input: $i) { ... on PostActionSuccess { post { id status } } ... on MutationError { message } } }`;
  const input = { text, channelId: env.BUFFER_CHANNEL || BUFFER_CHANNEL_FALLBACK, schedulingType: "automatic", mode: "shareNow", metadata: { facebook: { type: fbType } }, assets };
  let ok = false, why = "", pid = null, resp = false;
  try {
    const r = await fetch("https://api.buffer.com", { method: "POST", signal: T(40000), headers: H, body: JSON.stringify({ query, variables: { i: input } }) });
    resp = true;
    const d = await r.json().catch(() => null);
    const post = d?.data?.createPost?.post; pid = post?.id;
    if (!post && (r.status >= 500 || !d)) ({ ok, pid, why } = await bufferFind(env, text, `${r.status} ambiguous`)); // sent, no usable answer -> look it up
    else if (!post || post.status === "error") why = `${r.status} ${JSON.stringify(d?.errors || d?.data?.createPost || d).slice(0, 300)}`;
    else {
      let st = post.status;
      for (let i = 0; i < 12 && st !== "sent" && !/error|fail/i.test(st || ""); i++) { // video/reel processing can take a while
        await sleep(i < 3 ? 5000 : 10000);
        try { const r2 = await fetch("https://api.buffer.com", { method: "POST", signal: T(10000), headers: H, body: JSON.stringify({ query: `query { post(input:{id:${JSON.stringify(pid)}}) { status error { message } } }` }) });
          const p2 = (await r2.json().catch(() => null))?.data?.post; if (p2) { st = p2.status; if (/error|fail/i.test(st || "")) why = "async " + JSON.stringify(p2.error || p2).slice(0, 300); } } catch {}
      }
      if (st === "sent") ok = true;
      else if (!why) { ok = true; why = "assumed (still " + st + ")"; } // queued in Buffer for shareNow = going out; never duplicate it
    }
  } catch (e) { why = String(e).slice(0, 300); if (!resp) ({ ok, pid, why } = await bufferFind(env, text, why)); } // timeout/network after send
  if (!ok && /maximum number of posts/i.test(why)) { const nx = new Date(); nx.setUTCHours(24, 0, 0, 0); await G(env).put("bskip", why.slice(0, 200), { expiration: Math.floor(nx.getTime() / 1000) }); }
  await G(env).put(day, String(n + 1), { expirationTtl: 172800 });
  await log(env, ok ? "gw:bok" : "gw:berr", { why, pid, type: fbType });
  return { ok, why, pid };
}

async function zernioPost(env, text, image, video, fbType) {
  if (!env.ZERNIO_KEY || env.ZERNIO_ON === "false") return { ok: false, why: "no key" };
  if (await G(env).get("zskip")) return { ok: false, why: "zskip" };
  const day = "zday:" + today(), n = parseInt((await G(env).get(day)) || "0"); // wk-bulletin-gw-F03: Algiers day (today()), not UTC
  if (n >= 95) return { ok: false, why: "daily cap" };
  const media = video || image;
  const ent = { platform: "facebook", accountId: env.ZERNIO_ACCOUNT || "6adfe7ed36dd6c3b8548414a" };
  if (fbType === "story" || fbType === "reel") ent.platformSpecificData = { contentType: fbType };
  const body = { content: text, platforms: [ent], publishNow: true };
  if (media) body.mediaItems = [{ type: video ? "video" : "image", url: media }];
  const H = { "content-type": "application/json", authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-bulletin-gw" };
  const fb = (p) => (p?.platforms || []).find((x) => x.platform === "facebook") || {};
  const api = "https://zernio.com/api/v1/posts";
  let ok = false, why = "", pid = null, resp = false;
  try {
    const r = await fetch(api, { method: "POST", signal: T(45000), headers: { ...H, "idempotency-key": crypto.randomUUID() }, body: JSON.stringify(body) });
    resp = true;
    const d = await r.json().catch(() => ({}));
    pid = d?.post?._id; let st = fb(d?.post).status, err = fb(d?.post).errorMessage;
    if (r.status === 409 && d?.details?.existingPostId) {
      const r2 = await fetch(`${api}/${d.details.existingPostId}`, { headers: H, signal: T(10000) });
      st = fb((await r2.json().catch(() => ({})))?.post).status; ok = st !== "failed" && st !== "cancelled"; why = "409 dup " + st; // wk-bulletin-gw-F02: a 409 means Zernio already holds this content — only terminal states fail; processing/scheduled/queued/absent is assumed published (same rule as zernioFind), so chain() never falls through to Buffer with the same content
    } else if (r.status === 429) {
      const ra = Math.max(60, Math.min(3600, parseInt(r.headers.get("retry-after") || "300") || 300));
      await G(env).put("zskip", "429", { expirationTtl: ra }); why = "429";
    } else if (r.status >= 500 || ([200, 201, 207].includes(r.status) && !pid)) ({ ok, pid, why } = await zernioFind(env, H, text, `${r.status} ambiguous ${JSON.stringify(d).slice(0, 120)}`));
    else if (![200, 201, 207].includes(r.status) || !pid) why = `${r.status} ${JSON.stringify(d).slice(0, 250)}`;
    else {
      for (let i = 0; i < 14 && !["published", "failed", "cancelled"].includes(st); i++) {
        await sleep(i < 4 ? 5000 : 10000);
        try { const p = (await (await fetch(`${api}/${pid}`, { headers: H, signal: T(10000) })).json().catch(() => ({})))?.post; if (fb(p).status) { st = fb(p).status; err = fb(p).errorMessage; } } catch {}
      }
      if (st === "published") ok = true;
      else if (st === "failed" || st === "cancelled") why = `${st} ${String(err || "").slice(0, 250)}`;
      else {
        const r3 = await fetch(`${api}/${pid}`, { method: "DELETE", headers: H, signal: T(10000) }).catch(() => null);
        const t3 = r3 ? await r3.text().catch(() => "") : "";
        if (r3 && (r3.status === 200 || r3.status === 204)) why = `timeout ${st}; cancelled`;
        else { ok = true; why = `assumed (still ${st}, delete ${r3 && r3.status} ${t3.slice(0, 60)})`; } // 400 "published" or no clean cancel -> it went out
      }
    }
  } catch (e) { why = String(e).slice(0, 300); if (!resp) ({ ok, pid, why } = await zernioFind(env, H, text, why)); }
  await G(env).put(day, String(n + 1), { expirationTtl: 172800 });
  await log(env, ok ? "gw:zok" : "gw:zerr", { why, pid, type: fbType });
  return { ok, why, pid };
}

async function woopPost(env, text, image, video, fbType) {
  if (!env.WOOP_KEY || env.WOOP_ON === "false") return { ok: false, why: "no key" };
  if (fbType === "story") return { ok: false, why: "woop story = instagram only" };
  if (await G(env).get("wskip")) return { ok: false, why: "wskip" };
  const media = video || image, base = "https://api.woopsocial.com/v1";
  const acct = env.WOOP_ACCOUNT || WOOP_ACCOUNT_FALLBACK, proj = env.WOOP_PROJECT || WOOP_PROJECT_FALLBACK;
  const ptype = fbType === "reel" ? "REEL" : video ? "VIDEO" : image ? "IMAGE" : "TEXT_ONLY";
  const A = { authorization: "Bearer " + env.WOOP_KEY.trim(), "user-agent": "kahwa-bulletin-gw" };
  const call = async (url, init = {}) => { for (let i = 0; i < 3; i++) { const r = await fetch(url, { ...init, headers: { ...A, ...(init.headers || {}) } }); if (r.status !== 429) return r; await sleep(1500); } return fetch(url, { ...init, headers: { ...A, ...(init.headers || {}) } }); };
  const fbOf = (p) => (p?.socialAccountPosts || []).find((x) => x.socialAccountId === acct || x.platform === "FACEBOOK") || {};
  let ok = false, why = "", pid = null, sent = false;
  try {
    const item = { text };
    if (media) {
      const m = await fetch(media, { signal: T(40000) }); if (!m.ok) throw new Error("media fetch " + m.status);
      const fd = new FormData(); fd.append("file", new Blob([await m.arrayBuffer()], { type: video ? "video/mp4" : "image/jpeg" }), video ? "media.mp4" : "media.jpg");
      const u = await call(`${base}/media?projectId=${proj}`, { method: "POST", body: fd, signal: T(90000) });
      const mid = (await u.json().catch(() => ({})))?.mediaId; if (!mid) throw new Error("media upload " + u.status);
      item.media = [{ type: "MEDIA_LIBRARY", mediaId: mid }];
    }
    const body = { content: [item], schedule: { type: "PUBLISH_NOW" }, socialAccounts: [{ platform: "FACEBOOK", socialAccountId: acct, postType: ptype }], autoDeleteMediaAfterPublish: true };
    sent = true;
    const r = await call(`${base}/posts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: T(45000) });
    const d = await r.json().catch(() => ({})); pid = d?.id;
    if (r.status >= 500 || ([200, 201].includes(r.status) && !pid)) { ok = true; why = "assumed (POST sent, ambiguous answer " + r.status + ")"; throw null; }
    if (![200, 201].includes(r.status) || !pid) { sent = false; throw new Error(`${r.status} ${JSON.stringify(d).slice(0, 250)}`); }
    let st = fbOf(d).deliveryStatus, err = fbOf(d).errorMessage;
    for (let i = 0; i < 12 && !["PUBLISHED", "FAILED"].includes(st); i++) {
      await sleep(8000);
      try { const p = await (await call(`${base}/posts/${pid}`, { signal: T(10000) })).json(); if (fbOf(p).deliveryStatus) { st = fbOf(p).deliveryStatus; err = fbOf(p).errorMessage; } } catch {}
    }
    if (st === "PUBLISHED") ok = true;
    else if (st === "FAILED") why = "FAILED " + String(err || "").slice(0, 250);
    else { const r3 = await call(`${base}/posts/${pid}`, { method: "DELETE", signal: T(10000) }).catch(() => null); if (r3 && r3.status === 204) why = "timeout " + st + ", cancelled"; else { ok = true; why = "assumed (still " + st + ")"; } }
  } catch (e) {
    if (e !== null) { why = why || String(e).slice(0, 300); if (sent && !ok) { ok = true; why = "assumed (POST sent, no answer): " + why; } } // never let a later publisher duplicate it
  }
  await log(env, ok ? "gw:wok" : "gw:werr", { why, pid, type: fbType });
  return { ok, why, pid };
}

// adaptive failover (2026-11-06): a publisher that answered 429 / rate-limit is "cooling" (KV cool:<name>, 1 h, doubled per repeat,
// max 6 h) and moves to the END of the same chain until it works again. Same publishers, same targets: only the order adapts.
const COOL_RE = /\b429\b|rate.?limit|too many requests|daily cap|bskip/i;
async function coolOrder(kv, list) {
  const cool = await Promise.all(list.map(([n]) => kv.get("cool:" + n).catch(() => null)));
  return [...list.filter((_, i) => !cool[i]), ...list.filter((_, i) => cool[i])].map((x) => [x[0], x[1], !!cool[list.indexOf(x)]]);
}
async function coolMark(kv, name, ok, why, wasCool) {
  try {
    if (ok) { if (wasCool) await kv.delete("cool:" + name); return; }
    if (!COOL_RE.test(String(why || ""))) return;
    const n = Math.min(6, (+(await kv.get("cooln:" + name)) || 0) + 1);
    await kv.put("cool:" + name, String(why).slice(0, 120), { expirationTtl: 3600 * Math.min(6, 2 ** (n - 1)) });
    await kv.put("cooln:" + name, String(n), { expirationTtl: 86400 });
  } catch {}
}
async function chain(env, list, text, image, video, fbType) {
  const tried = [], kv = G(env);
  for (const [name, fn, wasCool] of await coolOrder(kv, list)) {
    let r; try { r = await fn(env, text, image, video, fbType); } catch (e) { r = { ok: false, why: String(e).slice(0, 200) }; }
    tried.push({ p: name, ok: r.ok, why: (r.why || "").slice(0, 160), cooling: wasCool || undefined });
    await coolMark(kv, name, r.ok, r.why, wasCool);
    if (r.ok) return { ok: true, via: name, tried };
  }
  return { ok: false, tried };
}

const PLAN_KIND = { night: "ft", morning: "news", fixtures: "ko" }; // central story plan priorities (1 results, 2 big news, 3 pre-match)
async function storyFor(env, key, b) {
  const media = b.story_video || b.cover; if (!media) return { skipped: "no story media" };
  // K1-F05 (2026-12-03): validate story media the same Cloudinary way
  // postItem validates main media (:319). Before this, story_video/cover
  // reached zernioPost/bufferPost unvalidated and were handed to the
  // provider APIs as fetch targets. (No worker-egress SSRF: the story
  // chain is zernio+buffer only and neither fetches the URL — only
  // woopPost fetches, and it never runs for stories — but an unvalidated
  // URL must not be handed to any provider.) Both fields are checked:
  // the video fallback in storyRun also uses b.cover, so validating only
  // `media` would let a bad cover through. Checked before any claim or
  // quota reserve, so invalid media consumes neither.
  const CLOUDINARY_RE = /^https:\/\/res\.cloudinary\.com\//;
  if ((b.story_video && !CLOUDINARY_RE.test(b.story_video)) || (b.cover && !CLOUDINARY_RE.test(b.cover))) return { skipped: "story media must be a Cloudinary https url" };
  if (await env.KV.get("story:" + key)) return { dup: true };
  const sc = await claim(env, "story:" + key, 72 * 3600); // atomic: one story per item, whatever runs in parallel
  if (!sc.ok) return { dup: true, via: sc.v };
  let res;
  try { res = await storyRun(env, key, b, media); } catch (e) { await claimSet(env, "story:" + key, "assumed:crash"); throw e; }
  if (res.ok || res.via === "plan_queued") await claimSet(env, "story:" + key, res.via || "queued");
  else await claimDel(env, "story:" + key); // nothing went out
  return res;
}
async function storyRun(env, key, b, media) {
  const text = (b.title || "") + "\n" + (b.story_text || "شاهدوا الفيديو كاملاً على صفحة قهوة سبور");
  // 1) central story plan in goalbot (/storyplan: 12/day, 15 big days, 20-min spacing, priorities). Spacing-blocked -> the worker
  //    queues the cover image and publishes it itself later (plan_queued). Endpoint missing/unreachable -> only the 30/24h quota below.
  let plan = null;
  if (env.STORY_PLAN !== "false") {
    const mode = (key.split("-")[3] || "");
    try {
      const r = await env.GOAL.fetch("https://goal/storyplan?op=check", { method: "POST", headers: { "x-kahwa-key": (env.QUOTA_KEY || "").trim(), "content-type": "application/json", "user-agent": "kahwa-bulletin-gw" },
        body: JSON.stringify({ kind: PLAN_KIND[mode] || "news", key: "bul:" + key, item: b.cover ? { text: text.slice(0, 300), story: b.cover } : undefined, noqueue: !b.cover }) });
      plan = r.ok ? await r.json().catch(() => null) : null;
    } catch { plan = null; }
    if (plan && !plan.ok && plan.plan !== "off") {
      const via = plan.queued ? "plan_queued" : "plan_skip";
      if (plan.queued) await env.KV.put("story:" + key, via, { expirationTtl: 2592000 });
      return { via, why: plan.why };
    }
  }
  const relPlan = async () => { if (plan && plan.ok && plan.key) try { await env.GOAL.fetch("https://goal/storyplan?op=release", { method: "POST", headers: { "x-kahwa-key": (env.QUOTA_KEY || "").trim(), "content-type": "application/json" }, body: JSON.stringify({ key: plan.key, dropKey: true }) }); } catch {} };
  // 2) hard ceiling: 30 stories / rolling 24 h (goalbot QuotaDO)
  const g = await reserve(env, "story", "bulletin " + key);
  if (!g.ok) { await relPlan(); return { skipped: "story quota", gate: g }; }
  const isVid = !!b.story_video;
  let r = await chain(env, [["zernio", zernioPost], ["buffer", bufferPost]], text, isVid ? "" : media, isVid ? media : "", "story");
  if (!r.ok && isVid && b.cover) { // video story refused -> the cover as an image story
    const r2 = await chain(env, [["zernio", zernioPost], ["buffer", bufferPost]], text, b.cover, "", "story");
    r = { ...r2, tried: [...r.tried, ...r2.tried], fallback: "cover image" };
  }
  if (!r.ok) { await release(env, "story", g.ts); await relPlan(); }
  else await env.KV.put("story:" + key, r.via, { expirationTtl: 2592000 });
  return { ...r, plan: plan ? (plan.ok ? "ok" : plan.plan || "n/a") : "unreachable" };
}


// ---------------------------------------------------------------- one feed item (used by /post and by the SchedDO alarm)
const R = (body, status = 200) => ({ body, status });
async function postItem(env, b) { // {date:key, kind: reel|video|image|album, video|image|images[], cover, story_video, story, title, message, dry, cal}

      const d = b.date || today(), kind = b.kind || "video";
      if (!KEY_RE.test(d)) return R({ err: "bad key" }, 400);
      const media = kind === "album" ? (b.images || [])[0] : kind === "image" ? b.image : b.video;
      if (!/^https:\/\/res\.cloudinary\.com\//.test(media || "")) return R({ err: "media must be a Cloudinary https url" }, 400);
      if (kind === "album" && env.ALBUM_OFF === "true") return R({ via: "off", date: d }, 200);
      const prev = await env.KV.get("posted:" + d);
      if (prev && !b.dry) return R({ dup: true, via: prev, date: d });
      if (b.dry) return R({ via: "dry", date: d, kind });
      // Layer 2 — Sports stop (2026-12-04, follows Layer 1 #473): the gateway serves Sports only, so every
      // /post is gated on the goalbot live gate. Fail CLOSED: gate closed/unreachable -> HOLD. No claim is
      // taken, so a later run after resume can still post. Dry runs already returned above; already-posted
      // keys already returned dup above. 200, not an error status: kahwa_gw.call() raises on any non-2xx,
      // and a held post is a deliberate skip, not a failure — same shape as the existing "off"/"dry" holds.
      if (!(await sportsGateOpen(env))) return R({ via: "sports_stopped", date: d, kind });
      // atomic claim of this item BEFORE any publisher (replaces the racy KV lock). Pending/unfinished = maybe posted -> never again.
      const ck = "item:" + d, c = await claim(env, ck, 72 * 3600);
      if (!c.ok) { const v = String(c.v || ""); return v.startsWith("pending") ? R({ busy: true, date: d, since: +v.split(":")[1] || null }, 409) : R({ dup: true, via: v, date: d }); }
      let res = { date: d, kind }, ambiguous = "";
      try {
        if (kind === "album") { // one multi-image post (or a single card) through goalbot /album: full chain + Make first card + its own dedupe/cap/story
          const o = await goal(env, "/album", { method: "POST", body: JSON.stringify({ key: d, images: b.images, message: b.message, story: b.story, storyKind: b.storyKind || "album", tier: "R" }) }).catch((e) => ({ via: "assumed", why: String(e).slice(0, 120) }));
          res = { ...res, via: ["chain", "make_first_card"].includes(o.via) ? (o.provider || "chain") : o.via === "dup" ? "dup" : o.via, goal: o };
          if (o.via === "dup" || o.via === "assumed" || (!o.via && o.http)) ambiguous = "goal /album " + (o.via || o.http);
        } else if (kind === "image") {
          const r = await chain(env, [["buffer", bufferPost], ["zernio", zernioPost], ["woop", woopPost]], b.message, b.image, "", "post");
          res = { ...res, ...r, via: r.ok ? r.via : "fail" }; if (!r.ok && env.IMG_TAIL !== "false") { const o = await goal(env, "/album", { method: "POST", body: JSON.stringify({ key: d, images: [b.image], message: b.message, tier: "R" }) }).catch((e) => ({ via: "assumed", why: String(e).slice(0, 120) })); res = { ...res, tail: true, via: ["chain", "make_first_card"].includes(o.via) ? (o.provider || "chain") : (o.via || "fail"), goal: o }; if (["dup", "dup_block", "assumed"].includes(o.via) || (!o.via && o.http)) ambiguous = "goal /album tail " + (o.via || o.http); } // failover tail 2026-11-05
        } else {
          let r = { ok: false, tried: [] }, g = { ok: false };
          if (kind === "reel") {
            g = await reserve(env, "reel", "bulletin " + d);
            if (g.ok) {
              r = await chain(env, [["buffer", bufferPost], ["zernio", zernioPost], ["woop", woopPost]], b.message, "", b.video, "reel");
              if (!r.ok) await release(env, "reel", g.ts);
            } else r.tried.push({ p: "reel_quota", ok: false, why: "reel quota full -> normal video" });
          }
          if (r.ok) res = { ...res, ...r, as: "reel" };
          else { // normal video post through goalbot /bulletin (its chain ends with Make)
            let rg = null, o = null;
            try { rg = await env.GOAL.fetch(`https://goal/bulletin?t=${env.BUL_TOKEN}`, { method: "POST", headers: { "content-type": "application/json" },
              body: JSON.stringify({ date: d, video: b.video, title: b.title, message: b.message }) });
              o = await rg.json().catch(() => null); } catch (e) { ambiguous = "goal /bulletin no answer: " + String(e).slice(0, 120); }
            if (!ambiguous && (!o || rg.status >= 500)) ambiguous = "goal /bulletin " + (rg && rg.status) + " " + JSON.stringify(o).slice(0, 120);
            o = o || {};
            res = { ...res, tried: r.tried, via: o.via, provider: o.provider, as: "video", goal: o };
            if (o.dup) res.via = o.via || "buffer";
            if (o.via === "dup" || o.via === "dup_block") ambiguous = "goal dup (same video already published/claimed in goalbot)"; // wk-bulletin-gw-F01: a dup from goalbot means the video already went out — report assumed/200 and record posted:, like the album path; never 502 + claimDel
            if (ambiguous) { res.via = "assumed"; res.why = ambiguous; } // the request reached goalbot; it may have published -> never post again
          }
        }
        const ok = ["buffer", "make", "zernio", "woop", "shapeless", "hermoso", "chain"].includes(res.via);
        if (ok && kind !== "album" && !res.tail) { try { await goal(env, "/cal?op=count", { method: "POST" }); } catch {} } // shared daily feed counter (albums count inside goalbot)
        if ((ok || ambiguous) && !b.cal && /-fixtures$/.test(d)) { try { await sdo(env, { op: "posted", key: d, t: Date.now(), type: "sched", album: kind === "album" }); } catch {} }
        if (ok || ambiguous) {
          await claimSet(env, ck, ambiguous ? "assumed:" + ambiguous.slice(0, 80) : res.via);
          await env.KV.put("posted:" + d, ambiguous ? "assumed" : res.via, { expirationTtl: 2592000 });
        } else await claimDel(env, ck); // every provider definitely failed / guard / quota -> a later run may try again
        if (ok && kind !== "image" && kind !== "album" && (b.story_video || b.cover)) { try { res.story = await storyFor(env, d, b); } catch (e) { res.story = { err: String(e).slice(0, 160) }; } }
        await env.KV.put("last:" + d, JSON.stringify(res).slice(0, 3000), { expirationTtl: 1209600 });
        return R(res, ok || ambiguous ? 200 : 502);
      } catch (e) { // crash after the claim, before the outcome was stored: something may have gone out -> keep the claim (assumed), never re-post
        await claimSet(env, ck, "assumed:crash " + String(e).slice(0, 60)).catch(() => {});
        await env.KV.put("posted:" + d, "assumed", { expirationTtl: 2592000 }).catch(() => {});
        return R({ ...res, via: "assumed", why: "gateway error after claim: " + String(e).slice(0, 200) }, 200);
      }
    }

// ---------------------------------------------------------------- daily calendar v1: scheduled posts (SchedDO + alarm, no cron slot needed)
// Rules (Africa/Algiers = UTC+1, no DST): >= 3 h between any two schedule-type posts (fixtures reel, cup albums, spotlight; the 11:35 fixtures
// reel counts as a fixed slot until it is posted or until 13:30), never within 60 min of the OTD reel (13:00 -> 12:00-14:00; Friday 15:00 -> 14:00-16:00, since 2026-10-28), max 1 album per
// Algiers day and 3 per rolling 7 days, never on a day the job lists in notOn (round matchdays). A job keeps its [at, latest] window; a
// conflict moves it to the first valid 5-min slot inside the window, else it is refused. At fire time the rules are checked again.
// Switches (gateway vars): CAL_OFF=true (nothing fires), ALBUM_OFF=true (albums refused), SPOTLIGHT_OFF=true (spotlight refused).
const H3 = 3 * 3600e3, DZ_OFF = 3600e3, STEP = 5 * 60e3;
const dzDay = (t) => new Date(t + DZ_OFF).toISOString().slice(0, 10);
const dzAt = (day, hh, mm) => Date.parse(`${day}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00Z`) - DZ_OFF;
function calCheck(t, job, jobs, hist, now) { // -> "" ok | reason
  const day = dzDay(t), mins = (t + DZ_OFF) % 86400e3 / 60e3;
  const otd0 = new Date(t + DZ_OFF).getUTCDay() === 5 ? 14 * 60 : 12 * 60; // OTD reel 13:00 Algiers (Fri 15:00, after Jumu'ah) -> protect 12:00-14:00 (Fri 14:00-16:00) Algiers
  if (mins >= otd0 && mins < otd0 + 120) return "otd_window";
  if ((job.notOn || []).includes(day)) return "matchday";
  if (job.type === "sched") {
    const others = [...Object.values(jobs).filter((j) => j.key !== job.key && j.type === "sched").map((j) => j.at), ...hist.filter((h) => h.type === "sched" && h.key !== job.key).map((h) => h.t)];
    if (!hist.some((h) => /-fixtures$/.test(h.key) && dzDay(h.t) === day) && !(now > dzAt(day, 13, 30))) others.push(dzAt(day, 11, 35)); // fixtures reel slot (11:35 Algiers since 2026-10-27 23:00, fixtures.yml 10:25/10:50 UTC)
    if (others.some((x) => Math.abs(x - t) < H3)) return "gap_3h";
  }
  if (job.album) {
    const al = [...Object.values(jobs).filter((j) => j.key !== job.key && j.album).map((j) => j.at), ...hist.filter((h) => h.album && h.key !== job.key).map((h) => h.t)];
    if (al.some((x) => dzDay(x) === day)) return "album_day";
    if (al.filter((x) => Math.abs(x - t) < 7 * 86400e3).length >= 3) return "album_week";
  }
  return "";
}
function calPlace(job, jobs, hist, now) {
  const from = Math.max(job.at, now + 60e3), to = job.latest || job.at;
  let last = "past";
  for (let t = from; t <= to; t += STEP) { const why = calCheck(t, job, jobs, hist, now); if (!why) return { at: t }; last = why; }
  return { why: last };
}
export class SchedDO { // #27 root fix 2026-11-06: alarm() got Cloudflare's alarmInfo OBJECT as "now" -> no job was ever due -> save()
  // re-armed the alarm 1 s later forever (~100k rows written/day = the whole free DO quota). Now: numeric now only, writes only
  // what changed, an idle alarm is never re-armed in the past, and every write is counted (wc:<UTC day>, /dostats, 70% alert).
  constructor(state, env) { this.st = state.storage; this.env = kvSafe(env); this.wcN = 0; this.wcDay = ""; }
  async load() { const jobs = (await this.st.get("jobs")) || {}, hist0 = (await this.st.get("hist")) || [], log = (await this.st.get("log")) || [];
    const S = { jobs, hist: hist0.filter((h) => Date.now() - h.t < 10 * 86400e3), log }; S._snap = schedSnap(S); return S; }
  async wc(n) { const d = new Date().toISOString().slice(0, 10); if (d !== this.wcDay) { this.wcDay = d; this.wcN = (await this.st.get("wc:" + d).catch(() => 0)) || 0; }
    this.wcN += n; if (this.wcN % 25 < n) { try { await this.st.put("wc:" + d, this.wcN); } catch {} } }
  async save(S) {
    const snap = schedSnap(S), was = S._snap || {}, put = {};
    if (snap.jobs !== was.jobs) put.jobs = S.jobs;
    if (snap.hist !== was.hist) put.hist = S.hist.slice(-60);
    if (snap.log !== was.log) put.log = S.log.slice(-40);
    const n = Object.keys(put).length;
    if (n) { await this.st.put(put); S._snap = snap; await this.wc(n); }
    await this.arm(S);
  }
  async arm(S) { // alarm at the next job; a job already past is due NOW (one retry 30 s later at most), never a 1-second loop
    const ats = Object.values(S.jobs).map((j) => +j.at).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
    const want = ats.length ? Math.max(ats[0], Date.now() + 30e3) : null, cur = this.st.getAlarm ? await this.st.getAlarm() : null;
    if (want === null) { if (cur !== null) { await this.st.deleteAlarm(); await this.wc(1); } return; }
    if (cur === null || Math.abs(cur - want) > 5e3) { await this.st.setAlarm(want); await this.wc(1); }
  }
  async fetch(req) {
    const b = await req.json().catch(() => ({})), now = +b.now || Date.now(), S = await this.load();
    if (b.op === "wc") return Response.json({ ok: true, day: new Date().toISOString().slice(0, 10), writes: this.wcDay === new Date().toISOString().slice(0, 10) ? this.wcN : ((await this.st.get("wc:" + new Date().toISOString().slice(0, 10))) || 0) });
    if (b.op === "list") return Response.json({ ok: true, jobs: Object.values(S.jobs).map((j) => ({ key: j.key, at: new Date(j.at).toISOString(), type: j.type, album: !!j.album, kind: j.payload && j.payload.kind })), hist: S.hist.map((h) => ({ ...h, t: new Date(h.t).toISOString() })), log: S.log.slice(-15) });
    if (b.op === "posted") { if (!S.hist.some((h) => h.key === b.key)) S.hist.push({ key: b.key, t: +b.t || now, type: b.type || "sched", album: !!b.album }); await this.save(S); return Response.json({ ok: true }); }
    if (b.op === "cancel") { const had = !!S.jobs[b.key]; delete S.jobs[b.key]; await this.save(S); return Response.json({ ok: had }); }
    if (b.op === "check") { const j = { type: "sched", ...b.job }; return Response.json({ ok: true, ...calPlace(j, S.jobs, S.hist, now) }); } // dry placement
    if (b.op === "add") {
      const j = { type: "sched", ...b.job }; if (!j.key || !j.payload) return Response.json({ ok: false, why: "key/payload" });
      if (S.hist.some((h) => h.key === j.key)) return Response.json({ ok: false, why: "already posted" });
      if (S.jobs[j.key]) return Response.json({ ok: true, dup: true, at: new Date(S.jobs[j.key].at).toISOString() });
      const pl = calPlace(j, S.jobs, S.hist, now);
      if (!pl.at) { S.log.push({ t: now, key: j.key, refused: pl.why }); await this.save(S); return Response.json({ ok: false, why: pl.why }); }
      j.at = pl.at; S.jobs[j.key] = j; S.log.push({ t: now, key: j.key, at: pl.at }); await this.save(S);
      return Response.json({ ok: true, at: new Date(pl.at).toISOString() });
    }
    if (b.op === "fire") { await this.run(now, true); return Response.json({ ok: true, ...(await this.load()).log.slice(-3).pop() }); } // tests / manual
    return Response.json({ ok: false, why: "op" }, { status: 400 });
  }
  async alarm(info) { await this.run(Date.now(), false); } // Cloudflare passes {retryCount, isRetry}: NEVER a timestamp
  async run(now0, once) { // one job at a time; state re-read around every publish (requests may arrive while postItem awaits I/O)
    for (let guard = 0; guard < 6; guard++) {
      const now = guard === 0 ? now0 : Math.max(now0, Date.now()), S = await this.load();
      const j = Object.values(S.jobs).filter((x) => +x.at <= now + 20e3).sort((x, y) => x.at - y.at)[0];
      if (!j) { await this.save(S); return; }
      delete S.jobs[j.key];
      const kind = j.payload.kind || "";
      if (this.env.CAL_OFF === "true" || (j.album && this.env.ALBUM_OFF === "true") || (j.spot && this.env.SPOTLIGHT_OFF === "true")) { S.log.push({ t: now, key: j.key, skip: "switched off" }); await this.save(S); continue; }
      // Layer 2 — Sports stop (2026-12-04, follows Layer 1 #473): hold the job while the goalbot gate is
      // closed (fail closed), BEFORE the missed/until checks so a stopped job is never dropped as stale
      // while the stop holds. Re-place it inside its [at, latest] window like a calendar conflict; if no
      // slot remains, drop it. postItem() re-checks the gate itself (defence in depth) — this check exists
      // so the job is not consumed (hist-marked) by a post that never happens.
      if (!(await sportsGateOpen(this.env))) { const pl = calPlace({ ...j, at: now + 5 * 60e3 }, S.jobs, S.hist, now); if (pl.at) { j.at = pl.at; S.jobs[j.key] = j; S.log.push({ t: now, key: j.key, held: "sports stopped", at: pl.at }); } else S.log.push({ t: now, key: j.key, dropped: "sports stopped" }); await this.save(S); continue; }
      if (now - j.at > 45 * 60e3) { S.log.push({ t: now, key: j.key, skip: "missed by >45 min" }); await this.save(S); continue; } // never stale
      if (j.until && now > j.until) { S.log.push({ t: now, key: j.key, skip: "past its until" }); await this.save(S); continue; }
      const why = calCheck(j.at, j, S.jobs, S.hist, now); // rules at its planned minute (late alarms by seconds must not shift it)
      if (why) { const pl = calPlace({ ...j, at: now + 5 * 60e3 }, S.jobs, S.hist, now); if (pl.at) { j.at = pl.at; S.jobs[j.key] = j; S.log.push({ t: now, key: j.key, moved: why, at: pl.at }); } else S.log.push({ t: now, key: j.key, dropped: why }); await this.save(S); continue; }
      S.hist.push({ key: j.key, t: now, type: j.type, album: !!j.album }); await this.save(S); // mark BEFORE publishing (never twice)
      let r; try { r = await postItem(this.env, { ...j.payload, date: j.key, cal: true }); } catch (e) { r = { status: 599, body: { err: String(e).slice(0, 160) } }; }
      const S2 = await this.load(); S2.log.push({ t: Date.now(), key: j.key, kind, status: r.status, via: r.body && (r.body.via || r.body.err || (r.body.dup && "dup")) }); await this.save(S2);
      if (once) return;
    }
  }
}
function schedSnap(S) { return { jobs: JSON.stringify(S.jobs), hist: JSON.stringify(S.hist.slice(-60)), log: JSON.stringify(S.log.slice(-40)) }; }
async function sdo(env, body) { // fail-soft (#27): a DO quota/storage error answers {ok:false, why:"store_error"}, never a 500
  if (!env.SCHED) return { ok: false, why: "no SchedDO binding" };
  try { const r = await env.SCHED.get(env.SCHED.idFromName("cal")).fetch("https://sched/", { method: "POST", body: JSON.stringify(body) });
    return await r.json(); } catch (e) { return { ok: false, why: "store_error", err: String(e).slice(0, 160) }; }
}
async function ttsCap(env, body, stub) { // Q-048: one TTS-cap DO call; pass a stub resolved once per request to survive a midnight straddle (§5.1)
  const s = stub || env.TTSCAP.get(env.TTSCAP.idFromName("tts:" + today()));
  return (await s.fetch("https://x/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
}

// Q-048: DO-lease for the /gemini TTS daily cap. One instance per Algiers day
// (idFromName("tts:" + today())); one JSON blob under key "cap" holds the whole
// day's state, so the per-model count and the per-day total can never diverge.
// Claim debits immediately and holds a 60 s lease; confirm keeps the debit,
// release (or lease expiry) returns the slot. Single-threaded DO fetch = atomic.
export class TtsCapDO {
  constructor(state, env) { this.st = state.storage; this.env = kvSafe(env); this.writes = 0; }
  async _put(blob) { await this.st.put("cap", blob); this.writes++; } // "cap" is the only storage key this class defines
  async _load() { return (await this.st.get("cap")) || { day: today(), perModel: {}, total: 0, pending: {}, seeded: false, seeded_from_kv: false }; }
  _prune(blob, now) { // expired pending leases return their slot: drop the entry AND undo the claim-time debit
    let changed = false;
    for (const [id, p] of Object.entries(blob.pending)) {
      if (p.exp <= now) { delete blob.pending[id]; blob.perModel[p.m] = Math.max(0, (blob.perModel[p.m] || 0) - 1); blob.total = Math.max(0, blob.total - 1); changed = true; }
    }
    return changed;
  }
  async _seed(blob) { // first claim/read of a fresh day-object: best-effort one-time seed from the KV mirror; never fails the op
    if (blob.seeded) return false;
    blob.seeded = true;
    try {
      const day = blob.day, kv = this.env.KV;
      let found = false;
      const list = await kv.list({ prefix: "tts:" + day + ":" });
      for (const k of (list.keys || [])) {
        const model = String(k.name || "").slice(("tts:" + day + ":").length);
        if (!model) continue;
        const v = await kv.get(k.name);
        if (v !== null && v !== undefined) { blob.perModel[model] = +v || 0; found = true; }
      }
      blob.seeded_from_kv = found;
    } catch { blob.seeded_from_kv = false; }
    // Q-048 CORR (research §3.7): the seeded total is the SUM of the seeded per-model
    // counts by construction — never the KV "tts:<day>" total key, which the old two-put
    // RMW could leave divergent from the sum. That key is read only as a divergence
    // diagnostic (a failed read is ignored; the seed is best-effort). Set AFTER the
    // try/catch so a mid-seed KV failure cannot leave a divergent blob either.
    blob.total = Object.values(blob.perModel).reduce((a, b) => a + b, 0);
    try {
      const kvTotal = await this.env.KV.get("tts:" + blob.day);
      if (kvTotal !== null && kvTotal !== undefined && (+kvTotal || 0) !== blob.total) console.log("tts seed: kv total diverges from per-model sum", blob.day, kvTotal, blob.total);
    } catch {}
    return true;
  }
  async _arm(blob) { // alarm at the earliest pending expiry; a failed setAlarm only loses the sweep — every op prunes lazily too
    try { await this.st.setAlarm(Math.min(...Object.values(blob.pending).map((p) => p.exp))); } catch {}
  }
  async fetch(req) {
    const b = await req.json().catch(() => ({})), now = Date.now();
    if (b.op === "wc") return Response.json({ writes: this.writes });
    if (b.op === "claim") {
      if (!b.m || typeof b.m !== "string") return Response.json({ err: "m" }, { status: 400 });
      const blob = await this._load(), seeded = await this._seed(blob), pruned = this._prune(blob, now);
      // NOTE (Q-048): perModel already includes live pending claims — the claim debits
      // at claim time and confirm only drops the pending entry ("the count was already
      // debited at claim"), so the cap check is perModel[m] >= cap. Adding livePending(m)
      // here would double-count pending claims and 429 a call while a slot is free.
      if ((blob.perModel[b.m] || 0) >= (+b.cap || 0)) { if (seeded || pruned) await this._put(blob); return Response.json({ err: "tts cap reached" }, { status: 429 }); }
      const claimId = crypto.randomUUID();
      blob.perModel[b.m] = (blob.perModel[b.m] || 0) + 1; blob.total += 1;
      blob.pending[claimId] = { m: b.m, exp: now + 60000 }; // lease TTL 60,000 ms always; ttl_ms is accepted but ignored
      await this._put(blob); await this._arm(blob);
      return Response.json({ ok: true, claimId, used: blob.perModel[b.m], total: blob.total });
    }
    if (b.op === "confirm") {
      const blob = await this._load(), pruned = this._prune(blob, now), p = blob.pending[b.claimId];
      if (!p) { if (pruned) await this._put(blob); return Response.json({ ok: true, noop: true }); }
      delete blob.pending[b.claimId];
      await this._put(blob);
      return Response.json({ ok: true, used: blob.perModel[p.m] || 0, total: blob.total });
    }
    if (b.op === "release") {
      const blob = await this._load(), pruned = this._prune(blob, now), p = blob.pending[b.claimId];
      if (!p) { if (pruned) await this._put(blob); return Response.json({ ok: true, noop: true }); }
      delete blob.pending[b.claimId];
      blob.perModel[p.m] = Math.max(0, (blob.perModel[p.m] || 0) - 1); blob.total = Math.max(0, blob.total - 1);
      await this._put(blob);
      return Response.json({ ok: true });
    }
    if (b.op === "read") {
      const blob = await this._load(), seeded = await this._seed(blob), pruned = this._prune(blob, now);
      if (seeded || pruned) await this._put(blob);
      return Response.json({ day: blob.day, used: b.m ? (blob.perModel[b.m] || 0) : blob.perModel, total: blob.total, pending: Object.keys(blob.pending).length, cap: typeof b.cap === "number" ? b.cap : null });
    }
    return Response.json({ err: "op" }, { status: 400 });
  }
  async alarm() { // prune expired pending; re-arm at the next expiry only while pending remain, else stop
    const blob = await this._load(), pruned = this._prune(blob, Date.now());
    if (pruned) await this._put(blob);
    const exps = Object.values(blob.pending).map((p) => p.exp);
    if (exps.length) { try { await this.st.setAlarm(Math.min(...exps)); } catch {} }
    else { try { await this.st.deleteAlarm(); } catch {} }
  }
}

export default {
  async fetch(req, env) {
    env = kvSafe(env);
    const u = new URL(req.url), p = u.pathname;
    if (p === "/") return new Response("ok");
    if (!env.KAHWA_KEY || req.headers.get("x-kahwa-key") !== env.KAHWA_KEY) return J({ err: "forbidden" }, 403);

    if (p === "/config") return J({ cloud: env.CLD_CLOUD, preset: env.CLD_PRESET, date: today() });

    if (p === "/status") {
      const d = u.searchParams.get("date") || today();
      const m = u.searchParams.get("m");
      const cv = await claimGet(env, "item:" + d);
      let ttsToday, ttsModel; // Q-048: DO-first read, KV mirror fallback for the 7-day cutover (§4.3)
      try {
        const tr = await ttsCap(env, { op: "read", ...(m ? { m } : {}) });
        if (!tr || typeof tr.total !== "number") throw new Error("tts read failed");
        ttsToday = tr.total; ttsModel = m ? (typeof tr.used === "number" ? tr.used : 0) : undefined;
      } catch {
        ttsToday = +(await env.KV.get("tts:" + today()) || 0);
        ttsModel = m ? +(await env.KV.get(`tts:${today()}:${m}`) || 0) : undefined;
      }
      return J({ date: d, posted: (await env.KV.get("posted:" + d)) || cv, claim: cv, story_claim: await claimGet(env, "story:" + d), skipped: await env.KV.get("skip:" + d), story: await env.KV.get("story:" + d),
        tts_today: ttsToday, tts_model: ttsModel,
        last: JSON.parse((await env.KV.get("last:" + d)) || "null") });
    }

    if (p === "/claim" && req.method === "POST") { // shared atomic claim store for sandbox scripts (kahwa_publish.py): {op: claim|get|set|del, k, ttl, v}
      const b = await req.json().catch(() => ({}));
      if (!/^[\w:.\-|]{1,200}$/.test(String(b.k || "")) || !["claim", "get", "set", "del"].includes(b.op)) return J({ err: "op/k" }, 400);
      if (!env.CLAIM) return J({ err: "no claim store" }, 503);
      return J(await cdo(env, { op: b.op, k: b.k, ttl: b.ttl, v: b.v }));
    }

    if (p === "/skip" && req.method === "POST") { // a bulletin run decided "no post for this slot" -> fallbacks (watchdog, Hark) stop
      const b = await req.json().catch(() => ({})); const d = b.date || today();
      if (!KEY_RE.test(d)) return J({ err: "date" }, 400);
      await env.KV.put("skip:" + d, String(b.reason || "skip").slice(0, 200), { expirationTtl: 604800 });
      return J({ ok: true, date: d });
    }

    if (p === "/gemini" && req.method === "POST") { // body = Gemini generateContent JSON; ?m=model
      const m = u.searchParams.get("m") || "";
      if (!/^gemini-[a-z0-9.\-]+$/.test(m)) return J({ err: "bad model" }, 400);
      const isTts = /tts/.test(m);
      let claim = null, ttsStub = null, capDay = "";
      if (isTts) { // Q-048: DO-lease claim BEFORE the voice call (per-model daily cap; free tier = 10 req/day/model; 3 videos/day use 3)
        const cap = +(env.TTS_DAILY || 8); // default 8, not 9 — a raise is a separate owner decision
        capDay = today(); // resolved once: the stub AND the KV mirror below use this day, so a midnight straddle stays exact (§5.1)
        try {
          ttsStub = env.TTSCAP.get(env.TTSCAP.idFromName("tts:" + capDay));
          claim = await ttsCap(env, { op: "claim", m, cap }, ttsStub);
        } catch { return new Response('{"err":"tts counter unavailable (fail-closed) for ' + m + '"}', { status: 429 }); }
        if (!claim.ok) return new Response('{"err":"tts daily cap reached in gateway for ' + m + '"}', { status: 429 }); // Q-048 CORR (research §3.11): the OLD L575 message, restored — the DO's internal err stays "tts cap reached"
      }
      let r; // Q-048 CORR (research §3.3): release-then-rethrow — §1 promises release on a handler error, so a throwing voice fetch releases the claim and the original error still propagates (F04)
      try {
        r = await env.VOICE.fetch(`https://voice/raw?t=${env.VOICE_TOKEN}&m=${m}`, {
          method: "POST", headers: { "content-type": "application/json", "user-agent": "curl/8" }, body: await req.text(),
        });
      } catch (e) {
        if (isTts) { try { await ttsCap(env, { op: "release", claimId: claim.claimId }, ttsStub); } catch (e2) { console.log("tts release failed", String(e2).slice(0, 160)); } }
        throw e;
      }
      if (isTts) { // Q-048: confirm on 2xx, release on non-2xx (F04 behaviour, now atomic via the DO lease — the KV race at the cap boundary is closed)
        if (r.ok) {
          let cf; try { cf = await ttsCap(env, { op: "confirm", claimId: claim.claimId }, ttsStub); } catch (e) { console.log("tts confirm failed", String(e).slice(0, 160)); } // swallowed: the lease expires in <=60 s
          // Q-048 CORR (research §3.6): KV mirror (§6, 7-day cutover, write-only) FROM the
          // confirm's returned counts — no RMW read, so a failed KV read can never reset a
          // key to 1 and concurrent confirms cannot lose an increment. Skipped when confirm
          // returned noop or threw. The DO is authoritative; the mirror is best-effort.
          if (cf && cf.ok && !cf.noop) {
            await env.KV.put(`tts:${capDay}:${m}`, String(cf.used), { expirationTtl: 604800 });
            await env.KV.put("tts:" + capDay, String(cf.total), { expirationTtl: 604800 });
          }
        } else {
          try { await ttsCap(env, { op: "release", claimId: claim.claimId }, ttsStub); } catch (e) { console.log("tts release failed", String(e).slice(0, 160)); } // swallowed: the lease expires in <=60 s
        }
      }
      return new Response(r.body, { status: r.status, headers: { "content-type": "application/json" } });
    }

    if (p === "/post" && req.method === "POST") { const r = await postItem(env, await req.json()); return J(r.body, r.status); }
    if (p === "/calstate") { // daily calendar v1: small JSON state for the GitHub calendar job (round baselines, first-seen, posted)
      if (req.method === "POST") { const b = await req.json().catch(() => ({})); if (!/^cal:[a-z0-9]{1,20}$/.test(String(b.k || ""))) return J({ err: "k" }, 400);
        await env.KV.put("calst:" + b.k, JSON.stringify(b.v || {}).slice(0, 24000), { expirationTtl: 400 * 86400 }); return J({ ok: true }); }
      const k = u.searchParams.get("k") || ""; if (!/^cal:[a-z0-9]{1,20}$/.test(k)) return J({ err: "k" }, 400);
      return J({ k, v: JSON.parse((await env.KV.get("calst:" + k)) || "null") });
    }
    if (p === "/dostats") { // #27: DO rows written today (self-counted) for the 70 % alert in kahwa-watchdog / publish-health
      const sc = await sdo(env, { op: "wc" }); let q = null; try { q = await goal(env, "/dostats"); } catch {}
      const total = (+sc.writes || 0) + (+(q && q.writes) || 0);
      let ttsWrites = null; try { ttsWrites = (await ttsCap(env, { op: "wc" })).writes ?? null; } catch { ttsWrites = null; } // Q-048 CORR (research §3.4): fail-soft like sdo — a TTSCAP failure returns tts: null, never a 500
      return J({ day: today(), sched: sc.writes ?? null, goalbot: q ? q.writes ?? null : null, tts: ttsWrites, total, limit: 100000, pct: Math.round(total / 1000) }); }
    if (p === "/wdhb") { // dead-man: kahwa-watchdog heartbeat (its last run) for publish-health on GitHub
      let st = null; try { st = JSON.parse((await G(env).get("wd:state")) || "null"); } catch {}
      return J({ last: st && st.last ? st.last.at : null, hb: st ? st.hb || null : null }); }
    if (p === "/sched") { // daily calendar v1: scheduled posts (album 14:30 / eve 19:30 / spotlight T-3h), rules enforced in SchedDO
      const b = req.method === "POST" ? await req.json().catch(() => ({})) : { op: "list" };
      if (b.op === "add" && b.job && b.job.payload) { const pk = b.job.payload.date || ""; if (!KEY_RE.test(pk)) return J({ ok: false, why: "bad key" }, 400);
        if (await env.KV.get("posted:" + pk)) return J({ ok: false, why: "already posted" }); }
      return J(await sdo(env, b));
    }
    if (p === "/ptest") { // read-only publisher probes (nothing posted)
      const o = {};
      try { const r = await fetch("https://api.buffer.com", { method: "POST", signal: T(10000), headers: { "content-type": "application/json", authorization: "Bearer " + (env.BUFFER_KEY || "").trim() }, body: JSON.stringify({ query: `query { channel(input:{id:"${BUFFER_CHANNEL_FALLBACK}"}) { id isDisconnected isLocked } }` }) }); o.buffer = { http: r.status, body: (await r.text()).slice(0, 200) }; } catch (e) { o.buffer = String(e); }
      try { const r = await fetch("https://zernio.com/api/v1/accounts", { signal: T(10000), headers: { authorization: "Bearer " + (env.ZERNIO_KEY || "").trim(), "user-agent": "kahwa-bulletin-gw" } }); const j = await r.json().catch(() => ({})); o.zernio = { http: r.status, n: (j.accounts || []).length, fb: (j.accounts || []).filter((a) => a.platform === "facebook").map((a) => ({ id: a._id, active: a.isActive, st: a.platformStatus })) }; } catch (e) { o.zernio = String(e); }
      try { const r = await fetch(`https://api.woopsocial.com/v1/social-accounts?projectId=${env.WOOP_PROJECT || WOOP_PROJECT_FALLBACK}`, { signal: T(10000), headers: { authorization: "Bearer " + (env.WOOP_KEY || "").trim(), "user-agent": "kahwa-bulletin-gw" } }); o.woop = { http: r.status, body: (await r.text()).slice(0, 160) }; } catch (e) { o.woop = String(e); }
      try { o.quota = await goal(env, "/quota"); } catch (e) { o.quota = String(e); }
      o.gs = { bskip: await G(env).get("bskip"), zskip: await G(env).get("zskip") };
      return J(o);
    }
    return J({ err: "not found" }, 404);
  },
};
