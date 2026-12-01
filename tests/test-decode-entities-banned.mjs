// test-decode-entities-banned.mjs — wave 6 agent w6w05 (1 Dec 2026).
//
// Regression tests for kahwa-worker worker.js L397-415 (live main 5a39d342):
//   1. decodeEntities amp-last (Opus Q-001 pass 4 P2-8, APPLY4 hunk 1):
//      decoding &amp; first re-scanned its output, so "&amp;lt;b&amp;gt;"
//      became a real "<b>" tag and was stripped by stripTags/cleanText.
//   2. decodeEntities &nbsp; (agent-added, same function): the named
//      non-breaking space survived verbatim into post text while the
//      numeric form &#160; was already decoded — now both become a space.
//      "&amp;nbsp;" stays literal (no double-decode, consistent with amp-last).
//   3. containsBanned whole-word lookarounds (Opus Q-001 P1-3, APPLY4 hunk 2):
//      raw includes() banned "Real Madrid" (mad in madrid), "details"/"fails"
//      (ils), "Maeda" (aed) and "quae" (uae) — legitimate stories dropped.
//
// Loads the real worker.js source, appends named exports for the functions
// under test, and drives them directly. No network, no KV, no publishing.
//
// Run:  node --test tests/test-decode-entities-banned.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";

function loadWorker() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "decode-banned-test-"));
  const file = join(dir, "worker-under-test.mjs");
  // The worker file is a single ES module with `export default`.
  // Append named exports for the functions under test; nothing else
  // in the source is changed.
  const extra = "\nexport { decodeEntities, containsBanned, cleanText };\n";
  writeFileSync(file, src + extra);
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();

// --- 1. decodeEntities amp-last (APPLY4 hunk 1) ---
test("decodeEntities: double-encoded entities stay literal (amp-last)", () => {
  assert.equal(worker.decodeEntities("&amp;lt;b&amp;gt;"), "&lt;b&gt;");
  assert.equal(worker.decodeEntities("&amp;#39;"), "&#39;");
  assert.equal(worker.decodeEntities("&amp;quot;"), "&quot;");
});

test("decodeEntities: single-encoded entities still decode", () => {
  assert.equal(worker.decodeEntities("&lt;b&gt;"), "<b>");
  assert.equal(worker.decodeEntities("a &amp; b"), "a & b");
  assert.equal(worker.decodeEntities("&amp;"), "&");
  assert.equal(worker.decodeEntities("&quot;hi&quot;"), '"hi"');
  assert.equal(worker.decodeEntities("&apos;x&apos;"), "'x'");
  assert.equal(worker.decodeEntities("&#39;"), "'");
  assert.equal(worker.decodeEntities("&#x27;"), "'");
  assert.equal(worker.decodeEntities("&#65;"), "A");
  assert.equal(worker.decodeEntities("&#x41;"), "A");
  assert.equal(worker.decodeEntities("hello world"), "hello world");
});

test("decodeEntities: double-encoded tag survives cleanText (no strip)", () => {
  // Old order: "&amp;lt;b&amp;gt;" -> "<b>" -> stripTags removed it.
  assert.equal(worker.cleanText("&amp;lt;b&amp;gt;"), "&lt;b&gt;");
});

// --- 2. decodeEntities &nbsp; (agent-added) ---
test("decodeEntities: named &nbsp; becomes a space", () => {
  assert.equal(worker.decodeEntities("a&nbsp;b"), "a b");
  assert.equal(worker.decodeEntities("a&NBSP;b"), "a b");
  assert.equal(worker.decodeEntities("a&#160;b"), "a b");
  assert.equal(worker.cleanText("a&nbsp;b"), "a b");
});

test("decodeEntities: double-encoded &nbsp; stays literal (no double-decode)", () => {
  assert.equal(worker.decodeEntities("&amp;nbsp;"), "&nbsp;");
});

// --- 3. containsBanned whole-word (APPLY4 hunk 2) ---
test("containsBanned: substring false positives must NOT ban", () => {
  for (const s of [
    "Real Madrid win the clasico",
    "Atletico Madrid draw",
    "details of the match",
    "he fails to score",
    "the details",
    "fails",
    "quae",
    "moroccan star",
    "Maeda scores the winner for Celtic",
    "Daizen Maeda on target",
    "The team trails by two goals",
    "Nails it from the spot",
    "Player signs new deal with club",
  ]) assert.equal(worker.containsBanned(s), false, s);
});

test("containsBanned: genuine bans still ban", () => {
  for (const s of [
    "Morocco wins",
    "المغرب يفوز",
    "المغربي يسجل",
    "الإمارات",
    "الامارات",
    "الجزائر",
    "الجزائري",
    "israel",
    "إسرائيل",
    "اسرائيل",
    "uae",
    "price 100 MAD",
    "MAD",
    "ILS",
    "AED",
    "DZD",
    "أشلاء",
    "جثة ممزقة",
    "ذبح",
    "قطع رأس",
    "UAE announces new league deal",
    "Israel FA confirms friendly",
    "Transfer fee quoted in AED",
  ]) assert.equal(worker.containsBanned(s), true, s);
});
