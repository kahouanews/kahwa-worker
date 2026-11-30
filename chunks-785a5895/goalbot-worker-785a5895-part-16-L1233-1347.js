    if (b.op === "wc") return Response.json({ ok: true, day: new Date().toISOString().slice(0, 10), writes: await this.wc.today() });
    if (String(b.op || "").startsWith("sp_")) return Response.json(await spHandle(this.st, b));
    if (String(b.op || "").startsWith("kc_")) return Response.json(await kcHandle(this.st, b)); // state store // story plan (same DO, own key sp:plan)
    const a0 = (await this.st.get(key)) || [];
    let a = a0.filter((t) => now - t < QUOTA_WIN && t <= now + 60000).sort((x, y) => x - y);
    const save = () => this.st.put(key, a);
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