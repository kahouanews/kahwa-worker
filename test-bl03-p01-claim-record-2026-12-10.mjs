// test-bl03-p01-claim-record-2026-12-10.mjs — BL-03 P0-1a + P0-1b:
// claimBreakingEvent / recordBreakingEvent must retry the shared put
// once and return ok || sharedOk (a record held in EITHER store is
// visible to both readers, so reporting it as a failure misreports a
// successful claim/record). The two log names split the failure:
// breaking_claim_legacy_fail / story_claim_shared_fail; the w58-F01
// partial log stays untouched.
//   node test-bl03-p01-claim-record-2026-12-10.mjs   (exit 0 = all pass)
import { claimBreakingEvent, recordBreakingEvent, fnv1a } from "./worker.js";

const DATE = new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 10);
const TITLE = "FIFA victim of cyber attack, files related to World Cup stake selloff unaffected";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const realLog = console.log;
let captured = [];
function captureLogs() {
  captured = [];
  console.log = (...a) => { captured.push(a.join(" ")); };
}
function restoreLogs() { console.log = realLog; }
function logEvents(name) {
  return captured.map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter((o) => o && o.event === name);
}

// Mock KV: fail a whole prefix, fail the shared prefix exactly once,
// and count every put attempt per key.
function mockEnv({ failLegacy = false, failShared = false, failSharedOnce = false } = {}) {
  const store = new Map();
  const puts = [];
  let sharedFailsLeft = failSharedOnce ? 1 : 0;
  return {
    store, puts,
    KAHWA_STATE: {
      async get(key, type) {
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) {
        puts.push(key);
        if (failLegacy && key.startsWith("brk:events:")) throw new Error("kv down");
        if (failShared && key.startsWith("story:events:")) throw new Error("kv down");
        if (sharedFailsLeft > 0 && key.startsWith("story:events:")) { sharedFailsLeft--; throw new Error("kv down once"); }
        store.set(key, value);
      },
      async delete(key) { store.delete(key); },
    },
  };
}
const sharedKey = `story:events:sports:${DATE}`;
const legacyKey = `brk:events:sports:${DATE}`;
const sharedPuts = (env) => env.puts.filter((k) => k === sharedKey).length;

// ---------- P0-1a: claimBreakingEvent ----------
{
  // Legacy put fails, shared mirror lands -> claim returns true.
  const env = mockEnv({ failLegacy: true });
  captureLogs();
  const ok = await claimBreakingEvent(env, DATE, TITLE, fnv1a("guid-bl03-a"), Date.now(), TITLE);
  restoreLogs();
  check("P0-1a legacy fail: claim returns true", ok === true, JSON.stringify(ok));
  check("P0-1a legacy fail: breaking_claim_legacy_fail logged once",
    logEvents("breaking_claim_legacy_fail").length === 1, JSON.stringify(captured));
  check("P0-1a legacy fail: no story_claim_shared_fail",
    logEvents("story_claim_shared_fail").length === 0, JSON.stringify(captured));
}
{
  // Shared put fails once then succeeds -> retry runs, claim true, no fail log.
  const env = mockEnv({ failSharedOnce: true });
  captureLogs();
  const ok = await claimBreakingEvent(env, DATE, TITLE, fnv1a("guid-bl03-b"), Date.now(), TITLE);
  restoreLogs();
  check("P0-1a shared fails once: claim returns true", ok === true, JSON.stringify(ok));
  check("P0-1a shared fails once: retry ran (2 shared put attempts)",
    sharedPuts(env) === 2, JSON.stringify(env.puts));
  check("P0-1a shared fails once: no story_claim_shared_fail",
    logEvents("story_claim_shared_fail").length === 0, JSON.stringify(captured));
}
{
  // Both puts fail -> claim returns false, both new log names fire.
  const env = mockEnv({ failLegacy: true, failShared: true });
  captureLogs();
  const ok = await claimBreakingEvent(env, DATE, TITLE, fnv1a("guid-bl03-c"), Date.now(), TITLE);
  restoreLogs();
  check("P0-1a both fail: claim returns false", ok === false, JSON.stringify(ok));
  check("P0-1a both fail: breaking_claim_legacy_fail logged",
    logEvents("breaking_claim_legacy_fail").length === 1, JSON.stringify(captured));
  check("P0-1a both fail: story_claim_shared_fail logged",
    logEvents("story_claim_shared_fail").length === 1, JSON.stringify(captured));
}
{
  // Shared put succeeds first time -> retry does not run (exactly 1 shared put).
  const env = mockEnv();
  captureLogs();
  const ok = await claimBreakingEvent(env, DATE, TITLE, fnv1a("guid-bl03-d"), Date.now(), TITLE);
  restoreLogs();
  check("P0-1a shared first-try ok: claim returns true", ok === true, JSON.stringify(ok));
  check("P0-1a shared first-try ok: no retry (1 shared put attempt)",
    sharedPuts(env) === 1, JSON.stringify(env.puts));
  check("P0-1a shared first-try ok: no fail logs",
    logEvents("breaking_claim_legacy_fail").length === 0 && logEvents("story_claim_shared_fail").length === 0,
    JSON.stringify(captured));
}
{
  // Idempotency: claim the same identity twice -> second call returns
  // true with no duplicate entry in either set.
  const env = mockEnv();
  const hash = fnv1a("guid-bl03-e");
  const first = await claimBreakingEvent(env, DATE, TITLE, hash, Date.now(), TITLE);
  captureLogs();
  const second = await claimBreakingEvent(env, DATE, TITLE, hash, Date.now(), TITLE);
  restoreLogs();
  const shared = JSON.parse(env.store.get(sharedKey) || "[]");
  const legacy = JSON.parse(env.store.get(legacyKey) || "[]");
  check("P0-1a idempotency: first claim true", first === true, JSON.stringify(first));
  check("P0-1a idempotency: second claim true", second === true, JSON.stringify(second));
  check("P0-1a idempotency: exactly 1 entry in the shared set",
    shared.length === 1, JSON.stringify(shared));
  check("P0-1a idempotency: exactly 1 entry in the legacy set",
    legacy.length === 1, JSON.stringify(legacy));
}

