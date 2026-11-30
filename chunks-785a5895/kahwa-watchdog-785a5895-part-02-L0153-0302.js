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
    const why = failed ? `${rec.fails} run(s) failed, last ${rec.lastFailUrl} at step(s): ${rec.lastFailSteps}` : never ? "GitHub never started a run (schedule + dispatches)" : "runs finished without a post (gate waited until the cut-off)";
    if (!dry) { try { await env.GW.fetch("https://gw/skip", { method: "POST", headers: { "x-kahwa-key": (env.KAHWA_KEY || "").trim(), "content-type": "application/json", ...UA }, body: JSON.stringify({ date: key, reason: "watchdog stale cut-off: " + why }) }); } catch {} }
    if (failed || never) I[`bulletin_${sl.key}_failed`] = { human: true, msg: `${sl.key} video ${d} NOT posted — every automatic layer failed: ${why}. Tried: last-known-good code fallback inside each run, ${rec.n || 0} watchdog re-dispatch(es) with backoff${never ? ", GitHub dispatch API" : ""}. Marked skipped at the cut-off so nothing stale goes out. Needs a code/source fix (open the run log).` };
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
// run-only slot (no gateway key): closed by one green run (any conclusion when sl.any) created in the window; never-started -> dispatch
async function runSlot(env, ctx, st, sl, d, start, end, rec) {
  const { I, dry, now } = ctx, out = (ctx.bulletins = ctx.bulletins || {})[sl.key] = {};
  const runs = await gh(env, `/actions/workflows/${sl.wf}/runs?per_page=20&created=%3E%3D${iso0(start).slice(0, 19)}`);
  const list = runs.s === 200 ? runs.j?.workflow_runs || [] : null;
  if (!list) { out.gh = `runs list HTTP ${runs.s}`; return; }
  const good = list.find((r) => r.status === "completed" && (sl.any ? r.conclusion !== "startup_failure" : r.conclusion === "success"));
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
  const last = list[0]; out.last = last ? last.created_at : null;
  if (last && now - Date.parse(last.created_at) < 2 * sl.every * 3600e3) return;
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