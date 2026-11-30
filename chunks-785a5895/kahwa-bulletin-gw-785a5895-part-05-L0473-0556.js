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
        if (await env.KV.get("posted:" + pk)) return J({ ok: false, why: "already posted" }); }
      return J(await sdo(env, b));
    }
    if (p === "/ptest") { // read-only publisher probes (nothing posted)
      const o = {};
      try { const r = await fetch("https://api.buffer.com", { method: "POST", signal: T(10000), headers: { "content-type": "application/json", authorization: "Bearer " + (env.BUFFER_KEY || "").trim() }, body: JSON.stringify({ query: `query { channel(input:{id:"6adf24302f1f5ed648d6e3a0"}) { id isDisconnected isLocked } }` }) }); o.buffer = { http: r.status, body: (await r.text()).slice(0, 200) }; } catch (e) { o.buffer = String(e); }
      try { const r = await fetch("https://zernio.com/api/v1/accounts", { signal: T(10000), headers: { authorization: "Bearer " + (env.ZERNIO_KEY || "").trim(), "user-agent": "kahwa-bulletin-gw" } }); const j = await r.json().catch(() => ({})); o.zernio = { http: r.status, n: (j.accounts || []).length, fb: (j.accounts || []).filter((a) => a.platform === "facebook").map((a) => ({ id: a._id, active: a.isActive, st: a.platformStatus })) }; } catch (e) { o.zernio = String(e); }
      try { const r = await fetch(`https://api.woopsocial.com/v1/social-accounts?projectId=188444136934735872`, { signal: T(10000), headers: { authorization: "Bearer " + (env.WOOP_KEY || "").trim(), "user-agent": "kahwa-bulletin-gw" } }); o.woop = { http: r.status, body: (await r.text()).slice(0, 160) }; } catch (e) { o.woop = String(e); }
      try { o.quota = await goal(env, "/quota"); } catch (e) { o.quota = String(e); }
      o.gs = { bskip: await G(env).get("bskip"), zskip: await G(env).get("zskip") };
      return J(o);
    }
    return J({ err: "not found" }, 404);
  },
};
