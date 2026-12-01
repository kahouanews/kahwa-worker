// test-w09-w55-F02-2026-12-01.mjs — w55-F02: parseSlotParams must return
// a 400 for a `ts` outside the representable Date range instead of
// throwing (RangeError: Invalid time value) and producing a 500.
// Runs against the real fetch() handler with a mock KV + mock glue key
// (same harness as test-slot-params-ts.mjs); /slot-state is read-only,
// so no runSlot is ever started.
//   node test-w09-w55-F02-2026-12-01.mjs   (exit 0 = all pass)
import worker from "./worker.js";

const GLUE_KEY = "test-glue-key";

function mockEnv() {
  const store = new Map();
  return {
    KAHWA_GLUE_TRIGGER_KEY: GLUE_KEY,
    PUBLISHING_ENABLED: "false",
    DRY_RUN: "true",
    WORKER_ENABLED: "true",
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

const ctx = { waitUntil(p) { if (p && typeof p.catch === "function") p.catch(() => {}); } };
const env = mockEnv();

async function call(path) {
  const req = new Request(`https://worker.test${path}`, {
    headers: { Authorization: `Bearer ${GLUE_KEY}` },
  });
  let res;
  try {
    res = await worker.fetch(req, env, ctx);
  } catch (e) {
    return { status: 500, body: { error: "threw: " + String((e && e.message) || e) } };
  }
  return { status: res.status, body: await res.json().catch(() => null) };
}

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

// Brief-verbatim rejects: 1e21 threw RangeError on pristine main.
{
  const r = await call("/slot-state?ts=1000000000000000000000&slot=1&page=news");
  check("ts=1e21 -> 400 (not a throw/500)", r.status === 400, JSON.stringify(r));
}
{
  const r = await call("/slot-state?ts=1700000000000000000&slot=1&page=news");
  check("ts=1.7e18 (nanoseconds) -> 400", r.status === 400, JSON.stringify(r));
}
// Boundary: Date max is 8.64e15 ms; just past it must 400, at it must 200.
{
  const r = await call("/slot-state?ts=8650000000000000&slot=1&page=news");
  check("ts=8.65e15 (past Date max) -> 400", r.status === 400, JSON.stringify(r));
}
{
  // Exactly Date max: the +1 h Algiers shift overflows, so this is a 400 too.
  const r = await call("/slot-state?ts=8640000000000000&slot=1&page=news");
  check("ts=8.64e15 (Algiers instant overflows Date max) -> 400", r.status === 400, JSON.stringify(r));
}
{
  // Largest usable ts: 9999-12-31 12:00 UTC (a 4-digit-year date).
  // Anything past year 9999 cannot render as YYYY-MM-DD at all.
  const r = await call("/slot-state?ts=253402214400&slot=1&page=news");
  check("ts=9999-12-31 (largest 4-digit-year date) -> 200", r.status === 200, JSON.stringify(r));
}
// Controls: normal seconds + milliseconds still resolve.
{
  const r = await call("/slot-state?ts=1764460200&slot=1&page=news");
  check("control ts seconds -> 200", r.status === 200, JSON.stringify(r));
}
{
  const r = await call("/slot-state?ts=1764460200000&slot=1&page=news");
  check("control ts milliseconds -> 200", r.status === 200, JSON.stringify(r));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
