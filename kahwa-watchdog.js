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
  if (/(code|#|error)[^0-9]{0,12}190\b|oauthexception|session has expired|access token.*(expired|invalid)|error validating access token|token.*(revoked|expired)/i.test(s)) return "dead_token_190";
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
    try { h2 = await readHealth(env); const F2 = evalHealth(h2, now); for (const k of Object.keys(F)) if (!F2[k]) delete F[k]; ctx.retried = true; } catch (e) { ctx.retried = "failed"; I.goalbot_unreachable = { msg: "kahwa-goalbot /health retry failed: " + String(e).slice(0, 120), human: false, grace: 2 }; } // fail closed: keep the first read's issues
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
  if (wl.s === 401 || wl.s === 403) { I.gh_pat_invalid = { msg: `GitHub token rejected (${wl.s}) -> make a new token (repo+workflow) and save it as Worker secret GH_PAT (all automatic GitHub recovery is OFF until then)`, human: true }; return; }
  const exp = wl.h.get("github-authentication-token-expiration"); ctx.ghWf = { http: wl.s, tokenExpires: exp || "none (no expiry date)" };
  if (exp) { const left = (Date.parse(exp.replace(" UTC", "Z").replace(" ", "T")) - now) / 86400e3; ctx.ghPatDays = Math.round(left); if (left < 14) I.gh_pat_expiring = { msg: `GitHub token expires ${exp} (${Math.max(0, Math.round(left))} days) -> new token as Worker secret GH_PAT`, human: true }; }
  if (wl.s >= 500 || wl.s === 0) { st.ghDown = st.ghDown || iso0(now); ctx.changed = true; if (now - Date.parse(st.ghDown) > 3 * 3600e3) I.github_api_down = { msg: `GitHub API unreachable since ${st.ghDown} (HTTP ${wl.s}) -> no video can be built until GitHub is back; nothing to do except wait`, human: true, grace: 1 }; return; }
  if (st.ghDown) { delete st.ghDown; ctx.changed = true; }
  const byFile = Object.fromEntries((wl.j?.workflows || []).map((w) => [w.path.split("/").pop(), w]));
  for (const wf of WFS) { // disabled_inactivity / disabled_manually -> re-enable (a STOP switch is the repo variable, never "disable")
    const w = byFile[wf];
    if (w && w.state && w.state !== "active") {
      if (!dry) { const e = await gh(env, `/actions/workflows/${wf}/enable`, { method: "PUT" }); ctx.ghEnabled = e.s; }
      I["gh_workflow_was_disabled_" + wf.replace(/\W/g, "_")] = { msg: `workflow ${wf} was ${w.state}, re-enabled automatically`, human: false };
    }
  }
  for (const sl of bulletinSlots(env)) await checkSlot(env, ctx, st, sl);
  await checkCanary(env, ctx, st); // after the slots: a failed bulletin run also re-checks the code
}
const iso0 = (ms) => new Date(ms).toISOString();
// slots: from/to = UTC hours on the Algiers date d (Algiers = UTC+1, so 22.0 = 23:00 Algiers of d). to = STALE CUT-OFF (last dispatch);
// after it the slot is closed: clean gateway skip + (only if runs failed or never ran) a human alert.
function bulletinSlots(env) {
  let over = []; try { if (env.BUL_SLOTS) over = JSON.parse(env.BUL_SLOTS); } catch {}
  const def = [
    { key: "morning", wf: "daily.yml", from: 8.0, to: 11.0, max: 5 },      // 09:00-12:00 Algiers (gate/v2 refuse a morning video after 12:00)
    { key: "fixtures", wf: "fixtures.yml", from: 10.75, to: 12.5, max: 5 }, // 11:45-13:30 Algiers (GitHub cron 11:25/11:50; 11:35 slot reserved to 13:30)
    { key: "night", wf: "night.yml", from: 22.0, to: 23.75, max: 6 },      // 23:00-00:45 Algiers (run exits at once while matches are still on)
    // dead-man for every slot (owner 2026-11-06 21:06): OTD (Fri 15:00 Algiers), and the run-only jobs (no gateway key): calendar planner
    // and the daily Hermes chain run. kind "run" = closed by one green run in the window; re-dispatched when GitHub never started one.
    { key: "otd", wf: "otd.yml", from: 12.0, to: 15.5, fri: { from: 14.0, to: 17.5 }, max: 4 },
    { key: "calendar", wf: "calendar.yml", kind: "run", from: 5.5, to: 17.5, max: 3 },
    { key: "hermes", wf: "hermes.yml", kind: "run", from: 3.5, to: 20.0, max: 2, any: true },
    { key: "publish-health", wf: "publish-health.yml", kind: "run", every: 3, max: 6, any: true },
  ]; // env BUL_SLOTS overrides a slot by key; slots it does not name keep these defaults (2026-11-06: new slots must not be lost)
  const byKey = Object.fromEntries(def.map((x) => [x.key, x])); for (const x of over || []) if (x && x.key) byKey[x.key] = { ...(byKey[x.key] || {}), ...x };
  return Object.values(byKey);
}
const BACKOFF = [0, 30, 60, 120, 120, 120]; // minutes before the n-th re-dispatch after a FAILED run
async function runSteps(env, run) { // names of the failed steps of a run (exactly what failed)
  try { const j = await gh(env, `/actions/runs/${run.id}/jobs`); const job = (j.j?.jobs || [])[0]; if (!job) return "no job started (Actions quota/outage?)";
    const f = (job.steps || []).filter((s) => s.conclusion === "failure").map((s) => s.name); return f.length ? f.join(", ") : `job ${job.conclusion || job.status}`; } catch (e) { return "steps unreadable"; }
}
async function gwStatus(env, key) {
  return await (await env.GW.fetch(`https://gw/status?date=${key}`, { headers: { "x-kahwa-key": (env.KAHWA_KEY || "").trim(), ...UA } })).json().catch(() => ({ err: true }));
}
async function checkSlot(env, ctx, st, sl) {
  const { I, dry, now } = ctx;
  if (sl.every) return periodic(env, ctx, st, sl);
  for (const off of [0, -1]) { // the slot of today, or yesterday's night still closing after 00:00 UTC
    const d = dzDate(now + off * 86400e3), base = Date.parse(d + "T00:00:00Z");
    const w = sl.fri && new Date(base).getUTCDay() === 5 ? sl.fri : sl;
    const start = base + w.from * 3600e3, end = base + w.to * 3600e3;
    if (now < start || now > end + 3 * 3600e3) continue;
    return slotDay(env, ctx, st, sl, d, start, end);
  }
}
async function slotDay(env, ctx, st, sl, d, start, end) {
  const { I, dry, now } = ctx, key = `${d}-${sl.key}`;
  st.ghs = st.ghs || {};
  const rec = st.ghs[sl.key] && st.ghs[sl.key].date === d ? st.ghs[sl.key] : { date: d, n: 0, fails: 0 };
  if (rec.closed) return;
  if (sl.kind === "run") return runSlot(env, ctx, st, sl, d, start, end, rec);
  const s = await gwStatus(env, key);
  (ctx.bulletins = ctx.bulletins || {})[sl.key] = { posted: s.posted, skipped: s.skipped };
  if (s.posted || s.skipped) { if (!rec.closed) { rec.closed = s.posted ? "posted" : "skipped"; st.ghs[sl.key] = rec; ctx.changed = true; } return; }
  if (s.err) { ctx.bulletins[sl.key].gw = "status unreadable"; return; } // never dispatch blind (gateway dedupe still protects a post)
  const runs = await gh(env, `/actions/workflows/${sl.wf}/runs?per_page=10&created=%3E%3D${iso0(start - 3600e3).slice(0, 19)}`);
  const list = runs.s === 200 ? runs.j?.workflow_runs || [] : null;
  if (!list) { ctx.bulletins[sl.key].gh = `runs list HTTP ${runs.s}`; return; }
  const active = list.find((r) => r.status !== "completed");
  const last = list.find((r) => r.status === "completed");
  if (last && last.conclusion === "failure" && last.id !== rec.lastFail) { rec.fails = (rec.fails || 0) + 1; rec.lastFail = last.id; rec.lastFailUrl = last.html_url; rec.lastFailSteps = await runSteps(env, last); ctx.changed = true; ctx.sawFailure = true; }
  if (now > end) { // ---- stale cut-off reached: close the slot cleanly
    const failed = (rec.fails || 0) > 0, never = !list.length && !(rec.n > 0);
    const dispatchedNoRun = !list.length && (rec.n || 0) > 0; // dispatches accepted (204) but GitHub never started a run
    const why = failed ? `${rec.fails} run(s) failed, last ${rec.lastFailUrl} at step(s): ${rec.lastFailSteps}` : never ? "GitHub never started a run (schedule + dispatches)" : dispatchedNoRun ? `watchdog dispatched ${rec.n} time(s) but GitHub never started a run` : "runs finished without a post (gate waited until the cut-off)";
    if (!dry) { try { await env.GW.fetch("https://gw/skip", { method: "POST", headers: { "x-kahwa-key": (env.KAHWA_KEY || "").trim(), "content-type": "application/json", ...UA }, body: JSON.stringify({ date: key, reason: "watchdog stale cut-off: " + why }) }); } catch {} }
    if (failed || never || dispatchedNoRun) I[`bulletin_${sl.key}_failed`] = { human: true, msg: `${sl.key} video ${d} NOT posted — every automatic layer failed: ${why}. Tried: last-known-good code fallback inside each run, ${rec.n || 0} watchdog re-dispatch(es) with backoff${never ? ", GitHub dispatch API" : ""}. Marked skipped at the cut-off so nothing stale goes out. Needs a code/source fix (open the run log).` };
    rec.closed = "cutoff"; st.ghs[sl.key] = rec; ctx.changed = true; return;
  }
  if (active) { ctx.bulletins[sl.key].run = active.status; if (active.status === "queued" && now - Date.parse(active.created_at) > 25 * 60e3) ctx.bulletins[sl.key].ghSlow = "queued > 25 min"; st.ghs[sl.key] = rec; return; }
  let why = "";
  if (last && last.conclusion === "failure") { const wait = BACKOFF[Math.min(rec.n, BACKOFF.length - 1)] * 60e3; if (!rec.at || now - Date.parse(rec.at) >= wait) why = `retry after failed run (backoff ${wait / 60e3} min)`; else ctx.bulletins[sl.key].backoff = `next retry after ${iso0(Date.parse(rec.at) + wait)}`; }
  else if (!list.some((r) => now - Date.parse(r.created_at) < 35 * 60e3)) why = last ? "no run for 35 min (GitHub schedule missing)" : "no run yet in the window (GitHub schedule missing)";
  if (!why) { st.ghs[sl.key] = rec; return; }
  if (rec.n >= (sl.max || 5)) { ctx.bulletins[sl.key].capped = rec.n; st.ghs[sl.key] = rec; return; }
  if (dry) { ctx.bulletins[sl.key].dispatch = "dry: " + why; return; }
  const r = await gh(env, `/actions/workflows/${sl.wf}/dispatches`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref: "main" }) });
  ctx.bulletins[sl.key].dispatch = `${r.s} ${why}`;
  if (r.s === 204) { rec.n++; rec.at = iso0(now); }
  else { rec.dispErr = r.s; I[`gh_dispatch_${sl.key}`] = { msg: `GitHub refused the ${sl.wf} dispatch (HTTP ${r.s}): ${JSON.stringify(r.j).slice(0, 160)}`, human: false }; }
  st.ghs[sl.key] = rec; ctx.changed = true;
}
// run-only slot (no gateway key): closed by one green run created in the window; a failed/cancelled/
// timed-out run never closes it (falls through to re-dispatch, then a human issue at the cut-off);
// never-started -> dispatch
async function runSlot(env, ctx, st, sl, d, start, end, rec) {
  const { I, dry, now } = ctx, out = (ctx.bulletins = ctx.bulletins || {})[sl.key] = {};
  const runs = await gh(env, `/actions/workflows/${sl.wf}/runs?per_page=20&created=%3E%3D${iso0(start).slice(0, 19)}`);
  const list = runs.s === 200 ? runs.j?.workflow_runs || [] : null;
  if (!list) { out.gh = `runs list HTTP ${runs.s}`; return; }
  const good = list.find((r) => r.status === "completed" && r.conclusion === "success");
  if (good) { rec.closed = "ran"; st.ghs[sl.key] = rec; ctx.changed = true; out.ok = good.id; return; }
  if (now > end) { rec.closed = "cutoff"; st.ghs[sl.key] = rec; ctx.changed = true;
    I[`slot_${sl.key}_never_ran`] = { human: true, msg: `${sl.wf} had no ${sl.any ? "" : "green "}run on ${d} in its window (${rec.n || 0} watchdog dispatches). GitHub schedule + dispatch both failed: check Actions minutes / outage.` }; return; }
  if (list.some((r) => r.status !== "completed" || now - Date.parse(r.created_at) < 40 * 60e3)) { out.run = "running/recent"; st.ghs[sl.key] = rec; return; }
  if (now - start < 40 * 60e3) { st.ghs[sl.key] = rec; return; } // give the GitHub schedule 40 min first
  if (rec.n >= (sl.max || 3)) { out.capped = rec.n; st.ghs[sl.key] = rec; return; }
  if (dry) { out.dispatch = "dry: never started"; return; }
  const body = sl.wf === "hermes.yml" ? { ref: "main", inputs: { mode: "chain" } } : { ref: "main" };
  const r = await gh(env, `/actions/workflows/${sl.wf}/dispatches`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  out.dispatch = `${r.s} never started`; if (r.s === 204) { rec.n++; rec.at = iso0(now); }
  st.ghs[sl.key] = rec; ctx.changed = true;
}
// periodic job (publish-health every N h): the external half of the mutual watch. No run for 2*N h -> dispatch (max sl.max/day).
async function periodic(env, ctx, st, sl) {
  const { dry, now } = ctx, d = dzDate(now), out = (ctx.bulletins = ctx.bulletins || {})[sl.key] = {};
  st.ghs = st.ghs || {}; const rec = st.ghs[sl.key] && st.ghs[sl.key].date === d ? st.ghs[sl.key] : { date: d, n: 0 };
  const runs = await gh(env, `/actions/workflows/${sl.wf}/runs?per_page=3`);
  const list = runs.s === 200 ? runs.j?.workflow_runs || [] : null;
  if (!list) { out.gh = `runs list HTTP ${runs.s}`; return; }
  const last = list[0]; out.last = last ? last.created_at : null; out.lastConclusion = last ? last.conclusion : null;
  if (last && last.status !== "completed") return; // still running: wait
  if (last && last.conclusion === "success" && now - Date.parse(last.created_at) < 2 * sl.every * 3600e3) return; // recent green run = alive
  if (rec.n >= (sl.max || 6) || dry) { out.dispatch = dry ? "dry: stale" : "capped"; return; }
  const r = await gh(env, `/actions/workflows/${sl.wf}/dispatches`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref: "main", inputs: { dry: "false" } }) });
  out.dispatch = `${r.s} stale > ${2 * sl.every} h`; if (r.s === 204) { rec.n++; rec.at = iso0(now); } st.ghs[sl.key] = rec; ctx.changed = true;
}
// #27: Durable Objects rows written today (gateway + goalbot self-count) -> alert at 70 % (and 90 %) of the free 100k/day
async function checkDO(env, ctx) {
  if (!env.GW) return;
  const r = await (await env.GW.fetch("https://gw/dostats", { headers: { "x-kahwa-key": (env.KAHWA_KEY || "").trim(), ...UA } })).json().catch(() => null);
  if (!r || r.err) { ctx.doStats = "unreadable"; return; }
  ctx.doStats = { total: r.total, pct: r.pct };
  if (r.pct >= 70) ctx.I[`do_writes_${r.pct >= 90 ? 90 : 70}`] = { human: true, msg: `Cloudflare Durable Objects: ${r.total} of 100000 free rows written today (${r.pct}%: gateway SchedDO ${r.sched}, goalbot QuotaDO ${r.goalbot}). Fail-open keeps publishing via KV; find the writer that grew (issue #27).` };
}
// canary: HF code health -> kahwa-state/canary.json + lkg.json in the GitHub repo (written by canary.yml)
async function ghState(env, f) { const r = await gh(env, `/contents/kahwa-state/${f}`, { headers: { accept: "application/vnd.github.raw" } }); return r.s === 200 ? r.j : null; }
async function checkCanary(env, ctx, st) {
  const { I, dry, now } = ctx;
  let main = null; try { main = (await jfetch(`https://huggingface.co/api/models/${env.HF_REPO || "ntizina-video83/kahwa-bulletin"}/revision/main`, {}, 15000)).j?.sha || null; } catch {}
  const can = await ghState(env, "canary.json"), lkg = await ghState(env, "lkg.json");
  const c = ctx.canary = { main: main && main.slice(0, 8), tested: can?.hf_sha?.slice(0, 8), ok: can?.ok, at: can?.at, lkg: lkg?.sha?.slice(0, 8) };
  const age = can?.at ? now - Date.parse(can.at) : Infinity;
  let need = "";
  if (main && (!can || can.hf_sha !== main)) need = `new HF commit ${main.slice(0, 8)}`;
  else if (age > 36 * 3600e3) need = "canary stale > 36 h (GitHub schedule missing?)";
  else if (can && can.ok === null && age > 6 * 3600e3) need = "re-check after environment failure";
  else if (ctx.sawFailure && can && can.hf_sha === main && age > 3600e3) need = "a bulletin run failed";
  if (need) {
    const runs = await gh(env, `/actions/workflows/canary.yml/runs?per_page=3`);
    const recent = (runs.j?.workflow_runs || []).some((r) => r.status !== "completed" || now - Date.parse(r.created_at) < 40 * 60e3);
    if (!recent && !dry) { const r = await gh(env, `/actions/workflows/canary.yml/dispatches`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref: "main", inputs: { reason: "watchdog: " + need } }) }); c.dispatch = `${r.s} ${need}`; }
    else c.dispatch = recent ? "canary already running/recent" : "dry: " + need;
  }
  if (!lkg) I.no_lkg = { msg: "no last-known-good HF commit recorded yet (kahwa-state/lkg.json) -> canary dispatched; bad HF code would have no automatic fallback until it is green", human: false };
  if (can && can.ok === false && can.hf_sha === main) {
    const h = now - Date.parse(can.at) > 72 * 3600e3;
    I.hf_code_pinned = { msg: `HF commit ${main.slice(0, 8)} fails the consumer contract suite -> every video job runs last-known-good ${lkg?.sha?.slice(0, 8) || "?"} automatically (videos keep posting). ${h ? "Pinned for > 72 h: the new code needs a fix. " : ""}${(can.summary || "").slice(0, 300)}`, human: h && !!lkg };
    if (!lkg) I.hf_code_pinned.human = true;
  }
  if (can && can.ok === null && can.hf_sha === main && age > 24 * 3600e3) I.canary_env = { msg: `canary: current AND last-known-good code both fail for > 24 h (sources or GitHub environment changed): ${(can.summary || "").slice(0, 400)}`, human: true };
}