// ---------- P0-1b: recordBreakingEvent ----------
{
  // Legacy put fails, shared mirror lands -> record returns true.
  const env = mockEnv({ failLegacy: true });
  captureLogs();
  const ok = await recordBreakingEvent(env, DATE, TITLE, fnv1a("guid-bl03-f"), TITLE);
  restoreLogs();
  const parts = logEvents("breaking_event_record_partial");
  check("P0-1b legacy fail: record returns true", ok === true, JSON.stringify(ok));
  check("P0-1b legacy fail: partial log { legacy:false, shared:true }",
    parts.length === 1 && parts[0].legacy === false && parts[0].shared === true, JSON.stringify(parts));
}
{
  // Shared put fails once then succeeds -> retry runs, record true, no partial log.
  const env = mockEnv({ failSharedOnce: true });
  captureLogs();
  const ok = await recordBreakingEvent(env, DATE, TITLE, fnv1a("guid-bl03-g"), TITLE);
  restoreLogs();
  check("P0-1b shared fails once: record returns true", ok === true, JSON.stringify(ok));
  check("P0-1b shared fails once: retry ran (2 shared put attempts)",
    sharedPuts(env) === 2, JSON.stringify(env.puts));
  check("P0-1b shared fails once: no partial log",
    logEvents("breaking_event_record_partial").length === 0, JSON.stringify(captured));
}
{
  // Both puts fail -> record returns false, partial log { legacy:false, shared:false }.
  const env = mockEnv({ failLegacy: true, failShared: true });
  captureLogs();
  const ok = await recordBreakingEvent(env, DATE, TITLE, fnv1a("guid-bl03-h"), TITLE);
  restoreLogs();
  const parts = logEvents("breaking_event_record_partial");
  check("P0-1b both fail: record returns false", ok === false, JSON.stringify(ok));
  check("P0-1b both fail: partial log { legacy:false, shared:false }",
    parts.length === 1 && parts[0].legacy === false && parts[0].shared === false, JSON.stringify(parts));
}
{
  // Control: both land -> true, no partial log.
  const env = mockEnv();
  captureLogs();
  const ok = await recordBreakingEvent(env, DATE, TITLE, fnv1a("guid-bl03-i"), TITLE);
  restoreLogs();
  check("P0-1b control: both land -> true", ok === true, JSON.stringify(ok));
  check("P0-1b control: no partial log",
    logEvents("breaking_event_record_partial").length === 0, JSON.stringify(captured));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
