// A provider counts as success ONLY when Facebook publishing is confirmed (or still in flight and no longer cancellable -> assumed, to avoid duplicates).
// ===== Duplicate protection (audit 2026-10-27 19:10): kickoff posted twice (Zernio timed out but published -> WoopSocial posted again) and one goal
// posted twice (two feed messages for the same goal). One claim per EVENT (run) and one per identical publish (bufferPost), atomic in the DO, BEFORE any publisher.
async function sha16(s) { const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(s))); return [...new Uint8Array(h)].slice(0, 8).map((x) => x.toString(16).padStart(2, "0")).join(""); }
// KV guard v2 (2026-10-28): fail-SAFE claims. DO (atomic) -> raw KV read+write (errors visible, never fail-open) -> isolate memory.
// When neither the DO nor KV answers, only CRITICAL items (CLAIM_CRIT = TOP match event of run()) go out, marked in memory so this isolate
// never repeats them; everything else is skipped (a missed non-critical card beats a double post).
const CLAIM_MEM = new Map(); let CLAIM_CRIT = false;
async function claimOnce(env, key, ttl = 43200, v = "1") {
  const exp = Date.now() + ttl * 1000;
  try { const r = await quotaDO(env, { op: "kc_claim", k: key, ttl, v: String(v) }); if (r && typeof r.ok === "boolean") return r.ok; } catch {}
  const mem = CLAIM_MEM.get(key); if (mem && mem > Date.now()) return false; // claimed by this isolate while the DO was down
  const raw = (env.STATE && env.STATE.raw) || env.STATE;
  try { if (await raw.get(key)) return false; if (env.KV_BUDGET !== "false" && !kvbAllow("ev:")) throw new Error("kv budget"); await raw.put(key, String(v), { expirationTtl: Math.max(60, ttl) }); CLAIM_MEM.set(key, exp); return true; } catch {}
  if (CLAIM_MEM.size > 5000) CLAIM_MEM.clear();
  if (!CLAIM_CRIT) return false;
  CLAIM_MEM.set(key, exp); return true;
}
async function unclaim(env, key) { try { const r = await quotaDO(env, { op: "kc_del", k: key }); if (r && r.ok) return; } catch {} try { await env.STATE.delete(key); } catch {} }
function evKey(kind, ar, day = new Date().toISOString().slice(0, 10)) { // same match event -> same key, whatever bot/wording ("هدددف" vs "هدف! X يسجل")
  const L = String(ar || "").split("\n"), first = (L[0] || "").replace(/[^\p{L}\p{N}:\s]/gu, "").replace(/\s+/g, " ").trim();
  const sc = L.filter((l) => l.trim().startsWith("🔸")).map((l) => l.replace(/🔸/g, "").replace(/\s+/g, " ").trim()).sort();
  if (kind === "ko") { const m = first.match(/انطلاق المباراة:?\s*(.+?)\s+ضد\s+(.+)$/); return "ko|" + day + "|" + (m ? [m[1].trim(), m[2].trim()].sort().join("|") : first); }
  if ((kind === "goal" || kind === "ft" || kind === "ht" || kind === "var") && sc.length >= 2) return kind + "|" + day + "|" + sc.join("|");
  return kind + "|" + day + "|" + first;
}
let LAST_VIA = ""; // provider that published the last bufferPost() (for /bulletin "via")
let FORCE_LAST = null;
async function bufferPost(env, text, image = "", video = "", fbType = "post", opts = {}) {
  LAST_VIA = ""; FORCE_LAST = null;
  if (fbType === "story" && !(opts && opts.planned)) { await env.STATE.put("spbypass", JSON.stringify({ t: new Date().toISOString(), text: String(text).slice(0, 80) }), { expirationTtl: 604800 }).catch(() => {}); return "plan_block"; } // every story must come through postStory() (story plan)
  { const g = guardText(text), bi = asList(image).flatMap((u) => guardImageUrl(u)); // pre-publish validator: wrong/unresolved names never go out (truthy -> no Make fallback)
    if (g.block || bi.length) { await guardLog(env, "blocked", text, [...g.issues, ...bi.map((x) => "img:" + x)]); return "guard_block"; } }
  const pubK = env.PUB_DEDUPE === "false" ? "" : "pub:" + (await sha16([fbType, TAGS_V2_ON ? tgSplit(text)[0] : text, image, video].join("|"))); // hashtag v2: body only
  if (pubK && !(await claimOnce(env, pubK, 43200))) { await guardLog(env, "dup_publish", text, [fbType]); return "dup_block"; } // truthy: callers never fall back to Make
  const g = await publishGate(env, fbType, text.slice(0, 80)); // daily quota gate (story/reel)
  if (!g.type) return "quota_skip"; // story quota full: skip silently (truthy so callers do not fall back)
  fbType = g.type;
  let chain = fbType === "story"
    ? [["zernio", zernioPost], ["buffer", bufferPost0]]
    : [["buffer", bufferPost0], ["zernio", zernioPost], ["woop", woopPost], ["hermoso", hermosoPost], ["shapeless", shapelessPost]];
  let force = ""; // one-shot real test (user OK 2026-10-27 17:30): KV force_pub = "shapeless,hermoso" -> next photo post via the first, the following via the second
  if (fbType === "post" && image && !Array.isArray(image) && !video && env.FORCE_PUB !== "false") { try { const f = await env.STATE.get("force_pub");
    if (f) { const [h, ...rest] = f.split(",").map((x) => x.trim()).filter(Boolean); if (chain.some(([n]) => n === h)) force = h;
      if (rest.length) await env.STATE.put("force_pub", rest.join(","), { expirationTtl: 3 * 86400 }); else await env.STATE.delete("force_pub");
      if (force) chain = [...chain.filter(([n]) => n === force), ...chain.filter(([n]) => n !== force)]; } } catch {} }
  let ok = false, asType = fbType;
  if (!force) { // adaptive failover (2026-11-06): a publisher cooling after 429/rate-limit (KV cool:<name>) goes to the end of the same chain
    const cool = await Promise.all(chain.map(([n]) => env.STATE.get("cool:" + n).catch(() => null)));
    chain.forEach(([n], i) => { if (cool[i]) COOLING.add(n); });
    chain = [...chain.filter((_, i) => !cool[i]), ...chain.filter((_, i) => cool[i])]; }
  for (const [name, fn] of chain) {
    let r = false;
    try { r = await fn(env, text, image, video, fbType); } catch (e) { r = false; }
    if (r === true || (r && r.ok)) { ok = true; LAST_VIA = name; if (r && r.as) asType = r.as; if (COOLING.has(name)) { COOLING.delete(name); await env.STATE.delete("cool:" + name).catch(() => {}); } break; }
  }
  if (g.ts && (!ok || asType !== fbType)) await quotaRelease(env, fbType, g.ts); // reel published as plain video (or nothing published) -> give the slot back
  if (!ok && pubK) await unclaim(env, pubK); // nothing went out -> the caller's Make fallback / a later retry may post it
  if (force) { FORCE_LAST = { t: new Date().toISOString(), forced: force, ok, via: LAST_VIA, text: text.slice(0, 120), image, provider: JSON.parse((await env.STATE.get(force === "shapeless" ? "sok" : force === "hermoso" ? "hok" : "x")) || "null") };
    await env.STATE.put("force_log:" + force, JSON.stringify(FORCE_LAST), { expirationTtl: 30 * 86400 }); }
  return ok;
}

