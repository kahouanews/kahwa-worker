// kahwa-watchdog — free self-healing watchdog for the Kahwa sports Facebook page (2026-10-27, "forever autopilot").
// Cron "*/30 * * * *" (one of the 5 free account crons). No Hark needed. KV guard v2 2026-10-28: own KV ops counted + reported to goalbot /kvthr, alert+auto-throttle at 70 %, fail-safe state read. Writes to KV only when something changes (+ 6-hourly heartbeat).
// Heals by itself: publisher skip flags (Buffer/Zernio/WoopSocial reconnect needed -> chain skips it), GitHub bulletin backup dispatch +
// workflow re-enable, Make #1 scenario reactivation (stale webhook queue purged first), Cloudinary prune of old random-id uploads.
// Gemini model retirement is healed inside kahwa-voice /raw (auto-remap); here it is only reported.
// v2 2026-10-27: + ShapelessAI/Hermoso, Zernio live token probe (/v1/accounts/{id}/health via goalbot /health), Graph 190/368/200 classes,
// one retry before any publisher alarm, date-based token alerts removed (react to real failures only).
// Human-only issues (Facebook reconnect, expired GitHub token...) are kept in state.issues with human=true -> GET /status, email if RESEND_KEY.
const DZ = 3600e3; // Africa/Algiers = UTC+1, no DST
const dzDate = (ms) => new Date(ms + DZ).toISOString().slice(0, 10);
const H = (ms) => new Date(ms).getUTCHours() + new Date(ms).getUTCMinutes() / 60;
const UA = { "user-agent": "kahwa-watchdog" };
const T = (ms) => AbortSignal.timeout(ms);
const hhmm = (s, d) => { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ""); return m ? +m[1] + +m[2] / 60 : d; };

async function jfetch(url, init = {}, ms = 15000) {
  const r = await fetch(url, { ...init, headers: { ...UA, ...(init.headers || {}) }, signal: T(ms) });
  let j = null; const t = await r.text(); try { j = JSON.parse(t); } catch { j = { _text: t.slice(0, 300) }; }
  return { s: r.status, j, h: r.headers };
}

