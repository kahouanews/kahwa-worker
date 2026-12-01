// test-perfile-followup-a.mjs — regression tests for follow-up (a):
// worker-copy shapelessPost sday: counter NaN (kahwa-worker goalbot-worker.js,
// L1889-1890 at 49f6cc87). Same NaN family as wg20-F01 (dayCap/pday:) and the
// g71 F03 instance in the GOALBOT worker.js (PR #175, merged into goalbot
// main, NOT the worker copy). Fix pattern = g71 F03 verbatim: corrupt counter
// clamps to 0 (self-heals; next counted write overwrites it with "1"),
// corrupt SHAPELESS_DAILY falls back to the 10 default, "NaN" is never
// persisted. Run: node test-perfile-followup-a.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { shapelessPost } from "./goalbot-worker.js";

const DAY = new Date().toISOString().slice(0, 10);
const TEXT = "⚽ هدف! محمد صلاح يسجل لـليفربول في الدقيقة 67 والنتيجة الآن 2 مقابل 0";

function mkState(map = new Map()) {
  const s = {
    async get(k) { return map.has(k) ? map.get(k) : null; },
    async put(k, v) { map.set(k, v); },
    async delete(k) { map.delete(k); },
  };
  s.raw = s;
  return { state: s, map };
}
const mkResp = (status, json) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: () => null },
  json: async () => json,
  text: async () => JSON.stringify(json ?? ""),
});
function stubFetch(fn) {
  const real = globalThis.fetch;
  globalThis.fetch = fn;
  return () => { globalThis.fetch = real; };
}
// Shapeless create returns {id, status:"published"} -> no polling, counted.
const publishedFetch = async (url, opts = {}) => {
  if (String(url).endsWith("/posts") && (opts.method || "GET") === "POST") {
    return mkResp(200, { id: "p1", status: "published" });
  }
  throw new Error("unexpected fetch " + url);
};

test("F-a1 corrupt sday: counter clamps to 0 and never persists NaN", async () => {
  const { state, map } = mkState();
  map.set("sday:" + DAY, "corrupt");
  const env = { SHAPELESS_ON: "true", SHAPELESS_KEY: "k-test", STATE: state };
  let fetched = 0;
  const restore = stubFetch(async (...a) => { fetched++; return publishedFetch(...a); });
  try {
    const r = await shapelessPost(env, TEXT, "", "", "post");
    assert.equal(r && r.ok, true, "corrupt counter must not block a healthy post");
    assert.equal(fetched, 1, "exactly one create call");
    assert.equal(map.get("sday:" + DAY), "1", "counter self-heals to 1 after the post");
    assert.ok(![...map.values()].includes("NaN"), "NaN must never be persisted");
  } finally { restore(); }
});

test("F-a2 corrupt sday: value already persisted as literal NaN also heals", async () => {
  const { state, map } = mkState();
  map.set("sday:" + DAY, "NaN"); // what the pristine write-back persisted
  const env = { SHAPELESS_ON: "true", SHAPELESS_KEY: "k-test", STATE: state };
  const restore = stubFetch(async (...a) => publishedFetch(...a));
  try {
    const r = await shapelessPost(env, TEXT, "", "", "post");
    assert.equal(r && r.ok, true);
    assert.equal(map.get("sday:" + DAY), "1", "literal NaN counter heals to 1");
  } finally { restore(); }
});

test("F-a3 sday: at cap + corrupt SHAPELESS_DAILY still caps (default 10)", async () => {
  const { state, map } = mkState();
  map.set("sday:" + DAY, "10");
  const env = { SHAPELESS_ON: "true", SHAPELESS_KEY: "k-test", SHAPELESS_DAILY: "abc", STATE: state };
  let fetched = 0;
  const restore = stubFetch(async (...a) => { fetched++; return publishedFetch(...a); });
  try {
    assert.equal(await shapelessPost(env, TEXT, "", "", "post"), false);
    assert.equal(fetched, 0, "cap must fire before any POST");
  } finally { restore(); }
});

test("F-a4 sday: under cap + corrupt SHAPELESS_DAILY uses the 10 default", async () => {
  const { state, map } = mkState();
  map.set("sday:" + DAY, "9");
  const env = { SHAPELESS_ON: "true", SHAPELESS_KEY: "k-test", SHAPELESS_DAILY: "abc", STATE: state };
  const restore = stubFetch(async (...a) => publishedFetch(...a));
  try {
    const r = await shapelessPost(env, TEXT, "", "", "post");
    assert.equal(r && r.ok, true, "9 < default cap 10 must publish");
    assert.equal(map.get("sday:" + DAY), "10");
  } finally { restore(); }
});

test("F-a5 healthy counter still caps at 10 and increments (no behaviour change)", async () => {
  const { state, map } = mkState();
  map.set("sday:" + DAY, "9");
  const env = { SHAPELESS_ON: "true", SHAPELESS_KEY: "k-test", STATE: state };
  let fetched = 0;
  const restore = stubFetch(async (...a) => { fetched++; return publishedFetch(...a); });
  try {
    const r = await shapelessPost(env, TEXT, "", "", "post");
    assert.equal(r && r.ok, true);
    assert.equal(map.get("sday:" + DAY), "10");
    assert.equal(await shapelessPost(env, TEXT, "", "", "post"), false, "10 >= 10 must cap");
    assert.equal(fetched, 1, "capped call must not fetch");
  } finally { restore(); }
});
