// test-w09-w56-F02-2026-12-01.mjs — w56-F02: the sweep downgrade of a
// done-but-unverified record must (1) leave `attempts` UNCHANGED, so the
// "failed twice" guard in runSlot does not refuse the backup the
// downgrade exists to enable (Wave 6 W4-F1, 3 Dec 2026: the old +1
// advanced a normal attempts=1 record to 2 and the backup was refused
// outright), and (2) log a failed downgrade write instead of swallowing it.
//   node test-w09-w56-F02-2026-12-01.mjs   (exit 0 = all pass)
// BL-03 (10 Dec 2026): TITLE switched to Arabic — see note at TITLE.
import { sweepRecover } from "./worker.js";

// Relative slot date: sweepRecover refuses slots older than
// SWEEP_STALE_SLOT_MS (72 h, worker.js:353). A frozen 2026-12-01 slot
// is 171 h old at the 8 Dec run, so the sweep never reaches the
// downgrade path. Yesterday's Algiers date is 17–41 h old — fresh
// enough to run, old enough that slot 1 has certainly started.
const algiersToday = () => new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 10);
const DATE = new Date(Date.parse(algiersToday() + "T00:00:00Z") - 24 * 3600 * 1000).toISOString().slice(0, 10);
// BL-03 P1-4a: the needle must be Arabic — a non-Arabic needle now holds
// (unknown_non_arabic_needle) instead of confirming a miss, so the
// confirmed-miss / downgrade paths below would never run with an English
// title. Same story as before, Arabic wording (as AR_TITLE in w3-f07).
const TITLE = "فيفا ضحية هجوم سيبراني وملفات تتعلق ببيع حصة كأس العالم لم تتأثر";
const SLOT_KEY = `slot:sports:${DATE}:1`;

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

function mockEnv() {
  const store = new Map();
  const puts = [];
  return {
    store, puts,
    WORKER_ENABLED: "false", // runSlot (if ever reached) aborts before any write/fetch
    FB_PAGE_ID_SPORTS: "111",
    FB_PAGE_TOKEN_SPORTS: "tok",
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
function captureLogs() {
  captured = [];
  console.log = (...a) => { captured.push(a.join(" ")); };
}
function restoreLogs() { console.log = realLog; }

// Graph 200, confirmed miss -> the downgrade path runs.
async function stubGraphMiss() {
  globalThis.fetch = async () => new Response(JSON.stringify({ data: [{ message: "unrelated tennis news" }] }), { status: 200 });
}

{
  const env = mockEnv();
  env.store.set(SLOT_KEY, JSON.stringify({
    page: "sports", status: "done", leg: "worker", story_hash: "abc123",
    headline: TITLE, attempts: 0, updated_utc: Date.now(),
  }));
  await stubGraphMiss();
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  globalThis.fetch = realFetch;
  const downgrade = env.puts.find((p) => p.key === SLOT_KEY && JSON.parse(p.value).status === "failed");
  const attempts = downgrade ? JSON.parse(downgrade.value).attempts : undefined;
  check("downgrade keeps attempts 0 (W4-F1: no budget consumed)", attempts === 0, JSON.stringify(downgrade && downgrade.value));
}
{
  const env = mockEnv();
  env.store.set(SLOT_KEY, JSON.stringify({
    page: "sports", status: "done", leg: "worker", story_hash: "abc123",
    headline: TITLE, attempts: 1, updated_utc: Date.now(),
  }));
  await stubGraphMiss();
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  globalThis.fetch = realFetch;
  const downgrade = env.puts.find((p) => p.key === SLOT_KEY && JSON.parse(p.value).status === "failed");
  const attempts = downgrade ? JSON.parse(downgrade.value).attempts : undefined;
  check("downgrade keeps attempts 1 (W4-F1: backup stays runnable)", attempts === 1, JSON.stringify(downgrade && downgrade.value));
}
{
  // A failed downgrade write must be logged, not swallowed.
  const env = mockEnv();
  env.store.set(SLOT_KEY, JSON.stringify({
    page: "sports", status: "done", leg: "worker", story_hash: "abc123",
    headline: TITLE, attempts: 0, updated_utc: Date.now(),
  }));
  const kv = env.KAHWA_STATE;
  kv.put = async (key, value) => {
    let v = null;
    try { v = JSON.parse(value); } catch { /* not JSON */ }
    if (v && v.status === "failed" && v.reason === "unverified") throw new Error("kv down");
    env.store.set(key, value);
  };
  await stubGraphMiss();
  captureLogs();
  let threw = null;
  try {
    await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  } catch (e) { threw = e; }
  restoreLogs();
  globalThis.fetch = realFetch;
  const logged = captured.some((l) => l.includes("sweep_downgrade_write_fail"));
  check("failed downgrade write is logged", logged, "captured: " + JSON.stringify(captured));
  check("failed downgrade write does not throw out of sweep", threw === null, threw ? String(threw) : "");
  const after = JSON.parse(env.store.get(SLOT_KEY));
  check("failed downgrade write leaves the record done", after.status === "done", JSON.stringify(after));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
