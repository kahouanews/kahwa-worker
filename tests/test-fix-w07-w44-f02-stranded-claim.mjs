// Regression tests: w44-F02 — network throw after the budget claim never
// refunds in callShapeless + callHermoso (fix-everything w07, 1 Dec 2026).
// The timer abort now refunds the claim (the provider 402 arm is the
// backstop if the post actually landed) and every stranded claim is
// logged as budget_claim_stranded; other network errors keep the claim
// (goalbot rule for unknown outcomes) but are still logged.
// Run: node tests/test-fix-w07-w44-f02-stranded-claim.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";
const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "w07-w44-f02-"));
const file = join(dir, "worker-under-test.mjs");
writeFileSync(file, src + "\nexport { callShapeless, callHermoso };\n");
const { callShapeless, callHermoso } = await import(pathToFileURL(file).href);

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function kvMock() {
  const m = new Map();
  return { store: m, async get(k) { return m.has(k) ? m.get(k) : null; }, async put(k, v) { m.set(k, v); }, async delete(k) { m.delete(k); } };
}
const realFetch = globalThis.fetch;
const realLog = console.log;
async function runLogged(fn) {
  const logs = [];
  console.log = (...a) => { logs.push(a.join(" ")); };
  try { const r = await fn(); return { r, logs }; } finally { console.log = realLog; }
}
const dayKey = "kahwa:shapeless-day:" + new Date().toISOString().slice(0, 10);
const monthKey = "kahwa:shapeless-month:" + new Date().toISOString().slice(0, 7);
const hMonthKey = "kahwa:hermoso-month:" + new Date().toISOString().slice(0, 7);
const abortErr = () => new DOMException("The operation timed out.", "AbortError");

{
  // Shapeless create aborts: claim refunded, stranded logged.
  const kv = kvMock();
  globalThis.fetch = async () => { throw abortErr(); };
  const { r, logs } = await runLogged(() => callShapeless(
    { KAHWA_STATE: kv, SHAPELESS_KEY: "k", SHAPELESS_CONN_NEWS: "conn-news" }, "news", "msg", Date.now() + 300000));
  globalThis.fetch = realFetch;
  check("shapeless abort returns code:network", r.ok === false && r.code === "network", JSON.stringify(r));
  check("shapeless abort refunds the day+month claims (were stranded at 1)",
    (await kv.get(dayKey)) === "0" && (await kv.get(monthKey)) === "0",
    `day=${await kv.get(dayKey)} month=${await kv.get(monthKey)}`);
  check("shapeless abort logs budget_claim_stranded",
    logs.some((l) => l.includes("budget_claim_stranded") && l.includes('"leg":"shapeless"')), logs.join(" | ").slice(0, 200));
}
{
  // Shapeless create throws TypeError: claim kept, stranded logged.
  const kv = kvMock();
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
  const { r, logs } = await runLogged(() => callShapeless(
    { KAHWA_STATE: kv, SHAPELESS_KEY: "k", SHAPELESS_CONN_NEWS: "conn-news" }, "news", "msg", Date.now() + 300000));
  globalThis.fetch = realFetch;
  check("shapeless TypeError returns code:network", r.ok === false && r.code === "network", JSON.stringify(r));
  check("shapeless TypeError keeps the claim (unknown outcome, goalbot rule)",
    (await kv.get(dayKey)) === "1" && (await kv.get(monthKey)) === "1",
    `day=${await kv.get(dayKey)} month=${await kv.get(monthKey)}`);
  check("shapeless TypeError still logs budget_claim_stranded",
    logs.some((l) => l.includes("budget_claim_stranded")), logs.join(" | ").slice(0, 200));
}
{
  // Hermoso create aborts: claim refunded, stranded logged.
  const kv = kvMock();
  globalThis.fetch = async () => { throw abortErr(); };
  const { r, logs } = await runLogged(() => callHermoso(
    { KAHWA_STATE: kv, HERMOSO_KEY: "k", FB_PAGE_ID_NEWS: "111" }, "news", "msg", Date.now() + 300000));
  globalThis.fetch = realFetch;
  check("hermoso abort returns code:network", r.ok === false && r.code === "network", JSON.stringify(r));
  check("hermoso abort refunds the month claim (was stranded at 1)",
    (await kv.get(hMonthKey)) === "0", `month=${await kv.get(hMonthKey)}`);
  check("hermoso abort logs budget_claim_stranded",
    logs.some((l) => l.includes("budget_claim_stranded") && l.includes('"leg":"hermoso"')), logs.join(" | ").slice(0, 200));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
