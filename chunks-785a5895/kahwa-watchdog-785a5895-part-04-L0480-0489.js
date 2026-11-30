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