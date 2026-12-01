// wg44-F04: cxActive must report fresh:false when no subrequests were used.
// Before the fix it returned fresh = comps.length > 0, so a finals-only tick
// (the "f" branch spends zero subrequests) was treated as budget-spent and
// cupsTick idled one 15-minute slot per 6-hour bucket for nothing. Now fresh
// is true only when a non-finals comp was computed.
// The fixture date is 8 Nov 2026, inside the CAF Super Cup final window
// (cafsc26, 2026-11-08..09); group/round comps are switched off via CX_OFF.
// No live calls: the finals branch fetches nothing; the control stubs fetch.
// Run: node tests/test-fix-w22-wg44-F04.mjs  (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { cxActive, CX_GROUPS, CX_ROUNDS } from "../goalbot-worker.js";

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

const NOW = Date.parse("2026-11-08T12:00:00Z");
const OFF_ALL_GR = [...CX_GROUPS, ...CX_ROUNDS].map((c) => c.id).join(",");

test("wg44-F04: finals-only compute reports fresh:false", async () => {
  const env = { STATE: mockState(), CX_OFF: OFF_ALL_GR };
  const r = await cxActive(env, NOW);
  assert.deepEqual(r.list, ["cafsc26"], "only the Super Cup final is active");
  assert.equal(r.fresh, false, "no subrequest was spent, so the tick may work immediately");
});

test("wg44-F04: a group comp in the same compute still reports fresh:true", async (t) => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, async json() { return { events: [], children: [], seasons: [{ year: 2026 }] }; } });
  t.after(() => { globalThis.fetch = origFetch; });
  // Only the rounds are off: the Nations League group comp (nations, window
  // 2026-09-03..11-19) is computed and spends subrequests.
  const env = { STATE: mockState(), CX_OFF: CX_ROUNDS.map((c) => c.id).join(",") };
  const r = await cxActive(env, NOW);
  assert.ok(r.list.includes("cafsc26"));
  assert.equal(r.fresh, true, "a group comp was computed, so the budget throttle still applies");
});
