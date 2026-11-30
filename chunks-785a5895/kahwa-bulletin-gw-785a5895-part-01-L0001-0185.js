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

// Buffer: was this text created on the channel in the last 15 min? -> {ok, why}; list unreachable -> assumed published
async function bufferFind(env, text, why) {
  const q = `query { posts(first: 10, input:{organizationId:"6adf23d9fdbdc81be0f3a049", filter:{channelIds:[${JSON.stringify(env.BUFFER_CHANNEL || "6adf24302f1f5ed648d6e3a0")}]}, sort:[{field: dueAt, direction: desc}]}) { edges { node { id status text createdAt } } } }`;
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

// ---------------------------------------------------------------- providers (success = confirmed Facebook publish)
async function bufferPost(env, text, image, video, fbType) {
  if (!env.BUFFER_KEY || env.BUFFER_ON === "false") return { ok: false, why: "no key" };
  if (await G(env).get("bskip")) return { ok: false, why: "bskip" };
  const day = "bday:" + new Date().toISOString().slice(0, 10), n = parseInt((await G(env).get(day)) || "0");
  if (n >= 230) return { ok: false, why: "daily cap" };
  const assets = video ? [{ video: { url: video } }] : image ? [{ image: { url: image } }] : [];
  const H = { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() };
  const query = `mutation P($i: CreatePostInput!) { createPost(input: $i) { ... on PostActionSuccess { post { id status } } ... on MutationError { message } } }`;
  const input = { text, channelId: env.BUFFER_CHANNEL || "6adf24302f1f5ed648d6e3a0", schedulingType: "automatic", mode: "shareNow", metadata: { facebook: { type: fbType } }, assets };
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
  const day = "zday:" + new Date().toISOString().slice(0, 10), n = parseInt((await G(env).get(day)) || "0");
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
      st = fb((await r2.json().catch(() => ({})))?.post).status; ok = st === "published"; why = "409 dup " + st;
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