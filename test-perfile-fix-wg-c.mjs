// test-perfile-fix-wg-c.mjs — per-file fix wave, cluster fix-wg-c (30 Nov 2026)
// Regression tests for the 8 worker-copy trio briefs wg09-F01..F04 + wg10-F01..F04
// (goalbot-worker.js L475-672). No real network: global fetch is mocked per
// test via the `routes` table. No real KV: in-memory mock.
// Run: node test-perfile-fix-wg-c.mjs   (from the repo root)
import {
  espnStatsFor, isBanned, _setBanUae, csz, cardUrl, CAF_LG, CAF_LG_NAMES,
  CAF_LOGO_KEYS, cafLayerId, crestList, crestTsdb, teamKey, teamQual,
} from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- mocks ----------
function makeKv() {
  const store = new Map(), puts = [];
  return {
    store, puts,
    async get(k, type) {
      const v = store.has(k) ? store.get(k) : null;
      if (v === null || v === undefined) return null;
      if (type === "json") return typeof v === "string" ? JSON.parse(v) : v;
      return v;
    },
    async put(k, v, opts) { puts.push({ k, v, ttl: opts?.expirationTtl }); store.set(k, v); },
  };
}
const makeEnv = () => ({ STATE: makeKv() });

const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const TODAY = ymdOf(new Date());
const YEST = ymdOf(new Date(Date.now() - 86400000));

// routes: tests fill these in; anything else throws (loud fail, no real network)
const routes = {
  scoreboardByDate: {}, // dates -> { events: [...] }
  summary: null,        // boxscore payload for the ESPN summary call
  espnTeams: null,      // payload for the ESPN /teams call
  tsdbTeams: null,      // payload for the TheSportsDB searchteams call
};
const fetchLog = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  fetchLog.push(u);
  if (u.includes("fotmob.com/api/data/matches")) return new Response(JSON.stringify({ leagues: [] }), { status: 200 });
  if (u.includes("/scoreboard?dates=")) {
    const dates = new URL(u).searchParams.get("dates");
    return new Response(JSON.stringify(routes.scoreboardByDate[dates] ?? { events: [] }), { status: 200 });
  }
  if (u.includes("/summary?event=")) return new Response(JSON.stringify(routes.summary ?? {}), { status: 200 });
  if (u.includes("/teams") && u.includes("site.api.espn.com")) return new Response(JSON.stringify(routes.espnTeams ?? {}), { status: 200 });
  if (u.includes("thesportsdb.com/api/v1/json/123/searchteams.php")) return new Response(JSON.stringify(routes.tsdbTeams ?? { teams: null }), { status: 200 });
  throw new Error("unexpected fetch: " + u);
};

const espnEvent = (id, date, home, away) => ({
  id: String(id), date,
  status: { type: { state: "in" } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: home } },
    { homeAway: "away", team: { displayName: away } },
  ] }],
});
const teamStats = (poss, passPct, shots, onT, passes, corners, homeAway) => ({
  homeAway,
  statistics: [
    { name: "possessionPct", displayValue: String(poss) },
    { name: "passPct", displayValue: String(passPct) },
    { name: "totalShots", displayValue: String(shots) },
    { name: "shotsOnTarget", displayValue: String(onT) },
    { name: "totalPasses", displayValue: String(passes) },
    { name: "wonCorners", displayValue: String(corners) },
  ],
});
const summaryPayload = (homeStats, awayStats) => ({ boxscore: { teams: [homeStats, awayStats] } });
const sc = { league: "Premier League", home: "Real Madrid", away: "FC Barcelona" };

// ---------- wg09-F01: non-numeric counting stat fails closed, never "NaN" ----------
{
  const env = makeEnv();
  routes.scoreboardByDate = { [TODAY]: { events: [espnEvent(123456, new Date().toISOString(), "Real Madrid", "FC Barcelona")] } };
  // "-" for home totalShots (the brief's case) -> whole stats object must be null
  routes.summary = summaryPayload(
    teamStats(58, 0.87, "-", 5, 420, 6, "home"),
    teamStats(42, 0.8, 9, 3, 380, 4, "away"));
  const r1 = await espnStatsFor(env, sc);
  check("wg09-F01: displayValue \"-\" for totalShots -> espnStatsFor returns null", r1 === null, JSON.stringify(r1));
}
{
  const env = makeEnv();
  routes.scoreboardByDate = { [TODAY]: { events: [espnEvent(123456, new Date().toISOString(), "Real Madrid", "FC Barcelona")] } };
  // "" for home wonCorners -> null as well (parseFloat("") is NaN)
  routes.summary = summaryPayload(
    teamStats(58, 0.87, 12, 5, 420, "", "home"),
    teamStats(42, 0.8, 9, 3, 380, 4, "away"));
  const r2 = await espnStatsFor(env, sc);
  check("wg09-F01: displayValue \"\" for wonCorners -> espnStatsFor returns null", r2 === null, JSON.stringify(r2));
}
{
  const env = makeEnv();
  routes.scoreboardByDate = { [TODAY]: { events: [espnEvent(123456, new Date().toISOString(), "Real Madrid", "FC Barcelona")] } };
  routes.summary = summaryPayload(
    teamStats(58, 0.87, 12, 5, 420, 6, "home"),
    teamStats(42, 0.8, 9, 3, 380, 4, "away"));
  const r3 = await espnStatsFor(env, sc);
  check("wg09-F01 control: all-numeric stats still returned", r3 !== null && r3.home.shots === "12" && r3.home.corners === "6" && r3.away.shots === "9" && r3.home.poss === "58" && r3.home.passPct === "87", JSON.stringify(r3));
}

