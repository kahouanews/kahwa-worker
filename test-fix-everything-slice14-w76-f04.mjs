// test-fix-everything-slice14-w76-f04.mjs — w76-F04: /slot-check reports
// "backup-skipped-dry-run" while scheduling a full dry-run backup via
// waitUntil. The response must describe what happened.
// Run: node test-fix-everything-slice14-w76-f04.mjs (exit 0 = all pass)
import worker from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const GLUE_KEY = "test-glue-key";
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

async function slotCheck(env) {
  const req = new Request("https://worker.test/slot-check?date=2026-12-02&slot=3&page=news", {
    headers: { Authorization: `Bearer ${GLUE_KEY}` },
  });
  const res = await worker.fetch(req, env, ctx);
  return { status: res.status, body: await res.json().catch(() => null) };
}

// Non-live mode schedules the dry-run backup: the status must say so.
{
  const r = await slotCheck(mockEnv(false));
  check("dry-run mode reports backup-dry-run-started", r.status === 200 && r.body?.status === "backup-dry-run-started", JSON.stringify(r.body));
  check("old misleading label is gone", r.body?.status !== "backup-skipped-dry-run", JSON.stringify(r.body));
}
// Live mode is unchanged.
{
  const r = await slotCheck(mockEnv(true));
  check("live mode still reports backup-started", r.status === 200 && r.body?.status === "backup-started", JSON.stringify(r.body));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
