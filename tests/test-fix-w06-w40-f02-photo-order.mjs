// Regression test: kahwa-worker w40-F02 — the photo-first reorder must
// respect rank order inside the photo group (round-3 w06, 1 Dec 2026).
// Only the photo legs ranked ahead of the best non-photo leg
// (Activepieces, rank 4) are hoisted: Voholabs (3) still beats the
// text-only graph leg, but Shapeless (5) stays after Activepieces and
// Hermoso (9, 5 posts/month spare) fires only after the legs ranked
// ahead of it fail or skip.
// Loads the real worker.js, appends a named export for
// publishViaScheduler (same pattern as tests/test-w6w35-sched-chain.mjs),
// drives it with a stubbed global fetch + Map-backed KV. All legs are
// stubbed to fail, so the chain walks the whole order and the fetch
// order IS the leg order.
// Run: node --test tests/test-fix-w06-w40-f02-photo-order.mjs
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
  const dir = mkdtempSync(join(TMP, "w06-w40-f02-"));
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

// Every leg fails; the stub records each call in order. The first fetch
// per leg identifies its attempt: voholabs uploads first, shapeless
// downloads the media URL first, hermoso hits its media endpoint first.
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

function photoEnv(kv) {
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
  };
}

function firstIndex(calls, needle) {
  return calls.findIndex((u) => u.includes(needle));
}

test("w40-F02: photo post tries Activepieces before Shapeless and Hermoso (was photo legs first)", async () => {
  const kv = makeKv({});
  const calls = installFetch();
  const saved = console.log;
  console.log = () => {};
  let r;
  try {
    r = await worker.publishViaScheduler(photoEnv(kv), "sports", "sports", MSG, "hash-1", PHOTO);
  } finally {
    console.log = saved;
  }
  assert.equal(r.ok, false, "all stubbed legs fail, so the chain must fail: " + JSON.stringify(r));
  const voho = firstIndex(calls, "studio.voholabs.com");
  const graph = firstIndex(calls, "graph.facebook.com");
  const activepieces = firstIndex(calls, "hook.example/activepieces");
  const shapeless = firstIndex(calls, PHOTO);
  const hermoso = firstIndex(calls, "app.hermoso.ai");
  for (const [name, idx] of [["voholabs", voho], ["graph", graph], ["activepieces", activepieces], ["shapeless", shapeless], ["hermoso", hermoso]]) {
    assert.ok(idx >= 0, name + " was never attempted; calls=" + JSON.stringify(calls));
  }
  assert.ok(voho < graph, "Voholabs (best photo leg) must still beat the text-only graph leg: " + JSON.stringify(calls));
  assert.ok(activepieces < shapeless, "Shapeless must stay after Activepieces (rank 5 after rank 4): " + JSON.stringify(calls));
  assert.ok(activepieces < hermoso, "Hermoso must not jump ahead of Activepieces: " + JSON.stringify(calls));
  assert.ok(shapeless < hermoso, "Hermoso (rank 9) must come after Shapeless (rank 5): " + JSON.stringify(calls));
});

test("w40-F02 control: text-only post keeps rank order (graph first)", async () => {
  const kv = makeKv({});
  const calls = installFetch();
  const saved = console.log;
  console.log = () => {};
  let r;
  try {
    r = await worker.publishViaScheduler(photoEnv(kv), "sports", "sports", MSG, "hash-2", undefined);
  } finally {
    console.log = saved;
  }
  assert.equal(r.ok, false);
  const voho = firstIndex(calls, "studio.voholabs.com");
  const graph = firstIndex(calls, "graph.facebook.com");
  assert.ok(graph >= 0 && voho >= 0, "both legs attempted");
  assert.ok(graph < voho, "without a photo the graph leg (rank 0) stays first: " + JSON.stringify(calls));
});
