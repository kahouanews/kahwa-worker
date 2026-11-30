// test-perfile-fix-wg-g.mjs — regression tests for per-file fix cluster fix-wg-g
// (trio briefs kahwa-worker-wg20-F01..F07 + kahwa-worker-wg21-F01..F02,
// goalbot-worker.js L1706-1923, base d4797002). Run: node test-perfile-fix-wg-g.mjs
// or: node --test test-perfile-fix-wg-g.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  evKey, zernioFind, zernioPost, claimOnce, unclaim, bufferPost, shapelessPost,
} from "./goalbot-worker.js";

const DAY = new Date().toISOString().slice(0, 10);

// ---------- helpers ----------
function mkState(map = new Map()) {
  const s = {
    raw: null,
    async get(k) { return map.has(k) ? map.get(k) : null; },
    async put(k, v) { map.set(k, v); },
    async delete(k) { map.delete(k); },
  };
  s.raw = s; // plain-KV env: raw IS the namespace
  return { state: s, map };
}
const mkResp = (status, json, text = undefined) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: () => null },
  json: async () => { if (json === undefined) throw new Error("not json"); return json; },
  text: async () => (text !== undefined ? text : JSON.stringify(json ?? "")),
});
const fbPost = (id, st) => ({ _id: id, platforms: [{ platform: "facebook", status: st }] });
function stubFetch(fn) {
  const real = globalThis.fetch;
  globalThis.fetch = fn;
  return () => { globalThis.fetch = real; };
}
const varCap = (min, hs, as) =>
  `❌ إلغاء الهدف بعد العودة لتقنية الفيديو في الدقيقة ${min}\n\n🔸 ليفربول: ${hs}\n🔸 أرسنال: ${as}`;
const goalCap = (min, hs, as) =>
  `⚽ هدف! محمد صلاح يسجل لـليفربول في الدقيقة ${min}\n\n🔸 ليفربول: ${hs}\n🔸 أرسنال: ${as}`;

// ---------- wg20-F01: corrupt zday counter fails closed ----------
test("F01 corrupt zday counter fails closed and never persists NaN", async () => {
  const { state, map } = mkState();
  const dayK = "zday:" + DAY;
  map.set(dayK, "CORRUPT");
  const env = { ZERNIO_ON: "true", ZERNIO_KEY: "k-test", ZERNIO_DAILY: "95", STATE: state };
  let fetched = 0;
  const restore = stubFetch(async () => { fetched++; return mkResp(201, { post: fbPost("p1", "published") }); });
  try {
    assert.equal(await zernioPost(env, "⚽ هدف", "", "", "post"), false);
    assert.equal(fetched, 0, "cap must block before any POST");
    assert.equal(map.get(dayK), "CORRUPT", "corrupt value must not be overwritten with NaN");
    assert.ok(![...map.values()].includes("NaN"), "NaN must never be persisted");
  } finally { restore(); }
});

test("F01 corrupt ZERNIO_DAILY falls back to the 95 default", async () => {
  const { state, map } = mkState();
  map.set("zday:" + DAY, "96"); // over the 95 default, under no sane limit
  const env = { ZERNIO_ON: "true", ZERNIO_KEY: "k-test", ZERNIO_DAILY: "xx", STATE: state };
  let fetched = 0;
  const restore = stubFetch(async () => { fetched++; return mkResp(201, { post: fbPost("p1", "published") }); });
  try {
    assert.equal(await zernioPost(env, "⚽ هدف", "", "", "post"), false);
    assert.equal(fetched, 0, "cap must still fire with a corrupt limit var");
  } finally { restore(); }
});

test("F01 healthy counter still increments (no behaviour change on the good path)", async () => {
  const { state, map } = mkState();
  map.set("zday:" + DAY, "5");
  const env = { ZERNIO_ON: "true", ZERNIO_KEY: "k-test", ZERNIO_DAILY: "95", STATE: state };
  const restore = stubFetch(async () => mkResp(201, { post: fbPost("p1", "published") }));
  try {
    assert.equal(await zernioPost(env, "⚽ هدف", "", "", "post"), true);
    assert.equal(map.get("zday:" + DAY), "6");
  } finally { restore(); }
});

// ---------- wg20-F02: VAR evKey carries the minute ----------
test("F02 two VAR interventions at one scoreline get distinct keys", () => {
  assert.notEqual(evKey("var", varCap("23", 1, 0), DAY), evKey("var", varCap("67", 1, 0), DAY));
  assert.equal(evKey("var", varCap("67", 1, 0), DAY), evKey("var", varCap("67", 1, 0), DAY), "same VAR event keeps one key");
});
test("F02 goal keys unchanged: scoreline still separates goals", () => {
  assert.notEqual(evKey("goal", goalCap("90+2", 1, 0), DAY), evKey("goal", goalCap("90+4", 2, 0), DAY));
  assert.equal(evKey("goal", goalCap("90+2", 1, 0), DAY), evKey("goal", goalCap("90+2", 1, 0), DAY));
});

