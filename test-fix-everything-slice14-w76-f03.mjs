// test-fix-everything-slice14-w76-f03.mjs — w76-F03: POST /mark-done guards
// only a late "claimed"; a late "failed" (or "dry-run-done") regresses a
// finished slot, and a late "done" strips verified/attempts from it.
// Run: node test-fix-everything-slice14-w76-f03.mjs (exit 0 = all pass)
import worker from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const GLUE_KEY = "test-glue-key";
const slotKey = (page, date, slot) => `slot:${page}:${date}:${slot}`;
const DATE = "2026-12-02";

function mockEnv() {
  const store = new Map();
  return {
    store,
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
      async put(key, value) { store.set(key, String(value)); },
      async delete(key) { store.delete(key); },
    },
  };
}

const ctx = { waitUntil(p) { if (p && typeof p.catch === "function") p.catch(() => {}); } };

async function markDone(env, status, slot = 3) {
  const req = new Request("https://worker.test/mark-done", {
    method: "POST",
    headers: { Authorization: `Bearer ${GLUE_KEY}` },
    body: JSON.stringify({ date: DATE, slot, page: "news", status }),
  });
  const res = await worker.fetch(req, env, ctx);
  return { status: res.status, body: await res.json().catch(() => null) };
}

const read = (env, slot = 3) => {
  const v = env.store.get(slotKey("news", DATE, slot));
  return v ? JSON.parse(v) : null;
};

// 1. Late "failed" over a verified done is refused; record untouched.
{
  const env = mockEnv();
  env.store.set(slotKey("news", DATE, 3), JSON.stringify({ page: "news", status: "done", verified: "fb-id", attempts: 2, post_id: "111", story_hash: "h", updated_utc: 1000 }));
  const r = await markDone(env, "failed");
  check("late failed over verified done refused", r.body?.recorded === false && r.body?.reason === "slot already done", JSON.stringify(r.body));
  check("record untouched after refused failed", read(env)?.status === "done" && read(env)?.verified === "fb-id" && read(env)?.attempts === 2, JSON.stringify(read(env)));
}
// 2. Late "dry-run-done" over a done is refused.
{
  const env = mockEnv();
  env.store.set(slotKey("news", DATE, 3), JSON.stringify({ page: "news", status: "done", verified: "fb-id", updated_utc: 1000 }));
  const r = await markDone(env, "dry-run-done");
  check("late dry-run-done over done refused", r.body?.recorded === false, JSON.stringify(r.body));
  check("record still done", read(env)?.status === "done", JSON.stringify(read(env)));
}
// 3. Late "failed" over a dry-run-done is refused.
{
  const env = mockEnv();
  env.store.set(slotKey("news", DATE, 3), JSON.stringify({ page: "news", status: "dry-run-done", updated_utc: 1000 }));
  const r = await markDone(env, "failed");
  check("late failed over dry-run-done refused", r.body?.recorded === false, JSON.stringify(r.body));
}
// 4. Late "done" over a verified done is recorded WITHOUT stripping verified/attempts.
{
  const env = mockEnv();
  env.store.set(slotKey("news", DATE, 3), JSON.stringify({ page: "news", status: "done", verified: "fb-id", attempts: 2, post_id: "111", updated_utc: 1000 }));
  const r = await markDone(env, "done");
  check("late done over verified done recorded", r.body?.recorded === true, JSON.stringify(r.body));
  check("verified + attempts preserved", read(env)?.verified === "fb-id" && read(env)?.attempts === 2, JSON.stringify(read(env)));
}
// 5. "done" over a dry-run-done is progress: recorded.
{
  const env = mockEnv();
  env.store.set(slotKey("news", DATE, 3), JSON.stringify({ page: "news", status: "dry-run-done", updated_utc: 1000 }));
  const r = await markDone(env, "done");
  check("done over dry-run-done recorded", r.body?.recorded === true && read(env)?.status === "done", JSON.stringify(r.body));
}
// 6. Controls: late "claimed" over done still refused; fresh "failed" still recorded.
{
  const env = mockEnv();
  env.store.set(slotKey("news", DATE, 3), JSON.stringify({ page: "news", status: "done", updated_utc: 1000 }));
  const r = await markDone(env, "claimed");
  check("control: late claimed over done refused", r.body?.recorded === false, JSON.stringify(r.body));
  const env2 = mockEnv();
  const r2 = await markDone(env2, "failed");
  check("control: failed with no record recorded", r2.body?.recorded === true && read(env2)?.status === "failed", JSON.stringify(r2.body));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