// ---------- checks ----------
// Facebook/Graph failure classes (2026-10-27 v2): 190 = dead token (reconnect the tool), 368 = page/profile checkpoint or temporary block
// (clear it in Facebook first; reconnecting will not help), 200 "API access blocked" / "Cannot call API for app" = Meta blocked that tool's app.
function fbClass(s) {
  s = String(s || "");
  if (/api access blocked|cannot call api for app|account confirmation needed|unusual activity/i.test(s)) return "api_blocked";
  if (/(code|#|error)[^0-9]{0,12}368\b|\b368\b.*(block|checkpoint|temporar)|temporarily blocked|checkpoint/i.test(s)) return "checkpoint_368";
  if (/(code|#|error)[^0-9]{0,12}190\b|\b190\b|oauthexception|session has expired|access token.*(expired|invalid)|error validating access token|token.*(revoked|expired)/i.test(s)) return "dead_token_190";
  return "";
}
const TOOL = { buffer: "Buffer", zernio: "Zernio", woop: "WoopSocial", shapeless: "ShapelessAI", hermoso: "Hermoso" };
const SKIPK = { buffer: "bskip", zernio: "zskip", woop: "wskip", shapeless: "sskip", hermoso: "hskip" };
function fbMsg(p, cls, extra = "") {
  const t = TOOL[p];
  if (cls === "dead_token_190") return `${t}: Facebook token is dead (Graph 190) -> reconnect the page «Kahwa sports» in ${t}${extra}`;
  if (cls === "checkpoint_368") return `${t}: Facebook says the page/profile is under a checkpoint or temporary block (Graph 368) -> open Facebook as the page admin and clear it; reconnecting tools will not help until then${extra}`;
  if (cls === "api_blocked") return `${t}: Meta blocked API access for ${t}'s app (Graph 200 "API access blocked") -> nothing to reconnect; the chain skips ${t}${extra}`;
  return `${t}: Facebook link broken -> reconnect the page in ${t}${extra}`;
}
// one /health reading -> { issueKey: {p, msg, human, skip?} }
function evalHealth(h, now) {
  const out = {}, kv = h.kv || {};
  const add = (k, p, msg, skip = true, human = true, grace = 0) => { out[k] = { p, msg, human, skip, grace }; };
  const b = h.buffer || {};
  if (b.ch && (b.ch.isDisconnected || b.ch.isLocked)) add("buffer_reconnect", "buffer", "Buffer: Facebook page Kahwa sports disconnected/locked -> reconnect it in Buffer (Channels > Refresh)");
  else if (b.http === 401 || /auth|token/i.test(b.err || "")) add("buffer_key", "buffer", "Buffer API key rejected (401) -> new key needed (Worker secret BUFFER_KEY)", false);
  const z = h.zernio || {}, zh = h.zernioHealth || {};
  if (zh.http === 200 && (zh.tokenValid === false || zh.canPost === false || zh.status === "error")) add("zernio_fb_" + (zh.cls || "broken"), "zernio", fbMsg("zernio", zh.cls, ` (live check: ${zh.status}; ${(zh.issues || []).join(" | ").slice(0, 160)})`));
  else if (z.acct && (z.acct.needsReconnection || !z.acct.isActive || z.acct.enabled === false || (z.acct.platformStatus && z.acct.platformStatus !== "active"))) add("zernio_reconnect", "zernio", `Zernio: Facebook account needs reconnection (${z.acct.platformStatus || ""} ${z.acct.reason || ""})`);
  else if (z.http === 401 || zh.http === 401) add("zernio_key", "zernio", "Zernio API key rejected (401) -> new key as Worker secret ZERNIO_KEY", false);
  const w = h.woop || {};
  if (w.acct && w.acct.status && w.acct.status !== "CONNECTED") add("woop_reconnect", "woop", `WoopSocial: Facebook account status ${w.acct.status} -> reconnect it in WoopSocial`);
  else if (w.http === 401) add("woop_key", "woop", "WoopSocial API key rejected (401)", false);
  const s = h.shapeless || {};
  if (s.http === 401 || s.http === 403) add("shapeless_key", "shapeless", `ShapelessAI API key rejected (${s.http}) -> new key (scopes read+write+publish) as Worker secret SHAPELESS_KEY`);
  else if (s.http === 200 && (!s.conn || s.reconnect || s.conn.status !== "active")) add("shapeless_reconnect", "shapeless", `ShapelessAI: Facebook page connection ${s.conn ? s.conn.status : "missing"} -> reconnect it at shapelessai.com/studio/accounts`);
  const m = h.hermoso || {};
  if (m.http === 401) add("hermoso_key", "hermoso", "Hermoso API key rejected (401) -> new key as Worker secret HERMOSO_KEY");
  else if (m.http === 200 && (!m.fb || !m.fb.connected || m.fb.needs_reconnect)) add("hermoso_reconnect", "hermoso", "Hermoso: Meta connection not usable -> reconnect Facebook in app.hermoso.ai (Settings > Connectors > Meta)");
  else if (m.page && (m.page.http !== 200 || m.page.found === false)) add("hermoso_fb_" + (m.cls || "page"), "hermoso", fbMsg("hermoso", m.cls, ` (live check: ${String(m.page.err || "page Kahwa sports not listed").slice(0, 140)})`));
  // real publish failures in the last 24 h with a Graph class, newer than that tool's last success
  const last = { buffer: [kv.berr, kv.bok], zernio: [kv.zerr, kv.zok], woop: [kv.werr, kv.wok], shapeless: [kv.serr, kv.sok], hermoso: [kv.herr, kv.hok] };
  for (const [p, [e, okv]] of Object.entries(last)) {
    if (!e || !e.t) continue;
    const te = Date.parse(e.t) || 0, tok = Date.parse((okv && okv.t) || okv || 0) || 0;
    if (now - te > 24 * 3600e3 || tok > te) continue;
    const cls = e.cls || fbClass(e.why);
    if (cls && !Object.values(out).some((x) => x.p === p)) add(`${p}_fb_${cls}`, p, fbMsg(p, cls, ` (last refusal ${e.t.slice(0, 16)}Z)`), false, true, 1); // a refusal alone never skips the tool (could be transient); alert if it is still the latest result 30 min later
  }
  return out;
}
async function readHealth(env) {
  const r = await env.GOAL.fetch(`https://goal/health?k=${encodeURIComponent((env.QUOTA_KEY || "").trim())}`, { headers: UA });
  if (r.status !== 200) throw new Error("http " + r.status);
  return r.json();
}
// 2026-11-06 fix: newest real publish time. KV marks only when they are ISO strings (Date.parse(0) gave the year 2000 and a false
// nothing_published_48h); the gateway /status "posted" of each bulletin slot (today, yesterday, day before) counts too, so a stale
// goalbot KV (Durable Objects quota day) can never raise the alert while the page is posting.
const PUB_SLOTS = [["night", 22], ["otd", 14], ["fixtures", 10.5], ["morning", 8]]; // slot key, nominal UTC hour
function isoMs(x) { return typeof x === "string" && /^\d{4}-\d\d-\d\dT/.test(x) ? Date.parse(x) || 0 : 0; }
async function lastPublishAt(kv, status, now) {
  kv = kv || {};
  let last = Math.max(isoMs(kv.bok), ...[kv.zok, kv.wok, kv.sok, kv.hok].map((x) => isoMs(x && x.t)));
  for (const off of [0, -1, -2]) {
    const d = new Date(now + 3600e3 + off * 86400e3).toISOString().slice(0, 10), base = Date.parse(d + "T00:00:00Z"); // Algiers date
    for (const [k, h] of PUB_SLOTS) {
      const t = base + h * 3600e3;
      if (t > now) continue; // slot not due yet
      if (t <= last) return last; // nothing newer can come from older slots
      let s = null; try { s = await status(`${d}-${k}`); } catch {}
      if (s && s.posted) return Math.max(last, t);
    }
  }
  return last;
}

async function checkPublishers(env, ctx) {
  const { I, dry, now } = ctx;
  let h, h2 = null;
  try { h = await readHealth(env); }
  catch (e) { I.goalbot_unreachable = { msg: "kahwa-goalbot /health failed: " + String(e).slice(0, 120), human: false, grace: 2 }; return; }
  let F = evalHealth(h, now);
  if (Object.keys(F).length) { // retry once before reacting: a transient probe error (Meta answers a stray 190 now and then) must not raise an alarm
    await new Promise((res) => setTimeout(res, ctx.retryWait ?? 8000));
    try { h2 = await readHealth(env); const F2 = evalHealth(h2, now); for (const k of Object.keys(F)) if (!F2[k]) delete F[k]; ctx.retried = true; } catch { F = {}; ctx.retried = "failed"; }
  }
  ctx.health = h2 || h;
  { // KV guard v2 (2026-10-28, user «مصيري جدا»): account-wide KV estimate = goalbot self-count + this watchdog's ops (reported every tick)
    // + a fixed gateway reserve, per op type vs the FREE daily caps. >= 50 % info, >= 70 % human alert + auto-throttle (goalbot level 1:
    // non-critical KV writes dropped, flags cached 15 min, no list), >= 90 % or a cap hit = level 2 (KV not used at all until 00:00 UTC; DO mirror).
    const ku = ctx.health.kvUsage;