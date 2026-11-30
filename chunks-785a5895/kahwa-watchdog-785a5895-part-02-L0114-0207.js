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