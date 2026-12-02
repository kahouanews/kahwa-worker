// wg43-F02: cxRoundTies must treat a corrupt cxr: value as a cache miss.
// Before the fix the unwrapped JSON.parse threw out of cxRoundTies (and out
// of cxRoundTick, which has no try around it), killing the round card for
// that competition until the 120-day TTL expired. A "null" value was equally
// fatal (acc._bf on null throws). No live calls: cupDay is served from the
// seeded STATE cache, fetch is stubbed to fail the test if called.
// Run: node tests/test-fix-w22-wg43-F02.mjs  (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { cxRoundTies } from "../goalbot-worker.js";

function mockState(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k, type) {
      const v = m.has(k) ? m.get(k) : null;
      if (v == null) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    async delete(k) { m.delete(k); },
  };
}

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const NOW = Date.now();
const C = { id: "t2cup", src: "espn", lg: "test.lg", slugs: { quarterfinals: [4, "نصف النهائي"] } };

function seededEnv(cxrValue) {
  const seed = { ["cxr:" + C.id]: cxrValue };
  // backfill covers now-4d..now, plus now-1d/now: seed every cupDay cache empty.
  for (let d = 0; d <= 4; d++) seed[`cup:test.lg:${ymd(new Date(NOW - d * 86400000))}`] = "[]";
  return { STATE: mockState(seed) };
}

for (const [label, bad] of [["corrupt string", "CORRUPT-NOT-JSON"], ["JSON null", "null"], ["JSON string", "\"just-a-string\""]]) {
  test(`wg43-F02: ${label} cxr: value does not throw`, async (t) => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error("live fetch must not happen in this test"); };
    t.after(() => { globalThis.fetch = origFetch; });
    const env = seededEnv(bad);
    const acc = await cxRoundTies(env, C, NOW);
    assert.equal(typeof acc, "object");
    assert.equal(acc._bf, 1, "the accumulator is rebuilt fresh (backfill flag set)");
    const stored = JSON.parse(env.STATE.store.get("cxr:" + C.id));
    assert.equal(stored._bf, 1, "the repaired accumulator is written back as valid JSON");
  });
}

test("wg43-F02: healthy cxr: value still accumulates", async () => {
  const env = seededEnv(JSON.stringify({ _bf: 1 }));
  const acc = await cxRoundTies(env, C, NOW);
  assert.equal(acc._bf, 1);
});
