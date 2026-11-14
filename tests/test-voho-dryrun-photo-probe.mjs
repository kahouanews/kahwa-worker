// Dry-run photo probe tests (branch fix/voho-dryrun-photo-probe).
//
// Loads the real (patched) worker.js, appends named exports, and drives
// vohoDryRunPhotoProbe with a stubbed fetch + stub KV. No live calls,
// no publishing, no keys.
//
// Run:  node --test tests/test-voho-dryrun-photo-probe.mjs
// (also run the sibling suites against the same patched file:
//  WORKER_SRC=./worker.js node --test tests/test-voho-photo.mjs
//  WORKER_SRC=./worker.js node --test tests/test-feed-images.mjs)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";

function loadWorker() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "vohoprobe-test-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { vohoDryRunPhotoProbe, vohoDeletePost, callVoholabs };\n");
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();

// Run the probe with console.log captured (worker log() -> console.log
// JSON). Restores console.log immediately after, so the test runner's
// own output is untouched. Returns the captured lines.
async function runProbe(env, page, image) {
  const saved = console.log;
  const lines = [];
  console.log = (...a) => { lines.push(a.join(" ")); };
  try {
    await worker.vohoDryRunPhotoProbe(env, page, image);
  } finally {
    console.log = saved;
  }
  return lines;
}

function events(lines, name) {
  return lines
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter((o) => o && o.event === name);
}

// Stub env with an in-memory KV.
function makeEnv(kvSeed = {}) {
  const kv = new Map(Object.entries(kvSeed));
  const puts = [];
  return {
    env: {
      VOHO_API_BASE: "https://studio.voholabs.com/api/public/v1",
      VOHO_API_KEY: "test-key",
      VOHO_CHANNEL_ID_HAYA: "cmw73lbhw054eroivq6270uw0",
      VOHO_TEST_ENABLED: "true",
      KAHWA_STATE: {
        get: async (k) => kv.get(k) ?? null,
        put: async (k, v, opts) => {
          kv.set(k, v);
          puts.push({ k, v, opts });
        },
      },
    },
    kv,
    puts,
  };
}

// Stub fetch: route by method+path, record calls.
function installFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || "GET" });
    return handler(String(url), opts);
  };
  return calls;
}

const jsonRes = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => null },
  json: async () => body,
});

const IMAGE = "https://cdn.arstechnica.net/wp-content/uploads/2026/11/test-1024x648.jpg";

test("probe success: upload + schedule + delete, marker set", async () => {
  const { env, kv, puts } = makeEnv();
  const calls = installFetch((url, opts) => {
    if (url.endsWith("/upload-from-url"))
      return jsonRes(201, { id: "media-1", path: "/m/media-1.jpg", status: "ready" });
    // Live /posts response shape: an ARRAY [{postId, integration}]
    // (9-step test 2026-11-14 ~00:15 CET, step 5) — NOT {id}.
    if (url.endsWith("/posts") && (opts.method || "GET") === "POST")
      return jsonRes(201, [{ postId: "post-abc", integration: "cmw73lbhw054eroivq6270uw0" }]);
    if (url.includes("/posts/post-abc") && opts.method === "DELETE")
      return jsonRes(200, { id: "post-abc", group: "g1" });
    return jsonRes(404, {});
  });
  const lines = await runProbe(env, "haya", IMAGE);
  const probe = events(lines, "voho_photo_probe");
  assert.equal(probe.length, 1);
  assert.equal(probe[0].postId, "post-abc");
  assert.equal(probe[0].deleted, true);
  assert.equal(probe[0].deleteStatus, 200);
  assert.equal(kv.get("kahwa:voho_probe_done"), "1");
  assert.equal(puts.length, 1);
  // The image URL is never logged.
  assert.equal(
    lines.some((l) => l.includes("arstechnica")),
    false,
  );
  // Exactly 3 API calls: upload, schedule, delete.
  assert.equal(calls.length, 3);
});

test("probe upload failure: failed event, no schedule/delete, no marker", async () => {
  const { env, kv } = makeEnv();
  const calls = installFetch((url) => {
    if (url.endsWith("/upload-from-url")) return jsonRes(500, {});
    return jsonRes(404, {});
  });
  const lines = await runProbe(env, "haya", IMAGE);
  const failed = events(lines, "voho_photo_probe_failed");
  assert.equal(failed.length, 1);
  assert.equal(failed[0].status, 500);
  assert.equal(events(lines, "voho_photo_probe").length, 0);
  assert.equal(kv.get("kahwa:voho_probe_done"), undefined);
  assert.equal(calls.length, 1); // upload only
});

test("probe with marker set: no API calls, no logs", async () => {
  const { env } = makeEnv({ "kahwa:voho_probe_done": "1" });
  const calls = installFetch(() => jsonRes(200, {}));
  const lines = await runProbe(env, "haya", IMAGE);
  assert.equal(calls.length, 0);
  assert.equal(lines.length, 0);
});

test("probe with no channel (news): skip event, no API calls", async () => {
  const { env } = makeEnv();
  const calls = installFetch(() => jsonRes(200, {}));
  const lines = await runProbe(env, "news", IMAGE);
  const skip = events(lines, "voho_photo_probe_skip");
  assert.equal(skip.length, 1);
  assert.equal(calls.length, 0);
});

test("probe with no postId: failed event, no delete, no marker", async () => {
  const { env, kv } = makeEnv();
  const calls = installFetch((url) => {
    if (url.endsWith("/upload-from-url"))
      return jsonRes(201, { id: "media-1", path: "/m/media-1.jpg", status: "ready" });
    if (url.endsWith("/posts")) return jsonRes(201, {}); // no id
    return jsonRes(404, {});
  });
  const lines = await runProbe(env, "haya", IMAGE);
  const failed = events(lines, "voho_photo_probe_failed");
  assert.equal(failed.length, 1);
  assert.equal(failed[0].code, "no_post_id");
  assert.equal(
    calls.filter((c) => c.method === "DELETE").length,
    0,
  );
  assert.equal(kv.get("kahwa:voho_probe_done"), undefined);
});

test("probe success with object {id} shape still works", async () => {
  // Regression guard: the old mock shape must keep working too.
  const { env, kv, puts } = makeEnv();
  const calls = installFetch((url, opts) => {
    if (url.endsWith("/upload-from-url"))
      return jsonRes(201, { id: "media-1", path: "/m/media-1.jpg", status: "ready" });
    if (url.endsWith("/posts") && (opts.method || "GET") === "POST")
      return jsonRes(201, { id: "post-xyz" });
    if (url.includes("/posts/post-xyz") && opts.method === "DELETE")
      return jsonRes(200, { id: "post-xyz", group: "g1" });
    return jsonRes(404, {});
  });
  const lines = await runProbe(env, "haya", IMAGE);
  const probe = events(lines, "voho_photo_probe");
  assert.equal(probe.length, 1);
  assert.equal(probe[0].postId, "post-xyz");
  assert.equal(probe[0].deleted, true);
  assert.equal(kv.get("kahwa:voho_probe_done"), "1");
  assert.equal(puts.length, 1);
  assert.equal(calls.length, 3);
});
