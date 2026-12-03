// Regression tests: kahwa-worker round-9 RV-021 (P0, PARTIAL).
// budgetClaim took a caller-supplied TTL that was never derived from
// the window the key guards — a TTL shorter than the window would
// reset the counter mid-window and allow over-posting past the cap.
// No live caller does this today (day keys 48 h, month keys 40 d:
// callShapeless, callHermoso, searchYoucom), so the premature reset
// was NOT reachable before this fix; this is hardening against a
// future caller mistake. The TTL is now clamped UP to the minimum
// for the key's window (day 48 h, month 40 d); unknown keys keep the
// caller's TTL. The same clamp applies to budgetRefund, which writes
// the counter with the same TTL.
// Loads the real worker.js and appends named exports (same pattern as
// tests/test-fix-r9-rv026-rv027-rv030-budget.mjs). No live calls.
// Run: node --test tests/test-fix-r9-rv021-budget-ttl.mjs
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
  const dir = mkdtempSync(join(TMP, "r9-rv021-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { budgetRead, budgetClaim, budgetRefund };\n");
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();

function kvWith(seed = {}) {
  const m = new Map(Object.entries(seed));
  const puts = [];
  return {
    kv: {
      get: async (k) => (m.has(k) ? m.get(k) : null),
      put: async (k, v, opts) => { m.set(k, v); puts.push({ k, v, opts }); },
      delete: async (k) => { m.delete(k); },
    },
    m,
    puts,
  };
}

async function captureLogs(fn) {
  const saved = console.log;
  const lines = [];
  console.log = (...a) => { lines.push(a.join(" ")); };
  try { return { result: await fn(), lines }; }
  finally { console.log = saved; }
}

function events(lines, name) {
  return lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((o) => o && o.event === name);
}

const DAY = 48 * 3600;
const MONTH = 40 * 24 * 3600;

test("RV-021: day-key claim with a 1 h TTL is clamped up to 48 h (was: written as 1 h)", async () => {
  const { kv, puts } = kvWith({});
  const { result, lines } = await captureLogs(() => worker.budgetClaim({ KAHWA_STATE: kv }, "kahwa:shapeless-day:2026-12-03", 3600));
  assert.equal(result, 1, "count still increments");
  assert.equal(puts.length, 1);
  assert.equal(puts[0].opts.expirationTtl, DAY, "day key must never expire before its 48 h window");
  const ev = events(lines, "budget_ttl_clamped");
  assert.equal(ev.length, 1);
  assert.equal(ev[0].key, "kahwa:shapeless-day:2026-12-03");
  assert.equal(ev[0].ttlS, 3600);
  assert.equal(ev[0].ttl, DAY);
});

test("RV-021: month-key claim with a 1 h TTL is clamped up to 40 d (was: written as 1 h)", async () => {
  const { kv, puts } = kvWith({});
  const { result, lines } = await captureLogs(() => worker.budgetClaim({ KAHWA_STATE: kv }, "kahwa:hermoso-month:2026-12", 3600));
  assert.equal(result, 1);
  assert.equal(puts[0].opts.expirationTtl, MONTH);
  assert.equal(events(lines, "budget_ttl_clamped")[0]?.ttl, MONTH);
});

test("RV-021: youcom day-key claim with a 60 s TTL is clamped up to 48 h", async () => {
  const { kv, puts } = kvWith({});
  await worker.budgetClaim({ KAHWA_STATE: kv }, "kahwa:youcom-day:2026-12-03", 60);
  assert.equal(puts[0].opts.expirationTtl, DAY);
});

test("RV-021: day-key refund with a short TTL is clamped up too (refund writes the same counter)", async () => {
  const { kv, puts } = kvWith({ "kahwa:shapeless-day:2026-12-03": "3" });
  await worker.budgetRefund({ KAHWA_STATE: kv }, "kahwa:shapeless-day:2026-12-03", 60);
  assert.equal(puts[0].v, "2", "refund still decrements");
  assert.equal(puts[0].opts.expirationTtl, DAY);
});

test("RV-021 controls: TTLs at/above the floor are untouched, unknown keys keep the caller TTL", async () => {
  const { kv, puts } = kvWith({});
  const { lines: l1 } = await captureLogs(() => worker.budgetClaim({ KAHWA_STATE: kv }, "kahwa:shapeless-day:2026-12-03", 72 * 3600));
  assert.equal(puts[0].opts.expirationTtl, 72 * 3600, "a longer caller TTL must not be shortened");
  assert.equal(events(l1, "budget_ttl_clamped").length, 0, "no clamp, no log");
  const { lines: l2 } = await captureLogs(() => worker.budgetClaim({ KAHWA_STATE: kv }, "k", 3600));
  assert.equal(puts[1].opts.expirationTtl, 3600, "unknown keys keep the caller TTL");
  assert.equal(events(l2, "budget_ttl_clamped").length, 0);
  const { lines: l3 } = await captureLogs(() => worker.budgetClaim({ KAHWA_STATE: kv }, "kahwa:shapeless-month:2026-12", MONTH));
  assert.equal(puts[2].opts.expirationTtl, MONTH, "exact-floor TTL is unchanged");
  assert.equal(events(l3, "budget_ttl_clamped").length, 0);
});

test("RV-021 control: live callers already pass at-floor TTLs, so no live behaviour changes", async () => {
  // Every live caller today passes day 48 h / month 40 d (callShapeless,
  // callHermoso, searchYoucom) — the clamp is unreachable for them and
  // this test pins that the counts/TTLs they produce are unchanged.
  const { kv, puts } = kvWith({});
  assert.equal(await worker.budgetClaim({ KAHWA_STATE: kv }, "kahwa:shapeless-day:2026-12-03", DAY), 1);
  assert.equal(puts[0].opts.expirationTtl, DAY);
  assert.equal(await worker.budgetClaim({ KAHWA_STATE: kv }, "kahwa:shapeless-month:2026-12", MONTH), 1);
  assert.equal(puts[1].opts.expirationTtl, MONTH);
});
