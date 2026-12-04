// test-fix-w5-f6-form-scope-2026-12-04.mjs — Wave 6 W5-F6 Phase 1
// (kahwa-worker worker.js): one-window-per-scope form verification.
//
// The finding: verifyFormClaim passed when EITHER the all-competitions
// window OR the league-only window matched (Opus's either/or), while
// the fetch covers domestic + UCL + UEL (+ UECL in Phase 1) only —
// no cup leg is fetched. A false claim could coincide with either of
// two shifted windows and ship. Phase 1 kills EITHER: each scope maps
// to exactly ONE window (league_only -> leagueOnly, league_euro ->
// leagueUEFAComp), and a generic ("all") claim is never count-checked
// — it strips (form_window_partial / form_scope_narrowed /
// form_claim_stripped) with no re-pick.
//
// Fixtures are SYNTHETIC, built to make the subset-vs-truth gap
// visible. The INVISIBLE fixtures (documented here, in NO stub
// schedule — the fetch cannot see them, exactly like a real cup tie):
//   * Man City FACup WIN, 2026-11-23 (City 2-0, most recent match):
//     true last 5 = W,L,W,L,D = 3W/1D/1L. A "2 wins in last 5" claim
//     is FALSE in truth but TRUE in the merged subset (2W/1D/2L) —
//     the old EITHER passed it.
//   * Man City FACup LOSS, 2026-11-23 (City 0-1, most recent match,
//     alternative truth for the GPT cup-loss case): true last 4 =
//     L,L,W,L = 1W. A "2 wins in last 4" claim is FALSE in truth but
//     TRUE in the league-only subset (2W/1D/1L) — the old EITHER
//     passed it via the league window.
// NOTE: verifyFormClaim's failure objects carry {reason, bad, facts}
// and NO ok field (the old convention) — direct-call assertions use
// !r.ok, never r.ok === false; only checkResultClaims adds ok:false.
// Run: node test-fix-w5-f6-form-scope-2026-12-04.mjs
import {
  checkResultClaims, extractFormClaims, verifyFormClaim,
  formScopeFromWording, espnLastN, espnFormOf, gradeSlotDiag,
  resultRetryEligible,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const PUB = Date.parse("2026-11-27T20:35:00Z");
const BASE = { slot: "test", date: "2026-11-27", page: "sports" };
const ITEM = { title: "", description: "", pubDate: "2026-11-27T20:35:00Z" };
const gate = (h, b, env = {}) => checkResultClaims(env, h, b, ITEM, PUB, BASE);

// ---------- fetch stub (ESPN schedules only; FotMob returns empty) ----------
const realFetch = globalThis.fetch;
let fetchedUrls = [];
const ev = (id, date, home, homeId, hg, away, awayId, ag, status = "STATUS_FULL_TIME") => ({
  id: String(id), date, name: `${away} at ${home}`,
  competitions: [{ status: { type: { name: status } }, competitors: [
    { homeAway: "home", team: { id: String(homeId), displayName: home }, score: { value: hg, winner: hg !== null && ag !== null && hg > ag } },
    { homeAway: "away", team: { id: String(awayId), displayName: away }, score: { value: ag, winner: hg !== null && ag !== null && ag > hg } },
  ] }],
});
// Man City PL (newest first). Subset last 5 = L,W,D,W,W = 4W/1D.
const CITY_PL = [
  ev(1, "2026-11-21T12:30Z", "Manchester City", 382, 1, "Fulham", 370, 2),
  ev(2, "2026-11-07T17:30Z", "Nottingham Forest", 393, 1, "Manchester City", 382, 3),
  ev(3, "2026-10-31T15:00Z", "Manchester City", 382, 2, "Brighton & Hove Albion", 331, 2),
  ev(4, "2026-10-24T15:00Z", "Aston Villa", 362, 0, "Manchester City", 382, 1),
  ev(5, "2026-10-17T15:00Z", "Manchester City", 382, 3, "Ipswich Town", 373, 1),
  ev(6, "2026-10-11T15:30Z", "Liverpool", 364, 0, "Manchester City", 382, 2),
  ev(7, "2026-09-27T15:00Z", "Manchester City", 382, 2, "Wolverhampton", 392, 0),
];
// Man City UCL, INTERLEAVED with the PL dates so the merged window
// differs from the league-only window (the old EITHER exploited the
// gap between the two). Merged last 5 = L,W,L,D,W = 2W/1D/2L;
// league-only last 5 = L,W,D,W,W = 3W/1D/1L; merged last 4 =
// L,W,L,D = 1W/1D/2L; league-only last 4 = L,W,D,W = 2W/1D/1L.
const CITY_UCL = [
  ev(11, "2026-11-04T20:00Z", "RB Leipzig", 11420, 2, "Manchester City", 382, 0),
  ev(12, "2026-10-20T18:45Z", "Manchester City", 382, 5, "AEK Athens", 887, 1),
  ev(13, "2026-09-08T18:45Z", "FC Porto", 437, 0, "Manchester City", 382, 2),
];
// Al Hilal (non-Euro, ksa.1) — domestic only. Last 5 = W,D,L,W,W = 3W/1D/1L.
const HILAL = [
  ev(21, "2026-11-20T17:00Z", "Al Hilal", 929, 2, "Al Nassr", 112, 0),
  ev(22, "2026-11-08T17:00Z", "Al Ittihad", 924, 1, "Al Hilal", 929, 1),
  ev(23, "2026-10-30T17:00Z", "Al Hilal", 929, 0, "Al Ahli", 955, 1),
  ev(24, "2026-10-18T17:00Z", "Al Qadsiah", 110, 1, "Al Hilal", 929, 2),
  ev(25, "2026-10-02T17:00Z", "Al Hilal", 929, 3, "Al Ettifaq", 107, 1),
];
// Real Betis (esp.1) — domestic 4 games + UECL 2 games.
// Merged last 5 (newest first): W(PL), D(PL), W(UECL), L(PL), W(UECL)
// = 4W/1D. Domestic alone has only 4 games, so a league-only last 5
// does not exist.
const BETIS_PL = [
  ev(31, "2026-11-22T18:30Z", "Real Betis", 244, 2, "Sevilla", 243, 1),
  ev(32, "2026-11-09T18:30Z", "Getafe", 245, 1, "Real Betis", 244, 1),
  ev(33, "2026-11-02T18:30Z", "Real Betis", 244, 0, "Real Madrid", 86, 1),
  ev(34, "2026-10-19T18:30Z", "Real Betis", 244, 3, "Valencia", 263, 0),
];
const BETIS_UECL = [
  ev(35, "2026-11-06T20:00Z", "Real Betis", 244, 2, "Genk", 175, 0),
  ev(36, "2026-10-23T20:00Z", "Utrecht", 181, 1, "Real Betis", 244, 2),
];
const SCHEDULES = {
  "eng.1:382": CITY_PL, "uefa.champions:382": CITY_UCL,
  "ksa.1:929": HILAL,
  "esp.1:244": BETIS_PL, "uefa.europa.conf:244": BETIS_UECL,
};
globalThis.fetch = async (url) => {
  fetchedUrls.push(String(url));
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    const m = u.match(/sports\/soccer\/([^/]+)\/teams\/([^/]+)\/schedule/);
    const key = m ? `${m[1]}:${m[2]}` : "";
    return { ok: true, json: async () => ({ events: SCHEDULES[key] || [] }) };
  }
  if (u.includes("fotmob.com/api/data/matches?date=")) {
    return { ok: true, json: async () => ({ leagues: [] }) };
  }
  throw new Error("unexpected fetch url in test: " + url);
};

