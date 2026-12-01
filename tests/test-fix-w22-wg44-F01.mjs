// wg44-F01: cupsTick must not throw on a corrupt `cxq` queue value.
// Before the fix the unguarded JSON.parse sat outside the try/catch that
// guards only cxCupJob, so one corrupt value killed the whole 15-minute cups
// slot (queued cards unreadable AND the ytRun/lineupRun/cupRun fallback
// chain skipped) until the 24h TTL expired. Now a corrupt/non-array value
// is treated as an empty queue and the tick proceeds. The producer side
// (cupRun__0 L2727) is wg30-F01's brief, not this one.
// No live calls: `only` bypasses cxActive, and the "nonexistent" comp id
// matches nothing in cxComps, so no tick function runs. Run:
// node tests/test-fix-w22-wg44-F01.mjs  (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { cupsTick } from "../goalbot-worker.js";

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

for (const [label, cxq] of [["corrupt string", "CORRUPT-NOT-JSON"], ["JSON null", "null"], ["JSON object (not an array)", "{\"a\":1}"]]) {
  test(`wg44-F01: ${label} cxq value does not throw and the tick runs`, async () => {
    const env = { STATE: mockState({ cxq }) };
    const r = await cupsTick(env, { only: "nonexistent-comp" });
    assert.equal(r.ran, true, "the tick runs instead of throwing");
    assert.deepEqual(r.out, []);
  });
}

test("wg44-F01: healthy queue is still read (no only: queued job path is taken)", async () => {
  // With a queued job and no `only`, cupsTick shifts the job and runs
  // cxCupJob; the job is bogus on purpose, so the guarded cxCupJob call
  // records a skip instead of throwing — proving the queue was read.
  const env = { STATE: mockState({ cxq: JSON.stringify([{ C: { k: "bogus" } }]) }) };
  const r = await cupsTick(env, {});
  assert.equal(r.ran, true);
  assert.ok(r.out.some((x) => typeof x.skip === "string" && x.skip.startsWith("cup job error")), "the queued job was attempted, not lost to a parse throw");
  assert.equal(env.STATE.store.get("cxq"), "[]", "the job was shifted out of the queue");
});
