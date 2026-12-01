// Scheduler-leg regression tests: callShapeless / callHermoso (w6w39, wave 6).
//
// Loads the real worker.js, appends named exports, and drives both legs
// with a stubbed fetch + stub KV. No live calls, no publishing, no keys.
//
// Run:  node --test tests/test-sched-shapeless-hermoso-2026-12-01.mjs
// (from the repo root; WORKER_SRC, when set, is resolved relative to the
// tests/ directory, e.g. WORKER_SRC=../worker.js)
//
// Covers:
// - FIX1 (w6w39): callShapeless media phase — the download and the upload
//   each get their own FETCH_TIMEOUT_MS budget. Before the fix both shared
//   ONE 8 s timer, so a legal 6.5 s download + 2 s upload aborted mid-PUT
//   although each step was inside its own budget (goalbot gives the fetch
//   30 s and the PUT 60 s; the Hermoso leg below uses fetchWithTimeout per
//   step — the Shapeless media block was the only shared-timer step).
// - FIX2 (w6w39): callHermoso media-hosting step — 402 /
//   insufficient_credits pauses the leg until the 1st of next month
//   (dailyExhausted + nextMonthStartMs), mirroring the create-path arm and
//   the goalbot hermosoPost errOf shape (any 402, media included, pauses
//   the leg). Before the fix it returned a plain media_upload_failed that
//   the dispatcher retried after 3 failures / 15 min, burning attempts
//   against an exhausted account. No claim exists at that point (the claim
//   is made after the media step), so there is nothing to refund.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";

function loadWorker() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "w6w39-sched-test-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { callShapeless, callHermoso };\n");
  return import(pathToFileURL(file).href);
}
const worker = await loadWorker();

function fakeKV() {
  const m = new Map();
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
  };
}
function fakeEnv() {
  return { SHAPELESS_KEY: "test-shapeless-key", HERMOSO_KEY: "test-hermoso-key", KAHWA_STATE: fakeKV() };
}
function nextMonthStartMs(nowMs) {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0);
}
const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(new DOMException("aborted", "AbortError"));
  const t = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(t); reject(new DOMException("aborted", "AbortError")); };
  signal?.addEventListener("abort", onAbort, { once: true });
});
function resp({ status = 200, ok, json = null, headers = {} } = {}) {
  return {
    status,
    ok: ok !== undefined ? ok : (status >= 200 && status < 300),
    headers: { get: (n) => headers[String(n).toLowerCase()] ?? null },
    json: async () => (json === null ? {} : json),
    arrayBuffer: async () => new TextEncoder().encode("x".repeat(64)).buffer,
  };
}
function makeStubFetch(routes) {
  return async (url, init = {}) => {
    const u = String(url);
    for (const [match, fn] of routes) {
      if (u.includes(match)) return fn(u, init);
    }
    throw new Error("unexpected fetch: " + u);
  };
}

test("shapeless: slow-but-legal media phase (6.5s download + 2s upload) publishes", async () => {
  const env = fakeEnv();
  const realFetch = globalThis.fetch;
  globalThis.fetch = makeStubFetch([
    ["example.com/img.jpg", async (u, init) => { await sleep(6500, init.signal); return resp({ status: 200, headers: { "content-type": "image/jpeg" } }); }],
    ["/studio/attachments/", async (u, init) => { await sleep(2000, init.signal); return resp({ status: 201, json: { attachment: { mediaKey: "mk-test-1" } } }); }],
    ["/api/posts", async () => resp({ status: 200, json: { id: "post-test-1" } })],
  ]);
  try {
    const r = await worker.callShapeless(env, "news", "test message", 0, "https://example.com/img.jpg");
    assert.equal(r.ok, true, "expected publish, got " + JSON.stringify(r));
    assert.equal(r.postId, "post-test-1");
  } finally { globalThis.fetch = realFetch; }
});

