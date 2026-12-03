// Scheduler-chain regression tests — wave 6 w6w35 (kahwa-worker worker.js
// L6097–6294, publishViaScheduler + loadSchedBreakers/saveSchedBreakers).
//
// Covers the four still-live prior findings fixed in this PR:
//   w39-F01  loadSchedBreakers returns null/scalar/array on a hand-written
//            KV value -> the dispatcher throws TypeError, no leg is tried.
//   w40-F01  a leg kind with no dispatch arm leaves `res` undefined ->
//            TypeError on `res.ok` outside the try, aborting the chain.
//            (Unreachable via schedulerLegs() today — it emits only the
//            nine handled kinds + "none" — so it is covered by the probe
//            harness in the wave work dir, not by a case below.)
//   Q-004 P2-8  Error-368 early return discards breaker failures recorded
//            earlier in the same chain (reachable on a photo post: a photo
//            leg fails, then the Graph leg returns 368).
//            SUPERSEDED in scenario by W3-F04 (3 Dec 2026): a photo post
//            never walks text legs, so the Graph leg can no longer be
//            reached after a photo leg fails. The invariant survives —
//            breaker failures recorded in the walk must persist through
//            the walk's terminal path — and is asserted below on the
//            photo walk's exhaustion path instead.
//   w40-F03  terminal return collapses "all legs skipped (config)" with
//            "all legs failed (outage)" into one reason string.
//
// w40-F02 (photo-first reorder burns scarce Hermoso/Shapeless quota) is
// NOT fixed here — it needs a trio rank/scarcity policy decision; see
// trio-briefs/kahwa-worker-w6-w6w35-F01.md.
//
// Loads the real worker.js source, appends named exports for the functions
// under test (same pattern as tests/test-voho-photo.mjs), drives
// publishViaScheduler against a stubbed global fetch + Map-backed KV.
// No live calls, no publishing, no keys.
//
// Run:  node --test tests/test-w6w35-sched-chain.mjs
//       (exit 0 = all pass)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";

function loadWorker() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "w6w35-sched-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { loadSchedBreakers, saveSchedBreakers, publishViaScheduler };\n");
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();

const MSG = "اختبار — نص تجريبي";
const PHOTO = "https://upload.wikimedia.org/wikipedia/commons/a/a9/Example.jpg";

// Map-backed fake KV (KAHWA_STATE).
function makeKv(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    binding: {
      get: async (k) => (store.has(k) ? store.get(k) : null),
      put: async (k, v) => { store.set(k, v); },
    },
  };
}

function makeEnv(kv, extra = {}) {
  return { KAHWA_STATE: kv.binding, _kv: kv.store, ...extra };
}

// Stub fetch: handlers keyed by URL substring; returns { status, body }.
function installFetch(handlers) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    calls.push(u);
    for (const [key, h] of Object.entries(handlers)) {
      if (u.includes(key)) {
        const r = typeof h === "function" ? h(u, opts) : h;
        return {
          ok: r.status >= 200 && r.status < 300,
          status: r.status,
          headers: { get: () => null },
          json: async () => r.body,
          text: async () => JSON.stringify(r.body),
        };
      }
    }
    throw new Error("unexpected fetch: " + u);
  };
  return calls;
}

// ---------- w39-F01: loader never returns a non-object map ----------

test("w39-F01: loadSchedBreakers('null') returns {}", async () => {
  const kv = makeKv({ "kahwa:sched-breakers": "null" });
  assert.deepEqual(await worker.loadSchedBreakers(makeEnv(kv)), {});
});

test("w39-F01: loadSchedBreakers('5') returns {}", async () => {
  const kv = makeKv({ "kahwa:sched-breakers": "5" });
  assert.deepEqual(await worker.loadSchedBreakers(makeEnv(kv)), {});
});

