// test-wg15-f02-monthly-cap-nan.mjs — Phase 2 slice w16 (1 Dec 2026).
//
// Regression tests for trio brief kahwa-worker-wg15-F02.md
// (goalbot-worker.js, live main 33bfdf11, goalbot-worker.js blob 135c230f):
// a corrupt monthly counter (count:/count2:) or a non-numeric cap
// (MONTHLY_CAP/MONTHLY_CAP2) made parseInt yield NaN, and `NaN >= cap` is
// always false — the monthly cap never triggered. Worse, the counter write
// then stored the literal string "NaN", so the value never self-healed for
// the rest of the month. The same held for a corrupt apcount: value
// (`NaN < 900` is false, so the AP overflow leg was silently disabled).
//
// Fix (mirrors the send2() pattern already live in this file): coerce with
// Number.isFinite — corrupt counter -> 0, corrupt cap -> default — and
// guard-log "monthly_cap_nan" when a repair happens.
//
// Loads the real goalbot-worker.js (GBW_SRC env override for local runs).
// No network: global fetch is stubbed (Bluesky feed, YouTube RSS, ESPN/TSDB
// 404s, webhooks).
//
// Run:  node --test tests/test-wg15-f02-monthly-cap-nan.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.GBW_SRC || "../goalbot-worker.js";

async function loadGbw() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "wg15-f02-"));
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

const YT_CHANNELS = [
  "UCTv-XvfzLX3i4IGWAm4sbmA", "UCG5qGWdu8nIRZqJ_GgDwQ-w", "UCBJeMCIeLQos7wacox4hmLQ",
  "UC6UL29enLNe4mqwTfAyeNuw", "UCQsH5XtIc9hONE1BQjucM0g", "UCyGa1YEx9ST66rYrJTGIKOw",
];
const YT_XML = `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"><entry><yt:videoId>vid1</yt:videoId><title>Real Madrid 3-0 Barcelona | Highlights</title><link rel="alternate" href="https://www.youtube.com/watch?v=vid1"/><published>${iso(now - 30 * 60000)}</published></entry></feed>`;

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

// opts: { make, make2, runPost?: {actor, score} } — make/make2: "ok" (default)
function installFetch({ make = "ok", make2 = "ok", runPost = null } = {}) {
  const calls = { make: [], make2: [] };
  globalThis.fetch = async (url, o) => {
    const u = String(url);
    if (u.includes("getAuthorFeed")) {
      const q = new URL(u).searchParams;
      if (q.get("limit") === "100") return { ok: true, status: 200, json: async () => ({ feed: [] }) };
      const actor = q.get("actor");
      if (runPost && actor === runPost.actor) {
        return { ok: true, status: 200, json: async () => ({ feed: [{ post: {
          uri: `at://did:plc:test/app.bsky.feed.post/${runPost.score.replace(/[^0-9]/g, "")}`,
          indexedAt: iso(now - 5 * 60000),
          author: { handle: actor },
          record: { text: `🏁 FULLTIME — Real Madrid ${runPost.score} Barcelona. La Liga` },
        } }] }) };
      }
      return { ok: true, status: 200, json: async () => ({ feed: [] }) };
    }
    if (u.startsWith("https://make.example/hook")) {
      calls.make.push(u);
      return { ok: make === "ok", status: make === "ok" ? 200 : 500, json: async () => ({}), text: async () => ("") };
    }
    if (u.startsWith("https://make2.example/hook")) {
      calls.make2.push(u);
      return { ok: make2 === "ok", status: make2 === "ok" ? 200 : 500, json: async () => ({}), text: async () => ("") };
    }
    if (u.includes("feeds/videos.xml")) {
      return { ok: true, status: 200, json: async () => ({}), text: async () => (YT_XML) };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => ("") };
  };
  return calls;
}

const guardWhats = async (kv) => {
  try { return (JSON.parse((await kv.get("guard:log")) || "[]") || []).map((e) => e.what); } catch { return []; }
};

const gbw = await loadGbw();

