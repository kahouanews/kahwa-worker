    sequence: seq, as_of: new Date(matches[0].dateMs).toISOString().slice(0, 10),
    claimed_raw: f.clause || "", source: "espn",
    fetched_at: new Date().toISOString(),
  };
}
// Verify ONE form claim against the ESPN schedules (FotMob has no
// schedule endpoint, so an unmapped team's form is unverifiable).
// Pass when EITHER the all-competitions window OR the league-only
// window matches exactly (Opus's either/or). Returns null (pass) or
// {reason, bad, source, facts} — facts is the TRUE form (TQ1) on a
// count mismatch, null when nothing was resolved.
async function verifyFormClaim(env, f, pubTs) {
  if (f.count === null || f.count === undefined) return { reason: "result_unresolved", bad: ["unparsed-form:" + f.outcome + "/" + f.window], facts: null };
  if (!f.teamId) return { reason: "result_unresolved", bad: ["form-no-team"], facts: null };
  const latin = arToLatinTeamMap().get(f.teamId);
  if (!latin) return { reason: "result_unresolved", bad: ["unmapped-team:" + f.teamId], facts: null };
  const sched = await espnTeamSchedules(env, latin);
  if (!sched.mapped) return { reason: "result_unresolved", bad: ["form-unmapped:" + f.teamId], facts: null };
  if (sched.down) return { reason: "result_nodata", bad: ["both-down"], facts: null };
  const allComp = espnLastN(sched.events, pubTs, f.window);
  const leagueOnly = espnLastN(sched.domesticEvents, pubTs, f.window);
  if (!allComp && !leagueOnly) return { reason: "result_unresolved", bad: ["incomplete-window:" + f.window], facts: null };
  const match = (matches) => matches && espnFormOf(matches, sched.id)[f.outcome] === f.count;
  if (match(allComp) || match(leagueOnly)) return { ok: true, source: "espn" };
  const used = allComp || leagueOnly;
  const got = espnFormOf(used, sched.id);
  return { reason: "form_count_mismatch", bad: ["form:" + f.teamId + " " + f.outcome + "=" + f.count + "/" + f.window + " got " + JSON.stringify(got)], facts: formFactsFor(f, used, sched.id, got) };
}
// R5 manager+club pairs (v1): only managers VERIFIED live are
// checkable. Enzo Maresca = Manchester City manager since 29 Jun
// 2026 (Jenny, live: Al Jazeera + Reuters + Premier League official,
// 29 Nov 2026). No live manager source exists in the worker: ESPN
// teams/382 returns coaches:null, FotMob /api/teams 404s — so R5 is
// a verified-pairs table, not a lookup. Any other manager is out of
// scope (pass, logged manager_unmapped); a verified manager paired
// with a DIFFERENT club fails closed.
const MANAGER_CLUB_VERIFIED = { "إنزو ماريسكا": "مانشستر سيتي" };
const MANAGER_SHORT = { "ماريسكا": "إنزو ماريسكا" };
function extractManagerClaims(headline, body) {
  const out = [];
  const norm = (s) => String(s || "").replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي");
  const text = (headline || "") + "\n" + (body || "");
  const clauses = String(text).split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  const seen = new Set();
  for (const cl of clauses) {
    const teams = arTeamPositions(cl);
    if (teams.length !== 1) continue; // ambiguous pairing — out of scope
    for (const [full, teamId] of Object.entries(MANAGER_CLUB_VERIFIED)) {
      const names = [full, ...Object.keys(MANAGER_SHORT).filter((k) => MANAGER_SHORT[k] === full)];
      if (!names.some((nm) => norm(cl).includes(norm(nm)))) continue;
      const k = cl + "|" + full;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ clause: cl, manager: full, teamId: teams[0].id, verifiedTeamId: teamId, location: norm(headline || "").includes(norm(cl)) ? "headline" : "body" });
    }
  }
  return out;
}
// Remove the failing clauses from headline/body (Opus strip-and-
// rerun). Returns {headline, body} or null when stripping would
// empty the headline or the body.
function stripResultClaims(headline, body, clauses) {
  // Compare clauses punctuation-insensitively: callers may pass a
  // clause with its trailing period, the split parts never carry one.
  const norm = (s) => String(s).trim().replace(/[.!؟،\n]+$/g, "");
  const drop = new Set((clauses || []).map((c) => norm(c)));
  if (!drop.size) return null;
  const strip = (text) => String(text || "").split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean).filter((s) => !drop.has(norm(s))).join("، ");
  const h = strip(headline), b = strip(body);
  const headlineWas = String(headline || "").trim(), bodyWas = String(body || "").trim();
  if (!h && !b) return null; // nothing left at all
  if (headlineWas && !h) return null; // headline claim stripped -> reject slot (trio rule)
  if (bodyWas && !b) return null; // body emptied -> nothing left to post
  if (h === headlineWas && b === bodyWas) return null; // nothing removed
  return { headline: h, body: b };
}
// Remove a "مع/بقيادة <manager>" attachment (Opus #12: the name is
// stripped from the headline, the rest of the headline survives).
// Returns {headline, body} or null when the name is not detachable.
function stripManagerName(headline, body, manager) {
  const short = Object.keys(MANAGER_SHORT).find((k) => MANAGER_SHORT[k] === manager);
  const names = [manager, short].filter(Boolean).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pat = new RegExp("(?:مع|بقيادة)\\s+(?:" + names.join("|") + ")");
  const stripOne = (text) => {
    if (!pat.test(text || "")) return null;
    const out = String(text).replace(pat, "").replace(/\s{2,}/g, " ").replace(/\s+،/g, "،").trim();
    return out || null;
  };
  const h = stripOne(headline || "");
  if (h !== null) return { headline: h, body: body || "" };
  const b = stripOne(body || "");
  if (b !== null) return { headline: headline || "", body: b };
  return null;
}
function claimLocation(headline, clause) {
  const hClauses = String(headline || "").split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  return hClauses.includes(String(clause || "").trim()) ? "headline" : "body";
}
// The gate. -> {ok:true, checked, claims, source} or
// {ok:false, reason, bad, stripped, facts}. facts is the structured
// truth (TQ1) on a mismatch — null when nothing was resolved
// (unresolved/nodata), which is the single retry-eligibility check.
// checked=false means zero result/form/manager claims (fail-open
// only when there is nothing to verify — Fable's rule). Every verdict
// is logged to the guard log with the slot id (base) — Opus's trace
// requirement.
async function checkResultClaims(env, headline, body, item, pubTs, base = {}) {
  const text = (headline || "") + "\n" + (body || "");
  const draftTeams = arTeamPositions(text);
  const draftIds = [...new Set(draftTeams.map((t) => t.id))];
  const claims = extractScoreClaims(headline, body);
  const formClaims = extractFormClaims(headline, body);
  const mgrClaims = extractManagerClaims(headline, body);
  const sources = new Set();
  let checked = 0;
  let shootoutUnverified = false;
  const fail = (reason, bad, clause, manager, facts) => {
    const location = claimLocation(headline, clause);
    let stripped = null;
    if (location === "body" && clause) stripped = stripResultClaims(headline, body, [clause]);
    else if (manager) stripped = stripManagerName(headline, body, manager);
    log("slot_result_claims", { ...base, ok: false, reason, bad: (bad || []).join(",").slice(0, 200), checked, source: [...sources].join("+") || "none" });
    return { ok: false, reason, bad, stripped, facts: facts || null };
  };
  for (const m of mgrClaims) {
    checked++;
    if (m.teamId !== m.verifiedTeamId) {
      return fail("manager_unverified", ["manager:" + m.manager + " with " + m.teamId + " verified:" + m.verifiedTeamId], m.clause, m.manager, { kind: "manager", manager: m.manager, team: m.verifiedTeamId, claimed_team: m.teamId, source: "verified-table", fetched_at: new Date().toISOString() });
    }
  }
  for (const c of claims) {
    if (c.framing === "half") continue;
    if (c.framing !== "final" && c.framing !== "current" && c.framing !== "score") continue;
    if (!c.pair || c.pair.length < 2) continue;
    if ((c.score === null || c.score === undefined) && (c.teamGoals === null || c.teamGoals === undefined)) {
      if (AR_WIN_VERB_RE.test(c.clause) || AR_LOSE_VERB_RE.test(c.clause)) {
        const num = unparsedNumberIn(c.clause);
        if (num) {
          // 2026-11-29 (Man City gate v2, trio TQ3): the fixture IS
          // known here, only the wording failed to parse — resolve
          // it so the ladder can retry with the true facts. facts
          // null (unresolvable) means no retry, same as unresolved.
          const vr = await verifyScoreClaim(env, c, pubTs);
          if (vr.source) sources.add(vr.source);
          return fail("unparsed_result_claim", ["unparsed:" + num + " in " + c.clause.slice(0, 60)], c.clause, undefined, vr.facts || null);
        }
        // Scoreless result claim ("فاز سيتي على ليفربول", no score):
        // direction is still verifiable below; the missing score is
        // checkResultHasScore's territory, not this gate's.
      }
    }
    const r = await verifyScoreClaim(env, c, pubTs);
    if (r.source) sources.add(r.source);
    if (r.ok) { checked++; if (r.shootout) shootoutUnverified = true; continue; }
    return fail(r.reason, r.bad, c.clause, undefined, r.facts || null);
  }
  const covered = new Set(claims.map((c) => c.clause));
  const allClauses = text.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const cl of allClauses) {
    if (covered.has(cl)) continue;
    const pos = arTeamPositions(cl);
    if (pos.length !== 1) continue;
    if (!AR_WIN_VERB_RE.test(cl) && !AR_LOSE_VERB_RE.test(cl)) continue;
    const digits = scorePairsIn(cl);
    const worded = wordedScoreIn(cl);
    if (!digits.length && !worded) continue;
    if (draftIds.length === 2) {
      const other = draftIds.find((id) => id !== pos[0].id);