// ---------- wg20-F03: zernioFind sees past 10th place ----------
test("F03 zernioFind finds a post 11th in the recent list (limit=50)", async () => {
  const TEXT = "⚽ هدف! صلاح يسجل";
  const now = Date.now();
  const posts = Array.from({ length: 11 }, (_, i) => ({
    _id: "p" + (i + 1), content: i === 10 ? TEXT : "other post " + i,
    createdAt: new Date(now - 60e3).toISOString(),
    platforms: [{ platform: "facebook", status: "published" }],
  }));
  let seenUrl = "";
  const restore = stubFetch(async (url) => { seenUrl = String(url); return mkResp(200, { posts }); });
  try {
    const r = await zernioFind("https://zernio.com/api/v1/posts", {}, TEXT, "timeout");
    assert.ok(seenUrl.includes("limit=50"), "lookup must fetch 50, not 10: " + seenUrl);
    assert.equal(r.ok, true);
    assert.equal(r.pid, "p11");
  } finally { restore(); }
});

// ---------- wg20-F04: zernioFind retries a failed lookup ----------
test("F04 zernioFind retries once when the list fetch fails", async () => {
  let attempts = 0;
  const restore = stubFetch(async () => { attempts++; throw new Error("boom"); });
  try {
    const r = await zernioFind("https://zernio.com/api/v1/posts", {}, "⚽ هدف", "timeout");
    assert.equal(attempts, 2, "both lookup attempts must run before assuming publication");
    assert.equal(r.ok, true);
    assert.match(r.why, /assumed/);
  } finally { restore(); }
});

// ---------- wg20-F05: 409 confirm-GET failure assumes published ----------
test("F05 409 + failing confirm-GET is assumed published, not failed", async () => {
  const { state } = mkState();
  const env = { ZERNIO_ON: "true", ZERNIO_KEY: "k-test", ZERNIO_DAILY: "95", STATE: state };
  const restore = stubFetch(async (url, opts = {}) => {
    if ((opts.method || "GET") === "POST") return mkResp(409, { details: { existingPostId: "ex1" } });
    return mkResp(500, undefined); // non-JSON body: json() throws
  });
  try {
    assert.equal(await zernioPost(env, "⚽ هدف", "", "", "post"), true);
  } finally { restore(); }
});
test("F05 409 + confirmed failed status still reports failure (safe to retry downstream)", async () => {
  const { state } = mkState();
  const env = { ZERNIO_ON: "true", ZERNIO_KEY: "k-test", ZERNIO_DAILY: "95", STATE: state };
  const restore = stubFetch(async (url, opts = {}) => {
    if ((opts.method || "GET") === "POST") return mkResp(409, { details: { existingPostId: "ex1" } });
    return mkResp(200, { post: fbPost("ex1", "failed") });
  });
  try {
    assert.equal(await zernioPost(env, "⚽ هدف", "", "", "post"), false);
  } finally { restore(); }
});

// ---------- wg20-F06: pending-timeout + unconfirmable cancel assumes published ----------
test("F06 pending post + DELETE network failure is assumed published", async () => {
  const { state } = mkState();
  const env = { ZERNIO_ON: "true", ZERNIO_KEY: "k-test", ZERNIO_DAILY: "95", STATE: state };
  const restore = stubFetch(async (url, opts = {}) => {
    const m = opts.method || "GET";
    if (m === "POST") return mkResp(201, { post: fbPost("p1", "processing") });
    if (m === "DELETE") throw new Error("delete boom");
    return mkResp(200, { post: fbPost("p1", "processing") }); // polls stay pending
  });
  try {
    assert.equal(await zernioPost(env, "⚽ هدف", "", "", "post"), true);
  } finally { restore(); }
});
test("F06 pending post + confirmed cancel (DELETE 200) still reports failure", async () => {
  const { state } = mkState();
  const env = { ZERNIO_ON: "true", ZERNIO_KEY: "k-test", ZERNIO_DAILY: "95", STATE: state };
  const restore = stubFetch(async (url, opts = {}) => {
    const m = opts.method || "GET";
    if (m === "POST") return mkResp(201, { post: fbPost("p1", "processing") });
    if (m === "DELETE") return mkResp(200, {}, "{}");
    return mkResp(200, { post: fbPost("p1", "processing") });
  });
  try {
    assert.equal(await zernioPost(env, "⚽ هدف", "", "", "post"), false);
  } finally { restore(); }
});

