// wg44-F02: an empty-string crest from the TSDB event payload must fall
// through to the cxTsdbCrest name search.
// Before the fix `crests.h ?? ...` kept "" (?? only falls through on
// null/undefined), so a TSDB-sourced final rendered with no crest even though
// the name search would have found one. Now `||` is used, matching the
// sibling chain at cxCupJob__0. The test drives the real cxFinalPost and
// checks both that the name search runs AND that the found badge reaches the
// card layers (its base64 appears in the Cloudinary chain-upload URL).
// No live calls: fetch is fully stubbed. Run:
// node tests/test-fix-w22-wg44-F02.mjs  (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { cxFinalPost } from "../goalbot-worker.js";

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

const b64 = (u) => Buffer.from(u).toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
const BADGE = "https://example.com/ahly.png";

test("wg44-F02: empty-string crest falls through to the TSDB name search", async (t) => {
  const origFetch = globalThis.fetch;
  const tsdbQueries = [], chainUrls = [];
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("searchteams.php")) {
      tsdbQueries.push(new URL(u).searchParams.get("t"));
      return { status: 200, async json() { return { teams: [{ strTeam: "الأهلي", strSport: "Soccer", strBadge: BADGE, strCountry: "Egypt" }] }; } };
    }
    if (u.includes("api.cloudinary.com")) {
      // cxChain uploads a Cloudinary transformation URL built from the layers;
      // the badge reaches the card as an l_fetch:<base64> layer.
      const fd = opts?.body;
      let file = "";
      if (fd && typeof fd.get === "function") file = String(fd.get("file") || "");
      chainUrls.push(file);
      return { ok: true, status: 200, async json() { return { public_id: "kahwa_br/finaltest" }; } };
    }
    return { ok: true, status: 200, async json() { return {}; } };
  };
  t.after(() => { globalThis.fetch = origFetch; });

  const env = { STATE: mockState() };
  const C = { id: "f2", ar: "كأس الاختبار", logo: "cup", noSaudi: false };
  const b = { win: "h", t1: "الأهلي", t2: "الترجي", s1: 2, s2: 1, p1: null, p2: null, ko: Date.now() };
  const out = [];
  const ok = await cxFinalPost(env, C, b, true, true, out, "cxf:test-f02", { h: "", a: "" });
  assert.equal(ok, true, "the final posts (dry)");
  assert.ok(tsdbQueries.includes("الأهلي"), "the name search ran for the team whose event badge was empty");
  assert.ok(chainUrls.some((u) => u.includes("l_fetch:" + b64(BADGE))), "the found badge is embedded in the card layers");
});

test("wg44-F02: a real event badge is still used directly (no name search)", async (t) => {
  const origFetch = globalThis.fetch;
  const tsdbQueries = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("searchteams.php")) { tsdbQueries.push(new URL(u).searchParams.get("t")); return { status: 200, async json() { return { teams: [] }; } }; }
    if (u.includes("api.cloudinary.com")) return { ok: true, status: 200, async json() { return { public_id: "kahwa_br/finaltest" }; } };
    return { ok: true, status: 200, async json() { return {}; } };
  };
  t.after(() => { globalThis.fetch = origFetch; });
  const env = { STATE: mockState() };
  const C = { id: "f2", ar: "كأس الاختبار", logo: "cup", noSaudi: false };
  const b = { win: "h", t1: "الأهلي", t2: "الترجي", s1: 2, s2: 1, p1: null, p2: null, ko: Date.now() };
  const out = [];
  await cxFinalPost(env, C, b, true, true, out, "cxf:test-f02b", { h: "https://example.com/event-badge.png", a: "https://example.com/event-badge2.png" });
  assert.deepEqual(tsdbQueries, [], "no name search when both event badges are present");
});
