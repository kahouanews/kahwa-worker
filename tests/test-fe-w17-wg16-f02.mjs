// Regression test — kahwa-worker-wg16-F02 (fix-everything phase 2, slice w17).
// sp_reset with keys:false must preserve the 72 h dedupe keys; a plain reset
// still wipes the whole sp:plan state. Drives the real exported spHandle()
// against a mock DO storage. No live calls, no publishing.
// Run: node --test tests/test-fe-w17-wg16-f02.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spHandle } from "../goalbot-worker.js";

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

test("sp_reset keys:false preserves dedupe keys", async () => {
  const st = memStore();
  await st.put("sp:plan", {
    day: "2026-12-01", n: 5, big: false, last: NOW - 60000,
    keys: { "card-abc": NOW - 1000, "card-old": NOW - 100 * 3600000 }, // 2nd is >72 h: pruned by spFresh
    log: [],
  });
  const r = await spHandle(st, { op: "sp_reset", keys: false, now: NOW });
  assert.equal(r.ok, true);
  const after = await st.get("sp:plan");
  assert.ok(after, "state must be saved (not deleted) when keys are preserved");
  assert.equal(after.n, 0, "counters reset");
  assert.equal(after.keys["card-abc"], NOW - 1000, "live dedupe key preserved");
  assert.equal(after.keys["card-old"], undefined, "expired (>72 h) key pruned");
});

test("sp_reset without keys:false deletes the whole state", async () => {
  const st = memStore();
  await st.put("sp:plan", { day: "2026-12-01", n: 5, big: false, last: NOW - 60000, keys: { "card-abc": NOW - 1000 }, log: [] });
  const r = await spHandle(st, { op: "sp_reset", now: NOW });
  assert.equal(r.ok, true);
  assert.equal(await st.get("sp:plan"), undefined, "plain reset still deletes sp:plan");
});
