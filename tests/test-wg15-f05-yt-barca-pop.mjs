// test-wg15-f05-yt-barca-pop.mjs — Phase 2 slice w16 (1 Dec 2026).
//
// Regression tests for trio brief kahwa-worker-wg15-F05.md
// (goalbot-worker.js, live main 33bfdf11, goalbot-worker.js blob 135c230f):
// the YT_POP list kept the accented spelling "barça", but the matcher
// normalised diacritics away first (ytNorm strips ç -> c), and tested the
// normalised team string against the UN-normalised list — so
// ytNorm("Barça Getafe") = "barca getafe" contains neither "barcelona" nor
// "barça", the POP check failed, and a "Barça 3-0 Getafe | Highlights"
// video was skipped. The "barça" entry was dead code; "atlético" has the
// same shape but is harmless ("atletico" is also listed).
//
// Fix: normalise the list entries at comparison time
// (YT_POP.some((k) => n.includes(ytNorm(k)))), so every entry is tested in
// the same normal form as n.
//
// Loads the real goalbot-worker.js (GBW_SRC env override for local runs).
// No network: global fetch is stubbed (YouTube RSS, everything else 404).
//
// Run:  node --test tests/test-wg15-f05-yt-barca-pop.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.GBW_SRC || "../goalbot-worker.js";

async function loadGbw() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "wg15-f05-"));
  const file = join(dir, "gbw-under-test.mjs");
  writeFileSync(file, src);
  return import(pathToFileURL(file).href);
}

class KV {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.has(k) ? this.m.get(k) : null; }
  async put(k, v, o) { this.m.set(k, String(v)); }
  async delete(k) { this.m.delete(k); }
  async list() { return { keys: [] }; }
}

const now = Date.now();
const iso = (d) => new Date(d).toISOString();

function ytXml(title) {
  return `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"><entry><yt:videoId>vid1</yt:videoId><title>${title}</title><link rel="alternate" href="https://www.youtube.com/watch?v=vid1"/><published>${iso(now - 30 * 60000)}</published></entry></feed>`;
}

async function dryRun(gbw, title) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("feeds/videos.xml")) {
      // The test video exists on the first channel only (as in reality);
      // the other channels' feeds are empty. (A stub returning it on every
      // channel would list it 6 times in a dry run once dry ytRun stops
      // writing the dedupe key — wg15-F04 — so keep this single-channel.)
      const xml = u.includes("channel_id=UCTv-XvfzLX3i4IGWAm4sbmA")
        ? ytXml(title)
        : `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"></feed>`;
      return { ok: true, status: 200, json: async () => ({}), text: async () => (xml) };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => ("") };
  };
  return gbw.ytRun({ STATE: new KV(), KV_BUDGET: "false" }, true);
}

const gbw = await loadGbw();

test("F05 ytRun dry: 'Barça 3-0 Getafe | Highlights' posts (barça entry is live)", async () => {
  const out = await dryRun(gbw, "Barça 3-0 Getafe | Highlights");
  assert.equal(out.length, 1, "Barça-vs-minnow highlights video posts");
  assert.equal(out[0].kind, "highlights");
});

test("F05 ytRun dry: 'Barcelona 3-0 Getafe | Highlights' still posts (no regression)", async () => {
  const out = await dryRun(gbw, "Barcelona 3-0 Getafe | Highlights");
  assert.equal(out.length, 1, "Barcelona spelling still posts");
});

test("F05 ytRun dry: 'Atlético 2-0 Sevilla | Highlights' still posts (atletico twin)", async () => {
  const out = await dryRun(gbw, "Atlético 2-0 Sevilla | Highlights");
  assert.equal(out.length, 1, "Atlético spelling still posts via the atletico twin");
});

test("F05 ytRun dry: a non-POP pair still skips (no regression)", async () => {
  const out = await dryRun(gbw, "Getafe 1-0 Osasuna | Highlights");
  assert.equal(out.length, 0, "no POP team in either side -> skipped");
});
