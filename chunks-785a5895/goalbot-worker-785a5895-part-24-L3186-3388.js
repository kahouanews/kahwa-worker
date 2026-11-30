  if (n === p) return true;
  if (!n.startsWith(p)) return false;
  const r = n.slice(p.length);
  return r.startsWith(" Grp") || r.startsWith(" -") || /^ [A-D] Grp\./.test(r);
}
function fmMatchLeagues(j, lg) { // FotMob leagues of one day bundle that belong to ESPN lg
  const m = FM_LG[lg]; if (!m) return [];
  return (j?.leagues || []).filter((L) => L.ccode === m[1] && fmNameOk(L.name || "", m[0]) && !(m[2] && (L.name || "").startsWith(m[2]))).flatMap((L) => L.matches || []);
}
async function fmDayBundle(env, ymd) { // FotMob day bundle, cached 15 min under fmday:<ymd> (shared by all leagues)
  const key = "fmday:" + ymd;
  try { const c = await env.STATE.get(key, "json"); if (c) return c; } catch {}
  let j = null;
  try { const r = await fetch(`https://www.fotmob.com/api/data/matches?date=${ymd}`, FMUA); if (r.ok) j = await r.json(); } catch {}
  if (j?.leagues) { try { await env.STATE.put(key, JSON.stringify(j), { expirationTtl: 900 }); } catch {} }
  return j;
}
const fmDays = (dates) => { if (!dates.includes("-")) return [dates]; const [a, b] = dates.split("-"), out = [];
  for (let t = Date.UTC(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6, 8)); t <= Date.UTC(+b.slice(0, 4), +b.slice(4, 6) - 1, +b.slice(6, 8)); t += 86400000) out.push(new Date(t).toISOString().slice(0, 10).replace(/-/g, "")); return out; };
async function fotmobDay(env, lg, ymd) { // -> t2Day-shaped events; [] when the league has none that day; null ONLY when FotMob is unreachable
  let loaded = false; const seen = new Set(), out = [];
  for (const d of [ymd, ymdShift(ymd, -1)]) { // previous day too: a 23:00Z kickoff is the NEXT Algiers day
    const j = await fmDayBundle(env, d); if (!j) continue; loaded = true;
    for (const mt of fmMatchLeagues(j, lg)) {
      const st = mt.status || {}, ko = Date.parse(st.utcTime || "");
      if (!ko || t2ymdDZ(ko) !== ymd || seen.has(mt.id)) continue; seen.add(mt.id);
      const done = !!st.finished;
      out.push({ id: "fm" + mt.id, ko, st: done ? "post" : st.started ? "in" : "pre", done, name: st.reason?.long || "", teams: [], home: mt.home?.name || "", away: mt.away?.name || "" }); // home/away names: table2Tick stale check resolves them to ESPN ids (FotMob has no ESPN ids)
    }
  }
  return loaded ? out : null;
}
async function fotmobEvents(env, lg, dates) { // -> espnEvents-shaped events; [] when none; null ONLY when FotMob is unreachable
  let loaded = false; const seen = new Set(), out = [];
  for (const d of fmDays(dates)) {
    const j = await fmDayBundle(env, d); if (!j) continue; loaded = true;
    for (const mt of fmMatchLeagues(j, lg)) {
      const st = mt.status || {}, ko = Date.parse(st.utcTime || "");
      if (!ko || seen.has(mt.id)) continue; seen.add(mt.id);
      out.push({ id: "fm" + mt.id, date: new Date(ko).toISOString(), st: st.finished ? "post" : st.started ? "in" : "pre", home: mt.home?.name || "", away: mt.away?.name || "" });
    }
  }
  return loaded ? out : null;
}


