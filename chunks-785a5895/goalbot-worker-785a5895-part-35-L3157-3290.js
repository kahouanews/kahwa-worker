const t2ymdDZ = (ms) => new Date(ms + 3600000).toISOString().slice(0, 10).replace(/-/g, ""); // Algiers calendar day (UTC+1, no DST)
const t2pts = (n) => (n === 1 ? "نقطة واحدة" : n === 2 ? "نقطتان" : n >= 3 && n <= 10 ? `${n} نقاط` : `${n} نقطة`);
const t2hash = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h.toString(36); };

// ---- FotMob fallback for the dead ESPN scoreboard (2026-11-16) ----
// Live-proven 2026-11-16 ~00:58 CET: site.api.espn.com/.../scoreboard returns nothing usable from the
// Worker (?job=fixtures -> [] while ESPN lists matches), while standings + statistics endpoints work.
// FotMob /api/data/matches?date=YYYYMMDD is free + keyless, already proven live via fotmobReferee.
// The day bundle is fetched ONCE per date and shared by all leagues (fmday:<ymd>, 15 min) so the
// fallback costs ~2 fetches per tick, not one per league (50-subrequest budget).
// League names VERIFIED live from FotMob 2026-11-15/16/21/25/26/27, except caf.champions, caf.nations,
// afc.asian.cup, fifa.worldq.caf (no matches in the sampled windows — fail-closed if a name is wrong).
// FotMob splits group comps per group ("... Grp. E") and same-named leagues per country, so match by
// prefix + ccode; "caf.nations" must NOT match the "... Qualification" leagues (exclude, 3rd element).
const FM_LG = {
  "eng.1": ["Premier League", "ENG"], "esp.1": ["LaLiga", "ESP"], "ita.1": ["Serie A", "ITA"],
  "ger.1": ["Bundesliga", "GER"], "fra.1": ["Ligue 1", "FRA"],
  "uefa.champions": ["Champions League", "INT"], "uefa.europa": ["Europa League", "INT"],
  "uefa.europa.conf": ["Conference League", "INT"],
  "uefa.nations": ["UEFA Nations League", "INT"],
  "caf.nations_qual": ["Africa Cup of Nations Qualification", "INT"],
  "caf.nations": ["Africa Cup of Nations", "INT", "Africa Cup of Nations Qualification"],
  "caf.champions": ["CAF Champions League", "INT"], "caf.confed": ["CAF Confed Cup", "INT"],
  "afc.asian.cup": ["AFC Asian Cup", "INT"], "fifa.worldq.caf": ["World Cup Qualification CAF", "INT"],
  "eng.fa": ["FA Cup", "ENG"], "eng.league_cup": ["EFL Cup", "ENG"], "esp.copa_del_rey": ["Copa del Rey", "ESP"],
  "ita.coppa_italia": ["Coppa Italia", "ITA"], "ger.dfb_pokal": ["DFB Pokal", "GER"],
  "fra.coupe_de_france": ["Coupe de France", "FRA"], "fifa.world": ["World Cup", "INT"], // Coupe de France + World Cup names unverified live (no matches in sampled windows); fail-closed if wrong
};
function fmNameOk(n, p) { // strict: exact, " Grp. X", " - ..." qualifier, or " A/B/C/D Grp. N" — NOT "Premier League U18" / "Serie A Femminile"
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