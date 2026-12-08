// test-q015-w5-n2-formclaim-fetch-2026-12-08.mjs — Q-015 / W7-W5-N2
// (kahwa-worker worker.js): scope-"all" form claims must not pay a
// full cold fetch (up to 6 ESPN subrequests) before the scope branch
// strips them on scope alone.
//
// Counting-fetch harness: the stub returns EMPTY schedules for every
// comp (the verdicts below never need real events), so the ONLY thing
// under test is how many ESPN schedule subrequests each scope pays.
// Expected fetch counts (option (a) — resolve scope before fetching):
//   struct-scoped "all"     -> 0 fetches (strip needs nothing)
//   legacy "all"            -> 1 fetch  (domestic league only, narrow check)
//   non-Euro league_euro    -> 0 fetches (strip needs nothing)
//   league_euro (cold)      -> 6 fetches (full candidate set, Man City)
//   league_euro (warm)      -> 0 new fetches (per-invocation __espnSched cache)
//   mixed slot: legacy "all" then league_euro, same team+env
//                            -> 6 total, no double-pay (domestic leg reused)
//   legacy "all" must NOT write a KV coverage map (a domestic-only
//     fetch must never poison the map a later league_euro claim reads)
// Run: node test-q015-w5-n2-formclaim-fetch-2026-12-08.mjs
import { verifyFormClaim } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const PUB = Date.parse("2026-11-27T20:35:00Z");
const CITY = { teamId: "مانشستر سيتي", outcome: "wins", count: 2, window: 5, clause: "حقق مانشستر سيتي انتصارين في آخر خمس مباريات" };
const HILAL = { teamId: "الهلال", outcome: "wins", count: 3, window: 5, clause: "حقق الهلال ثلاثة انتصارات في آخر خمس مباريات" };

// Counting stub: every ESPN schedule URL counts once; all return empty.
const realFetch = globalThis.fetch;
let fetched = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  fetched.push(u);
  if (u.includes("site.api.espn.com")) return { ok: true, json: async () => ({ events: [] }) };
  throw new Error("unexpected fetch url in test: " + url);
};
const espnFetches = () => fetched.filter((u) => u.includes("site.api.espn.com"));
const reset = () => { fetched = []; };

// Capture structured form_window log lines emitted during one call.
async function withLogs(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => { lines.push(a.join(" ")); };
  try { const out = await fn(); return { out, lines }; }
  finally { console.log = orig; }
}
const formLogs = (lines) => lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((o) => o && o.event === "form_window");

// Minimal KV stub: records map reads/writes; starts empty (cold).
function kvEnv() {
  const store = new Map();
  const puts = [];
  return {
    env: { KAHWA_STATE: { get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v, o) => { store.set(k, v); puts.push(k); } } },
    puts, store,
  };
}

// 1. Struct-scoped "all": 0 fetches, strips with form_window_partial.
{
  reset();
  const { out, lines } = await withLogs(() => verifyFormClaim({}, { ...CITY, scope: "all" }, PUB));
  check("struct all: 0 ESPN fetches", espnFetches().length === 0, "got " + espnFetches().length + ": " + espnFetches().join(" | "));
  check("struct all: strips form_window_partial", !out.ok && out.reason === "form_window_partial" && out.facts === null, JSON.stringify(out));
  const lg = formLogs(lines)[0] || {};
  check("struct all: log reports 0 comps / 0 extra_fetch", lg.comps === "" && lg.extra_fetch === 0, JSON.stringify(lg));
}

// 2. Legacy "all" (no scope field, generic wording): exactly 1 fetch,
//    the domestic league only — and it strips (empty domestic window).
{
  reset();
  const { out, lines } = await withLogs(() => verifyFormClaim({}, { ...CITY }, PUB));
  const urls = espnFetches();
  check("legacy all: exactly 1 ESPN fetch", urls.length === 1, "got " + urls.length + ": " + urls.join(" | "));
  check("legacy all: the 1 fetch is the domestic league (eng.1)", urls.length === 1 && urls[0].includes("/eng.1/teams/382/schedule"), urls.join(" | "));
  check("legacy all: strips form_claim_stripped", !out.ok && out.reason === "form_claim_stripped" && out.facts === null, JSON.stringify(out));
  const lg = formLogs(lines)[0] || {};
  check("legacy all: log reports domestic-only comps", lg.comps === "eng.1" && lg.extra_fetch === 0, JSON.stringify(lg));
}

