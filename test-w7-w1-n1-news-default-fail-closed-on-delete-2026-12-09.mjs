// test-w7-w1-n1-news-default-fail-closed-on-delete-2026-12-09.mjs — Q-044 (W7-W1-N1)
// Fail-closed regression lock (unified design §6 V5, test id
// `w7-w1-n1-news-default-fail-closed-on-delete`).
//
// With NO *_POST_ENABLED var set at all (env = {}), `pagePostEnabled`
// returns false for ALL three pages, and /slot-state reports all three
// as stopped with var_state "absent". This test FAILS on the unpatched
// head (news returns true) — it would have caught this finding at
// introduction time.
//
//   node test-w7-w1-n1-news-default-fail-closed-on-delete-2026-12-09.mjs
//   (exit 0 = all pass)
import { pagePostEnabled, pageStopped } from "./worker.js";
import worker from "./worker.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const GLUE_KEY = "test-glue-key";
const DATE = "2026-12-09";

function mockEnv(vars = {}) {
  const store = new Map();
  return {
    store,
    KAHWA_GLUE_TRIGGER_KEY: GLUE_KEY,
    KAHWA_STATE: {
      async get(key, type) {
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) { store.set(key, String(value)); },
      async delete(key) { store.delete(key); },
    },
    ...vars,
  };
}

const ctx = { waitUntil(p) { if (p && typeof p.catch === "function") p.catch(() => {}); } };

async function callSlotState(env, page, slot = 1) {
  const req = new Request(`https://worker.test/slot-state?date=${DATE}&slot=${slot}&page=${page}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${GLUE_KEY}` },
  });
  const res = await worker.fetch(req, env, ctx);
  return { status: res.status, body: await res.json().catch(() => null) };
}

// Gate level: empty env enables nothing.
for (const page of ["haya", "news", "sports"]) {
  check(`env={} -> pagePostEnabled(${page}) is false`, pagePostEnabled({}, page) === false);
  check(`env={} -> pageStopped(${page}) is true`, pageStopped({}, page) === true);
}

// Reporting level: /slot-state says stopped + absent for all three pages.
{
  const env = mockEnv();
  for (const page of ["haya", "news", "sports"]) {
    const r = await callSlotState(env, page);
    check(`/slot-state env={} ${page} -> post_enabled false`,
      r.body?.post_enabled === false, JSON.stringify(r.body));
    check(`/slot-state env={} ${page} -> var_state "absent"`,
      r.body?.var_state === "absent", JSON.stringify(r.body));
    check(`/slot-state env={} ${page} -> varAbsent true`,
      r.body?.varAbsent === true, JSON.stringify(r.body));
  }
}

console.log(`\n# pass ${passed}`);
console.log(`# fail ${failed}`);
process.exit(failed > 0 ? 1 : 0);