// ---------- wg20-F07: unclaim releases the raw-KV claim too ----------
// Fake DO namespace faithful to kcHandle L1624-1625 (kc_del always ok:true)
// + a wrapped-style STATE whose delete is DO-first (never touches raw KV while up).
test("F07 unclaim clears a raw-KV claim taken while the DO was down", async () => {
  let doUp = false;
  const doClaims = new Map();
  const doFetch = async (body) => {
    if (!doUp) throw new Error("DO down");
    if (body.op === "kc_claim") {
      if (doClaims.has(body.k)) return { ok: false };
      doClaims.set(body.k, body.v); return { ok: true };
    }
    if (body.op === "kc_del") { doClaims.delete(body.k); return { ok: true }; } // always ok:true
    return { ok: true };
  };
  const env = {
    KV_BUDGET: "false",
    QUOTA: {
      idFromName: () => "page",
      get: () => ({ fetch: async (url, opts) => ({ json: async () => doFetch(JSON.parse(opts.body)) }) }),
    },
    STATE: null,
  };
  const rawMap = new Map();
  const raw = {
    async get(k) { return rawMap.has(k) ? rawMap.get(k) : null; },
    async put(k, v) { rawMap.set(k, v); },
    async delete(k) { rawMap.delete(k); },
  };
  env.STATE = {
    raw,
    async get(k) { return rawMap.has(k) ? rawMap.get(k) : null; },
    async put(k, v) { rawMap.set(k, v); },
    async delete(k) { if (doUp) { await doFetch({ op: "kc_del", k }); return; } rawMap.delete(k); },
  };
  const KEY = "ev:wg-g-f07-" + Date.now();
  doUp = false;
  assert.equal(await claimOnce(env, KEY, 43200), true, "DO down: raw-KV claim taken");
  assert.equal(rawMap.has(KEY), true);
  doUp = true; // DO back up: old unclaim returned after kc_del and left raw behind
  await unclaim(env, KEY);
  assert.equal(rawMap.has(KEY), false, "raw-KV claim must be released when the DO is up");
  doUp = false; // DO down again: the retry must not be refused as a duplicate
  assert.equal(await claimOnce(env, KEY, 43200), true, "re-claim after unclaim must succeed");
});

// ---------- wg21-F01: quota_skip releases the pub: claim ----------
test("F01 (wg21) story quota_skip releases the pub: claim so the retry can post", async () => {
  const { state, map } = mkState();
  const env = { KV_BUDGET: "false", STATE: state }; // no QUOTA: quotaDO throws -> KV fallback
  const TEXT = "⚽ هدف! محمد صلاح يسجل لـليفربول في الدقيقة 67\n\n🔸 ليفربول: 1\n🔸 أرسنال: 0";
  const qKey = "qfb:q24:story";
  const full = JSON.stringify(Array.from({ length: 30 }, () => Date.now()));
  map.set(qKey, full); // 30/30 story slots used -> quota full
  const r1 = await bufferPost(env, TEXT, "", "", "story", { planned: true });
  assert.equal(r1, "quota_skip");
  map.set(qKey, "[]"); // quota frees
  const r2 = await bufferPost(env, TEXT, "", "", "story", { planned: true });
  assert.notEqual(r2, "dup_block", "retry after quota frees must not be misread as a duplicate");
  assert.equal(r2, false, "no publisher configured: chain fails, but the claim was free");
});

// ---------- wg21-F02: shapeless timeout lookup matches full text ----------
test("F02 (wg21) timeout lookup ignores a look-alike sharing the 60-char prefix", async () => {
  const { state } = mkState();
  const env = { SHAPELESS_ON: "true", SHAPELESS_KEY: "k-test", STATE: state };
  const prefix = "⚽ هدف! محمد صلاح يسجل هدفا رائعا لفريقه ليفربول في مباراة ";
  const TEXT = prefix + "الدقيقة 67 والنتيجة الآن هدفان مقابل لا شيء أمام أرسنال";
  const OTHER = prefix + "الدقيقة 23 والنتيجة الآن هدف مقابل لا شيء أمام أرسنال";
  assert.equal(TEXT.slice(0, 60), OTHER.slice(0, 60), "fixture: same 60-char prefix");
  assert.notEqual(TEXT, OTHER);
  const restore = stubFetch(async (url, opts = {}) => {
    if (String(url).endsWith("/posts") && (opts.method || "GET") === "POST") throw new DOMException("The operation timed out", "TimeoutError");
    return mkResp(200, { posts: [{ id: "other1", postText: OTHER, status: "published", createdAt: new Date(Date.now() - 60e3).toISOString() }] });
  });
  try {
    assert.equal(await shapelessPost(env, TEXT, "", "", "post"), false, "look-alike must not count as our post");
  } finally { restore(); }
});
test("F02 (wg21) timeout lookup still finds the exact same post", async () => {
  const { state } = mkState();
  const env = { SHAPELESS_ON: "true", SHAPELESS_KEY: "k-test", STATE: state };
  const TEXT = "⚽ هدف! محمد صلاح يسجل لـليفربول في الدقيقة 67 والنتيجة الآن 2 مقابل 0";
  const restore = stubFetch(async (url, opts = {}) => {
    if (String(url).endsWith("/posts") && (opts.method || "GET") === "POST") throw new DOMException("The operation timed out", "TimeoutError");
    return mkResp(200, { posts: [{ id: "mine1", postText: TEXT, status: "published", createdAt: new Date(Date.now() - 60e3).toISOString() }] });
  });
  try {
    const r = await shapelessPost(env, TEXT, "", "", "post");
    assert.equal(r && r.ok, true, "exact same post must be found after timeout");
  } finally { restore(); }
});