// Facebook/Graph error classifier used by /health and the watchdog: 190 dead token, 368 page checkpoint/temporarily blocked, 200 "API access blocked".
function classifyFbErr(s) {
  s = String(s || "");
  if (/api access blocked|cannot call api for app|account confirmation needed|unusual activity/i.test(s)) return "api_blocked";
  if (/(code|#|error)[^0-9]{0,12}368\b|\b368\b.*(block|checkpoint|temporar)|temporarily blocked|checkpoint/i.test(s)) return "checkpoint_368";
  if (/(code|#|error)[^0-9]{0,12}190\b|\b190\b|oauthexception|session has expired|access token.*(expired|invalid)|error validating access token|token.*(revoked|expired)/i.test(s)) return "dead_token_190";
  if (/(code|#|error)[^0-9]{0,12}(10|200|2\d\d)\b.*permission|pages_manage_posts|permission/i.test(s)) return "permission_200";
  return s ? "other" : "";
}

// ===== ShapelessAI (4th publisher, free: 10 posts per UTC day, 600 req/h). Facebook Page posts: text, <=10 images or 1 video. No stories/reels.
// Secret SHAPELESS_KEY (key "kahwa-goalbot-worker", scopes read/write/publish), vars SHAPELESS_ON, SHAPELESS_CONN, SHAPELESS_DAILY (10).
// KV: sday:<UTC date> (attempts, a failed post keeps its slot on the free plan), sskip (402 free_daily_cap until resetsAt / 429 / auth), sok, serr.
let RAW_S = null, RAW_H = null;
async function shapelessPost(env, text, image = "", video = "", fbType = "post") {
  RAW_S = null;
  if (env.SHAPELESS_ON !== "true" || !env.SHAPELESS_KEY) return false;
  if (fbType === "story") return false;
  if (fbType === "reel" && !video) return false;
  if (await env.STATE.get("sskip")) return false;
  const dayK = "sday:" + new Date().toISOString().slice(0, 10);
  const n = parseInt((await env.STATE.get(dayK)) || "0");
  if (n >= parseInt(env.SHAPELESS_DAILY || "10")) return false;
  const base = "https://shapelessai.com/api", conn = env.SHAPELESS_CONN || "1bdd42a2-94c7-495d-879f-1d15d4355de8";
  const A = { authorization: "Bearer " + env.SHAPELESS_KEY.trim(), "user-agent": "kahwa-goalbot" };
  let ok = false, why = "", pid = null, counted = false;
  const skip = async (v, ttl, exp) => env.STATE.put("sskip", String(v).slice(0, 120), exp ? { expiration: exp } : { expirationTtl: Math.max(60, ttl) });
  try {
    const body = { connectionId: conn, postText: text };
    const media = video || image;
    if (media) body.mediaKeys = [];
    for (const one of media ? (video ? [video] : asList(image)) : []) { // album = several images (ShapelessAI: <= 10)
      const m = await fetch(one, { signal: AbortSignal.timeout(30000) });
      if (!m.ok) throw new Error("media fetch " + m.status);
      const buf = await m.arrayBuffer();
      if (buf.byteLength > (video ? 30e6 : 10e6)) throw new Error("media too big " + buf.byteLength);
      const ext = video ? "mp4" : (/png/i.test(m.headers.get("content-type") || "") ? "png" : "jpg");
      const fn = `kahwa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const u = await fetch(`${base}/studio/attachments/${fn}`, { method: "PUT", headers: { ...A, "content-type": m.headers.get("content-type") || (video ? "video/mp4" : "image/jpeg") }, body: buf, signal: AbortSignal.timeout(60000) });
      const uj = await u.json().catch(() => ({}));
      const key = uj?.attachment?.mediaKey;
      if (!key) { if (u.status === 401 || u.status === 403) await skip("auth " + u.status, 3600); throw new Error("upload " + u.status + " " + JSON.stringify(uj).slice(0, 150)); }
      body.mediaKeys.push(key);
    }
    counted = true;
    const r = await fetch(`${base}/posts`, { method: "POST", headers: { ...A, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    const d = await r.json().catch(() => ({}));
    pid = d?.id || null; RAW_S = d;
    if (r.status === 402) { // free_daily_cap (or trial_exhausted): no slot taken -> skip until the UTC day resets
      counted = false; why = "402 " + JSON.stringify(d).slice(0, 200);
      const nx = new Date(); nx.setUTCHours(24, 0, 0, 0);
      const exp = Math.floor((Date.parse(d?.resetsAt || "") || nx.getTime()) / 1000);
      if (exp - Date.now() / 1000 > 70) await skip("402 " + (d?.code || ""), 0, exp); else await skip("402", 70);
    } else if (r.status === 429) { counted = false; await skip("429", parseInt(r.headers.get("retry-after") || "600") || 600); why = "429"; }
    else if (r.status === 401 || r.status === 403) { counted = false; await skip("auth " + r.status, 3600); why = r.status + " " + JSON.stringify(d).slice(0, 200); }
    else if (r.status >= 400 || !pid) { if (r.status === 400 || r.status === 422) counted = false; why = `${r.status} ${JSON.stringify(d).slice(0, 250)}`; }
    else {
      let st = d.status, err = d.error;
      for (let i = 0; i < 4 && !["published", "failed", "handoff", "canceled", "cancelled"].includes(st); i++) {
        await new Promise((res) => setTimeout(res, 5000));
        try { const p0 = await (await fetch(`${base}/posts/${pid}`, { headers: A, signal: AbortSignal.timeout(10000) })).json(); const p = p0?.post || p0; if (p?.status) { st = p.status; err = p.error; RAW_S = p; } } catch {} // GET answers {post:{...}}
      }
      if (st === "published") ok = true;
      else if (st === "failed") why = "failed " + String(err || "").slice(0, 250);
      else if (st === "handoff") { why = "handoff (no API path)"; await fetch(`${base}/posts/${pid}`, { method: "DELETE", headers: A, signal: AbortSignal.timeout(10000) }).catch(() => null); }
      else { // still scheduled/publishing: cancel if possible, else it is going out -> assumed published (no duplicate via the next provider)
        const r3 = await fetch(`${base}/posts/${pid}`, { method: "DELETE", headers: A, signal: AbortSignal.timeout(10000) }).catch(() => null);
        if (r3 && r3.status < 300) why = "timeout " + st + ", cancelled"; else { ok = true; why = "assumed (still " + st + ")"; }
      }
    }
  } catch (e) {
    why = why || String(e).slice(0, 300);
    if (counted && /timeout|abort/i.test(why)) { // the create call itself timed out: look for it before handing over (avoid a duplicate)
      try { const L = await (await fetch(`${base}/posts?limit=5`, { headers: A, signal: AbortSignal.timeout(10000) })).json(); const hit = (L?.posts || []).find((p) => (p.postText || p.text || "").slice(0, 60) === text.slice(0, 60) && Date.now() - Date.parse(p.createdAt || p.publishedAt || 0) < 600e3); if (hit && hit.status !== "failed") { ok = true; pid = hit.id; why = "found after timeout " + hit.status; } } catch {}
    }
  }
  if (counted) await env.STATE.put(dayK, String(n + 1), { expirationTtl: 172800 });
  if (!ok) await env.STATE.put("serr", JSON.stringify({ t: new Date().toISOString(), why, pid, type: fbType, cls: classifyFbErr(why), text: text.slice(0, 80) }), { expirationTtl: 1209600 });
  else await env.STATE.put("sok", JSON.stringify({ t: new Date().toISOString(), pid, type: fbType, note: why, raw: JSON.stringify(RAW_S || null).slice(0, 900) }), { expirationTtl: 1209600 });
  return ok ? { ok: true, as: video && fbType === "reel" ? "post" : fbType } : false;
}

// ===== Hermoso (5th publisher, free, publishing costs no credits per hermoso.ai/docs/api; 60 writes/min). Facebook Page text/image/video/multi-photo.
// No Facebook story/reel. Media must be Hermoso-hosted: POST /v1/media?url=. Secret HERMOSO_KEY, vars HERMOSO_ON, HERMOSO_PAGE.
// KV: hskip (429 / auth / connector / 402 insufficient_credits), hok, herr, hday:<date> (count only, no cap).
async function hermosoPost(env, text, image = "", video = "", fbType = "post") {
  RAW_H = null; let hSent = false, hResp = false;
  if (env.HERMOSO_ON !== "true" || !env.HERMOSO_KEY) return false;
  if (fbType === "story") return false;
  if (fbType === "reel" && !video) return false;
  if (await env.STATE.get("hskip")) return false;
  const base = "https://app.hermoso.ai/v1", page = env.HERMOSO_PAGE || "1376897938841799";
  const A = { authorization: "Bearer " + env.HERMOSO_KEY.trim(), "user-agent": "kahwa-goalbot" };
  const skip = (v, ttl) => env.STATE.put("hskip", String(v).slice(0, 120), { expirationTtl: Math.max(60, ttl) });
  const fbRes = (p) => (p?.results || []).find((x) => x.channel === "facebook") || null;
  let ok = false, why = "", pid = null;
  const errOf = async (r, d) => {