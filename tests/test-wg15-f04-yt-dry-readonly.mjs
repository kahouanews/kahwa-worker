// test-wg15-f04-yt-dry-readonly.mjs — Phase 2 slice w16 (1 Dec 2026).
//
// Regression tests for trio brief kahwa-worker-wg15-F04.md
// (goalbot-worker.js, live main 33bfdf11, goalbot-worker.js blob 135c230f):
// (a) dry-mode ytRun wrote the fixture dedupe key ytm:h|p:<teams> with NO
// TTL, while the live path wrote the same key with a 24h TTL — a key written
// by a dry run never expired, so the fixture's highlights/press post was
// skipped on every later live run, forever (until a manual KV delete).
// Every other dry path in the file is read-only, and the ?dry=1 comment
// describes dry runs as "read-only".
// (b) the dry entry point ?yt=1 was ungated — no x-kahwa-key check, unlike
// the neighbouring ?name= test endpoint — so anyone hitting the public
// worker URL with ?yt=1 could poison fixtures fresh at that moment.
//
// Fix: (a) dry ytRun writes no dedupe state at all (just `continue` after
// pushing the preview); (b) ?yt=1 requires x-kahwa-key = QUOTA_KEY, like
// ?name=.
//
// Loads the real goalbot-worker.js (GBW_SRC env override for local runs).
// No network: global fetch is stubbed (YouTube RSS, everything else 404).
//
// Run:  node --test tests/test-wg15-f04-yt-dry-readonly.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.GBW_SRC || "../goalbot-worker.js";

async function loadGbw() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "wg15-f04-"));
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
const YT_XML = `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"><entry><yt:videoId>vid1</yt:videoId><title>Real Madrid 3-0 Barcelona | Highlights</title><link rel="alternate" href="https://www.youtube.com/watch?v=vid1"/><published>${iso(now - 30 * 60000)}</published></entry></feed>`;
const YT_EMPTY = `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"></feed>`;

function installFetch() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("feeds/videos.xml")) {
      // The test video exists on the first channel only (as in reality);
      // the other channels' feeds are empty.
      const xml = u.includes("channel_id=UCTv-XvfzLX3i4IGWAm4sbmA") ? YT_XML : YT_EMPTY;
      return { ok: true, status: 200, json: async () => ({}), text: async () => (xml) };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => ("") };
  };
}

const gbw = await loadGbw();

test("F04 ytRun dry: preview builds the post but writes NO dedupe state", async () => {
  const kv = new KV();
  installFetch();
  const out = await gbw.ytRun({ STATE: kv, KV_BUDGET: "false" }, true);
  assert.equal(out.length, 1, "dry preview builds the highlights post");
  assert.deepEqual(kv.puts, [], "dry run performs zero KV writes (no permanent ytm: key)");
  assert.equal([...kv.m.keys()].filter((k) => k.startsWith("ytm:")).length, 0, "no ytm: dedupe key written");
});

test("F04 ytRun live: the same fixture DOES write the dedupe key with a 24h TTL (no regression)", async () => {
  const kv = new KV();
  for (const ch of ["UCTv-XvfzLX3i4IGWAm4sbmA", "UCG5qGWdu8nIRZqJ_GgDwQ-w", "UCBJeMCIeLQos7wacox4hmLQ", "UC6UL29enLNe4mqwTfAyeNuw", "UCQsH5XtIc9hONE1BQjucM0g", "UCyGa1YEx9ST66rYrJTGIKOw"]) await kv.put("ytinit:" + ch, "1");
  installFetch();
  const env = { STATE: kv, KV_BUDGET: "false", HIGHLIGHTS: "true", ENABLED2: "false" };
  const out = await gbw.ytRun(env, false);
  assert.equal(out.length, 1, "live run builds the highlights post");
  const mk = kv.puts.find((p) => p.k.startsWith("ytm:"));
  assert.ok(mk, "live run writes the ytm: dedupe key");
  assert.equal(mk.opts && mk.opts.expirationTtl, 86400, "live ytm: key carries the 24h TTL");
});

test("F04 endpoint: ?yt=1 without x-kahwa-key is 403", async () => {
  const kv = new KV();
  installFetch();
  const env = { STATE: kv, KV_BUDGET: "false", QUOTA_KEY: "test-quota-key" };
  const res = await gbw.default.fetch(new Request("https://x/?yt=1"), env);
  assert.equal(res.status, 403, "unauthenticated ?yt=1 is rejected");
});

test("F04 endpoint: ?yt=1 with x-kahwa-key returns the dry preview and writes nothing", async () => {
  const kv = new KV();
  installFetch();
  const env = { STATE: kv, KV_BUDGET: "false", QUOTA_KEY: "test-quota-key" };
  const res = await gbw.default.fetch(new Request("https://x/?yt=1", { headers: { "x-kahwa-key": "test-quota-key" } }), env);
  assert.equal(res.status, 200, "authenticated ?yt=1 succeeds");
  const body = await res.json();
  assert.equal(Array.isArray(body) ? body.length : -1, 1, "dry preview lists the fresh highlights post");
  assert.deepEqual(kv.puts, [], "authenticated dry preview still writes nothing to KV");
});