// Capture structured log lines emitted during one call.
async function withLogs(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => { lines.push(a.join(" ")); };
  try { const out = await fn(); return { out, lines }; }
  finally { console.log = orig; }
}
const formLogs = (lines) => lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((o) => o && o.event === "form_window");

// ---------- Opus fixture E: the false-pass regression ----------
// The merged subset last 5 says 2W; the truth (with the invisible
// FACup win) is 3W. The old EITHER passed a generic "2 wins" claim
// on the merged subset although it is false in truth.
{
  const city = { teamId: "مانشستر سيتي", window: 5, clause: "حقق مانشستر سيتي انتصارين في آخر خمس مباريات" };
  // Direct proof the merged subset says 2W: a league_euro-scoped
  // "2 wins" claim PASSES against the fetched window (the old code
  // passed the generic claim on exactly this subset).
  const scopedPass = await verifyFormClaim({}, { ...city, outcome: "wins", count: 2, scope: "league_euro" }, PUB);
  check("E scoped league_euro 2W/5 passes (subset truth)", scopedPass.ok === true && scopedPass.source === "espn", JSON.stringify(scopedPass));
  // The same scope with the TRUE count (3W) mismatches the subset.
  const scopedWrong = await verifyFormClaim({}, { ...city, outcome: "wins", count: 3, scope: "league_euro" }, PUB);
  check("E scoped league_euro 3W/5 mismatches the subset (2W)", !scopedWrong.ok && scopedWrong.reason === "form_count_mismatch" && scopedWrong.facts && scopedWrong.facts.wins === 2, JSON.stringify(scopedWrong));
  // The generic claim strips at the gate — the count is never run,
  // even though the merged subset would have matched it.
  const r = await gate("", "قدم الفريق أداء قويا في المباراة. حقق مانشستر سيتي انتصارين في آخر خمس مباريات.");
  check("E generic 2W/5 strips (form_window_partial)", r.ok === false && r.reason === "form_window_partial" && r.facts === null, JSON.stringify(r));
  check("E generic strip is not retry-eligible", resultRetryEligible(r) === false, JSON.stringify(r));
  check("E generic strip keeps the clean sentence", !!r.stripped && r.stripped.body.includes("قدم الفريق أداء قويا") && !r.stripped.body.includes("انتصارين"), JSON.stringify(r.stripped));
  const rerun = await gate("", r.stripped.body);
  check("E re-run on stripped text passes (no re-pick)", rerun.ok === true && rerun.checked === false, JSON.stringify(rerun));
}

