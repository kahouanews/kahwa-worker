      if (!env.QUOTA_KEY || (q.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      if (env.TABLE_V2 !== "true" && q.get("dry") !== "1") return Response.json({ off: true });
      return Response.json(await table2Tick(env, { dry: q.get("dry") === "1" })); }
    if (new URL(req.url).pathname === "/cups") { const q = new URL(req.url).searchParams; // cups automation tick (X-Kahwa-Key or k=QUOTA_KEY); dry=1 never posts
      if (!env.QUOTA_KEY || (q.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      if (q.get("act") === "1") return Response.json(await cxActive(env, Date.now()));
      return Response.json(await cupsTick(env, { dry: q.get("dry") !== "0", only: q.get("id") || null, force: true, now: +q.get("now") || 0 })); }
    if (new URL(req.url).pathname === "/ranking") { // FIFA ranking post (owner 2026-11-15): daily cron-job.org GET ?t=BULLETIN_TOKEN ; dry=1 builds without posting; check=1 reports current vs stored
      const q = new URL(req.url).searchParams;
      if (!env.BULLETIN_TOKEN || q.get("t") !== env.BULLETIN_TOKEN) return new Response("no", { status: 403 });
      if (q.get("check") === "1") { const d = await fifaRankingFetch(env); if (d.err) return Response.json({ ok: false, err: d.err }); const last = JSON.parse((await env.STATE.get("ranking:last")) || "null"); return Response.json({ ok: true, current: d.updated, next: d.next, stored: last, dup: !!(last && last.updated === d.updated.iso), top1: d.rows[0], alg: d.alg, src: d.via, card: rankingCardUrl(d.rows, d.updated) }); }
      if (q.get("seed") === "1") return Response.json(await rankingSeed(env)); // one-time deploy step: seed ranking:last with the current official release (7 Oct) so the first cron run does not re-post it
      return Response.json(await rankingTick(env, { dry: q.get("dry") === "1" }));
    }
    if (new URL(req.url).pathname === "/bulletin" && req.method === "POST") { // daily video bulletin from GitHub Actions
      if (!env.BULLETIN_TOKEN || new URL(req.url).searchParams.get("t") !== env.BULLETIN_TOKEN) return new Response("no", { status: 403 });
      const b = await req.json(); const key = "bul:" + (b.date || new Date().toISOString().slice(0, 10));
      if (b.check) return Response.json({ dup: !!(await env.STATE.get(key)) });
      if (await env.STATE.get(key)) return Response.json({ dup: true, via: await env.STATE.get(key) });
      let via = "";
      b.message = tagify(b.message || "", [], "reel"); // video bulletin = reel: <= 3 tags (hashtag method v2)
      if (!b.dry) {
        const bp = await bufferPost(env, b.message, "", b.video);
        if (bp === true) via = "buffer"; // any chain provider published (Buffer/Zernio/WoopSocial/ShapelessAI/Hermoso); exact one in "provider"
        else if (bp) via = String(bp); // guard_block / quota_skip: nothing went out, not recorded as posted, no Make fallback
        else { const r = await fetch(env.MAKE_VIDEO, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ video: b.video, title: b.title, message: b.message }) }); via = r.ok ? "make" : "fail:" + r.status; }
        if (via === "buffer" || via === "make") await env.STATE.put(key, via, { expirationTtl: 864000 });
      } else via = "dry";
      return Response.json({ via, provider: via === "buffer" ? LAST_VIA : via, berr: JSON.parse((await env.STATE.get("berr")) || "null") });
    }
    const im = new URL(req.url).pathname.match(/^\/img\/(goal|ft|ko|var|pen)\.jpg$/);
    if (im) {
      const buf = await env.STATE.get("img:" + im[1], "arrayBuffer");
      return buf ? new Response(buf, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=86400" } }) : new Response("no", { status: 404 });
    }
    if (new URL(req.url).pathname === "/health") { // 2026-10-27 forever: read-only publisher + state report for kahwa-watchdog (k=QUOTA_KEY)
      const q = new URL(req.url).searchParams;
      if (!env.QUOTA_KEY || (q.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const T = (ms) => AbortSignal.timeout(ms), out = { t: new Date().toISOString() }, d = new Date().toISOString().slice(0, 10), mo = d.slice(0, 7);
      const J = async (k) => { try { return JSON.parse((await env.STATE.get(k)) || "null"); } catch { return await env.STATE.get(k); } };
      out.kv = { bok: await env.STATE.get("bok"), zok: await J("zok"), wok: await J("wok"), berr: await J("berr"), zerr: await J("zerr"), werr: await J("werr"), bskip: await env.STATE.get("bskip"), zskip: await env.STATE.get("zskip"), wskip: await env.STATE.get("wskip"), pday: await env.STATE.get("pday:" + d), bday: await env.STATE.get("bday:" + d), zday: await env.STATE.get("zday:" + d), count: await env.STATE.get("count:" + mo), count2: await env.STATE.get("count2:" + mo), guard: (await env.STATE.get("guard:log") || "").slice(0, 300), sok: await J("sok"), serr: await J("serr"), hok: await J("hok"), herr: await J("herr"), sskip: await env.STATE.get("sskip"), hskip: await env.STATE.get("hskip"), sday: await env.STATE.get("sday:" + d), hday: await env.STATE.get("hday:" + d) };
      try { if (env.BUFFER_KEY) { const r = await fetch("https://api.buffer.com", { method: "POST", signal: T(10000), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: `query { channel(input:{id:${JSON.stringify(env.BUFFER_CHANNEL || "6adf24302f1f5ed648d6e3a0")}}) { id isDisconnected isLocked } }` }) }); const j = await r.json().catch(() => null); out.buffer = { http: r.status, ch: j?.data?.channel || null, err: j?.errors ? JSON.stringify(j.errors).slice(0, 200) : null }; } else out.buffer = { err: "no key" }; } catch (e) { out.buffer = { err: String(e).slice(0, 200) }; }
      try { if (env.ZERNIO_KEY) { const r = await fetch("https://zernio.com/api/v1/accounts", { signal: T(10000), headers: { authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" } }); const j = await r.json().catch(() => null); const a = (j?.accounts || []).find((x) => x._id === (env.ZERNIO_ACCOUNT || "6adfe7ed36dd6c3b8548414a")); out.zernio = { http: r.status, acct: a ? { isActive: a.isActive, enabled: a.enabled, needsReconnection: a.needsReconnection, platformStatus: a.platformStatus, reason: a.platformStatusReason, tokenExpiresAt: a.tokenExpiresAt, rateLimitedUntil: a.rateLimitedUntil } : null }; } else out.zernio = { err: "no key" }; } catch (e) { out.zernio = { err: String(e).slice(0, 200) }; }
      try { if (env.WOOP_KEY) { const r = await fetch(`https://api.woopsocial.com/v1/social-accounts?projectId=${env.WOOP_PROJECT || "188444136934735872"}`, { signal: T(10000), headers: { authorization: "Bearer " + env.WOOP_KEY.trim(), "user-agent": "kahwa-goalbot" } }); const j = await r.json().catch(() => null); const a = (Array.isArray(j) ? j : j?.data || []).find((x) => x.id === (env.WOOP_ACCOUNT || "188444449943060480")); out.woop = { http: r.status, acct: a ? { status: a.status } : null }; } else out.woop = { err: "no key" }; } catch (e) { out.woop = { err: String(e).slice(0, 200) }; }
      try { Object.assign(out, await pubHealth(env)); } catch (e) { out.pubHealthErr = String(e).slice(0, 200); }
      out.kvUsage = await kvUsage(env); // self-measured KV ops today + watchdog ext + gateway reserve, pct per op type, throttle level (watchdog: alert 70 %)
      out.chain = { order: "buffer>zernio>woop>hermoso>shapeless>make", story: "zernio>buffer", on: { buffer: env.BUFFER_ON, zernio: env.ZERNIO_ON, woop: env.WOOP_ON, shapeless: env.SHAPELESS_ON, hermoso: env.HERMOSO_ON }, keys: { buffer: !!env.BUFFER_KEY, zernio: !!env.ZERNIO_KEY, woop: !!env.WOOP_KEY, shapeless: !!env.SHAPELESS_KEY, hermoso: !!env.HERMOSO_KEY } };
      return Response.json(out);
    }
    if (new URL(req.url).searchParams.get("sstat") === "1") return Response.json({ on: env.SHAPELESS_ON, hasKey: !!env.SHAPELESS_KEY, today: await env.STATE.get("sday:" + new Date().toISOString().slice(0, 10)), cap: env.SHAPELESS_DAILY || "10", lastOk: JSON.parse((await env.STATE.get("sok")) || "null"), lastErr: JSON.parse((await env.STATE.get("serr")) || "null"), skip: await env.STATE.get("sskip") });
    if (new URL(req.url).searchParams.get("hstat") === "1") return Response.json({ on: env.HERMOSO_ON, hasKey: !!env.HERMOSO_KEY, today: await env.STATE.get("hday:" + new Date().toISOString().slice(0, 10)), lastOk: JSON.parse((await env.STATE.get("hok")) || "null"), lastErr: JSON.parse((await env.STATE.get("herr")) || "null"), skip: await env.STATE.get("hskip") });
    { const pt = new URL(req.url).searchParams.get("ptest"); // publisher key tests (X-Kahwa-Key). ptest=read: read-only probes; ptest=sched: schedule a 2027 post on ShapelessAI + a 2027 DRAFT on Hermoso, read back, cancel (nothing public)
      if (pt) {
        if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
        if (pt === "read") return Response.json(await pubHealth(env));
        if (pt === "album") { // ShapelessAI multi-image check: upload 2 images, schedule a 2027 post, read back, cancel (nothing public)
          const out = {}, T = (ms) => AbortSignal.timeout(ms), A = { authorization: "Bearer " + env.SHAPELESS_KEY.trim() };
          try { const keys = [];
            for (const u of ["https://res.cloudinary.com/rilfrzt6/image/upload/v1793137639/kahwa_br/cch87v4pphilcvgj4fly.jpg", "https://res.cloudinary.com/rilfrzt6/image/upload/v1793137641/kahwa_br/ailqxoph34oxdpqf2asf.jpg"]) {
              const m = await fetch(u); const up = await fetch(`https://shapelessai.com/api/studio/attachments/albumtest-${Date.now().toString(36)}-${keys.length}.jpg`, { method: "PUT", headers: { ...A, "content-type": "image/jpeg" }, body: await m.arrayBuffer(), signal: T(60000) });