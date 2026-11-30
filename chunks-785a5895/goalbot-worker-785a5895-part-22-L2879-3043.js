      const title = hit?.title;
      if (!title) continue;
      const j = await (await fetch(`https://en.wikipedia.org/w/api.php?action=parse&format=json&prop=wikitext&section=0&redirects=1&page=${encodeURIComponent(title)}`, H)).json();
      const m = (j.parse?.wikitext?.["*"] || "").match(/\|\s*(?:manager|head ?coach|coach)\s*=\s*([^\n]*)/i);
      if (m) { const l = m[1].match(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/); name = (l ? l[1] : m[1].replace(/<[^>]*>|\{\{[^}]*\}\}/g, "")).replace(/\s*\(.*?\)\s*/g, "").trim(); }
    }
  } catch {}
  if (name.length > 40 || /[{}|=]/.test(name)) name = "";
  await env.STATE.put(k, name, { expirationTtl: name ? 259200 : 21600 });
  return name;
}
const POSRANK = { G: 0, D: 1, M: 2, F: 3 };
const POSGRP_AR = ["حراسة", "دفاع", "وسط", "هجوم"];
const groupedLines = (lines, xi) => { const out = []; let g = -1; lines.forEach((ln, i) => { const gi = POSRANK[xi[i].pos] ?? 3; if (gi !== g) { g = gi; out.push(`— ${POSGRP_AR[gi]} —`); } out.push(ln); }); return out.join("\n"); };
const FMUA = { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", "accept": "application/json" } };
const ymdShift = (y, n) => ymd(new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)) + n * 86400000));
async function fotmobReferee(env, home, away, dateYmd) { // -> {name, country, cc} | null; FotMob (free, no key); cached per match in KV 48h; fail-closed null
  const hk = teamKey(home).k, ak = teamKey(away).k;
  if (!hk || !ak) return null;
  const key = `ref:${hk}::${ak}:${dateYmd}`;
  try { const c = await env.STATE.get(key); if (c) { const j = JSON.parse(c); return j && j.name ? j : null; } } catch {}
  let ref = null;
  try {
    for (const d of [dateYmd, ymdShift(dateYmd, 1), ymdShift(dateYmd, -1)]) {
      const j = await (await fetch(`https://www.fotmob.com/api/data/matches?date=${d}`, FMUA)).json();
      let mid = null;
      for (const lg of (j?.leagues || [])) { for (const m of (lg.matches || [])) { const mh = teamKey(m.home?.name || "").k, ma = teamKey(m.away?.name || "").k; if ((mh === hk && ma === ak) || (mh === ak && ma === hk)) { mid = m.id; break; } } if (mid) break; } // either orientation (a source may list home/away swapped)
      if (!mid) continue;
      const det = await (await fetch(`https://www.fotmob.com/api/data/matchDetails?matchId=${mid}`, FMUA)).json();
      const r = det?.content?.matchFacts?.infoBox?.Referee;
      if (r?.text) ref = { name: r.text, country: r.country || "", cc: r.countryCode || "" };
      break;
    }
  } catch {}
  try { await env.STATE.put(key, JSON.stringify(ref || { miss: 1 }), { expirationTtl: 172800 }); } catch {}
  return ref;
}
async function refereeLine(env, home, away, dateYmd) { // -> "⚽ الحكم: سيموني سوزا (إيطاليا)" | ""; fail-closed: omitted when the name cannot be rendered in Arabic
  const ref = await fotmobReferee(env, home, away, dateYmd);
  if (!ref || !ref.name) return "";
  const raw = `⚽ الحكم: ${pl(ref.name, ref.country || "")}${ref.country ? ` (${tr(ref.country)})` : ""}`;
  const line = await resolve(raw, env);
  if (!line || /\{\{/.test(line) || /[A-Za-z]/.test(line)) return "";
  return line;
}
async function lineupRun(env, dry = false) {
  const out = [], day = ymd(new Date());
  for (const L of ESPN_LG.filter((x) => !x.src)) {
    const ev = await espnEvents(env, L.k, day);
    for (const e of ev) {
      const mins = (Date.parse(e.date) - Date.now()) / 60000;
      if (e.st !== "pre" || mins > 75 || mins < -5 || !(popular(e.home || "") || popular(e.away || ""))) continue;
      if (!dry && (await env.STATE.get("lu:" + e.id))) continue;
      const eid = String(e.id).startsWith("fm") ? await espnIdFor(env, L.k, day, e.home, e.away) : e.id; // FotMob-first (2026-11-16): lineups still come from the ESPN summary, so resolve the ESPN event id on demand
      if (!eid) continue;
      let j; try { j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${L.k}/summary?event=${eid}`, EH)).json(); } catch { continue; }
      const ro = (j.rosters || []).map((r) => ({ team: r.team?.displayName, home: r.homeAway === "home", f: r.formation, xi: (r.roster || []).filter((p) => p.starter).map((p) => ({ n: p.athlete?.displayName, j: p.jersey, pos: (p.athlete?.position || {}).abbreviation || "" })) }));
      if (ro.length !== 2 || ro.some((r) => r.xi.length !== 11)) continue;
      ro.sort((a, b) => b.home - a.home);
      for (const r of ro) { r.xi.sort((a, b) => (POSRANK[a.pos] ?? 9) - (POSRANK[b.pos] ?? 9) || (a.j || 99) - (b.j || 99)); r.coach = await coachOf(env, r.team); }
      const side = (r, ic) => `${ic} ${tr(r.team)}${r.f ? ` (${r.f})` : ""}:\n${r.xi.map((p) => `${p.j}. ${pl(p.n, r.team)}`).join("، ")}${r.coach ? `\n🎽 المدرب: ${pl(r.coach, r.team)}` : ""}`;
      const refLine = await refereeLine(env, ro[0].team, ro[1].team, ymd(new Date(e.date))); // owner 2026-11-15: referee on the lineup caption (FotMob)
      const msg = await resolveCheap(`📋 التشكيلة الرسمية | ${tr(ro[0].team)} × ${tr(ro[1].team)}\n🏆 ${L.ar}\n\n${side(ro[0], "🔵")}\n\n${side(ro[1], "⚪")}${refLine ? `\n\n${refLine}` : ""}\n\n${times3(e.date)}\n\n#[[${tr(ro[0].team)}]] #[[${tr(ro[1].team)}]] #[[${L.ar}]] #التشكيلة_الرسمية ${TAIL}`, env);
      const im = (await resolveCheap([tr(ro[0].team), tr(ro[1].team), ro[0].xi.map((p) => `${p.j}. ${pl(p.n, ro[0].team)}`).join("\n"), ro[1].xi.map((p) => `${p.j}. ${pl(p.n, ro[1].team)}`).join("\n"), ro[0].coach ? pl(ro[0].coach, ro[0].team) : "-", ro[1].coach ? pl(ro[1].coach, ro[1].team) : "-"].join("\n@@\n"), env)).split("\n@@\n");
      const IL = []; const LR = (f) => (f ? " \u202A" + f + "\u202C" : "");
      xl(IL, L.ar, 32, "FFD400", "north", 0, 152); // competition name (owner 2026-11-14: world-class cards carry it)
      const flagL = async (team, gx, y) => { const cr = await crestFor(env, team); if (!cr) return; IL.push(cr.flag ? `l_fetch:${b64u(cr.u)},w_84,h_56,c_fit,r_6/fl_layer_apply,g_north,x_${gx},y_${y}` : `l_fetch:${b64u(cr.u)},w_84,h_84,c_pad,b_rgb:00000000/fl_layer_apply,g_north,x_${gx},y_${y}`); };
      await flagL(ro[0].team, 270, 176); await flagL(ro[1].team, -270, 176);
      xl(IL, `${im[0]}${LR(ro[0].f)}`, csz(im[0], 380, 40), "FFD400", "north_east", 80, 240); xl(IL, `${im[1]}${LR(ro[1].f)}`, csz(im[1], 380, 40), "FFD400", "north_west", 80, 240);
      xl(IL, groupedLines(im[2].split("\n"), ro[0].xi), 24, "FFFFFF", "north_east", 80, 295, "_left_line_spacing_-8"); xl(IL, groupedLines(im[3].split("\n"), ro[1].xi), 24, "FFFFFF", "north_west", 80, 295, "_right_line_spacing_-8");
      if (ro[0].coach) xl(IL, `المدرب: ${im[4]}`, csz(im[4] + "xxxxxxx", 420, 32), "FFD400", "north_east", 80, 908);
      if (ro[1].coach) xl(IL, `المدرب: ${im[5]}`, csz(im[5] + "xxxxxxx", 420, 32), "FFD400", "north_west", 80, 908);
      xl(IL, `الجزائر ${hhmm(e.date, 1)} | غرينتش ${hhmm(e.date, 0)} | السعودية ${hhmm(e.date, 3)}`, 24, "FFFFFF", "north", 0, 958);
      if (CAF_LG.has(L.k) && CAF_EMB_ON) IL.push(cafMarkL(CAF_LG_KEY[L.k], 88, "north_west", 378, 46)); // official competition logo between the KAHWA badge and the title
      CAP_EXEMPT = isTopMatch(e.home, e.away); const topLu = CAP_EXEMPT, n0 = out.length;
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