// ---- TheSportsDB KO verifier (§5, 2026-11-16; runs ONLY on the FotMob-dead path) ----
// When FotMob is unreachable, ESPN is the sole source for the scoreboard — and ESPN has
// proven wrong KO times (Eritrea x Guinea: ESPN 17:00Z, true 16:00Z per CAF + FotMob).
// TheSportsDB v1, free public key 123, is the verifier: searchevents.php answered the
// exact case live from the VM (strTimestamp "2026-11-16T16:00:00", correct).
// Rules: crowdsourced -> verifier only, NEVER sole source; fail-closed (down / 429 /
// empty / no name match -> ESPN kept + koUnverified: true, never blocks a post).
// NEVER eventsday (free cap = 3 rows). 30 req/min free; verifier-only volume is a
// handful of calls/day. Key 123 is PUBLIC — hardcoded in the URL path, never in any
// secret store. strTimestamp has no TZ suffix — it is UTC (parse with an explicit "Z").
// NOTE: searchevents returns {"event": [...]} (singular key), eventsround returns
// {"events": [...]} — both shapes are accepted. A reverse-order query returns the
// OTHER leg (Guinea_vs_Eritrea -> the Nov 12 match), so dateEvent MUST equal the
// fixture date. The round bundle (eventsround.php?id=5520&r=4&s=2027, AFCON Qual) is
// the documented backup if searchevents proves flaky — NOT implemented here.
const TSDB_ALIAS = { // teamKey-normalised variant -> canonical key (both directions match)
  "ivory coast": "cote d ivoire", "cote divoire": "cote d ivoire",
  "dr congo": "congo dr", "democratic republic of congo": "congo dr", "congo democratic republic": "congo dr",
  "south korea": "korea republic", "korea": "korea republic", "republic of korea": "korea republic",
  "cabo verde": "cape verde", "united states of america": "united states", "usa": "united states",
};
const TSDB_QUERY = { // canonical key -> the spelling TheSportsDB itself uses in search (verified live:
  "cote d ivoire": "Ivory Coast", // "Cote_d_Ivoire_vs_Gambia" returns 0 rows; "Ivory_Coast_vs_Gambia" returns the match
  "congo dr": "DR Congo", "korea republic": "South Korea", "cape verde": "Cape Verde",
};
const tsdbKey = (s) => { const k = teamKey(s).k; return TSDB_ALIAS[k] || k; }; // espnIdFor-style: teamKey first, alias layer on top
const tsdbQueryName = (s) => TSDB_QUERY[tsdbKey(s)] || s;
function tsdbParseKo(e) { // -> KO ms (UTC) or 0; strTimestamp "2026-11-16T16:00:00" has no suffix — it IS UTC
  const ts = String(e.strTimestamp || "").trim();
  if (ts) { const ms = Date.parse(/[Zz]$|[+-]\d{2}:?\d{2}$/.test(ts) ? ts : ts + "Z"); if (ms) return ms; }
  const d = String(e.dateEvent || "").trim(), t = String(e.strTime || "00:00:00").slice(0, 8);
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) { const ms = Date.parse(`${d}T${t}Z`); if (ms) return ms; }
  return 0;
}
function tsdbMatchEvent(list, home, away, date) { // the entry whose dateEvent == fixture date and both names match (either order)
  const hk = tsdbKey(home), ak = tsdbKey(away);
  for (const e of list || []) {
    if (String(e.dateEvent || "") !== date) continue;
    const eh = tsdbKey(e.strHomeTeam || ""), ea = tsdbKey(e.strAwayTeam || "");
    if ((eh === hk && ea === ak) || (eh === ak && ea === hk)) return e;
  }
  return null;
}
async function tsdbSearch(env, home, away, date) { // -> {ko, cached} or null; null = unverified, never throws
  const slug = `${tsdbKey(home).replace(/ /g, "_")}_vs_${tsdbKey(away).replace(/ /g, "_")}`;
  const ck = `tsdb:ev:${slug}:${date}`;
  try { const c = await env.STATE.get(ck, "json"); if (c && c.ko) return { ko: Date.parse(c.ko), cached: true }; } catch {}
  try { if (await env.STATE.get("tsdb:cool")) return null; } catch {} // 429 cooldown: stop calling TSDB for 60 s
  const q = (a, b) => `${tsdbQueryName(a).replace(/ /g, "_")}_vs_${tsdbQueryName(b).replace(/ /g, "_")}`;
  for (const e of [q(home, away), q(away, home)]) { // either team order (a source may list home/away swapped)
    let j = null;
    try {
      const r = await fetch(`https://www.thesportsdb.com/api/v1/json/123/searchevents.php?e=${encodeURIComponent(e)}`, EH);
      if (r.status === 429) { try { await env.STATE.put("tsdb:cool", "1", { expirationTtl: 60 }); } catch {} return null; }
      if (!r.ok) return null;
      j = await r.json();
    } catch { return null; }
    const m = tsdbMatchEvent(j.event || j.events, home, away, date);
    if (m) { const ko = tsdbParseKo(m); if (!ko) return null;
      try { await env.STATE.put(ck, JSON.stringify({ ko: new Date(ko).toISOString(), src: "tsdb", at: Date.now() }), { expirationTtl: 86400 }); } catch {}
      return { ko, cached: false }; }
  }
  return null;
}
async function tsdbKoCheck(env, evs) { // evs: espnEvents-shaped [{home, away, date}]; returns {evs, disputed, unverified}
  let disputed = 0, unverified = 0;
  for (const e of evs) {
    if (!e || !e.home || !e.away || !e.date) continue;
    const hk = teamKey(e.home), ak = teamKey(e.away);
    if (hk.women || ak.women || hk.youth || ak.youth) continue; // TSDB search cannot tell women's/youth fixtures apart — skip, ESPN stands unflagged
    const date = String(e.date).slice(0, 10);
    const r = await tsdbSearch(env, e.home, e.away, date);
    if (!r || !r.ko) { e.koUnverified = true; unverified++; continue; }
    const ek = Date.parse(e.date), tk = r.ko;
    if (!ek || !tk || Math.abs(ek - tk) <= 5 * 60000) continue; // agrees (5-min tolerance, same as fmKoCheck)
    e.date = new Date(tk).toISOString(); e.koDisputed = true; disputed++; // TSDB wins, but flagged — a human can see the disagreement
  }
  return { evs, disputed, unverified };
}
// KO cross-check (owner 2026-11-16; Eritrea x Guinea: ESPN said 17:00Z, CAF + FotMob 16:00Z):
// ESPN is trusted for the MATCH LIST, but its KO time is verified against FotMob's status.utcTime
// (the absolute field; FotMob's display `time` is utcTime+1h). When they disagree by >5 min the
// FotMob time wins — in the 16-match Nov 16 cross-check FotMob matched CAF exactly and ESPN was
// the only dissenter. Fail-closed: FotMob unreachable/empty, or a team unresolvable -> ESPN kept.
// Runs BEFORE the sb: cache put, so corrected times are what gets cached. Cost: one shared
// fmday: bundle read per date (cached 15 min), zero extra HTTP when the bundle is warm.
async function fmKoCheck(env, lg, dates, evs) { // evs: espnEvents-shaped [{home, away, date}]; returns {evs, fixed}
  let fb = null;
  try { fb = await fotmobEvents(env, lg, dates); } catch {}
  if (!fb || !fb.length) return { evs, fixed: 0 };
  const byKey = new Map();
  for (const f of fb) {
    const hk = teamKey(f.home || "").k, ak = teamKey(f.away || "").k;
    if (!hk || !ak) continue;
    byKey.set(hk + "|" + ak, f); byKey.set(ak + "|" + hk, f); // either orientation (a source may list home/away swapped)
  }
  let fixed = 0;
  for (const e of evs) {
    const hk = teamKey(e.home || "").k, ak = teamKey(e.away || "").k;
    if (!hk || !ak) continue;
    const f = byKey.get(hk + "|" + ak); if (!f || !f.date) continue;
    const ek = Date.parse(e.date), fk = Date.parse(f.date);
    if (!ek || !fk || Math.abs(ek - fk) <= 5 * 60000) continue;
    e.date = f.date; fixed++;
  }
  return { evs, fixed };
}

