// Regression tests: w42-F02 — callStatus200 429 opens the breaker until
// next month only for the monthly limit (fix-everything w07, 1 Dec 2026).
//
// Before the fix EVERY 429 returned dailyExhausted:true, so one transient
// per-minute throttle took the emergency leg out until the 1st of next
// month. Now dailyExhausted:true only when the error is
// monthly_limit_reached with a valid resets_at; a plain rate-limit 429
// behaves like the sibling legs (dailyExhausted:false, retryAfter honoured).
//
// Run: node tests/test-fix-w07-w42-f02-status200-429.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";
const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "w07-w42-f02-"));
const file = join(dir, "worker-under-test.mjs");
writeFileSync(file, src + "\nexport { callStatus200 };\n");
const { callStatus200 } = await import(pathToFileURL(file).href);

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const env = { STATUS200_ENDPOINT: "https://example.invalid/api/v2/posts", STATUS200_API_KEY: "k" };
const realFetch = globalThis.fetch;
async function withFetch(stub, fn) { globalThis.fetch = stub; try { return await fn(); } finally { globalThis.fetch = realFetch; } }
const hdr = (retryAfter) => ({ get: (n) => (String(n).toLowerCase() === "retry-after" ? retryAfter : null) });
const res429 = (body, retryAfter) => ({ ok: false, status: 429, headers: hdr(retryAfter), json: async () => body });

// 1st of next month (Dec 2026 -> 2027-01-01), the monthly-limit reset.
const RESETS = "2027-01-01T00:00:00.000Z";
const RESETS_MS = Date.parse(RESETS);

{
  const r = await withFetch(async () => res429({ error: { code: "monthly_limit_reached", resets_at: RESETS } }, "60"),
    () => callStatus200(env, "news", "msg", "hash", Date.now() + 300000));
  check("monthly_limit_reached 429 exhausts until resets_at",
    r.ok === false && r.status === 429 && r.dailyExhausted === true && r.resetAt === RESETS_MS, JSON.stringify(r));
}
{
  const before = Date.now();
  const r = await withFetch(async () => res429({ error: { code: "rate_limited" } }, "120"),
    () => callStatus200(env, "news", "msg", "hash", Date.now() + 300000));
  check("plain rate-limit 429 does NOT exhaust (was dailyExhausted:true)",
    r.ok === false && r.status === 429 && r.dailyExhausted === false && r.retryAfter === 120
    && r.resetAt >= before + 119000 && r.resetAt <= Date.now() + 121000, JSON.stringify(r));
}
{
  const r = await withFetch(async () => res429(null, null),
    () => callStatus200(env, "news", "msg", "hash", Date.now() + 300000));
  check("429 with no body does NOT exhaust",
    r.ok === false && r.dailyExhausted === false && r.resetAt === 0, JSON.stringify(r));
}
{
  const r = await withFetch(async () => res429({ error: { code: "monthly_limit_reached" } }, "30"),
    () => callStatus200(env, "news", "msg", "hash", Date.now() + 300000));
  check("monthly code WITHOUT resets_at does NOT exhaust (falls back to retryAfter)",
    r.ok === false && r.dailyExhausted === false && r.retryAfter === 30, JSON.stringify(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
