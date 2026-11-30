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
    await step("make", () => checkMake(env, ctx));
    await step("models", () => checkModels(env, ctx));
    await step("sources", () => checkSources(env, ctx, st));
    await step("cloudinary", () => checkCloudinary(env, ctx));
    if (!dry) st.daily = today;
  } else { // keep yesterday's daily-only issues until the next daily pass re-evaluates them
    for (const [k, v] of Object.entries(st.issues || {})) if (/^(make_|model_|source_|cloudinary_)/.test(k)) I[k] = { msg: v.msg, human: v.human, grace: v.grace || 0 };
  }
  // merge issues
  const prev = st.issues || {}, next = {}, iso = new Date(now).toISOString();
  for (const [k, v] of Object.entries(I)) next[k] = { ...v, first: prev[k]?.first || iso, last: iso, emailed: prev[k]?.emailed || null, notified: prev[k]?.notified || null, seen: (prev[k]?.seen || 0) + 1 };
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