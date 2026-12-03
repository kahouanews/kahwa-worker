// Regression test: kahwa-worker W3-F04 — a photo post must never
// silently downgrade to text via the graph leg when Voholabs skips.
// Loads the real worker.js, appends a named export for
// publishViaScheduler (same pattern as
// tests/test-fix-w06-w40-f02-photo-order.mjs), drives it with a
// stubbed global fetch + Map-backed KV. Offline; nothing publishes.
// Run: node --test tests/test-fix-w3-f04-photo-partition-2026-12-03.mjs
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
  const dir = mkdtempSync(join(TMP, "w3-f04-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { publishViaScheduler };\n");
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();

const MSG = "اختبار — نص تجريبي";
const PHOTO = "https://example.invalid/photo.jpg";

function makeKv(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    binding: {
      get: async (k) => (store.has(k) ? store.get(k) : null),
      put: async (k, v) => { store.set(k, v); },
      delete: async (k) => { store.delete(k); },
    },
  };
}

// Every fetch fails (500) unless a test overrides it. The stub records
// each call URL in order. The photo URL itself answers 200 (a real
// image origin) so a media download succeeds; everything else 500s.
function installFetch() {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    calls.push(u);
    const res = (status, body) => ({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: () => null },
      json: async () => body,
      text: async () => JSON.stringify(body),
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    });
    if (u === PHOTO) return res(200, {});
    if (u.includes("upload-from-url")) return res(201, { id: "media-1", path: "/m/media-1.jpg", status: "ready" });
    return res(500, { error: "boom" });
  };
  return calls;
}

function photoEnv(kv, extra = {}) {
  return {
    KAHWA_STATE: kv.binding,
    FB_PAGE_ID_SPORTS: "123",
    FB_PAGE_TOKEN_SPORTS: "tok",
    VOHO_TEST_ENABLED: "true",
    VOHO_API_BASE: "https://studio.voholabs.com/api/public/v1",
    VOHO_API_KEY: "test-key",
    VOHO_CHANNEL_ID_SPORTS: "chan-sports",
    SHAPELESS_TEST_ENABLED: "true",
    SHAPELESS_KEY: "test-key",
    SHAPELESS_CONN_SPORTS: "conn-sports",
    HERMOSO_TEST_ENABLED: "true",
    HERMOSO_KEY: "test-key",
    ACTIVEPIECES_WEBHOOK_URL: "https://hook.example/activepieces",
    ...extra,
  };
}

// Capture console.log lines (the worker's log() writes JSON lines).
async function captureLogs(fn) {
  const lines = [];
  const saved = console.log;
  console.log = (...a) => { lines.push(a.join(" ")); };
  try {
    const r = await fn();
    return { r, lines };
  } finally {
    console.log = saved;
  }
}

function logEvents(lines) {
  return lines.map((l) => {
    try { return JSON.parse(l).event; } catch { return null; }
  }).filter(Boolean);
}

function firstIndex(calls, needle) {
  return calls.findIndex((u) => u.includes(needle));
}

// --- Commit 1: tripwire (observability-only) -------------------------

test("W3-F04 tripwire: hasMedia while TEXT_ONLY=true logs PHOTO_TEXT_ONLY_TRIPWIRE", async () => {
  const kv = makeKv({});
  const calls = installFetch();
  const { r, lines } = await captureLogs(() =>
    worker.publishViaScheduler(photoEnv(kv, { TEXT_ONLY: "true" }), "sports", "sports", MSG, "hash-trip-1", PHOTO));
  assert.equal(r.ok, false, "all stubbed legs fail: " + JSON.stringify(r));
  assert.ok(logEvents(lines).includes("PHOTO_TEXT_ONLY_TRIPWIRE"),
    "tripwire must fire on a photo post under TEXT_ONLY; events=" + JSON.stringify(logEvents(lines)));
  // The media URL itself is never logged (it may carry signed params).
  assert.ok(!lines.join("\n").includes(PHOTO), "mediaUrl must never appear in logs");
  void calls;
});

test("W3-F04 tripwire control: text post under TEXT_ONLY does not fire it", async () => {
  const kv = makeKv({});
  installFetch();
  const { lines } = await captureLogs(() =>
    worker.publishViaScheduler(photoEnv(kv, { TEXT_ONLY: "true" }), "sports", "sports", MSG, "hash-trip-2", undefined));
  assert.ok(!logEvents(lines).includes("PHOTO_TEXT_ONLY_TRIPWIRE"),
    "no media, no tripwire; events=" + JSON.stringify(logEvents(lines)));
});

test("W3-F04 tripwire control: photo post with TEXT_ONLY off does not fire it", async () => {
  const kv = makeKv({});
  installFetch();
  const { lines } = await captureLogs(() =>
    worker.publishViaScheduler(photoEnv(kv, { TEXT_ONLY: "false" }), "sports", "sports", MSG, "hash-trip-3", PHOTO));
  assert.ok(!logEvents(lines).includes("PHOTO_TEXT_ONLY_TRIPWIRE"),
    "photos on, no tripwire; events=" + JSON.stringify(logEvents(lines)));
});
