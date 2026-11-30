  if (!ent) return { mapped: false, id: null, events: [], domesticEvents: [], down: false };
  const [league, id] = ent;
  const leagues = [league];
  if (ESPN_EURO_LEAGUES.has(league)) leagues.push("uefa.champions", "uefa.europa");
  const seen = new Set(), events = [], domesticEvents = [];
  let down = true;
  for (const lg of leagues) {
    const evs = await espnSchedule(env, lg, id);
    if (!evs) continue;
    down = false;
    for (const e of evs) {
      const p = espnParseEvent(e);
      if (!p || seen.has(p.id)) continue;
      seen.add(p.id); events.push(p);
      if (lg === league) domesticEvents.push(p);
    }
  }
  events.sort((a, b) => b.dateMs - a.dateMs);
  domesticEvents.sort((a, b) => b.dateMs - a.dateMs);
  return { mapped: true, id: String(id), events, domesticEvents, down: down && events.length === 0 };
}
// All FT fixtures vs the opponent within 90 days before pubTs,
// newest first. The opponent is matched by normalized display name
// (espnTeamKey) — it may be unmapped in ESPN_TEAM_IDS. Each entry:
// {dateMs, subjGoals, oppGoals, id, venue} from the SUBJECT team's
// perspective — id is the ESPN event id, venue is "home"/"away" for
// the subject. (2026-11-29, Man City gate v2: id + venue ride along
// so verifyScoreClaim can build the structured facts object.)
function espnFixturesVs(events, subjectId, oppKey, pubTs) {
  const out = [];
  const floor = pubTs - 90 * 86400000;
  for (const e of events) {
    if (!e.finished || e.dateMs > pubTs || e.dateMs < floor) continue;
    const subjHome = e.homeId === subjectId;
    const subjAway = e.awayId === subjectId;
    if (!subjHome && !subjAway) continue;
    const oppName = subjHome ? e.awayName : e.homeName;
    if (espnTeamKey(oppName) !== oppKey) continue;
    out.push({ dateMs: e.dateMs, subjGoals: subjHome ? e.homeGoals : e.awayGoals, oppGoals: subjHome ? e.awayGoals : e.homeGoals, id: e.id || null, venue: subjHome ? "home" : "away" });
  }
  return out;
}
// Last N FT matches before pubTs (most recent first). Returns null
// when fewer than N exist (incomplete window — GPT-6.2's test).
function espnLastN(events, pubTs, n) {
  const out = [];
  for (const e of events) {
    if (!e.finished || e.dateMs > pubTs) continue;
    out.push(e);
    if (out.length >= n) break;
  }
  return out.length >= n ? out : null;
}
function espnFormOf(matches, teamId) {
  let w = 0, d = 0, l = 0;
  for (const e of matches) {
    const g = e.homeId === teamId ? e.homeGoals : e.awayGoals;
    const o = e.homeId === teamId ? e.awayGoals : e.homeGoals;
    if (g > o) w++; else if (g === o) d++; else l++;
  }
  return { wins: w, draws: d, losses: l, played: matches.length };
}
// FotMob fallback for ONE fixture: the day-bundle route has no team
// schedule, so the fixture is findable only when the draft gives an
// exact day (dateMentionsIn) or it is within today/yesterday
// (fmSearchDates). Returns {found, fetchFailed, dateMs, firstGoals,
// otherGoals} — goals from the FIRST team's perspective.
async function fmFixtureFor(env, firstLatin, otherLatin, pubTs, claimDay, claimMonth) {
  let dates;
  if (claimDay && claimMonth) {
    let y = new Date(pubTs).getUTCFullYear();
    let d = new Date(Date.UTC(y, claimMonth - 1, claimDay));
    if (d.getTime() > pubTs + 86400000) d = new Date(Date.UTC(y - 1, claimMonth - 1, claimDay));
    dates = [fmDateStr(d), fmDateStr(new Date(d.getTime() - 86400000)), fmDateStr(new Date(d.getTime() + 86400000))];
  } else {
    dates = fmSearchDates(pubTs);
  }
  const r = await fmFindMatchEntry(env, firstLatin, otherLatin, dates);
  if (!r.entry) return { found: false, fetchFailed: r.fetchFailed };
  const e = r.entry;
  if (e.status?.finished !== true) return { found: false, fetchFailed: false };
  const hs = e.home?.score, as = e.away?.score;
  if (typeof hs !== "number" || typeof as !== "number") return { found: false, fetchFailed: false };
  const fk = fmTeamKey(firstLatin).k, ok = fmTeamKey(otherLatin).k;
  const eh = fmTeamKey(e.home?.name || "").k, ea = fmTeamKey(e.away?.name || "").k;
  const pref = (a, b) => a && b && (a === b || a.startsWith(b + " ") || b.startsWith(a + " "));
  let firstGoals, otherGoals;
  if (pref(eh, fk) && pref(ea, ok)) { firstGoals = hs; otherGoals = as; }
  else if (pref(eh, ok) && pref(ea, fk)) { firstGoals = as; otherGoals = hs; }
  else return { found: false, fetchFailed: false };
  const ds = String(r.entryDate || "");
  const dm = ds.length === 8 ? Date.UTC(+ds.slice(0, 4), +ds.slice(4, 6) - 1, +ds.slice(6, 8), 12) : pubTs;
  return { found: true, fetchFailed: false, dateMs: dm, firstGoals, otherGoals };
}
// The month (and day, when given) a claim asserts, from a bare
// marker-carrying month or a day+month mention. -> {month, day} | null.
function claimMonthIn(clause) {
  const dm = dateMentionsIn(clause || "");
  for (const d of dm) if (d.month) return { month: d.month, day: d.day };
  const bm = bareMonthsIn(clause || "");
  if (bm.length) return { month: bm[0].month, day: null };
  return null;
}
function monthMatches(dateMs, claimMonth) {
  const d = new Date(dateMs);
  if (d.getUTCMonth() + 1 !== claimMonth.month) return false;
  if (claimMonth.day && d.getUTCDate() !== claimMonth.day) return false;
  return true;
}
// The winner a claim asserts: Arabic id, null for a claimed draw,
// undefined when the claim asserts no winner (no verb, no score
// orientation). Oriented cross-clause claims carry firstId = winner.
function claimWinner(c) {
  const cl = c.clause || "";
  if (c.oriented) return c.firstId;
  const win = AR_WIN_VERB_RE.test(cl), lose = AR_LOSE_VERB_RE.test(cl);
  const other = c.pair.find((id) => id !== c.firstId);
  if (win && !lose) return c.firstId;
  if (lose && !win) return other;
  if (/تعادل/.test(cl)) return null;
  if (c.score) {
    if (c.score.a > c.score.b) return c.firstId;
    if (c.score.b > c.score.a) return other;
    return null;
  }
  return undefined;
}
// Man City gate v2 (2026-11-29, trio TQ1): the structured score
// facts for ONE fixture, from the claim's first-team perspective.
// ref is an oriented fixture {dateMs, firstGoals, otherGoals, id,
// venue} — id/venue may be null on the FotMob leg (no event id,
// no venue in the day-bundle route); a missing field is null, never
// invented. winner is the first team's Arabic id, the opponent's id,
// or the literal "draw".
function scoreFactsFor(c, ref, source) {
  if (!ref) return null;
  const other = c.pair.find((id) => id !== c.firstId) || c.pair[0];
  const winner = ref.firstGoals > ref.otherGoals ? c.firstId : ref.otherGoals > ref.firstGoals ? other : "draw";
  return {
    kind: "score", team: c.firstId, opponent: other,
    fixture_date: new Date(ref.dateMs).toISOString().slice(0, 10),
    venue: ref.venue || null,
    score_for: ref.firstGoals, score_against: ref.otherGoals,
    winner, claimed_raw: c.clause || "",
    source, source_event_id: ref.id || null,
    fetched_at: new Date().toISOString(),
  };
}
// Pure verification of a claim against candidate fixtures (newest
// first, each {dateMs, firstGoals, otherGoals} from the firstId
// team's perspective). Direction first, then score multiset, then
// month — the month is checked against a SCORE-MATCHING fixture when
// one exists (Opus #6), not blindly against the newest. Returns
// {ok:true, facts, shootout?} on pass or {reason, bad, facts} on
// fail (2026-11-29, Man City gate v2: facts ride on BOTH paths so
// the ladder's retry can use them; source is the leg that resolved
// the fixture, "espn" or "fotmob").
function checkClaimVsFixtures(c, fixtures, claimMonth, shootout, source) {
  if (!fixtures || !fixtures.length) return { reason: "result_unresolved", bad: ["no-fixture:" + c.pair.join("|")], facts: null };
  if (shootout) {
    // The shootout TALLY is not an FT score and the shootout winner
    // is not decidable from the schedule (no shootout detail in the
    // payload): verify the premise instead — the match must have been
    // level at FT for penalties to happen — plus the month when given.
    // The tally and the shootout winner are unverified in v1 (the
    // caller logs shootout_tally_unverified).
    const ref = fixtures[0];
    if (ref.firstGoals !== ref.otherGoals) {
      return { reason: "result_score_mismatch", bad: ["shootout:" + c.pair.join("|") + " ft " + ref.firstGoals + "-" + ref.otherGoals + " not a draw"], facts: scoreFactsFor(c, ref, source) };
    }
    if (claimMonth && !monthMatches(ref.dateMs, claimMonth)) {
      return { reason: "result_month_mismatch", bad: ["month:" + c.pair.join("|") + " claimed " + claimMonth.month + (claimMonth.day ? "/" + claimMonth.day : "") + " fixture " + new Date(ref.dateMs).toISOString().slice(0, 10)], facts: scoreFactsFor(c, ref, source) };
    }
    return { ok: true, facts: scoreFactsFor(c, ref, source), shootout: true };
  }
  const scoreMatch = (f) => {
    if (c.score) {
      const a = [c.score.a, c.score.b].sort((x, y) => x - y);
      const b = [f.firstGoals, f.otherGoals].sort((x, y) => x - y);
      return a[0] === b[0] && a[1] === b[1];
    }
    if (c.teamGoals !== null && c.teamGoals !== undefined) {
      const g = c.goalsId === c.firstId ? f.firstGoals : f.otherGoals;
      return g === c.teamGoals;
    }
    return false;
  };
  const matching = fixtures.filter(scoreMatch);
  const hasScore = !!(c.score || (c.teamGoals !== null && c.teamGoals !== undefined));
  if (hasScore && !matching.length) {
    const latest = fixtures[0];
    return { reason: "result_score_mismatch", bad: ["score:" + c.pair.join("|") + " claimed " + (c.score ? c.score.a + "-" + c.score.b : c.teamGoals + " goals") + " latest " + latest.firstGoals + "-" + latest.otherGoals], facts: scoreFactsFor(c, latest, source) };
  }
  const ref = matching.length ? matching[0] : fixtures[0];
  const claimedWinner = claimWinner(c);
  if (claimedWinner !== undefined) {
    const other = c.pair.find((id) => id !== c.firstId);