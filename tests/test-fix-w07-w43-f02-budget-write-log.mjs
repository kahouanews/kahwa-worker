// Regression tests: w43-F02 — budgetClaim/budgetRefund swallow KV put
// failures (fix-everything w07, 1 Dec 2026). A failed write is now logged
// as budget_write_failed (key + op, never the value) so the divergence
// is countable; the return behaviour is unchanged (claim still returns
// the incremented count — the provider cap stays the backstop).
// Run: node tests/test-fix-w07-w43-f02-budget-write-log.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";
const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "w07-w43-f02-"));
const file = join(dir, "worker-under-test.mjs");
writeFileSync(file, src + "\nexport { budgetClaim, budgetRefund };\n");
const { budgetClaim, budgetRefund } = await import(pathToFileURL(file).href);

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function kvFailing() {
  return {
    async get() { return "3"; },
    async put() { throw new Error("KV down"); },
  };
}
function kvOk() {
  const m = new Map();
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
  };
}
function captureLogs(fn) {
  const logs = [];
  const orig = console.log;
  console.log = (...a) => { logs.push(a.join(" ")); };
  return fn().finally(() => { console.log = orig; }).then(() => logs);
}

{
  const logs = await captureLogs(() => budgetClaim({ KAHWA_STATE: kvFailing() }, "kahwa:shapeless-day:2026-12-01", 3600));
  check("failed claim write logs budget_write_failed with op claim",
    logs.some((l) => l.includes("budget_write_failed") && l.includes('"op":"claim"') && l.includes("kahwa:shapeless-day:2026-12-01")),
    logs.join(" | ").slice(0, 200));
}
{
  let n;
  const logs = await captureLogs(async () => { n = await budgetClaim({ KAHWA_STATE: kvFailing() }, "k", 3600); });
  check("failed claim still returns the incremented count (behaviour preserved)", n === 4, String(n));
}
{
  const logs = await captureLogs(() => budgetRefund({ KAHWA_STATE: kvFailing() }, "kahwa:hermoso-month:2026-12", 3600));
  check("failed refund write logs budget_write_failed with op refund",
    logs.some((l) => l.includes("budget_write_failed") && l.includes('"op":"refund"')),
    logs.join(" | ").slice(0, 200));
}
{
  const kv = kvOk();
  const logs = await captureLogs(async () => { await budgetClaim({ KAHWA_STATE: kv }, "k", 3600); await budgetRefund({ KAHWA_STATE: kv }, "k", 3600); });
  check("successful writes log nothing",
    !logs.some((l) => l.includes("budget_write_failed")), logs.join(" | ").slice(0, 200));
  check("successful claim+refund round-trips the counter", (await kv.get("k")) === "0");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
