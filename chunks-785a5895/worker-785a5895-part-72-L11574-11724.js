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
      const wm = cl.match(/في\s+(?:آخر|أخر)\s+(\S+)\s+مبار(?:يات|اة)|(?:آخر|أخر)\s+(\S+)\s+مبار(?:يات|اة)|في\s+(\S+)\s+مبار(?:يات|اة)\s+الأخيرة|في\s+(\S+)\s+مبار(?:يات|اة)\s+متتالية|في\s+(\S+)\s+مبار(?:يات|اة)/);
      if (!wm) continue;
      const window = liveGoalsCount(wm[1] || wm[2] || wm[3] || wm[4] || wm[5]);
      if (window === null || window <= 0) continue;
      const noWindow = cl.replace(wm[0], " ");
      const teams = arTeamPositions(cl);
      const teamId = teams.length ? teams[0].id : draftFirst;
      if (/متتالية/.test(cl)) {
        if (/فاز|فازت|انتصر|انتصرت/.test(noWindow)) { out.push({ clause: cl, teamId, outcome: "wins", count: window, window, location: name }); continue; }
        if (/لم\s+يخسر|لم\s+تخسر|لم\s+يخسروا/.test(noWindow)) { out.push({ clause: cl, teamId, outcome: "losses", count: 0, window, location: name }); continue; }
      }
      const zm = noWindow.match(/(?:دون|بلا|بدون|من دون)\s+(فوز|انتصار|هزيمة|خسارة|تعادل)/) || noWindow.match(/لم\s+يحقق\s+(?:\S+\s+){0,3}أي\s+(فوز|انتصار)/);
      if (zm) {
        const outcome = /فوز|انتصار/.test(zm[1]) ? "wins" : /هزيمة|خسارة/.test(zm[1]) ? "losses" : "draws";
        out.push({ clause: cl, teamId, outcome, count: 0, window, location: name });
        continue;
      }
      for (const { re, outcome } of FORM_OUTCOME_NOUNS) {
        const m = noWindow.match(re);
        if (!m) continue;
        const idx = noWindow.indexOf(m[0]);
        const before = noWindow.slice(Math.max(0, idx - 24), idx);
        const after = noWindow.slice(idx + m[0].length, idx + m[0].length + 24);
        let count = liveGoalsCount(before);
        if (count === null) count = liveGoalsCount(after);
        if (count === null) {
          // liveGoalsCount cannot parse "one": stripArPrefix eats the
          // leading و of "واحد/واحداً" (conjunction rule), and duals
          // are not number words — handle both shapes here. Same for
          // the count words مرتين/مرة ("twice"/"once"), which appear
          // after the noun instead of inside it ("تعادل مرتين").
          if (/(فوزين|انتصارين|هزيمتين|خسارتين|تعادلين)/.test(noWindow)) count = 2;
          else if (/(?:^|\s)مرتين(?:\s|[،.!؟\n]|$)/.test(noWindow)) count = 2;
          else if (/(?:^|\s)مرة(?:\s|[،.!؟\n]|$)/.test(noWindow)) count = 1;
          else if (/(?:^|\s)(واحداً|واحدا|واحد|واحدة|وحيداً|وحيدا|وحيد|وحيدة)(?:\s|[،.!؟\n]|$)/.test(after) || /(?:^|\s)(واحداً|واحدا|واحد|واحدة|وحيداً|وحيدا|وحيد|وحيدة)(?:\s|[،.!؟\n]|$)/.test(before)) count = 1;
        }
        out.push({ clause: cl, teamId, outcome, count, window, location: name });
        break;
      }
    }
  }
  return out;
}
// Man City gate v2 (2026-11-29, trio TQ1): the structured form
// facts for ONE window — the TRUE counts from the same matches
// array espnFormOf counted, most recent first. sequence is e.g.
// "WWDLW" (W/D/L per fixture, most recent first); as_of is the ISO
// date of the latest fixture counted.
function formFactsFor(f, matches, espnTeamId, got) {
  if (!matches || !matches.length) return null;
  const seq = matches.map((e) => {
    const g = e.homeId === espnTeamId ? e.homeGoals : e.awayGoals;
    const o = e.homeId === espnTeamId ? e.awayGoals : e.homeGoals;
    return g > o ? "W" : g === o ? "D" : "L";
  }).join("");
  return {
    kind: "form", team: f.teamId, window: f.window,
    wins: got.wins, draws: got.draws, losses: got.losses,