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
  const acct = env.WOOP_ACCOUNT || "188444449943060480", proj = env.WOOP_PROJECT || "188444136934735872";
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