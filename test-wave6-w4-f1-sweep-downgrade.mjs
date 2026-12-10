// Regression test for Wave 6 W4-F1 (kahwa-worker worker.js sweepRecover):
// the sweep downgrade of a done-but-unverified record wrote
// attempts = (state.attempts || 0) + 1, so a normal record (attempts=1)
// became attempts=2 — and runSlot's "failed twice" guard then refused
// the very backup the downgrade exists to enable. The slot's story was
// lost for the day. The downgrade must NOT consume the attempt budget:
// it is not a posting attempt, so attempts stay as recorded and the
// backup runSlot proceeds (a failed backup then consumes the budget).
// Usage: node test-wave6-w4-f1-sweep-downgrade.mjs
// BL-03 (10 Dec 2026): TITLE switched to Arabic — see note at TITLE.
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { sweepRecover, runSlot } from "./worker.js";

// Relative slot date: sweepRecover refuses slots older than
// SWEEP_STALE_SLOT_MS (72 h, worker.js:353). A frozen 2026-12-01 slot
// is 171 h old at the 8 Dec run, so no downgrade ever happens and the
// backup runSlot never runs. Yesterday's Algiers date is 17–41 h
// old — fresh enough to run, old enough that slot 1 has certainly started.
const algiersToday = () => new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 10);
const DATE = new Date(Date.parse(algiersToday() + "T00:00:00Z") - 24 * 3600 * 1000).toISOString().slice(0, 10);
// BL-03 P1-4a: the needle must be Arabic — a non-Arabic needle now holds
// (unknown_non_arabic_needle) instead of confirming a miss, so the
// confirmed-miss / downgrade paths below would never run with an English
// title. Same story as before, Arabic wording (as AR_TITLE in w3-f07).
const TITLE = "فيفا ضحية هجوم سيبراني وملفات تتعلق ببيع حصة كأس العالم لم تتأثر";
const SLOT_KEY = `slot:sports:${DATE}:1`;

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

function mockEnv() {
  const store = new Map();
  const puts = [];
  return {
    store, puts,
    WORKER_ENABLED: "true",
    FB_PAGE_ID_SPORTS: "111",
    FB_PAGE_TOKEN_SPORTS: "tok",
    // SPORTS_POST_ENABLED unset -> default "false": the backup runSlot
    // stops at the sports-no-publish gate, AFTER the failed-twice gate.
    // That is exactly the observation point: "failed twice" must not fire.
    KAHWA_STATE: {
      async get(key, type) {
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) { puts.push({ key, value }); store.set(key, value); },
      async delete(key) { store.delete(key); },
    },
  };
}

const realFetch = globalThis.fetch;
const realLog = console.log;
let captured = [];
function captureLogs() { captured = []; console.log = (...a) => { captured.push(a.join(" ")); }; }
function restoreLogs() { console.log = realLog; }

// Graph 200, confirmed miss -> the downgrade path runs.
async function stubGraphMiss() {
  globalThis.fetch = async () => new Response(JSON.stringify({ data: [{ message: "unrelated tennis news" }] }), { status: 200 });
}

{
  // Normal record: done, unverified, attempts=1 (first run posted it).
  const env = mockEnv();
  env.store.set(SLOT_KEY, JSON.stringify({
    page: "sports", status: "done", leg: "worker", story_hash: "abc123",
    headline: TITLE, attempts: 1, updated_utc: Date.now(),
  }));
  await stubGraphMiss();
  captureLogs();
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  restoreLogs();
  globalThis.fetch = realFetch;
  const after = JSON.parse(env.store.get(SLOT_KEY));
  check("W4-F1 downgrade keeps attempts at 1 (does not consume the budget)", after.status === "failed" && after.attempts === 1, JSON.stringify(after));
  check("W4-F1 backup was NOT refused as failed-twice", !captured.some((l) => l.includes("failed twice")), JSON.stringify(captured.filter((l) => l.includes("slot_skip"))));
  check("W4-F1 backup reached the sports stop (past the failed-twice gate)", captured.some((l) => l.includes("sports-no-publish")), JSON.stringify(captured.filter((l) => l.includes("slot_skip"))));
}

{
  // Legacy record: done, unverified, attempts=0/absent — same behaviour.
  const env = mockEnv();
  env.store.set(SLOT_KEY, JSON.stringify({
    page: "sports", status: "done", leg: "worker", story_hash: "abc123",
    headline: TITLE, updated_utc: Date.now(),
  }));
  await stubGraphMiss();
  captureLogs();
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  restoreLogs();
  globalThis.fetch = realFetch;
  const after = JSON.parse(env.store.get(SLOT_KEY));
  check("W4-F1 legacy attempts=0 downgrade stays 0", after.status === "failed" && (after.attempts || 0) === 0, JSON.stringify(after));
  check("W4-F1 legacy backup was NOT refused as failed-twice", !captured.some((l) => l.includes("failed twice")), "");
}

{
  // Guard intact: a record that genuinely failed twice is still refused.
  const env = mockEnv();
  env.store.set(SLOT_KEY, JSON.stringify({
    page: "sports", status: "failed", reason: "unverified", leg: "worker",
    story_hash: "abc123", headline: TITLE, attempts: 2, updated_utc: Date.now(),
  }));
  captureLogs();
  const r = await runSlot(env, "sports", 1, "sweep", DATE);
  restoreLogs();
  check("W4-F1 failed-twice guard still refuses attempts=2", r && r.reason === "failed twice", JSON.stringify(r));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
