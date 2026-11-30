  const top = Object.entries(cnt).sort((a, b) => b[1] - a[1]);
  if (top.length && top[0][1] >= 2 && (top.length === 1 || top[1][1] < top[0][1])) { const [p, team] = top[0][0].split("@@"); return { p, team, n: top[0][1], why: top[0][1] >= 4 ? "سوبر هاتريك" : top[0][1] === 3 ? "هاتريك" : "ثنائية" }; }
  const hs = +sc.hs, as = +sc.as; if (hs === as) return null;
  const wT = hs > as ? sc.home : sc.away, lose = Math.min(hs, as);
  const wg = goals.slice().sort((a, b) => goalMin(a.min) - goalMin(b.min)).filter((g) => tm(g) === wT); // own goals "for" the winner count too
  const g = wg[lose]; if (!g || g.og) return null; // winning goal = winner's goal number (loser score + 1)
  return { p: g.p, team: wT, n: 1, why: "صاحب هدف الفوز" };
}
async function portraitFor(env, st) {
  if (env.FT_PORTRAIT === "false") return null;
  const pk = playerPk(st.p); if (!pk) return null;
  if (!PP_LIB) { try { PP_LIB = JSON.parse((await env.STATE.get("pp:lib")) || "{}"); } catch { PP_LIB = {}; } }
  const e = PP_LIB[pk]; if (!e || !e.id) return null;
  const want = teamLookup(st.team.replace(/\s*\(.*?\)/g, "").trim()); // the scorer's team must be one of the library player's teams (no namesakes)
  if (!want || !(e.t || []).some((t) => teamLookup(t) === want)) return null;
  return { id: e.id, cr: e.cr || "", name: playerLookup(st.p) || "", why: st.why };
}
// TV-style portrait: soft yellow glow, circular photo with a yellow ring, label plate, tiny Arabic credit (photo pre-cropped on the face offline)
function ppLayers(pp) {
  const L = [], P = (s) => s.replace(/\//g, ":");
  const tl = (txt, size, col, extra = "") => `l_text:CairoBold.ttf_${size}${extra}:${cenc(guardText(txt, true).text)},co_rgb:${col}`;
  L.push(`l_kahwa_br:t2_px/c_scale,w_400,h_400/e_colorize:100,co_rgb:FFD21F/r_max/e_blur:1200/o_75/fl_layer_apply,g_north,y_42`);
  L.push(`l_kahwa_br:t2_px/c_scale,w_352,h_352/e_colorize:100,co_rgb:FFD21F/r_max/fl_layer_apply,g_north,y_66`);
  L.push(`l_${P(pp.id)}/c_fill,w_336,h_336,g_face/r_max/fl_layer_apply,g_north,y_74`);
  const lab = pp.why && pp.name ? `${pp.why}: ${pp.name}` : pp.name || pp.why || "";
  if (lab) {
    const fs = Math.max(26, Math.min(36, Math.floor(560 / (0.55 * Math.max(1, [...lab].length)))));
    const w = Math.min(700, Math.round([...lab].length * fs * 0.56 + 60));
    L.push(`l_kahwa_br:t2_px/c_scale,w_${w},h_${fs + 22}/e_colorize:100,co_rgb:0A0F1E/o_92/fl_layer_apply,g_north,y_${426}`);
    L.push(`l_kahwa_br:t2_px/c_scale,w_${w},h_4/e_colorize:100,co_rgb:FFD21F/fl_layer_apply,g_north,y_${426 + fs + 22}`);
    L.push(`${tl(lab, fs, "FFD21F")}/fl_layer_apply,g_north,y_${426 + 6}`);
  }
  if (pp.cr) L.push(`${tl(pp.cr, 17, "C9CED8")}/fl_layer_apply,g_north_east,x_40,y_44`); // top-right corner: never collides with the scorers list
  return L;
}
function getLastSc() { return LAST_SC; } // tests/samples

// ===== STATE STORE (2026-10-27 18:15, Cloudflare mail: account at 50% of the FREE KV daily limit — writes 1000/day were the cap) =====
// Cause: KV used as an HTTP cache + locks (sb:/t2sb:/cup:/cxst:/cxwk:/cxact ESPN/Wikipedia caches re-written on every TTL expiry, t2lock/cxlock
// written AND deleted every 15 min, counters/logs on every post) = ~15 writes/hour even at night (~360/day) + ~150-250 on match days.
// Fix: env.STATE is wrapped per invocation. Every key except the few shared with outside tools now lives in the QuotaDO Durable Object
// (SQLite, free 100k rows written/day, strongly consistent). Old KV values are still honoured: a DO miss falls back to KV once and is copied
// into the DO (migrate-on-read); deletes leave a DO tombstone so a legacy KV value can never resurrect. Pure caches/locks never touch KV.
// KV keeps only: skip flags set by the watchdog / sandbox (bskip zskip wskip sskip hskip), Make monthly counters read by kahwa_publish.py
// (count:/count2:/apcount:), force_pub/force_log (set by hand), pp:lib (portrait library, 1 read per isolate), bul: (bulletin dedupe).
// Fail-open: a KV error (429 / daily limit) never throws — reads return null (skip flags off, counters 0), writes are dropped; dedupe marks are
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
      if (v != null && got && !doDown) { try { await DO({ op: "kc_put", k, v, ttl: KC_MIGRATE_TTL }); } catch { doDown = true; } }
    }
  }
  const S = {
    __wrapped: true, raw: kv,
    async get(k, t) { await fill([k]); return parse(memo.get(k), t); },
    async prefetch(keys) { try { await fill(keys); } catch {} },
    async put(k, v, o = {}) {
      v = String(v); memo.set(k, v);
      if (KV_ONLY.test(k)) return kvPut(k, v, o);
      if (!doDown) { try { await DO({ op: "kc_put", k, v, ttl: ttlOf(o) }); return; } catch { doDown = true; } }
      if (kvb) { // KV budget v3: DO unreachable
        if (NO_FALLBACK.test(k) || KVB_MEM.test(k)) return dmemSet(k, v, ttlOf(o));
        dmemSet(k, v, ttlOf(o));
        if (KVB_RATE.test(k)) { const b = kvbDay(), t = b.rl.get(k) || 0; if (Date.now() - t < KVB_RATE_MS) return; b.rl.set(k, Date.now()); }
        if (!kvbAllow(k)) return;
      }