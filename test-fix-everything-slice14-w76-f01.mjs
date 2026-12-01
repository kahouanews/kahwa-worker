// test-fix-everything-slice14-w76-f01.mjs — w76-F01: readSlotState fails open.
// A rejected KV read must FAIL CLOSED at the glue endpoints — never behave
// as "slot untouched" (duplicate post / mass recovery / blinded guard).
// Run: node test-fix-everything-slice14-w76-f01.mjs (exit 0 = all pass)
import worker from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const GLUE_KEY = "test-glue-key";
const slotKey = (page, date, slot) => `slot:${page}:${date}:${slot}`;

function mockEnv({ rejectGet = false } = {}) {
  const store = new Map();
  const puts = [];
  return {
    store, puts,
    KAHWA_GLUE_TRIGGER_KEY: GLUE_KEY,
    PUBLISHING_ENABLED: "false",
    DRY_RUN: "true",
    WORKER_ENABLED: "true",
    KAHWA_STATE: {
      async get(key, type) {
        if (rejectGet) throw new Error("kv down");
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) { store.set(key, String(value)); puts.push(key); },
      async delete(key) { store.delete(key); },
    },
  };
}

const waitUntilCalls = [];
const ctx = { waitUntil(p) { waitUntilCalls.push(p); if (p && typeof p.catch === "function") p.catch(() => {}); } };

async function call(env, path, opts = {}) {
  const req = new Request(`https://worker.test${path}`, {
    method: opts.method || "GET",
    headers: { Authorization: `Bearer ${GLUE_KEY}`, ...(opts.headers || {}) },
    body: opts.body,
  });
  const res = await worker.fetch(req, env, ctx);
  return { status: res.status, body: await res.json().catch(() => null) };
}

const DATE = "2026-12-02"; // future date: no slot is past T+90

// 1. /slot-state with a rejecting KV: 503, never "missing".
{
  const env = mockEnv({ rejectGet: true });
  const r = await call(env, `/slot-state?date=${DATE}&slot=3&page=news`);
  check("slot-state KV down -> 503", r.status === 503 && /KV read failed/.test(r.body?.error || ""), JSON.stringify(r));
  check("slot-state KV down is not 'missing'", r.body?.status !== "missing", JSON.stringify(r));
}
// 2. /slot-check with a rejecting KV: 503, and NO backup run scheduled.
{
  waitUntilCalls.length = 0;
  const env = mockEnv({ rejectGet: true });
  const r = await call(env, `/slot-check?date=${DATE}&slot=3&page=news`);
  check("slot-check KV down -> 503", r.status === 503 && /KV read failed/.test(r.body?.error || ""), JSON.stringify(r));
  check("slot-check KV down schedules nothing", waitUntilCalls.length === 0, `waitUntil=${waitUntilCalls.length}`);
}
// 3. /mark-done with a rejecting KV: 503, and nothing is written.
{
  const env = mockEnv({ rejectGet: true });
  const r = await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "news", status: "done" }) });
  check("mark-done KV down -> 503", r.status === 503 && /KV read failed/.test(r.body?.error || ""), JSON.stringify(r));
  check("mark-done KV down writes nothing", env.puts.length === 0, `puts=${env.puts.length}`);
}
// 4. /sweep with a rejecting KV: 200, all 36 unreadable, nothing recovered.
{
  waitUntilCalls.length = 0;
  const env = mockEnv({ rejectGet: true });
  const r = await call(env, `/sweep?date=${DATE}`);
  check("sweep KV down -> 200 with read_errors", r.status === 200 && Array.isArray(r.body?.read_errors) && r.body.read_errors.length === 36, JSON.stringify(r.body)?.slice(0, 200));
  check("sweep KV down recovers nothing", r.body?.recovery_started === 0 && (r.body?.still_missed || []).length === 0, JSON.stringify(r.body));
  check("sweep KV down schedules nothing", waitUntilCalls.length === 0, `waitUntil=${waitUntilCalls.length}`);
}
// 5. Controls: healthy KV behaves as before (missing / empty sweep).
{
  const env = mockEnv();
  const r = await call(env, `/slot-state?date=${DATE}&slot=3&page=news`);
  check("control slot-state healthy -> missing", r.status === 200 && r.body?.status === "missing", JSON.stringify(r));
  const s = await call(env, `/sweep?date=${DATE}`);
  check("control sweep healthy -> no read errors, nothing missed", s.status === 200 && (s.body?.read_errors || []).length === 0 && s.body?.recovery_started === 0, JSON.stringify(s.body));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
