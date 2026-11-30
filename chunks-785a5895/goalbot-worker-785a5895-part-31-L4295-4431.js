  return { key: it.key, ...(await publishAlbum(env, { key: it.key, images: it.images, message: it.message, story: it.story, storyKind: "table2", tier: "R", dry })) };
}
let SC_CAPTURE = null;
async function scorersCapture(env, lg) { // renders the scorers card without posting -> {image, lead, msg} | null
  const C = T2_COMPS.find((c) => c.lg === lg); if (!C || !LG_LOGO[lg]) return null;
  SC_CAPTURE = {}; try { await scorersCard(env, { k: C.lg, ar: C.ar }, true, []); } catch {} const r = SC_CAPTURE.res || null; SC_CAPTURE = null; return r;
}
// table v2 "round" post replaced by an album (table + scorers); returns true when queued/published
async function t2RoundAlbum(env, C, T, kind, dry, out, why, F, now) {
  const R = await t2Render(env, C, T, kind);
  if (R.err) { out.push({ lg: C.lg, kind, skip: R.err }); return false; }
  let msg = await resolveCheap(t2Caption(C, T, kind), env);
  if (isBanned(msg)) { out.push({ lg: C.lg, skip: "banned" }); return false; }
  const key = `t2r:${C.lg}:${T.n}:${String(T.sig || "").slice(0, 24)}`;
  const item = { key, images: [R.card], message: msg, story: R.story, made: now, due: holdUntil(now), scorersLg: LG_LOGO[C.lg] ? C.lg : "" };
  // mark the table as posted BEFORE publishing (a crash can lose a post, never duplicate it)
  if (!dry) {
    const hist = JSON.parse((await env.STATE.get(`t2hist:${C.lg}`)) || "[]"); hist.unshift({ t: now, sig: T.sig, psig: T.psig, n: T.n, kind, album: 1 });
    await env.STATE.put(`t2hist:${C.lg}`, JSON.stringify(hist.slice(0, 12)), { expirationTtl: 86400 * 300 });
    await env.STATE.put(`t2snap:${C.lg}`, JSON.stringify(Object.fromEntries(T.rows.map((r) => [r.id, r.P]))), { expirationTtl: 86400 * 300 });
  }
  if (item.due || (F && F.fetched > 4) || dry) { // held to 10:30, or no subrequest budget left for scorers + publishing in this tick
    if (!dry) await albQueue(env, item);
    out.push({ lg: C.lg, kind: "round_album", queued: true, due: item.due ? new Date(item.due).toISOString() : "next tick", why, card: R.card, story: R.story, message: msg });
    return true;
  }
  const S = item.scorersLg ? await scorersCapture(env, C.lg) : null;
  if (S) { item.images.push(S.image); item.message = msg.replace("\n\n#", `\n${S.lead}\n\n#`); }
  const res = await publishAlbum(env, { key, images: item.images, message: item.message, story: R.story, storyKind: "table2", tier: "R" });
  out.push({ lg: C.lg, kind: "round_album", why, images: item.images, message: item.message, ...res });
  return true;
}
// lineup published for a match -> its kickoff card is not needed (TOP matches)
const luKey = (a, b) => "luk:" + [a, b].map((x) => teamLookup(x) || teamKey(x).k).sort().join("|");

