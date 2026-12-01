// Regression test: kahwa-worker w41-F01 — a Voholabs dry-run probe whose
// delete fails must persist the orphaned post id (KV) so a later run can
// delete it, and must not schedule a second test post while one is live
// (round-3 w06, 1 Dec 2026).
// Loads the real worker.js, appends a named export for vohoDryRunPhotoProbe
// (same pattern as tests/test-voho-dryrun-photo-probe.mjs), drives it
// with a stubbed fetch + stub KV. No live calls, no publishing, no keys.
// Run: node --test tests/test-fix-w06-w41-f01-voho-orphan.mjs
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
  const dir = mkdtempSync(join(TMP, "w06-w41-f01-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { vohoDryRunPhotoProbe };\n");
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();
const IMAGE = "https://cdn.example.invalid/test-1024x648.jpg";

function makeEnv() {
  const kv = new Map();
  const puts = [];
  return {
    env: {
      VOHO_API_BASE: "https://studio.voholabs.com/api/public/v1",
      VOHO_API_KEY: "test-key",
      VOHO_CHANNEL_ID_HAYA: "chan-haya",
      VOHO_TEST_ENABLED: "true",
      KAHWA_STATE: {
        get: async (k) => kv.get(k) ?? null,
        put: async (k, v, opts) => { kv.set(k, v); puts.push({ k, v, opts }); },
        delete: async (k) => { kv.delete(k); },
      },
    },
    kv,
    puts,
  };
}

const jsonRes = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => null },
  json: async () => body,
});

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

test("w41-F01: failed delete persists the orphan id and sets no marker", async () => {
  const { env, kv, puts } = makeEnv();
  let posts = 0;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith("/upload-from-url")) return jsonRes(201, { id: "media-1", path: "/m/media-1.jpg", status: "ready" });
    if (u.endsWith("/posts") && (opts.method || "GET") === "POST") { posts++; return jsonRes(201, [{ postId: "probe-post-123" }]); }
    if (u.includes("/posts/probe-post-123") && opts.method === "DELETE") return jsonRes(500, {});
    return jsonRes(404, {});
  };
  const lines = await runProbe(env, "haya", IMAGE);
  assert.equal(posts, 1, "one test post scheduled");
  assert.equal(kv.get("kahwa:voho_probe_done"), undefined, "marker must stay unset after a failed delete");
  assert.ok(puts.some((p) => String(p.v).includes("probe-post-123")),
    "orphan post id must be persisted in KV (was persisted nowhere): " + JSON.stringify(puts));
  assert.ok(lines.some((l) => l.includes("voho_probe_orphan") && l.includes("probe-post-123")),
    "failed delete must log voho_probe_orphan with the post id: " + lines.join(" | ").slice(0, 300));
});

test("w41-F01: next run deletes the orphan instead of scheduling a second post", async () => {
  const { env, kv } = makeEnv();
  let posts = 0;
  let deletes = 0;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith("/upload-from-url")) return jsonRes(201, { id: "media-1", path: "/m/media-1.jpg", status: "ready" });
    if (u.endsWith("/posts") && (opts.method || "GET") === "POST") { posts++; return jsonRes(201, [{ postId: "probe-post-123" }]); }
    if (u.includes("/posts/probe-post-123") && opts.method === "DELETE") {
      deletes++;
      return deletes === 1 ? jsonRes(500, {}) : jsonRes(200, { id: "probe-post-123" });
    }
    return jsonRes(404, {});
  };
  await runProbe(env, "haya", IMAGE); // run 1: delete fails, orphan persisted
  assert.equal(kv.get("kahwa:voho_probe_done"), undefined);
  await runProbe(env, "haya", IMAGE); // run 2: orphan retry, no new post
  assert.equal(posts, 1, "second run must NOT schedule another test post (was 2)");
  assert.equal(deletes, 2, "second run must retry the orphan delete");
  assert.equal(kv.get("kahwa:voho_probe_done"), "1", "orphan deleted -> probe is done, marker set");
  assert.equal(kv.get("kahwa:voho_probe_orphan"), undefined, "orphan key cleared after the retry delete");
});

test("w41-F01 control: successful delete still sets the marker with one put", async () => {
  const { env, kv, puts } = makeEnv();
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith("/upload-from-url")) return jsonRes(201, { id: "media-1", path: "/m/media-1.jpg", status: "ready" });
    if (u.endsWith("/posts") && (opts.method || "GET") === "POST") return jsonRes(201, [{ postId: "post-abc" }]);
    if (u.includes("/posts/post-abc") && opts.method === "DELETE") return jsonRes(200, { id: "post-abc" });
    return jsonRes(404, {});
  };
  await runProbe(env, "haya", IMAGE);
  assert.equal(kv.get("kahwa:voho_probe_done"), "1");
  assert.equal(puts.length, 1, "only the marker put, no orphan put: " + JSON.stringify(puts));
});
