// Regression test for Wave 6 W5-F3 (kahwa-worker worker.js POST /burst):
// the endpoint planned posts from a fail-open daily count — a KV read
// error became count 0, so /burst answered burst-started with planned
// posts even when the day's cap was already reached. This is the one
// glue endpoint the w76-F01 fail-closed conversion missed. The fix reads
// the count strictly and answers 503 when it cannot be read.
// Usage: node test-wave6-w5-f3-burst-count.mjs
// No network (fetch stubbed to throw), no keys, no secrets. Exit 0 = pass, 1 = fail.
import worker from "./worker.js";

const GLUE_KEY = "test-glue-key";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

function mockEnv({ throwOnGet = false } = {}) {
  const store = new Map();
  return {
    KAHWA_GLUE_TRIGGER_KEY: GLUE_KEY,
    PUBLISHING_ENABLED: "false",
    DRY_RUN: "true",
    WORKER_ENABLED: "true",
    KAHWA_STATE: {
      async get(key, type) {
        if (throwOnGet) throw new Error("kv down");
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) { store.set(key, value); },
      async delete(key) { store.delete(key); },
    },
    _store: store,
  };
}
const ctx = { waitUntil(p) { if (p && typeof p.catch === "function") p.catch(() => {}); } };
const realFetch = globalThis.fetch;

async function postBurst(env, body) {
  const req = new Request("https://worker.test/burst", {
    method: "POST",
    headers: { Authorization: `Bearer ${GLUE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = await worker.fetch(req, env, ctx);
  return { status: res.status, body: await res.json().catch(() => null) };
}

{
  // KV entirely down: must NOT plan posts from a count of 0.
  globalThis.fetch = async () => { throw new Error("no live fetch in test"); };
  const env = mockEnv({ throwOnGet: true });
  const r = await postBurst(env, { page: "haya", date: "2026-12-03", count: 5 });
  globalThis.fetch = realFetch;
  check("W5-F3 /burst with KV down answers 503", r.status === 503, JSON.stringify(r));
  check("W5-F3 /burst with KV down plans nothing", r.body && r.body.planned !== undefined ? r.body.planned === 0 : true, JSON.stringify(r));
}
{
  // Healthy path unchanged: cap 8, 0 posted, want 5 -> planned 2 (per-call max).
  globalThis.fetch = async () => { throw new Error("no live fetch in test"); };
  const env = mockEnv();
  const r = await postBurst(env, { page: "haya", date: "2026-12-03", count: 5 });
  globalThis.fetch = realFetch;
  check("W5-F3 healthy /burst still plans", r.status === 200 && r.body && r.body.status === "burst-started" && r.body.planned === 2, JSON.stringify(r));
}
{
  // Cap reached (8 posted): planned 0, cap-reached — with a HEALTHY kv.
  globalThis.fetch = async () => { throw new Error("no live fetch in test"); };
  const env = mockEnv();
  env._store.set("kahwa:count:haya:2026-12-03", "8");
  const r = await postBurst(env, { page: "haya", date: "2026-12-03", count: 5 });
  globalThis.fetch = realFetch;
  check("W5-F3 cap-reached /burst plans 0", r.status === 200 && r.body && r.body.status === "cap-reached" && r.body.planned === 0, JSON.stringify(r));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
