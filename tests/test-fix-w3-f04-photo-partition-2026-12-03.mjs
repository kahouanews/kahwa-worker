// Regression test: kahwa-worker W3-F04 — a photo post must never
// silently downgrade to text via the graph leg when Voholabs skips.
// Loads the real worker.js, appends a named export for
// publishViaScheduler (same pattern as
// tests/test-fix-w06-w40-f02-photo-order.mjs), drives it with a
// stubbed global fetch + Map-backed KV. Offline; nothing publishes.
// postPickedItem / runSlot / the pure photo helpers / the default
// export are imported directly (they are exported from worker.js).
// Run: node --test tests/test-fix-w3-f04-photo-partition-2026-12-03.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import workerDefault, {
  postPickedItem, runSlot, schedulerLegs,
  normalisePhotoMediaUrl, photoLegMedia, photoLegVerdict,
  decidePhotoOutcome, photoIdempotencyKey, publishIdempotencyKey,
  PHOTO_MAX_ATTEMPTS, PHOTO_FRESHNESS_MS,
} from "../worker.js";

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
const SLOT_KEY = "slot:sports:2026-12-03:1";
const HAYA_SLOT_KEY = "slot:haya:2026-12-03:1";

// Haya slot draft + pick (copied from
// test-runburst-endwrites-2026-12-01.mjs — proven to pass the Haya
// slot gates). pubDate 10 min ago (slot max age 240 min).
const SLOT_LLM_TEXT = "سامسونغ تعلن عن هاتف جديد ببطارية قوية\n\nأعلنت شركة سامسونغ عن هاتف جديد يتميز ببطارية تدوم طويلا وتصميم حديث وكاميرا متطورة، وقالت الشركة إن الهاتف سيتوفر في الأسواق خلال الفترة المقبلة بمواصفات تناسب المستخدمين.";
function hayaPicked() {
  return {
    hash: "hash-haya1",
    title: "شركة سامسونغ تعلن عن هاتف جديد ببطارية 5000 مللي أمبير",
    description: "أعلنت شركة سامسونغ عن هاتف ذكي جديد يتميز ببطارية 5000 مللي أمبير وشاشة كبيرة وكاميرا متطورة، وسيتوفر الهاتف في الأسواق خلال الفترة المقبلة.",
    link: "https://example.test/haya1",
    guid: "guid-haya1",
    pubDate: new Date(Date.now() - 10 * 60000).toUTCString(),
    image: PHOTO,
    imageWidth: 1000,
    imageHeight: 600,
    corroborated: false,
  };
}

function makeKv(initial = {}, order) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    binding: {
      get: async (k, type) => {
        if (!store.has(k)) return null;
        const v = store.get(k);
        return type === "json" ? JSON.parse(v) : v;
      },
      put: async (k, v) => {
        store.set(k, String(v));
        if (order) order.push({ op: "kv-put", key: k });
      },
      delete: async (k) => { store.delete(k); },
    },
  };
}

function res(status, body, contentType) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n) => (String(n).toLowerCase() === "content-type" ? (contentType || null) : null) },
    json: async () => body,
    text: async () => JSON.stringify(body),
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  };
}

const chain = (...fns) => (u, opts) => {
  for (const f of fns) {
    const r = f(u, opts);
    if (r) return r;
  }
  return null;
};
const geminiOk = (u) => (u.includes("generativelanguage.googleapis.com")
  ? res(200, { candidates: [{ content: { parts: [{ text: SLOT_LLM_TEXT }] } }] }, "application/json") : null);
const graphOk = (u) => (u.includes("graph.facebook.com") ? res(200, { id: "111_222" }, "application/json") : null);
const shapelessOk = (u) => {
  if (u.includes("/studio/attachments/")) return res(200, { attachment: { mediaKey: "mk-1" } }, "application/json");
  if (u.includes("shapelessai.com/api/posts")) return res(200, { id: "shap-1" }, "application/json");
  return null;
};
const shapelessUploadOk = (u) => (u.includes("/studio/attachments/")
  ? res(200, { attachment: { mediaKey: "mk-1" } }, "application/json") : null);
const shapelessCreate500 = (u) => (u.includes("shapelessai.com/api/posts")
  ? res(500, { error: "boom" }, "application/json") : null);
const shapelessMedia404 = (u) => (u === PHOTO ? res(404, { error: "not found" }, "text/html") : null);
const hermosoOk = (u) => {
  if (u.includes("app.hermoso.ai/v1/media?")) return res(200, { url: "https://hermoso.example/m/1" }, "application/json");
  if (u.includes("app.hermoso.ai/v1/posts")) return res(200, { id: "her-1" }, "application/json");
  return null;
};
const hermosoMedia500 = (u) => (u.includes("app.hermoso.ai/v1/media?")
  ? res(500, { error: "boom" }, "application/json") : null);
const voholabsPostsOk = (u) => (u.includes("studio.voholabs.com") && u.endsWith("/posts")
  ? res(201, [{ postId: "voho-1" }], "application/json") : null);
const abortOnPhoto = (u) => {
  if (u === PHOTO) throw Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
  return null;
};

// Default stub: the photo URL answers 200 (a real image origin),
// Voholabs upload answers 201 ready, everything else 500s. A
// per-test handler runs first and may answer or throw.
function installFetch(order, handler) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    calls.push(u);
    if (order) order.push({ op: "fetch", url: u });
    if (handler) {
      const r = handler(u, opts);
      if (r) return r;
    }
    if (u === PHOTO) return res(200, {}, "image/jpeg");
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

