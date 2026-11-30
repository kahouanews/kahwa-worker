    blocks.push(`🏆 ${L.ar}\n` + ev.map((e) => `⚽ ${tr(e.home)} × ${tr(e.away)}\n${times3(e.date)}`).join("\n"));
  }
  if (!blocks.length) return out;
  const head = `📅 أبرز مباريات اليوم ${DAYS_AR[now.getUTCDay()]} ${now.getUTCDate()} ${MON_DZ[now.getUTCMonth()]} ${now.getUTCFullYear()}`;
  const msg = await resolveCheap(`${head}\n\n${blocks.join("\n\n")}\n\n#أبرز_مباريات_اليوم ${TAIL}`, env);
  const pk = (e) => (popular(e.home) || popular(e.away) ? 2 : 0) + (e.pop ? 1 : 0);
  const pick = all.slice().sort((a, b) => pk(b) - pk(a)).slice(0, 6).sort((a, b) => a.date.localeCompare(b.date));
  const nm = (await resolveCheap(pick.map((e) => `${tr(e.home)} × ${tr(e.away)}`).join("\n"), env)).split("\n");
  const IL = []; xl(IL, `${DAYS_AR[now.getUTCDay()]} ${now.getUTCDate()} ${MON_DZ[now.getUTCMonth()]} ${now.getUTCFullYear()}`, 40, "FFFFFF", "north", 0, 212);
  const step = pick.length ? Math.min(118, Math.floor(650 / pick.length)) : 0;
  pick.forEach((e, i) => {
    xl(IL, nm[i], csz(nm[i], 900, 40), "FFFFFF", "north", 0, 300 + i * step);
    xl(IL, `غرينتش ${hhmm(e.date, 0)}`, 34, "FFD400", "north", 0, 300 + i * step + 50); xl(IL, `الجزائر ${hhmm(e.date, 1)}`, 24, "DDE2F0", "north", 290, 300 + i * step + 56); xl(IL, `السعودية ${hhmm(e.date, 3)}`, 24, "DDE2F0", "north", -290, 300 + i * step + 56);
  });
  if (!dry && all.some((e) => isTopMatch(e.home, e.away))) await spBig(env); // big-match day -> 15 stories
  await send2(env, "fixtures", msg, dry, out, await xurlBig("fixtures", IL));
  if (!dry) await env.STATE.put(fk, "1", { expirationTtl: 172800 });
  return out;
}

async function coachOf(env, team) {
  const k = "coach2:" + team; const c = await env.STATE.get(k); if (c !== null) return c;
  let name = "";
  try {
    const H = { headers: { "user-agent": "KahwaBot/1.0 (monobb558@gmail.com)" } };
    // national teams: the "<team> football club" search returns "List of football clubs in ..." (no manager) — try the national-team page first
    const isNT = (() => { try { return !!NAT_ISO[teamKey(team).k]; } catch { return false; } })();
    const queries = isNT ? [team + " national football team", team + " football club"] : [team + " football club"];
    for (const q of queries) {
      if (name) break;
      const s = await (await fetch(`https://en.wikipedia.org/w/api.php?action=query&format=json&list=search&srlimit=3&srsearch=${encodeURIComponent(q)}`, H)).json();
      const hit = (s.query?.search || []).find((x) => !/^List of/i.test(x.title));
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