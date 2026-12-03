// Regression tests: kahwa-worker round-9 RV-025 + RV-028 (Voholabs probe).
// RV-025: the orphan-key TTL was exactly the 180-day probe horizon (zero
// margin); it is now 200 days (20 days of margin, still under the KV
// 365-day max). RV-028: the probe message was one fixed string; it now
// carries a per-run epoch-ms token so no real post can carry the same text.
// Loads the real worker.js, appends a named export for vohoDryRunPhotoProbe
// (same pattern as tests/test-voho-dryrun-photo-probe.mjs), drives it with
// a stubbed fetch + stub KV. No live calls, no publishing, no keys.
// Run: node --test tests/test-fix-r9-rv025-rv028-voho-probe.mjs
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
  const dir = mkdtempSync(join(TMP, "r9-rv025-rv028-"));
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

// The probe message travels as posts[0].value[0].content in the
// POST /posts body (photo path sends the plain message).
function probeMessageFrom(calls) {
  const post = calls.find((c) => c.url.endsWith("/posts") && c.method === "POST");
  assert.ok(post, "probe must POST /posts");
  const body = JSON.parse(post.body);
  return body.posts[0].value[0].content;
}

test("RV-025: orphan key TTL is 200 days — margin over the 180-day horizon, under the 365-day KV max", async () => {
  const { env, puts } = makeEnv();
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith("/upload-from-url")) return jsonRes(201, { id: "media-1", path: "/m/media-1.jpg", status: "ready" });
    if (u.endsWith("/posts") && (opts.method || "GET") === "POST") return jsonRes(201, [{ postId: "probe-post-123" }]);
    if (u.includes("/posts/probe-post-123") && opts.method === "DELETE") return jsonRes(500, {});
    return jsonRes(404, {});
  };
  await runProbe(env, "haya", IMAGE);
  const orphan = puts.find((p) => p.k === "kahwa:voho_probe_orphan");
  assert.ok(orphan, "orphan put must exist: " + JSON.stringify(puts));
  const ttl = orphan.opts?.expirationTtl;
  assert.equal(ttl, 200 * 24 * 3600, `orphan TTL must be 200 days in seconds, got ${ttl}`);
  assert.ok(ttl > 180 * 24 * 3600, "TTL must exceed the 180-day probe horizon");
  assert.ok(ttl < 365 * 24 * 3600, "TTL must stay under the KV 365-day max");
});

test("RV-028: probe message carries a per-run token no real post would carry", async () => {
  const { env } = makeEnv();
  const bodies = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith("/upload-from-url")) return jsonRes(201, { id: "media-1", path: "/m/media-1.jpg", status: "ready" });
    if (u.endsWith("/posts") && (opts.method || "GET") === "POST") {
      bodies.push(String(opts.body || ""));
      return jsonRes(201, [{ postId: "post-abc" }]);
    }
    if (u.includes("/posts/post-abc") && opts.method === "DELETE") return jsonRes(200, { id: "post-abc" });
    return jsonRes(404, {});
  };
  await runProbe(env, "haya", IMAGE);
  const calls = bodies.map((body) => ({ url: "https://x/posts", method: "POST", body }));
  const msg = probeMessageFrom(calls);
  assert.ok(msg.startsWith("[TEST — Kahwa] photo probe (dry-run, to be deleted) #"),
    `message must keep the probe prefix plus a token, got ${JSON.stringify(msg)}`);
  const token = msg.split("#").pop();
  assert.match(token, /^\d{13}$/, `token must be epoch-ms, got ${JSON.stringify(token)}`);
  assert.ok(Math.abs(Number(token) - Date.now()) < 60_000, "token must be the current run's time");
});

test("RV-028: two probe runs produce different messages", async () => {
  const messages = [];
  for (let i = 0; i < 2; i++) {
    const { env } = makeEnv();
    globalThis.fetch = async (url, opts = {}) => {
      const u = String(url);
      if (u.endsWith("/upload-from-url")) return jsonRes(201, { id: "media-1", path: "/m/media-1.jpg", status: "ready" });
      if (u.endsWith("/posts") && (opts.method || "GET") === "POST") {
        messages.push(JSON.parse(String(opts.body)).posts[0].value[0].content);
        return jsonRes(201, [{ postId: "post-abc" }]);
      }
      if (u.includes("/posts/post-abc") && opts.method === "DELETE") return jsonRes(200, { id: "post-abc" });
      return jsonRes(404, {});
    };
    await runProbe(env, "haya", IMAGE);
    await new Promise((r) => setTimeout(r, 2));
  }
  assert.equal(messages.length, 2);
  assert.notEqual(messages[0], messages[1], "per-run tokens must differ: " + JSON.stringify(messages));
});
