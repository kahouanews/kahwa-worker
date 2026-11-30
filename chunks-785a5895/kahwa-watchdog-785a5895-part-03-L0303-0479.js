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
  if (!newest || now - newest > 6 * 86400e3) I.source_bsky = { msg: `goalbot.dev Bluesky bots silent since ${res.bsky_newest || "?"} -> live goal posts depend on them`, human: true };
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