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
    if (ku && ku.pct) { ctx.kvPct = ku.pct; ctx.kvLvl = ku.lvl || 0; const mx = Math.max(ku.pct.r || 0, ku.pct.w || 0, ku.pct.d || 0, ku.pct.l || 0);
      const t = ku.tot || ku, line = `reads ${t.r}/100k, writes ${t.w}/1k, deletes ${t.d}/1k, lists ${t.l ?? 0}/1k incl. gateway reserve; resets 00:00 UTC`;
      if (mx >= 70) I.kv_quota = { msg: `Workers KV at ${mx}% of a FREE daily limit today (${line}). Auto-throttle ON (level ${Math.max(1, ku.lvl || 0)}): non-critical KV use stopped, posting continues from the Durable Object`, human: true };
      else if (mx >= 50) I.kv_watch = { msg: `Workers KV at ${mx}% of a free daily limit (${line})`, human: false };
      if (mx >= 70 && (ku.lvl || 0) < 1) ctx.kvRaise = 1;
      if ((ku.pct.q || 0) >= 70) I.do_quota = { msg: `Durable Object requests at ${ku.pct.q}% of the free 100k/day (goalbot self-count)`, human: true }; }
    if (ku && ((ku.lvl || 0) >= 2 || (ku.lastErr && /limit exceeded|exceeded for the day|daily limit/i.test(ku.lastErr)))) I.kv_limit_hit = { msg: `Workers KV daily cap reached or close (${ku.why || ku.lastErr || "level 2"}): KV is switched off until 00:00 UTC, goalbot keeps publishing from its Durable Object state`, human: true }; }
  const setSkip = async (key, why, ttl) => { if (dry) return; try { const cur = await env.STATE.get(key); if (!cur) await env.STATE.put(key, why, { expirationTtl: ttl }); } catch {} }; // KV refused: chain just tries that tool and fails over
  const downSet = new Set();
  for (const [k, v] of Object.entries(F)) {
    I[k] = { msg: v.msg, human: v.human, grace: v.grace || 0 };
    if (v.skip) { downSet.add(v.p); await setSkip(SKIPK[v.p], "wd:" + k, 3 * 3600); }
  }
  const hh = ctx.health, z = hh.zernio || {};
  ctx.pub = { zernioLive: hh.zernioHealth ? `${hh.zernioHealth.status} token ${hh.zernioHealth.tokenValid} ${hh.zernioHealth.expiresIn || ""}` : null, shapeless: hh.shapeless?.conn?.status || hh.shapeless?.err || null, hermoso: hh.hermoso?.fb ? `${hh.hermoso.fb.connected ? "connected" : "off"} page ${hh.hermoso.page?.found}` : hh.hermoso?.err || null, down: [...downSet] };
  if (z.acct?.tokenExpiresAt) ctx.zernioTokenDays = Math.round((Date.parse(z.acct.tokenExpiresAt) - now) / 86400e3); // info only: dates are not failures (tools often invent the 60-day expiry)
  const chainOn = ["buffer", "zernio", "woop", "shapeless", "hermoso"].filter((p) => (hh.chain?.keys ? hh.chain.keys[p] : true) && (hh.chain?.on ? hh.chain.on[p] === "true" : true));
  if (chainOn.length && chainOn.every((p) => downSet.has(p))) I.publishers_all_down = { msg: `every chain publisher needs attention (${chainOn.map((p) => TOOL[p]).join(", ")}): only Make (feed posts, 1000 ops/month) is left; stories/reels stop`, human: true };
  if (downSet.has("zernio") && downSet.has("buffer")) I.stories_down = { msg: "Zernio and Buffer both broken: Facebook stories cannot be published until one is fixed", human: true };
  const kv = hh.kv || {};
  const last = await lastPublishAt(kv, (key) => gwStatus(env, key), now); // 2026-11-06: Date.parse(0) = year 2000 -> false alert; /status is the truth
  ctx.lastPublishAt = last ? new Date(last).toISOString() : null;
  if (last && now - last > 48 * 3600e3) I.nothing_published_48h = { msg: `no post published through the chain (Buffer/Zernio/WoopSocial/ShapelessAI/Hermoso) since ${new Date(last).toISOString().slice(0, 16)}Z`, human: true, grace: 1 };
}

async function gh(env, path, init = {}) {
  return jfetch(`https://api.github.com/repos/${(env.GH_REPO || "kahouanews/kahwa-bulletin").replace(/^monobb558-pixel\//, "kahouanews/")}${path}`, { ...init, headers: { authorization: "Bearer " + env.GH_PAT.trim(), accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...(init.headers || {}) } }, 15000);
}
// ---------- GitHub: layered self-healing (permanent guard 2026-10-28) ----------
// L1 bad HF code   -> handled inside every job (kahwa-code action: last-known-good fallback, LKG re-run of main.py)
// L2 failed run    -> re-dispatch with backoff (0/30/60/120 min) until the slot's stale cut-off, then a clean gateway skip (never a stale post)
// L3 GitHub itself -> schedule missing (no run for 35 min inside a window) = dispatch as cron substitute; disabled workflow = re-enable;
//                     canary stale (> 36 h) = dispatch; new HF commit = canary within 30 min
// L5 human         -> only when every layer failed; message says exactly what failed + what was tried; sent via GitHub alert.yml (e-mail)
const WFS = ["daily.yml", "fixtures.yml", "night.yml", "otd.yml", "calendar.yml", "canary.yml"];
async function checkGithub(env, ctx, st) {
  const { I, dry, now } = ctx;
  if (!env.GH_PAT) { ctx.gh = "no GH_PAT secret (backup dispatch off; GitHub schedule only)"; return; }
  const wl = await gh(env, `/actions/workflows?per_page=50`); // ONE call for every workflow state (subrequest budget)