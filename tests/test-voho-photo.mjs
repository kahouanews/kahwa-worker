// Voholabs photo-path tests (branch fix/voholabs-photo).
//
// Loads the real worker.js source (patched or pristine), strips nothing
// except appending named exports for the functions under test, and
// drives callVoholabs / publishViaScheduler against a mocked global
// fetch. No live calls, no publishing, no keys: the env uses a fake
// test key and a fake channel id; fetch is fully stubbed.
//
// Run:  node --test test-voho-photo.mjs
// The --test-file argument selects which worker source to load:
//   WORKER_SRC=../worker.js         (default: the patched worker)
//   WORKER_SRC=<path to the pre-photo worker.js>  (negative control)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";
const MEDIA_URL = "https://upload.wikimedia.org/wikipedia/commons/a/a9/Example.jpg";
const DUE = Date.parse("2027-06-01T09:00:00.000Z");
const MSG = "اختبار صورة — نص تجريبي";

function loadWorker() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "voho-test-"));
  const file = join(dir, "worker-under-test.mjs");
  // The worker file is a single ES module with `export default`.
  // Append named exports for the functions under test; nothing else
  // in the source is changed.
  const extra =
    SRC.includes("pristine") || SRC.includes("worker-pristine")
      ? "\nexport { callVoholabs, publishViaScheduler };\n"
      : "\nexport { callVoholabs, vohoUploadImage, publishViaScheduler };\n";
  writeFileSync(file, src + extra);
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();

const BASE = "https://studio.voholabs.com/api/public/v1";
const CHANNEL = "cmw73lbhw054eroivq6270uw0";

function makeEnv(extra = {}) {
  return {
    VOHO_API_BASE: BASE,
    VOHO_API_KEY: "test-key-123",
    VOHO_CHANNEL_ID_HAYA: CHANNEL,
    VOHO_TEST_ENABLED: "true",
    KAHWA_STATE: { get: async () => null, put: async () => {} },
    ...extra,
  };
}

// Mock fetch: records every call, answers from a per-URL handler map.
// Handlers return { status, body }.
function installFetch(handlers) {
  const calls = [];
  const stub = async (url, opts = {}) => {
    const parsed = typeof url === "string" ? JSON.parse(opts.body || "null") : null;
    calls.push({ url: String(url), method: opts.method || "GET", auth: (opts.headers || {}).Authorization, body: parsed });
    const h = handlers[String(url)] || handlers.default;
    const r = typeof h === "function" ? h(String(url), opts, calls) : h;
    const { status, body } = r;
    const headerMap = r.headers || {};
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (name) => headerMap[String(name).toLowerCase()] ?? null },
      json: async () => body,
    };
  };
  globalThis.fetch = stub;
  return calls;
}

function captureLogs() {
  const lines = [];
  const orig = console.log;
  console.log = (...args) => lines.push(args.join(" "));
  return { lines, restore: () => { console.log = orig; } };
}

const LEGACY_POST_BODY = (dateIso, message) => ({
  type: "schedule",
  date: dateIso,
  shortLink: false,
  tags: [],
  posts: [
    {
      integration: { id: CHANNEL },
      settings: { post_type: "post", url: "", title: "", text_format_preset_id: "" },
      value: [{ content: `<p dir="auto">${message}</p>`, image: [] }],
    },
  ],
});

const PROVEN_PHOTO_BODY = (dateIso, message, media) => ({
  type: "schedule",
  date: dateIso,
  shortLink: false,
  tags: [],
  posts: [
    {
      integration: { id: CHANNEL },
      settings: { __type: "facebook" },
      value: [{ content: message, image: [media] }],
    },
  ],
});

test("text-only: exactly the legacy body, one /posts call, bare auth", async () => {
  const calls = installFetch({
    [BASE + "/posts"]: { status: 201, body: [{ postId: "cm-post-1", integration: CHANNEL }] },
    default: { status: 404, body: {} },
  });
  const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE);
  assert.equal(res.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, BASE + "/posts");
  assert.equal(calls[0].auth, "test-key-123", "auth must be the bare key, no Bearer prefix");
  assert.deepEqual(calls[0].body, LEGACY_POST_BODY(new Date(DUE).toISOString(), MSG));
});

test("text-only: body identical between patched and pristine (run twice, once per file)", async () => {
  const calls = installFetch({
    [BASE + "/posts"]: { status: 201, body: [{ postId: "cm-post-2", integration: CHANNEL }] },
    default: { status: 404, body: {} },
  });
  const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE);
  assert.equal(res.ok, true);
  // The exact expected legacy body is asserted in the previous test;
  // here we record the body so the two runs can be diffed by the
  // runner (see VOHO-PHOTO-BUILD.md §2). Keep the assertion identical.
  assert.deepEqual(calls[0].body, LEGACY_POST_BODY(new Date(DUE).toISOString(), MSG));
});

