// test-fix-w08-w47-serper.mjs — Round-3 w08 regression test for
// w47-F02 (searchSerper 402/403 returns [] with no dead-marker, retried
// every empty slot) and w47-F04 (parseSerperDate DD/MM arm lets
// Date.UTC roll an out-of-range month/day forward instead of rejecting).
// Run: node test-fix-w08-w47-serper.mjs
import { searchSerper, parseSerperDate } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;

// ---------- w47-F04: DD/MM guard ----------
// MM/DD input must NOT roll forward: month 30 used to become 2028-06-11.
check("F04 11/30/2026 (MM/DD) is rejected, not rolled forward", parseSerperDate("11/30/2026") === "", "got=" + parseSerperDate("11/30/2026"));
check("F04 30/11/2026 (DD/MM) still parses", parseSerperDate("30/11/2026") === "2026-11-30T00:00:00.000Z", "got=" + parseSerperDate("30/11/2026"));
check("F04 05/06/2026 keeps the DD/MM contract (5 Jun)", parseSerperDate("05/06/2026") === "2026-06-05T00:00:00.000Z", "got=" + parseSerperDate("05/06/2026"));
check("F04 31/02/2026 (impossible day) is rejected", parseSerperDate("31/02/2026") === "", "got=" + parseSerperDate("31/02/2026"));
check("F04 29/02/2024 (leap day) still parses", parseSerperDate("29/02/2024") === "2024-02-29T00:00:00.000Z", "got=" + parseSerperDate("29/02/2024"));
check("F04 29/02/2026 (non-leap) is rejected", parseSerperDate("29/02/2026") === "", "got=" + parseSerperDate("29/02/2026"));
check("F04 13/13/2026 (month 13) is rejected", parseSerperDate("13/13/2026") === "", "got=" + parseSerperDate("13/13/2026"));

// ---------- w47-F02: Serper dead-marker ----------
function kvMock(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
  };
}
const SERPER_402 = { status: 402, ok: false, json: async () => ({}) };
const SERPER_403 = { status: 403, ok: false, json: async () => ({}) };
const SERPER_OK = {
  status: 200, ok: true,
  json: async () => ({ news: [{ link: "https://example.com/a", title: "خبر عاجل", snippet: "وصف", date: "30/11/2026" }] }),
};
{
  const kv = kvMock();
  let fetchCount = 0;
  globalThis.fetch = async () => { fetchCount++; return SERPER_402; };
  const env = { KAHWA_STATE: kv, SERPER_API_KEY: "stub-key" };
  const r1 = await searchSerper(env, "news");
  check("F02 402 returns []", Array.isArray(r1) && r1.length === 0, "got=" + JSON.stringify(r1));
  check("F02 402 writes the dead-marker", kv.store.has("kahwa:serper-dead"), "keys=" + [...kv.store.keys()].join(","));
  const r2 = await searchSerper(env, "news");
  check("F02 second call skips the fetch (dead leg)", Array.isArray(r2) && r2.length === 0 && fetchCount === 1, "fetchCount=" + fetchCount);
}
{
  // 403 behaves the same as 402.
  const kv = kvMock();
  let fetchCount = 0;
  globalThis.fetch = async () => { fetchCount++; return SERPER_403; };
  const env = { KAHWA_STATE: kv, SERPER_API_KEY: "stub-key" };
  await searchSerper(env, "news");
  await searchSerper(env, "news");
  check("F02 403 marks dead, second call skips fetch", kv.store.has("kahwa:serper-dead") && fetchCount === 1, "fetchCount=" + fetchCount);
}
{
  // A preset dead-marker skips the fetch without any call.
  const kv = kvMock({ "kahwa:serper-dead": String(Date.now()) });
  let fetchCount = 0;
  globalThis.fetch = async () => { fetchCount++; return SERPER_OK; };
  const r = await searchSerper({ KAHWA_STATE: kv, SERPER_API_KEY: "stub-key" }, "news");
  check("F02 preset dead-marker: no fetch, []", Array.isArray(r) && r.length === 0 && fetchCount === 0, "fetchCount=" + fetchCount);
}
{
  // Control: a healthy 200 still returns items and writes no marker.
  const kv = kvMock();
  let fetchCount = 0;
  globalThis.fetch = async () => { fetchCount++; return SERPER_OK; };
  const r = await searchSerper({ KAHWA_STATE: kv, SERPER_API_KEY: "stub-key" }, "news");
  check("control 200 returns the item, no dead-marker",
    r.length === 1 && r[0].link === "https://example.com/a" && !kv.store.has("kahwa:serper-dead") && fetchCount === 1,
    "got=" + JSON.stringify(r) + " fetchCount=" + fetchCount);
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
