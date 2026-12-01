// Regression test — kahwa-worker-wg16-F03 (fix-everything phase 2, slice w17).
// A corrupt qfb: fallback value must fail CLOSED (quota_skip, visible in
// qskip) instead of silently resetting the 24 h quota history to [] and
// letting stories/reels publish past the cap. The corrupt value itself is
// left untouched for a manual repair. Drives the real exported bufferPost()
// (story path -> publishGate -> quotaReserve -> DO down -> quotaKV) against
// mock KV + a throwing QuotaDO stub. No live calls, no publishing.
// Run: node --test tests/test-fe-w17-wg16-f03.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bufferPost } from "../goalbot-worker.js";

const memKV = () => {
  const m = new Map();
  return {
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v) => { m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
    _m: m,
  };
};
// env whose Durable Object is down: every quotaDO call throws.
const makeEnv = (kv) => ({
  STATE: kv,
  QUOTA: { idFromName: () => "page", get: () => ({ fetch: async () => { throw new Error("DO down"); } }) },
});

test("corrupt qfb value fails closed: story skipped, value untouched", async () => {
  const kv = memKV();
  await kv.put("qfb:q24:story", "not-json{");
  const env = makeEnv(kv);
  const r = await bufferPost(env, "هدف! محمد صلاح يسجل لليفربول", "", "", "story", { planned: 1 });
  assert.equal(r, "quota_skip", "corrupt fallback must deny the reservation, not reset history");
  assert.equal(await kv.get("qfb:q24:story"), "not-json{", "corrupt value left in place, never overwritten");
  const qskip = JSON.parse((await kv.get("qskip")) || "null");
  assert.ok(qskip, "skip is logged in qskip (visible, not silent)");
  assert.equal(qskip.kind, "story");
});

test("valid qfb history enforced through the fallback (30/30 -> skip)", async () => {
  const kv = memKV();
  const now = Date.now();
  // 30 valid reservations inside the window: the next story must be skipped.
  await kv.put("qfb:q24:story", JSON.stringify(Array.from({ length: 30 }, (_, i) => now - i * 1000)));
  const env = makeEnv(kv);
  const r = await bufferPost(env, "هدف! هالاند يسجل لمانشستر سيتي", "", "", "story", { planned: 1 });
  assert.equal(r, "quota_skip", "30/30: quota full -> skip");
});

test("29/30: reservation succeeds, slot released again after failed publish", async () => {
  const kv = memKV();
  const now = Date.now();
  await kv.put("qfb:q24:story", JSON.stringify(Array.from({ length: 29 }, (_, i) => now - i * 1000)));
  const env = makeEnv(kv);
  const r1 = await bufferPost(env, "هدف! بيلينغهام يسجل لريال مدريد", "", "", "story", { planned: 1 });
  assert.equal(r1, false, "29/30: reservation ok, chain runs, all publishers off -> false (not quota_skip)");
  assert.equal(JSON.parse(await kv.get("qfb:q24:story")).length, 29, "failed publish gives the slot back (bufferPost L1837)");
});
