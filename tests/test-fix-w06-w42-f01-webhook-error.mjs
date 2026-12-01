// Regression test: kahwa-worker w42-F01 — callSchedulerWebhook must treat
// a 2xx carrying a parseable error body as a soft failure so the
// dispatcher tries the next leg (round-3 w06, 1 Dec 2026).
// A bare 2xx / empty body / no id stays success BY DESIGN (the flow
// contract implies no id; the sweep verifies the Page feed by
// story_hash) — this deliberately does NOT mirror the sibling API legs'
// no-id fail-closed shape (WoopSocial, Ampli w43-F01, Voholabs w42-F03).
// Loads the real worker.js, appends a named export for
// callSchedulerWebhook (same pattern as
// tests/test-scheduler-webhook-payload-w6w37.mjs).
// Run: node --test tests/test-fix-w06-w42-f01-webhook-error.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";
const TMP = process.env.TMPDIR || tmpdir();

function loadWorker() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(TMP, "w06-w42-f01-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { callSchedulerWebhook };\n");
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();
const HOOK = "https://example.com/hook";
const env = { FB_PAGE_ID_NEWS: "111111111111111" };

function installFetch(body, { jsonThrows = false } = {}) {
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => {
      if (jsonThrows) throw new Error("not json");
      return body;
    },
  });
}

test("w42-F01: 200 with {status:'error'} fails closed (was sched_ok)", async () => {
  installFetch({ status: "error" });
  const r = await worker.callSchedulerWebhook(env, HOOK, "news", "news", "hello", "hash-1", "legacy");
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.status, 200);
});

test("w42-F01: 200 with {message:'scenario inactive'} fails closed (was sched_ok)", async () => {
  installFetch({ message: "scenario inactive" });
  const r = await worker.callSchedulerWebhook(env, HOOK, "news", "news", "hello", "hash-1", "legacy");
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.status, 200);
});

test("w42-F01: 200 with {success:false} fails closed", async () => {
  installFetch({ success: false });
  const r = await worker.callSchedulerWebhook(env, HOOK, "news", "news", "hello", "hash-1", "legacy");
  assert.equal(r.ok, false, JSON.stringify(r));
});

test("w42-F01: 200 with {error:'boom'} fails closed", async () => {
  installFetch({ error: "boom" });
  const r = await worker.callSchedulerWebhook(env, HOOK, "news", "news", "hello", "hash-1", "legacy");
  assert.equal(r.ok, false, JSON.stringify(r));
});

test("w42-F01 control: 200 with {status:'ok'} still succeeds", async () => {
  installFetch({ status: "ok" });
  const r = await worker.callSchedulerWebhook(env, HOOK, "news", "news", "hello", "hash-1", "legacy");
  assert.equal(r.ok, true, JSON.stringify(r));
});

test("w42-F01 control: 200 with an empty body still succeeds (2xx = accepted, sweep verifies)", async () => {
  installFetch(null, { jsonThrows: true });
  const r = await worker.callSchedulerWebhook(env, HOOK, "news", "news", "hello", "hash-1", "legacy");
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.postId, null);
});

test("w42-F01 control: 200 with an id still succeeds with the id", async () => {
  installFetch({ id: "post-1" });
  const r = await worker.callSchedulerWebhook(env, HOOK, "news", "news", "hello", "hash-1", "legacy");
  assert.deepEqual(r, { ok: true, postId: "post-1" });
});