// ---------- GPT cup-loss case ----------
// True last 4 (with the invisible FACup loss) = 1W; the league-only
// subset last 4 = 2W. A generic "2 wins in last 4" claim would have
// passed under the old EITHER via the league window; it must strip
// before any count runs.
{
  const r = await gate("", "قدم الفريق أداء قويا في المباراة. حقق مانشستر سيتي فوزين في آخر أربع مباريات.");
  check("GPT cup-loss generic 2W/4 strips", r.ok === false && r.reason === "form_window_partial" && r.facts === null, JSON.stringify(r));
  const scoped = await verifyFormClaim({}, { teamId: "مانشستر سيتي", outcome: "wins", count: 2, window: 4, scope: "league_only", clause: "حقق مانشستر سيتي فوزين في آخر أربع مباريات في الدوري" }, PUB);
  check("GPT cup-loss league_only 2W/4 passes (the window the old EITHER used)", scoped.ok === true, JSON.stringify(scoped));
}

// ---------- Fable Test A: cup-in-window, correctly scoped -> PASS ----------
// The invisible FACup tie sits inside the window, but the claim is
// league-scoped ("في الدوري"), so the cup is irrelevant: league-only
// last 5 = 3W/1D/1L, and the claim is verified against exactly that.
{
  const r = await gate("", "حقق مانشستر سيتي ثلاثة انتصارات وتعادل واحد في آخر خمس مباريات في الدوري.");
  check("Fable A league-scoped 3W/1D in 5 passes", r.ok === true && r.checked === true, JSON.stringify(r));
  const f = extractFormClaims("", "حقق مانشستر سيتي ثلاثة انتصارات وتعادل واحد في آخر خمس مباريات في الدوري.");
  check("Fable A claims carry scope league_only", f.length === 2 && f.every((c) => c.scope === "league_only"), JSON.stringify(f));
}

// ---------- Fable Test B: same fixtures, generic claim -> strip ----------
// Same counts as Test A, but the wording names no scope: the gate
// strips, no form_count_mismatch anywhere, no re-pick.
{
  const r = await gate("", "قدم الفريق أداء قويا في المباراة. حقق مانشستر سيتي ثلاثة انتصارات وتعادل واحد في آخر خمس مباريات.");
  check("Fable B generic 3W/1D strips (no mismatch)", r.ok === false && r.reason === "form_window_partial", JSON.stringify(r));
  check("Fable B stripped text re-runs clean", (await gate("", r.stripped.body)).ok === true, JSON.stringify(r.stripped));
}

