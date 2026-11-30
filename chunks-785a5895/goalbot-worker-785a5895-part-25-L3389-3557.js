      const aggRaw = st.aggregatedStr || ""; // "H - A" in current-match home-away order
      let win = null, agg = "", pens = "", ag = false;
      if (koGate) {
        if (hPen != null && aPen != null && hPen !== aPen) { win = hPen > aPen ? "h" : "a"; pens = `${Math.max(hPen, aPen)}-${Math.min(hPen, aPen)}`; } // shootout: most reliable
        else if (elim != null) { win = elim === mt.home?.id ? "a" : elim === mt.away?.id ? "h" : null; // eliminated team is the loser
          if (win) { const m = aggRaw.match(/(\d+)\s*-\s*(\d+)/); if (m) { agg = win === "h" ? `${m[1]}-${m[2]}` : `${m[2]}-${m[1]}`; if (m[1] === m[2] && hPen == null && aPen == null) ag = true; } } } // level agg + no pens = away goals (UEFA abolished 2021; CAF still uses them)
        else if (aggRaw) { const m = aggRaw.match(/(\d+)\s*-\s*(\d+)/); if (m && m[1] !== m[2]) { win = +m[1] > +m[2] ? "h" : "a"; agg = win === "h" ? `${m[1]}-${m[2]}` : `${m[2]}-${m[1]}`; } } // 2nd leg with agg but no elim flag (defensive)
        else if (hs != null && as != null && hs !== as) { const single = await fmCupLeg(env, lg, mt.tournamentStage || "", mt.id, legCache); // finished, no elim/agg/pens, unequal score: 1st leg or single-leg tie?
          if (single === true) win = hs > as ? "h" : "a"; else if (single === null) legUnknown = true; } // 2nd leg without agg/elim: win stays null (the score alone cannot decide the tie)
      }
      out.push({ id: "fm" + mt.id, date: st.utcTime, st: done ? "post" : st.started ? "in" : "pre", slug,
        home: mt.home?.name || "", away: mt.away?.name || "", hid: "fm" + (mt.home?.id ?? ""), aid: "fm" + (mt.away?.id ?? ""),
        hs: hs ?? "", as: as ?? "", hl: fmCupLogo(mt.home?.id), al: fmCupLogo(mt.away?.id),
        hso: hPen ?? "", aso: aPen ?? "", win, agg: agg.replace(/\.0/g, ""), pens, ag });
    }
  }
  if (!loaded) return null;
  out.legUnknown = legUnknown; // array property (same tick only; dropped by the JSON cache round-trip, the TTL was already decided)
  return out;
}

