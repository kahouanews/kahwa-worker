// wg28-F01 (fix-everything w19): koPublish must not let a corrupt monthly counter
// (or a non-numeric MONTHLY_CAP) silently bypass the monthly cap — parseInt NaN
// makes every comparison false and String(NaN+1) self-perpetuates "NaN".
// Corrupt values are repaired to 0 (cap 480) and logged, mirroring send2.
// Run: node --test tests/test-w19-wg28-f01.mjs (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { koPublish } from "../goalbot-worker.js";

function mockState(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
  };
}

const MON = "count:" + new Date().toISOString().slice(0, 7);
const APK = "apcount:" + new Date().toISOString().slice(0, 7);

// koPublish first tries bufferPost; with PUB_DEDUPE=false and no chain keys it
// falls through to the Make/AP path, where the monthly counters live.
async function withFetchOk(fn) {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok: true, status: 200 }; };
  try { return { out: await fn(), calls }; } finally { globalThis.fetch = realFetch; }
}

test("corrupt count: is repaired to 0 and the post counts as 1, not NaN", async () => {
  const st = mockState({ [MON]: "CORRUPT" });
  const env = { STATE: st, MAKE_WEBHOOK: "https://make.test/hook", PUB_DEDUPE: "false" };
  const { out, calls } = await withFetchOk(() => koPublish(env, "اختبار المباراة", "", false, { id: "123" }));
  assert.equal(out.via, "make");
  assert.equal(calls, 1);
  assert.equal(st.store.get(MON), "1");
});

test("non-numeric MONTHLY_CAP falls back to 480 and the cap still enforces", async () => {
  const st = mockState({ [MON]: "480" });
  const env = { STATE: st, MAKE_WEBHOOK: "https://make.test/hook", PUB_DEDUPE: "false", MONTHLY_CAP: "NOT-A-NUMBER" };
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { ok: true, status: 200 }; };
  try {
    const res = await koPublish(env, "اختبار المباراة", "", false, { id: "123" });
    assert.equal(res.via, "make_cap");
    assert.equal(calls, 0, "no webhook call once the cap is hit");
  } finally { globalThis.fetch = realFetch; }
});

test("corrupt apcount: is repaired and the AP-overflow branch still fires at the cap", async () => {
  const st = mockState({ [MON]: "480", [APK]: "CORRUPT" });
  const env = { STATE: st, MAKE_WEBHOOK: "https://make.test/hook", AP_WEBHOOK: "https://ap.test/hook", AP_OVERFLOW: "true", PUB_DEDUPE: "false" };
  const { out, calls } = await withFetchOk(() => koPublish(env, "اختبار المباراة", "", false, { id: "123" }));
  assert.equal(out.via, "activepieces");
  assert.equal(calls, 1);
  assert.equal(st.store.get(APK), "1");
});

test("healthy counters behave as before (control)", async () => {
  const st = mockState({ [MON]: "41" });
  const env = { STATE: st, MAKE_WEBHOOK: "https://make.test/hook", PUB_DEDUPE: "false" };
  const { out } = await withFetchOk(() => koPublish(env, "اختبار المباراة", "", false, { id: "123" }));
  assert.equal(out.via, "make");
  assert.equal(st.store.get(MON), "42");
});
