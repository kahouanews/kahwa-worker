      } catch (e) { // crash after the claim, before the outcome was stored: something may have gone out -> keep the claim (assumed), never re-post
        await claimSet(env, ck, "assumed:crash " + String(e).slice(0, 60)).catch(() => {});
        await env.KV.put("posted:" + d, "assumed", { expirationTtl: 2592000 }).catch(() => {});
        return R({ ...res, via: "assumed", why: "gateway error after claim: " + String(e).slice(0, 200) }, 200);
      }
    }

// ---------------------------------------------------------------- daily calendar v1: scheduled posts (SchedDO + alarm, no cron slot needed)
// Rules (Africa/Algiers = UTC+1, no DST): >= 3 h between any two schedule-type posts (fixtures reel, cup albums, spotlight; the 11:35 fixtures
// reel counts as a fixed slot until it is posted or until 13:30), never within 60 min of the OTD reel (13:00 -> 12:00-14:00; Friday 15:00 -> 14:00-16:00, since 2026-10-28), max 1 album per
// Algiers day and 3 per rolling 7 days, never on a day the job lists in notOn (round matchdays). A job keeps its [at, latest] window; a
// conflict moves it to the first valid 5-min slot inside the window, else it is refused. At fire time the rules are checked again.
// Switches (gateway vars): CAL_OFF=true (nothing fires), ALBUM_OFF=true (albums refused), SPOTLIGHT_OFF=true (spotlight refused).
const H3 = 3 * 3600e3, DZ_OFF = 3600e3, STEP = 5 * 60e3;
const dzDay = (t) => new Date(t + DZ_OFF).toISOString().slice(0, 10);
const dzAt = (day, hh, mm) => Date.parse(`${day}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00Z`) - DZ_OFF;
function calCheck(t, job, jobs, hist, now) { // -> "" ok | reason
  const day = dzDay(t), mins = (t + DZ_OFF) % 86400e3 / 60e3;
  const otd0 = new Date(t + DZ_OFF).getUTCDay() === 5 ? 14 * 60 : 12 * 60; // OTD reel 13:00 Algiers (Fri 15:00, after Jumu'ah) -> protect 12:00-14:00 (Fri 14:00-16:00) Algiers
  if (mins >= otd0 && mins < otd0 + 120) return "otd_window";
  if ((job.notOn || []).includes(day)) return "matchday";
  if (job.type === "sched") {
    const others = [...Object.values(jobs).filter((j) => j.key !== job.key && j.type === "sched").map((j) => j.at), ...hist.filter((h) => h.type === "sched" && h.key !== job.key).map((h) => h.t)];
    if (!hist.some((h) => /-fixtures$/.test(h.key) && dzDay(h.t) === day) && !(now > dzAt(day, 13, 30))) others.push(dzAt(day, 11, 35)); // fixtures reel slot (11:35 Algiers since 2026-10-27 23:00, fixtures.yml 10:25/10:50 UTC)
    if (others.some((x) => Math.abs(x - t) < H3)) return "gap_3h";
  }
  if (job.album) {
    const al = [...Object.values(jobs).filter((j) => j.key !== job.key && j.album).map((j) => j.at), ...hist.filter((h) => h.album && h.key !== job.key).map((h) => h.t)];
    if (al.some((x) => dzDay(x) === day)) return "album_day";
    if (al.filter((x) => Math.abs(x - t) < 7 * 86400e3).length >= 3) return "album_week";
  }
  return "";
}
function calPlace(job, jobs, hist, now) {
  const from = Math.max(job.at, now + 60e3), to = job.latest || job.at;
  let last = "past";
  for (let t = from; t <= to; t += STEP) { const why = calCheck(t, job, jobs, hist, now); if (!why) return { at: t }; last = why; }
  return { why: last };
}
export class SchedDO { // #27 root fix 2026-11-06: alarm() got Cloudflare's alarmInfo OBJECT as "now" -> no job was ever due -> save()
  // re-armed the alarm 1 s later forever (~100k rows written/day = the whole free DO quota). Now: numeric now only, writes only
  // what changed, an idle alarm is never re-armed in the past, and every write is counted (wc:<UTC day>, /dostats, 70% alert).
  constructor(state, env) { this.st = state.storage; this.env = kvSafe(env); this.wcN = 0; this.wcDay = ""; }
  async load() { const jobs = (await this.st.get("jobs")) || {}, hist0 = (await this.st.get("hist")) || [], log = (await this.st.get("log")) || [];
    const S = { jobs, hist: hist0.filter((h) => Date.now() - h.t < 10 * 86400e3), log }; S._snap = schedSnap(S); return S; }
  async wc(n) { const d = new Date().toISOString().slice(0, 10); if (d !== this.wcDay) { this.wcDay = d; this.wcN = (await this.st.get("wc:" + d).catch(() => 0)) || 0; }
    this.wcN += n; if (this.wcN % 25 < n) { try { await this.st.put("wc:" + d, this.wcN); } catch {} } }
  async save(S) {
    const snap = schedSnap(S), was = S._snap || {}, put = {};
    if (snap.jobs !== was.jobs) put.jobs = S.jobs;
    if (snap.hist !== was.hist) put.hist = S.hist.slice(-60);
    if (snap.log !== was.log) put.log = S.log.slice(-40);
    const n = Object.keys(put).length;
    if (n) { await this.st.put(put); S._snap = snap; await this.wc(n); }
    await this.arm(S);
  }
  async arm(S) { // alarm at the next job; a job already past is due NOW (one retry 30 s later at most), never a 1-second loop
    const ats = Object.values(S.jobs).map((j) => +j.at).filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
    const want = ats.length ? Math.max(ats[0], Date.now() + 30e3) : null, cur = this.st.getAlarm ? await this.st.getAlarm() : null;
    if (want === null) { if (cur !== null) { await this.st.deleteAlarm(); await this.wc(1); } return; }
    if (cur === null || Math.abs(cur - want) > 5e3) { await this.st.setAlarm(want); await this.wc(1); }
  }
  async fetch(req) {
    const b = await req.json().catch(() => ({})), now = +b.now || Date.now(), S = await this.load();
    if (b.op === "wc") return Response.json({ ok: true, day: new Date().toISOString().slice(0, 10), writes: this.wcDay === new Date().toISOString().slice(0, 10) ? this.wcN : ((await this.st.get("wc:" + new Date().toISOString().slice(0, 10))) || 0) });
    if (b.op === "list") return Response.json({ ok: true, jobs: Object.values(S.jobs).map((j) => ({ key: j.key, at: new Date(j.at).toISOString(), type: j.type, album: !!j.album, kind: j.payload && j.payload.kind })), hist: S.hist.map((h) => ({ ...h, t: new Date(h.t).toISOString() })), log: S.log.slice(-15) });
    if (b.op === "posted") { if (!S.hist.some((h) => h.key === b.key)) S.hist.push({ key: b.key, t: +b.t || now, type: b.type || "sched", album: !!b.album }); await this.save(S); return Response.json({ ok: true }); }
    if (b.op === "cancel") { const had = !!S.jobs[b.key]; delete S.jobs[b.key]; await this.save(S); return Response.json({ ok: had }); }
    if (b.op === "check") { const j = { type: "sched", ...b.job }; return Response.json({ ok: true, ...calPlace(j, S.jobs, S.hist, now) }); } // dry placement
    if (b.op === "add") {
      const j = { type: "sched", ...b.job }; if (!j.key || !j.payload) return Response.json({ ok: false, why: "key/payload" });
      if (S.hist.some((h) => h.key === j.key)) return Response.json({ ok: false, why: "already posted" });
      if (S.jobs[j.key]) return Response.json({ ok: true, dup: true, at: new Date(S.jobs[j.key].at).toISOString() });
      const pl = calPlace(j, S.jobs, S.hist, now);
      if (!pl.at) { S.log.push({ t: now, key: j.key, refused: pl.why }); await this.save(S); return Response.json({ ok: false, why: pl.why }); }
      j.at = pl.at; S.jobs[j.key] = j; S.log.push({ t: now, key: j.key, at: pl.at }); await this.save(S);
      return Response.json({ ok: true, at: new Date(pl.at).toISOString() });
    }
    if (b.op === "fire") { await this.run(now, true); return Response.json({ ok: true, ...(await this.load()).log.slice(-3).pop() }); } // tests / manual
    return Response.json({ ok: false, why: "op" }, { status: 400 });
  }
  async alarm(info) { await this.run(Date.now(), false); } // Cloudflare passes {retryCount, isRetry}: NEVER a timestamp
  async run(now0, once) { // one job at a time; state re-read around every publish (requests may arrive while postItem awaits I/O)
    for (let guard = 0; guard < 6; guard++) {
      const now = guard === 0 ? now0 : Math.max(now0, Date.now()), S = await this.load();
      const j = Object.values(S.jobs).filter((x) => +x.at <= now + 20e3).sort((x, y) => x.at - y.at)[0];
      if (!j) { await this.save(S); return; }
      delete S.jobs[j.key];
      const kind = j.payload.kind || "";
      if (this.env.CAL_OFF === "true" || (j.album && this.env.ALBUM_OFF === "true") || (j.spot && this.env.SPOTLIGHT_OFF === "true")) { S.log.push({ t: now, key: j.key, skip: "switched off" }); await this.save(S); continue; }
      if (now - j.at > 45 * 60e3) { S.log.push({ t: now, key: j.key, skip: "missed by >45 min" }); await this.save(S); continue; } // never stale
      if (j.until && now > j.until) { S.log.push({ t: now, key: j.key, skip: "past its until" }); await this.save(S); continue; }
      const why = calCheck(j.at, j, S.jobs, S.hist, now); // rules at its planned minute (late alarms by seconds must not shift it)
      if (why) { const pl = calPlace({ ...j, at: now + 5 * 60e3 }, S.jobs, S.hist, now); if (pl.at) { j.at = pl.at; S.jobs[j.key] = j; S.log.push({ t: now, key: j.key, moved: why, at: pl.at }); } else S.log.push({ t: now, key: j.key, dropped: why }); await this.save(S); continue; }
      S.hist.push({ key: j.key, t: now, type: j.type, album: !!j.album }); await this.save(S); // mark BEFORE publishing (never twice)
      let r; try { r = await postItem(this.env, { ...j.payload, date: j.key, cal: true }); } catch (e) { r = { status: 599, body: { err: String(e).slice(0, 160) } }; }
      const S2 = await this.load(); S2.log.push({ t: Date.now(), key: j.key, kind, status: r.status, via: r.body && (r.body.via || r.body.err || (r.body.dup && "dup")) }); await this.save(S2);
      if (once) return;
    }
  }
}
function schedSnap(S) { return { jobs: JSON.stringify(S.jobs), hist: JSON.stringify(S.hist.slice(-60)), log: JSON.stringify(S.log.slice(-40)) }; }
async function sdo(env, body) { // fail-soft (#27): a DO quota/storage error answers {ok:false, why:"store_error"}, never a 500
  if (!env.SCHED) return { ok: false, why: "no SchedDO binding" };
  try { const r = await env.SCHED.get(env.SCHED.idFromName("cal")).fetch("https://sched/", { method: "POST", body: JSON.stringify(body) });
    return await r.json(); } catch (e) { return { ok: false, why: "store_error", err: String(e).slice(0, 160) }; }
}