test("hermoso: 402 from the media-hosting step pauses the leg until month start", async () => {
  const env = fakeEnv();
  let postsCalled = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = makeStubFetch([
    ["/v1/media?url=", async () => resp({ status: 402, json: { error: { type: "insufficient_credits", code: "insufficient_credits" } } })],
    ["/v1/posts", async () => { postsCalled++; return resp({ status: 200, json: { id: "never" } }); }],
  ]);
  try {
    const r = await worker.callHermoso(env, "news", "test message", 0, "https://example.com/img.jpg");
    assert.equal(r.ok, false);
    assert.equal(r.status, 402);
    assert.equal(r.dailyExhausted, true, "402 media step must set dailyExhausted, got " + JSON.stringify(r));
    assert.equal(r.resetAt, nextMonthStartMs(Date.now()));
    assert.equal(postsCalled, 0, "create must not be attempted after exhausted-credits media step");
    assert.equal(env.KAHWA_STATE.store.get("kahwa:hermoso-month:" + new Date().toISOString().slice(0, 7)), undefined, "no budget claim may be made before a failed media step");
  } finally { globalThis.fetch = realFetch; }
});

test("hermoso: bare 402 (no error body) from the media step also pauses the leg", async () => {
  const env = fakeEnv();
  const realFetch = globalThis.fetch;
  globalThis.fetch = makeStubFetch([
    ["/v1/media?url=", async () => resp({ status: 402, json: {} })],
    ["/v1/posts", async () => resp({ status: 200, json: { id: "never" } })],
  ]);
  try {
    const r = await worker.callHermoso(env, "news", "test message", 0, "https://example.com/img.jpg");
    assert.equal(r.dailyExhausted, true, "bare 402 must set dailyExhausted, got " + JSON.stringify(r));
    assert.equal(r.resetAt, nextMonthStartMs(Date.now()));
  } finally { globalThis.fetch = realFetch; }
});

test("hermoso: media 200 + create 200 publishes with the hosted media", async () => {
  const env = fakeEnv();
  let createdBody = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = makeStubFetch([
    ["/v1/media?url=", async () => resp({ status: 200, json: { url: "https://hosted.example/i.jpg" } })],
    ["/v1/posts", async (u, init) => { createdBody = JSON.parse(init.body); return resp({ status: 200, json: { id: "h-post-1" } }); }],
  ]);
  try {
    const r = await worker.callHermoso(env, "sports", "test message", 0, "https://example.com/img.jpg");
    assert.equal(r.ok, true, "expected publish, got " + JSON.stringify(r));
    assert.equal(r.postId, "h-post-1");
    assert.equal(createdBody.media[0].url, "https://hosted.example/i.jpg");
  } finally { globalThis.fetch = realFetch; }
});

test("shapeless: text-only (no media) publishes", async () => {
  const env = fakeEnv();
  const realFetch = globalThis.fetch;
  globalThis.fetch = makeStubFetch([
    ["/api/posts", async () => resp({ status: 200, json: { id: "post-text-1" } })],
  ]);
  try {
    const r = await worker.callShapeless(env, "haya", "test message", 0, "");
    assert.equal(r.ok, true, "expected publish, got " + JSON.stringify(r));
    assert.equal(r.postId, "post-text-1");
  } finally { globalThis.fetch = realFetch; }
});

test("hermoso: media 429 still returns retryAfter (no regression)", async () => {
  const env = fakeEnv();
  const realFetch = globalThis.fetch;
  globalThis.fetch = makeStubFetch([
    ["/v1/media?url=", async () => resp({ status: 429, headers: { "retry-after": "120" }, json: {} })],
  ]);
  try {
    const r = await worker.callHermoso(env, "news", "test message", 0, "https://example.com/img.jpg");
    assert.equal(r.status, 429);
    assert.equal(r.retryAfter, 120);
  } finally { globalThis.fetch = realFetch; }
});
