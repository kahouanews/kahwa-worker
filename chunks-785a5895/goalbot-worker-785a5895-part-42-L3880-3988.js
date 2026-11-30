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
  const out = []; let sec = "";
  const MON = { january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 };
  const clean = (v) => (v || "").replace(/<ref[\s\S]*?(<\/ref>|\/>)/g, "").replace(/\{\{flagicon[^}]*\}\}/gi, "").replace(/\{\{[^{}]*\}\}/g, "").replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1").replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/'''?/g, "").replace(/<[^>]+>/g, "").replace(/\s*\([^)]*\)\s*$/, "").trim();
  const lines = w.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const hm = lines[i].match(/^==+\s*([^=]+?)\s*==+\s*$/); if (hm) { sec = hm[1].trim(); continue; }
    if (!/\{\{\s*[Ff]ootball ?box/.test(lines[i])) continue;
    const P = {}; let j = i + 1, depth = 1;
    for (; j < lines.length && depth > 0; j++) { const L = lines[j]; depth += (L.match(/\{\{/g) || []).length - (L.match(/\}\}/g) || []).length; const m = L.match(/^\s*\|\s*([a-z0-9_]+)\s*=\s*(.*)$/i); if (m) P[m[1].toLowerCase()] = m[2]; }
    i = j - 1;
    const dm = clean(P.date).match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/), tm = (P.time || "").match(/(\d{1,2}):(\d{2})/);
    const ko = dm && MON[dm[2].toLowerCase()] != null ? Date.UTC(+dm[3], MON[dm[2].toLowerCase()], +dm[1], tm ? +tm[1] - 1 : 17, tm ? +tm[2] : 0) : 0; // Algeria UTC+1
    const sm = clean(P.score).replace(/[–—−]/g, "-").match(/(\d+)\s*-\s*(\d+)/), pm = clean(P.penaltyscore || P.penalties || "").replace(/[–—−]/g, "-").match(/(\d+)\s*-\s*(\d+)/);
    const t1 = clean(P.team1), t2 = clean(P.team2);