function slotEnv(kv, extra = {}) {
  return {
    KAHWA_STATE: kv.binding,
    PUBLISHING_ENABLED: "true",
    DRY_RUN: "false",
    TEXT_ONLY: "false",
    HAYA_POST_ENABLED: "true",
    GEMINI_API_KEY: "test-key",
    FB_PAGE_ID_TECH: "1001",
    FB_PAGE_TOKEN_TECH: "tok-tech",
    FB_PAGE_ID_SPORTS: "1002",
    FB_PAGE_TOKEN_SPORTS: "tok-sports",
    VOHO_TEST_ENABLED: "true",
    VOHO_API_BASE: "https://studio.voholabs.com/api/public/v1",
    VOHO_API_KEY: "test-key",
    SHAPELESS_TEST_ENABLED: "true",
    SHAPELESS_KEY: "test-key",
    HERMOSO_TEST_ENABLED: "true",
    HERMOSO_KEY: "test-key",
    BRIGHTBEAN_ENABLED: "true",
    BRIGHTBEAN_API_KEY: "test-key",
    BRIGHTBEAN_CHANNEL_ID: "chan-bb",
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

function logFields(lines, event) {
  for (const l of lines) {
    try {
      const j = JSON.parse(l);
      if (j.event === event) return j;
    } catch { /* not JSON */ }
  }
  return null;
}

function firstIndex(calls, needle) {
  return calls.findIndex((u) => u.includes(needle));
}

function hasFetch(calls, needle) {
  return calls.some((u) => u.includes(needle));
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

// --- Commit 2: the partition ----------------------------------------

test("W3-F04 scenario: Voholabs skipped (no channel), Shapeless healthy -> Shapeless posts the photo, graph never called", async () => {
  const kv = makeKv({});
  const calls = installFetch(null, chain(shapelessOk, hermosoOk));
  const env = photoEnv(kv);
  delete env.VOHO_CHANNEL_ID_SPORTS; // the finding's exact scenario
  const { r, lines } = await captureLogs(() =>
    worker.publishViaScheduler(env, "sports", "sports", MSG, "hash-1", PHOTO, { slotKey: SLOT_KEY }));
  assert.equal(r.ok, true, "Shapeless must seal the slot: " + JSON.stringify(r));
  assert.equal(r.leg, "shapeless");
  assert.equal(r.photoOutcome.decision, "posted_with_media");
  assert.equal(r.photoOutcome.legsTried[0].leg, "voholabs");
  assert.equal(r.photoOutcome.legsTried[0].verdict, "skipped_config");
  assert.equal(r.photoOutcome.legsTried[0].reason, "no_channel");
  assert.ok(!hasFetch(calls, "graph.facebook.com"), "graph-api must never be consulted for a photo post: " + JSON.stringify(calls));
  assert.ok(!hasFetch(calls, "studio.voholabs.com"), "Voholabs has no channel, so it must not be called");
  assert.ok(!hasFetch(calls, "app.hermoso.ai"), "first photo success seals the slot — Hermoso must not run");
  assert.ok(!hasFetch(calls, "hook.example"), "no text webhook may run for a photo post");
  assert.ok(hasFetch(calls, PHOTO), "Shapeless must download the photo");
  assert.ok(logEvents(lines).includes("PHOTO_DISPATCH"), "PHOTO_DISPATCH must fire");
  assert.ok(logEvents(lines).includes("TEXTLEG_SUPPRESSED"), "TEXTLEG_SUPPRESSED must fire");
  assert.ok(logEvents(lines).includes("photo_published"), "photo_published counter must fire");
  const dispatch = logFields(lines, "PHOTO_DISPATCH");
  assert.deepEqual(dispatch.photoLegs, ["voholabs", "shapeless", "hermoso", "brightbean"]);
  assert.equal(dispatch.textLegsExcluded, 14);
  // Idempotency key recorded: a prior attempt's remote post id.
  const idemKey = [...kv.store.keys()].find((k) => k.startsWith("photo:idem:"));
  assert.ok(idemKey, "idem key must be written on photo success");
  assert.equal(JSON.parse(kv.store.get(idemKey)).postId, "shap-1");
});

test("W3-F04 rank order: healthy Voholabs wins first, Shapeless never attempted", async () => {
  const kv = makeKv({});
  const calls = installFetch(null, chain(voholabsPostsOk, shapelessOk));
  const { r } = await captureLogs(() =>
    worker.publishViaScheduler(photoEnv(kv), "sports", "sports", MSG, "hash-voho-1", PHOTO, { slotKey: SLOT_KEY }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.leg, "voholabs");
  assert.ok(!hasFetch(calls, "shapelessai.com"), "Shapeless must not run after a Voholabs success");
  assert.ok(!hasFetch(calls, "graph.facebook.com"), "graph must never run for a photo post");
});

test("W3-F04 exhaustion: all photo legs skip/fail -> no text leg, hold attempt=1; after 3 ticks -> failed_photo, no text post", async () => {
  const kv = makeKv({});
  const order = [];
  const calls = installFetch(order, chain(shapelessUploadOk, shapelessCreate500, hermosoMedia500));
  const env = photoEnv(kv);
  delete env.VOHO_CHANNEL_ID_SPORTS; // Voholabs skips (no_channel)
  // BrightBean is unconfigured here (flag off) -> skips (flag_off).
  const firstAt = Date.now();
  const outcomes = [];
  for (let tick = 1; tick <= 3; tick++) {
    const { r, lines } = await captureLogs(() =>
      worker.publishViaScheduler(env, "sports", "sports", MSG, "hash-ex-1", PHOTO,
        { slotKey: SLOT_KEY, photoAttempt: tick, photoFirstAttemptAt: firstAt }));
    outcomes.push({ r, lines });
  }
  for (let tick = 1; tick <= 3; tick++) {
    const { r, lines } = outcomes[tick - 1];
    assert.equal(r.ok, false, "tick " + tick + " must not post: " + JSON.stringify(r));
    assert.ok(logEvents(lines).includes("PHOTO_PUBLISH_EXHAUSTED"), "tick " + tick + ": PHOTO_PUBLISH_EXHAUSTED must fire");
    assert.equal(r.photoOutcome.mediaUrl, PHOTO, "tick " + tick + ": outcome must carry the mediaUrl");
    assert.equal(r.photoOutcome.attempts, tick, "tick " + tick + ": attempts must count the ticks");
    if (tick < 3) {
      assert.equal(r.photoOutcome.state, "held_photo_pending", "tick " + tick + ": must hold: " + JSON.stringify(r.photoOutcome));
      assert.equal(r.photoOutcome.decision, null, "hold carries no terminal decision");
    } else {
      assert.equal(r.photoOutcome.state, "failed_photo", "tick 3: must go terminal: " + JSON.stringify(r.photoOutcome));
      assert.equal(r.photoOutcome.decision, "photo_undeliverable", "tick 3: budget exhausted");
      assert.ok(logEvents(lines).includes("failed_photo"), "tick 3: terminal failed_photo line must fire");
    }
  }
  const exhausted = logFields(outcomes[0].lines, "PHOTO_PUBLISH_EXHAUSTED");
  assert.deepEqual(exhausted.verdicts, {
    voholabs: "skipped_config:no_channel",
    shapeless: "fail_transient:http_500",
    hermoso: "fail_transient:media_upload_failed",
    brightbean: "skipped_config:flag_off",
  }, "per-leg verdict map must name every photo leg");
  assert.ok(!hasFetch(calls, "graph.facebook.com"), "graph-api must never run across all 3 ticks");
  assert.ok(!hasFetch(calls, "api.buffer.com"), "Buffer must never run across all 3 ticks");
  assert.ok(!hasFetch(calls, "hook.example"), "no webhook may run across all 3 ticks");
  void order;
});

test("W3-F04 downgrade: flag on -> text posts once, done_text_downgraded with droppedMediaUrl; flag off -> never fires", async () => {
  const order = [];
  const kv = makeKv({}, order);
  const calls = installFetch(order, chain(graphOk, shapelessCreate500, hermosoMedia500));
  const env = photoEnv(kv);
  delete env.VOHO_CHANNEL_ID_SPORTS;
  delete env.BRIGHTBEAN_API_KEY;
  const { r, lines } = await captureLogs(() =>
    worker.publishViaScheduler(env, "sports", "sports", MSG, "hash-dg-1", PHOTO,
      { slotKey: SLOT_KEY, allowTextDowngrade: true, caller: "desk-test" }));
  assert.equal(r.ok, true, "downgrade must post the text: " + JSON.stringify(r));
  assert.equal(r.leg, "graph-api");
  assert.equal(r.photoOutcome.decision, "done_text_downgraded");
  assert.equal(r.photoOutcome.droppedMediaUrl, PHOTO);
  assert.equal(r.photoOutcome.remotePostId, "111_222");
  assert.equal(r.photoOutcome.caller, "desk-test");
  assert.equal(calls.filter((u) => u.includes("graph.facebook.com")).length, 1, "text must post exactly once");
  assert.ok(logEvents(lines).includes("done_text_downgraded"), "done_text_downgraded counter must fire");
  // The downgrade record is written BEFORE the text attempt.
  const dgKey = [...kv.store.keys()].find((k) => k.startsWith("photo:downgraded:"));
  assert.ok(dgKey, "downgrade record must exist");
  assert.equal(JSON.parse(kv.store.get(dgKey)).remotePostId, "111_222", "record updated with the remote post id");
  const dgPutIdx = order.findIndex((o) => o.op === "kv-put" && o.key === dgKey);
  const graphIdx = order.findIndex((o) => o.op === "fetch" && o.url.includes("graph.facebook.com"));
  assert.ok(dgPutIdx >= 0 && graphIdx >= 0 && dgPutIdx < graphIdx, "downgrade record must precede the text attempt");

  // Flag off: same setup, no text post, slot holds.
  const kv2 = makeKv({});
  const calls2 = installFetch(null, chain(graphOk, shapelessCreate500, hermosoMedia500));
  const env2 = photoEnv(kv2);
  delete env2.VOHO_CHANNEL_ID_SPORTS;
  delete env2.BRIGHTBEAN_API_KEY;
  const { r: r2, lines: lines2 } = await captureLogs(() =>
    worker.publishViaScheduler(env2, "sports", "sports", MSG, "hash-dg-2", PHOTO, { slotKey: SLOT_KEY }));
  assert.equal(r2.ok, false, JSON.stringify(r2));
  assert.equal(r2.photoOutcome.state, "held_photo_pending");
  assert.ok(!hasFetch(calls2, "graph.facebook.com"), "flag off: graph must never fire");
  assert.ok(!logEvents(lines2).includes("done_text_downgraded"), "flag off: no downgrade counter");
  assert.ok(![...kv2.store.keys()].some((k) => k.startsWith("photo:downgraded:")), "flag off: no downgrade record");
});

test("W3-F04 downgrade never on fail_media: broken asset -> terminal blocked_bad_media, graph never called", async () => {
  const kv = makeKv({});
  const calls = installFetch(null, chain(graphOk, shapelessMedia404, hermosoOk));
  const env = photoEnv(kv);
  delete env.VOHO_CHANNEL_ID_SPORTS;
  delete env.BRIGHTBEAN_API_KEY;
  const { r, lines } = await captureLogs(() =>
    worker.publishViaScheduler(env, "sports", "sports", MSG, "hash-dg-3", PHOTO,
      { slotKey: SLOT_KEY, allowTextDowngrade: true }));
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.photoOutcome.state, "failed_photo");
  assert.equal(r.photoOutcome.decision, "blocked_bad_media");
  assert.deepEqual(r.photoOutcome.legsTried.map((t) => t.leg), ["voholabs", "shapeless"],
    "fail_media must stop the WHOLE walk at once — Hermoso/BrightBean never tried");
  assert.ok(!hasFetch(calls, "graph.facebook.com"), "fail_media: graph must never fire even with the flag on");
  assert.ok(!hasFetch(calls, "app.hermoso.ai"), "fail_media: Hermoso must never be attempted");
  assert.ok(![...kv.store.keys()].some((k) => k.startsWith("photo:downgraded:")), "fail_media: no downgrade record");
  void lines;
});

test("W3-F04 text post: no mediaUrl -> full table, graph-api rank 0 first, no photoOutcome, no PHOTO logs", async () => {
  const kv = makeKv({});
  const calls = installFetch(null, chain(graphOk));
  const { r, lines } = await captureLogs(() =>
    worker.publishViaScheduler(photoEnv(kv), "sports", "sports", MSG, "hash-tx-1", undefined));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.leg, "graph-api");
  assert.ok(!("photoOutcome" in r), "text path return shape must be byte-identical (no photoOutcome)");
  assert.ok(!logEvents(lines).some((e) => e.startsWith("PHOTO") || e === "TEXTLEG_SUPPRESSED" || e === "photo_published" || e === "failed_photo"),
    "text path must emit no photo events; events=" + JSON.stringify(logEvents(lines)));
  assert.equal(firstIndex(calls, "graph.facebook.com"), 0, "graph-api rank 0 fires first");
});

test("W3-F04 skip causes: no_key / no_channel / flag_off on Voholabs -> Shapeless attempted next, graph never attempted", async () => {
  const variants = [
    { name: "no_key", mutate: (env) => { delete env.VOHO_API_KEY; }, reason: "no_key" },
    { name: "no_channel", mutate: (env) => { delete env.VOHO_CHANNEL_ID_SPORTS; }, reason: "no_channel" },
    { name: "flag_off", mutate: (env) => { env.VOHO_TEST_ENABLED = "false"; }, reason: "flag_off" },
  ];
  for (const v of variants) {
    const kv = makeKv({});
    const calls = installFetch(null, chain(shapelessOk));
    const env = photoEnv(kv);
    v.mutate(env);
    const { r } = await captureLogs(() =>
      worker.publishViaScheduler(env, "sports", "sports", MSG, "hash-skip-" + v.name, PHOTO, { slotKey: SLOT_KEY }));
    assert.equal(r.ok, true, v.name + ": Shapeless must seal the slot: " + JSON.stringify(r));
    assert.equal(r.leg, "shapeless", v.name);
    assert.equal(r.photoOutcome.legsTried[0].leg, "voholabs", v.name);
    assert.equal(r.photoOutcome.legsTried[0].verdict, "skipped_config", v.name);
    assert.equal(r.photoOutcome.legsTried[0].reason, v.reason, v.name);
    assert.ok(!hasFetch(calls, "graph.facebook.com"), v.name + ": graph must never be attempted");
    assert.ok(hasFetch(calls, "shapelessai.com"), v.name + ": Shapeless must be attempted next");
  }
});

test("W3-F04 skip cause page_unsupported: BrightBean on sports is skipped, walk still holds on transients", async () => {
  const kv = makeKv({});
  const calls = installFetch(null, chain(shapelessCreate500, hermosoMedia500));
  const env = photoEnv(kv, { BRIGHTBEAN_ENABLED: "true", BRIGHTBEAN_API_KEY: "test-key", BRIGHTBEAN_CHANNEL_ID: "chan-bb" });
  delete env.VOHO_CHANNEL_ID_SPORTS;
  const { r } = await captureLogs(() =>
    worker.publishViaScheduler(env, "sports", "sports", MSG, "hash-pu-1", PHOTO, { slotKey: SLOT_KEY }));
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.photoOutcome.state, "held_photo_pending");
  const bb = r.photoOutcome.legsTried.find((t) => t.leg === "brightbean");
  assert.deepEqual(bb, { leg: "brightbean", verdict: "skipped_config", reason: "page_unsupported" },
    "BrightBean is Haya-only: sports must skip it as page_unsupported; legsTried=" + JSON.stringify(r.photoOutcome.legsTried));
  assert.ok(!hasFetch(calls, "brightbean"), "BrightBean must never be fetched for sports");
});

test("W3-F04 idempotency: leg success + failed state write, re-run tick -> no second publish, slot reconciles to done", async () => {
  const kv = makeKv({});
  const calls = installFetch(null, chain(shapelessOk));
  const env = photoEnv(kv);
  delete env.VOHO_CHANNEL_ID_SPORTS;
  const { r: r1 } = await captureLogs(() =>
    worker.publishViaScheduler(env, "sports", "sports", MSG, "hash-idem-1", PHOTO, { slotKey: SLOT_KEY }));
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.equal(r1.reconciled, undefined, "first tick is a real publish, not a reconcile");
  const shapelessCalls1 = calls.filter((u) => u.includes("shapelessai.com")).length;
  assert.ok(shapelessCalls1 > 0, "first tick must call Shapeless");
  // Simulate the failed state write: the slot record is never written
  // (publishViaScheduler writes no slot record) — the tick re-runs
  // with the same slot + message + media.
  const { r: r2, lines: lines2 } = await captureLogs(() =>
    worker.publishViaScheduler(env, "sports", "sports", MSG, "hash-idem-1", PHOTO, { slotKey: SLOT_KEY }));
  assert.equal(r2.ok, true, "reconciled tick must report done: " + JSON.stringify(r2));
  assert.equal(r2.reconciled, true, "second tick must reconcile, not re-publish");
  assert.equal(r2.postId, "shap-1", "reconciled tick returns the recorded remote post id");
  assert.equal(calls.filter((u) => u.includes("shapelessai.com")).length, shapelessCalls1,
    "no second publish: Shapeless fetch count must not grow");
  // P7-14c: the first tick now writes BOTH the photo record and the
  // publish-call idempotency record, and the P7-14c pre-send check
  // runs before the photo walk — so the re-run reconciles via
  // publish_idem_hit, not photo_idem_hit. The safety property is
  // unchanged (same post id, no second publish); only which layer
  // reconciles first moved.
  assert.ok(logEvents(lines2).includes("publish_idem_hit"), "publish_idem_hit must fire on reconcile (P7-14c layer)");
});

test("W3-F04 idempotency fallback: photo record only (no P7-14c record) -> photo_idem_hit still reconciles", async () => {
  const kv = makeKv({});
  const calls = installFetch(null, chain(shapelessOk));
  const env = photoEnv(kv);
  delete env.VOHO_CHANNEL_ID_SPORTS;
  const { r: r1 } = await captureLogs(() =>
    worker.publishViaScheduler(env, "sports", "sports", MSG, "hash-idem-1", PHOTO, { slotKey: SLOT_KEY }));
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.equal(r1.reconciled, undefined, "first tick is a real publish, not a reconcile");
  // Simulate a first tick that predates P7-14c (or a failed pubidem
  // write): only the photo-path record exists.
  kv.store.delete(publishIdempotencyKey("sports", SLOT_KEY, "hash-idem-1"));
  const shapelessCalls1 = calls.filter((u) => u.includes("shapelessai.com")).length;
  assert.ok(shapelessCalls1 > 0, "first tick must call Shapeless");
  const { r: r2, lines: lines2 } = await captureLogs(() =>
    worker.publishViaScheduler(env, "sports", "sports", MSG, "hash-idem-1", PHOTO, { slotKey: SLOT_KEY }));
  assert.equal(r2.ok, true, "reconciled tick must report done: " + JSON.stringify(r2));
  assert.equal(r2.reconciled, true, "second tick must reconcile, not re-publish");
  assert.equal(r2.postId, "shap-1", "reconciled tick returns the recorded remote post id");
  assert.equal(calls.filter((u) => u.includes("shapelessai.com")).length, shapelessCalls1,
    "no second publish: Shapeless fetch count must not grow");
  assert.ok(logEvents(lines2).includes("photo_idem_hit"), "photo_idem_hit must fire on reconcile when no P7-14c record exists");
});

test("W3-F04 malformed URL: photo_media_invalid, zero leg fetches; 'undefined' counts as absent", async () => {
  const kv = makeKv({});
  const calls = installFetch(null, chain(graphOk, shapelessOk));
  const { r, lines } = await captureLogs(() =>
    worker.publishViaScheduler(photoEnv(kv), "sports", "sports", MSG, "hash-bad-1", "not-a-url", { slotKey: SLOT_KEY }));
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.photoOutcome.state, "failed_photo");
  assert.equal(r.photoOutcome.decision, "photo_media_invalid");
  assert.equal(calls.length, 0, "malformed URL: no leg may be called at all");
  assert.ok(logEvents(lines).includes("failed_photo"), "terminal failed_photo line must fire");
  assert.ok(!lines.join("\n").includes("not-a-url"), "the bad URL must never be logged");

  // "undefined" / "" / "null" count as absent -> plain text walk.
  for (const junk of ["undefined", "null", "", "   "]) {
    const kv2 = makeKv({});
    const calls2 = installFetch(null, chain(graphOk));
    const { r: r2 } = await captureLogs(() =>
      worker.publishViaScheduler(photoEnv(kv2), "sports", "sports", MSG, "hash-bad-2", junk));
    assert.equal(r2.ok, true, JSON.stringify(junk) + " must count as absent (text post): " + JSON.stringify(r2));
    assert.equal(r2.leg, "graph-api", JSON.stringify(junk));
    assert.ok(!("photoOutcome" in r2), JSON.stringify(junk));
    void calls2;
  }
});