// ---- cupDay FotMob fallback (2026-11-16): ESPN scoreboard is dead from the Worker; FotMob day bundles carry the cup ties ----
const fmCupLogo = (id) => (id ? `https://images.fotmob.com/image_resources/logo/teamlogo/${id}.png` : ""); // verified 200 for 9823 (plain .png and _small.png)
function fmCupNameOk(n, p) { // fmNameOk + " Final Stage" (UCL/CAF knockout phase is a separate FotMob league name)
  if (fmNameOk(n, p)) return true;
  return n.startsWith(p) && n.slice(p.length).startsWith(" Final Stage");
}
function fmCupMatchLeagues(j, lg) { // FotMob leagues of one day bundle that belong to ESPN lg (cup version: Final Stage names)
  const m = FM_LG[lg]; if (!m) return [];
  return (j?.leagues || []).filter((L) => L.ccode === m[1] && fmCupNameOk(L.name || "", m[0]) && !(m[2] && (L.name || "").startsWith(m[2]))).flatMap((L) => L.matches || []);
}
const FM_CUP_SLUGS = { "final": "final", "finals": "final", "1/2": "semifinals", "1/4": "quarterfinals", "1/8": "round-of-16", "1/16": "round-of-32",
  "1/32": "round-of-64", "1/64": "round-of-128", "semi-finals": "semifinals", "semi-final": "semifinals", "semifinals": "semifinals",
  "quarter-finals": "quarterfinals", "quarter-final": "quarterfinals", "quarterfinals": "quarterfinals",
  "bronze": "third-place", "3rd place": "third-place", "third place": "third-place",
  "16th finals": "round-of-32", "8th finals": "round-of-16", "4th finals": "quarterfinals", "2nd finals": "semifinals",
  "1st round": "first-round", "2nd round": "second-round", "3rd round": "third-round", "4th round": "fourth-round", "5th round": "fifth-round",
  "1st preliminary round": "first-preliminary-round", "2nd preliminary round": "second-preliminary-round",
  "preliminary round": "preliminary-round", "1st qualifying round": "first-qualifying-round",
  "2nd qualifying round": "second-qualifying-round", "3rd qualifying round": "third-qualifying-round", "qualifying round": "qualifying-round",
  "1": "first-round", "2": "second-round", "3": "third-round", "4": "fourth-round", "5": "fifth-round",
  "play-offs": "knockout-round-playoffs", "playoffs": "knockout-round-playoffs", "play-off round": "playoff-round", "playoff round": "playoff-round" };
