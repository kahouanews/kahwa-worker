// test-wg15-f03-yt-hyphen-teams.mjs — Phase 2 slice w16 (1 Dec 2026).
//
// Regression tests for trio brief kahwa-worker-wg15-F03.md
// (goalbot-worker.js, live main 33bfdf11, goalbot-worker.js blob 135c230f):
// ytParseTeams split hyphenated team names — its separator alternation had
// a bare "-" alternative, so the lazy first group matched the shortest split
// first and the hyphen inside "Paris Saint-Germain" was taken as the team
// separator: "Paris Saint-Germain vs Real Madrid" parsed as
// { a: "Paris Saint", b: "Germain vs Real Madrid" }, and ytRun published
// the press post with the garbled names.
//
// Fix: drop the bare "-" alternative (spaced " - ", scorelines "2-1" and
// "vs" still separate). An unspaced "A-B" title now returns null (skipped)
// instead of posting garbled teams.
//
// Loads the real goalbot-worker.js and appends a named export for
// ytParseTeams (the pattern used by test-decode-entities-banned.mjs).
// No network: global fetch is stubbed (YouTube RSS, everything else 404).
//
// Run:  node --test tests/test-wg15-f03-yt-hyphen-teams.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.GBW_SRC || "../goalbot-worker.js";

async function loadGbw() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "wg15-f03-"));
  const file = join(dir, "gbw-under-test.mjs");
  writeFileSync(file, src + "\nexport { ytParseTeams };\n");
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

const gbw = await loadGbw();

test("F03 ytParseTeams: hyphenated team with vs parses whole (no split inside the name)", () => {
  assert.deepEqual(gbw.ytParseTeams("Paris Saint-Germain vs Real Madrid"),
    { a: "Paris Saint-Germain", b: "Real Madrid", hs: undefined, as: undefined });
});

test("F03 ytParseTeams: hyphenated team with scoreline parses whole", () => {
  assert.deepEqual(gbw.ytParseTeams("Paris Saint-Germain 2-1 Real Madrid | Highlights"),
    { a: "Paris Saint-Germain", b: "Real Madrid", hs: "2", as: "1" });
});

test("F03 ytParseTeams: ordinary separators still work (spaced hyphen, vs, scoreline)", () => {
  assert.deepEqual(gbw.ytParseTeams("Real Madrid - Barcelona | Highlights"),
    { a: "Real Madrid", b: "Barcelona", hs: undefined, as: undefined });
  assert.deepEqual(gbw.ytParseTeams("Real Madrid vs Barcelona"),
    { a: "Real Madrid", b: "Barcelona", hs: undefined, as: undefined });
  assert.deepEqual(gbw.ytParseTeams("Real Madrid 2-1 Barcelona | Highlights"),
    { a: "Real Madrid", b: "Barcelona", hs: "2", as: "1" });
});

test("F03 ytParseTeams: unspaced A-B returns null (skipped, never garbled)", () => {
  assert.equal(gbw.ytParseTeams("Real Madrid-Barcelona | Highlights"), null);
});

test("F03 ytRun dry: PSG press conference posts with the correct team names", async () => {
  const kv = new KV();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("feeds/videos.xml")) {
      // The test video exists on the first channel only (as in reality);
      // the other channels' feeds are empty. (A stub returning it on every
      // channel would list it 6 times in a dry run once dry ytRun stops
      // writing the dedupe key — wg15-F04 — so keep this single-channel.)
      const xml = u.includes("channel_id=UCTv-XvfzLX3i4IGWAm4sbmA")
        ? ytXml("Press Conference | Paris Saint-Germain vs Real Madrid")
        : `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"></feed>`;
      return { ok: true, status: 200, json: async () => ({}), text: async () => (xml) };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => ("") };
  };
  const env = { STATE: kv, KV_BUDGET: "false" };
  const out = await gbw.ytRun(env, true);
  assert.equal(out.length, 1, "press post built");
  const msg = out[0].message;
  assert.ok(msg.includes("باريس سان جيرمان"), "full team name Paris Saint-Germain in the message: " + msg.slice(0, 120));
  assert.ok(msg.includes("ريال مدريد"), "Real Madrid in the message");
  assert.ok(!/Germain/i.test(msg), "no garbled 'Germain' fragment in the message");
  assert.ok(!/\bVs\b/.test(msg), "no leaked 'Vs' separator in the message");
});
