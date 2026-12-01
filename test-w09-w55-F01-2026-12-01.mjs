// test-w09-w55-F01-2026-12-01.mjs — w55-F01: parseSlotParams must reject
// dates that do not exist (2026-02-30, 2026-13-01, 2026-11-31,
// 2026-11-00) with a 400 instead of accepting them and silently
// resolving to the wrong slot (Date.UTC rolls 2026-02-30 to 2 Mar).
// Runs against the real fetch() handler with a mock KV + mock glue key
// (same harness as test-slot-params-ts.mjs); /slot-state is read-only,
// so no runSlot is ever started.
//   node test-w09-w55-F01-2026-12-01.mjs   (exit 0 = all pass)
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

// Brief-verbatim rejects (were {ok:true} on pristine main).
for (const bad of ["2026-02-30", "2026-13-01", "2026-11-31", "2026-11-00"]) {
  const r = await call(`/slot-state?date=${bad}&slot=1&page=news`);
  check(`bad date ${bad} -> 400`, r.status === 400, JSON.stringify(r));
}
// Leap-year edge: 2026 is not a leap year, 2024 is.
{
  const r = await call("/slot-state?date=2026-02-29&slot=1&page=news");
  check("bad date 2026-02-29 (not a leap year) -> 400", r.status === 400, JSON.stringify(r));
}
{
  const r = await call("/slot-state?date=2024-02-29&slot=1&page=news");
  check("leap date 2024-02-29 -> 200", r.status === 200, JSON.stringify(r));
}
// Controls: real dates still resolve.
{
  const r = await call("/slot-state?date=2026-11-30&slot=1&page=news");
  check("control 2026-11-30 -> 200", r.status === 200 && r.body && r.body.date === "2026-11-30", JSON.stringify(r));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
