// test-w09-w57-F02-2026-12-01.mjs — w57-F02: recordBreakingEvent
// claim replacement must require a hash match when both sides carry
// a hash; title overlap alone must not overwrite a different story's
// claim. The overlap fallback applies only when the hash is genuinely
// absent on BOTH sides.
//   node test-w09-w57-F02-2026-12-01.mjs   (exit 0 = all pass)
import {
  claimBreakingEvent, recordBreakingEvent, readBreakingEvents, fnv1a,
} from "./worker.js";

const DATE = new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 10);
// Two different stories whose titles overlap 0.833 (>= 0.7 threshold).
const TITLE_A = "Real Madrid beat Barcelona 2-1 in El Clasico thriller";
const TITLE_B = "Real Madrid beat Barcelona 2-1 in El Clasico final";
const HASH_A = fnv1a("guid-story-a");
const HASH_B = fnv1a("guid-story-b");

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

function mockEnv() {
  const store = new Map();
  return {
    store,
    KAHWA_STATE: {
      async get(key, type) {
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) { store.set(key, value); },
      async delete(key) { store.delete(key); },
    },
  };
}

{
  // Different-hash story with overlapping title must NOT replace the claim.
  const env = mockEnv();
  const nowMs = Date.now();
  await claimBreakingEvent(env, DATE, TITLE_A, HASH_A, nowMs);
  await recordBreakingEvent(env, DATE, TITLE_B, HASH_B, TITLE_B);
  const events = await readBreakingEvents(env, DATE, Date.now());
  const claimAlive = events.some((ev) => ev && ev.claimed && ev.hash === HASH_A);
  check("different-hash overlap does not replace the claim", claimAlive, JSON.stringify(events));
  const replaced = events.some((ev) => ev && ev.hash === HASH_B && !ev.claimed);
  check("different-hash story is not recorded over the claim", !replaced, JSON.stringify(events));
}
{
  // Control: same-hash replacement still works.
  const env = mockEnv();
  const nowMs = Date.now();
  await claimBreakingEvent(env, DATE, TITLE_A, HASH_A, nowMs);
  await recordBreakingEvent(env, DATE, TITLE_B, HASH_A, TITLE_B);
  const events = await readBreakingEvents(env, DATE, Date.now());
  const claimGone = !events.some((ev) => ev && ev.claimed && ev.hash === HASH_A);
  const recorded = events.some((ev) => ev && ev.hash === HASH_A && ev.title === TITLE_B && !ev.claimed);
  check("control: same-hash claim is replaced by the record", claimGone && recorded, JSON.stringify(events));
}
{
  // Control: hash genuinely absent on BOTH sides -> overlap fallback still applies.
  const env = mockEnv();
  const nowMs = Date.now();
  await claimBreakingEvent(env, DATE, TITLE_A, null, nowMs);
  await recordBreakingEvent(env, DATE, TITLE_B, null, TITLE_B);
  const events = await readBreakingEvents(env, DATE, Date.now());
  const claimGone = !events.some((ev) => ev && ev.claimed);
  const recorded = events.some((ev) => ev && ev.title === TITLE_B && !ev.claimed);
  check("control: hashless overlap still replaces the claim", claimGone && recorded, JSON.stringify(events));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
