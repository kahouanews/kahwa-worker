  if (chip) txt(chip, 28, "FFFFFF", "east", 1080 - (nr - 34 * ns2.length - 16), 146 - 675);
  const d = new Date(Date.now() + 3600000); txt(`${d.getUTCDate()} ${MON_DZ[d.getUTCMonth()]} ${d.getUTCFullYear()}`, 21, "9AA6C8", "west", 50, 168 - 675);
  let lx = 1036; for (const z of legend) { rect(lx - 12, 1316, lx, 1328, z[3]); lx -= 20; txt(z[2], 18, "C9D1E8", "east", 1080 - lx, 1322 - 675); lx -= Math.round([...z[2]].length * 10.5) + 30; }
  return IL;
}

async function t2Render(env, C, T, kind) { // -> {card, story} public URLs (PNG intermediates, final JPEG)
  const IL = t2Layers(C, T, kind), h = t2hash(IL.join("/") + C.key);
  for (const l of IL) { const m = l.match(/^l_text:[^:]+:([^,]+)/); if (m) { const s = decodeURIComponent(decodeURIComponent(m[1])); if (guardText(s, true).block) return { err: "guard layer " + s.slice(0, 40) }; } }
  let base = C.uefa ? `kahwa_br/t2v3_${C.key}` : `kahwa_br/t2v4_${C.key}`, i = 0, part = 0; // v4 = league base with the last-5 form column
  const up = async (url, id) => { const fd = new FormData(); fd.append("upload_preset", "kahwa_br"); fd.append("public_id", id); fd.append("file", url);
    const r = await fetch("https://api.cloudinary.com/v1_1/rilfrzt6/image/upload", { method: "POST", body: fd }); const j = await r.json().catch(() => ({})); return j.public_id || null; };
  while (i < IL.length) {
    const chunk = []; let len = 140; while (i < IL.length && len + IL[i].length < 5600) { len += IL[i].length + 1; chunk.push(IL[i++]); }
    const id = await up(`${T2_CLD}/${chunk.join("/")}/${base}.png`, `t2c_${h}_${++part}`);
    if (!id) return { err: "cloudinary chain step " + part };
    base = id;
  }
  const card = `${T2_CLD}/q_90/${base}.jpg`;
  const story = `${T2_CLD}/c_fill,w_1080,h_1920/e_blur:1800/e_brightness:-55/l_${base.replace(/\//g, ":")},w_1080/fl_layer_apply,g_center/q_90/${base}.jpg`; // 9:16: card over its own blurred copy
  return { card, story, layers: IL.length, steps: part };
}

function t2Caption(C, T, kind) {
  const lead = T.rows[0], tags = `#[[${C.ar}]] #الترتيب`;
  const head = { round: `📊 ترتيب ${C.ar} بعد الجولة ${T.n}`, prov: `📊 ترتيب ${C.ar} المؤقت في الجولة ${T.n}`,
    update: `📊 ترتيب ${C.ar} محدّثًا بعد المباراة المؤجلة`, corr: `✅ تصحيح: ترتيب ${C.ar} بعد الجولة ${T.n}`, data: `📊 تحديث ترتيب ${C.ar}` }[kind];
  return `${head}\n🥇 ${lead.ar} في الصدارة برصيد ${t2pts(lead.PTS)}\n\n${tags}`;
}