// 3. Non-Euro league_euro (Al Hilal, ksa.1): 0 fetches, strips.
{
  reset();
  const { out } = await withLogs(() => verifyFormClaim({}, { ...HILAL, scope: "league_euro" }, PUB));
  check("non-Euro league_euro: 0 ESPN fetches", espnFetches().length === 0, "got " + espnFetches().length);
  check("non-Euro league_euro: strips form_window_partial", !out.ok && out.reason === "form_window_partial" && out.facts === null, JSON.stringify(out));
}

// 4. league_euro, cold: still the full 6-fetch candidate set.
{
  reset();
  const env = {};
  const { out } = await withLogs(() => verifyFormClaim(env, { ...CITY, scope: "league_euro" }, PUB));
  const urls = espnFetches();
  check("league_euro cold: 6 ESPN fetches", urls.length === 6, "got " + urls.length + ": " + urls.join(" | "));
  check("league_euro cold: full candidate set fetched", ["eng.1", "uefa.champions", "uefa.europa", "uefa.europa.conf", "eng.fa", "eng.league_cup"].every((c) => urls.some((u) => u.includes("/" + c + "/teams/382/schedule"))), urls.join(" | "));
  check("league_euro cold: empty window -> form_window_impossible (unchanged verdict)", !out.ok && out.reason === "form_window_impossible", JSON.stringify(out));
  // 4b. Same env, second call: warm per-invocation cache -> 0 new fetches.
  reset();
  const r2 = await verifyFormClaim(env, { ...CITY, scope: "league_euro" }, PUB);
  check("league_euro warm (same env): 0 new ESPN fetches", espnFetches().length === 0, "got " + espnFetches().length);
  check("league_euro warm: same verdict", !r2.ok && r2.reason === "form_window_impossible", JSON.stringify(r2));
}

// 5. Mixed slot: legacy "all" then league_euro, same team + env.
//    The domestic leg fetched by the first call is reused by the
//    second call's cold fetch: 1 + 5 = 6 total, no double-pay.
{
  const env = {};
  reset();
  await verifyFormClaim(env, { ...CITY }, PUB);
  const first = espnFetches().length;
  reset();
  const { out } = await withLogs(() => verifyFormClaim(env, { ...CITY, scope: "league_euro" }, PUB));
  const second = espnFetches();
  check("mixed slot: legacy all pays 1", first === 1, "got " + first);
  check("mixed slot: league_euro then pays 5 new (domestic reused)", second.length === 5, "got " + second.length + ": " + second.join(" | "));
  check("mixed slot: league_euro fetches the 5 non-domestic comps", ["uefa.champions", "uefa.europa", "uefa.europa.conf", "eng.fa", "eng.league_cup"].every((c) => second.some((u) => u.includes("/" + c + "/teams/382/schedule"))) && !second.some((u) => u.includes("/eng.1/teams/382/schedule")), second.join(" | "));
  check("mixed slot: league_euro verdict unchanged", !out.ok && out.reason === "form_window_impossible", JSON.stringify(out));
}

// 6. Legacy "all" must NOT write a KV coverage map: a domestic-only
//    fetch is not a cold candidate-set fetch, so it must never poison
//    the map a later league_euro claim reads. The primary proof is
//    the puts assertion (a poisoned map would be [eng.1] only); the
//    second assertion is a coverage guard — the later league_euro
//    claim still sees the full 6-comp candidate set.
{
  const { env, puts } = kvEnv();
  reset();
  await verifyFormClaim(env, { ...CITY }, PUB);
  check("legacy all: writes no KV coverage map", puts.length === 0, "puts: " + puts.join(", "));
  const env2 = { KAHWA_STATE: env.KAHWA_STATE };
  reset();
  await verifyFormClaim(env2, { ...CITY, scope: "league_euro" }, PUB);
  check("legacy all: later league_euro still cold-fetches all 6 comps", espnFetches().length === 6, "got " + espnFetches().length);
}

// 7. Unmapped team still returns form-unmapped with 0 fetches
//    (the pre-fetch table lookup preserves the old mapped guard).
{
  reset();
  const r = await verifyFormClaim({}, { teamId: "الترجي", outcome: "wins", count: 2, window: 5, scope: "all", clause: "x" }, PUB);
  check("unmapped team: 0 ESPN fetches", espnFetches().length === 0, "got " + espnFetches().length);
  check("unmapped team: result_unresolved form-unmapped", !r.ok && r.reason === "result_unresolved" && (r.bad || []).some((b) => String(b).startsWith("form-unmapped:")), JSON.stringify(r));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