const GOALBOT = {
  async scheduled(event, env0, ctx0) {
    const env = wrapState(env0), ctx = { waitUntil: (p) => ctx0.waitUntil(Promise.resolve(p).catch(() => null).finally(() => kvFlush(env))) }; // DO state store + KV op counter
    await tagsLoad(env).catch(() => null); // hashtag dictionary v2
    const c = event.cron; NM_BUDGET = 5; CLAIM_CRIT = false; CAF_EMB_ON = env0.CAF_MARKS !== "false"; CAF_FORCE_EMB = env0.CAF_EMBLEM === "true";
    const tU = new Date(event.scheduledTime), mU = tU.getUTCMinutes(), hU = tU.getUTCHours();
    const m5 = mU % 5 === 0; // 2026-11-10: single "* * * * *" trigger (goalbot consolidated move, Option A) — route by wall-clock time, not by cron string; old cron-string checks kept as OR-fallbacks only
    const daily = c === "0 6,9,10 * * *" || (mU === 0 && (hU === 6 || hU === 9 || hU === 10)); // daily first: 06:00 fixtures, 09:00 standings+bracket, 10:00 on-this-day+cxPrep
    ctx.waitUntil(foEvaluate(env).catch(() => null)); // failover liveness check on every tick (tffh copy only; shadow mode logs WOULD POST, armed mode posts via foPost)
    if (c === "0 6 * * *" || (daily && hU === 6)) { ctx.waitUntil(fixturesRun(env)); return; }
    if (c === "0 9 * * *" || (daily && hU === 9)) { ctx.waitUntil(standingsRun(env).then(() => bracketRun(env))); return; }
    if (daily && hU !== 10) return;
    if (c === "0 10 * * *" || daily) { ctx.waitUntil(onThisDayRun(env).then(() => cxPrep(env))); return; } // weekly scorersRun replaced by per-league scorersCard after each round (2026-10-26)
    if ((c === "*/5 * * * *" || m5) && env.TABLE_V2 === "true" && env.TABLE_V2_CRON === "slot" && mU % 15 === 10) { ctx.waitUntil(table2Tick(env).finally(() => fpFlush(env))); return; }
    if ((c === "*/5 * * * *" || m5) && env.CUPS_X !== "false" && mU % 15 === 0) { ctx.waitUntil(cupsTick(env).then((r) => (r.ran ? null : ytRun(env).then(() => lineupRun(env)).then(() => cupRun(env)))).finally(() => fpFlush(env))); return; } // cups automation slot (falls back when idle)
    if (c === "*/5 * * * *" || m5) { ctx.waitUntil(ytRun(env).then(() => lineupRun(env)).then(() => cupRun(env)).finally(() => fpFlush(env))); return; }
    ctx.waitUntil(run(env).catch(() => null).then(() => kickoffTick(env).catch(() => null)).then(() => { CLAIM_CRIT = false; return storyDrain(env); }).catch(() => null)); // per-minute path: feed goals first, then the ESPN kickoff detector (KO_DETECT=false disables it)
  },
  async _fetchMain(req, env0) { // GET /?dry=1 to preview without posting
    const env = wrapState(env0); NM_BUDGET = 5; CLAIM_CRIT = false;
    if (new URL(req.url).pathname === "/tags") { try { return await tagsRoute(req, env); } catch (e) { return Response.json({ ok: false, err: String(e).slice(0, 160) }, { status: 500 }); } }
    await tagsLoad(env).catch(() => null); // hashtag dictionary (KV tags:dict, <= 1 read / 10 min / isolate)
    if (new URL(req.url).pathname === "/dostats") { // #27: QuotaDO rows written today (self-counted); x-kahwa-key = QUOTA_KEY
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      try { return Response.json(await quotaDO(env0, { op: "wc" })); } catch (e) { return Response.json({ ok: false, err: String(e).slice(0, 120), writes: null }); }
    }
    if (new URL(req.url).pathname === "/kvthr") { // KV guard v2: POST {src, ops:{r,w,d,l,err,limitHit}, lvl?, why?} (x-kahwa-key = QUOTA_KEY)
      if (!env.QUOTA_KEY || (req.headers.get("x-kahwa-key") || new URL(req.url).searchParams.get("k")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const b = req.method === "POST" ? await req.json().catch(() => ({})) : {};
      try { return Response.json(await quotaDO(env0, { op: "kc_stats", src: b.src, ext: b.ops, lvl: b.lvl, why: b.why })); } catch (e) { return Response.json({ ok: false, err: String(e).slice(0, 120) }, { status: 500 }); }
    } CAF_EMB_ON = env0.CAF_MARKS !== "false"; CAF_FORCE_EMB = env0.CAF_EMBLEM === "true";
    if (new URL(req.url).pathname === "/quota") { // daily quota gate API (X-Kahwa-Key = secret QUOTA_KEY)
      const u = new URL(req.url), q = u.searchParams;
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const prefix = q.get("test") === "1" ? "qtest:" : "q24:", max = parseInt(q.get("max") || "") || QUOTA_MAX;
      const kind = q.get("kind"), op = q.get("op") || (req.method === "POST" ? "reserve" : "status");
      if (op === "status" || !kind) return Response.json({ ok: true, story: await quotaStatus(env, "story", prefix, max), reel: await quotaStatus(env, "reel", prefix, max), lastSkip: JSON.parse((await env.STATE.get(prefix === "q24:" ? "qskip" : "qskip_test")) || "null"), test: prefix === "qtest:" });
      if (!QUOTA_KINDS.includes(kind) || req.method !== "POST") return Response.json({ ok: false, err: "kind must be story|reel, POST" }, { status: 400 });
      if (op === "reserve") return Response.json(await quotaReserve(env, kind, prefix, max, q.get("note") || ""));
      if (op === "release") return Response.json(await quotaRelease(env, kind, q.get("ts"), prefix));
      if (op === "clear") return Response.json(await quotaDO(env, { op: "clear", kind, prefix }));
      if (op === "seed") return Response.json(await quotaDO(env, { op: "seed", kind, prefix, list: await req.json().catch(() => []) })); // body: [ms timestamps] already published
      return Response.json({ ok: false, err: "op?" }, { status: 400 });
    }
    if (new URL(req.url).pathname === "/album" && req.method === "POST") { // daily calendar v1: one multi-image post (gateway albums / spotlight)
      if (!env.QUOTA_KEY || req.headers.get("x-kahwa-key") !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      if (env.CAL_ALBUM === "false") return Response.json({ via: "off" });
      const b = await req.json().catch(() => ({}));
      if (env.ENABLED2 !== "true" && !b.dry) return Response.json({ via: "disabled" });
      { const r = await publishAlbum(env, b); try { await fpFlush(env); } catch {} return Response.json(r); } }
    if (new URL(req.url).pathname === "/cal") { const q = new URL(req.url).searchParams; // daily feed counter shared with the gateway
      if (!env.QUOTA_KEY || (q.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const k = "pday:" + new Date().toISOString().slice(0, 10), n = parseInt((await env.STATE.get(k)) || "0");
      if (q.get("op") === "count" && req.method === "POST") { await env.STATE.put(k, String(n + 1), { expirationTtl: 172800 }); return Response.json({ ok: true, n: n + 1 }); }
      if (q.get("op") === "cap") return Response.json({ ok: capAllowed(env, q.get("tier") || "R", n, false), n });
      return Response.json({ n, albq: JSON.parse((await env.STATE.get("albq")) || "[]").map((x) => ({ key: x.key, due: x.due ? new Date(x.due).toISOString() : 0 })), alblast: JSON.parse((await env.STATE.get("alblast")) || "null") }); }
    if (new URL(req.url).pathname === "/storyplan") { const q = new URL(req.url).searchParams; // central story plan for sandbox/Hark scripts
      if (!env.QUOTA_KEY || (q.get("k") || req.headers.get("x-kahwa-key")) !== env.QUOTA_KEY.trim()) return new Response("no", { status: 403 });
      const op = q.get("op") || (req.method === "POST" ? "check" : "status");
      if (op === "status") return Response.json(await spDO(env, { op: "sp_status" }));
      if (req.method !== "POST") return Response.json({ ok: false, err: "POST" }, { status: 400 });
      const b = await req.json().catch(() => ({}));
      if (op === "check") { if (env.STORY_PLAN === "false") return Response.json({ ok: true, plan: "off" }); const key = b.key || (b.item && (b.item.story || b.item.card) ? "c" + t2hash(b.item.story || b.item.card) : "");
        return Response.json({ ...(await spDO(env, { op: "sp_check", kind: b.kind || "bdor", prio: b.prio, key, until: b.until, big: b.big, item: b.item, noqueue: b.noqueue })), key }); }
      if (op === "release") return Response.json(await spDO(env, { op: "sp_release", key: b.key, dropKey: !!b.dropKey }));
      if (op === "big") return Response.json(await spDO(env, { op: "sp_big" }));
      if (op === "drain") return Response.json(await storyDrain(env));
      return Response.json({ ok: false, err: "op?" }, { status: 400 }); }
    if (new URL(req.url).pathname === "/table2") { const q = new URL(req.url).searchParams;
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