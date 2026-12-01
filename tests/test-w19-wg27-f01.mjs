// wg27-F01 (fix-everything w19): espnIdFor must NOT cache "miss" on a transient
// ESPN fetch failure — the lineup retry-next-tick contract depends on it.
// Genuine not-found (ESPN answered, match absent) is still cached 6h.
// Run: node --test tests/test-w19-wg27-f01.mjs (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { espnIdFor } from "../goalbot-worker.js";

function mockState(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
  };
}

const SCOREBOARD = {
  events: [{
    id: "999",
    competitions: [{ competitors: [
      { homeAway: "home", team: { displayName: "Real Madrid" } },
      { homeAway: "away", team: { displayName: "Barcelona" } },
    ] }],
  }],
};

test("transient fetch failure caches nothing; retry after recovery finds the id", async () => {
  const st = mockState();
  const env = { STATE: st };
  const realFetch = globalThis.fetch;
  let calls = 0, fail = true;
  globalThis.fetch = async () => {
    calls++;
    if (fail) throw new Error("net down");
    return { json: async () => SCOREBOARD };
  };
  try {
    assert.equal(await espnIdFor(env, "esp", "20261201", "Real Madrid", "Barcelona"), "");
    assert.equal(calls, 1);
    assert.equal(st.store.size, 0, "no cache entry written on failure");
    fail = false;
    assert.equal(await espnIdFor(env, "esp", "20261201", "Real Madrid", "Barcelona"), "999");
    assert.equal(calls, 2, "recovery re-fetches instead of reading a cached miss");
  } finally { globalThis.fetch = realFetch; }
});

test("genuine not-found (ESPN answered, match absent) is still cached as miss", async () => {
  const st = mockState();
  const env = { STATE: st };
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { json: async () => ({ events: [] }) }; };
  try {
    assert.equal(await espnIdFor(env, "esp", "20261201", "Real Madrid", "Barcelona"), "");
    assert.equal(await espnIdFor(env, "esp", "20261201", "Real Madrid", "Barcelona"), "");
    assert.equal(calls, 1, "miss served from cache, no second fetch");
    assert.equal(st.store.get("espnid:esp:20261201:real madrid|barcelona"), "miss");
  } finally { globalThis.fetch = realFetch; }
});

test("found id is cached and reused", async () => {
  const st = mockState();
  const env = { STATE: st };
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { json: async () => SCOREBOARD }; };
  try {
    assert.equal(await espnIdFor(env, "esp", "20261201", "Real Madrid", "Barcelona"), "999");
    assert.equal(await espnIdFor(env, "esp", "20261201", "Real Madrid", "Barcelona"), "999");
    assert.equal(calls, 1);
  } finally { globalThis.fetch = realFetch; }
});
