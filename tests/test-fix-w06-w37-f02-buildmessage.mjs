// Regression test: kahwa-worker w37-F02 — buildMessage truncation must
// cut at the last whitespace, never inside a scoreline, never split a
// surrogate pair, and must re-check the cap and trim the headline too
// (round-3 w06, 1 Dec 2026).
// Loads the real worker.js, appends a named export for buildMessage
// (same pattern as tests/test-voho-photo.mjs). Pure function, no fetch.
// Run: node --test tests/test-fix-w06-w37-f02-buildmessage.mjs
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
  const dir = mkdtempSync(join(TMP, "w06-w37-f02-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { buildMessage };\n");
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();
const MAX = 600;

// Exactly n chars of repeating "كلمة " (sliced) — Arabic filler with
// whitespace every 5 chars, so a safe cut has somewhere to land.
function filler(n) {
  return "كلمة ".repeat(Math.ceil(n / 5)).slice(0, n);
}

// The naive (pre-fix) cut index inside the body: the message overhead is
// emoji(2) + " "(1) + "\n\n"(2) + "\n\n"(2) + hashtag(10) = 17 chars.
function naiveCutIndex(headline, body) {
  const over = headline.length + body.length + 17 - MAX;
  return body.length - over - 1;
}

function hasLoneSurrogate(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      if (i + 1 >= s.length || !(s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) <= 0xdfff)) return true;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return true;
    }
  }
  return false;
}

const HEADLINE = "ريال مدريد يفوز على برشلونة في قمة مثيرة";

test("w37-F02: score is never cut to '3…' (was 'بنتيجة 3…')", () => {
  // Place "3-1" so the naive cut lands inside it: the naive slice ends
  // with "3" and the old code appended "…" -> "3…".
  const cut = naiveCutIndex(HEADLINE, "");
  const scoreAt = cut - 1; // "3" sits at cut-1, "-" at cut
  const pre = filler(scoreAt - "بنتيجة ".length);
  const body = pre + "بنتيجة 3-1 في المباراة" + " وتستمر التغطية" + filler(120);
  assert.ok(body.indexOf("3-1") <= cut && cut < body.indexOf("3-1") + 3,
    "fixture must straddle the naive cut (sanity): cut=" + cut + " scoreAt=" + body.indexOf("3-1"));
  const naive = body.slice(0, Math.max(0, cut)).trimEnd() + "…";
  assert.ok(naive.includes("3…"), "fixture sanity: naive cut really corrupts the score: ..." + naive.slice(-12));
  const msg = worker.buildMessage("sports", HEADLINE, body, "BBC");
  assert.ok(msg.length <= MAX, "over cap: " + msg.length);
  // The score must survive whole or be dropped whole — never cut
  // mid-score ("3…" / "3-…"). Here the safe cut drops it cleanly.
  assert.ok(!msg.includes("3…"), "must not contain '3…': ..." + msg.slice(-60));
  assert.ok(!/\d…/.test(msg), "no digit cut to an ellipsis: ..." + msg.slice(-60));
  assert.ok(!/[-–]…/.test(msg), "no dash cut to an ellipsis: ..." + msg.slice(-60));
  assert.ok(msg.includes("بنتيجة"), "the sentence keeps its lead-in");
});

test("w37-F02: score before the cut point survives whole", () => {
  const body = "فاز ريال مدريد بنتيجة 3-1 في المباراة" + filler(600);
  const msg = worker.buildMessage("sports", HEADLINE, body, "BBC");
  assert.ok(msg.length <= MAX, "over cap: " + msg.length);
  assert.ok(msg.includes("3-1"), "a score clear of the cut must survive: ..." + msg.slice(0, 80));
});

test("w37-F02: no lone surrogate at the cut point", () => {
  const cut = naiveCutIndex(HEADLINE, "");
  // 😀 occupies [cut-1, cut+1): its high surrogate is the last char
  // the naive slice keeps.
  const body = filler(cut - 1) + "😀" + " مباراة كبيرة" + filler(120);
  const msg = worker.buildMessage("sports", HEADLINE, body, "BBC");
  assert.ok(msg.length <= MAX, "over cap: " + msg.length);
  assert.equal(hasLoneSurrogate(msg), false, "lone surrogate in output: " + JSON.stringify(msg.slice(-30)));
});

test("w37-F02: over-limit headline is trimmed to the cap (was 607 chars)", () => {
  const longHeadline = "أ".repeat(590);
  const msg = worker.buildMessage("sports", longHeadline, "نص قصير للاختبار.", "BBC");
  assert.ok(msg.length <= MAX, "over cap: " + msg.length + " (was 607)");
  assert.ok(msg.includes("…"), "trimmed headline must end with an ellipsis");
  assert.equal(msg.includes(longHeadline), false, "full 590-char headline must not survive");
});

test("w37-F02 control: short post is byte-identical (no truncation)", () => {
  const msg = worker.buildMessage("sports", "عنوان قصير", "نص قصير.", "BBC");
  assert.equal(msg, "⚽ عنوان قصير\n\nنص قصير.\n\n#قهوة_سبور");
});

test("w37-F02 control: under-cap post keeps its scoreline untouched", () => {
  const msg = worker.buildMessage("sports", HEADLINE, "فاز ريال مدريد بنتيجة 3-1 في المباراة.", "BBC");
  assert.ok(msg.includes("3-1"));
  assert.ok(msg.length <= MAX);
});
