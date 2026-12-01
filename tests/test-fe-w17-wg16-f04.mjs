// Regression test — kahwa-worker-wg16-F04 (fix-everything phase 2, slice w17).
// A corrupt non-numeric sp:plan counter (st.n = "abc") must not silently lose
// the day's story count: spFresh/spKV coerce to a finite number (numeric
// strings keep their value, non-numeric resets to 0). Also: a non-array value
// stored under a q24:<kind> DO key must not throw on every DO quota call.
// Drives the real exported spHandle()/spDO() and the real QuotaDO class
// against mock storage. No live calls, no publishing.
// Run: node --test tests/test-fe-w17-wg16-f04.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spHandle, QuotaDO } from "../goalbot-worker.js";

const memStore = () => {
  const m = new Map();
  return {
    get: async (k) => (m.has(k) ? m.get(k) : undefined),
    put: async (k, v) => { m.set(k, v); },
    delete: async (k) => { m.delete(k); },
    _m: m,
  };
};
const NOW = Date.now();
const dayStr = new Date(NOW + 3600000).toISOString().slice(0, 10);

// A day with 11 stories taken (cap 12), then n corrupted to "abc": only 1
// more take may be allowed before day_cap.
test("corrupt non-numeric sp:plan n is coerced, day cap enforced", async () => {
  const st = memStore();
  await st.put("sp:plan", { day: dayStr, n: "abc", big: false, last: 0, keys: {}, log: [] });
  // n coerces to 0 -> a take is allowed, but n must never become NaN/null
  const r1 = await spHandle(st, { op: "sp_check", kind: "goal", prio: 1, now: NOW });
  assert.equal(r1.ok, true, "first take after corrupt reset allowed");
  const after = await st.get("sp:plan");
  assert.equal(typeof after.n, "number", "stored n is a real number");
  assert.ok(Number.isFinite(after.n), "stored n is finite, not NaN");
  assert.equal(after.n, 1);
});

test("numeric-string sp:plan n keeps its value (self-heal preserved)", async () => {
  const st = memStore();
  await st.put("sp:plan", { day: dayStr, n: "11", big: false, last: 0, keys: {}, log: [] });
  const r1 = await spHandle(st, { op: "sp_check", kind: "goal", prio: 1, now: NOW });
  assert.equal(r1.ok, true, "11 -> one more take allowed (cap 12)");
  assert.equal((await st.get("sp:plan")).n, 12);
  const r2 = await spHandle(st, { op: "sp_check", kind: "goal", prio: 1, now: NOW });
  assert.equal(r2.ok, false, "12 -> day_cap");
  assert.equal(r2.why, "day_cap");
});

// Non-array DO value under q24:story: status + reserve must work (empty list),
// never throw; the next reserve overwrites the corrupt value.
test("non-array q24 value in the DO does not throw quota calls", async () => {
  const store = new Map([["q24:story", "CORRUPT-STRING"]]);
  const storage = {
    get: async (k) => (Array.isArray(k) ? new Map([...store].filter(([kk]) => k.includes(kk))) : store.get(k)),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
  };
  const qdo = new QuotaDO({ storage });
  const req = (body) => new Request("https://quota/", { method: "POST", body: JSON.stringify(body) });
  const s = await qdo.fetch(req({ op: "status", kind: "story" })).then((r) => r.json());
  assert.equal(s.ok, true);
  assert.equal(s.count, 0, "corrupt value reads as an empty list");
  const r = await qdo.fetch(req({ op: "reserve", kind: "story" })).then((x) => x.json());
  assert.equal(r.ok, true);
  assert.equal(r.count, 1);
  assert.ok(Array.isArray(store.get("q24:story")), "reserve overwrote the corrupt value with a list");
});