test("w39-F01: loadSchedBreakers('[1,2]') returns {}", async () => {
  const kv = makeKv({ "kahwa:sched-breakers": "[1,2]" });
  assert.deepEqual(await worker.loadSchedBreakers(makeEnv(kv)), {});
});

test("w39-F01: loadSchedBreakers keeps a valid map intact", async () => {
  const kv = makeKv({ "kahwa:sched-breakers": JSON.stringify({ buffer: { failures: 1, openUntil: 0 } }) });
  assert.deepEqual(await worker.loadSchedBreakers(makeEnv(kv)), { buffer: { failures: 1, openUntil: 0 } });
});

test("w39-F01: corrupt KV value does not abort the publish chain", async () => {
  const kv = makeKv({ "kahwa:sched-breakers": "null" });
  installFetch({
    "hook.example/latenode": { status: 200, body: { id: "late-1" } },
  });
  const env = makeEnv(kv, { LATENODE_WEBHOOK_URL: "https://hook.example/latenode", FB_PAGE_ID_NEWS: "123" });
  const r = await worker.publishViaScheduler(env, "news", "news", MSG, "hash-1", undefined);
  assert.equal(r.ok, true);
  assert.equal(r.leg, "latenode");
});

// ---------- Q-004 P2-8: Error 368 saves earlier breaker failures ----------

test("P2-8: isBlock return persists the photo leg's failure", async () => {
  // W3-F04 partition: on a photo post the Graph leg is never walked,
  // so no 368 can follow a photo-leg failure. The P2-8 invariant is
  // asserted on the photo walk's terminal path instead — the Voholabs
  // breaker failure recorded in the walk must survive it.
  const kv = makeKv({});
  const calls = installFetch({
    "studio.voholabs.com": { status: 500, body: { error: "boom" } },
    "graph.facebook.com": { status: 403, body: { error: { code: 368, message: "spam block" } } },
  });
  const env = makeEnv(kv, {
    VOHO_TEST_ENABLED: "true",
    VOHO_API_BASE: "https://studio.voholabs.com/api/public/v1",
    VOHO_API_KEY: "test-key",
    VOHO_CHANNEL_ID_HAYA: "chan-haya",
    FB_PAGE_ID_TECH: "123",
    FB_PAGE_TOKEN_TECH: "tok",
  });
  const r = await worker.publishViaScheduler(env, "haya", "tech", MSG, "hash-2", PHOTO);
  assert.equal(r.ok, false);
  assert.equal(r.isBlock, undefined, "no isBlock: the Graph leg is never walked on a photo post");
  assert.equal(r.photoOutcome.state, "held_photo_pending", "transient photo failure holds: " + JSON.stringify(r));
  assert.ok(!calls.some((u) => u.includes("graph.facebook.com")), "Graph must never be called on a photo post");
  const saved = JSON.parse(kv.store.get("kahwa:sched-breakers"));
  assert.equal(saved.voholabs.failures, 1, "voholabs failure must survive the walk's terminal path");
});

// ---------- w40-F03: skipped vs failed terminal reasons differ ----------

test("w40-F03: all legs skipped returns the skipped reason", async () => {
  const kv = makeKv({});
  installFetch({});
  const env = makeEnv(kv, {}); // nothing configured: every leg skips
  const r = await worker.publishViaScheduler(env, "news", "news", MSG, "hash-3", undefined);
  assert.equal(r.ok, false);
  assert.equal(r.reason, "all scheduler legs skipped (config)");
});

test("w40-F03: all legs failed returns the failed reason", async () => {
  const kv = makeKv({});
  installFetch({
    "hook.example/latenode": { status: 500, body: { error: "boom" } },
  });
  const env = makeEnv(kv, { LATENODE_WEBHOOK_URL: "https://hook.example/latenode", FB_PAGE_ID_NEWS: "123" });
  const r = await worker.publishViaScheduler(env, "news", "news", MSG, "hash-4", undefined);
  assert.equal(r.ok, false);
  assert.equal(r.reason, "all scheduler legs failed");
});
