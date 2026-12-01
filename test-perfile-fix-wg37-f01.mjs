// test-perfile-fix-wg37-f01.mjs — regression test for kahwa-worker wg37-F01.
// t2Day: one dateless ESPN event threw RangeError in t2ymdDZ(NaN) and discarded
// the whole ESPN fallback (silent, then cached the empty day). The bad event
// must be skipped; the day's other events must still be returned.
// Run: node test-perfile-fix-wg37-f01.mjs (exit 0 = all pass; network fully stubbed)
import { t2Day } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const makeEnv = () => {
  const kv = new Map();
  return {
    STATE: {
      get: async (k, type) => { const v = kv.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { kv.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    },
    _kv: kv,
  };
};

const espnEvent = (id, home, away, date) => {
  const e = {
    id, status: { type: { state: "pre", completed: false } },
    competitions: [{ competitors: [
      { homeAway: "home", team: { id: "1" } },
      { homeAway: "away", team: { id: "2" } },
    ] }],
  };
  if (date !== undefined) e.date = date; // the middle event has NO date at all
  return e;
};

const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob.com")) return { ok: true, json: async () => ({ leagues: [] }) }; // reachable, empty -> ESPN fallback
  if (u.includes("site.api.espn.com")) {
    return { ok: true, json: async () => ({ events: [
      espnEvent("good1", "Arsenal", "Chelsea", "2026-11-30T15:00:00Z"),
      espnEvent("dateless", "Liverpool", "Manchester City", undefined),
      espnEvent("good2", "Tottenham", "Newcastle", "2026-11-30T18:00:00Z"),
    ] }) };
  }
  throw new Error("unexpected fetch: " + u);
};

try {
  const env = makeEnv();
  let ev, threw = null;
  try { ev = await t2Day(env, "eng.1", "20261130", 0); } catch (e) { threw = e; }
  check("t2Day does not throw on a dateless event", threw === null, String(threw));
  check("t2Day returns the 2 valid events", Array.isArray(ev) && ev.length === 2, JSON.stringify(ev));
  check("valid events kept (good1, good2)", Array.isArray(ev) && ev.some((e) => e.id === "good1") && ev.some((e) => e.id === "good2"), JSON.stringify(ev));
  check("dateless event skipped, not returned", Array.isArray(ev) && !ev.some((e) => e.id === "dateless"), JSON.stringify(ev));
} finally {
  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
