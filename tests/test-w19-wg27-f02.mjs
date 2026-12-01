// wg27-F02 (fix-everything w19): tagsRoute must survive corrupt KV JSON — the
// admin publish endpoint and the diagnostic GETs must not 500 on a corrupt
// tags:dict / tags:log / tags:lkg value (same trigger class as wg13-F01).
// Run: node --test tests/test-w19-wg27-f02.mjs (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { tagsRoute, TAGS_SEED } from "../goalbot-worker.js";

function mockState(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
  };
}

const postReq = { method: "POST", url: "https://x/tags", headers: { get: () => "k" }, json: async () => ({ dict: TAGS_SEED }) };
const getReq = (q) => ({ method: "GET", url: "https://x/tags?" + q, headers: { get: () => null } });

test("POST with corrupt tags:dict does not throw; falls back to seed and publishes", async () => {
  const st = mockState({ "tags:dict": "CORRUPT-NOT-JSON" });
  const env = { STATE: st, TAGS_KEY: "k" };
  const res = await tagsRoute(postReq, env);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(st.store.get("tags:dict"), JSON.stringify(TAGS_SEED));
});

test("POST with healthy tags:dict still validates against the current dict", async () => {
  const st = mockState({ "tags:dict": JSON.stringify(TAGS_SEED) });
  const env = { STATE: st, TAGS_KEY: "k" };
  const res = await tagsRoute(postReq, env);
  assert.equal((await res.json()).ok, true);
  // the previous dict was preserved as the last-known-good backup
  assert.equal(st.store.get("tags:lkg"), JSON.stringify(TAGS_SEED));
});

test("GET ?log=1 with corrupt tags:log returns an empty log, not a throw", async () => {
  const st = mockState({ "tags:log": "CORRUPT" });
  const res = await tagsRoute(getReq("log=1"), { STATE: st });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, log: [] });
});

test("GET ?lkg=1 with corrupt tags:lkg returns null dict, not a throw", async () => {
  const st = mockState({ "tags:lkg": "CORRUPT" });
  const res = await tagsRoute(getReq("lkg=1"), { STATE: st });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, dict: null });
});
