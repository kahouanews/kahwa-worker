  const comp = `${o.comp}${o.round ? " · " + o.round : ""}`; cxTxt(IL, comp, cxFit(comp, 560, 28, 20), "FFD21F", "east", 1080 - 876, 40 - 675);
  cxTxt(IL, cxDateTxt(Date.now()), 21, "9AA6C8", "west", 50, 168 - 675);
  IL.push(cxCrestL(o.W.crest, 236, 540, 478));
  cxAt(IL, o.W.ar, cxFit(o.W.ar, 900, 66, 40), "FFD21F", 540, 690);
  if (o.sub) cxAt(IL, o.sub, cxFit(o.sub, 880, 34, 22), "FFFFFF", 540, 760);
  if (o.H && o.A) {
    IL.push(cxCrestL(o.H.crest, 62, 812, 862)); cxAt(IL, o.H.ar, cxFit(o.H.ar, 250, 24, 16), "E8ECF7", 812, 934);
    IL.push(cxCrestL(o.A.crest, 62, 268, 862)); cxAt(IL, o.A.ar, cxFit(o.A.ar, 250, 24, 16), "E8ECF7", 268, 934);
    cxAt(IL, o.H.s, 54, "0A0F1E", 612, 891); cxAt(IL, o.A.s, 54, "0A0F1E", 468, 891);
    if (o.note) cxAt(IL, o.note, cxFit(o.note, 800, 24, 16), "FFD21F", 540, 984);
  }
  if (o.group) { // qualified from a group: mini table (top 4) instead of a score
    cxTxt(IL, o.group.tab, 26, "0A0F1E", "east", 1080 - 916, 832 - 675);
    cxAt(IL, "لعب", 19, "9AA6C8", 330, 878); cxAt(IL, "نقاط", 19, "FFD21F", 200, 878);
    o.group.rows.slice(0, 4).forEach((r, i) => { const y = [928, 1006, 1084, 1162][i];
      cxAt(IL, r.rank, 30, r.me ? "FFD21F" : "AEB8D6", 900, y); IL.push(cxCrestL(r.crest, 46, 842, y));
      cxTxt(IL, r.ar, cxFit(r.ar, 480, 32, 22), r.me ? "FFD21F" : "FFFFFF", "east", 1080 - 800, y - 675);
      cxAt(IL, r.P, 26, "C9D1E8", 330, y); cxAt(IL, r.pts, 30, "0A0F1E", 200, y); });
    if (o.group.foot) cxAt(IL, o.group.foot, 20, "9AA6C8", 540, 1236);
  }
  if (o.box) {
    cxTxt(IL, o.box.tab, 26, "0A0F1E", "east", 1080 - 916, 1042 - 675);
    if (o.box.l1) cxAt(IL, o.box.l1, cxFit(o.box.l1, 800, 42, 26), "FFFFFF", 540, 1118);
    if (o.box.l2) cxAt(IL, o.box.l2, cxFit(o.box.l2, 800, 30, 20), "C9D1E8", 540, 1180);
    if (o.box.t3) { cxAt(IL, `غرينتش ${o.box.t3.g}`, 34, "FFD21F", 540, 1228); cxAt(IL, `الجزائر ${o.box.t3.dz}`, 22, "C9D1E8", 812, 1230); cxAt(IL, `السعودية ${o.box.t3.k}`, 22, "C9D1E8", 268, 1230); } // GMT centre = main clock
    else if (o.box.l3) cxAt(IL, o.box.l3, cxFit(o.box.l3, 800, 26, 18), "FFD21F", 540, 1230);
  }
  return IL;
}
async function cxMatchCard(env, o) { return cxChain(env, o.kind === "champ" ? "kahwa_br/cxm_champ_v2" : o.group ? "kahwa_br/cxm_qualg_v2" : "kahwa_br/cxm_qual_v2", cxMatchLayers(o), "cxm"); }

