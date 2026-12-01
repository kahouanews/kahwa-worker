// wg28-F02 (fix-everything w19): koPublish must inspect the Make / ActivePieces
// fetch response — a non-2xx webhook is a publish failure, not a successful post —
// and a failed fetch must not consume a monthly count (the counter moves after a
// successful send). The caller (kickoffTick) catches a throw as publish_fail and
// refunds the day cap; returning a {via} here would be recorded as posted.
// Run: node --test tests/test-w19-wg28-f02.mjs (from the repo root)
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
const baseEnv = (st) => ({ STATE: st, MAKE_WEBHOOK: "https://make.test/hook", PUB_DEDUPE: "false" });

async function withFetch(stub, fn) {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (...a) => { calls++; return stub(...a); };
  try { return { out: await fn(), calls }; } finally { globalThis.fetch = realFetch; }
}

test("Make 500: koPublish throws and the monthly count is not consumed", async () => {
  const st = mockState();
  const env = baseEnv(st);
  await assert.rejects(
    withFetch(async () => ({ ok: false, status: 500 }), () => koPublish(env, "اختبار المباراة", "", false, { id: "123" })).then((r) => r.out),
    /make_http_500/,
  );
  assert.equal(st.store.has(MON), false, "no monthly count written on a failed send");
});

test("Make fetch throws: koPublish throws and the monthly count is not consumed", async () => {
  const st = mockState({ [MON]: "7" });
  const env = baseEnv(st);
  await assert.rejects(
    withFetch(async () => { throw new Error("net down"); }, () => koPublish(env, "اختبار المباراة", "", false, { id: "123" })).then((r) => r.out),
    /net down/,
  );
  assert.equal(st.store.get(MON), "7", "count unchanged after a thrown fetch");
});

test("Make 200: post succeeds and the monthly count increments (control)", async () => {
  const st = mockState({ [MON]: "7" });
  const env = baseEnv(st);
  const { out, calls } = await withFetch(async () => ({ ok: true, status: 200 }), () => koPublish(env, "اختبار المباراة", "", false, { id: "123" }));
  assert.equal(out.via, "make");
  assert.equal(calls, 1);
  assert.equal(st.store.get(MON), "8");
});

test("ActivePieces 404: koPublish throws and apcount is not consumed", async () => {
  const st = mockState({ aptest: "1", [APK]: "3" });
  const env = { ...baseEnv(st), AP_WEBHOOK: "https://ap.test/hook" };
  await assert.rejects(
    withFetch(async () => ({ ok: false, status: 404 }), () => koPublish(env, "اختبار المباراة", "", false, { id: "123" })).then((r) => r.out),
    /ap_http_404/,
  );
  assert.equal(st.store.get(APK), "3", "apcount unchanged after a failed AP send");
});

test("ActivePieces 200: post succeeds and apcount increments (control)", async () => {
  const st = mockState({ aptest: "1", [APK]: "3" });
  const env = { ...baseEnv(st), AP_WEBHOOK: "https://ap.test/hook" };
  const { out } = await withFetch(async () => ({ ok: true, status: 200 }), () => koPublish(env, "اختبار المباراة", "", false, { id: "123" }));
  assert.equal(out.via, "activepieces");
  assert.equal(st.store.get(APK), "4");
});