test("F02 ytRun: corrupt count2 heals to 0 — post goes out, counter stored as 1 (never NaN)", async () => {
  const kv = new KV();
  for (const ch of YT_CHANNELS) await kv.put("ytinit:" + ch, "1");
  await kv.put(`count2:${MONTH}`, "CORRUPT");
  const calls = installFetch();
  const out = await gbw.ytRun(makeEnv(kv), false);
  assert.equal(out.length, 1, "highlights post built");
  assert.equal(calls.make2.length, 1, "Make2 called once");
  assert.equal(await kv.get(`count2:${MONTH}`), "1", "counter repaired to 0 then incremented to 1 (not \"NaN\")");
  assert.ok((await guardWhats(kv)).includes("monthly_cap_nan"), "guard log records monthly_cap_nan");
});

test("F02 ytRun: non-numeric MONTHLY_CAP2 repairs to the 450 default (cap still enforced)", async () => {
  const kv = new KV();
  for (const ch of YT_CHANNELS) await kv.put("ytinit:" + ch, "1");
  await kv.put(`count2:${MONTH}`, "0");
  const calls = installFetch();
  const out = await gbw.ytRun(makeEnv(kv, { MONTHLY_CAP2: "abc" }), false);
  assert.equal(out.length, 1, "post built (cap repaired, not bypassed)");
  assert.equal(calls.make2.length, 1, "Make2 called once");
  assert.equal(await kv.get(`count2:${MONTH}`), "1", "counter incremented normally");
  assert.ok((await guardWhats(kv)).includes("monthly_cap_nan"), "guard log records monthly_cap_nan");
});

test("F02 run__0: corrupt count: heals to 0 — post goes out, counter stored as 1 (never NaN)", async () => {
  const kv = new KV();
  await kv.put("last:epl.goalbot.dev", iso(now - 60 * 60000));
  await kv.put(`count:${MONTH}`, "NaN"); // the poisoned value the old code itself wrote
  const calls = installFetch({ runPost: { actor: "epl.goalbot.dev", score: "2–1" } });
  const out = await gbw.run(makeEnv(kv), false);
  assert.equal(out.length, 1, "post built");
  assert.equal(calls.make.length, 1, "Make called once");
  assert.equal(await kv.get(`count:${MONTH}`), "1", "counter repaired to 0 then incremented to 1 (not \"NaN\")");
  assert.ok((await guardWhats(kv)).includes("monthly_cap_nan"), "guard log records monthly_cap_nan");
});

test("F02 run__0: non-numeric MONTHLY_CAP repairs to the 480 default", async () => {
  const kv = new KV();
  await kv.put("last:epl.goalbot.dev", iso(now - 60 * 60000));
  await kv.put(`count:${MONTH}`, "0");
  const calls = installFetch({ runPost: { actor: "epl.goalbot.dev", score: "3–1" } });
  const out = await gbw.run(makeEnv(kv, { MONTHLY_CAP: "abc" }), false);
  assert.equal(out.length, 1, "post built (cap repaired, not bypassed)");
  assert.equal(calls.make.length, 1, "Make called once");
  assert.equal(await kv.get(`count:${MONTH}`), "1", "counter incremented normally");
  assert.ok((await guardWhats(kv)).includes("monthly_cap_nan"), "guard log records monthly_cap_nan");
});

test("F02 run__0: healthy cap still blocks at 480 (no regression)", async () => {
  const kv = new KV();
  await kv.put("last:epl.goalbot.dev", iso(now - 60 * 60000));
  await kv.put(`count:${MONTH}`, "480");
  const calls = installFetch({ runPost: { actor: "epl.goalbot.dev", score: "4–1" } });
  const out = await gbw.run(makeEnv(kv, { AP_OVERFLOW: "false" }), false);
  assert.equal(calls.make.length, 0, "Make not called (cap reached)");
  assert.equal(out.length, 1, "post built but not sent");
  assert.equal(await kv.get(`count:${MONTH}`), "480", "counter untouched");
});
