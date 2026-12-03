// Regression test for Wave 6 W5-F1 (kahwa-worker worker.js checkResultClaims):
// the uncovered-clause sweep verified a single-team win/lose-verb + score
// clause ONLY when the draft named exactly 2 teams. A 3-team roundup (or
// a single-team draft) failed the whole gate with result_unresolved
// WITHOUT any verification attempt — zero fetches, no ESPN/FotMob lookup.
// The fix tries every other named team as the opponent (verification,
// not guessing, decides) and leaves a clause with no named opponent
// unresolved (fail open, parity with extractScoreClaims).
// Usage: node test-wave6-w5-f1-roundup.mjs
// No network (fetch stubbed), no keys, no secrets. Exit 0 = pass, 1 = fail.
import { checkResultClaims } from "./worker.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const PUB = Date.parse("2026-12-03T20:00:00Z");
const BASE = { slot: "test", date: "2026-12-03", page: "sports" };
const ITEM = { title: "", description: "", pubDate: "2026-12-03T20:00:00Z" };
const gate = (h, b, env = {}) => checkResultClaims(env, h, b, ITEM, PUB, BASE);

const realFetch = globalThis.fetch;
let fetchCalls = 0;
const ev = (id, date, home, homeId, hg, away, awayId, ag) => ({
  id: String(id), date, name: `${away} at ${home}`,
  competitions: [{ status: { type: { name: "STATUS_FULL_TIME" } }, competitors: [
    { homeAway: "home", team: { id: String(homeId), displayName: home }, score: { value: hg, winner: hg > ag } },
    { homeAway: "away", team: { id: String(awayId), displayName: away }, score: { value: ag, winner: ag > hg } },
  ] }],
});
// One fixture per pair (spread dates, all before PUB): City 4-1 Liverpool,
// Liverpool 2-1 Chelsea, Chelsea 2-0 City.
const CITY = [ev(1, "2026-11-21T15:00Z", "Manchester City", 382, 4, "Liverpool", 364, 1)];
const LIV = [
  ev(1, "2026-11-21T15:00Z", "Manchester City", 382, 4, "Liverpool", 364, 1),
  ev(2, "2026-11-28T15:00Z", "Liverpool", 364, 2, "Chelsea", 363, 1),
];
const CHE = [
  ev(2, "2026-11-28T15:00Z", "Liverpool", 364, 2, "Chelsea", 363, 1),
  ev(3, "2026-11-15T15:00Z", "Chelsea", 363, 2, "Manchester City", 382, 0),
];
function installStub() {
  fetchCalls = 0;
  globalThis.fetch = async (url) => {
    fetchCalls++;
    const u = String(url);
    if (u.includes("site.api.espn.com")) {
      const m = u.match(/sports\/soccer\/([^/]+)\/teams\/([^/]+)\/schedule/);
      const key = m ? `${m[1]}:${m[2]}` : "";
      if (key === "eng.1:382") return { ok: true, json: async () => ({ events: CITY }) };
      if (key === "eng.1:364") return { ok: true, json: async () => ({ events: LIV }) };
      if (key === "eng.1:363") return { ok: true, json: async () => ({ events: CHE }) };
      return { ok: true, json: async () => ({ events: [] }) };
    }
    if (u.includes("fotmob.com/api/data/matches?date=")) {
      return { ok: true, json: async () => ({ leagues: [] }) };
    }
    throw new Error("unexpected fetch url in test: " + url);
  };
}
function restoreFetch() { globalThis.fetch = realFetch; }

const HEAD = "نتائج الأمس في الدوري الإنجليزي";
const BODY3 = "حقق مانشستر سيتي فوزا كبيرا 4-1. وحقق ليفربول فوزا صعبا 2-1. وحقق تشيلسي فوزا مهما 2-0.";
{
  installStub();
  const before = fetchCalls;
  const r = await gate(HEAD, BODY3);
  restoreFetch();
  check("W5-F1 true 3-team roundup passes", r.ok === true, JSON.stringify(r));
  check("W5-F1 roundup actually verified (fetches happened)", fetchCalls > before, `fetchCalls=${fetchCalls}`);
}
{
  // Same roundup with one FALSE score: fail-closed preserved.
  installStub();
  const r = await gate(HEAD, "حقق مانشستر سيتي فوزا كبيرا 4-1. وحقق ليفربول فوزا صعبا 2-1. وحقق تشيلسي فوزا مهما 5-0.");
  restoreFetch();
  check("W5-F1 roundup with a false line still fails", r.ok === false, JSON.stringify(r));
}
{
  // 2-team control: unchanged behaviour (verified normally).
  installStub();
  const r = await gate("مانشستر سيتي يفوز على ليفربول 4-1", "حقق مانشستر سيتي فوزا كبيرا 4-1 على ليفربول.");
  restoreFetch();
  check("W5-F1 2-team control still verifies and passes", r.ok === true, JSON.stringify(r));
}
{
  // Single-team draft (no opponent named anywhere): STILL fail-closed
  // with result_unresolved — pinned by test-result-claims §9 (e), and
  // the finding flags the fail-open question for the trio. This fix
  // does not touch that case.
  globalThis.fetch = async () => { throw new Error("must not fetch: no opponent to verify against"); };
  const r = await gate("مانشستر سيتي يحقق فوزا كبيرا 4-1", "حقق مانشستر سيتي فوزا كبيرا 4-1 في الدوري الإنجليزي.");
  restoreFetch();
  check("W5-F1 single-team clause stays fail-closed (§9 (e) pin)", r.ok === false && r.reason === "result_unresolved", JSON.stringify(r));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