async function t2Day(env, lg, ymd, ttl) { // events of one day (ESPN single-date scoreboard; date ranges return 400)
  const key = `t2sb:${lg}:${ymd}`;
  if (ttl) { const c = await env.STATE.get(key, "json"); if (c) return c; }
  let ev = null;
  const fb = await fotmobDay(env, lg, ymd); if (fb) ev = fb; // owner 2026-11-16: FotMob FIRST, ESPN fallback — same flip as espnEvents
  if (!ev || !ev.length) {
    try {
      const r = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${ymd}`, EH); if (r.ok) { const j = await r.json();
        ev = (j.events || []).map((e) => { const t = e.status?.type || {}; const cs = e.competitions?.[0]?.competitors || [];
          return { id: e.id, ko: Date.parse(e.date), st: t.state, done: !!t.completed, name: t.name, teams: cs.map((c) => c.team?.id) }; })
          .filter((e) => t2ymdDZ(e.ko) === ymd); }
    } catch {}
  }
  if (!ev) return null;
  await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: Math.max(60, ttl || 240) });
  return ev;
}
const t2Terminal = (e) => e.done || /POSTPONED|CANCELED|CANCELLED|ABANDONED|SUSPENDED/i.test(e.name || "");

// Standings-staleness check (was inline in table2Tick): true when ESPN's table has not yet
// reflected today's finished games. Works with ESPN team ids (e.teams) OR, for FotMob-first
// events (teams: []), with team names resolved through the table rows (T.rows carry r.en).
function t2Stale(doneT, T, snap) {
  if (!snap) return false;
  const byId = Object.fromEntries(T.rows.map((r) => [r.id, r.P]));
  const byName = Object.fromEntries(T.rows.map((r) => [teamKey(r.en || "").k, r.id]));
  const idsOf = (e) => (e.teams && e.teams.length ? e.teams : [byName[teamKey(e.home || "").k], byName[teamKey(e.away || "").k]].filter(Boolean));
  return doneT.some((e) => idsOf(e).some((id) => id && snap[id] != null && !(byId[id] > snap[id])));
}

async function t2Standings(env, C) { // -> {rows, sig, psig, n} with clean Arabic names, or {err}
  let j; try { j = await (await fetch(`https://site.api.espn.com/apis/v2/sports/soccer/${C.lg}/standings`, EH)).json(); } catch { return { err: "standings fetch" }; }
  const en = j.children?.[0]?.standings?.entries || []; if (en.length < 10) return { err: "no table" };
  const st = (e, n) => (e.stats || []).find((s) => s.name === n)?.value ?? 0;
  if (en.some((e) => isBanned(e.team?.displayName || "") || isBanned(e.team?.name || ""))) return { err: "banned team in table" };
  let rows = en.map((e) => ({ id: String(e.team?.id || ""), en: e.team?.displayName || "", logo: e.team?.logos?.[0]?.href || "", rank: st(e, "rank"),
    P: st(e, "gamesPlayed"), W: st(e, "wins"), D: st(e, "ties"), L: st(e, "losses"), GF: st(e, "pointsFor"), GA: st(e, "pointsAgainst"), GD: st(e, "pointDifferential"),
    PTS: st(e, "points"), note: e.note?.description || "" }))
    .sort((a, b) => (a.rank || 99) - (b.rank || 99) || b.PTS - a.PTS || b.GD - a.GD || b.GF - a.GF);
  rows.forEach((r, i) => { if (!r.rank) r.rank = i + 1; });
  const need = [];
  for (const r of rows) { r.ar = T2_NAMES[r.id] || tr(r.en); if (/\{\{|[A-Za-z]/.test(r.ar)) need.push(r); }
  if (need.length) { // network chain (wiki/wikidata/Gemini) but never a bare transliteration on a table
    const { got, how } = await resolveNames(need.map((r) => "T" + r.en), env);
    for (const r of need) { const a = got["T" + r.en]; if (!a || /[A-Za-z]/.test(a) || /translit/i.test(how?.["T" + r.en] || "")) return { err: "unverified name " + r.en }; r.ar = a; }
  }
  for (const r of rows) { const g = guardText(r.ar, true); if (g.block) return { err: "guard " + r.en }; r.ar = g.text; }
  const cnt = {}; rows.forEach((r) => (cnt[r.P] = (cnt[r.P] || 0) + 1));
  const n = +Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a] || b - a)[0];
  const sig = rows.map((r) => [r.id, r.P, r.W, r.D, r.L, r.GF, r.GA, r.PTS].join(",")).join(";");
  const psig = rows.map((r) => [r.id, r.PTS].join(",")).join(";"); // order + points only (used for data-only corrections)
  return { rows, sig, psig, n };
}

// last-5 league form (domestic leagues only): ESPN team schedule (league games only, one request per team), cached in KV t2form:<lg>
// {teamId: {n: completed games, f: "WDLWW" newest first, t}}. A cached entry is valid only while n === the team's games played in the table.
async function t2Form(env, C, T, o = {}) {
  if (C.uefa) return { fetched: 0, bad: [] };
  const key = `t2form:${C.lg}`, cache = JSON.parse((await env.STATE.get(key)) || "{}"), max = o.max ?? 20;
  const need = T.rows.filter((r) => o.all || !cache[r.id] || cache[r.id].n !== r.P).slice(0, max);
  let fetched = 0;
  for (let i = 0; i < need.length; i += 6) await Promise.all(need.slice(i, i + 6).map(async (r) => {
    try { fetched++;
      const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${C.lg}/teams/${r.id}/schedule`, EH)).json();
      const res = (j.events || []).map((e) => { const c = e.competitions?.[0] || {}; if (!c.status?.type?.completed) return null;
        const me = (c.competitors || []).find((x) => String(x.team?.id) === r.id), op = (c.competitors || []).find((x) => String(x.team?.id) !== r.id); if (!me || !op) return null;
        const sc = (x) => Number(typeof x.score === "object" ? x.score?.value ?? x.score?.displayValue : x.score);
        const a = sc(me), b = sc(op); const g = Number.isFinite(a) && Number.isFinite(b) ? (a > b ? "W" : a < b ? "L" : "D") : me.winner ? "W" : op.winner ? "L" : "D";
        return { t: Date.parse(e.date), g }; }).filter(Boolean).sort((x, y) => y.t - x.t);
      cache[r.id] = { n: res.length, f: res.slice(0, 5).map((x) => x.g).join(""), t: Date.now() };
    } catch {} }));
  if (fetched) await env.STATE.put(key, JSON.stringify(cache), { expirationTtl: 86400 * 60 });
  const bad = T.rows.filter((r) => !cache[r.id] || cache[r.id].n !== r.P).map((r) => r.en);
  T.form = Object.fromEntries(T.rows.filter((r) => cache[r.id] && cache[r.id].n === r.P).map((r) => [r.id, cache[r.id].f])); // never show a form that disagrees with the table
  return { fetched, bad };
}

function t2Layers(C, T, kind) { // -> Cloudinary layer list for base kahwa_br/t2_<key>
  const rows = T.rows, N = rows.length, P = N > 24 ? T2_LAY.d : C.uefa ? T2_LAY.r : T2_LAY.rf, rh = (T2_LAY.rows_y1 - T2_LAY.rows_y0) / N, IL = [];
  const cy = (i) => Math.round(T2_LAY.rows_y0 + rh * (i + 0.5));
  const txt = (s, size, col, g, x, y, extra = "") => IL.push(`l_text:CairoBold.ttf_${size}:${cenc(guardText(String(s), true).text)},co_rgb:${col}${extra}/fl_layer_apply,g_${g},x_${x},y_${y}`);
  const at = (s, size, col, cx, y) => txt(s, size, col, "center", Math.round(cx - 540), Math.round(y - 675));
  const rect = (x0, y0, x1, y1, col, op = 100) => IL.push(`l_kahwa_br:t2_px,w_${Math.max(1, Math.round(x1 - x0))},h_${Math.max(1, Math.round(y1 - y0))},c_scale,e_colorize:100,co_rgb:${col},o_${op}/fl_layer_apply,g_north_west,x_${Math.round(x0)},y_${Math.round(y0)}`);
  // zones
  const zid = rows.map((r) => T2_ZONES.find((z) => z[0].test(r.note || "")) || null);
  if (!C.uefa) { // domestic: zones only as contiguous runs from the top (Europe) and from the bottom (relegation); isolated ESPN notes are ignored
    let top = 0; while (top < N && zid[top] && !/^r/.test(zid[top][1])) top++;
    let bot = N - 1; while (bot >= 0 && zid[bot] && /^r(el|po)/.test(zid[bot][1])) bot--;
    for (let i = top; i <= bot; i++) zid[i] = null;
  }
  const zones = []; zid.forEach((z, i) => { const k = z ? z[1] : ""; if (zones.length && zones[zones.length - 1].k === k) zones[zones.length - 1].to = i; else zones.push({ k, z, from: i, to: i }); });
  const legend = [];
  zones.forEach((Z, zi) => { if (!Z.z) return; const top = T2_LAY.rows_y0 + rh * Z.from, bot = T2_LAY.rows_y0 + rh * (Z.to + 1), col = Z.z[3];
    rect(T2_LAY.zbar[0], top + 2, T2_LAY.zbar[1], bot - 2, col);
    const lab = Z.z[2]; let sz = P.lab; while (sz > 15 && lab.length * sz * 0.5 + 12 > bot - top) sz--; // below 15 px a side label is not legible -> footer legend
    if (lab.length * sz * 0.5 + 12 <= bot - top) { rect(T2_LAY.strip[0], top + 2, T2_LAY.strip[1], bot - 2, col, 13); txt(lab, sz, col, "center", Math.round(T2_LAY.strip_x - 540), Math.round((top + bot) / 2 - 675), ",a_270"); }
    else if (!legend.some((x) => x[1] === Z.z[1])) legend.push(Z.z);
    if (zi > 0) rect(40, top - 1, 1040, top + 1, col, 70); });
  zones.forEach((Z, zi) => { if (zi > 0 && !Z.z && zones[zi - 1].z) { const top = T2_LAY.rows_y0 + rh * Z.from; rect(40, top - 1, 1040, top + 1, zones[zi - 1].z[3], 70); } });
  // rows
  rows.forEach((r, i) => { const y = cy(i), z = zid[i], c = P.cols;
    at(r.rank, P.rank, z ? z[3] : "AEB8D6", P.rank_x, y);
    if (r.logo) IL.push(`l_fetch:${t2b64(T2_DARK.has(r.id) ? `https://a.espncdn.com/i/teamlogos/soccer/500-dark/${r.id}.png` : r.logo)},w_${P.crest},h_${P.crest},c_pad,b_rgb:00000000/fl_layer_apply,g_center,x_${P.crest_x - 540},y_${y - 675}`);
    const maxw = P.name_r - P.name_l - 8; let ns = P.name; const est = (s) => [...r.ar].reduce((a, ch) => a + (ch === " " ? 0.28 : 0.58), 0) * s;
    while (ns > P.name - 7 && est(ns) > maxw) ns--;
    txt(r.ar, ns, "FFFFFF", "east", 1080 - P.name_r, y - 675);
    at(r.P, P.num, "E8ECF7", c.P, y); at(r.W, P.num, "E8ECF7", c.W, y); at(r.D, P.num, "E8ECF7", c.D, y); at(r.L, P.num, "E8ECF7", c.L, y);
    at(r.GF, P.num, "AEB8D6", c.GF, y); at(r.GA, P.num, "AEB8D6", c.GA, y);
    at(r.GD > 0 ? "+" + r.GD : String(r.GD), P.num, r.GD > 0 ? "7CF0B0" : r.GD < 0 ? "FF8A95" : "C9D1E8", c.GD, y);
    at(r.PTS, P.num, "0A0F1E", c.PTS, y);
    if (P.form_x && T.form && T.form[r.id]) [...T.form[r.id]].slice(0, 5).forEach((ch, k) => { // last 5, most recent = leftmost (as beIN)
      const x = P.form_x + (k - 2) * (P.dot + P.dot_gap); IL.push(`l_kahwa_br:t2f_${ch.toLowerCase()}/fl_layer_apply,g_center,x_${Math.round(x - 540)},y_${y - 675}`); }); });
  // header: round number (+ chip), date; footer legend for zones too short for a side label
  const nr = T2_LAY.num_r[C.key] || 375, ns2 = String(T.n);
  txt(ns2, 60, "FFD21F", "east", 1080 - nr, 141 - 675);
  const chip = { prov: "مؤقت", update: "محدّث", corr: "تصحيح" }[kind];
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