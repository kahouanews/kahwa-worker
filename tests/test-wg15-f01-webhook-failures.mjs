// test-wg15-f01-webhook-failures.mjs — Phase 2 slice w16 (1 Dec 2026).
//
// Regression tests for trio brief kahwa-worker-wg15-F01.md
// (goalbot-worker.js, live main 33bfdf11, goalbot-worker.js blob 135c230f):
// Make / AP webhook posts were never checked — an HTTP failure counted as
// posted (monthly counter already incremented, story queued, ev: claim held
// 6h), and a fetch throw aborted the whole per-minute tick (remaining actors
// never processed, HWM never written, queued stories lost). Same for the
// ytRun MAKE_WEBHOOK2 post (a throw skipped the lineup + cup ticks).
//
// Fix (mirrors the send2() pattern already live in this file): wrap each of
// the three webhook fetches in try/catch, check r.ok, and on failure
// guard-log, refund the monthly-cap slot, release the ev claim / yt dedupe
// keys, skip the story — and never throw into the caller's loop.
//
// Loads the real goalbot-worker.js (SRC env override for local runs).
// No network: global fetch is stubbed (Bluesky feed, ESPN/TSDB 404s, webhooks).
//
// Run:  node --test tests/test-wg15-f01-webhook-failures.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.GBW_SRC || "../goalbot-worker.js";

async function loadGbw() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "wg15-f01-"));
  const file = join(dir, "gbw-under-test.mjs");
  writeFileSync(file, src);
  return import(pathToFileURL(file).href);
}

class KV {
  constructor() { this.m = new Map(); this.puts = []; }
  async get(k) { return this.m.has(k) ? this.m.get(k) : null; }
  async put(k, v, o) { this.m.set(k, String(v)); this.puts.push({ k, v: String(v), opts: o || null }); }
  async delete(k) { this.m.delete(k); }
  async list() { return { keys: [] }; }
}

const now = Date.now();
const iso = (d) => new Date(d).toISOString();
const MONTH = iso(now).slice(0, 7);
const DAY = iso(now).slice(0, 10);

// One fresh FT post per actor, distinct scoreline per scenario (distinct ev: key).
function feedPost(actor, score, minsAgo = 5) {
  return {
    uri: `at://did:plc:test/app.bsky.feed.post/${actor}-${score.replace(/[^0-9]/g, "")}`,
    indexedAt: iso(now - minsAgo * 60000),
    author: { handle: actor },
    record: { text: `🏁 FULLTIME — Real Madrid ${score} Barcelona. La Liga` },
  };
}

function makeEnv(kv, extra = {}) {
  return {
    ENABLED: "true", ENABLED2: "true",
    MAKE_WEBHOOK: "https://make.example/hook",
    MAKE_WEBHOOK2: "https://make2.example/hook",
    AP_WEBHOOK: "https://ap.example/hook", AP_OVERFLOW: "true",
    STATE: kv, SELF_URL: "https://kahwa-goalbot.monobb558.workers.dev",
    KV_BUDGET: "false", HIGHLIGHTS: "true",
    MONTHLY_CAP: "480", MONTHLY_CAP2: "450",
    ...extra,
  };
}

// Stub fetch. opts: { make: "ok"|"500"|"throw", make2: ..., ap: ... , ytXml: string|null }
function installFetch({ make = "ok", make2 = "ok", ap = "ok", posts = {} } = {}) {
  const calls = { make: [], make2: [], ap: [] };
  const hook = async (url, o) => {
    const u = String(url);
    if (u.includes("getAuthorFeed")) {
      const q = new URL(u).searchParams;
      if (q.get("limit") === "100") return { ok: true, status: 200, json: async () => ({ feed: [] }) };
      const actor = q.get("actor");
      const p = posts[actor];
      return { ok: true, status: 200, json: async () => ({ feed: p ? [{ post: p }] : [] }) };
    }
    if (u.startsWith("https://make.example/hook")) {
      calls.make.push(u);
      if (make === "throw") throw new Error("make down");
      if (make === "500") return { ok: false, status: 500, json: async () => ({}), text: async () => ("") };
      return { ok: true, status: 200, json: async () => ({}), text: async () => ("") };
    }
    if (u.startsWith("https://make2.example/hook")) {
      calls.make2.push(u);
      if (make2 === "throw") throw new Error("make2 down");
      if (make2 === "500") return { ok: false, status: 500, json: async () => ({}), text: async () => ("") };
      return { ok: true, status: 200, json: async () => ({}), text: async () => ("") };
    }
    if (u.startsWith("https://ap.example/hook")) {
      calls.ap.push(u);
      if (ap === "throw") throw new Error("ap down");
      if (ap === "500") return { ok: false, status: 500, json: async () => ({}), text: async () => ("") };
      return { ok: true, status: 200, json: async () => ({}), text: async () => ("") };
    }
    if (u.includes("feeds/videos.xml")) {
      return { ok: true, status: 200, json: async () => ({}), text: async () => ("") };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => ("") };
  };
  globalThis.fetch = hook;
  return calls;
}