async function make(env, path, init = {}) {
  return jfetch(`https://${env.MAKE_ZONE || "eu1.make.com"}/api/v2${path}`, { ...init, headers: { authorization: "Token " + env.MAKE_TOKEN.trim(), ...(init.headers || {}) } }, 15000);
}
async function checkMake(env, ctx) {
  const { I, dry, now } = ctx;
  if (!env.MAKE_TOKEN) { ctx.make = "no MAKE_TOKEN secret (reactivation off)"; return; }
  ctx.make = {};
  for (const cid of (env.MAKE_CONN || "").split(",").filter(Boolean)) { // Facebook connection expiry (Make shows it; ~60 days)
    const c = await make(env, `/connections/${cid}`); const ex = c.j?.connection?.expire; if (!ex) ctx.make["conn_" + cid] = "http " + c.s + " " + JSON.stringify(c.j).slice(0, 80);
    if (ex) { const left = (Date.parse(ex) - now) / 86400e3; ctx.make["conn_" + cid] = ex.slice(0, 10); if (left < 0) I["make_conn_" + cid] = { msg: `Make Facebook connection ${cid} shows expiry ${ex.slice(0, 10)} (passed) -> if Make posts start failing: Make > Connections > Reauthorize (Make is the last fallback)`, human: false }; }
  }
  if (env.MAKE_ORG) { const o = await make(env, `/organizations/${env.MAKE_ORG}`); const org = o.j?.organization; if (!org) ctx.make.ops = "http " + o.s + " " + JSON.stringify(o.j).slice(0, 80); else ctx.make.ops = `${org.operations}/${org.license?.operations} (reset ${String(org.nextReset || "").slice(0, 10)})`; }
  for (const pair of (env.MAKE_SCENARIOS || "").split(",").filter(Boolean)) {
    const [sid, hook] = pair.split(":");
    const r = await make(env, `/scenarios/${sid}`);
    if (r.s === 401 || r.s === 403) { I.make_token = { msg: `Make API token rejected (${r.s})`, human: true }; return; }
    const sc = r.j?.scenario; if (!sc) continue;
    ctx.make[sid] = { active: sc.isActive, invalid: sc.isinvalid };
    if (sc.isinvalid) { I["make_invalid_" + sid] = { msg: `Make scenario ${sid} (${sc.name}) is invalid (connection broken?) -> open it in Make; Make is only the last fallback`, human: true, grace: 2 }; continue; }
    if (sc.isActive) continue;
    if (dry) { ctx.make[sid].would = "start"; continue; }
    let purged = 0;
    if (hook) { // never let a reactivation publish stale posts: drop queued webhooks older than 15 min
      const q = await make(env, `/hooks/${hook}/incomings`);
      const old = (q.j?.incomings || []).filter((x) => now - Date.parse(x.created) > 15 * 60e3).map((x) => x.id);
      for (let i = 0; i < old.length; i += 100) { const del = await make(env, `/hooks/${hook}/incomings?confirmed=true`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: old.slice(i, i + 100) }) }); if (del.s === 200) purged += old.slice(i, i + 100).length; }
    }
    const s = await make(env, `/scenarios/${sid}/start`, { method: "POST" });
    ctx.make[sid].start = s.s; ctx.make[sid].purged = purged;
    I["make_reactivated_" + sid] = { msg: `Make scenario ${sid} (${sc.name}) was off, restarted automatically (HTTP ${s.s}, ${purged} stale queued posts dropped)`, human: s.s !== 200, grace: s.s === 200 ? 0 : 1 };
  }
}

