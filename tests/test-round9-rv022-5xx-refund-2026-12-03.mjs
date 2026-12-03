// Round 9 RV-022 (P1, PARTIAL) — budgetRefund only on 402/429/auth/
// no-id: a 5xx (or 408) error response from Shapeless/Hermoso kept the
// budget claim, burning scarce free caps (Shapeless 10/day, Hermoso
// 5/month) on provider outages — even though a 5xx/408 IS a definitive
// error response (the provider answered, no post id came back), unlike
// a lost response where the post may have landed. Fix: refund on
// 5xx/408 in both legs. Deliberately UNCHANGED: non-abort network
// errors still keep the claim (goalbot rule for unknown outcomes), and
// the finding's "timeout" limb was already covered — AbortError IS
// refunded (w44-F02), pinned by the regression checks below.
// Run: node tests/test-round9-rv022-5xx-refund-2026-12-03.mjs (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";
const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "r9-rv022-"));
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
const dayKey = "kahwa:shapeless-day:" + new Date().toISOString().slice(0, 10);
const monthKey = "kahwa:shapeless-month:" + new Date().toISOString().slice(0, 7);
const hMonthKey = "kahwa:hermoso-month:" + new Date().toISOString().slice(0, 7);
const resp = (status) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => ({}) });
const abortErr = () => new DOMException("The operation timed out.", "AbortError");

async function shapelessWith(statusOrThrow) {
  const kv = kvMock();
  globalThis.fetch = typeof statusOrThrow === "number"
    ? async () => resp(statusOrThrow)
    : async () => { throw statusOrThrow(); };
  try {
    const r = await callShapeless(
      { KAHWA_STATE: kv, SHAPELESS_KEY: "k", SHAPELESS_CONN_NEWS: "conn-news" }, "news", "msg", Date.now() + 300000);
    return { r, day: await kv.get(dayKey), month: await kv.get(monthKey) };
  } finally { globalThis.fetch = realFetch; }
}
async function hermosoWith(statusOrThrow) {
  const kv = kvMock();
  globalThis.fetch = typeof statusOrThrow === "number"
    ? async () => resp(statusOrThrow)
    : async () => { throw statusOrThrow(); };
  try {
    const r = await callHermoso(
      { KAHWA_STATE: kv, HERMOSO_KEY: "k", FB_PAGE_ID_NEWS: "111" }, "news", "msg", Date.now() + 300000);
    return { r, month: await kv.get(hMonthKey) };
  } finally { globalThis.fetch = realFetch; }
}

// Shapeless: 5xx / 408 refund the claim.
for (const st of [500, 502, 503, 408]) {
  const { r, day, month } = await shapelessWith(st);
  check(`shapeless create ${st} refunds day+month claims`, r.ok === false && r.status === st && day === "0" && month === "0", `r=${JSON.stringify(r)} day=${day} month=${month}`);
}
// Shapeless: non-transient 400 keeps the claim (goalbot rule — not a transient failure).
{
  const { r, day, month } = await shapelessWith(400);
  check("shapeless create 400 keeps the claim (control)", r.ok === false && r.status === 400 && day === "1" && month === "1", `day=${day} month=${month}`);
}
// Shapeless: timeout (AbortError) ALREADY refunded — the finding's timeout limb was covered.
{
  const { r, day, month } = await shapelessWith(abortErr);
  check("shapeless AbortError still refunds (timeout limb already covered)", r.ok === false && r.code === "network" && day === "0" && month === "0", `day=${day} month=${month}`);
}
// Hermoso: 5xx refunds the claim.
for (const st of [500, 502]) {
  const { r, month } = await hermosoWith(st);
  check(`hermoso create ${st} refunds month claim`, r.ok === false && r.status === st && month === "0", `r=${JSON.stringify(r)} month=${month}`);
}
// Hermoso: non-transient 400 keeps the claim (control).
{
  const { r, month } = await hermosoWith(400);
  check("hermoso create 400 keeps the claim (control)", r.ok === false && r.status === 400 && month === "1", `month=${month}`);
}
// Hermoso: timeout (AbortError) ALREADY refunded.
{
  const { r, month } = await hermosoWith(abortErr);
  check("hermoso AbortError still refunds (timeout limb already covered)", r.ok === false && r.code === "network" && month === "0", `month=${month}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
