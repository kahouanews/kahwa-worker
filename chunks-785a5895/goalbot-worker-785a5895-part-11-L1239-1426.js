    const res = (o) => Response.json({ kind: b.kind, max, count: a.length, left: Math.max(0, max - a.length), resetAt: a.length ? new Date(a[0] + QUOTA_WIN).toISOString() : null, last: a.length ? a[a.length - 1] : null, ...o });
    if (b.op === "reserve") {
      if (a.length >= max) return res({ ok: false });
      let ts = now; while (a.includes(ts)) ts++;
      a.push(ts); await save(); return res({ ok: true, ts });
    }
    if (b.op === "release") { const t = b.ts ? +b.ts : a[a.length - 1]; const i = a.indexOf(t); if (i >= 0) { a.splice(i, 1); await save(); } return res({ ok: i >= 0 }); }
    if (b.op === "clear") { const n = a.length; a = []; await this.st.delete(key); return res({ ok: true, cleared: n }); }
    if (b.op === "seed") { for (const t of b.list || []) if (typeof t === "number" && now - t < QUOTA_WIN && !a.includes(t)) a.push(t); a.sort((x, y) => x - y); await save(); return res({ ok: true }); }
    if (a.length !== a0.length) await save(); return res({ ok: true }); // status: write only when entries expired
  }
}
async function quotaDO(env, body) {
  KV_STATS.q++;
  const stub = env.QUOTA.get(env.QUOTA.idFromName("page"));
  const r = await stub.fetch("https://quota/", { method: "POST", body: JSON.stringify(body) });
  return r.json();
}
const quotaStatus = (env, kind, prefix = "q24:", max = QUOTA_MAX) => quotaDO(env, { op: "status", kind, prefix, max });
// fail-open (#27, owner design 2026-11-06 10:05): DO refused (daily free quota / outage) -> the same rolling 24 h counter in KV
// (STATE qfb:<prefix><kind>, a few writes per story/reel), publishing never stops; when the DO answers again the KV entries are
// seeded back into it (op seed) and the KV key is deleted.
async function quotaKV(env, op, kind, prefix, max, ts) {
  const k = "qfb:" + prefix + kind, now = Date.now();
  let a = []; try { a = JSON.parse((await env.STATE.get(k)) || "[]"); } catch {}
  a = a.filter((t) => now - t < QUOTA_WIN).sort((x, y) => x - y);
  const out = (o) => ({ kind, max, count: a.length, left: Math.max(0, max - a.length), fallback: "kv", ...o });
  if (op === "reserve") { if (a.length >= max) return out({ ok: false }); let t = now; while (a.includes(t)) t++; a.push(t);
    await env.STATE.put(k, JSON.stringify(a), { expirationTtl: 2 * 86400 }).catch(() => {}); return out({ ok: true, ts: t }); }
  if (op === "release") { const i = a.indexOf(+ts); if (i >= 0) { a.splice(i, 1); await env.STATE.put(k, JSON.stringify(a), { expirationTtl: 2 * 86400 }).catch(() => {}); } return out({ ok: i >= 0 }); }
  return out({ ok: true });
}
let QFB_SYNC_AT = 0;
async function quotaResync(env, kind, prefix) { // DO is back: move the KV fallback entries into it once
  if (Date.now() - QFB_SYNC_AT < 600e3) return; QFB_SYNC_AT = Date.now();
  const k = "qfb:" + prefix + kind; let a = null; try { a = JSON.parse((await env.STATE.get(k)) || "null"); } catch {}
  if (!a || !a.length) return;
  try { await quotaDO(env, { op: "seed", kind, prefix, list: a }); await env.STATE.delete(k); } catch {}
}
async function quotaReserve(env, kind, prefix = "q24:", max = QUOTA_MAX, note = "") {
  if (!QUOTA_KINDS.includes(kind)) return { ok: true, kind, count: 0, max, ungated: true };
  let r; try { r = await quotaDO(env, { op: "reserve", kind, prefix, max }); if (!r || typeof r.ok !== "boolean") throw new Error("bad DO answer"); await quotaResync(env, kind, prefix); }
  catch (e) { r = await quotaKV(env, "reserve", kind, prefix, max); }
  if (!r.ok) await env.STATE.put(prefix === "q24:" ? "qskip" : "qskip_test", JSON.stringify({ t: new Date().toISOString(), kind, count: r.count, note: String(note).slice(0, 80) }), { expirationTtl: 1209600 });
  return r;
}
const quotaRelease = async (env, kind, ts, prefix = "q24:") => { try { const r = await quotaDO(env, { op: "release", kind, ts, prefix }); if (r && r.ok) return r; } catch {}
  return quotaKV(env, "release", kind, prefix, QUOTA_MAX, ts); };