async function checkModels(env, ctx) {
  const { I } = ctx; ctx.models = {};
  for (const m of (env.REQ_MODELS || "").split(",").filter(Boolean)) {
    try {
      const r = await env.VOICE.fetch(`https://voice/pick?t=${env.VOICE_TOKEN}&m=${m}`, { headers: UA }); const j = await r.json();
      ctx.models[m] = j.exists ? "ok" : "retired -> " + j.fallback;
      if (!j.exists) I["model_" + m] = { msg: `Gemini model ${m} no longer listed; kahwa-voice auto-uses ${j.fallback}`, human: !j.fallback };
    } catch (e) { ctx.models[m] = "err " + String(e).slice(0, 60); }
  }
}

async function checkSources(env, ctx, st) {
  const { I, now } = ctx; const res = {};
  const d8 = new Date(now).toISOString().slice(0, 10).replace(/-/g, "");
  const probe = async (k, url, ok) => { try { const r = await jfetch(url, {}, 15000); res[k] = r.s === 200 && ok(r.j) ? "ok" : r.s === 429 ? "ok (rate-limited now)" : "bad " + r.s; } catch (e) { res[k] = "err"; } };
  await probe("espn", `https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard?dates=${d8}`, (j) => Array.isArray(j?.events));
  await probe("thesportsdb", `https://www.thesportsdb.com/api/v1/json/123/lookupleague.php?id=4753`, (j) => Array.isArray(j?.leagues));
  try { const r = await fetch("https://www.youtube.com/feeds/videos.xml?channel_id=UCyGa1YEx9ST66rYrJTGIKOw", { headers: { "user-agent": "Mozilla/5.0" }, signal: T(15000) }); res.youtube = r.status === 200 ? "ok" : "bad " + r.status; } catch { res.youtube = "err"; }
  let newest = 0;
  for (const a of ["epl.goalbot.dev", "laliga.goalbot.dev", "ucl.goalbot.dev", "ligue1.goalbot.dev"]) {
    try { const r = await jfetch(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${a}&limit=1&filter=posts_no_replies`, {}, 15000); const t = Date.parse(r.j?.feed?.[0]?.post?.indexedAt || 0) || 0; newest = Math.max(newest, t); } catch {}
  }
  res.bsky_newest = newest ? new Date(newest).toISOString() : null;
  ctx.sources = res;
  st.src = st.src || {};
  for (const k of ["espn", "thesportsdb", "youtube"]) { st.src[k] = /^ok/.test(res[k]) ? 0 : (st.src[k] || 0) + 1; if (st.src[k] >= 2) I["source_" + k] = { msg: `${k} probe failed ${st.src[k]} days in a row (${res[k]}) -> endpoint changed? needs a code fix`, human: true }; }
  // Bluesky gets the same consecutive-days debounce as the other sources: a one-day API blip must not page a human.
  const bskySilent = !newest || now - newest > 6 * 86400e3;
  st.src.bsky = bskySilent ? (st.src.bsky || 0) + 1 : 0;
  if (st.src.bsky >= 2) I.source_bsky = { msg: `goalbot.dev Bluesky bots silent since ${res.bsky_newest || "?"} (${st.src.bsky} days in a row) -> live goal posts depend on them`, human: true };
}

async function checkCloudinary(env, ctx) {
  const { I, dry } = ctx;
  if (!env.CLD_AUTH) { ctx.cloudinary = "no CLD_AUTH secret (prune off)"; return; }
  const A = { authorization: "Basic " + btoa(env.CLD_AUTH.trim()) }, base = `https://api.cloudinary.com/v1_1/${env.CLD_CLOUD || "rilfrzt6"}`;
  const u = await jfetch(`${base}/usage`, { headers: A }, 15000);
  const pct = u.j?.credits?.used_percent; ctx.cloudinary = { pct, storageGB: u.j?.storage ? +(u.j.storage.usage / 1e9).toFixed(2) : null };
  if (pct == null) { if (u.s === 401) I.cloudinary_auth = { msg: "Cloudinary admin key rejected", human: true }; return; }
  if (pct >= 90) I.cloudinary_quota = { msg: `Cloudinary at ${pct}% of 25 free credits (30-day window)`, human: true };
  if (dry) return;
  // prune only machine-named uploads (unsigned preset random ids, 20 chars) when usage >= CLD_PRUNE_AT, and last season's Ballon d'Or
  // renders (kahwa_br/bdorNN_*, >30 days old) always. Named templates/bases/crests are never touched.
  const big = pct >= +(env.CLD_PRUNE_AT || 60);
  const rules = [["video", "kahwa_br/bdor", 30, /^kahwa_br\/bdor\d\d_/]];
  if (big) rules.push(["video", "kahwa_br/", 21, /^kahwa_br\/[a-z0-9]{20}$/], ["image", "kahwa_br/", 14, /^kahwa_br\/[a-z0-9]{20}$/]);
  let deleted = 0;
  for (const [type, prefix, days, re] of rules) {
    const L = await jfetch(`${base}/resources/${type}/upload?prefix=${encodeURIComponent(prefix)}&max_results=500&direction=asc`, { headers: A }, 20000);
    const cut = Date.now() - days * 86400e3;
    const ids = (L.j?.resources || []).filter((r) => Date.parse(r.created_at) < cut && re.test(r.public_id)).map((r) => r.public_id).slice(0, 100);
    if (!ids.length) continue;
    const q = ids.map((x) => "public_ids[]=" + encodeURIComponent(x)).join("&");
    const D = await jfetch(`${base}/resources/${type}/upload?${q}`, { method: "DELETE", headers: A }, 20000);
    if (D.s === 200) deleted += Object.values(D.j?.deleted || {}).filter((v) => v === "deleted").length;
  }
  ctx.cloudinary.pruned = deleted;
}

// ---------- alerts ----------
async function alertGh(env, issues) { // dispatch .github/workflows/alert.yml: the run fails on purpose, its title + summary say exactly what failed
  if (!env.GH_PAT || !issues.length) return 0;
  const title = (issues.length > 1 ? `${issues.length} problems: ` : "") + issues.map(([k]) => k).join(", ");
  const body = issues.map(([k, v]) => `• [${k}] ${v.msg} (since ${v.first})`).join("\n").slice(0, 3500);
  const r = await gh(env, `/actions/workflows/alert.yml/dispatches`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref: "main", inputs: { title: title.slice(0, 120), body } }) });
  return r.s;
}
async function sendEmail(env, issues) {
  if (!env.RESEND_KEY || !issues.length) return 0;
  const lines = issues.map(([k, v]) => `• ${v.msg}`).join("\n");
  const r = await fetch("https://api.resend.com/emails", { method: "POST", signal: T(15000), headers: { authorization: "Bearer " + env.RESEND_KEY.trim(), "content-type": "application/json", ...UA },
    body: JSON.stringify({ from: env.ALERT_FROM || "Kahwa watchdog <onboarding@resend.dev>", to: [env.ALERT_EMAIL || "monobb558@gmail.com"], subject: "قهوة سبور: خطوة يدوية مطلوبة", text: `الواتشدوغ لقى حاجة تحتاج تدخلك:\n\n${lines}\n\n(this email is sent at most once every 3 days per issue)` }) });
  return r.status;
}

