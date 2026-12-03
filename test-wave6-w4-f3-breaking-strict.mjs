// Regression test for Wave 6 W4-F3 (kahwa-worker worker.js):
// claimBreakingEvent / recordBreakingEvent used the LENIENT
// readBreakingEvents reader, so on a transient KV get rejection OR a
// corrupt stored value the reader returned [] — and both writers then
// PUT a list built from that empty read, overwriting the day's whole
// legacy breaking-event history with a single claim/record. Every
// breaking post recorded that day lost its dedupe protection.
// The fix mirrors the w60-F02/F03 story-event pattern: both legacy
// writers use the strict reader and return false WITHOUT putting when
// the read cannot be trusted.
// Usage: node test-wave6-w4-f3-breaking-strict.mjs
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { claimBreakingEvent, recordBreakingEvent } from "./worker.js";

const DATE = "2026-12-03";
const KEY = `brk:events:sports:${DATE}`;

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

function mockEnv({ throwOnGet = false } = {}) {
  const store = new Map();
  let puts = 0;
  const kv = {
    async get(key) {
      if (throwOnGet) throw new Error("kv down");
      const v = store.get(key);
      return v === undefined ? null : v;
    },
    async put(key, value) { puts++; store.set(key, value); },
    async delete(key) { store.delete(key); },
  };
  return { store, kv, get puts() { return puts; }, setThrow(v) { throwOnGet = v; } };
}
const envOf = (m) => ({ KAHWA_STATE: m.kv });
const now = Date.parse("2026-12-03T12:00:00Z");
const seed = [
  { title: "FIFA announces World Cup decision", hash: "aaa111", at: new Date(now - 3600e3).toISOString() },
  { title: "UEFA confirms Champions League draw", hash: "bbb222", at: new Date(now - 1800e3).toISOString() },
];

{
  // KV get throws: claim must fail WITHOUT overwriting the seeded history.
  const m = mockEnv();
  m.store.set(KEY, JSON.stringify(seed));
  m.setThrow(true);
  const r = await claimBreakingEvent(envOf(m), DATE, "CAF announces AFCON dates", "ccc333", now, "CAF announces AFCON dates");
  check("W4-F3 claim on KV error returns false", r === false, JSON.stringify(r));
  check("W4-F3 claim on KV error writes nothing", m.puts === 0, `puts=${m.puts}`);
  check("W4-F3 claim on KV error preserves the seeded history", m.store.get(KEY) === JSON.stringify(seed), m.store.get(KEY));
}
{
  // KV get throws: record must fail WITHOUT overwriting the seeded history.
  const m = mockEnv();
  m.store.set(KEY, JSON.stringify(seed));
  m.setThrow(true);
  const r = await recordBreakingEvent(envOf(m), DATE, "CAF announces AFCON dates", "ccc333", "CAF announces AFCON dates");
  check("W4-F3 record on KV error returns false", r === false, JSON.stringify(r));
  check("W4-F3 record on KV error writes nothing", m.puts === 0, `puts=${m.puts}`);
  check("W4-F3 record on KV error preserves the seeded history", m.store.get(KEY) === JSON.stringify(seed), m.store.get(KEY));
}
{
  // Corrupt payload: same fail-without-overwrite behaviour.
  const m = mockEnv();
  m.store.set(KEY, "{not json");
  const r = await claimBreakingEvent(envOf(m), DATE, "CAF announces AFCON dates", "ccc333", now, "CAF announces AFCON dates");
  check("W4-F3 claim on corrupt payload returns false", r === false, JSON.stringify(r));
  check("W4-F3 claim on corrupt payload writes nothing", m.puts === 0, `puts=${m.puts}`);
  check("W4-F3 claim on corrupt payload preserves the stored value", m.store.get(KEY) === "{not json", m.store.get(KEY));
}
{
  // Healthy path unchanged: claim + record still append to the history.
  const m = mockEnv();
  m.store.set(KEY, JSON.stringify(seed));
  const rc = await claimBreakingEvent(envOf(m), DATE, "CAF announces AFCON dates", "ccc333", now, "CAF announces AFCON dates");
  const afterClaim = JSON.parse(m.store.get(KEY));
  check("W4-F3 healthy claim succeeds and appends", rc === true && afterClaim.length === 3 && afterClaim.some((e) => e.hash === "ccc333"), JSON.stringify(afterClaim));
  const rr = await recordBreakingEvent(envOf(m), DATE, "CAF announces AFCON dates", "ccc333", "CAF announces AFCON dates");
  const afterRecord = JSON.parse(m.store.get(KEY));
  check("W4-F3 healthy record succeeds (claim replaced, no dup)", rr === true && afterRecord.length === 3 && afterRecord.filter((e) => e.hash === "ccc333").length === 1, JSON.stringify(afterRecord));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
