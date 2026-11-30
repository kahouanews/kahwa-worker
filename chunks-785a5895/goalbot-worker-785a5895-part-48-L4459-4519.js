              const j = await up.json().catch(() => ({})); keys.push(j?.attachment?.mediaKey); out["upload" + keys.length] = up.status; }
            const r = await fetch("https://shapelessai.com/api/posts", { method: "POST", headers: { ...A, "content-type": "application/json" }, signal: T(30000), body: JSON.stringify({ connectionId: env.SHAPELESS_CONN || "1bdd42a2-94c7-495d-879f-1d15d4355de8", postText: "اختبار ألبوم غير منشور (2027) يلغى فورا", mediaKeys: keys, scheduledAt: new Date(Date.UTC(2027, 5, 1, 10)).toISOString() }) });
            const d = await r.json().catch(() => ({})); out.create = r.status; out.status = d.status; out.media = (d.mediaKeys || d.media || d.attachments || []).length; out.raw = JSON.stringify(d).slice(0, 400);
            if (d.id) { const x = await fetch("https://shapelessai.com/api/posts/" + d.id, { method: "DELETE", headers: A, signal: T(15000) }); out.cancel = x.status; }
          } catch (e) { out.err = String(e).slice(0, 200); }
          return Response.json(out);
        }
        if (pt === "sched") {
          const out = {}, T = (ms) => AbortSignal.timeout(ms), txt = "اختبار غير منشور (2027) يلغى فورا";
          try { const A = { authorization: "Bearer " + env.SHAPELESS_KEY.trim(), "content-type": "application/json" };
            const r = await fetch("https://shapelessai.com/api/posts", { method: "POST", headers: A, signal: T(30000), body: JSON.stringify({ connectionId: env.SHAPELESS_CONN || "1bdd42a2-94c7-495d-879f-1d15d4355de8", postText: txt, scheduledAt: "2027-06-01T10:00:00Z" }) });
            const d = await r.json().catch(() => ({})); out.shapeless = { create: r.status, status: d.status, err: d.error || null };
            if (d.id) { const x = await fetch("https://shapelessai.com/api/posts/" + d.id, { method: "DELETE", headers: A, signal: T(15000) }); out.shapeless.cancel = x.status; const g = await fetch("https://shapelessai.com/api/posts/" + d.id, { headers: A, signal: T(15000) }); out.shapeless.after = g.status + " " + ((await g.json().catch(() => ({})))?.status || ""); }
          } catch (e) { out.shapeless = { err: String(e).slice(0, 200) }; }
          try { const A = { authorization: "Bearer " + env.HERMOSO_KEY.trim(), "content-type": "application/json" };
            const r = await fetch("https://app.hermoso.ai/v1/posts", { method: "POST", headers: A, signal: T(30000), body: JSON.stringify({ channels: ["facebook"], caption: txt, scheduled_at: "2027-06-01T10:00:00Z", visibility: "draft", targets: { pageId: env.HERMOSO_PAGE || "1376897938841799" } }) });
            const d = await r.json().catch(() => ({})); out.hermoso = { create: r.status, status: d.status, pageId: d?.targets?.pageId, err: d.error || null };
            if (d.id) { const x = await fetch("https://app.hermoso.ai/v1/posts/" + d.id, { method: "DELETE", headers: A, signal: T(15000) }); out.hermoso.cancel = x.status + " " + JSON.stringify(await x.json().catch(() => ({}))).slice(0, 80); }
          } catch (e) { out.hermoso = { err: String(e).slice(0, 200) }; }
          return Response.json(out);
        }
      }
    }
    if (new URL(req.url).searchParams.get("feedplan") === "1") return Response.json(await fpReport(env)); // feed plan shadow report (read-only)
    if (new URL(req.url).searchParams.get("bstat") === "1") return Response.json({ on: env.BUFFER_ON, today: await env.STATE.get("bday:" + new Date().toISOString().slice(0, 10)), lastOk: await env.STATE.get("bok"), lastErr: JSON.parse((await env.STATE.get("berr")) || "null"), skipToday: await env.STATE.get("bskip") });
    if (new URL(req.url).searchParams.get("zstat") === "1") return Response.json({ on: env.ZERNIO_ON, hasKey: !!env.ZERNIO_KEY, today: await env.STATE.get("zday:" + new Date().toISOString().slice(0, 10)), lastOk: JSON.parse((await env.STATE.get("zok")) || "null"), lastErr: JSON.parse((await env.STATE.get("zerr")) || "null"), skip: await env.STATE.get("zskip"), livePostWired: FO_LIVE_POST_WIRED && env.FAILOVER_SHADOW === "false" && env.ENABLED === "true" }); // failover indicator: true only when the live-post path is armed AND publishing is on
    if (new URL(req.url).searchParams.get("wstat") === "1") return Response.json({ on: env.WOOP_ON, hasKey: !!env.WOOP_KEY, lastOk: JSON.parse((await env.STATE.get("wok")) || "null"), lastErr: JSON.parse((await env.STATE.get("werr")) || "null"), skip: await env.STATE.get("wskip") });
    if (new URL(req.url).searchParams.get("ztest") === "2") { // non-public create test: schedule a Zernio story for 2027, read it back, delete it (X-Kahwa-Key)
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const H = { "content-type": "application/json", authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" };
      const r = await fetch("https://zernio.com/api/v1/posts", { method: "POST", headers: H, body: JSON.stringify({ content: "TEST worker (scheduled 2027, deleted)", mediaItems: [{ type: "image", url: "https://res.cloudinary.com/rilfrzt6/image/upload/v1793057095/kahwa_br/qorfqtjbxomjkxl3dvsl.jpg" }], platforms: [{ platform: "facebook", accountId: env.ZERNIO_ACCOUNT, platformSpecificData: { contentType: "story" } }], scheduledFor: "2027-06-01T10:00:00Z" }) });
      const d = await r.json().catch(() => ({})); const id = d?.post?._id;
      const del = id ? (await fetch("https://zernio.com/api/v1/posts/" + id, { method: "DELETE", headers: H })).status : null;
      return Response.json({ create: r.status, status: d?.post?.status, id, delete: del });
    }
    if (new URL(req.url).searchParams.get("ztest") === "1") { if (!env.ZERNIO_KEY) return Response.json({ err: "no ZERNIO_KEY" }); const r = await fetch("https://zernio.com/api/v1/accounts", { headers: { authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" } }); const d = await r.json().catch(() => null); return Response.json({ status: r.status, accounts: (d?.accounts || []).map((a) => ({ id: a._id, platform: a.platform, name: a.username, active: a.isActive })) }); }
    if (new URL(req.url).searchParams.get("btest") === "1") { if (!env.BUFFER_KEY) return Response.json({ err: "no BUFFER_KEY" }); const r = await fetch("https://api.buffer.com", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: "query { account { id email organizations { id name } } }" }) }); return Response.json({ status: r.status, len: env.BUFFER_KEY.length, body: await r.json().catch(() => null) }); }
    const tq = new URL(req.url).searchParams.get("tr"); if (tq) return Response.json({ q: tq, team: tr(tq), player: pl(tq) }); // dictionary view only (no MT)
    if (new URL(req.url).searchParams.get("review") === "1") return Response.json({ names: JSON.parse((await env.STATE.get("rev:names")) || "[]"), guard: JSON.parse((await env.STATE.get("guard:log")) || "[]") });
    const nq = new URL(req.url).searchParams.get("name"); // full resolution test (X-Kahwa-Key): ?name=X&kind=P|T&team=Y&nocache=1
    if (nq) { if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const q = new URL(req.url).searchParams, kind = q.get("kind") === "T" ? "T" : "P", tn = kind + nq + (kind === "P" ? "@@" + (q.get("team") || "") : "");
      const r = await resolveNames([tn], q.get("nocache") === "1" ? { STATE: { get: async () => null, put: async () => {} } , VOICE: env.VOICE, VOICE_TOKEN: env.VOICE_TOKEN } : env);
      return Response.json({ q: nq, kind, a: r.got[tn], how: r.how[tn] }); }
    const job = new URL(req.url).searchParams.get("job");
    if (job === "table2") { const q = new URL(req.url).searchParams; return Response.json(await table2Tick(env, { dry: true, force: true, lg: q.get("lg") || "eng.1", kind: q.get("kind") || "round" })); }
    if (job) { const f = { fixtures: fixturesRun, lineup: lineupRun, kickoff: (e) => kickoffTick(e, true), standings: (e) => standingsRun(e, true, true), scorers: async (e) => { const o = [], lg = new URL(req.url).searchParams.get("lg"); for (const L of ESPN_LG.filter((x) => LG_LOGO[x.k] && (!lg || x.k === lg))) await scorersCard(e, L, true, o); return o; }, otd: onThisDayRun, cup: (e, d) => cupRun(e, d, new URL(req.url).searchParams.get("lg")), bracket: (e, d) => bracketRun(e, d, new URL(req.url).searchParams.get("lg"), +new URL(req.url).searchParams.get("y") || null) }[job]; if (f) return Response.json(await f(env, true)); }
    if (new URL(req.url).searchParams.get("yt") === "1") return Response.json(await ytRun(env, true));
    const dry = new URL(req.url).searchParams.get("dry") === "1";
    if (dry) { const out = await run(env, true); const ko = await kickoffTick(env, true); const fo = await foEvaluate(env, true); return Response.json({ out, kickoff: ko, failover: fo }); } // dry-run shows the kickoff detector + failover liveness check (read-only)
    return Response.json(await run(env, dry));
  },
};
const fetchMain = GOALBOT._fetchMain; delete GOALBOT._fetchMain;
GOALBOT.fetch = async (req, env0, ctx0) => { try { return await fetchMain(req, env0); } finally { try { if (ctx0 && ctx0.waitUntil) ctx0.waitUntil(kvFlush(env0)); } catch {} } }; // KV guard v2: count fetch-path KV ops too
export default GOALBOT;
export const __foTest = { foCheck, foEvaluate, foRecord, foPost }; // test/diagnostic hook (tffh copy only): lets a node harness call the failover detector/poster with a mock env; the Worker runtime uses only the default export

// ===================== AUDIT 2026-10-28 (build_audit2.py) =====================
// (A) TOP / popular teams by TEAM IDENTITY (teamKey + dictionary Arabic name), never by substring.
//     Bug: TOP_RE "Atl[eé]tico" flagged every "Atlético X" (Copa del Rey minnows); popular() substring list ("atletico", "inter", "roma",