function fmCupSlug(stage) { // FotMob tournamentStage -> ESPN season slug ("" when unknown: the tie still posts, just without a round label)
  const s = String(stage || "").trim().toLowerCase();
  if (/group/i.test(s)) return "group-stage"; if (/regular/i.test(s)) return "regular-season"; if (/league/i.test(s)) return "league-phase";
  if (FM_CUP_SLUGS[s]) return FM_CUP_SLUGS[s];
  const m = s.match(/^(\d+)(?:st|nd|rd|th)\s+round$/); if (m) return { 1: "first-round", 2: "second-round", 3: "third-round", 4: "fourth-round", 5: "fifth-round" }[m[1]] || "";
  return "";
}
async function fmCupLeg(env, lg, stage, mid, cache) { // single-leg tie? true = single, false = two-legged, null = unknown (fetch failed; fail closed, retry next tick)
  const k = lg + "|" + stage; if (cache.has(k)) return cache.get(k);
  let v = null; try { v = await env.STATE.get("fmleg:" + k); } catch {}
  if (v === "1" || v === "2") { cache.set(k, v === "1"); return v === "1"; }
  try { const r = await fetch(`https://www.fotmob.com/api/data/matchDetails?matchId=${mid}`, FMUA);
    if (r.ok) { const d = await r.json(); const ib = d?.content?.matchFacts?.infoBox;
      if (ib && "legInfo" in ib) { const li = ib.legInfo; v = li == null || li.bestOf === 1 ? "1" : typeof li.bestOfNum === "number" ? "2" : null; } }
  } catch {}
  if (v) { try { await env.STATE.put("fmleg:" + k, v, { expirationTtl: 30 * 86400 }); } catch {} cache.set(k, v === "1"); return v === "1"; }
  cache.set(k, null); return null; // failure is cached per-call only (one details fetch per (lg, stage) per call), never in KV
}
async function fotmobCupDay(env, lg, day) { // -> cupDay-shaped events; [] when the league has none that day; null ONLY when FotMob is unreachable
  let loaded = false; const seen = new Set(), out = []; const legCache = new Map(); let legUnknown = false;
  for (const d of [day, ymdShift(day, -1)]) { // previous day too: a 00:xxZ KO may sit in either bundle (FotMob buckets by UTC date)
    const j = await fmDayBundle(env, d); if (!j) continue; loaded = true;
    for (const mt of fmCupMatchLeagues(j, lg)) {
      const st = mt.status || {}, ko = Date.parse(st.utcTime || "");
      if (!ko || ymd(new Date(ko)) !== day || seen.has(mt.id)) continue; seen.add(mt.id); // cupDay days are UTC (ESPN scoreboard semantics)
      const done = !!st.finished, reason = st.reason?.long || "", slug = fmCupSlug(mt.tournamentStage || "");
      const koGate = done && !/group|regular|league/i.test(slug) && !/postpon|cancel|abandon|suspend|delay/i.test(reason);
      const hs = mt.home?.score, as = mt.away?.score, hPen = mt.home?.penScore, aPen = mt.away?.penScore, elim = mt.eliminatedTeamId ?? null;