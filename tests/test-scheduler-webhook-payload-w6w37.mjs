// Scheduler webhook payload-shape tests (wave 6, agent w6w37).
//
// Loads the real worker.js source, appends a named export for
// callSchedulerWebhook, and drives it against a mocked global fetch.
// No live calls, no keys: the env uses fake page ids and the webhook
// URL points at example.com; fetch is fully stubbed.
//
// Regression: an unknown payload string used to fall through to the
// catch-all else and silently send the LEGACY body (a typo such as
// "kahwa-typo" published nothing — or to the wrong page — while the
// dispatcher recorded sched_ok). Unknown shapes must now fail closed
// BEFORE any fetch, while the three live shapes (legacy / kahwa /
// zapier, the only values in schedulerLegs) keep their exact bodies.
//
// Run:  node --test tests/test-scheduler-webhook-payload-w6w37.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";

function loadWorker() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "webhook-payload-test-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { callSchedulerWebhook };\n");
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();

const HOOK = "https://example.com/hook";
const env = { FB_PAGE_ID_NEWS: "111111111111111" };

// Mock fetch: records every call, always answers 200 with an id.
function installFetch() {
  const calls = [];
  const stub = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || "GET", body: opts.body || null });
    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ id: "post-1" }),
    };
  };
  globalThis.fetch = stub;
  return calls;
}

test("unknown payload fails closed before any fetch", async () => {
  const calls = installFetch();
  const res = await worker.callSchedulerWebhook(env, HOOK, "news", "news", "hello", "hash-abc", "kahwa-typo");
  assert.deepEqual(res, { ok: false, code: "unknown_payload", detail: "kahwa-typo" });
  assert.equal(calls.length, 0, "no fetch must happen for an unknown payload");
});

test("unknown payload: empty string and non-string also fail closed", async () => {
  const calls = installFetch();
  const resEmpty = await worker.callSchedulerWebhook(env, HOOK, "news", "news", "hello", "hash-abc", "");
  assert.equal(resEmpty.ok, false);
  assert.equal(resEmpty.code, "unknown_payload");
  const resNum = await worker.callSchedulerWebhook(env, HOOK, "news", "news", "hello", "hash-abc", 42);
  assert.equal(resNum.ok, false);
  assert.equal(resNum.code, "unknown_payload");
  assert.equal(resNum.detail, "42");
  assert.equal(calls.length, 0);
});

test("legacy payload (explicit + default) sends the legacy body unchanged", async () => {
  const calls = installFetch();
  const res = await worker.callSchedulerWebhook(env, HOOK, "news", "news", "hello", "hash-abc", "legacy");
  assert.deepEqual(res, { ok: true, postId: "post-1" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body, JSON.stringify({ page: "news", message: "hello", story_hash: "hash-abc" }));
  calls.length = 0;
  const resDefault = await worker.callSchedulerWebhook(env, HOOK, "news", "news", "hello", "hash-abc");
  assert.deepEqual(resDefault, { ok: true, postId: "post-1" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body, JSON.stringify({ page: "news", message: "hello", story_hash: "hash-abc" }));
});

test("kahwa payload sends {text, page_id}", async () => {
  const calls = installFetch();
  const res = await worker.callSchedulerWebhook(env, HOOK, "news", "news", "hello", "hash-abc", "kahwa");
  assert.deepEqual(res, { ok: true, postId: "post-1" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body, JSON.stringify({ text: "hello", page_id: "111111111111111" }));
});

test("zapier payload sends {page_id, message, story_hash}", async () => {
  const calls = installFetch();
  const res = await worker.callSchedulerWebhook(env, HOOK, "news", "news", "hello", "hash-abc", "zapier");
  assert.deepEqual(res, { ok: true, postId: "post-1" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body, JSON.stringify({ page_id: "111111111111111", message: "hello", story_hash: "hash-abc" }));
});
