// Regression test: kahwa-worker w60-F04 — recordStoryEvent claim-replacement
// must never match a null hash against a null-hash claim (round-3 w11,
// 2 Dec 2026). Before the fix, `ev.hash === record.hash` was true when
// both were null, so a null-hash record replaced the FIRST claimed
// null-hash event — an unrelated story — and inherited its firstSeenMs.
// The dedupe branch just below already guards nulls
// (`record.hash && ev.hash === record.hash`); this fix applies the same
// guard to the claim branch. No live caller passes null today (all pass
// fnv hashes), so this is latent — a trap for a future caller.
// Run: node --test tests/test-perfile-fix-w11-r3-w60-F04.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";
const TMP = process.env.TMPDIR || tmpdir();

// recordStoryEvent is already exported by worker.js; copy to .mjs so
// node treats it as ESM (same pattern as the w11 triage probe).
function loadWorker() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(TMP, "w11-w60-F04-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src);
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();

function fakeKV(initial) {
  let store = initial === undefined ? null : initial;
  return {
    get: async () => store,
    put: async (_k, v) => { store = v; },
    _get: () => store,
  };
}

const DATE = "2026-12-02";

test("null-hash record does NOT replace an unrelated null-hash claim", async () => {
  const nowMs = Date.now();
  const seed = JSON.stringify([
    { title: "Old claim", hash: null, identity: null, claimed: true, until: nowMs + 300000, at: new Date(nowMs - 60000).toISOString(), firstSeenMs: nowMs - 60000 },
  ]);
  const kv = fakeKV(seed);
  const env = { KAHWA_STATE: kv };
  const ok = await worker.recordStoryEvent(env, "sports", DATE, { title: "Unrelated new story", hash: null, nowMs });
  assert.equal(ok, true);
  const after = JSON.parse(kv._get());
  // The old claim survives untouched (title + firstSeenMs intact) and the
  // new record is appended as its own entry — 2 entries, not 1.
  assert.equal(after.length, 2);
  assert.equal(after[0].title, "Old claim");
  assert.equal(after[0].firstSeenMs, nowMs - 60000);
  assert.equal(after[0].claimed, true);
  assert.equal(after[1].title, "Unrelated new story");
  assert.equal(after[1].hash, null);
  assert.equal(after[1].firstSeenMs, undefined);
});

test("null-hash record does NOT replace a claimed event with a real hash", async () => {
  const nowMs = Date.now();
  const seed = JSON.stringify([
    { title: "Real claim", hash: "h1", identity: null, claimed: true, until: nowMs + 300000, at: new Date(nowMs - 60000).toISOString(), firstSeenMs: nowMs - 60000 },
  ]);
  const kv = fakeKV(seed);
  const env = { KAHWA_STATE: kv };
  await worker.recordStoryEvent(env, "sports", DATE, { title: "Unrelated new story", hash: null, nowMs });
  const after = JSON.parse(kv._get());
  assert.equal(after.length, 2);
  assert.equal(after[0].title, "Real claim");
  assert.equal(after[0].firstSeenMs, nowMs - 60000);
});

test("non-null hash claim replacement still works (same hash, inherits firstSeenMs)", async () => {
  const nowMs = Date.now();
  const seed = JSON.stringify([
    { title: "Old title", hash: "h1", identity: null, claimed: true, until: nowMs + 300000, at: new Date(nowMs - 60000).toISOString(), firstSeenMs: nowMs - 60000 },
  ]);
  const kv = fakeKV(seed);
  const env = { KAHWA_STATE: kv };
  const ok = await worker.recordStoryEvent(env, "sports", DATE, { title: "New title, same event", hash: "h1", nowMs });
  assert.equal(ok, true);
  const after = JSON.parse(kv._get());
  assert.equal(after.length, 1);
  assert.equal(after[0].title, "New title, same event");
  assert.equal(after[0].hash, "h1");
  assert.equal(after[0].firstSeenMs, nowMs - 60000);
});

test("non-null hash record does NOT replace a claim with a different hash", async () => {
  const nowMs = Date.now();
  const seed = JSON.stringify([
    { title: "Other claim", hash: "h9", identity: null, claimed: true, until: nowMs + 300000, at: new Date(nowMs - 60000).toISOString(), firstSeenMs: nowMs - 60000 },
  ]);
  const kv = fakeKV(seed);
  const env = { KAHWA_STATE: kv };
  await worker.recordStoryEvent(env, "sports", DATE, { title: "Different event", hash: "h1", nowMs });
  const after = JSON.parse(kv._get());
  assert.equal(after.length, 2);
  assert.equal(after[0].title, "Other claim");
  assert.equal(after[0].firstSeenMs, nowMs - 60000);
  assert.equal(after[1].title, "Different event");
});
