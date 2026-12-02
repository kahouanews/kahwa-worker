// wg44-F03: cxFinalPost must not mark the final done before publishing.
// Before the fix the dedupe mark `cxf:<id>` (TTL 200 days) was written
// BEFORE cxPublish, so a refused publish (daily cap / banned word) lost the
// champion/qualified post for 200 days with no retry. Now the mark is written
// only after cxPublish reports success. The isBanned early-return path still
// marks "rule" deliberately and is untouched.
// No live calls: fetch is fully stubbed. Run:
// node tests/test-fix-w22-wg44-F03.mjs  (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { cxFinalPost } from "../goalbot-worker.js";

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

const C = { id: "f3", ar: "كأس الاختبار", logo: "cup", noSaudi: false };
const B = { win: "h", t1: "الأهلي", t2: "الترجي", s1: 2, s2: 1, p1: null, p2: null, ko: Date.now() };
const CRESTS = { h: "https://example.com/h.png", a: "https://example.com/a.png" };
const PDAY = "pday:" + new Date().toISOString().slice(0, 10);

function stubFetch(t) {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes("api.cloudinary.com")) {
      return { ok: true, status: 200, async json() { return { public_id: "kahwa_br/finaltest" }; } };
    }
    return { ok: true, status: 200, async json() { return {}; } };
  };
  t.after(() => { globalThis.fetch = origFetch; });
}

test("wg44-F03: refused publish (daily cap hit) leaves the final retryable", async (t) => {
  stubFetch(t);
  // Champion posts are exempt-tiered (cxFinalPost passes fin as exempt), so
  // the refusal arm is n < FB-2 = 48 with FB_CAP=50: seed 49 to trip it.
  const env = { STATE: mockState({ [PDAY]: "49" }), ENABLED2: "true", DAILY_CAP: "30", FB_CAP: "50" };
  const out = [];
  const ok = await cxFinalPost(env, C, B, true, false, out, "cxf:test-f03", CRESTS);
  assert.equal(ok, false, "cxPublish refuses when the daily cap is hit");
  assert.ok(out.some((x) => x.skip === "send2 refused (banned word or daily cap)"));
  assert.equal(env.STATE.store.get("cxf:test-f03"), undefined, "no done-mark is left behind by a refused publish");
});

test("wg44-F03: successful publish still marks the final done", async (t) => {
  stubFetch(t);
  const env = { STATE: mockState({ [PDAY]: "0" }), ENABLED2: "true", DAILY_CAP: "30", FB_CAP: "50" };
  const out = [];
  const ok = await cxFinalPost(env, C, B, true, false, out, "cxf:test-f03b", CRESTS);
  assert.equal(ok, true, "the final posts when the cap allows it");
  assert.equal(env.STATE.store.get("cxf:test-f03b"), "1", "the done-mark is written after a successful publish");
});
