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