export default {
  async fetch(req, env) {
    env = kvSafe(env);
    const u = new URL(req.url), p = u.pathname;
    if (p === "/") return new Response("ok");
    if (!env.KAHWA_KEY || req.headers.get("x-kahwa-key") !== env.KAHWA_KEY) return J({ err: "forbidden" }, 403);

    if (p === "/config") return J({ cloud: env.CLD_CLOUD, preset: env.CLD_PRESET, date: today() });

    if (p === "/status") {
      const d = u.searchParams.get("date") || today();
      const m = u.searchParams.get("m");
      const cv = await claimGet(env, "item:" + d);
      return J({ date: d, posted: (await env.KV.get("posted:" + d)) || cv, claim: cv, story_claim: await claimGet(env, "story:" + d), skipped: await env.KV.get("skip:" + d), story: await env.KV.get("story:" + d),
        tts_today: +(await env.KV.get("tts:" + today()) || 0), tts_model: m ? +(await env.KV.get(`tts:${today()}:${m}`) || 0) : undefined,
        last: JSON.parse((await env.KV.get("last:" + d)) || "null") });
    }

    if (p === "/claim" && req.method === "POST") { // shared atomic claim store for sandbox scripts (kahwa_publish.py): {op: claim|get|set|del, k, ttl, v}
      const b = await req.json().catch(() => ({}));
      if (!/^[\w:.\-|]{1,200}$/.test(String(b.k || "")) || !["claim", "get", "set", "del"].includes(b.op)) return J({ err: "op/k" }, 400);
      if (!env.CLAIM) return J({ err: "no claim store" }, 503);
      return J(await cdo(env, { op: b.op, k: b.k, ttl: b.ttl, v: b.v }));
    }

    if (p === "/skip" && req.method === "POST") { // a bulletin run decided "no post for this slot" -> fallbacks (watchdog, Hark) stop
      const b = await req.json().catch(() => ({})); const d = b.date || today();
      if (!KEY_RE.test(d)) return J({ err: "date" }, 400);
      await env.KV.put("skip:" + d, String(b.reason || "skip").slice(0, 200), { expirationTtl: 604800 });
      return J({ ok: true, date: d });
    }

    if (p === "/gemini" && req.method === "POST") { // body = Gemini generateContent JSON; ?m=model
      const m = u.searchParams.get("m") || "";
      if (!/^gemini-[a-z0-9.\-]+$/.test(m)) return J({ err: "bad model" }, 400);
      if (/tts/.test(m)) { // per-model daily cap (free tier = 10 req/day/model; 3 videos/day use 3)
        const k = `tts:${today()}:${m}`, n = +(await env.KV.get(k) || 0);
        if (n >= +(env.TTS_DAILY || 8)) return J({ err: "tts daily cap reached in gateway for " + m }, 429);
        await env.KV.put(k, String(n + 1), { expirationTtl: 172800 });
        const kt = "tts:" + today(); await env.KV.put(kt, String(+(await env.KV.get(kt) || 0) + 1), { expirationTtl: 172800 });
      }
      const r = await env.VOICE.fetch(`https://voice/raw?t=${env.VOICE_TOKEN}&m=${m}`, {
        method: "POST", headers: { "content-type": "application/json", "user-agent": "curl/8" }, body: await req.text(),
      });
      return new Response(r.body, { status: r.status, headers: { "content-type": "application/json" } });
    }

    if (p === "/post" && req.method === "POST") { const r = await postItem(env, await req.json()); return J(r.body, r.status); }
    if (p === "/calstate") { // daily calendar v1: small JSON state for the GitHub calendar job (round baselines, first-seen, posted)
      if (req.method === "POST") { const b = await req.json().catch(() => ({})); if (!/^cal:[a-z0-9]{1,20}$/.test(String(b.k || ""))) return J({ err: "k" }, 400);
        await env.KV.put("calst:" + b.k, JSON.stringify(b.v || {}).slice(0, 24000), { expirationTtl: 400 * 86400 }); return J({ ok: true }); }
      const k = u.searchParams.get("k") || ""; if (!/^cal:[a-z0-9]{1,20}$/.test(k)) return J({ err: "k" }, 400);
      return J({ k, v: JSON.parse((await env.KV.get("calst:" + k)) || "null") });
    }
    if (p === "/dostats") { // #27: DO rows written today (self-counted) for the 70 % alert in kahwa-watchdog / publish-health
      const sc = await sdo(env, { op: "wc" }); let q = null; try { q = await goal(env, "/dostats"); } catch {}
      const total = (+sc.writes || 0) + (+(q && q.writes) || 0);
      return J({ day: today(), sched: sc.writes ?? null, goalbot: q ? q.writes ?? null : null, total, limit: 100000, pct: Math.round(total / 1000) }); }
    if (p === "/wdhb") { // dead-man: kahwa-watchdog heartbeat (its last run) for publish-health on GitHub
      let st = null; try { st = JSON.parse((await G(env).get("wd:state")) || "null"); } catch {}
      return J({ last: st && st.last ? st.last.at : null, hb: st ? st.hb || null : null }); }
    if (p === "/sched") { // daily calendar v1: scheduled posts (album 14:30 / eve 19:30 / spotlight T-3h), rules enforced in SchedDO
      const b = req.method === "POST" ? await req.json().catch(() => ({})) : { op: "list" };
      if (b.op === "add" && b.job && b.job.payload) { const pk = b.job.payload.date || ""; if (!KEY_RE.test(pk)) return J({ ok: false, why: "bad key" }, 400);