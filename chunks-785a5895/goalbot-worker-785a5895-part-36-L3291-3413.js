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