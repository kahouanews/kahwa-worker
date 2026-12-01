// wg43-F01: cxTsdbCrest must never return a DIFFERENT club's badge.
// Before the fix the African-country fallback picked the first African Soccer
// team with a badge when the name did not match (e.g. query "Bejaia" got
// MO Béjaïa's badge, cached 400 days). Now a name miss returns "" and caches
// "none" like any other miss. No live calls: fetch is fully stubbed.
// Run: node tests/test-fix-w22-wg43-F01.mjs  (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { cxTsdbCrest } from "../goalbot-worker.js";

function mockState(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k, type) {
      const v = m.has(k) ? m.get(k) : null;
      if (v == null) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    async delete(k) { m.delete(k); },
  };
}

test("wg43-F01: name miss with an African team in the results returns no badge", async (t) => {
  const origFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => {
    seen.push(String(url));
    return {
      status: 200,
      async json() {
        return { teams: [{ strTeam: "MO Béjaïa", strSport: "Soccer", strBadge: "https://example.com/mo-bejaia.png", strCountry: "Algeria" }] };
      },
    };
  };
  t.after(() => { globalThis.fetch = origFetch; });
  const env = { STATE: mockState() };
  const badge = await cxTsdbCrest(env, "Bejaia");
  assert.equal(badge, "", "a query that is not MO Béjaïa must not get MO Béjaïa's badge");
  const cached = [...env.STATE.store.entries()].find(([k]) => k.startsWith("crest:w"));
  assert.ok(cached, "a crest cache entry is written");
  assert.equal(cached[1], "none", "the miss is cached as none, not as the wrong badge");
  assert.ok(seen.some((u) => u.includes("searchteams.php?t=Bejaia")));
});

test("wg43-F01: exact name match still returns the badge", async (t) => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    status: 200,
    async json() {
      return { teams: [{ strTeam: "MO Béjaïa", strSport: "Soccer", strBadge: "https://example.com/mo-bejaia.png", strCountry: "Algeria" }] };
    },
  });
  t.after(() => { globalThis.fetch = origFetch; });
  const env = { STATE: mockState() };
  assert.equal(await cxTsdbCrest(env, "MO Béjaïa"), "https://example.com/mo-bejaia.png");
});
