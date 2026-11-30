    let win = null; if (sm && t1 && t2 && !/winner|loser|tbd/i.test(t1 + t2)) { if (+sm[1] !== +sm[2]) win = +sm[1] > +sm[2] ? "h" : "a"; else if (pm && +pm[1] !== +pm[2]) win = +pm[1] > +pm[2] ? "h" : "a"; }
    out.push({ sec, ko, t1, t2, s1: sm ? +sm[1] : null, s2: sm ? +sm[2] : null, p1: pm ? +pm[1] : null, p2: pm ? +pm[2] : null, win, id: "w" + t2hash(sec + t1 + t2 + (P.date || "")) });
  }
  await env.STATE.put(ck, JSON.stringify(out), { expirationTtl: ttl });
  return out;
}
async function cxRoundTies(env, C, now) { // -> {slug: [{id, W, L, wl, ll, sc, ko}]} for the competition's tracked rounds (accumulated in KV)
  if (C.src === "wiki") {
    const B = await cxWikiBoxes(env, C.page); if (!B) return null;
    const R = {}; for (const b of B) { if (!C.secs[b.sec] || !b.win) continue; const h = b.win === "h";
      (R[b.sec] = R[b.sec] || []).push({ id: b.id, W: h ? b.t1 : b.t2, L: h ? b.t2 : b.t1, wid: "", lid: "", wl: "", ll: "", sc: `${h ? b.s1 : b.s2}-${h ? b.s2 : b.s1}${b.p1 != null ? `، ترجيح ${Math.max(b.p1, b.p2)}-${Math.min(b.p1, b.p2)}` : ""}`, ko: b.ko }); }
    return R;
  }
  const key = "cxr:" + C.id, acc = JSON.parse((await env.STATE.get(key)) || "{}"); let dirty = false;
  const days = [ymd(new Date(now - 86400000)), ymd(new Date(now))];
  if (!acc._bf) { for (let d = 2; d <= 4; d++) days.unshift(ymd(new Date(now - d * 86400000))); acc._bf = 1; dirty = true; } // one-time backfill
  for (const day of days) for (const e of await cupDay(env, C.lg, day)) {
    if (!C.slugs[e.slug] || !e.win) continue; const list = (acc[e.slug] = acc[e.slug] || []);
    const h = e.win === "h", W = h ? e.home : e.away, L = h ? e.away : e.home; // same tie under its ESPN id and its fm id must not accumulate twice
    if (list.some((x) => x.id === e.id || (cupNorm(x.W) === cupNorm(W) && cupNorm(x.L) === cupNorm(L)))) continue;
    const ws = h ? e.hs : e.as, ls = h ? e.as : e.hs;
    list.push({ id: e.id, W: h ? e.home : e.away, L: h ? e.away : e.home, wid: h ? e.hid : e.aid, lid: h ? e.aid : e.hid, wl: h ? e.hl : e.al, ll: h ? e.al : e.hl,
      sc: `${ws}-${ls}${e.pens ? `، ترجيح ${e.pens}` : ""}`, ko: Date.parse(e.date) }); dirty = true;
  }
  if (dirty) await env.STATE.put(key, JSON.stringify(acc), { expirationTtl: 120 * 86400 });
  return acc;
}
async function cxRoundTick(env, C, now, dry, out, doPost) {
  const R = await cxRoundTies(env, C, now); if (!R) return "";
  const defs = C.src === "wiki" ? C.secs : C.slugs;
  for (const [slug, [need, next]] of Object.entries(defs)) {
    const ties = R[slug] || []; if (!ties.length) continue;
    const pk = `cxrp:${C.id}:${slug}`; if (await env.STATE.get(pk)) continue;
    const lastKO = Math.max(...ties.map((t) => t.ko || 0));
    let pend = 0;
    if (ties.length < need) { // round not complete: post anyway when only 1-2 ties are postponed beyond tomorrow (never wait weeks for a rearranged tie)
      if (ties.length >= need - 2 && now - lastKO > 14 * 3600000) { if (!dry) await env.STATE.put(pk, "old", { expirationTtl: 200 * 86400 }); continue; } // first seen too late (go-live/outage)
      let soon = true;
      if (ties.length >= need - 2 && now - lastKO >= 125 * 60000 && now - lastKO < 14 * 3600000) {
        if (C.src === "wiki") { const B = (await cxWikiBoxes(env, C.page)) || []; soon = B.some((b) => b.sec === slug && !b.win && (!b.ko || Math.abs(b.ko - now) < 36 * 3600000)); }
        else { const E2 = [...(await cupDay(env, C.lg, ymd(new Date(now)))), ...(await cupDay(env, C.lg, ymd(new Date(now + 86400000))))]; soon = E2.some((e) => e.slug === slug && !e.win && e.st !== "post"); }
      }
      if (soon) { await resolveNames(ties.flatMap((t) => ["T" + t.W, "T" + t.L]), env); if (C.src === "wiki") await cxWarmCrests(env, ties); continue; } // warm names/crests while the round is played
      pend = need - ties.length;
    }
    if (now - lastKO > 14 * 3600000) { if (!dry) await env.STATE.put(pk, "old", { expirationTtl: 200 * 86400 }); continue; }
    if (now - lastKO < 125 * 60000) continue;
    if (!doPost) return "ready";
    if (C.src === "wiki" && (await cxWarmCrests(env, ties)) && now - lastKO < 150 * 60000) continue; // badges still being fetched (2 per tick)
    const T = ties.slice(0, need), keys = T.flatMap((t) => ["T" + t.W, "T" + t.L]), RN = await resolveNames(keys, env);
    const unv = keys.filter((k) => !RN.got[k] || /translit/.test(RN.how[k] || ""));
    if (unv.length && now - lastKO < 3 * 3600000) { out.push({ id: C.id, wait: "names not verified yet", n: unv.length }); continue; } // the next ticks keep resolving (5 per tick)
    const names = keys.map((k) => guardText(RN.got[k] || "", true).text);
    if (names.some((x) => !x || /[A-Za-z]|\{\{/.test(x))) { out.push({ id: C.id, skip: "names not ready" }); return ""; }
    const L = CX_ROUNDL[String(need)]; const IL = [];
    IL.push(cxLogoL(C.logo, 112, 968, 104));
    cxTxt(IL, C.ar, 30, "FFD21F", "east", 1080 - 876, 70 - 675);
    const title = `المتأهلون إلى ${next}`; cxTxt(IL, title, cxFit(title, 640, 56, 34), "FFFFFF", "east", 1080 - 876, 140 - 675);
    cxTxt(IL, cxDateTxt(now), 21, "9AA6C8", "west", 50, 168 - 675);
    const x1 = 1040, top = 226, gap = 12;
    for (let i = 0; i < T.length; i++) {
      const c = i % L.cols, r = Math.floor(i / L.cols), cx = x1 - c * (L.cw + gap) - L.cw / 2, cy0 = top + r * (L.ch + gap);
      const crest = C.src === "wiki" ? (await env.STATE.get("crest:w" + t2hash(T[i].W))) || "" : await cxCrest(env, T[i].wid, T[i].wl);
      const dense = L.rows >= 8;
      IL.push(cxCrestL(crest, dense ? 44 : Math.min(L.crest, 100), cx, cy0 + L.ch * (dense ? 0.335 : 0.32)));
      cxAt(IL, names[2 * i], cxFit(names[2 * i], L.cw - 24, dense ? 22 : L.name, 13), "FFFFFF", cx, cy0 + L.ch * (dense ? 0.645 : 0.64));
      const sub = `على حساب ${names[2 * i + 1]}`; cxAt(IL, sub, cxFit(sub, L.cw - 24, dense ? 14 : L.sub, 10), "9AA6C8", cx, cy0 + L.ch * (dense ? 0.875 : 0.85));
    }
    for (let i = T.length; i < T.length + pend; i++) { const c = i % L.cols, r = Math.floor(i / L.cols), cx = x1 - c * (L.cw + gap) - L.cw / 2, cy0 = top + r * (L.ch + gap);
      IL.push(cxCrestL("", L.rows >= 8 ? 44 : Math.min(L.crest, 100), cx, cy0 + L.ch * (L.rows >= 8 ? 0.335 : 0.32))); cxAt(IL, "مباراة مؤجلة", cxFit("مباراة مؤجلة", L.cw - 24, L.rows >= 8 ? 22 : L.name, 13), "9AA6C8", cx, cy0 + L.ch * (L.rows >= 8 ? 0.645 : 0.64)); }
    const R2 = await cxChain(env, `kahwa_br/cxr_${need}_v2`, IL, "cxr"); if (R2.err) { out.push({ id: C.id, skip: R2.err }); return ""; }
    const lines = T.map((t, i) => `• ${names[2 * i]} على حساب ${names[2 * i + 1]} (${t.sc})`).join("\n");
    const msg = await resolveCheap(`✅ المتأهلون إلى ${next} في ${C.ar}:\n\n${lines}${pend ? `\n⏳ ${pend === 1 ? "مباراة واحدة مؤجلة لم تُلعب بعد" : "مباراتان مؤجلتان لم تُلعبا بعد"}` : ""}\n\n#[[${C.ar}]]`, env);
    if (!dry) await env.STATE.put(pk, "1", { expirationTtl: 200 * 86400 });
    const ok = await cxPublish(env, "cxround", msg, R2.card, R2.story, dry, out, { id: C.id, slug, ties: T.length });
    return ok ? "posted" : "";
  }
  if (C.src === "wiki" && doPost !== null) return await cxWikiKO(env, C, now, dry, out, doPost); // qualified cards for big Algerian clubs + final
  return "";
}
async function cxWarmCrests(env, ties, n = 2) { let k = 0; for (const t of ties) { if (await env.STATE.get("crest:w" + t2hash(t.W))) continue; if (k++ >= n) return k; await cxTsdbCrest(env, t.W); } return k > n ? k : 0; } // -> >0 while badges are missing
// Algerian Cup (Wikipedia): qualified card for a big Algerian club (kickoff < 6 h, page lag) and the champion card for the final
async function cxWikiKO(env, C, now, dry, out, doPost) {
  const B = await cxWikiBoxes(env, C.page); if (!B) return "";
  for (const b of B) {
    if (!b.win || !b.ko || !(C.secs[b.sec] || b.sec === C.final)) continue;
    const fin = b.sec === C.final, h = b.win === "h", W = h ? b.t1 : b.t2, L = h ? b.t2 : b.t1;
    if (!fin && !(popular(W) || popular(L))) continue;
    const qk = "cxw:" + b.id; if (await env.STATE.get(qk)) continue;
    if (now - b.ko > 6 * 3600000 || now < b.ko + 100 * 60000) { if (now - b.ko > 6 * 3600000 && !dry) await env.STATE.put(qk, "old", { expirationTtl: 200 * 86400 }); continue; }
    if (!doPost) return "ready";
    return (await cxFinalPost(env, { ...C, round: fin ? "النهائي" : ROUND_AR_WIKI[b.sec] || "" }, b, fin, dry, out, qk)) ? "posted" : "";
  }
  return "";
}
const ROUND_AR_WIKI = { "Round of 64": "دور الـ64", "Round of 32": "دور الـ32", "Round of 16": "ثمن النهائي", "Quarter-finals": "ربع النهائي", "Semi-finals": "نصف النهائي", "Final": "النهائي" };
async function cxTsdbCrest(env, name) { // Algerian / other clubs without ESPN ids: TheSportsDB badge, cached by name
  const k = "crest:w" + t2hash(name), c = await env.STATE.get(k); if (c) return c === "none" ? "" : c;
  if (await env.STATE.get("tsdb429")) return "";
  try { const r = await fetch(`https://www.thesportsdb.com/api/v1/json/123/searchteams.php?t=${encodeURIComponent(name)}`, EH); if (r.status === 429) { await env.STATE.put("tsdb429", "1", { expirationTtl: 600 }); return ""; }
    const j = await r.json(); const x = (j.teams || []).find((t) => t.strSport === "Soccer" && t.strBadge && teamKey(t.strTeam).k === teamKey(name).k) || (j.teams || []).find((t) => t.strSport === "Soccer" && t.strBadge && CX_AFRICA.test(t.strCountry || ""));
    await env.STATE.put(k, x ? x.strBadge : "none", { expirationTtl: x ? 400 * 86400 : 7 * 86400 }); return x ? x.strBadge : ""; } catch { return ""; }
}
// b: {t1,t2,s1,s2,p1,p2,win,ko}; champion (fin) or qualified card + caption
async function cxFinalPost(env, C, b, fin, dry, out, qk, crests = {}) {
  const h = b.win === "h", W = h ? b.t1 : b.t2, L = h ? b.t2 : b.t1;