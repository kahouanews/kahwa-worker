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
            if (o.via === "dup_block") ambiguous = "goal dup_block (same video already claimed in goalbot)";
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