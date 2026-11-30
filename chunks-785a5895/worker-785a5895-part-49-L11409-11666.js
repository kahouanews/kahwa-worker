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
    const realWinner = ref.firstGoals > ref.otherGoals ? c.firstId : ref.otherGoals > ref.firstGoals ? other : null;
    if (claimedWinner !== realWinner) {
      return { reason: "result_inverted", bad: ["winner:" + c.pair.join("|") + " claimed " + (claimedWinner || "draw") + " real " + (realWinner || "draw")], facts: scoreFactsFor(c, ref, source) };
    }
  }
  if (claimMonth) {
    const okMonth = matching.length
      ? matching.some((f) => monthMatches(f.dateMs, claimMonth))
      : monthMatches(ref.dateMs, claimMonth);
    if (!okMonth) {
      return { reason: "result_month_mismatch", bad: ["month:" + c.pair.join("|") + " claimed " + claimMonth.month + (claimMonth.day ? "/" + claimMonth.day : "") + " fixture " + new Date(ref.dateMs).toISOString().slice(0, 10)], facts: scoreFactsFor(c, ref, source) };
    }
  }
  return { ok: true, facts: scoreFactsFor(c, ref, source) };
}
// Verify ONE pair-2 scoreline claim. Returns {ok:true, source,
// shootout, facts} on pass, {reason, bad, source, facts} on fail,
// or {reason:"result_nodata"/"result_unresolved", facts:null} when
// no fixture can be resolved. Fixture search: ESPN schedules for the
// firstId team (or the other team when the first is unmapped),
// latest FT vs the opponent within 90 days; FotMob fallback when
// ESPN cannot resolve. facts is null exactly when no fixture was
// resolved (2026-11-29, Man City gate v2, trio TQ1).
async function verifyScoreClaim(env, c, pubTs) {
  const firstId = c.firstId, otherId = c.pair.find((id) => id !== firstId) || c.pair[0];
  const latFirst = arToLatinTeamMap().get(firstId), latOther = arToLatinTeamMap().get(otherId);
  if (!latFirst || !latOther) return { reason: "result_unresolved", bad: ["unmapped-team:" + (latFirst ? otherId : firstId)], facts: null };
  const claimMonth = claimMonthIn(c.clause);
  const shootout = /ركلات الترجيح|ركلات الجزاء|بركلات/.test(c.clause);
  let espnMapped = false, espnDown = false;
  for (const [subjId, subjLatin, oppLatin] of [[firstId, latFirst, latOther], [otherId, latOther, latFirst]]) {
    const sched = await espnTeamSchedules(env, subjLatin);
    if (!sched.mapped) continue;
    espnMapped = true;
    if (sched.down) { espnDown = true; continue; }
    const fixtures = espnFixturesVs(sched.events, sched.id, espnTeamKey(oppLatin), pubTs);
    if (!fixtures.length) continue;
    const oriented = fixtures.map((f) => {
      const subjIsFirst = subjId === firstId;
      return { dateMs: f.dateMs, firstGoals: subjIsFirst ? f.subjGoals : f.oppGoals, otherGoals: subjIsFirst ? f.oppGoals : f.subjGoals, id: f.id || null, venue: subjIsFirst ? (f.venue || null) : (f.venue === "home" ? "away" : f.venue === "away" ? "home" : null) };
    });
    const r = checkClaimVsFixtures(c, oriented, claimMonth, shootout, "espn");
    if (r.ok) return { ok: true, source: "espn", shootout: !!r.shootout, facts: r.facts };
    return { ...r, source: "espn" };
  }
  const fm = await fmFixtureFor(env, latFirst, latOther, pubTs, claimMonth?.day || null, claimMonth?.month || null);
  if (fm.found) {
    const r = checkClaimVsFixtures(c, [{ dateMs: fm.dateMs, firstGoals: fm.firstGoals, otherGoals: fm.otherGoals, id: null, venue: null }], claimMonth, shootout, "fotmob");
    if (r.ok) return { ok: true, source: "fotmob", shootout: !!r.shootout, facts: r.facts };
    return { ...r, source: "fotmob" };
  }
  if (fm.fetchFailed || espnDown) return { reason: "result_nodata", bad: ["both-down"], facts: null };
  return { reason: "result_unresolved", bad: ["no-fixture:" + c.pair.join("|")], facts: null };
}
// A number token near a result verb that no parser resolved
// (Opus-2 (a)): digits or number words, excluding form windows
// ("N مباريات") and date mentions. Returns the token or null.
function unparsedNumberIn(clause) {
  let s = normDigitsStr(clause || "");
  s = s.replace(/في\s+(?:آخر|أخر)\s+\S+\s+مبار(?:يات|اة)|(?:آخر|أخر)\s+\S+\s+مبار(?:يات|اة)/g, " ");
  s = s.replace(/\d{1,2}\s+(?:من\s+)?(?:يناير|فبراير|مارس|أبريل|إبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر)/g, " ");
  const toks = [...s.matchAll(/[\p{L}0-9]+/gu)].map((m) => m[0]);
  for (const t of toks) if (/^\d+$/.test(t)) return t;
  const words = Object.keys(AR_WORD_NUMS).filter((w) => !LIVE_ORDINAL_WORDS.has(w));
  // Number words arrive with the ب prefix ("بثلاثة") and the و
  // conjunction ("وربع") — strip both before the lookup, exactly as
  // the scorer does. A fraction word ("ربع"/"نصف"/"ثلث") after a goal
  // count is unparseable as a scoreline by definition.
  const bare = (t) => t.replace(/^[وب]+/, "");
  for (const t of toks) if (words.includes(bare(t))) return t;
  for (const t of toks) if (["ربع", "نصف", "ثلث"].includes(bare(t))) return t;
  return null;
}
// Form/streak claims (R3/R4): "فوزاً واحداً فقط في سبع مباريات",
// "ثلاثة انتصارات في آخر سبع مباريات", "دون فوز في آخر N مباريات",
// "بلا هزيمة في N مباريات متتالية", "فاز في N مباريات متتالية".
// Returns [{clause, teamId, outcome, count, window, location}].
// outcome: "wins" | "losses" | "draws"; count null = unparseable
// (the gate fails it closed). A window + scoring words but no
// outcome noun ("سجل في آخر سبع مباريات") is NOT a form claim.
const FORM_OUTCOME_NOUNS = [
  { re: /فوزين|انتصارين|فوز|انتصار/, outcome: "wins" },
  { re: /هزيمتين|خسارتين|هزيمة|خسارة/, outcome: "losses" },
  { re: /تعادلين|تعادل/, outcome: "draws" },
];
function extractFormClaims(headline, body) {
  const out = [];
  const text = (headline || "") + "\n" + (body || "");
  const draftFirst = (arTeamPositions(text)[0] || {}).id || null;
  const parts = [{ name: "headline", text: headline || "" }, { name: "body", text: body || "" }];
  for (const { name, text: partText } of parts) {
    const clauses = String(partText).split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
    for (const cl of clauses) {