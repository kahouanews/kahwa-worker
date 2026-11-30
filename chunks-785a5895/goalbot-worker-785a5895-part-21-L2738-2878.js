        return { t: `✅ ${tr(W)} ✖️ ${tr(L)} (${sc})`, i: `${tr(W)}  (${sc})  ${tr(L)}` }; });
      const rnd = roundAr(ko[0].slug);
      const msg = await resolveCheap(`🗺️ خريطة ${C.ar}${rnd ? " - " + rnd : ""}\nالمتأهلون:\n\n${rows.map((r) => r.t).join("\n")}\n\n#[[${C.ar}]] ${TAIL}`, env);
      const it = (await resolveCheap(rows.map((r) => r.i).join("\n"), env)).split("\n");
      const ttl = `خريطة ${C.ar}${rnd ? " - " + rnd : ""}`; const IL = []; xl(IL, ttl, csz(ttl, 1500, 40), "FFFFFF", "north", 0, 212);
      const cols = it.length > 9 ? 2 : 1, per = Math.ceil(it.length / cols), fs = cols > 1 ? 26 : 36;
      for (let c = 0; c < cols; c++) xl(IL, it.slice(c * per, (c + 1) * per).join("\n"), fs, "FFFFFF", "north_east", cols > 1 ? 70 + c * 500 : 110, 300, `_left_line_spacing_${cols > 1 ? 8 : 6}`);
      xl(IL, "المتأهل على اليمين", 26, "FFD400", "south", 0, 120);
      await send2(env, "cupmap", msg, dry, out, await xurlBig("qual", IL));
      if (!dry) await env.STATE.put(mk, "1", { expirationTtl: 2592000 });
    }
  }
  return out;
}


// ---- Visual cup bracket (R16 -> final) from Wikipedia "NTeamBracket" templates; base kahwa_bracket (card-space/bracket_base.py) ----
// Posted ONCE per completed round (user rule 2026-10-26): when a round has every tie decided and that round wasn't posted yet.
const BR_SLOTS = {"r16_L0a": [63, 262, 114, 135], "r16_L0b": [63, 298, 114, 135], "r16_L1a": [63, 440, 114, 135], "r16_L1b": [63, 476, 114, 135], "r16_L2a": [63, 618, 114, 135], "r16_L2b": [63, 654, 114, 135], "r16_L3a": [63, 796, 114, 135], "r16_L3b": [63, 832, 114, 135], "qf_L0a": [220, 351, 100, 285], "qf_L0b": [220, 387, 100, 285], "qf_L1a": [220, 707, 100, 285], "qf_L1b": [220, 743, 100, 285], "sf_La": [367, 529, 94, 429], "sf_Lb": [367, 565, 94, 429], "r16_R0a": [1017, 262, 114, 945], "r16_R0b": [1017, 298, 114, 945], "r16_R1a": [1017, 440, 114, 945], "r16_R1b": [1017, 476, 114, 945], "r16_R2a": [1017, 618, 114, 945], "r16_R2b": [1017, 654, 114, 945], "r16_R3a": [1017, 796, 114, 945], "r16_R3b": [1017, 832, 114, 945], "qf_R0a": [860, 351, 100, 795], "qf_R0b": [860, 387, 100, 795], "qf_R1a": [860, 707, 100, 795], "qf_R1b": [860, 743, 100, 795], "sf_Ra": [713, 529, 94, 651], "sf_Rb": [713, 565, 94, 651], "f_a": [525, 529, 140, 610], "f_b": [525, 565, 140, 610], "champ": [540, 338, 214, 0]}; // key -> [name_cx, top_y, name_w, score_cx]
const BR_W = { r16: 185, qf: 165, sf: 125, f: 210, champ: 210 };
const BR_PAGES = { "uefa.champions": "UEFA Champions League knockout phase", "uefa.europa": "UEFA Europa League knockout phase",
  "uefa.europa.conf": "UEFA Conference League knockout phase", "caf.champions": "CAF Champions League knockout stage", "caf.confed": "CAF Confederation Cup knockout stage", "ita.coppa_italia": "Coppa Italia" };