test("W3-F04 TEXT_ONLY + mediaUrl direct call: terminal photo_blocked_by_text_only, zero leg fetches", async () => {
  const kv = makeKv({});
  const calls = installFetch(null, chain(graphOk, shapelessOk));
  const { r, lines } = await captureLogs(() =>
    worker.publishViaScheduler(photoEnv(kv, { TEXT_ONLY: "true" }), "sports", "sports", MSG, "hash-to-1", PHOTO, { slotKey: SLOT_KEY }));
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.photoOutcome.state, "failed_photo");
  assert.equal(r.photoOutcome.decision, "photo_blocked_by_text_only");
  assert.equal(r.photoOutcome.mediaUrl, PHOTO, "the blocked record must carry the mediaUrl");
  assert.equal(calls.length, 0, "TEXT_ONLY + media: no leg may be called at all");
  assert.ok(logEvents(lines).includes("PHOTO_TEXT_ONLY_TRIPWIRE"), "tripwire must fire");
  assert.ok(logEvents(lines).includes("failed_photo"), "terminal failed_photo line must fire");
});

test("W3-F04 ambiguous: a leg timeout stops the slot (blocked_ambiguous), later legs never attempted", async () => {
  const kv = makeKv({});
  const calls = installFetch(null, chain(abortOnPhoto, hermosoOk));
  const env = photoEnv(kv);
  delete env.VOHO_CHANNEL_ID_SPORTS;
  const { r } = await captureLogs(() =>
    worker.publishViaScheduler(env, "sports", "sports", MSG, "hash-amb-1", PHOTO, { slotKey: SLOT_KEY }));
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.photoOutcome.state, "failed_photo");
  assert.equal(r.photoOutcome.decision, "blocked_ambiguous");
  assert.deepEqual(r.photoOutcome.legsTried.map((t) => t.leg), ["voholabs", "shapeless"],
    "ambiguity must stop the slot at once — Hermoso/BrightBean never tried");
  assert.equal(r.photoOutcome.legsTried[1].verdict, "ambiguous");
  assert.ok(!hasFetch(calls, "app.hermoso.ai"), "Hermoso must never be attempted after an ambiguous leg");
  assert.ok(!hasFetch(calls, "graph.facebook.com"), "no text leg may run after ambiguity");
});

