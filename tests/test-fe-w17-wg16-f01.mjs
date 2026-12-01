// Regression test — kahwa-worker-wg16-F01 (fix-everything phase 2, slice w17).
// One story must consume exactly ONE quota slot even when the Durable Object
// commits the reservation but the response is lost. Fix: one reservation id
// (rid) per attempt — the DO replays the same timestamp for a repeated rid,
// the KV fallback entry carries the same rid, and the resync seed skips an
// entry whose rid the DO already holds. Drives the real QuotaDO class and
// the real exported bufferPost() (reel path -> publishGate -> quotaReserve).
// NOTE: test order matters — the resync test runs first because quotaResync
// is throttled to one run per 10 min per isolate (QFB_SYNC_AT).
// Run: node --test tests/test-fe-w17-wg16-f01.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bufferPost, QuotaDO } from "../goalbot-worker.js";

// Mock DO storage + mock KV, sharing one real QuotaDO. The stub can commit a
// reserve in the DO and then throw away the response (the brief's trigger).
function makeWorld() {
  const flags = { reserveMode: "normal" }; // normal | lose-once | lose-always
  const doStore = new Map();
  const storage = {
    get: async (k) => {
      if (Array.isArray(k)) { const m = new Map(); for (const key of k) if (doStore.has(key)) m.set(key, doStore.get(key)); return m; }
      return doStore.has(k) ? doStore.get(k) : undefined;
    },
    put: async (k, v) => { doStore.set(k, v); },
    delete: async (k) => { doStore.delete(k); },
  };
  const qdo = new QuotaDO({ storage });
  const kvMap = new Map();
  const kv = {
    get: async (k) => (kvMap.has(k) ? kvMap.get(k) : null),
    put: async (k, v) => { kvMap.set(k, String(v)); },
    delete: async (k) => { kvMap.delete(k); },
  };
  let lostOnce = false;
  const stub = {
    fetch: async (url, init) => {
      const b = JSON.parse(init.body);
      const lose = b.op === "reserve" && (flags.reserveMode === "lose-always" || (flags.reserveMode === "lose-once" && !lostOnce));
      if (lose) { lostOnce = true; await qdo.fetch(new Request(url, init)); throw new Error("response lost after DO commit"); }
      return qdo.fetch(new Request(url, init));
    },
  };
  const env = { STATE: kv, QUOTA: { idFromName: () => "page", get: () => stub }, ZERNIO_ON: "true", ZERNIO_KEY: "k-test" };
  const doList = () => doStore.get("q24:reel") || [];
  const kvList = () => { const v = kvMap.get("qfb:q24:reel"); return v ? JSON.parse(v) : null; };
  return { env, flags, doList, kvList, doStore, kvMap };
}
const realFetch = globalThis.fetch;
const stubZernioPublished = () => {
  globalThis.fetch = async () => ({ status: 201, json: async () => ({ post: { _id: "p1", platforms: [{ platform: "facebook", status: "published" }] } }) });
};
const restoreFetch = () => { globalThis.fetch = realFetch; };

test("DO replay: same rid twice takes one slot (unit)", async () => {
  const w = makeWorld();
  // drive the world's DO directly through its stub
  const stub = w.env.QUOTA.get();
  const r1 = await stub.fetch("https://quota/", { method: "POST", body: JSON.stringify({ op: "reserve", kind: "reel", rid: "rid-1" }) }).then((r) => r.json());
  const r2 = await stub.fetch("https://quota/", { method: "POST", body: JSON.stringify({ op: "reserve", kind: "reel", rid: "rid-1" }) }).then((r) => r.json());
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r2.ts, r1.ts, "replay returns the same timestamp");
  assert.equal(r2.dup, true);
  assert.equal(w.doList().length, 1, "one slot for one rid");
  const r3 = await stub.fetch("https://quota/", { method: "POST", body: JSON.stringify({ op: "reserve", kind: "reel", rid: "rid-2" }) }).then((r) => r.json());
  assert.notEqual(r3.ts, r1.ts);
  assert.equal(w.doList().length, 2, "a different rid takes a second slot");
});

test("DO commits, stays down, resync dedupes the KV fallback entry", async () => {
  const w = makeWorld();
  stubZernioPublished();
  try {
    // Phase 1: every reserve commits in the DO, then the response is lost.
    w.flags.reserveMode = "lose-always";
    const ok1 = await bufferPost(w.env, "هدف! هالاند يسجل لمانشستر سيتي", "", "https://example.com/v.mp4", "reel");
    assert.equal(ok1, true, "reel publishes via the KV fallback");
    assert.equal(w.doList().length, 1, "DO holds the committed reservation");
    assert.equal((w.kvList() || []).length, 1, "KV fallback holds one entry for the same story");
    assert.ok(w.kvMap.get("qfr:q24:reel"), "KV fallback entry is tagged with its rid");
    // Phase 2: DO recovers. The next story reserves (new rid) and the
    // resync seeds the KV entry back — the DO must recognise it as the
    // same story and NOT count it twice.
    w.flags.reserveMode = "normal";
    const ok2 = await bufferPost(w.env, "هدف! صلاح يسجل لليفربول", "", "https://example.com/v.mp4", "reel");
    assert.equal(ok2, true);
    assert.equal(w.doList().length, 2, "DO holds 2 slots for 2 stories (was: 3 — the fallback entry double-counted)");
    assert.equal(w.kvList(), null, "KV fallback key deleted after the resync");
  } finally {
    restoreFetch();
  }
});

test("response lost once, DO recovers: one story, one slot, no KV entry", async () => {
  const w = makeWorld();
  stubZernioPublished();
  try {
    w.flags.reserveMode = "lose-once";
    const ok = await bufferPost(w.env, "هدف! بيلينغهام يسجل لريال مدريد", "", "https://example.com/v.mp4", "reel");
    assert.equal(ok, true, "reel publishes (retry replays the committed reservation)");
    assert.equal(w.doList().length, 1, "one slot in the DO");
    assert.equal(w.kvList(), null, "no KV fallback entry was written");
  } finally {
    restoreFetch();
  }
});
