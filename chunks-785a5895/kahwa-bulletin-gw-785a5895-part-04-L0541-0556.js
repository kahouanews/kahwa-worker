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