test("photo success: upload first, then /posts with the proven shape", async () => {
  const media = { id: "media-1", path: "https://pub.example.dev/img.jpg" };
  const calls = installFetch({
    [BASE + "/upload-from-url"]: { status: 201, body: { id: media.id, path: media.path, status: "ready" } },
    [BASE + "/posts"]: { status: 201, body: [{ postId: "cm-post-3", integration: CHANNEL }] },
    default: { status: 404, body: {} },
  });
  const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE, MEDIA_URL);
  assert.equal(res.ok, true);
  // The live /posts response is an ARRAY [{postId, integration}] (9-step
  // test 2026-11-14 ~00:15 CET, step 5) — the postId must come back, not null.
  assert.equal(res.postId, "cm-post-3");
  assert.deepEqual(
    calls.map((c) => c.url),
    [BASE + "/upload-from-url", BASE + "/posts"],
    "upload must happen before the post, exactly once each",
  );
  assert.deepEqual(calls[0].body, { url: MEDIA_URL });
  assert.equal(calls[0].auth, "test-key-123");
  assert.deepEqual(calls[1].body, PROVEN_PHOTO_BODY(new Date(DUE).toISOString(), MSG, media));
});

test("photo upload 500: fail closed — /posts never called, no text fallback", async () => {
  const logs = captureLogs();
  try {
    const calls = installFetch({
      [BASE + "/upload-from-url"]: { status: 500, body: { error: "boom" } },
      [BASE + "/posts"]: { status: 201, body: [{ postId: "must-not-happen", integration: CHANNEL }] },
      default: { status: 404, body: {} },
    });
    const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE, MEDIA_URL);
    assert.equal(res.ok, false);
    assert.equal(res.code, "photo_upload_failed");
    assert.equal(calls.length, 1, "/posts must never be called after a failed upload");
    assert.equal(calls[0].url, BASE + "/upload-from-url");
    assert.ok(logs.lines.some((l) => l.includes("voho_photo_upload_failed")), "fail-closed log must be emitted");
    assert.ok(!logs.lines.some((l) => l.includes(MEDIA_URL)), "media URL must never be logged");
  } finally {
    logs.restore();
  }
});

test("photo upload 401: auth failure propagates, /posts never called", async () => {
  const calls = installFetch({
    [BASE + "/upload-from-url"]: { status: 401, body: { msg: "Invalid API key" } },
    [BASE + "/posts"]: { status: 201, body: [{ postId: "must-not-happen", integration: CHANNEL }] },
    default: { status: 404, body: {} },
  });
  const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE, MEDIA_URL);
  assert.equal(res.ok, false);
  assert.equal(res.authFailed, true);
  assert.equal(calls.length, 1);
});

test("photo upload 201 with unusable body: fail closed (bad shape / not ready)", async () => {
  for (const [name, body] of [
    ["no id/path", { status: "ready" }],
    ["not ready", { id: "media-1", path: "https://pub.example.dev/img.jpg", status: "processing" }],
  ]) {
    const calls = installFetch({
      [BASE + "/upload-from-url"]: { status: 201, body },
      [BASE + "/posts"]: { status: 201, body: [{ postId: "must-not-happen", integration: CHANNEL }] },
      default: { status: 404, body: {} },
    });
    const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE, MEDIA_URL);
    assert.equal(res.ok, false, name);
    assert.equal(calls.length, 1, name + ": /posts must never be called");
  }
});

test("invalid media URL: fail closed without any fetch", async () => {
  for (const bad of ["http://example.com/img.jpg", "ftp://example.com/img.jpg", "not a url", "https://"]) {
    const calls = installFetch({ default: { status: 404, body: {} } });
    const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE, bad);
    assert.equal(res.ok, false, bad);
    assert.equal(res.code, "invalid_media_url", bad);
    assert.equal(calls.length, 0, bad + ": no fetch at all");
  }
});

test("empty/whitespace mediaUrl behaves exactly as text-only", async () => {
  for (const empty of [undefined, "", "   "]) {
    const calls = installFetch({
      [BASE + "/posts"]: { status: 201, body: [{ postId: "cm-post-4", integration: CHANNEL }] },
      default: { status: 404, body: {} },
    });
    const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE, empty);
    assert.equal(res.ok, true);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].body, LEGACY_POST_BODY(new Date(DUE).toISOString(), MSG));
  }
});

