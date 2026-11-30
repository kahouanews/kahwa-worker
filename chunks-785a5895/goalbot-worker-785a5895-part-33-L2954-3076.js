      CAP_TIER = topLu ? "B" : "D"; // second-tier lineups are the first thing dropped near the daily cap
      await send2(env, "lineup", msg, dry, out, await xurlBig("lineup", IL));
      CAP_EXEMPT = false; CAP_TIER = "";
      if (!dry && topLu && out.length > n0) await env.STATE.put(luKey(ro[0].team, ro[1].team), "1", { expirationTtl: 6 * 3600 }); // -> its kickoff card is skipped
      if (!dry && topLu && out.length > n0 && env.ENABLED2 === "true") { try { await postStory(env, { kind: "lineup", big: true, until: Date.parse(e.date) + 10 * 60000 }, msg.split("\n")[0], out[out.length - 1].image); } catch {} }
      if (!dry) await env.STATE.put("lu:" + e.id, "1", { expirationTtl: 172800 });
      if (dry) return out;
    }
  }
  return out;
}

// TV-style top scorers card (v2, approved 2026-10-26): one card per big league, posted right after its round ends (with the table)
const LG_LOGO = { "eng.1": 23, "esp.1": 15, "ita.1": 12, "ger.1": 10, "fra.1": 9, "uefa.champions": 2 };
const b64u = (u) => btoa(u).replace(/\+/g, "-").replace(/\//g, "_");
async function scorersCard(env, L, dry, out) {
  if (!LG_LOGO[L.k]) return;
  let top = [];
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${L.k}/statistics`, EH)).json();
    top = ((j.stats || []).find((c) => c.name === "goalsLeaders")?.leaders || []).filter((l) => l.athlete?.displayName && l.athlete.team?.id).slice(0, 5);
  } catch {}
  if (top.length < 5) return;
  const rk = []; top.forEach((l, i) => rk.push(i && Math.round(l.value) === Math.round(top[i - 1].value) ? rk[i - 1] : i + 1));
  const names = (await resolveCheap(top.map((l) => `${pl(l.athlete.displayName, l.athlete.team.displayName)}|${tr(l.athlete.team.displayName)}`).join("\n"), env)).split("\n").map((x) => x.split("|"));
  if (names.length !== 5 || names.some((n) => n.length !== 2 || /[A-Za-z]/.test(n.join("")))) return; // clean Arabic only
  const d = new Date(), sub = `${L.ar} · حتى ${d.getUTCDate()} ${MON_DZ[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  const fitS = (s, w, max) => Math.max(28, Math.min(max, Math.floor(w / (0.5 * Math.max(1, [...s].length)))));
  const IL = [], img = (u, w, g, x, y) => IL.push(`l_fetch:${b64u(u)},w_${w},h_${w},c_fit/fl_layer_apply,g_${g},x_${x},y_${y}`);
  const num = (n, size, col, cx, y) => xl(IL, String(n), size, col, "north_west", Math.round(cx - 0.29 * size * String(n).length), y);
  const crest = (l) => `https://a.espncdn.com/i/teamlogos/soccer/500/${l.athlete.team.id}.png`;
  img(`https://a.espncdn.com/i/leaguelogos/soccer/500-dark/${LG_LOGO[L.k]}.png`, 150, "north_east", 60, 150);
  xl(IL, sub, fitS(sub, 620, 38), "FFD400", "north_east", 230, 232);
  const g0 = Math.round(top[0].value);
  img(crest(top[0]), 210, "north_east", 90, 385);
  xl(IL, names[0][0], fitS(names[0][0], 460, 70), "140A28", "north_east", 360, 405);
  xl(IL, names[0][1], 40, "3C1E46", "north_east", 360, 500);
  num(g0, 170, "140A28", 205, 360);
  const lab = g0 === 1 ? "هدف" : g0 === 2 ? "هدفان" : g0 <= 10 ? "أهداف" : "هدفًا";
  xl(IL, lab, 40, "140A28", "north_west", Math.round(205 - 0.27 * 40 * lab.length), 565);
  for (let i = 1; i < 5; i++) { const y = 670 + (i - 1) * 150, l = top[i];
    num(rk[i], 48, "140A28", 980, y + 36);
    img(crest(l), 96, "north_east", 164, y + 17);
    xl(IL, names[i][0], fitS(names[i][0], 430, 50), "FFFFFF", "north_east", 290, y + 5);
    xl(IL, names[i][1], 32, "BEC3E1", "north_east", 290, y + 72);
    num(Math.round(l.value), 70, "FFFFFF", 200, y + 22); }
  const lines = top.map((l, i) => `${["🥇", "🥈", "🥉"][rk[i] - 1] || rk[i] + "."} ${names[i][0]} (${names[i][1]}) - ${goalsAr(Math.round(l.value))}`);
  const msg = `⚽ ترتيب هدافي ${L.ar}\n\n${lines.join("\n")}\n\n#[[${L.ar}]] #ترتيب_الهدافين ${TAIL}`;
  if (SC_CAPTURE) { const im = await xurlBig("br/scorers2_base", IL); SC_CAPTURE.res = { image: im, lead: `⚽ هداف المسابقة: ${names[0][0]} (${names[0][1]}) - ${goalsAr(g0)}`, msg }; return; } // album capture (no post)
  await send2(env, "scorers", (await resolveCheap(msg, env)), dry, out, await xurlBig("br/scorers2_base", IL));
}
async function standingsRun(env, dry = false, force = false) {
  const out = [], now = Date.now(), yest = ymd(new Date(now - 86400000)), today = ymd(new Date(now)), tom = ymd(new Date(now + 86400000));
  for (const L of ESPN_LG.filter((x) => x.dom || x.k === "uefa.champions")) {
    if (env.TABLE_V2 === "true" && T2_COMPS.some((c) => c.lg === L.k)) continue; // table card v2 owns this competition
    const ev = await espnEvents(env, L.k, `${yest}-${tom}`, 3000);
    const playedY = ev.some((e) => ymd(new Date(e.date)) === yest && e.st === "post");
    const upcoming = ev.some((e) => [today, tom].includes(ymd(new Date(e.date))));
    if (!force && (!playedY || upcoming)) continue;
    const sk = `st:${L.k}:${yest}`; if (!dry && (await env.STATE.get(sk))) continue;
    let rows = [];
    if (L.src === "tsdb") { // full Algerian table from English Wikipedia's season article (Sports table module)
      const y0 = new Date(now).getUTCMonth() >= 6 ? new Date(now).getUTCFullYear() : new Date(now).getUTCFullYear() - 1;
      try {
        const j = await (await fetch(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(`${y0}–${String(y0 + 1).slice(2)} Algerian Ligue Professionnelle 1`)}&prop=wikitext&format=json&redirects=1&formatversion=2`, EH)).json();
        const w = j.parse?.wikitext || "", i = w.indexOf("Sports table"); if (i < 0) continue;
        const t = w.slice(i, i + 9000);
        const upd = Date.parse((t.match(/\|update\s*=\s*([^\n|<]+)/) || [])[1] || "");
        if (!force && !(upd >= Date.parse(yest.slice(0, 4) + "-" + yest.slice(4, 6) + "-" + yest.slice(6, 8)))) continue; // wiki not updated yet, retry later
        const order = ((t.match(/\|team_order\s*=\s*([^\n]+)/) || [])[1] || "").split(",").map((x) => x.trim()).filter(Boolean);
        const num = (k, c) => +((t.match(new RegExp(`\\|${k}_${c}\\s*=\\s*(\\d+)`)) || [])[1] || 0);
        rows = order.map((c, r) => { const wn = num("win", c), dr = num("draw", c), ls = num("loss", c);
          const nm = ((t.match(new RegExp(`\\|name_${c}\\s*=\\s*\\[\\[([^\\]|]+)`)) || [])[1] || c).trim();
          return { t: nm, p: 3 * wn + dr, g: wn + dr + ls, d: num("gf", c) - num("ga", c), r: r + 1 }; });
      } catch { continue; }
    } else {
      let j; try { j = await (await fetch(`https://site.api.espn.com/apis/v2/sports/soccer/${L.k}/standings`, EH)).json(); } catch { continue; }
      const en = j.children?.[0]?.standings?.entries || [];
      const st = (e, n) => (e.stats || []).find((s) => s.name === n)?.value ?? 0;
      rows = en.map((e) => ({ t: e.team?.displayName, p: st(e, "points"), g: st(e, "gamesPlayed"), d: st(e, "pointDifferential"), r: st(e, "rank") }))
        .sort((a, b) => (a.r || 99) - (b.r || 99) || b.p - a.p || b.d - a.d);
    }
    if (!rows.length) continue;
    const medal = (i) => ["🥇", "🥈", "🥉"][i] || `${i + 1}.`;
    const pts = (n) => (n >= 3 && n <= 10 ? `${n} نقاط` : `${n} نقطة`);
    const lines = rows.map((r, i) => `${medal(i)} ${tr(r.t)} - ${pts(r.p)}`);
    const rnd = Math.max(...rows.map((r) => r.g));
    const note = "";
    const msg = await resolveCheap(`📊 ترتيب ${L.ar} بعد الجولة ${rnd}${note}\n\n${lines.join("\n")}\n\n#[[${L.ar}]] #ترتيب_الدوري ${TAIL}`, env);
    const it = (await resolveCheap(rows.map((r, i) => `${i + 1}. ${tr(r.t)} - ${pts(r.p)}`).join("\n"), env)).split("\n");
    const IL = []; xl(IL, `${L.ar} - الجولة ${rnd}`, 44, "FFFFFF", "north", 0, 208);
    const cols = it.length > 24 ? 3 : it.length > 10 ? 2 : 1, per = Math.ceil(it.length / cols), fs = Math.min(36, Math.floor(600 / per / 1.32));
    for (let c = 0; c < cols; c++) { const part = it.slice(c * per, (c + 1) * per).join("\n");
      xl(IL, part, cols === 3 ? 22 : cols > 1 ? Math.min(fs, 30) : fs, "FFFFFF", "north_east", cols === 3 ? 55 + c * 335 : cols > 1 ? 70 + c * 500 : 110, 290, `_left_line_spacing_${cols === 3 ? 4 : cols > 1 ? Math.round(fs * 0.25) : -2}`); }
    await send2(env, "standings", msg, dry, out, await xurlBig("table", IL));
    if (!dry) await env.STATE.put(sk, "1", { expirationTtl: 604800 });
    try { await scorersCard(env, L, dry, out); } catch {}
    if (dry && force) return out;
  }
  return out;
}

async function scorersRun(env, dry = false) {
  const out = [], d = new Date(), season = d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1, wk = "sc:" + ymd(d);
  if (!dry && (await env.STATE.get(wk))) return out;
  const blocks = [], lead = [];
  for (const L of ESPN_LG.filter((x) => x.dom && !x.src)) {
    try {
      const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${L.k}/statistics`, EH)).json();
      const cat = (j.stats || []).find((c) => c.name === "goalsLeaders");
      const top = (cat?.leaders || []).slice(0, 5); if (!top.length) continue;
      const rows = top.filter((l) => l.athlete?.displayName).map((l, i) => `${i + 1}. ${pl(l.athlete.displayName, l.athlete.team?.displayName || "")}: ${goalsAr(Math.round(l.value))}`);
      if (rows.length) { blocks.push(`🏆 ${L.ar}\n${rows.join("\n")}`); lead.push(`${L.ar.replace("الدوري ", "")}: ${rows[0].replace(/^1\.\s*/, "")}`); }
    } catch {}
  }
  if (!blocks.length) return out;
  const msg = await resolveCheap(`⚽ ترتيب الهدافين هذا الأسبوع\n\n${blocks.join("\n\n")}\n\n#ترتيب_الهدافين ${TAIL}`, env);
  const IL = []; xl(IL, "متصدرو الهدافين في الدوريات الكبرى", 42, "FFFFFF", "north", 0, 215); xl(IL, await resolveCheap(lead.join("\n"), env), 42, "FFFFFF", "north_east", 100, 330, "_left_line_spacing_40");
  await send2(env, "scorers", msg, dry, out, await xurlBig("scorers", IL));
  if (!dry) await env.STATE.put(wk, "1", { expirationTtl: 604800 });
  return out;
}
