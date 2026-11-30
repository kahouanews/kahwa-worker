    const t = d?.error?.type || "", c = d?.error?.code || "";
    if (r.status === 429) await skip("429", parseInt(r.headers.get("retry-after") || "120") || 120);
    else if (r.status === 402 || t === "insufficient_credits") await skip("402 credits", 86400);
    else if (r.status === 401 || t === "connector_error" || t === "authentication_error") await skip("auth " + (d?.error?.connector || c || r.status), 3600);
    return `${r.status} ${t} ${c} ${String(d?.error?.message || JSON.stringify(d)).slice(0, 220)}`;
  };
  try {
    const body = { channels: ["facebook"], caption: text, targets: { pageId: page } };
    const media = video || image;
    if (media) {
      body.media = [];
      for (const one of video ? [video] : asList(image)) { // album = several images
        const u = await fetch(`${base}/media?url=${encodeURIComponent(one)}`, { method: "POST", headers: { ...A, "idempotency-key": crypto.randomUUID() }, signal: AbortSignal.timeout(90000) });
        const uj = await u.json().catch(() => ({}));
        if (!uj?.url) throw new Error("media " + (await errOf(u, uj)));
        body.media.push({ url: uj.url, type: video ? "video" : "image" });
      }
    }
    hSent = true;
    const r = await fetch(`${base}/posts`, { method: "POST", headers: { ...A, "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    hResp = true;
    const d = await r.json().catch(() => ({}));
    pid = d?.id || null;
    if (!r.ok || !pid) why = await errOf(r, d);
    else {
      let p = d, st = d.status;
      for (let i = 0; i < 6 && !["published", "partially_published", "failed", "indeterminate"].includes(st); i++) {
        await new Promise((res) => setTimeout(res, 5000));
        try { const q = await (await fetch(`${base}/posts/${pid}`, { headers: A, signal: AbortSignal.timeout(10000) })).json(); if (q?.status) { p = q; st = q.status; } } catch {}
      }
      const fr = fbRes(p); RAW_H = p;
      if (fr && fr.ok === true) ok = true;
      else if (st === "published" && !fr) ok = true;
      else if (st === "failed" || (fr && fr.ok === false)) why = "failed " + String(fr?.error || p?.status_detail || "").slice(0, 250);
      else if (st === "indeterminate") { ok = true; why = "assumed (indeterminate)"; } // may have gone out: never risk a duplicate
      else { // still processing/scheduled: cancel if still scheduled, else assume it is going out
        const r3 = await fetch(`${base}/posts/${pid}`, { method: "DELETE", headers: A, signal: AbortSignal.timeout(10000) }).catch(() => null);
        if (r3 && r3.ok) why = "timeout " + st + ", cancelled"; else { ok = true; why = "assumed (still " + st + ")"; }
      }
    }
  } catch (e) { why = why || String(e).slice(0, 300);
    if (hSent && !hResp) { ok = true; why = "assumed (POST sent, no answer): " + why; }
  }
  const dk = "hday:" + new Date().toISOString().slice(0, 10);
  if (pid) await env.STATE.put(dk, String(parseInt((await env.STATE.get(dk)) || "0") + 1), { expirationTtl: 172800 });
  if (!ok) await env.STATE.put("herr", JSON.stringify({ t: new Date().toISOString(), why, pid, type: fbType, cls: classifyFbErr(why), text: text.slice(0, 80) }), { expirationTtl: 1209600 });
  else await env.STATE.put("hok", JSON.stringify({ t: new Date().toISOString(), pid, type: fbType, note: why, raw: JSON.stringify(RAW_H || null).slice(0, 900) }), { expirationTtl: 1209600 });
  return ok ? { ok: true, as: video && fbType === "reel" ? "post" : fbType } : false;
}

// ===== live health of every publisher (read-only; used by GET /health -> kahwa-watchdog) =====
async function pubHealth(env) {
  const T = (ms) => AbortSignal.timeout(ms), out = {};
  const zid = env.ZERNIO_ACCOUNT || "6adfe7ed36dd6c3b8548414a";
  try { if (env.ZERNIO_KEY) { // live Meta token probe (does not disconnect anything)
    const r = await fetch(`https://zernio.com/api/v1/accounts/${zid}/health`, { signal: T(15000), headers: { authorization: "Bearer " + env.ZERNIO_KEY.trim(), "user-agent": "kahwa-goalbot" } });
    const j = await r.json().catch(() => null);
    out.zernioHealth = { http: r.status, status: j?.status, tokenValid: j?.tokenStatus?.valid, needsRefresh: j?.tokenStatus?.needsRefresh, expiresIn: j?.tokenStatus?.expiresIn, canPost: j?.permissions?.canPost, missing: j?.permissions?.missingRequired, issues: (j?.issues || []).slice(0, 4).map((x) => String(x).slice(0, 200)), cls: classifyFbErr((j?.issues || []).join(" ")) };
  } else out.zernioHealth = { err: "no key" }; } catch (e) { out.zernioHealth = { err: String(e).slice(0, 200) }; }
  try { if (env.SHAPELESS_KEY) {
    const r = await fetch("https://shapelessai.com/api/connections", { signal: T(15000), headers: { authorization: "Bearer " + env.SHAPELESS_KEY.trim(), "user-agent": "kahwa-goalbot" } });
    const j = await r.json().catch(() => null);
    const c = (j?.connections || []).find((x) => x.id === (env.SHAPELESS_CONN || "1bdd42a2-94c7-495d-879f-1d15d4355de8"));
    const rc = (Array.isArray(j?.reconnect) ? j.reconnect : []).some((x) => x?.id === c?.id || x?.platform === "facebook_page");
    const notConn = (j?.connect || []).some((x) => x?.platform === "facebook_page");
    out.shapeless = { http: r.status, conn: c ? { status: c.status, handle: c.handle } : null, reconnect: rc || notConn || (c && c.status !== "active"), err: r.ok ? null : JSON.stringify(j).slice(0, 150) };
  } else out.shapeless = { err: "no key" }; } catch (e) { out.shapeless = { err: String(e).slice(0, 200) }; }
  try { if (env.HERMOSO_KEY) {
    const H = { authorization: "Bearer " + env.HERMOSO_KEY.trim(), "user-agent": "kahwa-goalbot" };
    const r = await fetch("https://app.hermoso.ai/v1/channels", { signal: T(15000), headers: H });
    const j = await r.json().catch(() => null);
    const f = (j?.data || []).find((x) => x.id === "facebook");
    out.hermoso = { http: r.status, fb: f ? { connected: f.connected, needs_reconnect: f.needs_reconnect, account: f.account } : null, err: r.ok ? null : JSON.stringify(j).slice(0, 150) };
    if (f?.connected) { // live Meta read through Hermoso's token (read budget, no credits)
      const p = await fetch("https://app.hermoso.ai/v1/tools/list_meta_pages", { method: "POST", signal: T(20000), headers: { ...H, "content-type": "application/json" }, body: "{}" });
      const pj = await p.json().catch(() => null);
      const pages = pj?.data?.pages || [];
      out.hermoso.page = { http: p.status, found: pages.some((x) => x.id === (env.HERMOSO_PAGE || "1376897938841799")), err: p.ok ? null : String(pj?.error?.message || JSON.stringify(pj)).slice(0, 200) };
      out.hermoso.cls = p.ok ? "" : classifyFbErr(out.hermoso.page.err);
    }
  } else out.hermoso = { err: "no key" }; } catch (e) { out.hermoso = { err: String(e).slice(0, 200) }; }
  return out;
}

const COOLING = new Set();
async function coolMark(env, name, why) { // 429 / rate limit -> cool 1 h, doubled per repeat (max 6 h); cleared on the next success
  if (!/\b429\b|rate.?limit|too many requests/i.test(String(why || ""))) return;
  try { const n = Math.min(6, (+(await env.STATE.get("cooln:" + name)) || 0) + 1); COOLING.add(name);
    await env.STATE.put("cool:" + name, String(why).slice(0, 120), { expirationTtl: 3600 * Math.min(6, 2 ** (n - 1)) });
    await env.STATE.put("cooln:" + name, String(n), { expirationTtl: 86400 }); } catch {}
}
async function bufferPost0(env, text, image = "", video = "", fbType = "post") {
  if (env.BUFFER_ON !== "true" || !env.BUFFER_KEY) return false;
  if (await env.STATE.get("bskip")) return false; // Buffer/Facebook daily limit hit today -> straight to Make until 00:00 UTC
  const day = "bday:" + new Date().toISOString().slice(0, 10);
  const n = parseInt((await env.STATE.get(day)) || "0");
  if (n >= parseInt(env.BUFFER_DAILY || "230")) return false; // free API: 250 req/24h
  const assets = video ? [{ video: { url: video } }] : asList(image).map((u) => ({ image: { url: u } })); // album = several images
  const query = `mutation P($i: CreatePostInput!) { createPost(input: $i) { ... on PostActionSuccess { post { id status } } ... on MutationError { message } } }`;
  const input = { text, channelId: env.BUFFER_CHANNEL || "6adf24302f1f5ed648d6e3a0", schedulingType: "automatic", mode: "shareNow", metadata: { facebook: { type: fbType } }, assets };
  let ok = false, why = "", bResp = false;
  try {
    const r = await fetch("https://api.buffer.com", { method: "POST", signal: AbortSignal.timeout(40000), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query, variables: { i: input } }) });
    bResp = true;
    const d = await r.json().catch(() => null);
    const post = d?.data?.createPost?.post;
    ok = !!post && post.status !== "error";
    if (!ok) why = `${r.status} ${JSON.stringify(d?.errors || d?.data?.createPost || d).slice(0, 300)}`;
    if (!ok) await coolMark(env, "buffer", why);
    if (ok && post.id && post.status !== "sent") { // user rule 2026-10-27: any Buffer refusal -> Make. Re-check once: Facebook-side refusals show up as status error a few seconds later
      await new Promise((res) => setTimeout(res, 6000));
      try {
        const r2 = await fetch("https://api.buffer.com", { method: "POST", signal: AbortSignal.timeout(10000), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: `query { post(input:{id:${JSON.stringify(post.id)}}) { status error { message } } }` }) });
        const p2 = (await r2.json().catch(() => null))?.data?.post;
        if (p2 && /error|fail/i.test(p2.status || "")) { ok = false; why = "async " + JSON.stringify(p2.error || p2).slice(0, 300); }
      } catch {}
    }
  } catch (e) { why = String(e).slice(0, 300);
    if (!bResp) { // createPost sent, no answer: look it up (it may be out already)
      try {
        const q = `query { posts(first: 8, input:{organizationId:"6adf23d9fdbdc81be0f3a049", filter:{channelIds:[${JSON.stringify(input.channelId)}]}, sort:[{field: dueAt, direction: desc}]}) { edges { node { id status text createdAt } } } }`;
        const r2 = await fetch("https://api.buffer.com", { method: "POST", signal: AbortSignal.timeout(12000), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: q }) });
        const E = (await r2.json())?.data?.posts?.edges;
        if (!E) throw new Error("no list");
        const hit = E.map((x) => x.node).find((p) => String(p.text || "").trim() === String(text).trim() && Date.now() - Date.parse(p.createdAt || 0) < 900e3);
        if (hit && !/error|fail/i.test(hit.status || "")) { ok = true; why = "found after timeout " + hit.status; }
      } catch { ok = true; why = "assumed (no response, lookup failed): " + why; }
    }
  }
  if (!ok && /maximum number of posts/i.test(why)) { // skip Buffer until next 00:00 UTC
    const nx = new Date(); nx.setUTCHours(24, 0, 0, 0);
    const exp = Math.floor(nx.getTime() / 1000);
    await env.STATE.put("bskip", why.slice(0, 200), exp - Date.now() / 1000 > 70 ? { expiration: exp } : { expirationTtl: 70 });
  }
  await env.STATE.put(day, String(n + 1), { expirationTtl: 172800 });
  if (!ok) await env.STATE.put("berr", JSON.stringify({ t: new Date().toISOString(), why, text: text.slice(0, 80) }), { expirationTtl: 1209600 });
  else await env.STATE.put("bok", new Date().toISOString(), { expirationTtl: 1209600 });
  return ok;
}
// ===== Extras via ESPN public API + Arabic Wikipedia: fixtures, lineups, standings, top scorers, on this day =====
Object.assign(TEAMS, { "Angers": "أنجيه", "Le Mans": "لومان", "Troyes": "تروا", "Lorient": "لوريان", "Lille": "ليل", "Toulouse": "تولوز", "Strasbourg": "ستراسبورغ", "Lens": "لانس", "Nantes": "نانت", "Brest": "بريست", "Metz": "ميتز", "Nice": "نيس", "Lyon": "ليون", "AS Monaco": "موناكو", "Stade Rennais": "رين", "AJ Auxerre": "أوكسير", "Le Havre AC": "لوهافر", "TSG Hoffenheim": "هوفنهايم", "SC Freiburg": "فرايبورغ", "AFC Bournemouth": "بورنموث", "Internazionale": "إنتر ميلان", "Brighton & Hove Albion": "برايتون" });
const ESPN_LG = [
  { k: "alg", ar: "الرابطة المحترفة الأولى", src: "tsdb", dom: 1 }, { k: "caf.champions", ar: "دوري أبطال إفريقيا" }, { k: "caf.confed", ar: "كأس الكونفدرالية الإفريقية" }, { k: "caf.nations_qual", ar: "تصفيات كأس أمم إفريقيا" }, // owner 2026-11-14: lineups for the detailed AFCON-qualifier matches (Algeria-Togo etc.)
  { k: "eng.1", ar: "الدوري الإنجليزي", dom: 1 }, { k: "esp.1", ar: "الدوري الإسباني", dom: 1 }, { k: "ita.1", ar: "الدوري الإيطالي", dom: 1 },
  { k: "ger.1", ar: "الدوري الألماني", dom: 1 }, { k: "fra.1", ar: "الدوري الفرنسي", dom: 1 },
  { k: "uefa.champions", ar: "دوري أبطال أوروبا" }, { k: "uefa.europa", ar: "الدوري الأوروبي" },
];
const DAYS_AR = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const MON_DZ = ["جانفي", "فيفري", "مارس", "أفريل", "ماي", "جوان", "جويلية", "أوت", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const MON_WIKI = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const hhmm = (iso, off) => { const d = new Date(Date.parse(iso) + off * 3600000); return d.toISOString().slice(11, 16); };
const times3 = (iso) => `🕘 الجزائر ${hhmm(iso, 1)} | غرينتش ${hhmm(iso, 0)} | السعودية ${hhmm(iso, 3)}`;
const koDtLine = (d = new Date()) => { const al = new Date(d.getTime() + 3600000); return `${DAYS_AR[al.getUTCDay()]} ${al.getUTCDate()} ${MON_DZ[al.getUTCMonth()]} ${al.getUTCFullYear()}`; };
const popular = (n) => bigTeam(n) || isPopTeam(n); // audit 2026-10-28: was substring list ("atletico" -> Atlético Pinatarense/Tordesillas, "roma" -> Romania, "inter" -> Inter Miami, "paris" -> Paris FC)
const goalsAr = (n) => n === 1 ? "هدف" : n === 2 ? "هدفان" : n <= 10 ? `${n} أهداف` : `${n} هدفًا`;
const TAIL = "#كرة_القدم #كورة #Football #Kahwa_sports"; // legacy tail; tagify() rewrites it to the standard set
// Hashtag rule v2 (user approved 2026-10-28) = tgChoose() in the HASHTAG METHOD v2 block below. The STD_TAGS line is the OLD rule
// (2026-10-27), used only when env TAGS_V2=false.
const STD_TAGS = ["#كرة_القدم", "#football", "#رياضة", "#sport"], BRAND_TAG = "#مع_قهوة_سبور";