test("scheduler forwards mediaUrl to Voholabs (photo) and omits it for text", async () => {
  const media = { id: "media-9", path: "https://pub.example.dev/img9.jpg" };
  // Photo run through the scheduler: graph leg fails fast (no page
  // vars), buffer skips (no key), Voholabs runs.
  let calls = installFetch({
    [BASE + "/upload-from-url"]: { status: 201, body: { id: media.id, path: media.path, status: "ready" } },
    [BASE + "/posts"]: { status: 201, body: [{ postId: "cm-post-5", integration: CHANNEL }] },
    default: { status: 404, body: {} },
  });
  const photo = await worker.publishViaScheduler(makeEnv(), "haya", "tech", MSG, "hash-photo", MEDIA_URL);
  assert.equal(photo.ok, true);
  assert.equal(photo.leg, "voholabs");
  const postCall = calls.find((c) => c.url === BASE + "/posts");
  assert.ok(postCall, "scheduler must reach the Voholabs post call");
  assert.equal(postCall.body.type, "schedule");
  assert.equal(postCall.body.posts[0].settings.__type, "facebook");
  assert.equal(postCall.body.posts[0].value[0].content, MSG);
  assert.deepEqual(postCall.body.posts[0].value[0].image, [media]);
  const dueMs = Date.parse(postCall.body.date);
  assert.ok(dueMs > Date.now() && dueMs < Date.now() + 10 * 60 * 1000, "due date ~5 min out");

  // Text run through the scheduler: legacy body, no upload call.
  calls = installFetch({
    [BASE + "/posts"]: { status: 201, body: [{ postId: "cm-post-6", integration: CHANNEL }] },
    default: { status: 404, body: {} },
  });
  const text = await worker.publishViaScheduler(makeEnv(), "haya", "tech", MSG, "hash-text");
  assert.equal(text.ok, true);
  assert.equal(text.leg, "voholabs");
  assert.equal(calls.filter((c) => c.url.includes("upload-from-url")).length, 0);
  assert.deepEqual(calls.find((c) => c.url === BASE + "/posts").body.posts[0].value[0].image, []);
});

test("photo success: /posts object shapes still yield a postId", async () => {
  // Regression guard for the shapes the old extraction handled
  // ({id}, {data:{id}}, {postId}); the live shape is the array above.
  // w42-F03: a 2xx with no id is now a failure, not a success with
  // postId null — the "empty array" row expects ok:false.
  for (const [name, body, expected, expectOk = true] of [
    ["object id", { id: "post-obj" }, "post-obj"],
    ["data.id", { data: { id: "post-data" } }, "post-data"],
    ["object postId", { postId: "post-plain" }, "post-plain"],
    ["array element id", [{ id: "post-arr-id", integration: CHANNEL }], "post-arr-id"],
    ["empty array", [], null, false],
  ]) {
    const calls = installFetch({
      [BASE + "/upload-from-url"]: { status: 201, body: { id: "media-1", path: "https://pub.example.dev/img.jpg", status: "ready" } },
      [BASE + "/posts"]: { status: 201, body },
      default: { status: 404, body: {} },
    });
    const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE, MEDIA_URL);
    assert.equal(res.ok, expectOk, name);
    if (expectOk) assert.equal(res.postId, expected, name);
    else assert.equal(res.status, 200, name);
    assert.equal(calls.length, 2, name);
  }
});

test("photo upload 429: retryAfter propagates, /posts never called", async () => {
  const calls = installFetch({
    [BASE + "/upload-from-url"]: { status: 429, body: { msg: "rate limited" }, headers: { "retry-after": "120" } },
    [BASE + "/posts"]: { status: 201, body: [{ postId: "must-not-happen", integration: CHANNEL }] },
    default: { status: 404, body: {} },
  });
  const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE, MEDIA_URL);
  assert.equal(res.ok, false);
  assert.equal(res.status, 429);
  assert.equal(res.retryAfter, 120);
  assert.equal(calls.length, 1, "/posts must never be called after a 429 upload");
});

test("photo /posts 429: retryAfter propagates with resetAt", async () => {
  const before = Date.now();
  const calls = installFetch({
    [BASE + "/upload-from-url"]: { status: 201, body: { id: "media-1", path: "https://pub.example.dev/img.jpg", status: "ready" } },
    [BASE + "/posts"]: { status: 429, body: { msg: "rate limited" }, headers: { "retry-after": "60" } },
    default: { status: 404, body: {} },
  });
  const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE, MEDIA_URL);
  assert.equal(res.ok, false);
  assert.equal(res.status, 429);
  assert.equal(res.retryAfter, 60);
  assert.ok(res.resetAt >= before + 60 * 1000, "resetAt must be retryAfter seconds out");
  assert.equal(calls.length, 2);
});

test("photo /posts 401: authFailed propagates", async () => {
  const calls = installFetch({
    [BASE + "/upload-from-url"]: { status: 201, body: { id: "media-1", path: "https://pub.example.dev/img.jpg", status: "ready" } },
    [BASE + "/posts"]: { status: 401, body: { msg: "Invalid API key" } },
    default: { status: 404, body: {} },
  });
  const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE, MEDIA_URL);
  assert.equal(res.ok, false);
  assert.equal(res.authFailed, true);
  assert.equal(calls.length, 2);
});

test("missing channel (news): missing_page_binding, zero fetches", async () => {
  const calls = installFetch({ default: { status: 404, body: {} } });
  const res = await worker.callVoholabs(makeEnv(), "news", MSG, DUE, MEDIA_URL);
  assert.equal(res.ok, false);
  assert.equal(res.code, "missing_page_binding");
  assert.equal(calls.length, 0, "no fetch at all without a channel binding");
});