// ---------- group tables ----------
async function cxStandings(env, C) { // -> {groups:[{name, letter, rows}], year} or {err}
  const ck = `cxst:${C.lg}${C.season ? ":" + C.season : ""}`; let j = await env.STATE.get(ck, "json");
  if (!j) { try { const r = await fetch(`https://site.api.espn.com/apis/v2/sports/soccer/${C.lg}/standings${C.season ? "?season=" + C.season : ""}`, EH); if (!r.ok) return { err: "standings http " + r.status }; j = await r.json(); } catch { return { err: "standings fetch" }; }
    await env.STATE.put(ck, JSON.stringify({ children: j.children || [], seasons: j.seasons || [] }), { expirationTtl: 600 }); }
  const year = +(j.seasons?.[0]?.year || 0);
  const st = (e, n) => (e.stats || []).find((s) => s.name === n)?.value ?? 0;
  const groups = [];
  for (const ch of j.children || []) {
    const en = ch.standings?.entries || []; if (en.length < 3) continue;
    const gm = (ch.name || "").match(/^Group\s+([A-D])(\d+)$/i); // Nations League style: "Group A1" (league letter + group number)
    let letter, gname;
    if (gm) { if (C.league && gm[1].toUpperCase() !== C.league) continue; letter = gm[2]; gname = "المجموعة " + gm[2]; }
    else { letter = ((ch.name || "").match(/Group\s+([A-L])\b/i) || [])[1]; if (!letter) continue; gname = "المجموعة " + CX_ORD["ABCDEFGHIJKL".indexOf(letter.toUpperCase())]; }
    const rows = en.map((e) => ({ id: String(e.team?.id || ""), en: e.team?.displayName || "", logo: cxEspnLogo(e.team?.logos?.[0]?.href || ""), rank: st(e, "rank"),
      P: st(e, "gamesPlayed"), W: st(e, "wins"), D: st(e, "ties"), L: st(e, "losses"), GF: st(e, "pointsFor"), GA: st(e, "pointsAgainst"), GD: st(e, "pointDifferential"), PTS: st(e, "points"), note: e.note?.description || "" }))
      .sort((a, b) => (a.rank || 99) - (b.rank || 99) || b.PTS - a.PTS || b.GD - a.GD || b.GF - a.GF);
    rows.forEach((r, i) => { r.rank = i + 1; });
    groups.push({ letter: letter.toUpperCase(), name: gname, rows });
  }
  groups.sort((a, b) => a.letter.localeCompare(b.letter));
  return { groups, year };
}
function cxCards(C, groups) { // -> [[group,...], ...] max 4 groups of 4 (3 groups of 5-6) per card; banned groups dropped whole
  let G = groups.filter((g) => !g.rows.some((r) => isBanned(r.en)) && !g.rows.some((r) => /^TBD$/i.test(r.en)));
  if (C.arabOnly) G = G.filter((g) => g.rows.some((r) => CX_ARAB_NT.test(r.en)));
  if (!G.length) return [];
  const per = G[0].rows.length > 4 ? 3 : 4, k = Math.ceil(G.length / per), size = Math.ceil(G.length / k), out = [];
  for (let i = 0; i < G.length; i += size) out.push(G.slice(i, i + size));
  return out;
}
function cxGroupGeom(ng, n) { // same maths as make_cx_bases.group_layout
  const key = `${ng}x${n}`; if (CX_GL[key]) return CX_GL[key];
  const top = 214, colh = 42, gh = ng > 2 ? 40 : 46, gap = 12, avail = 1290 - top - colh - 14 - ng * gh - (ng - 1) * gap, rh = Math.min(avail / (ng * n), ng <= 2 ? 96 : 80);
  let y = top + colh + 14; const heads = [], y0 = [];
  for (let g = 0; g < ng; g++) { heads.push([y, y + gh]); y0.push(y + gh); y += gh + rh * n + gap; }
  const pb = Math.round(Math.min(1290, y - gap + 10));
  return { rh, gh, num: Math.floor(Math.min(29, Math.max(20, rh * 0.52))), crest: Math.floor(Math.min(46, rh * 0.68)), heads, y0, panel: [34, top, 1046, pb], legend: Math.min(1288, pb + 26), num_r: 395 };
}
function cxZone(C, g, r) { // -> [colour, label] | null
  if (C.hosts && C.hosts.includes(r.id)) return ["FFC23D", "البلد المضيف"];
  if (C.notes && r.note) return /qualif/i.test(r.note) && !/third|runners|play/i.test(r.note) ? ["22D39B", C.zone] : /play|runners|third/i.test(r.note) ? ["4FB3FF", "الملحق"] : null;
  const host = C.hosts && g.rows.some((x) => C.hosts.includes(x.id));
  const nonHostRank = g.rows.filter((x) => !(C.hosts || []).includes(x.id)).findIndex((x) => x.id === r.id) + 1;
  if (nonHostRank && nonHostRank <= (host ? C.spots - 1 : C.spots)) return ["22D39B", C.zone];
  if (C.third && r.rank === 3) return ["4FB3FF", "أفضل ثوالث"];
  return null;
}
async function cxGroupLayers(env, C, groups, k, now) {
  const n = groups[0].rows.length, Lg = cxGroupGeom(groups.length, n), IL = [], P = { rank_x: 1000, crest_x: 950, name_r: 914, name_l: 654, cols: { P: 614, W: 552, D: 490, L: 428, GF: 360, GA: 298, GD: 230, PTS: 144 } };
  IL.push(cxLogoL(C.logo, 112, 968, 104));
  const line = C.ar + (C.sub ? " · " + C.sub : ""); cxTxt(IL, line, cxFit(line, 560, 30, 20), "FFD21F", "east", 1080 - 876, 70 - 675);
  cxTxt(IL, String(k), 60, "FFD21F", "east", 1080 - Lg.num_r, 141 - 675);
  cxTxt(IL, cxDateTxt(now), 21, "9AA6C8", "west", 50, 168 - 675);
  const legend = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi], [h0, h1] = Lg.heads[gi];
    cxTxt(IL, g.name, Math.round(Math.min(24, (h1 - h0) * 0.56)), "0A0F1E", "east", 1080 - 1022, (h0 + h1) / 2 + 1 - 675);
    for (let i = 0; i < g.rows.length; i++) {
      const r = g.rows[i], y = Lg.y0[gi] + Lg.rh * (i + 0.5), z = cxZone(C, g, r);
      if (z) { cxRect(IL, 1032, y - Lg.rh / 2 + 3, 1038, y + Lg.rh / 2 - 3, z[0]); if (!legend.some((x) => x[1] === z[1])) legend.push(z); }
      cxAt(IL, r.rank, Lg.num, z ? z[0] : "AEB8D6", P.rank_x, y);
      IL.push(cxCrestL(await cxCrest(env, r.id, r.logo), Lg.crest, P.crest_x, y));
      const ns = cxFit(r.ar, P.name_r - P.name_l - 8, Lg.num, Lg.num - 7); cxTxt(IL, r.ar, ns, "FFFFFF", "east", 1080 - P.name_r, y - 675);
      for (const c of ["P", "W", "D", "L"]) cxAt(IL, r[c], Lg.num, "E8ECF7", P.cols[c], y);
      cxAt(IL, r.GF, Lg.num, "AEB8D6", P.cols.GF, y); cxAt(IL, r.GA, Lg.num, "AEB8D6", P.cols.GA, y);
      cxAt(IL, r.GD > 0 ? "+" + r.GD : String(r.GD), Lg.num, r.GD > 0 ? "7CF0B0" : r.GD < 0 ? "FF8A95" : "C9D1E8", P.cols.GD, y);
      cxAt(IL, r.PTS, Lg.num, "0A0F1E", P.cols.PTS, y);
    }
  }
  let lx = 1036; const ly = Lg.legend; for (const z of legend) { cxRect(IL, lx - 12, ly - 6, lx, ly + 6, z[0]); lx -= 20; cxTxt(IL, z[1], 19, "C9D1E8", "east", 1080 - lx, ly - 675); lx -= Math.round([...z[1]].length * 11) + 34; }
  return { IL, base: `kahwa_br/cxg_${groups.length}x${n}_v1` };
}
async function cxNames(env, rows, strict = true) { // verified Arabic names (no bare transliteration on a table)
  const need = [];
  for (const r of rows) { r.ar = CX_IDN[r.id] || T2_NAMES[r.id] || tr(r.en); if (/\{\{|[A-Za-z]/.test(r.ar)) need.push(r); }
  if (need.length) {
    const { got, how } = await resolveNames(need.map((r) => "T" + r.en), env);
    for (const r of need) { const a = got["T" + r.en]; if (!a || /[A-Za-z]/.test(a) || (strict && /translit/i.test(how?.["T" + r.en] || ""))) return { err: "unverified name " + r.en }; r.ar = a; }
  }
  for (const r of rows) { const g = guardText(r.ar, true); if (g.block) return { err: "guard " + r.en }; r.ar = g.text; }
  return {};
}
// clinched top spots: nobody else (hosts excluded) can still reach the team's points (ties count as "can reach"). End of group = ESPN rank.
function cxClinched(C, g) {
  const G = C.rr * (g.rows.length - 1), hosts = C.hosts || [], hostIn = g.rows.some((r) => hosts.includes(r.id)), spots = hostIn ? C.spots - 1 : C.spots;
  const cand = g.rows.filter((r) => !hosts.includes(r.id)), allDone = g.rows.every((r) => r.P >= G);
  return cand.filter((r, i) => allDone ? i < spots : cand.filter((o) => o.id !== r.id && o.PTS + 3 * Math.max(0, G - o.P) >= r.PTS).length < spots);
}
async function cxGroupTick__0(env, C, now, dry, out, doPost) { // -> "posted" | "" ; light unless doPost
  const st = JSON.parse((await env.STATE.get("cxg:" + C.id)) || "{}"); st.k = st.k || {}; st.q = st.q || {};
  const today = t2ymdDZ(now), yest = t2ymdDZ(now - 86400000), tom = t2ymdDZ(now + 86400000);
  const evT = await t2Day(env, C.lg, today, 900), evY = await t2Day(env, C.lg, yest, 3600); if (!evT || !evY) { out.push({ id: C.id, skip: "t2day null" }); return ""; }
  const ev = [...evY, ...evT], done = ev.filter((e) => e.done);
  if (!done.length) return "";
  if (ev.some((e) => e.ko <= now && !t2Terminal(e))) return ""; // a match is live: wait for the matchday
  const lastKO = Math.max(...done.map((e) => e.ko));
  if (now - lastKO < 125 * 60000) return ""; // ~10 min after the final whistle of the last match
  const fresh = now - lastKO < 14 * 3600000;
  const S = await cxStandings(env, C); if (S.err) { out.push({ id: C.id, skip: S.err }); return ""; }
  if (C.minYear && S.year < C.minYear) return "";
  const cards = cxCards(C, S.groups); if (!cards.length) return "";
  let changed = false;
  for (const grp of cards) {
    const key = grp.map((g) => g.letter).join(""), Ps = grp.flatMap((g) => g.rows.map((r) => r.P)), lo = Math.min(...Ps), hi = Math.max(...Ps), last = st.k[key] || 0;
    if (hi <= last) continue;
    if (!fresh) { st.k[key] = hi; changed = true; continue; } // old data (go-live, outage): baseline silently, never post late
    let evN = null; const level = lo === hi;
    if (!level) { evN = await t2Day(env, C.lg, tom, 10800); if (!evN || evN.length || now - lastKO < 4 * 3600000) continue; } // postponed game: post once the matchday is surely over
    if (!doPost) return "ready";
    const rows = grp.flatMap((g) => g.rows); const nm = await cxNames(env, rows); if (nm.err) { out.push({ id: C.id, skip: nm.err }); continue; }
    const kk = level ? hi : Object.entries(Ps.reduce((a, p) => ((a[p] = (a[p] || 0) + 1), a), {})).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
    const { IL, base } = await cxGroupLayers(env, C, grp, kk, now);
    const R = await cxChain(env, base, IL, "cxg"); if (R.err) { out.push({ id: C.id, skip: R.err }); return ""; }
    const lines = grp.map((g) => `${g.name}: 🥇 ${g.rows[0].ar} (${t2pts(g.rows[0].PTS)})`).join("\n");
    const msg = await resolveCheap(`📊 ترتيب ${C.ar} بعد الجولة ${kk}\n\n${lines}\n\n#[[${C.ar}]] #الترتيب`, env);
    if (!dry) { st.k[key] = hi; await env.STATE.put("cxg:" + C.id, JSON.stringify(st), { expirationTtl: 400 * 86400 }); } // marked before publishing: a crash can lose a post, never duplicate it
    const ok = await cxPublish(env, "cxgroup", msg, R.card, R.story, dry, out, { id: C.id, groups: key, round: kk });
    return ok ? "posted" : "";
  }
  // qualified cards (one per tick) for Arab teams / popular clubs
  for (const g of cards.flat()) for (const r of cxClinched(C, g)) {
    if (st.q[r.id]) continue;
    const want = C.clubs ? CX_ARAB_CLUBS.has(r.id) || popular(r.en) : CX_ARAB_NT.test(r.en);
    if (!want || isBanned(r.en) || !fresh) { st.q[r.id] = fresh ? "skip" : "old"; changed = true; continue; }
    if (!doPost) return "ready";
    const nm = await cxNames(env, g.rows); if (nm.err) { out.push({ id: C.id, skip: nm.err }); break; }
    const pos = g.rows.findIndex((x) => x.id === r.id) + 1;
        const grows = []; for (const x of g.rows.slice(0, 4)) grows.push({ rank: x.rank, ar: x.ar, crest: await cxCrest(env, x.id, x.logo), pts: x.PTS, P: x.P, me: x.id === r.id });
    const o = { kind: "qual", comp: C.ar, logo: C.logo, round: g.name, W: { ar: r.ar, crest: await cxCrest(env, r.id, r.logo) }, sub: `إلى ${C.qualTo}`,
      group: { tab: g.name, rows: grows, foot: `بعد ${r.P} مباريات · ${r.W} فوز · ${r.D} تعادل · ${r.L} خسارة` } };
    const R = await cxMatchCard(env, o); if (R.err) { out.push({ id: C.id, skip: R.err }); return ""; }
    const msg = await resolveCheap(`✅ رسميًا: ${r.ar} يتأهل إلى ${C.qualTo}\n📊 ${g.name}: ${pos === 1 ? "المتصدر" : "المركز " + pos} برصيد ${t2pts(r.PTS)} بعد ${r.P} مباريات\n\n#[[${C.ar}]] #[[${r.ar}]]`, env);
    if (!dry) { st.q[r.id] = "1"; await env.STATE.put("cxg:" + C.id, JSON.stringify(st), { expirationTtl: 400 * 86400 }); }
    const ok = await cxPublish(env, "cxqual", msg, R.card, R.story, dry, out, { id: C.id, team: r.en });
    return ok ? "posted" : "";
  }
  if (changed && !dry) await env.STATE.put("cxg:" + C.id, JSON.stringify(st), { expirationTtl: 400 * 86400 });
  return "";
}

// ---------- round cards (open draw) ----------
async function cxWikiBoxes(env, page, ttl = 900) { // footballbox list from a Wikipedia page: [{sec, date, ko, t1, t2, s1, s2, p1, p2, win}]
  const ck = "cxwk:" + t2hash(page); const c = await env.STATE.get(ck, "json"); if (c) return c;
  let w = ""; try { const j = await (await fetch(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(page)}&prop=wikitext&format=json&redirects=1&formatversion=2`, WUA)).json(); w = j.parse?.wikitext || ""; } catch { return null; }
  if (!w) { await env.STATE.put(ck, "[]", { expirationTtl: ttl }); return []; }