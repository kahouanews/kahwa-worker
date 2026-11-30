  return `🔸 ${flagOf(sc.home)}${tr(sc.home)}: ${sc.hs}\n🔸 ${flagOf(sc.away)}${tr(sc.away)}: ${sc.as}`;
}
// goal scorers of one match from the league feed (for the full-time post)
let LAST_SC = null;
function goalInfo(text) {
  let m;
  if ((m = text.match(/^GOAL!\s([\d+]+)'\s—\s(.+?)\sscores for\s(.+?)\.\s/))) return { min: m[1], p: m[2], team: m[3], pen: /\(penalty\)/i.test(m[3]) };
  if ((m = text.match(/^(.+?)\s([\d+]+)'\s—\sGoal for\s(.+?)\.\s/))) return { min: m[2], p: m[1], team: m[3], pen: /\(penalty\)/i.test(m[3]) };
  if ((m = text.match(/^(.+?)\s([\d+]+)'\s—\sOwn goal, for\s(.+?)\.\s/))) return { min: m[2], p: m[1], team: m[3], og: true };
  return null;
}
function scorersBlock(texts, sc) {
  const byScore = new Map(); // latest post per scoreline (drops goals later cancelled by VAR)
  for (const t of texts.slice().reverse()) { // oldest -> newest
    const line = t.split("\n")[0], g = goalInfo(line); if (!g) continue;
    const s2 = parseScore(line.replace(/\s\((?!agg)[^)]*\)/g, "")); if (!s2 || teamKey(s2.home).k !== teamKey(sc.home).k || teamKey(s2.away).k !== teamKey(sc.away).k) continue; // 2026-11-15: teamKey compare — "Bosnia-Herzegovina" vs "Bosnia and Herzegovina" are the same team
    byScore.set(`${s2.hs}-${s2.as}`, g);
  }
  const goals = [...byScore.values()].filter((g) => g).sort((a, b) => eval(a.min) - eval(b.min));
  if (!goals.length || goals.length !== +sc.hs + +sc.as) return ""; // never publish an incomplete or wrong list
  const per = {};
  const lines = [sc.home, sc.away].map((team) => {
    const gs = goals.filter((g) => teamKey(g.team).k === teamKey(team).k); // 2026-11-15: teamKey compare, same reason
    if (!gs.length) return null;
    const by = new Map();
    for (const g of gs) { const k = g.p; if (!by.has(k)) by.set(k, []); by.get(k).push(`${g.min}'${g.pen ? " (ركلة جزاء)" : g.og ? " (ضد مرماه)" : ""}`); }
    per[team] = [...by].map(([p, ms]) => `${pl(p, team)} ${ms.map((x) => x.replace(" (ركلة جزاء)", " (ض.ج)").replace(" (ضد مرماه)", " (ع)")).join("، ")}`);
    return `${flagOf(team)}${tr(team)}: ` + [...by].map(([p, ms]) => `${pl(p, team)} ${ms.join("، ")}`).join(" - ");
  }).filter(Boolean);
  LAST_SC = { home: per[sc.home] || [], away: per[sc.away] || [], goals, sc };
  return lines.length ? `\n\n⚽ الأهداف:\n${lines.join("\n")}` : "";
}
function ftLine(sc) {
  const h = tr(sc.home), a = tr(sc.away), hs = +sc.hs, as = +sc.as;
  if (hs === as) return `🏁 نهاية المباراة بالتعادل بين ${flagOf(sc.home)}${h} و${flagOf(sc.away)}${a}`;
  return hs > as ? `🏁 نهاية المباراة بفوز ${flagOf(sc.home)}${h} على ${flagOf(sc.away)}${a}` : `🏁 نهاية المباراة بفوز ${flagOf(sc.away)}${a} على ${flagOf(sc.home)}${h}`;
}
// ESPN fallback for the scorers list when the feed never posted the goals (Uganda-Botswana 2026-11-14: the caf actor posted FT but the goals sat past the fetch window). ESPN summary details carry minute + team but NO scorer names, so the fallback lists team + minute only.
const ESPN_FALLBACK_LG = (lg) => { const L = String(lg || ""); if (/Africa Cup/i.test(L)) return /Qualif/i.test(L) ? "caf.nations_qual" : "caf.nations"; if (/Nations League/i.test(L)) return "uefa.nations"; if (/World Cup/i.test(L) && /Qualif/i.test(L)) return "fifa.worldq"; if (/^Premier League$/i.test(L)) return "eng.1"; if (/^La Liga$/i.test(L)) return "esp.1"; if (/^Serie A$/i.test(L)) return "ita.1"; if (/^Bundesliga$/i.test(L)) return "ger.1"; if (/^Ligue 1$/i.test(L)) return "fra.1"; if (/Champions League/i.test(L)) return "uefa.champions"; if (/Europa League/i.test(L) && !/Conference/i.test(L)) return "uefa.europa"; if (/CAF Champions League/i.test(L)) return "caf.champions"; if (/CAF Confederation Cup/i.test(L)) return "caf.confed"; return ""; }; // extended 2026-11-14 (merged stats card): top leagues too — same fail-closed mapping, also feeds the scorers fallback
// FotMob matchDetails (same FMUA headers as the referee leg): one call gives goals + stats.
// The fm id IS the FotMob match id ("fm" + mt.id), so no ESPN-id resolution is needed here.
async function fmDetails(env, mid) {
  try { const r = await fetch(`https://www.fotmob.com/api/data/matchDetails?matchId=${mid}`, FMUA); if (!r.ok) return null; return await r.json(); } catch { return null; }
}
function fmScorersFrom(det, sc) { // same shape as espnScorersFallback {blk, home, away} — but WITH scorer names (ESPN path is minutes-only)
  const evs = (det?.content?.matchFacts?.events?.events || []).filter((x) => x && x.type === "Goal");
  if (!evs.length || evs.length !== +sc.hs + +sc.as) return null; // never publish an incomplete or wrong list
  const goals = evs.map((x) => {
    const min = String(x.timeStr ?? x.time).replace(/\s+/g, ""); // "90 + 4" -> "90+4"
    const pen = x.goalDescription === "Penalty" || x.suffix === "Pen";
    const og = x.ownGoal === true || x.suffix === "OG";
    const team = x.isHome ? sc.home : sc.away; // FotMob isHome is the CREDITED side for every goal incl. OGs (verified live 2026-11-16: Karnicnik OG, Slovenia player, isHome=false -> Kosovo, newScore [0,2]) — NO flip
    return { min, pen, og, team, p: x.player?.name || "", t: +x.time || 0, ot: +x.overloadTime || 0 };
  }).sort((a, b) => (a.t - b.t) || (a.ot - b.ot));
  const per = {};
  const lines = [sc.home, sc.away].map((team) => {
    const gs = goals.filter((g) => teamKey(g.team).k === teamKey(team).k);
    if (!gs.length) return null;
    const by = new Map();
    for (const g of gs) { if (!by.has(g.p)) by.set(g.p, []); by.get(g.p).push(`${g.min}'${g.pen ? " (ركلة جزاء)" : g.og ? " (ضد مرماه)" : ""}`); }
    per[team] = [...by].map(([p, ms]) => `${pl(p, team)} ${ms.map((x) => x.replace(" (ركلة جزاء)", " (ض.ج)").replace(" (ضد مرماه)", " (ع)")).join("، ")}`); // card columns: short markers, same as scorersBlock/LAST_SC
    return `${flagOf(team)}${tr(team)}: ` + [...by].map(([p, ms]) => `${pl(p, team)} ${ms.join("، ")}`).join(" - "); // caption: full markers, same as scorersBlock
  }).filter(Boolean);
  if (!lines.length) return null;
  return { blk: `\n\n⚽ الأهداف:\n${lines.join("\n")}`, home: per[sc.home] || [], away: per[sc.away] || [] };
}
function fmStatsFrom(det) { // same shape as espnStatsFor {home, away} with string fields; FirstHalf preferred (All is identical at HT)
  const per = det?.content?.stats?.Periods?.FirstHalf ?? det?.content?.stats?.Periods?.All;
  if (!per) return null;
  const items = (per.stats || []).flatMap((g) => g.stats || []);
  const find = (k) => items.find((x) => x && x.key === k && Array.isArray(x.stats) && typeof x.stats[0] === "number" && typeof x.stats[1] === "number");
  const bp = find("BallPossesion"), sh = find("total_shots"), ot = find("ShotsOnTarget"), co = find("corners"); // note FotMob's own typo: BallPossesion
  const ap = items.find((x) => x && x.key === "accurate_passes" && Array.isArray(x.rawStats) && x.rawStats[0]?.total && x.rawStats[1]?.total);
  if (!bp || !sh || !ot || !co || !ap) return null; // fail-closed, same gates as espnStatsFor
  const pa = find("passes");
  const passes = pa ? [String(pa.stats[0]), String(pa.stats[1])] : [String(ap.rawStats[0].total), String(ap.rawStats[1].total)];
  const pct = (r) => String(Math.round((r.value / r.total) * 100));
  const one = (i) => ({ poss: String(bp.stats[i]), shots: String(sh.stats[i]), onTarget: String(ot.stats[i]), passes: passes[i], passPct: pct(ap.rawStats[i]), corners: String(co.stats[i]) });
  return { home: one(0), away: one(1) };
}
async function espnScorersFallback(env, sc) {
  const lg = ESPN_FALLBACK_LG(sc.league); if (!lg) return null;
  const evs = await espnEvents(env, lg, ymd(new Date()));
  const e = (evs || []).find((x) => teamKey(x.home || "").k === teamKey(sc.home).k && teamKey(x.away || "").k === teamKey(sc.away).k) || (evs || []).find((x) => teamKey(x.home || "").k === teamKey(sc.away).k && teamKey(x.away || "").k === teamKey(sc.home).k);
  if (!e) return null;
  if (String(e.id).startsWith("fm")) { const det = await fmDetails(env, String(e.id).slice(2)); return det ? fmScorersFrom(det, sc) : null; } // FotMob id IS the FotMob match id: goals + names from matchDetails
  const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/summary?event=${e.id}`, EH)).json();
  const det = ((j.header || {}).competitions || [{}])[0].details || [];
  const goals = det.filter((d) => d && d.clock && d.clock.displayValue && d.team && d.team.displayName && d.scoringPlay !== false).map((d) => ({ min: String(d.clock.displayValue).replace("'", ""), team: d.team.displayName })); // 2026-11-15: scoringPlay !== false — a card in the details list must not break the 5-goal count
  if (!goals.length || goals.length !== +sc.hs + +sc.as) return null;
  goals.sort((a, b) => parseInt(a.min) - parseInt(b.min));
  const per = {};
  const lines = [sc.home, sc.away].map((team) => {
    const gs = goals.filter((g) => teamKey(g.team).k === teamKey(team).k);
    if (!gs.length) return null;
    per[team] = gs.map((g) => `هدف ${g.min}'`);
    return `${flagOf(team)}${tr(team)}: ` + gs.map((g) => `هدف ${g.min}'`).join("، ");
  }).filter(Boolean);
  if (!lines.length) return null;
  return { blk: `\n\n⚽ الأهداف:\n${lines.join("\n")}`, home: per[sc.home] || [], away: per[sc.away] || [] };
}
// Merged FT/HT stats card (owner 2026-11-14, deep research: no big channel posts a separate stats post — the
// stats ride on the FT/HT card itself). Reads the ESPN summary boxscore (live totals, final at the whistle —
// no official Opta revision window exists, so no wait) and returns the 6 stats per team, or null (fail-closed
// -> the caller keeps the standard FT/HT card). One fetch per FT/HT post; no KV cache (HT != FT numbers).
async function espnStatsFor(env, sc) {
  const lg = ESPN_FALLBACK_LG(sc.league); if (!lg) return null;