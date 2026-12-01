// test-fix-everything-slice14-w77-f02.mjs — w77-F02: Number() coercion lets
// {"slot": true} run slot 1 and {"count": [5]} request 5 — /run and /burst
// validate numbers loosely. Only real numbers and numeric strings pass now;
// booleans/arrays/objects are 400s. String numbers ("5") stay accepted.
// Run: node test-fix-everything-slice14-w77-f02.mjs (exit 0 = all pass)
import worker from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const GLUE_KEY = "test-glue-key";
const ADMIN_KEY = "test-admin-key";
globalThis.fetch = async () => { throw new Error("network stubbed"); };

function mockEnv() {
  const store = new Map();
  return {
    store,
    KAHWA_GLUE_TRIGGER_KEY: GLUE_KEY,
    WORKER_ADMIN_KEY: ADMIN_KEY,
    PUBLISHING_ENABLED: "false",
    DRY_RUN: "true",
    WORKER_ENABLED: "true",
    KAHWA_STATE: {
      async get(key, type) {
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) { store.set(key, String(value)); },
      async delete(key) { store.delete(key); },
    },
  };
}

const env = mockEnv();
const ctx = { waitUntil(p) { if (p && typeof p.catch === "function") p.catch(() => {}); } };

async function post(path, body, auth) {
  const req = new Request(`https://worker.test${path}`, {
    method: "POST",
    headers: { Authorization: auth, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = await worker.fetch(req, env, ctx);
  return { status: res.status, body: await res.json().catch(() => null) };
}

// /burst: booleans/arrays/objects are 400; numeric strings still work.
{
  const r1 = await post("/burst", { page: "news", count: true }, `Bearer ${GLUE_KEY}`);
  check("burst count=true -> 400", r1.status === 400, JSON.stringify(r1.body));
  const r2 = await post("/burst", { page: "news", count: [5] }, `Bearer ${GLUE_KEY}`);
  check("burst count=[5] -> 400", r2.status === 400, JSON.stringify(r2.body));
  const r3 = await post("/burst", { page: "news", count: {} }, `Bearer ${GLUE_KEY}`);
  check("burst count={} -> 400", r3.status === 400, JSON.stringify(r3.body));
  const r4 = await post("/burst", { page: "news", count: "3" }, `Bearer ${GLUE_KEY}`);
  check('burst count="3" still accepted', r4.status === 200 && r4.body?.status === "burst-started", JSON.stringify(r4.body));
  const r5 = await post("/burst", { page: "news", count: 2 }, `Bearer ${GLUE_KEY}`);
  check("burst count=2 still accepted", r5.status === 200 && r5.body?.status === "burst-started", JSON.stringify(r5.body));
}
// /run: booleans/arrays are 400; numeric strings still work.
{
  const r1 = await post("/run", { slot: true, page: "news" }, `Bearer ${ADMIN_KEY}`);
  check("run slot=true -> 400", r1.status === 400, JSON.stringify(r1.body));
  const r2 = await post("/run", { slot: [2], page: "news" }, `Bearer ${ADMIN_KEY}`);
  check("run slot=[2] -> 400", r2.status === 400, JSON.stringify(r2.body));
  const r3 = await post("/run", { slot: "2", page: "news" }, `Bearer ${ADMIN_KEY}`);
  check('run slot="2" still accepted (not 400)', r3.status === 200, JSON.stringify(r3.body));
}
// /mark-done: same-class site — boolean/array slots are 400.
{
  const r1 = await post("/mark-done", { date: "2026-12-02", slot: true, page: "news", status: "done" }, `Bearer ${GLUE_KEY}`);
  check("mark-done slot=true -> 400", r1.status === 400, JSON.stringify(r1.body));
  const r2 = await post("/mark-done", { date: "2026-12-02", slot: [1], page: "news", status: "done" }, `Bearer ${GLUE_KEY}`);
  check("mark-done slot=[1] -> 400", r2.status === 400, JSON.stringify(r2.body));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