// ---------- wg09-F02: late kickoff listed under the previous day ----------
// Match kicked off yesterday 23:30Z, HT after midnight: today has no event.
{
  const env = makeEnv();
  const koYest = new Date(Date.now() - 86400000 + 23.5 * 3600000).toISOString();
  routes.scoreboardByDate = {
    [TODAY]: { events: [] },
    [YEST]: { events: [espnEvent(777001, koYest, "Real Madrid", "FC Barcelona")] },
  };
  routes.summary = summaryPayload(
    teamStats(55, 0.88, 10, 4, 400, 5, "home"),
    teamStats(45, 0.82, 8, 2, 350, 3, "away"));
  fetchLog.length = 0;
  const r = await espnStatsFor(env, sc);
  const sbCalls = fetchLog.filter((u) => u.includes("/scoreboard?dates="));
  check("wg09-F02: yesterday-listed late match still yields HT stats", r !== null && r.home.shots === "10", JSON.stringify(r));
  check("wg09-F02: scoreboard queried for today AND yesterday", sbCalls.some((u) => u.includes("dates=" + TODAY)) && sbCalls.some((u) => u.includes("dates=" + YEST)), sbCalls.join(" | "));
}
{
  const env = makeEnv();
  routes.scoreboardByDate = { [TODAY]: { events: [espnEvent(777002, new Date().toISOString(), "Real Madrid", "FC Barcelona")] } };
  routes.summary = summaryPayload(
    teamStats(55, 0.88, 10, 4, 400, 5, "home"),
    teamStats(45, 0.82, 8, 2, 350, 3, "away"));
  fetchLog.length = 0;
  const r = await espnStatsFor(env, sc);
  const sbCalls = fetchLog.filter((u) => u.includes("/scoreboard?dates="));
  check("wg09-F02 control: today's match found on the first lookup (no yesterday fetch)", r !== null && sbCalls.length === 1 && sbCalls[0].includes("dates=" + TODAY), sbCalls.join(" | "));
}

// ---------- wg09-F03: BANNED / BANNED_NO_UAE_NT from one source of truth ----------
_setBanUae(false);
check("wg09-F03 strict: UAE national team banned", isBanned("United Arab Emirates") === true);
check("wg09-F03 strict: bare UAE banned", isBanned("UAE") === true);
check("wg09-F03 strict: UAE club banned", isBanned("Al Ain") === true);
check("wg09-F03 strict: Israel banned", isBanned("Maccabi Haifa") === true);
check("wg09-F03 strict: unrelated team not banned", isBanned("Real Madrid") === false);
check("wg09-F03 strict: Saudi Al Nassr not banned", isBanned("Al Nassr") === false);
// (2026-11-30, wg-r): the relaxation is now per-call — _setBanUae no longer
// relaxes isBanned (legacy setter kept for the strict checks above); the
// flag travels as isBanned(s, true).
check("wg09-F03 relaxed: UAE national team NOT banned", isBanned("United Arab Emirates", true) === false);
check("wg09-F03 relaxed: bare UAE NOT banned", isBanned("UAE", true) === false);
check("wg09-F03 relaxed: UAE club STILL banned", isBanned("Al Ain", true) === true);
check("wg09-F03 relaxed: Dubai STILL banned", isBanned("Dubai", true) === true);
check("wg09-F03 relaxed: Israel STILL banned", isBanned("Maccabi Haifa", true) === true);
_setBanUae(false);

