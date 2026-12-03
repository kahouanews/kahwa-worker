// Regression tests: kahwa-worker round-9 RV-026 + RV-027 + RV-030.
// RV-026: budgetRead returned silent 0 on a corrupt value / KV error,
// masking corruption and letting the counter restart at 0 (over-posting
// up to the cap again). It now returns -1 + logs budget_read_corrupt,
// cap gates fail CLOSED on a negative read, and claim/refund refuse to
// write over a corrupt counter.
// RV-027: budget keys are UTC day/month. Shapeless UTC was VERIFIED
// against the vendor docs (shapelessai.com/docs: "counted on the UTC
// day and month"); Hermoso month TZ is UNVERIFIED (no monthly reset in
// the vendor docs) and stays a UTC-month approximation bounded by the
// provider 402. The reset-boundary helpers are pinned to UTC here.
// RV-030: the Shapeless/Hermoso connection/page-ID fallback maps are
// load-bearing today (no SHAPELESS_CONN_* vars exist live;
// FB_PAGE_ID_NEWS/SPORTS are still REPLACE_WITH_* placeholders and
// FB_PAGE_ID_HAYA does not exist). Every fallback use is now logged
// (shapeless_conn_fallback / hermoso_page_fallback, page only).
// Loads the real worker.js and appends named exports (same pattern as
// tests/test-fix-w07-w43-f02-budget-write-log.mjs). No live calls.
// Run: node --test tests/test-fix-r9-rv026-rv027-rv030-budget.mjs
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
  const dir = mkdtempSync(join(TMP, "r9-rv026-rv027-rv030-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { budgetRead, budgetClaim, budgetRefund, shapelessConnFor, hermosoPageIdFor, utcDayKey, utcMonthKey, nextUtcMidnightMs, nextMonthStartMs, callShapeless, callHermoso };\n");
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

// --- RV-026: budgetRead ---

test("RV-026: non-numeric KV value reads as -1 and logs budget_read_corrupt (was silent 0)", async () => {
  const { kv } = kvWith({ "kahwa:shapeless-day:2026-12-03": "abc" });
  const { result, lines } = await captureLogs(() => worker.budgetRead({ KAHWA_STATE: kv }, "kahwa:shapeless-day:2026-12-03"));
  assert.equal(result, -1, "corrupt value must read as the -1 sentinel, not 0");
  const ev = events(lines, "budget_read_corrupt");
  assert.equal(ev.length, 1);
  assert.equal(ev[0].reason, "corrupt_value");
  assert.equal(ev[0].key, "kahwa:shapeless-day:2026-12-03");
  assert.ok(!lines.some((l) => l.includes("abc")), "the corrupt value itself must never be logged");
});

test("RV-026: KV read error reads as -1 and logs budget_read_corrupt (was silent 0)", async () => {
  const kv = { get: async () => { throw new Error("KV down"); }, put: async () => {} };
  const { result, lines } = await captureLogs(() => worker.budgetRead({ KAHWA_STATE: kv }, "kahwa:shapeless-day:2026-12-03"));
  assert.equal(result, -1);
  assert.equal(events(lines, "budget_read_corrupt")[0]?.reason, "kv_error");
});

test("RV-026: negative stored value reads as -1 (was silently mapped to 0)", async () => {
  const { kv } = kvWith({ k: "-3" });
  const { result, lines } = await captureLogs(() => worker.budgetRead({ KAHWA_STATE: kv }, "k"));
  assert.equal(result, -1);
  assert.equal(events(lines, "budget_read_corrupt").length, 1);
});

test("RV-026 controls: valid values unchanged ('3'->3, missing->0, '10.5'->10 truncation as before)", async () => {
  const { kv } = kvWith({ a: "3", c: "10.5" });
  assert.equal(await worker.budgetRead({ KAHWA_STATE: kv }, "a"), 3);
  assert.equal(await worker.budgetRead({ KAHWA_STATE: kv }, "missing"), 0);
  assert.equal(await worker.budgetRead({ KAHWA_STATE: kv }, "c"), 10);
  assert.equal(await worker.budgetRead({}, "a"), 0, "no KV binding still reads 0");
});

test("RV-026: claim over a corrupt counter is blocked and writes nothing (was: reset to 1)", async () => {
  const { kv, m, puts } = kvWith({ k: "abc" });
  const { result, lines } = await captureLogs(() => worker.budgetClaim({ KAHWA_STATE: kv }, "k", 3600));
  assert.equal(result, -1);
  assert.equal(events(lines, "budget_claim_blocked").length, 1);
  assert.equal(m.get("k"), "abc", "corrupt value must not be overwritten");
  assert.equal(puts.length, 0, "no write may launder the corruption");
});

test("RV-026: refund over a corrupt counter is blocked and writes nothing (was: wrote 0)", async () => {
  const { kv, m, puts } = kvWith({ k: "abc" });
  const { lines } = await captureLogs(() => worker.budgetRefund({ KAHWA_STATE: kv }, "k", 3600));
  assert.equal(events(lines, "budget_refund_blocked").length, 1);
  assert.equal(m.get("k"), "abc");
  assert.equal(puts.length, 0);
});

test("RV-026 controls: claim/refund over valid counters behave as before", async () => {
  const { kv, m } = kvWith({ k: "3" });
  assert.equal(await worker.budgetClaim({ KAHWA_STATE: kv }, "k", 3600), 4);
  assert.equal(m.get("k"), "4");
  await worker.budgetRefund({ KAHWA_STATE: kv }, "k", 3600);
  assert.equal(m.get("k"), "3");
});

// --- RV-026: fail-closed cap gates ---

test("RV-026: Shapeless day gate fails CLOSED on a corrupt day counter", async () => {
  const dayKey = "kahwa:shapeless-day:" + worker.utcDayKey();
  const { kv } = kvWith({ [dayKey]: "not-a-number" });
  const env = { KAHWA_STATE: kv, SHAPELESS_KEY: "k-test" };
  const { result, lines } = await captureLogs(() => worker.callShapeless(env, "news", "hello", Date.now(), ""));
  assert.equal(result.ok, false);
  assert.equal(result.status, 402, "corrupt counter must block like an exhausted cap: " + JSON.stringify(result));
  assert.equal(result.detail, "shapeless: daily budget unreadable");
  assert.equal(events(lines, "budget_read_corrupt").length, 1);
});

test("RV-026: Hermoso month gate fails CLOSED on a corrupt month counter", async () => {
  const monthKey = "kahwa:hermoso-month:" + worker.utcMonthKey();
  const { kv } = kvWith({ [monthKey]: "xx" });
  const env = { KAHWA_STATE: kv, HERMOSO_KEY: "k-test" };
  const res = await worker.callHermoso(env, "news", "hello", Date.now(), "");
  assert.equal(res.ok, false);
  assert.equal(res.status, 402, "corrupt counter must block: " + JSON.stringify(res));
  assert.equal(res.detail, "hermoso: monthly budget unreadable");
});

// --- RV-027: UTC reset boundaries ---

test("RV-027: day reset boundary is UTC midnight, not local midnight", () => {
  // 23:30 UTC on 3 Dec -> next reset is 00:00 UTC on 4 Dec.
  const nowMs = Date.UTC(2026, 11, 3, 23, 30, 0);
  assert.equal(worker.nextUtcMidnightMs(nowMs), Date.UTC(2026, 11, 4, 0, 0, 0));
  // 00:30 UTC on 3 Dec -> next reset is 00:00 UTC on 4 Dec (not "today").
  assert.equal(worker.nextUtcMidnightMs(Date.UTC(2026, 11, 3, 0, 30, 0)), Date.UTC(2026, 11, 4, 0, 0, 0));
});

test("RV-027: month reset boundary is the 1st of next UTC month", () => {
  assert.equal(worker.nextMonthStartMs(Date.UTC(2026, 11, 15, 12, 0, 0)), Date.UTC(2027, 0, 1, 0, 0, 0));
  assert.equal(worker.nextMonthStartMs(Date.UTC(2026, 0, 31, 23, 59, 0)), Date.UTC(2026, 1, 1, 0, 0, 0));
});

test("RV-027: day/month keys are UTC (ISO) dates", () => {
  assert.match(worker.utcDayKey(), /^\d{4}-\d{2}-\d{2}$/);
  assert.match(worker.utcMonthKey(), /^\d{4}-\d{2}$/);
  assert.equal(worker.utcDayKey(), new Date().toISOString().slice(0, 10));
  assert.equal(worker.utcMonthKey(), new Date().toISOString().slice(0, 7));
});

// --- RV-030: fallback logging + env override precedence ---

test("RV-030: Shapeless env var wins; placeholder/unset falls back AND logs", async () => {
  const { lines: l1 } = await captureLogs(async () => {
    assert.equal(worker.shapelessConnFor({ SHAPELESS_CONN_NEWS: "conn-from-env" }, "news"), "conn-from-env");
  });
  assert.equal(events(l1, "shapeless_conn_fallback").length, 0, "env hit must not log a fallback");
  const { result, lines } = await captureLogs(async () => worker.shapelessConnFor({ SHAPELESS_CONN_NEWS: "REPLACE_WITH_NEWS" }, "news"));
  assert.equal(result, "c27c9864-3383-4e89-8ee1-0d964eb0660f", "placeholder var must fall through to the map");
  const ev = events(lines, "shapeless_conn_fallback");
  assert.equal(ev.length, 1);
  assert.equal(ev[0].page, "news");
  const { result: r2, lines: l2 } = await captureLogs(async () => worker.shapelessConnFor({}, "haya"));
  assert.equal(r2, "be80bab3-0559-450e-aa4f-15f5006e9bbf");
  assert.equal(events(l2, "shapeless_conn_fallback")[0]?.page, "haya");
  assert.equal(worker.shapelessConnFor({}, "nope"), "", "unknown page still resolves empty");
});

test("RV-030: Hermoso env var wins; placeholder/unset falls back AND logs", async () => {
  const { lines: l1 } = await captureLogs(async () => {
    assert.equal(worker.hermosoPageIdFor({ FB_PAGE_ID_NEWS: "999" }, "news"), "999");
  });
  assert.equal(events(l1, "hermoso_page_fallback").length, 0);
  const { result, lines } = await captureLogs(async () => worker.hermosoPageIdFor({ FB_PAGE_ID_NEWS: "REPLACE_WITH_NEWS_PAGE_ID" }, "news"));
  assert.equal(result, "1421674611030655", "placeholder var must fall through to the map");
  assert.equal(events(lines, "hermoso_page_fallback")[0]?.page, "news");
  // Haya has no live var at all (only FB_PAGE_ID_TECH exists, for the
  // direct-posting path) — the map is the only source, and it must log.
  const { result: r2, lines: l2 } = await captureLogs(async () => worker.hermosoPageIdFor({ FB_PAGE_ID_TECH: "1319960804543916" }, "haya"));
  assert.equal(r2, "1319960804543916", "haya must resolve via the map even when FB_PAGE_ID_TECH is set");
  assert.equal(events(l2, "hermoso_page_fallback")[0]?.page, "haya");
});