// Provider-agnostic gate: returns the Facebook type to actually use ("story"|"reel"|"post") or null = skip.
async function publishGate(env, fbType, note = "") {
  if (fbType !== "story" && fbType !== "reel") return { type: "post" };
  const r = await quotaReserve(env, fbType, "q24:", QUOTA_MAX, note);
  if (r.ok) return { type: fbType, ts: r.ts, count: r.count };
  return fbType === "reel" ? { type: "post", downgraded: true, count: r.count } : { type: null, skipped: true, count: r.count, resetAt: r.resetAt };
}
// ===== STORY PLAN (user rule 2026-10-27 17:30, replaces "story after every post") =====
// ONE central gate for every Facebook story (worker paths, /storyplan API for sandbox/Hark scripts). Day = Africa/Algiers (UTC+1, no DST).
// Budget: 12 stories/day normal day, 15 on big-match days (any TOP match that day). Spacing >= 20 min between stories, except live TOP goals.
// Priority: 1 TOP live goals / FT results > 2 big news (Ballon d'Or, cup qualified/champion) > 3 TOP lineups/kickoff > 4 tables/scorers/brackets > 5 others (never).
// Peak 19:00-23:30 Algiers: outside peak, prio 3/4 may only use the budget minus a peak reserve (3 normal / 6 big day).
// Same card never twice (key, 72 h). Spacing-blocked prio 1-4 items wait in a small queue (expiry per prio), drained by the minute cron.
// The 30 stories / rolling 24 h quota (publishGate) stays the hard ceiling AFTER this gate.
// State lives in the QuotaDO Durable Object (strongly consistent, atomic) under "sp:plan" — KV read-modify-write lost updates (see quota gate notes).
const SP = { normal: 12, big: 15, gap: 20 * 60000, keyTtl: 72 * 3600000, peakFrom: 19 * 60, peakTo: 23 * 60 + 30, reserveN: 3, reserveB: 6, qMax: 12 };
const SP_PRIO = { spotlight: 3, album: 4, goal: 1, ft: 1, bdor: 2, champion: 2, qualified: 2, cxqual: 2, news: 2, lineup: 3, ko: 3, table2: 4, scorers: 4, bracket: 4, cxgroup: 4, cxround: 4, standings: 4 };
const SP_QEXP = { 1: 45 * 60000, 2: 3 * 3600000, 3: 60 * 60000, 4: 3 * 3600000 };
const dzNow = (now) => new Date(now + 3600000); // Algiers wall clock as a UTC date
const spDay = (now) => dzNow(now).toISOString().slice(0, 10);
const spMin = (now) => { const d = dzNow(now); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
function spFresh(st, now) {
  st = st || {};
  const day = spDay(now);
  if (st.day !== day) { st.day = day; st.n = 0; st.big = false; st.log = []; }
  st.keys = Object.fromEntries(Object.entries(st.keys || {}).filter(([, t]) => now - t < SP.keyTtl));
  st.q = (st.q || []).filter((x) => x.exp > now && spDay(x.t) === day);
  st.log = st.log || []; st.n = st.n || 0; st.last = st.last || 0;
  return st;
}
// pure decision (exported for tests): returns {ok, why}
function spDecide(st, b, now) {
  const prio = +b.prio || SP_PRIO[b.kind] || 5;
  if (prio >= 5) return { ok: false, why: "low_priority", prio };
  if (b.key && st.keys[b.key]) return { ok: false, why: "duplicate", prio };
  if (b.big) st.big = true;
  const cap = st.big ? SP.big : SP.normal, m = spMin(now), peak = m >= SP.peakFrom && m < SP.peakTo;
  if (st.n >= cap) return { ok: false, why: "day_cap", prio, cap };
  let lim = cap;
  if (prio === 3) lim = cap - 1; if (prio === 4) lim = cap - 2; // keep the last slots for goals/results/big news
  if (!peak && prio >= 3) lim = Math.min(lim, cap - (st.big ? SP.reserveB : SP.reserveN));
  if (st.n >= lim) return { ok: false, why: peak ? "prio_budget" : "peak_reserve", prio, cap, lim };
  const liveGoal = b.kind === "goal" && prio === 1;
  if (!liveGoal && st.last && now - st.last < SP.gap) return { ok: false, why: "spacing", prio, wait: SP.gap - (now - st.last) };
  return { ok: true, prio, cap, n: st.n + 1 };
}
function spTake(st, b, now) { st.n++; st.last = now; if (b.key) st.keys[b.key] = now; st.log.push({ t: now, k: b.kind, p: +b.prio || SP_PRIO[b.kind] || 5 }); if (st.log.length > 40) st.log.shift(); }
async function spHandle(storage, b) {
  const now = b.now || Date.now();
  let st = spFresh(await storage.get("sp:plan"), now);
  const save = () => storage.put("sp:plan", st);
  const stat = () => ({ day: st.day, n: st.n, cap: st.big ? SP.big : SP.normal, big: st.big, last: st.last ? new Date(st.last).toISOString() : null, queue: st.q.map((x) => ({ kind: x.kind, prio: x.prio, exp: new Date(x.exp).toISOString() })), log: st.log.slice(-15) });
  if (b.op === "sp_status") { const raw0 = await storage.get("sp:plan"); if (JSON.stringify(raw0) !== JSON.stringify(st)) await save(); return { ok: true, ...stat() }; }
  if (b.op === "sp_big") { st.big = true; await save(); return { ok: true, ...stat() }; }
  if (b.op === "sp_reset") { st = spFresh({}, now); if (b.keys === false) {} await storage.delete("sp:plan"); return { ok: true }; }
  if (b.op === "sp_release") { if (st.n > 0) st.n--; if (b.key && b.dropKey) delete st.keys[b.key]; st.log.push({ t: now, k: "release", p: 0 }); await save(); return { ok: true, ...stat() }; }
  if (b.op === "sp_check") {
    const d = spDecide(st, b, now);
    if (d.ok) { spTake(st, b, now); await save(); return { ...d, ...stat() }; }
    if (d.why === "spacing" && d.prio <= 4 && !b.noqueue && b.item && !st.q.some((x) => x.key && x.key === b.key)) { // wait for the 20-min gap instead of losing it
      const exp = Math.min(now + SP_QEXP[d.prio], b.until ? +b.until : Infinity);
      if (exp > now + d.wait) { st.q.push({ t: now, exp, prio: d.prio, kind: b.kind, key: b.key || "", big: !!b.big, item: b.item }); st.q.sort((x, y) => x.prio - y.prio || x.t - y.t); st.q = st.q.slice(0, SP.qMax); d.queued = true; }
    }
    await save(); return { ...d, ...stat() };
  }
  if (b.op === "sp_next") { // drain: first queued item allowed now is reserved and returned
    for (let i = 0; i < st.q.length; i++) {
      const x = st.q[i], d = spDecide(st, x, now);
      if (d.ok) { st.q.splice(i, 1); spTake(st, x, now); await save(); return { ok: true, item: x.item, kind: x.kind, prio: x.prio, key: x.key }; }
      if (d.why !== "spacing") { st.q.splice(i, 1); i--; } // no longer possible today (cap/duplicate/budget) -> drop
    }
    await save(); return { ok: false, queued: st.q.length };
  }
  return { ok: false, why: "op?" };
}
// story plan fail-open (#27): DO refused -> a minimal KV plan (daily cap SP.normal/SP.big + 20-min gap); no queue while degraded
async function spDO(env, body) {
  try { const r = await quotaDO(env, body); if (r && typeof r === "object" && ("ok" in r)) return r; throw new Error("bad DO answer"); }
  catch (e) { return spKV(env, body); }
}
async function spKV(env, b) {
  const now = Date.now(), k = "spfb:" + spDay(now); let st = {}; try { st = JSON.parse((await env.STATE.get(k)) || "{}"); } catch {}
  st.n = st.n || 0; st.last = st.last || 0; st.keys = st.keys || {};
  const cap = b.big || st.big ? SP.big : SP.normal, put = () => env.STATE.put(k, JSON.stringify(st), { expirationTtl: 2 * 86400 }).catch(() => {});
  if (b.op === "sp_check") {
    if (b.key && st.keys[b.key]) return { ok: false, why: "duplicate", fallback: "kv" };
    if (st.n >= cap) return { ok: false, why: "cap", fallback: "kv" };
    if (now - st.last < SP.gap) return { ok: false, why: "spacing", wait: SP.gap - (now - st.last), fallback: "kv" };
    st.n++; st.last = now; if (b.key) st.keys[b.key] = now; if (b.big) st.big = true; await put(); return { ok: true, fallback: "kv" };
  }
  if (b.op === "sp_release") { if (st.n > 0) st.n--; if (b.key && b.dropKey) delete st.keys[b.key]; await put(); return { ok: true, fallback: "kv" }; }
  if (b.op === "sp_big") { st.big = true; await put(); return { ok: true, fallback: "kv" }; }
  return { ok: false, why: "degraded", fallback: "kv" };
}
// Every story goes through here. sp = {kind, prio?, key?, until?, big?}; card = feed image (converted to 9:16 lazily), story = ready 9:16 url.
let SP_TOKEN = 0;
async function postStory(env, sp, text, card = "", story = "") {
  if (env.STORY_PLAN === "false") return { ok: false, why: "story_plan_off" };
  const key = sp.key || (story || card ? "c" + t2hash(story || card) : "");
  const item = { text: String(text || "").slice(0, 300), card, story };
  const r = await spDO(env, { op: "sp_check", kind: sp.kind, prio: sp.prio, key, until: sp.until, big: sp.big, item, noqueue: sp.noqueue });
  if (!r.ok) { await env.STATE.put("splast", JSON.stringify({ t: new Date().toISOString(), kind: sp.kind, why: r.why, queued: !!r.queued }), { expirationTtl: 604800 }).catch(() => {}); return r; }
  return storyPublish(env, sp.kind, key, item);
}
async function storyPublish(env, kind, key, item) {
  let story = item.story || (item.card ? await cxStoryOf(item.card) : "");
  if (!story) { await spDO(env, { op: "sp_release", key, dropKey: true }); return { ok: false, why: "no_story_image" }; }
  SP_TOKEN++; const tok = SP_TOKEN;
  let res = false; try { res = await bufferPost(env, tgRetag(item.text, "story"), story, "", "story", { planned: tok }); } catch { res = false; }
  if (res !== true) await spDO(env, { op: "sp_release", key, dropKey: res === false }); // not published -> give the day slot back (quota_skip keeps the card marked)
  return { ok: res === true, via: LAST_VIA, res };
}
async function storyDrain(env) { // minute cron: publish at most one queued story whose spacing is now satisfied
  if (env.STORY_PLAN === "false") return null;
  const r = await spDO(env, { op: "sp_next" });
  if (!r.ok || !r.item) return r;
  return storyPublish(env, r.kind, r.key, r.item);
}
const spBig = (env) => spDO(env, { op: "sp_big" }).catch(() => null);

// ===== FT card scorer portrait (user rule 2026-10-27 17:30) =====
// Photo library built offline (work/ft-portrait/build_lib.py): Wikimedia Commons only, CC0/PD preferred else CC BY/BY-SA, face to camera,
// sharp (Laplacian), bright, never upscaled (crop >= 600 px short side), uploaded to Cloudinary kahwa_br/pp_*; KV "pp:lib" = {playerKey: {id, cr, t:[teams]}}.
// No acceptable photo -> card stays as before (no portrait). Credit: small Arabic on-screen line «تصوير: الاسم / ويكيميديا» (never in captions).
let PP_LIB = null;
function playerPk(s) { // canonical dictionary key of a scorer name as the bots write it ("K. Mbappé", "Kylian Mbappé")
  s = (s || "").trim(); if (!s) return null;
  const pk = playerKey(s); if (PLAYERS_N[pk]) return pk;
  const m = s.match(/^((?:[A-Z][a-z]?\.\s*)+)(.+)$/);
  const sur = playerKey(m ? m[2] : s).split(" ").pop(), ini = m ? nmBase(m[1])[0] : null;
  const u = [...new Set((SURN[sur] || []).filter((x) => !ini || x.i === ini).map((x) => x.full))];
  return u.length === 1 && (ini || pk.split(" ").length === 1) ? u[0] : null;
}
const goalMin = (m) => String(m).split("+").reduce((a, x) => a + (+x || 0), 0);
// star of the match: unique top scorer with >= 2 goals, else the winning-goal scorer; draws without a brace -> none
function ftStar(goals, sc) {
  if (!goals || !sc) return null;
  const tm = (g) => g.team.replace(/\s*\(.*?\)/g, "").trim();
  const real = goals.filter((g) => !g.og);
  const cnt = {}; for (const g of real) { const k = g.p + "@@" + tm(g); cnt[k] = (cnt[k] || 0) + 1; }