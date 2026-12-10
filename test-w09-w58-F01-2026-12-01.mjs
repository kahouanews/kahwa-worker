// test-w09-w58-F01-2026-12-01.mjs — w58-F01: recordBreakingEvent must
// log WHICH half failed (legacy vs shared) when one of the two KV
// writes fails, instead of collapsing both outcomes into one boolean
// the caller cannot diagnose. BL-03 P0-1b reverses the return value:
// a record held in EITHER store is visible to both readers, so it now
// returns true when one half lands (the partial log is unchanged).
//   node test-w09-w58-F01-2026-12-01.mjs   (exit 0 = all pass)
import { recordBreakingEvent, fnv1a } from "./worker.js";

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
function partialLogs() {
  return captured.map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter((o) => o && o.event === "breaking_event_record_partial");
}

function mockEnv(failPrefix) {
  const store = new Map();
  return {
    store,
    KAHWA_STATE: {
      async get(key, type) {
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) {
        if (failPrefix && key.startsWith(failPrefix)) throw new Error("kv down");
        store.set(key, value);
      },
      async delete(key) { store.delete(key); },
    },
  };
}

{
  // Legacy put fails, shared mirror lands.
  const env = mockEnv("brk:events:");
  captureLogs();
  const ok = await recordBreakingEvent(env, DATE, TITLE, fnv1a("guid-w58-a"), TITLE);
  restoreLogs();
  const parts = partialLogs();
  check("legacy fail: return is true (BL-03 P0-1b: one half landing is a record)", ok === true, JSON.stringify(ok));
  check("legacy fail: partial log names legacy:false shared:true",
    parts.length === 1 && parts[0].legacy === false && parts[0].shared === true, JSON.stringify(parts));
}
{
  // Shared put fails, legacy lands.
  const env = mockEnv("story:events:");
  captureLogs();
  const ok = await recordBreakingEvent(env, DATE, TITLE, fnv1a("guid-w58-b"), TITLE);
  restoreLogs();
  const parts = partialLogs();
  check("shared fail: return is true (BL-03 P0-1b: one half landing is a record)", ok === true, JSON.stringify(ok));
  check("shared fail: partial log names legacy:true shared:false",
    parts.length === 1 && parts[0].legacy === true && parts[0].shared === false, JSON.stringify(parts));
}
{
  // Control: both land -> true, no partial log.
  const env = mockEnv(null);
  captureLogs();
  const ok = await recordBreakingEvent(env, DATE, TITLE, fnv1a("guid-w58-c"), TITLE);
  restoreLogs();
  check("control: both land -> true", ok === true, JSON.stringify(ok));
  check("control: no partial log", partialLogs().length === 0, JSON.stringify(captured));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