// ---------- GPT three cases ----------
{
  // (1) scope "all" -> the gate fires immediately, the count never
  // runs: even a count that MATCHES the merged subset still strips.
  const all = await verifyFormClaim({}, { teamId: "مانشستر سيتي", outcome: "wins", count: 2, window: 5, scope: "all", clause: "حقق مانشستر سيتي انتصارين في آخر خمس مباريات" }, PUB);
  check("GPT-1 scope all strips even when the count matches", !all.ok && all.reason === "form_window_partial" && all.facts === null, JSON.stringify(all));
  // (2) scope "league_euro", no cup in the window -> PASS, and the
  // form_window log line records the pass.
  const { out: euroPass, lines } = await withLogs(() => verifyFormClaim({}, { teamId: "مانشستر سيتي", outcome: "wins", count: 2, window: 5, scope: "league_euro", clause: "حقق مانشستر سيتي انتصارين في آخر خمس مباريات" }, PUB));
  check("GPT-2 scope league_euro 2W/5 passes", euroPass.ok === true && euroPass.source === "espn", JSON.stringify(euroPass));
  const pl = formLogs(lines);
  check("GPT-2 pass emits a form_window log (result pass)", pl.length === 1 && pl[0].result === "pass" && pl[0].proven === true && pl[0].counted === "2-1-2" && pl[0].scope === "league_euro", JSON.stringify(pl));
  // (3) scope "league_euro", genuinely wrong count -> mismatch,
  // Grade C re-pick.
  const wrong = await verifyFormClaim({}, { teamId: "مانشستر سيتي", outcome: "wins", count: 3, window: 5, scope: "league_euro", clause: "حقق مانشستر سيتي ثلاثة انتصارات في آخر خمس مباريات" }, PUB);
  check("GPT-3 scope league_euro wrong count mismatches", !wrong.ok && wrong.reason === "form_count_mismatch" && wrong.facts && wrong.facts.wins === 2, JSON.stringify(wrong));
  check("GPT-3 mismatch grades C (re-pick)", gradeSlotDiag({ ok: false, reason: wrong.reason }) === "C");
  check("GPT-3 mismatch is retry-eligible", resultRetryEligible(wrong) === true, JSON.stringify(wrong));
}

// ---------- Non-Euro team: generic claim strips (Fable carve-out rejected) ----------
// Al Hilal's domestic last 5 IS 3W — the generic claim is true in the
// domestic window, but generic still strips: the carve-out (verify a
// generic claim against leagueOnly for non-Euro teams) would pass a
// sentence that certifies continental ties the fetch cannot see.
{
  const r = await gate("", "قدم الفريق أداء قويا في المباراة. حقق الهلال ثلاثة انتصارات في آخر خمس مباريات.");
  check("non-Euro generic 3W/5 strips (carve-out rejected)", r.ok === false && r.reason === "form_window_partial", JSON.stringify(r));
  const leaguePass = await verifyFormClaim({}, { teamId: "الهلال", outcome: "wins", count: 3, window: 5, scope: "league_only", clause: "حقق الهلال ثلاثة انتصارات في آخر خمس مباريات في الدوري" }, PUB);
  check("non-Euro league_only 3W/5 passes", leaguePass.ok === true, JSON.stringify(leaguePass));
  const euroStrip = await verifyFormClaim({}, { teamId: "الهلال", outcome: "wins", count: 3, window: 5, scope: "league_euro", clause: "حقق الهلال ثلاثة انتصارات في آخر خمس مباريات" }, PUB);
  check("non-Euro league_euro strips (continental_data_unavailable)", !euroStrip.ok && euroStrip.reason === "form_window_partial", JSON.stringify(euroStrip));
}

// ---------- Legacy claims: wording fallback + form_scope_unset log ----------
{
  // Legacy league wording -> league_only fallback, passes, logs unset.
  // League-only last 7 = L,W,D,W,W,W,W = 5W/1D/1L.
  const { out: legPass, lines: legLines } = await withLogs(() => verifyFormClaim({}, { teamId: "مانشستر سيتي", outcome: "wins", count: 5, window: 7, clause: "حقق مانشستر سيتي خمسة انتصارات في آخر سبع مباريات في الدوري" }, PUB));
  check("legacy league wording falls back to league_only and passes", legPass.ok === true, JSON.stringify(legPass));
  const ll = formLogs(legLines);
  check("legacy fallback logs form_scope_unset", ll.length === 1 && ll[0].form_scope_unset === true && ll[0].scope === "league_only", JSON.stringify(ll));
  // Legacy generic wording, league count matches -> narrowed (strip
  // with the narrow log, never a pass on a generic sentence).
  const { out: narrowed, lines: narLines } = await withLogs(() => verifyFormClaim({}, { teamId: "مانشستر سيتي", outcome: "wins", count: 5, window: 7, clause: "حقق مانشستر سيتي خمسة انتصارات في آخر سبع مباريات" }, PUB));
  check("legacy generic wording narrows when league matches", !narrowed.ok && narrowed.reason === "form_scope_narrowed", JSON.stringify(narrowed));
  const nl = formLogs(narLines);
  check("narrowed log carries result narrowed + scope all", nl.length === 1 && nl[0].result === "narrowed" && nl[0].scope === "all" && nl[0].form_scope_unset === true, JSON.stringify(nl));
  // Legacy generic wording, league count does NOT match -> stripped.
  const stripped = await verifyFormClaim({}, { teamId: "مانشستر سيتي", outcome: "wins", count: 1, window: 7, clause: "حقق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات" }, PUB);
  check("legacy generic wording strips when league does not match", !stripped.ok && stripped.reason === "form_claim_stripped", JSON.stringify(stripped));
  // A single UEFA competition named alone is NOT league_euro: no
  // UCL-only window exists, so it falls through to "all".
  check("formScopeFromWording UCL alone -> all", formScopeFromWording("حقق مانشستر سيتي فوزين في آخر خمس مباريات في دوري أبطال أوروبا") === "all");
  check("formScopeFromWording broad Europe -> league_euro", formScopeFromWording("حقق مانشستر سيتي فوزين في آخر خمس مباريات في المسابقات الأوروبية") === "league_euro");
  check("formScopeFromWording league -> league_only", formScopeFromWording("حقق مانشستر سيتي فوزين في آخر خمس مباريات في الدوري") === "league_only");
  check("formScopeFromWording mixed markers -> all", formScopeFromWording("حقق مانشستر سيتي فوزين في آخر خمس مباريات في الدوري وفي المسابقات الأوروبية") === "all");
  check("formScopeFromWording generic -> all", formScopeFromWording("حقق مانشستر سيتي فوزين في آخر خمس مباريات") === "all");
}

