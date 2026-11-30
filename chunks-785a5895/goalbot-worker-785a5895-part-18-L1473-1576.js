// in the DO, so a KV outage can't cause a double post. If the DO itself fails the store falls back to KV for the rest of the invocation.
const KV_ONLY = /^(bskip|zskip|wskip|sskip|hskip|count2?:|apcount:|aptest|aplast|force_pub|force_log:|pp:lib|bul:|wd:)/;
const NO_FALLBACK = /^(sb:|t2sb:|cup:|cxst:|cxwk:|cxact|t2lock|cxlock|tsdb429|t2chk:|splast|spbypass|qskip)/;
const KC_MIGRATE_TTL = 400 * 86400; // copy of a legacy KV value (unknown TTL): long is safe for dedupe marks
// ===== KV GUARD v2 (2026-10-28 01:30, user «مصيري جدا»: the KV free limit must never be approached again and posting must never depend on KV) =====
// Measured (GraphQL): before the 27 Oct 18:13 store fix namespace kahwa-goalbot-state ran ~25k reads + ~550 writes/day (55 % of 1k writes);
// after it ~1.5k reads + ~40 writes/day. This layer adds, on top of the DO store (wrapState below):
//  * isolate read cache for read-mostly flags (skip flags, pp:lib): 60 s normally, 15 min when throttled;
//  * mirror of shared keys (Make counters count:/count2:/apcount:, bul: bulletin dedupe, force_pub) into the DO as kvm:<key>, so they stay readable
//    when KV refuses (429 / daily limit) -> no duplicate bulletin, Make counter keeps counting;
//  * throttle levels kept per UTC day in the QuotaDO record kvc:<date> (resets with the KV quota at 00:00 UTC):
//      0 normal · 1 (any KV op type >= 70 % of the free cap, own count + watchdog report + gateway reserve): non-critical KV writes dropped,
//      flags cached 15 min, no list() · 2 (>= 90 %, or KV answered 429/limit): KV not touched at all for the rest of the day, DO mirror only;
//  * KV list() never reaches KV (no caller needs it; free cap 1k/day);
//  * DO request counter (q) so the watchdog also sees the Durable Object free limit (100k requests/day).
// Watchdog: POST /kvthr {src:"wd", ops:{r,w,d,l}} reports its own KV ops; GET /health.kvUsage = {r,w,d,l,err,q,ext,tot,pct,lvl,why}.
// Switches: KV_GUARD=false -> no cache/mirror/throttle (store fix of 27 Oct unchanged). STORE_DO=false -> plain KV (old behaviour).
const KV_CACHE_RE = /^(bskip|zskip|wskip|sskip|hskip|pp:lib|aptest|aplast)/; // read-mostly; set by the watchdog / by hand
const KV_NONCRIT_W = /^(force_log:|aptest|aplast)/; // diagnostics only: dropped at level >= 1
const KV_MIRROR_RE = /^(count2?:|apcount:|bul:|force_pub)/; // shared with outside tools AND needed by goalbot itself
const KV_LIMITS = { r: 100000, w: 1000, d: 1000, l: 1000, q: 100000 }; // Workers free plan, per UTC day (q = DO requests)
const KV_GW_RESERVE = { r: 2000, w: 150, d: 20, l: 20 }; // kahwa-bulletin-gw (own KV namespace, not self-counted): measured max 27 Oct 481 r / 30 w -> 4x margin
const KV_THR = [70, 90]; // % -> level 1, level 2
let KV_STATS = { r: 0, w: 0, d: 0, l: 0, err: 0, q: 0, lastErr: "" };
let KV_LVL = 0, KV_LVL_AT = 0, KV_LVL_DAY = "";
const KVRC = new Map(); // isolate cache: key -> {v, t}
function kvCacheClear() { KVRC.clear(); KV_LVL = 0; KV_LVL_AT = 0; KV_LVL_DAY = ""; }
const isLimitErr = (s) => /limit exceeded|exceeded for the day|daily limit|over (the )?limit/i.test(String(s || "")); // the free-plan daily cap message ("KV put() limit exceeded for the day."); a plain 429 (per-key 1 write/s) is NOT a cap hit
// ===== KV BUDGET v3 (2026-10-28 KV root-cause audit; see work/kv-fix/ROOT_CAUSE.md) =====
// DO-down mode used to send every key to raw KV (busy-day simulation: 2,230 writes/day = 223 % of the free cap). Now, while the DO is unreachable:
// caches/locks + logs live in isolate memory, last:<actor> reaches KV at most every 10 min, and raw KV writes are budgeted per isolate per UTC day.
const KVB_MEM = /^(rev:|guard:|[bzwsh](?:ok|err)$|fp:shadow|crestt:|crestl:|tsdb:|t2form:|force_log:)/; // logs/diagnostics/caches: memory only when the DO is down
const KVB_RATE = /^last:/; // per-bot newest-post mark: memory + KV at most every KVB_RATE_MS
const KVB_RATE_MS = 600e3, KVB_SOFT = 200, KVB_HARD = 300; // per isolate per UTC day (free cap 1000 writes+1000 deletes per account)
const KVB_CRIT = /^(last:|pday:|q:|yt:|lu:|luk:|ev:|pub:|bul:|count2?:|apcount:|cx[gfrq]|t2(?:hist|snap|pend|seen|day)|alb|sp)/; // dedupe marks/counters: allowed up to KVB_HARD
const DMEM = new Map(); // key -> {v, x (expiry ms, 0 none), down (written while the DO was down)}
let KVB = { day: "", w: 0, rl: new Map() };
function kvbDay() { const d = new Date().toISOString().slice(0, 10); if (KVB.day !== d) KVB = { day: d, w: 0, rl: new Map() }; return KVB; }
function kvbAllow(k) { const b = kvbDay(); if (b.w >= KVB_HARD) return false; if (b.w >= KVB_SOFT && !KVB_CRIT.test(k)) return false; b.w++; return true; }
function dmemGet(k) { const e = DMEM.get(k); if (!e) return undefined; if (e.x && e.x < Date.now()) { DMEM.delete(k); return undefined; } return e.v; }
function dmemSet(k, v, ttl, down = true) { if (DMEM.size > 4000) DMEM.clear(); DMEM.set(k, { v, x: ttl ? Date.now() + ttl * 1000 : 0, down }); }
function kvbReset() { DMEM.clear(); KVB = { day: "", w: 0, rl: new Map() }; }
// ===== /KV BUDGET v3 =====
function wrapState(env) {
  REACH_ON = !(env && env.REACH_GUARD === "false");
  const kv = env.STATE;
  if (!kv || kv.__wrapped || !env.QUOTA || env.STORE_DO === "false") return env;
  const guard = env.KV_GUARD !== "false", kvb = env.KV_BUDGET !== "false";
  const memo = new Map(); // invocation-scoped read-your-writes cache (never shared across invocations)
  let doDown = false;
  const day = () => new Date().toISOString().slice(0, 10);
  const DO = async (b) => { const r = await quotaDO(env, b); if (!r || r.ok === undefined) throw new Error("do"); return r; };
  async function lvl() { // today's throttle level (DO), refreshed every 5 min per isolate
    if (!guard) return 0;
    const d = day(); if (KV_LVL_DAY !== d) { KV_LVL = 0; KV_LVL_AT = 0; KV_LVL_DAY = d; }
    if (Date.now() - KV_LVL_AT > 300e3 && !doDown) { KV_LVL_AT = Date.now(); try { const s = await DO({ op: "kc_stats" }); KV_LVL = Math.max(KV_LVL, +s.lvl || 0); } catch { doDown = true; } }
    return KV_LVL;
  }
  const kvErr = (e) => { KV_STATS.err++; KV_STATS.lastErr = String(e && e.message || e).slice(0, 120); if (guard && isLimitErr(KV_STATS.lastErr)) { KV_LVL = 2; KV_LVL_DAY = day(); KV_LVL_AT = Date.now(); } };
  const mirrorGet = async (k) => { if (doDown) return null; try { const m = (await DO({ op: "kc_mget", keys: ["kvm:" + k] })).m || {}; const e = m["kvm:" + k]; return e && !e.tomb ? e.v : null; } catch { doDown = true; return null; } };
  const ttlOf = (o = {}) => (o.expiration ? Math.max(60, o.expiration - Math.floor(Date.now() / 1000)) : o.expirationTtl || 0);
  const kvGet = async (k) => {
    if (guard && KV_CACHE_RE.test(k)) { const c = KVRC.get(k); const L = await lvl(); if (c && Date.now() - c.t < (L >= 1 ? 900e3 : 60e3)) return c.v; if (L >= 2) return c ? c.v : null; }
    const L = await lvl();
    if (L >= 2) return guard && KV_MIRROR_RE.test(k) ? mirrorGet(k) : (KVRC.get(k) || {}).v ?? null;
    KV_STATS.r++;
    try { const v = await kv.get(k); if (guard && KV_CACHE_RE.test(k)) KVRC.set(k, { v, t: Date.now() }); return v; }
    catch (e) { kvErr(e); return guard && KV_MIRROR_RE.test(k) ? mirrorGet(k) : (KVRC.get(k) || {}).v ?? null; }
  };
  const kvPut = async (k, v, o) => {
    if (guard && KV_CACHE_RE.test(k)) KVRC.set(k, { v, t: Date.now() });
    if (guard && KV_MIRROR_RE.test(k) && !doDown) { try { await DO({ op: "kc_put", k: "kvm:" + k, v, ttl: ttlOf(o) || 40 * 86400 }); } catch { doDown = true; } }
    const L = await lvl();
    if (L >= 2 || (L >= 1 && KV_NONCRIT_W.test(k))) return; // throttled: the DO mirror (if any) holds it
    if (kvb && !kvbAllow(k)) return; // isolate daily KV budget
    KV_STATS.w++; try { await kv.put(k, v, o); } catch (e) { kvErr(e); }
  };
  const kvDel = async (k) => {
    if (guard && KV_CACHE_RE.test(k)) KVRC.set(k, { v: null, t: Date.now() });
    if (guard && KV_MIRROR_RE.test(k) && !doDown) { try { await DO({ op: "kc_del", k: "kvm:" + k }); } catch { doDown = true; } }
    if ((await lvl()) >= 2) return;
    if (kvb && !kvbAllow(k)) return;
    KV_STATS.d++; try { await kv.delete(k); } catch (e) { kvErr(e); }
  };
  const parse = (v, t) => (v == null ? null : t === "json" || (t && t.type === "json") ? JSON.parse(v) : v);
  async function fill(keys) { // DO first, then legacy KV (+ copy into the DO)
    const todo = keys.filter((k) => !memo.has(k));
    if (!todo.length) return;
    const kvKeys = todo.filter((k) => KV_ONLY.test(k)), doKeys = todo.filter((k) => !KV_ONLY.test(k));
    for (const k of kvKeys) memo.set(k, await kvGet(k));
    if (!doKeys.length) return;
    let got = null;
    if (!doDown) { try { got = (await DO({ op: "kc_mget", keys: doKeys })).m || {}; } catch { doDown = true; } }
    for (const k of doKeys) {
      if (kvb && !got) { const mv = dmemGet(k); if (mv !== undefined) { memo.set(k, mv); continue; } if (NO_FALLBACK.test(k) || KVB_MEM.test(k)) { memo.set(k, null); continue; } }
      if (kvb && got && KVB_RATE.test(k)) { const de = DMEM.get(k); if (de && de.down) { const dv = got[k] && got[k].v; DMEM.delete(k);
        if (de.v != null && (dv == null || String(de.v) > String(dv))) { memo.set(k, de.v); try { await DO({ op: "kc_put", k, v: de.v, ttl: 0 }); } catch { doDown = true; } continue; } } }
      const e = got ? got[k] : undefined;
      if (e && e.tomb) { memo.set(k, null); continue; }
      if (e && e.v != null) { memo.set(k, e.v); continue; }
      if (NO_FALLBACK.test(k) && got) { memo.set(k, null); continue; }
      if (got && guard && (await lvl()) >= 1) { memo.set(k, null); continue; } // throttled: no legacy migrate-on-read (DO is the truth since 27 Oct)
      KV_STATS.r++; let v = null; try { v = await kv.get(k); } catch (er) { kvErr(er); }
      memo.set(k, v); if (kvb && !got && v != null) dmemSet(k, v, 300, false); // DO down: remember the legacy read for 5 min