// --- Pure helpers (table-driven) -------------------------------------

test("W3-F04 pure: normalisePhotoMediaUrl trims and treats empty/undefined/null as absent", () => {
  assert.equal(normalisePhotoMediaUrl("  https://example.invalid/p.jpg  "), "https://example.invalid/p.jpg");
  assert.equal(normalisePhotoMediaUrl("https://example.invalid/p.jpg"), "https://example.invalid/p.jpg");
  for (const junk of ["", "   ", "undefined", "null", "  undefined  ", undefined, null, 123, {}, []]) {
    assert.equal(normalisePhotoMediaUrl(junk), null, JSON.stringify(junk) + " must count as absent");
  }
});

test("W3-F04 pure: photoLegVerdict classifies each leg result into exactly one verdict", () => {
  const cases = [
    [{ ok: true, postId: "1" }, "posted_with_media"],
    [{ ok: true, postId: null }, "fail_transient"],
    [{ ok: false, authFailed: true }, "fail_terminal"],
    [{ ok: false, status: 401 }, "fail_terminal"],
    [{ ok: false, status: 403 }, "fail_terminal"],
    [{ ok: false, status: 402 }, "fail_terminal"],
    [{ ok: false, status: 429, dailyExhausted: true }, "fail_terminal"],
    [{ ok: false, status: 404, code: "photo_upload_failed" }, "fail_media"],
    [{ ok: false, status: 400, code: "media_fetch_failed" }, "fail_media"],
    [{ ok: false, status: 403, code: "media_fetch_failed" }, "fail_media"], // origin refused the asset, not leg auth
    [{ ok: false, status: 500, code: "media_fetch_failed" }, "fail_transient"],
    [{ ok: false, status: 200, code: "bad_media_type" }, "fail_media"],
    [{ ok: false, status: 200, code: "empty_media" }, "fail_media"],
    [{ ok: false, status: 200, code: "media_too_big" }, "fail_media"],
    [{ ok: false, status: 200, code: "invalid_media_url" }, "fail_media"],
    [{ ok: false, status: 200, code: "bad_upload_shape" }, "fail_transient"],
    [{ ok: false, status: 200, code: "media_not_ready" }, "fail_transient"],
    [{ ok: false, code: "network", detail: "AbortError" }, "ambiguous"],
    [{ ok: false, code: "network", detail: "TimeoutError" }, "ambiguous"],
    [{ ok: false, code: "network", detail: "fetch failed" }, "fail_transient"],
    [{ ok: false, status: 429 }, "fail_transient"],
    [{ ok: false, status: 500 }, "fail_transient"],
    [{ ok: false, status: 200, code: "no_post_id" }, "fail_transient"],
    [null, "fail_transient"],
  ];
  for (const [res, want] of cases) {
    assert.equal(photoLegVerdict(res), want, JSON.stringify(res) + " must be " + want);
  }
});