// ---------- wg09-F04: "Emirates" sponsored names are not UAE entities ----------
check("wg09-F04: \"Emirates FA Cup\" not banned (English FA Cup)", isBanned("Emirates FA Cup") === false);
check("wg09-F04: \"Emirates FA Cup final\" not banned", isBanned("Emirates FA Cup final: Arsenal beat Chelsea") === false);
check("wg09-F04: \"Emirates Stadium\" not banned (Arsenal ground)", isBanned("Arsenal play at Emirates Stadium") === false);
check("wg09-F04: bare \"Emirates\" STILL banned (fail-closed)", isBanned("Emirates") === true);
check("wg09-F04: real UAE reference STILL banned", isBanned("United Arab Emirates") === true);

// ---------- wg10-F01: long team names shrink below the old 28 floor ----------
const LONG_AR = "النادي الرياضي القسنطيني"; // 24 chars, the audit's example
check("wg10-F01: csz default floor still 28 (existing callers unchanged)", csz(LONG_AR, 250, 56) === 28);
check("wg10-F01: csz with min 16 computes to 18 for the 24-char name (crest budget)", csz(LONG_AR, 250, 56, 16) === 18);
check("wg10-F01: csz with min 16 computes to 24 for the 24-char name (no-crest budget)", csz(LONG_AR, 330, 64, 16) === 24);
check("wg10-F01: short name unaffected by the new floor", csz("Real Madrid", 330, 64, 16) === 54 && csz("Real Madrid", 330, 64) === 54);
{
  const url = cardUrl("goal", {
    home: LONG_AR, away: "ريال مدريد", hs: "2", as: "1",
    lg: "الدوري الإسباني", sub: "الدوري الإسباني",
    hcr: { u: "https://example.com/h.png" }, acr: { u: "https://example.com/a.png" },
  });
  check("wg10-F01: crest card renders the 24-char home name at size 18, not 28", url.includes("CairoBold.ttf_18:") && !url.includes("CairoBold.ttf_28:"), url.slice(0, 200));
}
{
  const url = cardUrl("goal", {
    home: LONG_AR, away: "ريال مدريد", hs: "2", as: "1",
    lg: "الدوري الإسباني", sub: "الدوري الإسباني",
  });
  check("wg10-F01: no-crest card renders the 24-char home name at size 24, not 28", url.includes("CairoBold.ttf_24:") && !url.includes("CairoBold.ttf_28:"), url.slice(0, 200));
}

// ---------- wg10-F02: empty ESPN crest list is cached briefly + logged ----------
{
  const env = makeEnv();
  fetchLog.length = 0;
  routes.espnTeams = { sports: [{ leagues: [{ teams: [
    { team: { displayName: "Club A", shortDisplayName: "Club A", name: "Club A", logos: [] } },
    { team: { displayName: "Club B", shortDisplayName: "Club B", name: "Club B" } },
  ] }] }] };
  const r1 = await crestList(env, "eng.1");
  check("wg10-F02: logo-less ESPN list returns null", r1 === null, JSON.stringify(r1));
  const put = env.STATE.puts.find((p) => p.k === "crestl:eng.1");
  check("wg10-F02: empty list cached as \"[]\" with a 1h TTL", put !== undefined && put.v === "[]" && put.ttl === 3600, JSON.stringify(put));
  const guard = env.STATE.store.get("guard:log");
  check("wg10-F02: empty list logged (guard:log has a crest_empty entry)", typeof guard === "string" && guard.includes("crest_empty"), String(guard).slice(0, 120));
  const fetchesBefore = fetchLog.filter((u) => u.includes("/teams")).length;
  const r2 = await crestList(env, "eng.1");
  const fetchesAfter = fetchLog.filter((u) => u.includes("/teams")).length;
  check("wg10-F02: second call serves the cached empty list without refetching", Array.isArray(r2) && r2.length === 0 && fetchesAfter === fetchesBefore, `before=${fetchesBefore} after=${fetchesAfter} r2=${JSON.stringify(r2)}`);
}
{
  const env = makeEnv();
  routes.espnTeams = { sports: [{ leagues: [{ teams: [
    { team: { displayName: "Club A", shortDisplayName: "Club A", name: "Club A", logos: [{ href: "https://example.com/a.png" }] } },
  ] }] }] };
  const r = await crestList(env, "eng.1");
  const put = env.STATE.puts.find((p) => p.k === "crestl:eng.1");
  check("wg10-F02 control: non-empty list still cached 7d with its logos", Array.isArray(r) && r.length === 1 && r[0].u === "https://example.com/a.png" && put !== undefined && put.ttl === 7 * 86400, JSON.stringify(put));
}

