// Phase 2 w15 — kahwa-worker-wg05-F01: translitName c-branch shadowed the
// R-table "ch"/"cz"/"cs" entries (Chelsea -> "كهيلسي", Czech -> "كزيكه").
// Fix: consult the R table BEFORE the bare-"c" branch, so "ch"/"cz"/"cs"
// follow the table; "c" before e/i/y still yields "س" (Celtic -> سيلتيك).
// Known trade-off (brief): Italian "ch" (Chiesa/Chiellini) follows the same
// table entry ("تش"), while the press writes bare "ك" — that convention is a
// trio decision, not covered here; the first verified-source path (enwiki /
// Wikidata label) bypasses phonOK, so those names still resolve there.
// Run: node tests/test-w15-wg05-F01.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { translitName, phonOK } from "../goalbot-worker.js";

test("ch/cz names follow the R table (no spurious كه)", () => {
  assert.equal(translitName("Chelsea"), "تشيلسي");
  assert.equal(translitName("Chukwueze"), "تشوكويزي");
  assert.equal(translitName("Chalobah"), "تشالوباه");
  assert.equal(translitName("Czech"), "تشيتش"); // table "cz"->تش + "ch"->تش; press "تشيك"
  assert.ok(!translitName("Chelsea").includes("كه"));
  assert.ok(!translitName("Charles").includes("كه"));
  assert.ok(translitName("Charles").startsWith("تش"));
});

test("c-before-e/i/y still yields س (control)", () => {
  assert.equal(translitName("Celtic"), "سيلتيك");
  assert.equal(translitName("Schmidt"), "شميدت");
});

test("phonOK now accepts the correct Arabic candidates at the gates", () => {
  assert.equal(phonOK("Chelsea", "تشيلسي", 0.65), true);
  assert.equal(phonOK("Charles", "تشارلز", 0.65), true);
  assert.equal(phonOK("Chukwueze", "تشوكويزي", 0.65), true);
  assert.equal(phonOK("Chalobah", "تشالوباه", 0.65), true);
  assert.equal(phonOK("Chicago", "شيكاغو", 0.65), true);
  assert.equal(phonOK("Czech", "تشيك", 0.4), true); // was <0.40 before the fix
  assert.equal(phonOK("Czech", "تشيك", 0.5), true);
});
