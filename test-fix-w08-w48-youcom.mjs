// test-fix-w08-w48-youcom.mjs — Round-3 w08 regression test for
// w48-F02 (searchYoucom returns [] before budgetClaim on failure, so a
// 429/5xx/timeout consumes a you.com request but increments nothing
// locally and the daily cap under-counts exactly when the provider is
// failing). Failed attempts must be counted: the claim moves up front,
// one claim per attempt. Run: node test-fix-w08-w48-youcom.mjs
import { searchYoucom } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
const DAY_KEY = "kahwa:youcom-day:" + new Date().toISOString().slice(0, 10);

function kvMock(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
  };
}
const countOf = (kv) => parseInt(kv.store.get(DAY_KEY) || "0", 10);
const SSE_MIN = [
  "event: message",
  'data: {"result":{"content":[{"type":"text","text":"{\\"results\\":{\\"web\\":[{\\"url\\":\\"https://example.com/a\\",\\"title\\":\\"خبر عاجل\\",\\"page_age\\":\\"2026-12-01T10:00:00\\"}]}}"}]}}',
  "",
].join("\n");

{
  // 500: the attempt consumed a request — it must be claimed.
  const kv = kvMock();
  globalThis.fetch = async () => ({ ok: false, status: 500, text: async () => "" });
  const r = await searchYoucom({ KAHWA_STATE: kv }, "news");
  check("F02 500 returns [] and claims the attempt (count 1)", Array.isArray(r) && r.length === 0 && countOf(kv) === 1, "count=" + countOf(kv));
}
{
  // Timeout / network throw: same — the attempt must be claimed.
  const kv = kvMock();
  globalThis.fetch = async () => { throw new Error("timeout"); };
  const r = await searchYoucom({ KAHWA_STATE: kv }, "news");
  check("F02 throw returns [] and claims the attempt (count 1)", Array.isArray(r) && r.length === 0 && countOf(kv) === 1, "count=" + countOf(kv));
}
{
  // Success: exactly ONE claim per attempt (no double-claim from the move).
  const kv = kvMock();
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => SSE_MIN });
  const r = await searchYoucom({ KAHWA_STATE: kv }, "news");
  check("F02 success returns the item and claims exactly once",
    r.length === 1 && r[0].link === "https://example.com/a" && countOf(kv) === 1,
    "got=" + JSON.stringify(r) + " count=" + countOf(kv));
}
{
  // Control: the cap still gates before any fetch or claim.
  const kv = kvMock({ [DAY_KEY]: "50" });
  let fetchCount = 0;
  globalThis.fetch = async () => { fetchCount++; return { ok: true, status: 200, text: async () => SSE_MIN }; };
  const r = await searchYoucom({ KAHWA_STATE: kv }, "news");
  check("control at cap: [] with no fetch and no extra claim",
    Array.isArray(r) && r.length === 0 && fetchCount === 0 && countOf(kv) === 50,
    "fetchCount=" + fetchCount + " count=" + countOf(kv));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