test("W3-F04 pure: decidePhotoOutcome branches + budget + deadline", () => {
  assert.equal(PHOTO_MAX_ATTEMPTS, 3, "retry budget is 3 attempts");
  assert.equal(PHOTO_FRESHNESS_MS, 3600000, "freshness deadline is 60 minutes");
  const now = Date.now();
  const t = (leg, verdict, reason = "x") => ({ leg, verdict, reason });
  assert.deepEqual(decidePhotoOutcome([], 1, now, now), { state: "failed_photo", decision: "photo_capability_absent" });
  assert.deepEqual(decidePhotoOutcome([t("voholabs", "skipped_config", "no_channel")], 1, now, now),
    { state: "failed_photo", decision: "blocked_no_photo_leg" });
  assert.deepEqual(decidePhotoOutcome([t("voholabs", "fail_terminal", "http_401"), t("shapeless", "skipped_config", "flag_off")], 1, now, now),
    { state: "failed_photo", decision: "blocked_no_photo_leg" });
  assert.deepEqual(decidePhotoOutcome([t("shapeless", "fail_media", "media_fetch_failed"), t("voholabs", "fail_transient", "http_500")], 1, now, now),
    { state: "failed_photo", decision: "blocked_bad_media" });
  assert.deepEqual(decidePhotoOutcome([t("shapeless", "ambiguous", "AbortError")], 1, now, now),
    { state: "failed_photo", decision: "blocked_ambiguous" });
  assert.deepEqual(decidePhotoOutcome([t("shapeless", "fail_transient", "http_500")], 1, now, now),
    { state: "held_photo_pending", decision: null });
  assert.deepEqual(decidePhotoOutcome([t("shapeless", "fail_transient", "http_500")], 2, now, now),
    { state: "held_photo_pending", decision: null });
  assert.deepEqual(decidePhotoOutcome([t("shapeless", "fail_transient", "http_500")], 3, now, now),
    { state: "failed_photo", decision: "photo_undeliverable" });
  assert.deepEqual(decidePhotoOutcome([t("shapeless", "fail_transient", "http_500")], 2, now - 61 * 60 * 1000, now),
    { state: "failed_photo", decision: "photo_undeliverable" });
  assert.deepEqual(decidePhotoOutcome([t("shapeless", "fail_transient", "http_500"), t("voholabs", "skipped_config", "no_channel")], 2, now, now),
    { state: "held_photo_pending", decision: null });
});

