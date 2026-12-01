// Regression test: kahwa-worker w41-F02 — the Voholabs probe date must be
// computed (now + 180 days), not the hardcoded 2027-06-01, which becomes
// a past date after that day (round-3 w06, 1 Dec 2026).
// The probe is run twice with Date.now stubbed 18 months apart; the
// scheduled `date` in the POST /posts body must move with now. On the
// pristine code both runs schedule for the same fixed 2027-06-01.
// Loads the real worker.js, appends a named export for vohoDryRunPhotoProbe
// (same pattern as tests/test-voho-dryrun-photo-probe.mjs).
// Run: node --test tests/test-fix-w06-w41-f02-probe-date.mjs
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
  const dir = mkdtempSync(join(TMP, "w06-w41-f02-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { vohoDryRunPhotoProbe };\n");
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();
const IMAGE = "https://cdn.example.invalid/test-1024x648.jpg";
const DAY = 24 * 3600 * 1000;

function makeEnv() {
  const kv = new Map();
  return {
    VOHO_API_BASE: "https://studio.voholabs.com/api/public/v1",
    VOHO_API_KEY: "test-key",
    VOHO_CHANNEL_ID_HAYA: "chan-haya",
    VOHO_TEST_ENABLED: "true",
    KAHWA_STATE: {
      get: async (k) => kv.get(k) ?? null,
      put: async (k, v) => { kv.set(k, v); },
      delete: async (k) => { kv.delete(k); },
    },
  };
}

const jsonRes = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => null },
  json: async () => body,
});

// Run the probe once with Date.now() stubbed; return the `date` the
// probe scheduled for (from the POST /posts body).
async function probeDateAt(nowMs) {
  const realNow = Date.now;
  Date.now = () => nowMs;
  const saved = console.log;
  console.log = () => {};
  let date = null;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith("/upload-from-url")) return jsonRes(201, { id: "media-1", path: "/m/media-1.jpg", status: "ready" });
    if (u.endsWith("/posts") && (opts.method || "GET") === "POST") {
      date = JSON.parse(String(opts.body || "{}")).date || null;
      return jsonRes(201, [{ postId: "post-abc" }]);
    }
    if (u.includes("/posts/post-abc") && opts.method === "DELETE") return jsonRes(200, { id: "post-abc" });
    return jsonRes(404, {});
  };
  try {
    await worker.vohoDryRunPhotoProbe(makeEnv(), "haya", IMAGE);
  } finally {
    console.log = saved;
    Date.now = realNow;
  }
  return date;
}

test("w41-F02: probe date is now + ~180 days and moves with now (was fixed 2027-06-01)", async () => {
  const now1 = Date.parse("2026-12-01T00:00:00Z");
  const now2 = Date.parse("2028-06-01T00:00:00Z");
  const d1 = await probeDateAt(now1);
  const d2 = await probeDateAt(now2);
  assert.ok(d1, "first run must schedule a post");
  assert.ok(d2, "second run must schedule a post");
  const t1 = Date.parse(d1);
  const t2 = Date.parse(d2);
  assert.ok(t1 > now1 + 179 * DAY && t1 < now1 + 181 * DAY,
    "first probe date must be ~180 days out: " + d1);
  assert.ok(t2 > now2 + 179 * DAY && t2 < now2 + 181 * DAY,
    "second probe date must be ~180 days out (was the fixed 2027-06-01, in the past by then): " + d2);
  assert.equal(t2 - t1, now2 - now1, "probe date must move with now, not stay constant");
});