async function t2Publish(env, C, T, kind, dry, out, why, sim = false, now = Date.now()) { // sim: dry publish but keep state (tests)
  const R = sim && env.T2_NORENDER ? { card: "(not rendered in logic test)", story: "" } : await t2Render(env, C, T, kind);
  if (R.err) { out.push({ lg: C.lg, kind, skip: R.err }); return false; }
  const msg = await resolveCheap(t2Caption(C, T, kind), env);
  const n0 = out.length;
  FP_SUB = kind + ":" + C.lg; try { await send2(env, "table2", msg, dry, out, R.card); } finally { FP_SUB = ""; } // Buffer -> Zernio -> WoopSocial -> Make (send2 applies tagify, BANNED, day cap, ENABLED2, name guard)
  if (out.length === n0) { out.push({ lg: C.lg, kind, skip: "send2 refused (banned word or daily cap)" }); return false; }
  Object.assign(out[out.length - 1], { lg: C.lg, t2kind: kind, why, story: R.story, round: T.n, layers: R.layers, steps: R.steps });
  if (!dry && env.ENABLED2 === "true" && env.TABLE_V2_STORY !== "false") { try { await postStory(env, { kind: "table2" }, msg.split("\n")[0], "", R.story); } catch {} } // story plan (prio 4) -> quota gate (30/24h), never Make
  if (!dry || sim) {
    const hist = JSON.parse((await env.STATE.get(`t2hist:${C.lg}`)) || "[]"); hist.unshift({ t: now, sig: T.sig, psig: T.psig, n: T.n, kind });
    await env.STATE.put(`t2hist:${C.lg}`, JSON.stringify(hist.slice(0, 12)), { expirationTtl: 86400 * 300 });
    await env.STATE.put(`t2snap:${C.lg}`, JSON.stringify(Object.fromEntries(T.rows.map((r) => [r.id, r.P]))), { expirationTtl: 86400 * 300 });
  }
  return true;
}