test("W3-F04 pure: photoIdempotencyKey is stable per slot+message+media and differs across slots", async () => {
  const k1 = await photoIdempotencyKey(SLOT_KEY, MSG, PHOTO);
  const k2 = await photoIdempotencyKey(SLOT_KEY, MSG, PHOTO);
  const k3 = await photoIdempotencyKey("slot:sports:2026-12-03:2", MSG, PHOTO);
  const k4 = await photoIdempotencyKey(SLOT_KEY, MSG, "https://example.invalid/other.jpg");
  assert.equal(k1, k2, "same inputs must give the same key");
  assert.ok(k1.startsWith("photo:idem:" + SLOT_KEY + ":"), "key carries the slot id: " + k1);
  assert.notEqual(k1, k3, "different slot must give a different key");
  assert.notEqual(k1, k4, "different media must give a different key");
});

// --- Static checks ----------------------------------------------------

test("W3-F04 static: every leg declares media; the partition reads only that field; the hoist is not walked", () => {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  // Table scan: each leg entry in schedulerLegs declares media.
  const tableStart = src.indexOf("function schedulerLegs(env) {");
  const tableEnd = src.indexOf("// Scheduler circuit-breaker state");
  assert.ok(tableStart > 0 && tableEnd > tableStart, "schedulerLegs must be findable");
  const table = src.slice(tableStart, tableEnd);
  const found = {};
  let idx = 0;
  while (true) {
    const at = table.indexOf('{ id: "', idx);
    if (at < 0) break;
    // Brace-depth scan to the entry's close.
    let depth = 0;
    let end = -1;
    for (let i = at; i < table.length; i++) {
      if (table[i] === "{") depth++;
      else if (table[i] === "}") { depth--; if (depth === 0) { end = i; break; } }
    }
    assert.ok(end > at, "leg entry must close");
    const entry = table.slice(at, end + 1);
    const id = entry.match(/id: "([^"]+)"/)[1];
    assert.ok(entry.includes('media: "photo"') || entry.includes('media: "none"'),
      "leg " + id + " must declare media: " + entry.slice(0, 120));
    found[id] = entry.includes('media: "photo"') ? "photo" : "none";
    idx = end + 1;
  }
  assert.equal(Object.keys(found).length, 18, "all 18 legs must be scanned: " + Object.keys(found).join(","));
  assert.deepEqual(Object.entries(found).filter(([, m]) => m === "photo").map(([id]) => id).sort(),
    ["brightbean", "hermoso", "shapeless", "voholabs"]);
  assert.equal(found["graph-api"], "none", "graph-api is text-only");
  // The partition reads only the declared field.
  assert.ok(src.includes('legs.filter((l) => photoLegMedia(l) === "photo")'), "photo walk must filter on photoLegMedia");
  assert.ok(src.includes('legs.filter((l) => photoLegMedia(l) !== "photo")'), "text walk must filter on photoLegMedia");
  // The w40-F02 hoist is superseded in place and never walked.
  assert.ok(src.includes("W3-F04 SUPERSEDED"), "hoist must carry the superseded marker");
  assert.ok(!src.includes("runWalk(orderedLegs"), "the hoist result must never be walked");
  assert.ok(!src.includes("of orderedLegs"), "the hoist result must never be iterated");
  // postToFacebook stays text-only: one definition, two call sites,
  // neither reachable with media — the scheduler's graph arm passes
  // no mediaUrl, and the desk-post call takes (message, link) only:
  // runDeskPost's signature has no media parameter at all.
  assert.ok(src.includes("async function postToFacebook(env, category, message, link)"), "postToFacebook signature must stay text-only");
  const callSites = src.match(/postToFacebook\(/g) || [];
  assert.equal(callSites.length, 3, "postToFacebook must have exactly two call sites (+ definition): " + callSites.length);
  assert.ok(src.includes('if (leg.kind === "graph") res = await postToFacebook(env, category, message);'),
    "the scheduler call site must pass no mediaUrl");
  assert.ok(src.includes("async function runDeskPost(env, page, date, desk, message, link, idemKey, editionDate, storyId)"),
    "desk-post must take no media parameter");
  assert.ok(src.includes("const fb = await postToFacebook(env, category, message, link);"),
    "the desk-post call site must pass message + link only");
  // Opus's invented primitive must not exist as code (it is only
  // mentioned in the comment documenting why it was NOT implemented).
  assert.ok(!src.includes("claimOnce("), "claimOnce must never be called or defined (invented — §5 F-1)");
  assert.ok(src.includes("no such primitive exists"), "the rejection of the invented guard must be documented");
  // Runtime cross-check: schedulerLegs itself declares the same table.
  const legs = schedulerLegs({});
  assert.equal(legs.length, 18);
  assert.deepEqual(legs.filter((l) => photoLegMedia(l) === "photo").map((l) => l.id),
    ["voholabs", "shapeless", "hermoso", "brightbean"]);
});

// --- Slot level: postPickedItem writes the hold/terminal records -----

async function driveSlot(env, kv, picked, attempt, prevSlotState) {
  const base = { slot: 1, date: "2026-12-03", page: "haya", category: "tech", attempt };
  return postPickedItem(env, "haya", "2026-12-03", picked, new Set(), HAYA_SLOT_KEY, base, attempt,
    { newerItems: [], ...(prevSlotState ? { prevSlotState } : {}) });
}

function readRecord(kv, key = HAYA_SLOT_KEY) {
  const raw = kv.store.get(key);
  return raw ? JSON.parse(raw) : null;
}

test("W3-F04 slot: photo success writes done naming Shapeless", async () => {
  const kv = makeKv({});
  installFetch(null, chain(geminiOk, shapelessOk, hermosoOk));
  const env = slotEnv(kv); // Voholabs has no channel var for haya -> skips
  const { r, lines } = await captureLogs(() => driveSlot(env, kv, hayaPicked(), 1, null));
  assert.equal(r.ok, true, "slot must post: " + JSON.stringify(r));
  assert.equal(r.postId, "shap-1");
  const rec = readRecord(kv);
  assert.equal(rec.status, "done", JSON.stringify(rec));
  assert.equal(rec.sched_leg, "shapeless", "record must name the winning photo leg");
  assert.equal(rec.post_id, "shap-1");
  assert.equal(rec.verified, "queued");
  assert.ok(!logEvents(lines).includes("PHOTO_PUBLISH_EXHAUSTED"), "success must not log exhaustion");
});