function parseBracket(w) {
  const i = w.search(/\{\{\s*\d+TeamBracket/); if (i < 0) return null;
  let depth = 0, j = i; for (; j < w.length; j++) { if (w.startsWith("{{", j)) { depth++; j++; } else if (w.startsWith("}}", j)) { depth--; j++; if (!depth) break; } }
  const t = w.slice(i, j + 1).replace(/<!--[\s\S]*?-->/g, "");
  if (/\|\s*RD\d+-team\d+\s*=/.test(t)) { // named-parameter style (e.g. 8TeamBracket-2Leg)
    const clean = (v) => { v = v || ""; for (let k = 0; k < 4; k++) v = v.replace(/\{\{\s*nowrap\s*\|((?:[^{}]|\{\{[^{}]*\}\})*)\}\}/gi, "$1"); return v.replace(/\{\{[^{}]*\}\}/g, "").replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1").replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/<[^>]+>/g, "").trim(); };
    const P = {}; for (const m of t.matchAll(/^\s*\|\s*(RD\d+-(?:team|score)[\w-]*)\s*=\s*(.*)$/gm)) P[m[1]] = m[2];
    const out = [];
    for (let r = 1; P[`RD${r}-team1`] !== undefined || P[`RD${r}-team01`] !== undefined; r++)
      for (let k = 1; ; k += 2) {
        const key = (n) => (P[`RD${r}-team${n}`] !== undefined ? n : String(n).padStart(2, "0"));
        if (P[`RD${r}-team${key(k)}`] === undefined) break;
        const side = (n) => { const raw = P[`RD${r}-team${key(n)}`] || "", sc = P[`RD${r}-score${key(n)}-agg`] ?? P[`RD${r}-score${key(n)}`] ?? "";
          return { t: clean(raw).replace(/'''/g, "").replace(/\s*\(.*?\)\s*/g, "").trim(), w: raw.includes("'''"), s: clean(sc).replace(/'''/g, "").trim() }; };
        out.push([side(k), side(k + 1)]);
      }
    return out;
  }
  const seeds = /\|\s*seeds\s*=\s*(y|yes)/i.test(t), above = /\|\s*above\s*=\s*(y|yes)/i.test(t);
  const rows = [];
  for (let line of t.split("\n")) {
    if (!/^\s*\|/.test(line) || /^\s*\|[^|]*=/.test(line.replace(/\[\[[^\]]*\]\]|\{\{[^}]*\}\}/g, ""))) continue;
    line = line.replace(/\{\{[^{}]*\}\}/g, "").replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1").replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/<[^>]+>/g, "");
    const f = line.trim().replace(/^\|/, "").split("|").map((x) => x.trim()); if (above) f.shift(); else if (f[0] === "") f.shift();
    const per = f.length / 2; if (per < 2 || per !== Math.floor(per)) continue;
    const side = (k) => { const a = f.slice(k * per, (k + 1) * per), nm = a[seeds ? 1 : 0] || "", sc = a.slice(seeds ? 2 : 1);
      return { t: nm.replace(/'''/g, "").replace(/\s*\(.*?\)\s*/g, "").trim(), w: nm.includes("'''"), s: (sc[sc.length - 1] || "").replace(/'''/g, "").replace(/\s+/g, " ").trim() }; };
    rows.push([side(0), side(1)]);
  }
  return rows;
}
async function bracketRun__0(env, dry = false, only = null, y0f = null) {
  const out = [], d = new Date(), y0 = y0f || (d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1);
  const dzb = cxDZ(Date.now()), brOn = (c) => { const F = BR_FIXED[c.k]; return F ? cxFlag(env, F.flag) && (only || (dzb >= F.from && dzb <= F.to)) : !!BR_PAGES[c.k]; };
  for (const C of [...CUPS, ...CUPS_WIN.filter((c) => BR_FIXED[c.k])].filter((c) => brOn(c) && (!only || c.k === only))) { BAN_UAE_NT = uaeOk(env, C.k);
    let w = "";
    try { const j = await (await fetch(`https://en.wikipedia.org/w/api.php?action=parse&page=${encodeURIComponent(BR_FIXED[C.k] ? BR_FIXED[C.k].title : `${y0}–${String(y0 + 1).slice(2)} ${BR_PAGES[C.k]}`)}&prop=wikitext&format=json&redirects=1&formatversion=2`, EH)).json(); w = j.parse?.wikitext || ""; } catch { continue; }
    const rows = parseBracket(w); if (!rows || rows.length < 7) continue;
    if (rows.some((m) => m.some((x) => isBanned(x.t || "")))) { out.push({ lg: C.k, skip: "banned team in bracket" }); continue; } // UAE/Israel: whole bracket skipped
    const last = rows.slice(-15), n = last.length;
    const R = n >= 15 ? { r16: last.slice(0, 8), qf: last.slice(8, 12), sf: last.slice(12, 14), f: last[14] } : { r16: [], qf: last.slice(-7, -3), sf: last.slice(-3, -1), f: last[last.length - 1] };
    const done = (list) => list.length > 0 && list.every((m) => m[0].t && m[1].t && (m[0].w || m[1].w));
    const rounds = [["r16", R.r16], ["qf", R.qf], ["sf", R.sf], ["f", [R.f]]].filter(([, l]) => done(l)).map(([k]) => k);
    if (!rounds.length) continue;
    const sig = rounds.join(","), sk = `br:${C.k}:${y0}`;
    if (!dry && (await env.STATE.get(sk)) === sig) continue; // already posted after this round
    const put = [];
    const place = (round, list, per) => list.forEach((m, i) => { const sd = i < per ? "R" : "L", k = i % per;
      m.forEach((x, ab) => x.t && put.push({ key: round === "sf" ? `sf_${sd}${ab ? "b" : "a"}` : `${round}_${sd}${k}${ab ? "b" : "a"}`, w: BR_W[round], x })); });
    place("r16", R.r16, 4); place("qf", R.qf, 2); place("sf", R.sf, 1);
    R.f.forEach((x, ab) => x.t && put.push({ key: ab ? "f_b" : "f_a", w: BR_W.f, x }));
    const champ = R.f.find((x) => x.w && x.t); if (champ) put.push({ key: "champ", w: BR_W.champ, x: { ...champ, s: "" }, c: true });
    const names = (await resolveCheap(put.map((p) => tr(p.x.t)).join("\n"), env)).split("\n");
    const IL = []; xl(IL, C.ar, 32, "FFFFFF", "north", 0, 150);
    if (CAF_LG.has(C.k) && CAF_EMB_ON) IL.push(cafMarkL(CAF_LG_KEY[C.k], 170, "north", 0, 700));
    const vy = (ty, sz) => ty + Math.max(0, Math.round((36 - sz * 1.55) / 2));
    const BR_SHORT = { "باريس سان جيرمان": "باريس س.ج", "ماميلودي صنداونز": "صنداونز", "أتلتيكو مدريد": "أتلتيكو", "بايرن ميونخ": "بايرن", "الترجي الرياضي التونسي": "الترجي", "الأهلي المصري": "الأهلي", "الزمالك المصري": "الزمالك", "النهضة البركانية": "نهضة بركان", "الوداد الرياضي": "الوداد", "الرجاء الرياضي": "الرجاء", "توتنهام هوتسبير": "توتنهام", "سبورتينغ لشبونة": "سبورتينغ", "نيوكاسل يونايتد": "نيوكاسل", "مانشستر يونايتد": "مان يونايتد", "مانشستر سيتي": "مان سيتي", "باير ليفركوزن": "ليفركوزن", "بوروسيا دورتموند": "دورتموند", "مولودية الجزائر": "المولودية", "اتحاد العاصمة": "اتحاد العاصمة", "شباب بلوزداد": "بلوزداد", "شبيبة القبائل": "الشبيبة" };
    const shortNm = (n) => { n = BR_SHORT[n] || n; if ([...n].length > 15) { const w = n.split(" "); n = w.length > 2 ? w.slice(0, 2).join(" ") : n; } return n; };
    put.forEach((p, i) => { const [cx, ty, nw, scx] = BR_SLOTS[p.key], nm = p.c ? names[i] : shortNm(names[i]);
      if (p.c) { const sz = Math.max(16, Math.min(26, Math.floor((nw - 8) / (0.52 * Math.max(1, [...nm].length))))); xl(IL, nm, sz, "0A0A14", "north", cx - 540, ty + Math.max(0, Math.round((36 - sz * 1.55) / 2))); return; }
      const sz = Math.max(10, Math.min(17, Math.floor((nw - 10) / (0.56 * Math.max(1, [...nm].length)))));
      xl(IL, nm, sz, p.x.w ? "FFFFFF" : p.x.s ? "8A93A6" : "FFFFFF", "north", cx - 540, vy(ty, sz));
      if (p.x.s) { const sv = p.x.s.replace(/\s*\(.*$/, ""), ss = sv.length > 2 ? 13 : 18; xl(IL, sv, ss, p.x.w ? "FFD400" : "8A93A6", "north", scx - 540, vy(ty, ss)); } });
    { const pa = (R.f[0].s.match(/\((\d+)\)/) || [])[1], pb = (R.f[1].s.match(/\((\d+)\)/) || [])[1];
      if (pa && pb) xl(IL, `ركلات الترجيح ${Math.max(+pa, +pb)} مقابل ${Math.min(+pa, +pb)}`, 20, "FFD400", "north", 0, BR_SLOTS.f_b[1] + 48); }
    const RN = { r16: "ثمن النهائي", qf: "ربع النهائي", sf: "نصف النهائي", f: "النهائي" }, lastR = rounds[rounds.length - 1];
    const block = (title, list) => list.filter((m) => m[0].t && m[1].t).length ? `${title}:\n` + list.filter((m) => m[0].t && m[1].t).map((m) => `${m[0].w ? "✅ " : ""}${tr(m[0].t)} ${m[0].s} - ${m[1].s} ${tr(m[1].t)}${m[1].w ? " ✅" : ""}`.replace(/ {2,}/g, " ")).join("\n") : "";
    const txt = [block("ثمن النهائي", R.r16), block("ربع النهائي", R.qf), block("نصف النهائي", R.sf), block("النهائي", [R.f])].filter(Boolean).join("\n\n");
    const head = champ ? `🏆 ${tr(champ.t)} بطل ${C.ar}` : `🗺️ خريطة ${C.ar} بعد نهاية ${RN[lastR]}`;
    const msg = await resolveCheap(`${head}\n\n${txt}\n\n#[[${C.ar}]] ${TAIL}`, env);
    const bimg = await xurlBig(n >= 15 ? "bracket" : "bracket8", IL);
    await cxPublish(env, "bracket", msg, bimg, dry ? "" : "@card", dry, out, { lg: C.k }); // 9:16 made only if the story plan accepts it
    if (!dry) await env.STATE.put(sk, sig, { expirationTtl: 31536000 });
  }
  return out;
}

async function fixturesRun(env, dry = false) {
  const out = [], now = new Date(), day = ymd(now), fk = "fx:" + day;
  if (!dry && env.FIXTURES_CARD !== "true") { try { out.push({ fpDaily: await fpDaily(env) }); } catch {} return out; } // audit 2026-10-28: big-match day (story cap 15) + feed-plan mega windows still need the 07:00 fixture fetch // user 2026-10-26/27: no fixtures photo card (replaced by the fixtures reel)
  if (!dry && (await env.STATE.get(fk))) return out;
  const blocks = [], all = []; let total = 0;
  for (const L of ESPN_LG) {
    let ev = (await espnEvents(env, L.k, day, 1800)).filter((e) => ymd(new Date(e.date)) === day && e.home && e.away);
    ev.sort((a, b) => (b.pop || popular(b.home) || popular(b.away)) - (a.pop || popular(a.home) || popular(a.away)) || a.date.localeCompare(b.date));
    ev = ev.slice(0, Math.max(0, 22 - total)); if (!ev.length) continue; total += ev.length;
    ev.sort((a, b) => a.date.localeCompare(b.date)); all.push(...ev);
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