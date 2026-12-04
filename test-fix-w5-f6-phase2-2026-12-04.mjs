// test-fix-w5-f6-phase2-2026-12-04.mjs — Wave 6 W5-F6 Phase 2
// (kahwa-worker worker.js): per-team coverage map + conditional cup
// fetch + no-room test.
//
// Phase 2 (trio unanimous, comparison W5-F6-comparison.md):
//  * the coverage map (KV espn:comps:<teamId>:<seasonYear>, TTL 7d)
//    decides which leagues to fetch — a warm map reads only the
//    comps where the team has events; a cold fetch reads the full
//    candidate set (domestic + 3 UEFA legs + confirmed cups, max 6)
//    in one parallel batch and writes the learned map;
//  * the no-room test proves no fixture hides in the window's gaps
//    (threshold 5 days = 2 x 2.5d safe floor, pinned from REAL ESPN
//    calendars — probe-threshold.md: minimum merged turnaround
//    2.67d, Celtic 2026-09-17 -> 2026-09-20). A suspicious gap
//    escalates ONCE to a cold fetch; gaps > 21d are breaks;
//  * the outcome ladder: pass / mismatch (re-pick with true form) /
//    impossible (form_window_impossible, re-pick with true form over
//    the matches that exist) / strip (form_window_partial, no
//    re-pick) / unresolved (result_unresolved, no re-pick).
//
// Fixtures are SYNTHETIC. The FA Cup ties for Man City are VISIBLE
// in the stub (unlike Phase 1's invisible ties) — the point is that
// a STALE warm map (league + UCL only) does NOT see them, and the
// no-room test must force the cold fetch that does.
// Run: node test-fix-w5-f6-phase2-2026-12-04.mjs
import {
  verifyFormClaim, espnLastN, espnLastNPlus, espnFormOf,
  espnParseEvent, formNoRoom, formSeasonYear, formCandidateComps,
  formCoverageComplete, resultRetryEligible,
  FORM_NO_ROOM_GAP_DAYS, FORM_BREAK_GAP_DAYS, FORM_COVERAGE_CUPS,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const PUB = Date.parse("2026-11-27T20:35:00Z");
const BASE = { slot: "test", date: "2026-11-27", page: "sports" };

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
// Man City PL (newest first). Domestic last 5 = L,W,D,W,W = 3W/1D/1L.
const CITY_PL = [
  ev(1, "2026-11-21T12:30Z", "Manchester City", 382, 1, "Fulham", 370, 2),
  ev(2, "2026-11-07T17:30Z", "Nottingham Forest", 393, 1, "Manchester City", 382, 3),
  ev(3, "2026-10-31T15:00Z", "Manchester City", 382, 2, "Brighton & Hove Albion", 331, 2),
  ev(4, "2026-10-24T15:00Z", "Aston Villa", 362, 0, "Manchester City", 382, 1),
  ev(5, "2026-10-17T15:00Z", "Manchester City", 382, 3, "Ipswich Town", 373, 1),
  ev(6, "2026-10-11T15:30Z", "Liverpool", 364, 0, "Manchester City", 382, 2),
  ev(7, "2026-09-27T15:00Z", "Manchester City", 382, 2, "Wolverhampton", 392, 0),
];
const CITY_UCL = [
  ev(11, "2026-11-04T20:00Z", "RB Leipzig", 11420, 2, "Manchester City", 382, 0),
  ev(12, "2026-10-20T18:45Z", "Manchester City", 382, 5, "AEK Athens", 887, 1),
  ev(13, "2026-09-08T18:45Z", "FC Porto", 437, 0, "Manchester City", 382, 2),
];
// FA Cup ties: a LOSS on 2026-11-14 and a WIN on 2026-10-28.
// Cold merged last 5 = L(PL), L(FA), W(PL), L(UCL), D(PL) = 1W/1D/3L.
// Warm (league+UCL only) merged last 5 = L,W,L,D,W = 2W/1D/2L.
// The FA loss flips the count — the escalation must find it.
const CITY_FA = [
  ev(15, "2026-11-14T15:00Z", "Newcastle United", 361, 2, "Manchester City", 382, 0),
  ev(16, "2026-10-28T19:45Z", "Manchester City", 382, 3, "Stoke City", 342, 1),
];
// Real Betis (esp.1): 4 domestic + 2 UECL = 6 events total.
// Merged last 6 = W,D,W,L,W,W = 4W/1D/1L (the whole season so far).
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
// FC Porto (por.1 — NO confirmed cup id): 5 domestic + 1 UCL.
// Merged last 5 = W,L,W,W,D = 3W/1D/1L, but the gaps are wide
// (pubTs -> 11-22 is 5.4d; 11-22 -> 11-08 is 14d), so the window
// can never be proven for league_euro.
const PORTO_PL = [
  ev(41, "2026-11-22T20:30Z", "FC Porto", 437, 2, "Braga", 450, 0),
  ev(42, "2026-11-08T20:30Z", "Benfica", 1929, 1, "FC Porto", 437, 0),
  ev(43, "2026-10-25T20:30Z", "FC Porto", 437, 3, "Vitoria Guimaraes", 470, 1),
  ev(44, "2026-10-18T20:30Z", "Estoril", 471, 1, "FC Porto", 437, 1),
  ev(45, "2026-10-04T20:30Z", "FC Porto", 437, 2, "Boavista", 472, 0),
];
const PORTO_UCL = [
  ev(46, "2026-11-05T20:00Z", "FC Porto", 437, 1, "Inter", 110, 0),
];
// Celtic (sco.1 — NO confirmed cup id): 5 domestic + 1 UCL, ALL
// gaps dense (<= 3d). Merged last 6 = W,D,W,W,L,W = 4W/1D/1L —
// the whole season so far, but no boundary event exists and
// coverage is incomplete, so the window is unprovable.
const CELTIC_PL = [
  ev(51, "2026-11-24T19:45Z", "Celtic", 256, 2, "Rangers", 257, 1),
  ev(52, "2026-11-21T15:00Z", "Hearts", 258, 1, "Celtic", 256, 1),
  ev(53, "2026-11-18T19:45Z", "Celtic", 256, 3, "Aberdeen", 259, 0),
  ev(54, "2026-11-15T15:00Z", "Hibernian", 260, 2, "Celtic", 256, 1),
  ev(55, "2026-11-12T19:45Z", "Celtic", 256, 1, "Dundee United", 261, 0),
];
const CELTIC_UCL = [
  ev(56, "2026-11-19T20:00Z", "Celtic", 256, 2, "RB Salzburg", 262, 0),
];
const SCHEDULES = {
  "eng.1:382": CITY_PL, "uefa.champions:382": CITY_UCL, "eng.fa:382": CITY_FA,
  "esp.1:244": BETIS_PL, "uefa.europa.conf:244": BETIS_UECL,
  "por.1:437": PORTO_PL, "uefa.champions:437": PORTO_UCL,
  "sco.1:256": CELTIC_PL, "uefa.champions:256": CELTIC_UCL,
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

// Minimal KV stub for the coverage map.
const kvStore = (seed = {}) => {
  const store = { ...seed };
  const puts = [];
  return {
    store, puts,
    kv: {
      get: async (k) => (k in store ? store[k] : null),
      put: async (k, v, opts) => { store[k] = v; puts.push({ k, v, opts }); },
    },
  };
};
const CITY_WARM_MAP = { "espn:comps:382:2026": JSON.stringify({ comps: ["eng.1", "uefa.champions"], season: 2026, at: Date.now() }) };

// Capture structured log lines emitted during one call.
async function withLogs(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => { lines.push(a.join(" ")); };
  try { const out = await fn(); return { out, lines }; }
  finally { console.log = orig; }
}
const formLogs = (lines) => lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((o) => o && o.event === "form_window");
const DAY = 86400000;
const mkEv = (dateMs, finished = true) => ({ id: "x" + dateMs, dateMs, finished, homeId: "382", awayId: "1", homeGoals: 1, awayGoals: 0 });

// ---------- 1. threshold pinning (unit) ----------
{
  check("threshold is 5 days (pinned from real calendars)", FORM_NO_ROOM_GAP_DAYS === 5, String(FORM_NO_ROOM_GAP_DAYS));
  check("break threshold is 21 days", FORM_BREAK_GAP_DAYS === 21, String(FORM_BREAK_GAP_DAYS));
  // Dense gaps (< 5d) prove the window even with incomplete coverage.
  // (All fixtures sit close to PUB so the pubTs -> e1 edge is dense
  // too — the gap test checks that edge as well.)
  const dense = [mkEv(Date.parse("2026-11-26T12:00Z")), mkEv(Date.parse("2026-11-23T12:00Z")), mkEv(Date.parse("2026-11-20T12:00Z"))];
  const p1 = formNoRoom(dense, mkEv(Date.parse("2026-11-17T12:00Z")), PUB, false);
  check("dense gaps prove the window (incomplete coverage)", p1.proven === true && p1.reason === null, JSON.stringify(p1));
  // A gap of exactly 5.0 days is suspicious; 4.99d is not.
  const edge5 = [mkEv(Date.parse("2026-11-26T20:35Z")), mkEv(Date.parse("2026-11-21T20:35Z"))];
  const p2 = formNoRoom(edge5, mkEv(Date.parse("2026-11-16T20:35Z")), PUB, false);
  check("gap of exactly 5.0d is suspicious", p2.proven === false && p2.reason === "interior-gap", JSON.stringify(p2));
  const edge499 = [mkEv(Date.parse("2026-11-26T20:35Z")), mkEv(Date.parse("2026-11-21T21:00Z"))];
  const p3 = formNoRoom(edge499, mkEv(Date.parse("2026-11-16T21:30Z")), PUB, false);
  check("gap of 4.99d proves the window", p3.proven === true, JSON.stringify(p3));
  // A 22-day gap is a break (skipped); a 14-day gap is suspicious.
  const brk = [mkEv(Date.parse("2026-11-26T12:00Z")), mkEv(Date.parse("2026-11-04T12:00Z"))];
  const p4 = formNoRoom(brk, mkEv(Date.parse("2026-11-01T12:00Z")), PUB, false);
  check("22-day break gap does not block proof", p4.proven === true, JSON.stringify(p4));
  const intl = [mkEv(Date.parse("2026-11-26T12:00Z")), mkEv(Date.parse("2026-11-12T12:00Z"))];
  const p5 = formNoRoom(intl, mkEv(Date.parse("2026-11-09T12:00Z")), PUB, false);
  check("14-day international-break gap is suspicious", p5.proven === false && p5.reason === "interior-gap", JSON.stringify(p5));
  // No boundary event: complete coverage proves (whole season so
  // far); incomplete coverage does not.
  const p6 = formNoRoom(dense, null, PUB, true);
  check("no boundary + complete coverage proves", p6.proven === true, JSON.stringify(p6));
  const p7 = formNoRoom(dense, null, PUB, false);
  check("no boundary + incomplete coverage is unproven", p7.proven === false && p7.reason === "no_boundary_event", JSON.stringify(p7));
  // Complete coverage proves without running the gap test at all.
  const wide = [mkEv(Date.parse("2026-11-21T12:00Z")), mkEv(Date.parse("2026-11-01T12:00Z"))];
  const p8 = formNoRoom(wide, mkEv(Date.parse("2026-10-25T12:00Z")), PUB, true);
  check("complete coverage proves despite a 20-day gap", p8.proven === true, JSON.stringify(p8));
  // Season year + candidate sets.
  check("season year: Dec 2026 -> 2026", formSeasonYear(Date.parse("2026-12-04T00:00Z")) === 2026);
  check("season year: Feb 2027 -> 2026", formSeasonYear(Date.parse("2027-02-01T00:00Z")) === 2026);
  check("season year: Jul 2026 -> 2025", formSeasonYear(Date.parse("2026-07-15T00:00Z")) === 2025);
  check("season year: Aug 2026 -> 2026", formSeasonYear(Date.parse("2026-08-01T00:00Z")) === 2026);
  const eng = formCandidateComps("eng.1");
  check("England candidate set is 6 (league + 3 UEFA + 2 cups)", eng.length === 6 && eng[0] === "eng.1" && eng.includes("eng.fa") && eng.includes("eng.league_cup"), JSON.stringify(eng));
  check("Saudi candidate set is domestic only", JSON.stringify(formCandidateComps("ksa.1")) === JSON.stringify(["ksa.1"]));
  check("Spain candidate set is 5 (league + 3 UEFA + 1 cup)", formCandidateComps("esp.1").length === 5 && formCandidateComps("esp.1").includes("esp.copa_del_rey"));
  check("Netherlands has no confirmed cup", !("ned.1" in FORM_COVERAGE_CUPS) && !("por.1" in FORM_COVERAGE_CUPS) && !("sco.1" in FORM_COVERAGE_CUPS) && !("tur.1" in FORM_COVERAGE_CUPS));
  // espnLastNPlus structure + espnLastN contract intact.
  const evs = [mkEv(Date.parse("2026-11-21T12:00Z")), mkEv(Date.parse("2026-11-18T12:00Z")), mkEv(Date.parse("2026-11-15T12:00Z"))];
  const lp1 = espnLastNPlus(evs, PUB, 2);
  check("espnLastNPlus ok: window 2 + boundary", lp1.reason === "ok" && lp1.window.length === 2 && lp1.boundary && lp1.available === 3, JSON.stringify(lp1));
  const lp2 = espnLastNPlus(evs, PUB, 3);
  check("espnLastNPlus no_boundary_event: window 3, no boundary", lp2.reason === "no_boundary_event" && lp2.window.length === 3 && lp2.boundary === null, JSON.stringify(lp2));
  const lp3 = espnLastNPlus(evs, PUB, 5);
  check("espnLastNPlus fewer_than_n: window null, available 3", lp3.reason === "fewer_than_n" && lp3.window === null && lp3.available === 3, JSON.stringify(lp3));
  check("espnLastN still returns N or null", espnLastN(evs, PUB, 2).length === 2 && espnLastN(evs, PUB, 5) === null);
  // Unfinished events are skipped by the window builder.
  const withUnfin = [mkEv(Date.parse("2026-11-25T12:00Z"), false), ...evs];
  const lp4 = espnLastNPlus(withUnfin, PUB, 2);
  check("espnLastNPlus skips unfinished events", lp4.window[0].dateMs === Date.parse("2026-11-21T12:00Z"), JSON.stringify(lp4.window.map((e) => e.dateMs)));
}

// ---------- 2. shootout ties count as draws ----------
{
  const pen = ev(99, "2026-11-20T20:00Z", "Manchester City", 382, 2, "Real Madrid", 86, 2, "STATUS_FINAL_PEN");
  const parsed = espnParseEvent(pen);
  check("STATUS_FINAL_PEN parses as finished", parsed && parsed.finished === true && parsed.homeGoals === 2 && parsed.awayGoals === 2, JSON.stringify(parsed));
  const form = espnFormOf([parsed], "382");
  check("shootout tie counts as a draw in form", form.draws === 1 && form.wins === 0 && form.losses === 0, JSON.stringify(form));
  const ft = ev(98, "2026-11-20T20:00Z", "Manchester City", 382, 2, "Real Madrid", 86, 2, "STATUS_FULL_TIME");
  check("STATUS_FULL_TIME still parses as finished", espnParseEvent(ft).finished === true);
  const sched = ev(97, "2026-11-20T20:00Z", "Manchester City", 382, 2, "Real Madrid", 86, 2, "STATUS_SCHEDULED");
  check("STATUS_SCHEDULED still parses as unfinished", espnParseEvent(sched).finished === false);
}

// ---------- 3. Opus fixture E: escalation changes the verdict ----------
// Warm map (league + UCL only, stale — the FA ties entered after it
// was learned). The warm window says 2W/5, but the pubTs -> 11-21
// gap is 6.4 days, so the no-room test escalates to a cold fetch,
// which finds the FA loss: the true window is 1W/1D/3L.
{
  const { kv } = kvStore(CITY_WARM_MAP);
  fetchedUrls = [];
  const { out, lines } = await withLogs(() => verifyFormClaim({ KAHWA_STATE: kv }, { teamId: "مانشستر سيتي", outcome: "wins", count: 2, window: 5, scope: "league_euro", clause: "حقق مانشستر سيتي انتصارين في آخر خمس مباريات" }, PUB));
  check("E escalation: warm 2W/5 becomes a cold mismatch (true 1W)", !out.ok && out.reason === "form_count_mismatch" && out.facts && out.facts.wins === 1 && out.facts.draws === 1 && out.facts.losses === 3, JSON.stringify(out));
  check("E escalation fetched the FA Cup leg", fetchedUrls.some((u) => u.includes("eng.fa/teams/382/schedule")), JSON.stringify(fetchedUrls));
  check("E escalation is retry-eligible (re-pick with true form)", resultRetryEligible(out) === true);
  const logs = formLogs(lines);
  check("E log source is cold after escalation", logs.length === 1 && logs[0].source === "cold", JSON.stringify(logs));
  check("E log carries max_gap_days", logs.length === 1 && typeof logs[0].max_gap_days === "number" && logs[0].max_gap_days > 5, JSON.stringify(logs));
  // The same claim with the TRUE count passes after escalation.
  fetchedUrls = [];
  const passTrue = await verifyFormClaim({ KAHWA_STATE: kvStore(CITY_WARM_MAP).kv }, { teamId: "مانشستر سيتي", outcome: "wins", count: 1, window: 5, scope: "league_euro", clause: "حقق مانشستر سيتي انتصارا واحدا في آخر خمس مباريات" }, PUB);
  check("E escalation: true count 1W/5 passes", passTrue.ok === true && passTrue.source === "espn", JSON.stringify(passTrue));
}

// ---------- 4. warm map + proven window: no cup fetch ----------
// League-only window, warm map, pubTs close to the last game: the
// domestic fetch is complete by construction, so the window is
// proven and the cup legs are never fetched.
{
  const { kv } = kvStore(CITY_WARM_MAP);
  fetchedUrls = [];
  const pubTs = Date.parse("2026-11-22T20:00Z");
  const { out, lines } = await withLogs(() => verifyFormClaim({ KAHWA_STATE: kv }, { teamId: "مانشستر سيتي", outcome: "wins", count: 3, window: 5, scope: "league_only", clause: "حقق مانشستر سيتي ثلاثة انتصارات في آخر خمس مباريات في الدوري" }, pubTs));
  check("warm league_only 3W/5 passes without escalation", out.ok === true && out.source === "espn", JSON.stringify(out));
  check("warm league_only fetched only the map leagues", fetchedUrls.length === 2 && fetchedUrls.every((u) => u.includes("eng.1/teams/382") || u.includes("uefa.champions/teams/382")), JSON.stringify(fetchedUrls));
  check("warm league_only never fetched a cup leg", !fetchedUrls.some((u) => u.includes("eng.fa") || u.includes("eng.league_cup")));
  const logs = formLogs(lines);
  check("warm log source is warm", logs.length === 1 && logs[0].source === "warm", JSON.stringify(logs));
}

// ---------- 5. cold fetch learns the map ----------
// No KV entry: the cold fetch reads the full candidate set and
// writes the map (domestic + comps where the team has events).
{
  const s = kvStore();
  fetchedUrls = [];
  const out = await verifyFormClaim({ KAHWA_STATE: s.kv }, { teamId: "مانشستر سيتي", outcome: "wins", count: 2, window: 5, scope: "league_euro", clause: "حقق مانشستر سيتي انتصارين في آخر خمس مباريات" }, PUB);
  check("cold fetch mismatches on the true window (1W)", !out.ok && out.reason === "form_count_mismatch", JSON.stringify(out));
  check("cold fetch read all 6 candidate leagues", ["eng.1", "uefa.champions", "uefa.europa", "uefa.europa.conf", "eng.fa", "eng.league_cup"].every((lg) => fetchedUrls.some((u) => u.includes(`${lg}/teams/382/schedule`))), JSON.stringify(fetchedUrls));
  const put = s.puts.find((p) => p.k === "espn:comps:382:2026");
  check("cold fetch wrote the coverage map", !!put, JSON.stringify(s.puts));
  const comps = put ? JSON.parse(put.v).comps : [];
  check("map lists domestic + comps with events only", JSON.stringify(comps) === JSON.stringify(["eng.1", "uefa.champions", "eng.fa"]), JSON.stringify(comps));
  check("map put carries a 7-day TTL", put && put.opts && put.opts.expirationTtl === 7 * 24 * 3600, JSON.stringify(put && put.opts));
}

// ---------- 6. Fable fixture B: cup tie in the window, league-scoped -> PASS ----------
// The FA ties sit inside the window, but the claim is league-scoped
// ("في الدوري"), so the cup is irrelevant: league-only last 5 =
// 3W/1D/1L and the claim passes against exactly that.
{
  const out = await verifyFormClaim({}, { teamId: "مانشستر سيتي", outcome: "wins", count: 3, window: 5, scope: "league_only", clause: "حقق مانشستر سيتي ثلاثة انتصارات في آخر خمس مباريات في الدوري" }, PUB);
  check("Fable B league_only 3W/5 passes (cup ties out of scope)", out.ok === true && out.source === "espn", JSON.stringify(out));
  const draws = await verifyFormClaim({}, { teamId: "مانشستر سيتي", outcome: "draws", count: 1, window: 5, scope: "league_only", clause: "تعادل مانشستر سيتي مرة واحدة في آخر خمس مباريات في الدوري" }, PUB);
  check("Fable B league_only 1D/5 passes", draws.ok === true, JSON.stringify(draws));
}

// ---------- 7. Opus fixture F: window impossible -> re-pick facts ----------
// Betis played 4 league games; a league-scoped last-5 claim is
// impossible as claimed — the true form over the 4 matches comes
// back, retry-eligible (already covered for Betis in the Phase 1
// file; here via the gate on a headline claim, where the pick chain
// can actually retry).
{
  const out = await verifyFormClaim({}, { teamId: "ريال بيتيس", outcome: "wins", count: 3, window: 5, scope: "league_only", clause: "حقق ريال بيتيس ثلاثة انتصارات في آخر خمس مباريات في الدوري" }, PUB);
  check("F impossible: Betis league_only 3W/5 -> form_window_impossible", !out.ok && out.reason === "form_window_impossible" && out.facts && out.facts.window === 4, JSON.stringify(out));
  check("F impossible is retry-eligible", resultRetryEligible(out) === true);
}

// ---------- 8. no_boundary_event + complete coverage -> proven ----------
// Betis played exactly 6 merged games this season: a last-6 claim
// has no boundary event, but the cold fetch covers every candidate
// comp (esp.1 has a confirmed cup), so the window IS the whole
// season so far and the claim passes.
{
  const out = await verifyFormClaim({}, { teamId: "ريال بيتيس", outcome: "wins", count: 4, window: 6, scope: "league_euro", clause: "حقق ريال بيتيس أربعة انتصارات في آخر ست مباريات" }, PUB);
  check("no-boundary + complete coverage: Betis 4W/6 passes", out.ok === true && out.source === "espn", JSON.stringify(out));
}

// ---------- 9. unconfirmed cup country: league_euro degrades, league_only passes ----------
// Porto (por.1): no confirmed cup id, so the league_euro window is
// never complete; its wide gaps survive the cold fetch and the claim
// strips (no re-pick). The league-only window is complete by
// construction and passes.
{
  const euro = await verifyFormClaim({}, { teamId: "بورتو", outcome: "wins", count: 3, window: 5, scope: "league_euro", clause: "حقق بورتو ثلاثة انتصارات في آخر خمس مباريات" }, PUB);
  check("Porto league_euro wide gaps -> form_window_partial (strip)", !euro.ok && euro.reason === "form_window_partial" && euro.facts === null, JSON.stringify(euro));
  check("Porto strip is not retry-eligible", resultRetryEligible(euro) === false);
  const only = await verifyFormClaim({}, { teamId: "بورتو", outcome: "wins", count: 3, window: 5, scope: "league_only", clause: "حقق بورتو ثلاثة انتصارات في آخر خمس مباريات في الدوري" }, PUB);
  check("Porto league_only 3W/5 passes (domestic complete)", only.ok === true && only.source === "espn", JSON.stringify(only));
}

// ---------- 10. no_boundary_event + incomplete coverage -> unresolved ----------
// Celtic (sco.1): 6 merged games, all gaps dense, but no boundary
// event exists and the coverage is incomplete (no confirmed cup) —
// the window may extend into an unfetched comp, so it stays
// unresolved (no re-pick, no strip).
{
  const out = await verifyFormClaim({}, { teamId: "سلتيك", outcome: "wins", count: 4, window: 6, scope: "league_euro", clause: "حقق سلتيك أربعة انتصارات في آخر ست مباريات" }, PUB);
  check("Celtic no-boundary + incomplete coverage -> result_unresolved", !out.ok && out.reason === "result_unresolved" && out.facts === null, JSON.stringify(out));
  check("Celtic unresolved is not retry-eligible", resultRetryEligible(out) === false);
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
