// Regression test: kahwa-worker w36-F01 — the fact-date strip path must
// re-run the full writer gate (round-3 w06, 1 Dec 2026).
//
// A draft that fails fact-date-unsupported AND fails a later writer check
// (here: stale-framing) must fail the writer gate, not ship stripped.
// Fixtures: the N1 case from test-fact-date-2026-11-29.mjs (Guardian
// "this year" -> unsupported) plus a future-final clause whose source
// says the final is already over.
// Loads the real worker.js, appends a named export for runSlotPickChain
// (same pattern as tests/test-voho-photo.mjs), drives it with stubbed
// fetch (no network: no score claims, so no live lookup runs).
// Run: node --test tests/test-fix-w06-w36-f01-rerun-gate.mjs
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
  const dir = mkdtempSync(join(TMP, "w06-w36-f01-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { runSlotPickChain };\n");
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();

const N1_H = "يورغن ستراند لاررسن يدعم حملة التوعية بالسرطان";
const N1_B = "انضم المهاجم النرويجي يورغن ستراند لارسن إلى مؤسسة بروستات كانسر يو كيه للتوعية بالمرض. جاء ذلك بعد تشخيص إصابة والده أتل فيستر بمرض مميت في نوفمبر الجاري.";
const STALE = " وسيقام النهائي المقبل في مدريد بعد أيام.";
const ITEM = {
  title: "Jorgen Strand Larsen: dad and I have been best mates since I was a kid",
  description: "Jorgen Strand Larsen has joined forces with Prostate Cancer UK to raise awareness. His father Atle Wester was given a terminal diagnosis this year. Real Madrid won the Champions League final 2-0 on 28 November 2026.",
  pubDate: "2026-11-28T10:00:00Z",
};

async function runChain(text) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("network must not be used by this test"); };
  const saved = console.log;
  console.log = () => {};
  try {
    const cur = { ...ITEM, hash: "test-hash-1", matchKey: null, sourceName: "BBC" };
    return await worker.runSlotPickChain({}, cur, {}, 1, text, false,
      { matchKeySet: new Set(), rejectedMatchKeys: new Set() });
  } finally {
    console.log = saved;
    globalThis.fetch = realFetch;
  }
}

test("w36-F01: unsupported month + stale framing fails the writer gate (was shipped stripped)", async () => {
  const r = await runChain(N1_H + "\n\n" + N1_B + STALE);
  assert.equal(r.ok, false, "draft with a second writer defect must not ship stripped: " + JSON.stringify(r));
  assert.equal(r.reason, "stale-framing", JSON.stringify(r));
  assert.equal(r.failedAt, "writer", JSON.stringify(r));
});

test("w36-F01 control: unsupported month alone still ships stripped", async () => {
  const r = await runChain(N1_H + "\n\n" + N1_B);
  assert.equal(r.ok, true, "stripping the marker alone must still ship: " + JSON.stringify(r));
});