test("W3-F04 slot: hold lifecycle — held (1, firstAttemptAt kept) -> held (2) -> failed_photo photo_undeliverable; no text post", async () => {
  const kv = makeKv({});
  const calls = installFetch(null, chain(geminiOk, shapelessUploadOk, shapelessCreate500, hermosoMedia500));
  const env = slotEnv(kv); // BrightBean enabled in slotEnv -> attempted, transient
  let firstAt = null;
  for (let tick = 1; tick <= 3; tick++) {
    const prev = tick === 1 ? null : readRecord(kv);
    const { r, lines } = await captureLogs(() => driveSlot(env, kv, hayaPicked(), tick, prev));
    assert.equal(r.ok, false, "tick " + tick + " must not post: " + JSON.stringify(r));
    assert.ok(logEvents(lines).includes("PHOTO_PUBLISH_EXHAUSTED"), "tick " + tick + ": exhaustion must log");
    const rec = readRecord(kv);
    assert.ok(rec, "tick " + tick + ": a slot record must be written");
    assert.equal(rec.mediaUrl, PHOTO, "tick " + tick + ": record must hold the mediaUrl");
    assert.equal(rec.photoAttempts, tick, "tick " + tick + ": photoAttempts must count the ticks");
    assert.equal(rec.story_hash, "hash-haya1", "tick " + tick + ": record must carry the story hash for the sweep feed-check");
    assert.ok(rec.headline, "tick " + tick + ": record must carry the headline for the sweep feed-check");
    assert.equal(rec.attempts, tick, "tick " + tick + ": slot attempts keep today's meaning");
    if (tick === 1) {
      firstAt = rec.firstAttemptAt;
      assert.equal(rec.status, "held_photo_pending", JSON.stringify(rec));
      assert.equal(rec.decision, null);
      assert.equal(r.reason, "photo held for retry");
      assert.equal(rec.legsTried.length, 4, "all four photo legs must be tried/recorded");
    } else if (tick === 2) {
      assert.equal(rec.status, "held_photo_pending", JSON.stringify(rec));
      assert.equal(rec.firstAttemptAt, firstAt, "firstAttemptAt must be preserved across holds");
      assert.equal(r.reason, "photo held for retry");
    } else {
      assert.equal(rec.status, "failed_photo", JSON.stringify(rec));
      assert.equal(rec.decision, "photo_undeliverable", "tick 3: budget exhausted");
      assert.equal(rec.firstAttemptAt, firstAt, "firstAttemptAt must survive to the terminal record");
      assert.equal(r.reason, "photo failed: photo_undeliverable");
      assert.ok(logEvents(lines).includes("failed_photo"), "tick 3: terminal failed_photo line must fire");
    }
    assert.notEqual(rec.status, "done", "tick " + tick + ": never a done marker on a held/blocked path");
  }
  assert.ok(!hasFetch(calls, "graph.facebook.com"), "no text leg may run across the hold lifecycle");
  assert.ok(!hasFetch(calls, "api.buffer.com"), "Buffer must never run across the hold lifecycle");
});

test("W3-F04 slot idempotency: success + failed done-write, re-run tick -> no second publish, record reconciles to done", async () => {
  const kv = makeKv({});
  const calls = installFetch(null, chain(geminiOk, shapelessOk, hermosoOk));
  const env = slotEnv(kv);
  let failDone = true;
  const origPut = kv.binding.put;
  kv.binding.put = async (k, v) => {
    if (failDone && k === HAYA_SLOT_KEY && String(v).includes('"status":"done"')) throw new Error("KV down on done write");
    return origPut(k, v);
  };
  const { r: r1 } = await captureLogs(() => driveSlot(env, kv, hayaPicked(), 1, null));
  assert.equal(r1.ok, true, "tick 1 posts: " + JSON.stringify(r1));
  assert.equal(readRecord(kv).status, "claimed", "the failed done-write must leave the claim in place");
  const shapelessCalls1 = calls.filter((u) => u.includes("shapelessai.com")).length;
  assert.ok(shapelessCalls1 > 0, "tick 1 must call Shapeless");
  // Tick 2 (claim stale by then in production — postPickedItem is
  // driven directly here, bypassing runSlot's fresh-claim guard):
  // same slot + message + media must reconcile, not re-publish.
  // NOTE — pre-existing dup guard, not W3-F04: tick 1's story-event
  // write succeeded (a separate KV key from the failed done write),
  // so postPickedItem's story-dup check would refuse ANY same-story
  // re-drive before the dispatcher is reached. The harness clears
  // that one key to isolate the idem reconciliation under test; the
  // dispatcher-level idempotency test proves the key itself.
  kv.store.delete("story:events:haya:2026-12-03");
  failDone = false;
  const prev = readRecord(kv);
  const { r: r2 } = await captureLogs(() => driveSlot(env, kv, hayaPicked(), 2, prev));
  assert.equal(r2.ok, true, "tick 2 must reconcile to done: " + JSON.stringify(r2));
  assert.equal(r2.postId, "shap-1", "reconciled tick returns the recorded remote post id");
  assert.equal(calls.filter((u) => u.includes("shapelessai.com")).length, shapelessCalls1,
    "no second publish: Shapeless fetch count must not grow");
  const rec = readRecord(kv);
  assert.equal(rec.status, "done", "the slot must reconcile to done");
  assert.equal(rec.sched_leg, "shapeless");
  assert.equal(rec.post_id, "shap-1");
});

test("W3-F04 live-latent: TEXT_ONLY=true slot path forwards no mediaUrl — text post via graph, Haya unchanged", async () => {
  const kv = makeKv({});
  const calls = installFetch(null, chain(geminiOk, graphOk, shapelessOk));
  const env = slotEnv(kv, { TEXT_ONLY: "true" });
  const { r, lines } = await captureLogs(() => driveSlot(env, kv, hayaPicked(), 1, null));
  assert.equal(r.ok, true, "Haya text slot must still post: " + JSON.stringify(r));
  const rec = readRecord(kv);
  assert.equal(rec.status, "done", JSON.stringify(rec));
  assert.equal(rec.sched_leg, "graph-api", "text path must still start at graph-api rank 0");
  assert.ok(!logEvents(lines).includes("PHOTO_DISPATCH"), "new branch never entered: no PHOTO_DISPATCH");
  assert.ok(!hasFetch(calls, "shapelessai.com"), "no photo leg may be attempted on the TEXT_ONLY slot path");
  assert.ok(!hasFetch(calls, "studio.voholabs.com"), "no photo leg may be attempted on the TEXT_ONLY slot path");
  assert.ok(!hasFetch(calls, "app.hermoso.ai"), "no photo leg may be attempted on the TEXT_ONLY slot path");
});