const evKeys = (kv) => [...kv.m.keys()].filter((k) => k.startsWith("ev:"));
const guardWhats = async (kv) => {
  try { return (JSON.parse((await kv.get("guard:log")) || "[]") || []).map((e) => e.what); } catch { return []; }
};

const gbw = await loadGbw();

test("F01 run__0: Make HTTP 500 is not a post — cap refunded, ev claim released, no throw", async () => {
  const kv = new KV();
  await kv.put("last:epl.goalbot.dev", iso(now - 60 * 60000));
  const calls = installFetch({ make: "500", posts: { "epl.goalbot.dev": feedPost("epl.goalbot.dev", "2–1") } });
  const out = await gbw.run(makeEnv(kv), false);
  assert.equal(out.length, 1, "post is built (out records the attempt)");
  assert.equal(calls.make.length, 1, "Make called once");
  assert.equal(await kv.get(`count:${MONTH}`), "0", "monthly cap slot refunded (was 1)");
  assert.equal(await kv.get(`pday:${DAY}`), "0", "day-cap slot refunded by capUndo");
  assert.deepEqual(evKeys(kv), [], "ev: claim released so a later tick can retry");
  assert.ok((await guardWhats(kv)).includes("make_http_500"), "guard log records make_http_500");
});

test("F01 run__0: Make fetch throw does not abort the tick — second actor still posts", async () => {
  const kv = new KV();
  await kv.put("last:epl.goalbot.dev", iso(now - 60 * 60000));
  await kv.put("last:laliga.goalbot.dev", iso(now - 60 * 60000));
  const calls = installFetch({
    make: "throw", // stub throws for EVERY Make call: the tick must still attempt both actors' posts
    posts: {
      "epl.goalbot.dev": feedPost("epl.goalbot.dev", "3–1"),
      "laliga.goalbot.dev": feedPost("laliga.goalbot.dev", "3–0"),
    },
  });
  let threw = null;
  let out = null;
  try { out = await gbw.run(makeEnv(kv), false); } catch (e) { threw = e; }
  assert.equal(threw, null, "run() must not throw when the Make fetch throws");
  assert.equal(calls.make.length, 2, "both actors' posts attempted (tick continued past the throw)");
  assert.equal(await kv.get(`count:${MONTH}`), "0", "both monthly-cap slots refunded");
  assert.deepEqual(evKeys(kv), [], "both ev: claims released");
  assert.ok((await guardWhats(kv)).includes("make_fetch_fail"), "guard log records make_fetch_fail");
  assert.ok(out && out.length === 2, "both posts built");
});

test("F01 run__0: AP overflow HTTP 500 is not a post — ev claim released, day cap refunded", async () => {
  const kv = new KV();
  await kv.put("last:epl.goalbot.dev", iso(now - 60 * 60000));
  await kv.put(`count:${MONTH}`, "480"); // monthly cap spent -> AP overflow leg
  const calls = installFetch({ ap: "500", posts: { "epl.goalbot.dev": feedPost("epl.goalbot.dev", "4–1") } });
  const out = await gbw.run(makeEnv(kv), false);
  assert.equal(calls.ap.length, 1, "AP called once");
  assert.equal(calls.make.length, 0, "Make not called (AP leg taken)");
  assert.equal(out.length, 1, "post built");
  assert.equal(await kv.get(`count:${MONTH}`), "480", "monthly count untouched by the AP leg");
  assert.equal(await kv.get(`pday:${DAY}`), "0", "day-cap slot refunded by capUndo");
  assert.deepEqual(evKeys(kv), [], "ev: claim released so a later tick can retry");
  assert.ok((await guardWhats(kv)).includes("ap_http_500"), "guard log records ap_http_500");
});

test("F01 run__0: healthy Make 200 still posts (no regression) — claim held, cap spent", async () => {
  const kv = new KV();
  await kv.put("last:epl.goalbot.dev", iso(now - 60 * 60000));
  const calls = installFetch({ make: "ok", posts: { "epl.goalbot.dev": feedPost("epl.goalbot.dev", "5–1") } });
  const out = await gbw.run(makeEnv(kv), false);
  assert.equal(calls.make.length, 1, "Make called once");
  assert.equal(out.length, 1, "post built");
  assert.equal(await kv.get(`count:${MONTH}`), "1", "monthly cap slot consumed");
  assert.equal(evKeys(kv).length, 1, "ev: claim held (posted)");
});
