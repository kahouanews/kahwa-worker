// test-sports-gate-2026-12-01.mjs — Sports stop gate (owner order
// 30 Nov 2026 00:46 CET): kahwa-worker published 8 Sports news posts
// on 30 Nov AFTER the Sports stop because runSlot/runBurst/runBreaking
// had NO Sports gate (only WORKER_ENABLED / KV kahwa:off / fb_block,
// plus per-page gates for News and Haya). PR #153 gated the goalbot
// only. Fix: SPORTS_POST_ENABLED gate in all three Sports publishing
// paths, FAIL-CLOSED (default "false": an unset var stops Sports too,
// goalbot B1 strictness). Resume = setting SPORTS_POST_ENABLED=true
// on the owner's order only. News and Haya gates untouched.
// Run: node test-sports-gate-2026-12-01.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { runSlot, runBurst, runBreaking } from "./worker.js";

function makeKV() {
  const store = new Map();
  return {
    store,
    async get(key, type) {
      const v = store.has(key) ? store.get(key) : null;
      if (v === null) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(key, value) { store.set(key, String(value)); },
    async delete(key) { store.delete(key); },
  };
}

function makeEnv(overrides = {}) {
  return {
    KAHWA_STATE: makeKV(),
    PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true",
    WORKER_ENABLED: "true",
    HAYA_POST_ENABLED: "true", NEWS_POST_ENABLED: "true",
    BREAKING_ENABLED: "true",
    FB_PAGE_ID_SPORTS: "1002", FB_PAGE_TOKEN_SPORTS: "tok-sports",
    FB_PAGE_ID_TECH: "1001", FB_PAGE_TOKEN_TECH: "tok-tech",
    FB_PAGE_ID_NEWS: "1003", FB_PAGE_TOKEN_NEWS: "tok-news",
    ...overrides,
  };
}

// Empty RSS for every feed fetch: no fresh item exists, so a gate-open
// path ends at "no fresh clean item" / "no fresh breaking item"
// instead of posting. Any Facebook Graph call is a test failure —
// the gate must stop the path before any publish leg runs.
const EMPTY_RSS = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>t</title></channel></rss>`;
let fetchCalls = 0;
let graphCalls = 0;
function stubFetch() {
  const real = globalThis.fetch;
  fetchCalls = 0; graphCalls = 0;
  globalThis.fetch = async (url) => {
    fetchCalls++;
    if (String(url).includes("graph.facebook.com")) {
      graphCalls++;
      throw new Error("unexpected Facebook Graph call: " + url);
    }
    return {
      status: 200, ok: true,
      headers: { get: () => null },
      text: async () => EMPTY_RSS,
      json: async () => ({}),
    };
  };
  return () => { globalThis.fetch = real; };
}

test("S1 runSlot sports, SPORTS_POST_ENABLED unset → sports-no-publish, no fetch", async () => {
  const restore = stubFetch();
  try {
    const env = makeEnv(); // no SPORTS_POST_ENABLED at all
    const r = await runSlot(env, "sports", 9, "test", "2026-12-01");
    assert.equal(r.reason, "sports-no-publish", "fail-closed: unset var must stop Sports");
    assert.equal(r.ok, false);
    assert.equal(fetchCalls, 0, "gate must fire before any feed/publish fetch");
    assert.equal(graphCalls, 0);
  } finally { restore(); }
});

test("S2 runSlot sports, SPORTS_POST_ENABLED=false → sports-no-publish, no fetch", async () => {
  const restore = stubFetch();
  try {
    const env = makeEnv({ SPORTS_POST_ENABLED: "false" });
    const r = await runSlot(env, "sports", 9, "test", "2026-12-01");
    assert.equal(r.reason, "sports-no-publish");
    assert.equal(fetchCalls, 0);
  } finally { restore(); }
});

test("S3 runSlot sports, SPORTS_POST_ENABLED=true → gate passes (no fresh item)", async () => {
  const restore = stubFetch();
  try {
    const env = makeEnv({ SPORTS_POST_ENABLED: "true" });
    const r = await runSlot(env, "sports", 9, "test", "2026-12-01");
    assert.equal(r.reason, "no fresh clean item", "gate open: slot proceeds to pick, finds nothing");
    assert.ok(fetchCalls > 0, "feeds must be fetched once the gate passes");
    assert.equal(graphCalls, 0, "nothing posted with no fresh item");
  } finally { restore(); }
});

test("S4 runSlot news still gated by NEWS_POST_ENABLED (unchanged)", async () => {
  const restore = stubFetch();
  try {
    const env = makeEnv({ NEWS_POST_ENABLED: "false" }); // SPORTS unset
    const r = await runSlot(env, "news", 9, "test", "2026-12-01");
    assert.equal(r.reason, "news-no-publish");
    assert.equal(fetchCalls, 0);
  } finally { restore(); }
});

test("S5 runSlot haya unaffected by the Sports default-false", async () => {
  const restore = stubFetch();
  try {
    const env = makeEnv(); // SPORTS unset, HAYA true
    const r = await runSlot(env, "haya", 9, "test", "2026-12-01");
    assert.equal(r.reason, "no fresh clean item", "Haya must still reach the pick");
    assert.ok(fetchCalls > 0);
  } finally { restore(); }
});

test("S6 runBurst sports, SPORTS_POST_ENABLED unset → sports-no-publish, no fetch", async () => {
  const restore = stubFetch();
  try {
    const env = makeEnv();
    const r = await runBurst(env, "sports", "2026-12-01", 2);
    assert.equal(r.reason, "sports-no-publish");
    assert.equal(r.posted, 0);
    assert.equal(fetchCalls, 0);
  } finally { restore(); }
});

test("S7 runBurst sports, SPORTS_POST_ENABLED=true → gate passes (stops on empty pick)", async () => {
  const restore = stubFetch();
  try {
    const env = makeEnv({ SPORTS_POST_ENABLED: "true" });
    const r = await runBurst(env, "sports", "2026-12-01", 2);
    assert.notEqual(r.reason, "sports-no-publish", "gate open: burst proceeds to pick");
    assert.equal(r.posted, 0, "empty feeds post nothing");
    assert.ok(fetchCalls > 0);
    assert.equal(graphCalls, 0);
  } finally { restore(); }
});

test("S8 runBurst news still gated by NEWS_POST_ENABLED (unchanged)", async () => {
  const restore = stubFetch();
  try {
    const env = makeEnv({ NEWS_POST_ENABLED: "false" });
    const r = await runBurst(env, "news", "2026-12-01", 2);
    assert.equal(r.reason, "news-no-publish");
    assert.equal(fetchCalls, 0);
  } finally { restore(); }
});

test("S9 runBreaking sports, SPORTS_POST_ENABLED unset → sports-no-publish, no fetch", async () => {
  const restore = stubFetch();
  try {
    const env = makeEnv();
    const r = await runBreaking(env);
    assert.equal(r.reason, "sports-no-publish", "breaking posts to Sports too — must be gated");
    assert.equal(r.ok, false);
    assert.equal(fetchCalls, 0, "gate must fire before the breaking pick");
  } finally { restore(); }
});

test("S10 runBreaking sports, SPORTS_POST_ENABLED=true → gate passes (no fresh item)", async () => {
  const restore = stubFetch();
  try {
    const env = makeEnv({ SPORTS_POST_ENABLED: "true" });
    const r = await runBreaking(env);
    assert.equal(r.reason, "no fresh breaking item", "gate open: breaking proceeds to pick");
    assert.equal(graphCalls, 0);
  } finally { restore(); }
});

test("S11 runBreaking preview bypasses the Sports gate (diagnostics only, posts nothing)", async () => {
  const restore = stubFetch();
  try {
    const env = makeEnv(); // SPORTS unset
    const r = await runBreaking(env, { preview: true });
    assert.equal(r.reason, "no fresh breaking item", "preview must still poll like BREAKING_ENABLED bypass");
    assert.equal(graphCalls, 0);
  } finally { restore(); }
});