// ---------- UECL: a Conference League tie inside the window is counted ----------
// Real Betis, merged last 5 = W,D,W(UECL),L,W(UECL) = 3W/1D/1L. Without
// the UECL leg the merged window would hold only 4 events (no last 5
// at all), so the PASS itself proves the UECL fetch happened.
{
  fetchedUrls = [];
  const pass4 = await verifyFormClaim({}, { teamId: "ريال بيتيس", outcome: "wins", count: 3, window: 5, scope: "league_euro", clause: "حقق ريال بيتيس ثلاثة انتصارات في آخر خمس مباريات" }, PUB);
  check("UECL scoped league_euro 3W/5 passes (UECL tie counted)", pass4.ok === true, JSON.stringify(pass4));
  check("UECL schedule was fetched", fetchedUrls.some((u) => u.includes("uefa.europa.conf") && u.includes("teams/244/schedule")), JSON.stringify(fetchedUrls));
  const passD = await verifyFormClaim({}, { teamId: "ريال بيتيس", outcome: "draws", count: 1, window: 5, scope: "league_euro", clause: "تعادل ريال بيتيس مرة واحدة في آخر خمس مباريات" }, PUB);
  check("UECL scoped league_euro 1D/5 passes", passD.ok === true, JSON.stringify(passD));
  // The counted form pins the UECL tie: claim 2W, mismatch facts say 3W.
  const wrong = await verifyFormClaim({}, { teamId: "ريال بيتيس", outcome: "wins", count: 2, window: 5, scope: "league_euro", clause: "حقق ريال بيتيس انتصارين في آخر خمس مباريات" }, PUB);
  check("UECL mismatch facts count the UECL tie (3W)", !wrong.ok && wrong.reason === "form_count_mismatch" && wrong.facts && wrong.facts.wins === 3 && wrong.facts.draws === 1, JSON.stringify(wrong));
  // League-only last 5 does not exist for Betis (4 domestic games):
  // Phase 2 (trio unanimous): the window is IMPOSSIBLE as claimed —
  // the claim comes back as form_window_impossible with the TRUE
  // form over the 4 matches that exist (facts window = 4), and it is
  // retry-eligible (one re-pick with the corrected facts), NOT
  // result_unresolved.
  const leagueOnly = await verifyFormClaim({}, { teamId: "ريال بيتيس", outcome: "wins", count: 3, window: 5, scope: "league_only", clause: "حقق ريال بيتيس ثلاثة انتصارات في آخر خمس مباريات في الدوري" }, PUB);
  check("UECL league_only last 5 incomplete -> form_window_impossible", !leagueOnly.ok && leagueOnly.reason === "form_window_impossible", JSON.stringify(leagueOnly));
  check("UECL impossible facts carry the true form over 4 matches", leagueOnly.facts && leagueOnly.facts.window === 4 && leagueOnly.facts.wins === 2 && leagueOnly.facts.draws === 1 && leagueOnly.facts.losses === 1, JSON.stringify(leagueOnly.facts));
  check("UECL impossible is retry-eligible", resultRetryEligible(leagueOnly) === true, JSON.stringify(leagueOnly));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