// --- runSlot guard ------------------------------------------------------

test("W3-F04 runSlot: failed_photo record is terminal (no fetch, no re-run); done control still skips", async () => {
  const kv = makeKv({
    "slot:news:2026-12-03:1": JSON.stringify({ page: "news", status: "failed_photo", decision: "photo_undeliverable", attempts: 3, photoAttempts: 3, updated_utc: Date.now() }),
  });
  globalThis.fetch = async () => { throw new Error("fetch must not be called: photo-terminal slot must not re-run"); };
  const env = { WORKER_ENABLED: "true", KAHWA_STATE: kv.binding };
  const r = await runSlot(env, "news", 1, 1, "2026-12-03");
  assert.equal(r.ok, false);
  assert.equal(r.reason, "photo terminal", JSON.stringify(r));

  const kv2 = makeKv({
    "slot:news:2026-12-03:1": JSON.stringify({ status: "done", leg: "slot", post_id: "111", updated_utc: Date.now() }),
  });
  const r2 = await runSlot({ WORKER_ENABLED: "true", KAHWA_STATE: kv2.binding }, "news", 1, 1, "2026-12-03");
  assert.equal(r2.ok, true);
  assert.equal(r2.reason, "already done");
});

// --- Glue endpoints: slot-state audit -----------------------------------

function glueEnv(kv) {
  return {
    KAHWA_STATE: kv.binding,
    KAHWA_GLUE_TRIGGER_KEY: "gluekey",
    PUBLISHING_ENABLED: "true",
    DRY_RUN: "false",
  };
}

function glueReq(path, method = "GET", body) {
  return new Request("https://worker" + path, {
    method,
    headers: { Authorization: "Bearer gluekey", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

// Yesterday (Algiers): every slot on that date is past T+90.
function yesterdayAlgiers() {
  return new Date(Date.now() - 24 * 3600 * 1000 + 3600 * 1000).toISOString().slice(0, 10);
}

test("W3-F04 endpoints: /slot-check reports failed_photo terminal with no backup; /sweep excludes it", async () => {
  const date = yesterdayAlgiers();
  const failedPhoto = { page: "haya", status: "failed_photo", decision: "photo_undeliverable", attempts: 3, photoAttempts: 3, updated_utc: Date.now() };
  const kv = makeKv({ [`slot:haya:${date}:1`]: JSON.stringify(failedPhoto) });
  const env = glueEnv(kv);
  const pending = [];
  const ctx = { waitUntil(p) { pending.push(p); } };
  const res1 = await workerDefault.fetch(glueReq(`/slot-check?page=haya&slot=1&date=${date}`), env, ctx);
  const b1 = await res1.json();
  assert.equal(b1.status, "terminal-photo-failed", JSON.stringify(b1));
  assert.equal(b1.decision, "photo_undeliverable");
  assert.equal(pending.length, 0, "/slot-check must start no backup for a photo-terminal slot");

  // /sweep: every other slot done+fb-id, haya:1 failed_photo -> nothing to recover.
  for (const page of ["news", "sports", "haya"]) {
    for (let slot = 1; slot <= 12; slot++) {
      const key = `slot:${page}:${date}:${slot}`;
      if (kv.store.has(key)) continue;
      kv.store.set(key, JSON.stringify({ page, status: "done", verified: "fb-id", post_id: "1", updated_utc: Date.now() }));
    }
  }
  const saved = console.log;
  console.log = () => {};
  let b2;
  try {
    const res2 = await workerDefault.fetch(glueReq(`/sweep?date=${date}`), env, ctx);
    b2 = await res2.json();
  } finally {
    console.log = saved;
  }
  assert.equal(b2.recovery_started, 0, "failed_photo must not be auto-recovered: " + JSON.stringify(b2));
  assert.deepEqual(b2.still_missed, [], "failed_photo must not be listed as missed");
});

test("W3-F04 endpoints: /sweep control — a plain failed slot IS selected past T+90", async () => {
  const date = yesterdayAlgiers();
  const kv = makeKv({});
  for (const page of ["news", "sports", "haya"]) {
    for (let slot = 1; slot <= 12; slot++) {
      kv.store.set(`slot:${page}:${date}:${slot}`,
        JSON.stringify({ page, status: "done", verified: "fb-id", post_id: "1", updated_utc: Date.now() }));
    }
  }
  kv.store.set(`slot:haya:${date}:1`,
    JSON.stringify({ page: "haya", status: "failed", attempts: 1, updated_utc: Date.now() }));
  const env = glueEnv(kv);
  const pending = [];
  const ctx = { waitUntil(p) { pending.push(p); } };
  // Recovery runs in the background (re-fire + runSlot): feed it
  // empty RSS so it finds nothing and posts nothing; swallow logs.
  globalThis.fetch = async () => res(200, '<?xml version="1.0"?><rss version="2.0"><channel><title>t</title></channel></rss>', "application/rss+xml");
  const saved = console.log;
  console.log = () => {};
  let b;
  try {
    const res2 = await workerDefault.fetch(glueReq(`/sweep?date=${date}`), env, ctx);
    b = await res2.json();
    await Promise.allSettled(pending);
  } finally {
    console.log = saved;
  }
  assert.equal(b.recovery_started, 1, "plain failed must be selected: " + JSON.stringify(b));
  assert.deepEqual(b.still_missed, [{ page: "haya", slot: 1 }]);
  assert.equal(pending.length, 1, "sweep must start recovery for the failed slot");
});

test("W3-F04 endpoints: /mark-done lets only done overwrite a photo hold/terminal", async () => {
  const kv = makeKv({
    "slot:haya:2026-12-03:1": JSON.stringify({ page: "haya", status: "held_photo_pending", decision: null, mediaUrl: PHOTO, attempts: 1, photoAttempts: 1, updated_utc: Date.now() }),
  });
  const env = glueEnv(kv);
  const ctx = { waitUntil() {} };
  const failed = await (await workerDefault.fetch(
    glueReq("/mark-done", "POST", { date: "2026-12-03", slot: 1, page: "haya", status: "failed" }), env, ctx)).json();
  assert.equal(failed.recorded, false, "a late failed must not overwrite a photo hold: " + JSON.stringify(failed));
  assert.equal(readRecord(kv).status, "held_photo_pending", "the hold record must survive");
  const done = await (await workerDefault.fetch(
    glueReq("/mark-done", "POST", { date: "2026-12-03", slot: 1, page: "haya", status: "done", post_id: "999" }), env, ctx)).json();
  assert.equal(done.recorded, true, "a late done (the post happened) may overwrite the hold: " + JSON.stringify(done));
  assert.equal(readRecord(kv).status, "done");
});