// KV guard v2: count this worker's own KV ops (reported to goalbot /kvthr -> account-wide estimate); errors never throw out of tick()
function countKV(kv, c) {
  const err = (e) => { c.err++; c.lastErr = String(e && e.message || e).slice(0, 120); if (/limit exceeded|exceeded for the day|daily limit/i.test(c.lastErr)) c.limitHit = true; };
  return { get: async (k) => { if (c.off) return null; c.r++; try { return await kv.get(k); } catch (e) { err(e); throw e; } },
    put: async (k, v, o) => { if (c.off) throw new Error("kv throttled"); c.w++; try { return await kv.put(k, v, o); } catch (e) { err(e); throw e; } } };
}
async function tick(env, opts = {}) {
  const now = opts.now || Date.now(), dry = !!opts.dry;
  const kvc = { r: 0, w: 0, d: 0, l: 0, err: 0, lastErr: "", limitHit: false, off: false }, rawKV = env.STATE;
  env = { ...env, STATE: countKV(rawKV, kvc) };
  let raw = null, stOk = true;
  try { raw = await env.STATE.get("wd:state"); } catch (e) { stOk = false; } // KV refused: run the checks anyway, but never overwrite the state / re-send emails
  let st; try { st = raw ? JSON.parse(raw) : { issues: {} }; } catch { st = { issues: {} }; }
  const before = JSON.stringify({ i: Object.keys(st.issues || {}).sort(), gh: st.gh, src: st.src, daily: st.daily });
  const I = {}, ctx = { I, dry, now };
  const step = async (name, fn) => { try { await fn(); } catch (e) { (ctx.errors = ctx.errors || {})[name] = String(e).slice(0, 160); } };
  await step("publishers", () => checkPublishers(env, ctx));
  await step("github", () => checkGithub(env, ctx, st));
  if (new Date(now).getUTCMinutes() < 30) await step("durable_objects", () => checkDO(env, ctx)); // hourly is enough
  const today = new Date(now).toISOString().slice(0, 10);
  const daily = opts.daily || (H(now) >= 5 && (st.daily || "") !== today);
  if (daily) {
    const errsBefore = Object.keys(ctx.errors || {}).length; // only mark the day done if the pass actually completed
    await step("make", () => checkMake(env, ctx));
    await step("models", () => checkModels(env, ctx));
    await step("sources", () => checkSources(env, ctx, st));
    await step("cloudinary", () => checkCloudinary(env, ctx));
    if (!dry && Object.keys(ctx.errors || {}).length === errsBefore) st.daily = today;
  } else { // keep yesterday's daily-only issues until the next daily pass re-evaluates them
    for (const [k, v] of Object.entries(st.issues || {})) if (/^(make_|model_|source_|cloudinary_)/.test(k)) I[k] = { msg: v.msg, human: v.human, grace: v.grace || 0 };
  }
  // merge issues
  const prev = st.issues || {}, next = {}, iso = new Date(now).toISOString();
  for (const [k, v] of Object.entries(I)) next[k] = { ...v, first: prev[k]?.first || iso, last: iso, emailed: prev[k]?.emailed || null, notified: prev[k]?.notified || null, seen: (prev[k]?.seen || 0) + 1 };
  // Slot-closure alerts are raised only on the closing tick (slotDay/runSlot return early once
  // rec.closed), so without this they evaporate from state one tick later — including when the
  // alert dispatch itself failed. Keep an undelivered slot-closure human alert visible (and due
  // for retry) until its delivery is confirmed; once notified it may leave the state.
  for (const [k, v] of Object.entries(prev)) if (!next[k] && v.human && !v.notified && /^(bulletin_.+_failed|slot_.+_never_ran)$/.test(k)) next[k] = { ...v, last: iso, seen: (v.seen || 0) + 1 };
  st.issues = next;
  const due = Object.entries(next).filter(([, v]) => v.human && v.seen > (v.grace || 0) && (!v.notified || now - Date.parse(v.notified) > 72 * 3600e3));
  if (due.length && !dry && stOk) { // human alert = every automatic layer failed. Channel 1: GitHub alert.yml (fails on purpose -> GitHub e-mail). Channel 2: Resend if configured.
    const g = await alertGh(env, due).catch(() => 0); ctx.alertGh = g;
    const e = env.RESEND_KEY ? await sendEmail(env, due).catch(() => 0) : 0; if (e) ctx.email = e;
    if (g === 204 || e === 200) for (const [k] of due) { next[k].notified = iso; if (e === 200) next[k].emailed = iso; }
  }
  st.last = { at: iso, ctx: { ...ctx, I: undefined, health: undefined } };
  const after = JSON.stringify({ i: Object.keys(st.issues).sort(), gh: st.gh, src: st.src, daily: st.daily });
  const hbOld = !st.hb || now - Date.parse(st.hb) > 6 * 3600e3;
  if ((ctx.kvLvl || 0) >= 2) kvc.off = true; // level 2: no KV write at all today
  if (!dry && stOk && !kvc.off && (before !== after || (hbOld && (ctx.kvLvl || 0) < 1) || ctx.changed || due.length)) { // heartbeat-only writes skipped while throttled
    if (hbOld) st.hb = iso;
    try { await env.STATE.put("wd:state", JSON.stringify(st)); }
    catch (e) { ctx.kvError = String(e).slice(0, 160); } // KV daily write cap (1000/day free) -> visible in /status of this run
  }
  if (!stOk) ctx.kvError = ctx.kvError || "wd:state unreadable: " + kvc.lastErr;
  ctx.kvOps = { r: kvc.r, w: kvc.w, err: kvc.err };
  if (!dry && env.GOAL && env.QUOTA_KEY) { // report own KV ops (+ raise the throttle level) -> goalbot QuotaDO record of the day
    try { await env.GOAL.fetch("https://goal/kvthr", { method: "POST", headers: { "x-kahwa-key": env.QUOTA_KEY.trim(), "content-type": "application/json", ...UA },
      body: JSON.stringify({ src: "wd", ops: { r: kvc.r, w: kvc.w, d: kvc.d, l: kvc.l, err: kvc.err, limitHit: kvc.limitHit }, lvl: ctx.kvRaise || (kvc.limitHit ? 2 : undefined), why: kvc.limitHit ? "watchdog: " + kvc.lastErr : ctx.kvRaise ? "watchdog: >= 70 %" : undefined }) }); } catch {}
  }
  return { st, ctx };
}

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(tick(env, { now: event.scheduledTime })); },
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname === "/") return new Response("ok");
    if (!env.WD_KEY || (u.searchParams.get("k") || req.headers.get("x-kahwa-key")) !== env.WD_KEY.trim()) return new Response("no", { status: 403 });
    if (u.pathname === "/ghtest" && env.GH_PAT) { const r = await gh(env, `/actions/workflows/${u.searchParams.get("wf") || "daily.yml"}/dispatches`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref: "main", inputs: { dry: "true" } }) }); return Response.json({ dispatch: r.s }); } // manual test of the backup trigger (workflow exits at once when today is posted/skipped)
    if (u.pathname === "/status") {
      if (u.searchParams.get("run") === "1") { const r = await tick(env, { dry: u.searchParams.get("dry") !== "0", daily: u.searchParams.get("daily") === "1" }); return Response.json({ dry: u.searchParams.get("dry") !== "0", issues: r.st.issues, ctx: { ...r.ctx, I: undefined } }); }
      let st = null; try { const raw = await env.STATE.get("wd:state"); st = raw ? JSON.parse(raw) : null; } catch (e) { return Response.json({ kvError: String(e).slice(0, 160) }, { status: 503 }); }
      const human = st ? Object.entries(st.issues || {}).filter(([, v]) => v.human && v.seen > (v.grace || 0)).map(([k, v]) => ({ id: k, msg: v.msg, since: v.first })) : [];
      return Response.json({ heartbeat: st?.hb || null, lastRun: st?.last?.at || null, human, state: st });
    }
    return new Response("not found", { status: 404 });
  },
};