// ---------- wg10-F03: AFCON finals get the CAF mark ----------
check("wg10-F03: CAF_LG covers caf.nations (finals)", CAF_LG.has("caf.nations") === true);
check("wg10-F03: CAF_LG still covers caf.nations_qual", CAF_LG.has("caf.nations_qual") === true);
check("wg10-F03: CAF_LG_NAMES covers \"Africa Cup of Nations\"", CAF_LG_NAMES.has("Africa Cup of Nations") === true);
check("wg10-F03: CAF_LG_NAMES still covers the qualifier name", CAF_LG_NAMES.has("Africa Cup of Nations - Qualification") === true);
check("wg10-F03: cafnq has no official logo file, so the gold emblem is the fallback", !("cafnq" in CAF_LOGO_KEYS) || cafLayerId("cafnq") === "kahwa_caf_emblem");
{
  const url = cardUrl("ft", { home: "السنغال", away: "مصر", hs: "1", as: "0", lg: "كأس أمم إفريقيا", sub: "كأس أمم إفريقيا", caf: "cafnq" });
  check("wg10-F03: AFCON finals card carries the CAF emblem mark", url.includes("kahwa_caf_emblem"), url.slice(0, 200));
  const url2 = cardUrl("ft", { home: "السنغال", away: "مصر", hs: "1", as: "0", lg: "كأس أمم إفريقيا", sub: "كأس أمم إفريقيا", caf: false });
  check("wg10-F03 control: non-CAF card has no CAF mark", !url2.includes("kahwa_caf_emblem"));
}

// ---------- wg10-F04: same-key sibling clubs never share a badge/cache slot ----------
check("wg10-F04 premise: teamKey strips parentheticals (collision)", teamKey("Estudiantes (RC)").k === "estudiantes" && teamKey("Estudiantes (LP)").k === "estudiantes");
check("wg10-F04: teamQual extracts the disambiguator", teamQual("Estudiantes (RC)") === "rc" && teamQual("Estudiantes (LP)") === "lp");
check("wg10-F04: teamQual is empty for unqualified names", teamQual("Estudiantes") === "" && teamQual("Real Madrid") === "");
check("wg10-F04: teamQual drops the (women)/(pen) markers teamKey already handles", teamQual("Club (Women)") === "" && teamQual("Club (pen)") === "");
{
  const env = makeEnv();
  routes.tsdbTeams = { teams: [
    { strTeam: "Estudiantes (RC)", strTeamAlternate: "", strBadge: "https://example.com/rc.png", strLeague: "Argentine Primera División" },
    { strTeam: "Estudiantes (LP)", strTeamAlternate: "", strBadge: "https://example.com/lp.png", strLeague: "Argentine Primera División" },
  ] };
  const rc = await crestTsdb(env, "Estudiantes (RC)", null);
  const lp = await crestTsdb(env, "Estudiantes (LP)", null);
  check("wg10-F04: (RC) query gets the RC badge", rc === "https://example.com/rc.png", String(rc));
  check("wg10-F04: (LP) query gets the LP badge (not the cached RC badge)", lp === "https://example.com/lp.png", String(lp));
  check("wg10-F04: qualified lookups use separate cache keys, no bare shared key",
    env.STATE.store.has("cresttg:estudiantes|rc") && env.STATE.store.has("cresttg:estudiantes|lp") && !env.STATE.store.has("cresttg:estudiantes"),
    [...env.STATE.store.keys()].join(","));
}
{
  const env = makeEnv();
  // Only the LP sibling exists in TheSportsDB: an (RC) query must NOT take its badge.
  routes.tsdbTeams = { teams: [
    { strTeam: "Estudiantes (LP)", strTeamAlternate: "", strBadge: "https://example.com/lp.png", strLeague: "Argentine Primera División" },
  ] };
  const r = await crestTsdb(env, "Estudiantes (RC)", null);
  check("wg10-F04: lone-sibling result is rejected for the other sibling (fail-closed)", r === null, String(r));
}
{
  const env = makeEnv();
  routes.tsdbTeams = { teams: [
    { strTeam: "Estudiantes (RC)", strTeamAlternate: "", strBadge: "https://example.com/rc.png", strLeague: "Argentine Primera División" },
    { strTeam: "Estudiantes (LP)", strTeamAlternate: "", strBadge: "https://example.com/lp.png", strLeague: "Argentine Primera División" },
  ] };
  const r = await crestTsdb(env, "Estudiantes", null);
  check("wg10-F04 control: unqualified query with two same-key badges still returns null (uniqueness guard)", r === null, String(r));
}

console.log(`\ntest-perfile-fix-wg-c: ${pass} pass, ${fail} fail`);
process.exitCode = fail ? 1 : 0;