// one tick (every 5 min from cron-job.org -> GET /table2?k=..., or the */5 cron slot when TABLE_V2_CRON=slot). Publishes at most ONE card.
async function table2Tick(env, o = {}) {
  const out = [], now = o.now || Date.now(), dry = !!o.dry || env.ENABLED2 !== "true"; // nothing is marked as posted while publishing is off
  if (!o.force) { if (await env.STATE.get("t2lock")) return [{ skip: "locked" }]; await env.STATE.put("t2lock", "1", { expirationTtl: 120 }); }
  try {
    if (!o.force && env.ROUND_ALBUM !== "false") { const ad = await albDrain(env, now, dry); if (ad) { out.push({ albumDrain: ad }); return out; } } // queued after-round album due -> this tick publishes only that
    if (!o.force) { const sp = await env.STATE.get("t2scp"); if (sp) { await env.STATE.delete("t2scp"); const C = T2_COMPS.find((c) => c.lg === sp); if (C && LG_LOGO[C.lg]) { try { await scorersCard(env, { k: C.lg, ar: C.ar }, dry, out); } catch {} } return out; } }
    for (const C of T2_COMPS.filter((c) => !o.lg || c.lg === o.lg)) {
      if (o.force) { const T = await t2Standings(env, C); if (T.err) { out.push({ lg: C.lg, skip: T.err }); continue; } const F = await t2Form(env, C, T); if (F.bad.length) out.push({ lg: C.lg, formMismatch: F.bad }); await t2Publish(env, C, T, o.kind || "round", true, out, "forced preview"); continue; }
      const today = t2ymdDZ(now), tom = t2ymdDZ(now + 86400000);
      let evT = await t2Day(env, C.lg, today, 1800); if (!evT) { out.push({ lg: C.lg, skip: "t2day null" }); continue; }
      const started = evT.filter((e) => e.ko <= now);
      if (started.length && started.some((e) => !t2Terminal(e))) evT = (await t2Day(env, C.lg, today, 0)) || evT; // live: refresh today
      const hist = JSON.parse((await env.STATE.get(`t2hist:${C.lg}`)) || "[]"), last = hist[0];
      const doneT = evT.filter((e) => e.done), allT = evT.length && evT.every(t2Terminal);
      if (evT.length && allT && doneT.length) { // today's matches are over
        const dayKey = `t2day:${C.lg}:${today}`; if (await env.STATE.get(dayKey)) continue;
        const evN = await t2Day(env, C.lg, tom, 10800); if (!evN) { out.push({ lg: C.lg, skip: "t2day null (tomorrow)" }); continue; }
        const lastKO = Math.max(...doneT.map((e) => e.ko));
        if (now - lastKO > 14 * 3600000) { if (!dry || o.sim) await env.STATE.put(dayKey, "stale", { expirationTtl: 172800 }); out.push({ lg: C.lg, skip: "stale (>14h after last kickoff), not posted" }); continue; }
        const seenK = `t2seen:${C.lg}:${today}`, seen = +(await env.STATE.get(seenK) || 0);
        if (!seen) { if (!dry || o.sim) await env.STATE.put(seenK, String(now), { expirationTtl: 172800 }); // settle: wait one more tick
          if (!C.uefa && !o.sim && !o._pf) { o._pf = 1; const T0 = await t2Standings(env, C); if (!T0.err) await t2Form(env, C, T0, { all: true }); } // prefetch (one league per tick: 50-subrequest limit) last-5 form (20 requests) so the posting tick stays light
          continue; }
        if (now - seen < 8 * 60000) continue;
        const roundEnds = !evN.length;
        if (!roundEnds && (C.uefa || env.TABLE_MIDROUND === "false" || doneT.length < 4)) { if (!dry || o.sim) await env.STATE.put(dayKey, "midround-skip", { expirationTtl: 172800 }); continue; }
        const T = await t2Standings(env, C); if (T.err) { out.push({ lg: C.lg, skip: T.err }); if (!dry || o.sim) await env.STATE.put(dayKey, "err:" + T.err, { expirationTtl: 172800 }); continue; }
        const snap = JSON.parse((await env.STATE.get(`t2snap:${C.lg}`)) || "null");
        if (snap) { const stale = t2Stale(doneT, T, snap);
          if (stale) { if (now - seen > 3 * 3600000) { if (!dry || o.sim) await env.STATE.put(dayKey, "espn-not-updated", { expirationTtl: 172800 }); out.push({ lg: C.lg, skip: "ESPN table never reflected today's games" }); } continue; } }
        if (hist.some((h) => h.sig === T.sig)) { if (!dry || o.sim) await env.STATE.put(dayKey, "same-sig", { expirationTtl: 172800 }); continue; } // never an identical repost
        let kind = roundEnds ? "round" : "prov";
        if (kind === "prov" && hist.some((h) => h.n === T.n && (h.kind === "prov" || h.kind === "round"))) { if (!dry || o.sim) await env.STATE.put(dayKey, "prov-done", { expirationTtl: 172800 }); continue; }
        if (kind === "round" && hist.some((h) => h.n === T.n && h.kind === "round")) kind = "update"; // rearranged match after that round was already posted
        let F = { fetched: 0, bad: [] };
        if (!C.uefa && !o.sim) { F = await t2Form(env, C, T, { max: 8 }); if (F.bad.length && now - seen < 2 * 3600000) { out.push({ lg: C.lg, wait: "form not complete yet", bad: F.bad }); break; } } // next tick fetches the rest
        if (kind === "round" && env.ROUND_ALBUM !== "false" && !o.sim) { // table + scorers = ONE album post (daily calendar v1)
          if (!dry) await env.STATE.put(dayKey, kind, { expirationTtl: 172800 });
          await t2RoundAlbum(env, C, T, kind, dry, out, `${doneT.length} match(es) finished ${today}`, F, now);
          break;
        }
        await t2Publish(env, C, T, kind, dry, out, `${doneT.length} match(es) finished ${today}`, o.sim, now);
        if (!dry || o.sim) await env.STATE.put(dayKey, kind, { expirationTtl: 172800 });
        if (kind === "round" && LG_LOGO[C.lg]) { if (F.fetched <= 4) { try { await scorersCard(env, { k: C.lg, ar: C.ar }, dry, out); } catch {} } else if (!dry || o.sim) await env.STATE.put("t2scp", C.lg, { expirationTtl: 7200 }); } // scorers card now, or next tick (subrequest budget)
        break; // one card per tick (subrequest budget)
      }
      // no match today (or not started): data-only changes (deduction, ESPN correction) at most every 6 h
      if (evT.length && !allT) continue;
      if (!last || (await env.STATE.get(`t2chk:${C.lg}`))) continue;