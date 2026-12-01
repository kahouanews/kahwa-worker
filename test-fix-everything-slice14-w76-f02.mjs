// test-fix-everything-slice14-w76-f02.mjs — w76-F02: /sweep unconditionally
// skips "dry-run-done", contradicting the slot contract (L228-236) and both
// sibling sites (runSlot, /slot-check), where dry-run-done blocks ONLY
// while publishing is OFF. In live mode a dry-run slot never posted, so
// past T+90 the sweep must select it for recovery.
// Run: node test-fix-everything-slice14-w76-f02.mjs (exit 0 = all pass)
import worker from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const GLUE_KEY = "test-glue-key";
const slotKey = (page, date, slot) => `slot:${page}:${date}:${slot}`;
globalThis.fetch = async () => { throw new Error("network stubbed"); };

function mockEnv(live) {
  const store = new Map();
  return {
    store,
    KAHWA_GLUE_TRIGGER_KEY: GLUE_KEY,
    PUBLISHING_ENABLED: live ? "true" : "false",
    DRY_RUN: live ? "false" : "true",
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

const ctx = { waitUntil(p) { if (p && typeof p.catch === "function") p.catch(() => {}); } };

async function call(env, path) {
  const req = new Request(`https://worker.test${path}`, { headers: { Authorization: `Bearer ${GLUE_KEY}` } });
  const res = await worker.fetch(req, env, ctx);
  return { status: res.status, body: await res.json().catch(() => null) };
}

// Yesterday: every slot is past T+90. Seed ALL slots verified-done, then
// override news slot 1 with the record under test — so the sweep result
// measures only that one slot (unseeded slots would all be "missed").
const Y = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
const PAGES = ["news", "sports", "haya"];
function seedAllDone(env) {
  for (const page of PAGES)
    for (let slot = 1; slot <= 12; slot++)
      env.store.set(slotKey(page, Y, slot), JSON.stringify({ page, status: "done", verified: "fb-id", updated_utc: Date.now() - 3600000 }));
}

// 1. Live mode: a dry-run-done slot IS selected for recovery.
{
  const env = mockEnv(true);
  seedAllDone(env);
  env.store.set(slotKey("news", Y, 1), JSON.stringify({ page: "news", status: "dry-run-done", leg: "worker", updated_utc: Date.now() - 3600000 }));
  const r = await call(env, `/sweep?date=${Y}`);
  const missed = r.body?.still_missed || [];
  check("live: dry-run-done slot is recovered", r.status === 200 && r.body?.recovery_started === 1 && missed.some((m) => m.page === "news" && m.slot === 1), JSON.stringify(r.body));
}
// 2. Non-live mode: the same slot is still skipped (publishing OFF).
{
  const env = mockEnv(false);
  seedAllDone(env);
  env.store.set(slotKey("news", Y, 1), JSON.stringify({ page: "news", status: "dry-run-done", leg: "worker", updated_utc: Date.now() - 3600000 }));
  const r = await call(env, `/sweep?date=${Y}`);
  const missed = r.body?.still_missed || [];
  check("dry-run: dry-run-done slot is skipped", r.status === 200 && r.body?.recovery_started === 0 && !missed.some((m) => m.page === "news" && m.slot === 1), JSON.stringify(r.body));
}
// 3. Control: a verified done slot is skipped in live mode too.
{
  const env = mockEnv(true);
  seedAllDone(env);
  const r = await call(env, `/sweep?date=${Y}`);
  const missed = r.body?.still_missed || [];
  check("live: verified done slot still skipped", r.status === 200 && r.body?.recovery_started === 0 && missed.length === 0, JSON.stringify(r.body));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
