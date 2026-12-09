// FotMob x-mas live-constants store (systemic fix, 9 Dec 2026 —
// unified design §§2–9; worker leg, phases 5–6).
// Tests the §9 list: canonical parser table, validity gate,
// monotonicity (+ regression override), KV fallback, multi-candidate,
// throttle alignment, cache-busted second re-derive, write-back
// throttle, kill switch, F-1 log shape, writer-throw fallback,
// logging-never-blocks, read-side gate — plus env threading through
// fmFetchJson / fetchFotMobNews and the no-retry-on-identical fix.
// ALL fixtures use SYNTHETIC constants (generated hex), NEVER live
// FotMob values. No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { createHash } from "node:crypto";
import {
  fotmobMd5Hex, fotmobXmas, fotmobRelUrl, fotmobFetch,
  fotmobRederiveConstants, fotmobXmasConstsNow, fotmobResetXmasState,
  fotmobParseXmasConstants, fotmobLoadConstants, fotmobValidateAndStore,
  fotmobXmasShapeOk, fotmobXmasReadGate, fotmobXmasFor, fmLog,
  FOTMOB_XMAS_REDERIVE_MIN_MS, FOTMOB_XMAS_KV_CANDIDATES,
  FOTMOB_XMAS_KV_LAST_GOOD, FOTMOB_XMAS_KV_MODE,
  fmFetchJson, fetchFotMobNews,
} from "./worker.js";

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name + " " + String(detail).slice(0, 300)); }
}
const eq = (a, b) => a === b;

// Shipped defaults, read from the code itself (never hardcode full
// constants in a test file): snapshot once, before any scenario runs.
fotmobResetXmasState();
const BAKED = fotmobXmasConstsNow();

function resp(status, body, headers = {}) {
  return new Response(body === null ? null : body, { status, headers });
}
function jsonResp(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
}
function xmasRef(relUrl, code, foo, buildTime, salt) {
  const body = { url: relUrl, code, foo, buildTime };
  const sig = createHash("md5").update(JSON.stringify(body) + salt).digest("hex").toUpperCase();
  return Buffer.from(JSON.stringify({ body, signature: sig }), "utf8").toString("base64");
}
function decodeXmas(h) {
  return JSON.parse(Buffer.from(h, "base64").toString("utf8"));
}

// ---------- synthetic fixtures (never live values) ----------
const hexN = (n, seed) => seed.toString(16).padStart(n, "0");
const synth = (seed, btOffsetMs = 0) => ({
  foo: "production:" + hexN(40, seed),
  buildTime: String(Date.now() + btOffsetMs),
  salt: hexN(64, seed + 1000),
});
const CHUNK_URL = "https://static.fotmob.com/_next/static/chunks/pages/_app-abcdef0123456789.js";
const APP_URL = "https://www.fotmob.com/api/data/matches?date=20261203";
const REL = "/api/data/matches?date=20261203";
function homepageHtml(buildId, chunkUrl = CHUNK_URL) {
  return '<html><head><script id="__NEXT_DATA__" type="application/json">{"buildId":"' + buildId + '"}</script></head>'
    + '<body><script src="' + chunkUrl + '"></script></body></html>';
}
// Anchored chunk shape (current worker regexes).
const anchoredChunk = (c) =>
  'n={url:e,code:t.getTime(),foo:"' + c.foo + '",buildTime:"' + c.buildTime + '"},o=u(`${JSON.stringify(n)}' + c.salt + '`)';
// Renamed salt variable: anchored salt regex misses, loose pass must rank it.
const renamedChunk = (c) =>
  'n={url:e,code:t.getTime(),foo:"' + c.foo + '",buildTime:"' + c.buildTime + '"},o=u(`${JSON.stringify(m)}' + c.salt + '`)';
function record(c, buildId, { last200AgeMs = 0, validatedAgeMs = 0, status = "valid" } = {}) {
  const now = Date.now();
  return {
    schema: 1, foo: c.foo, buildTime: c.buildTime, salt: c.salt, buildId,
    derived_from: "homepage_app_chunk",
    observed_at: new Date(now - validatedAgeMs).toISOString(),
    validated_at: new Date(now - validatedAgeMs).toISOString(),
    validated_by: "worker", validation_route: "api-data-matches-date",
    status, last_200_at: new Date(now - last200AgeMs).toISOString(),
    last_reject_at: null, reject_reason: null,
  };
}
function mockKv(initial = {}) {
  const store = new Map(Object.entries(initial));
  const gets = [], puts = [];
  return {
    store, gets, puts,
    kv: {
      get: async (key, opts) => { gets.push(key); return store.has(key) ? store.get(key) : null; },
      put: async (key, value, opts) => { puts.push({ key, value, opts }); store.set(key, value); },
    },
  };
}
const envOf = (kv) => ({ KAHWA_STATE: kv });

// A mock FotMob world: homepage/chunk serve the configured pages; an
// API call 200s only when signed with one of acceptSets (signature
// verified with node:crypto), else 401 build-too-old.
function fotmobWorld({ home, chunk, chunkUrl = CHUNK_URL, acceptSets = [] }) {
  const calls = [];
  const mock = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.startsWith("https://www.fotmob.com/") && !url.includes("/api/")) return resp(200, home);
    if (url.includes("_app-")) return resp(200, chunk);
    const h = (init.headers || {})["x-mas"];
    let d = null;
    try { d = decodeXmas(h); } catch { return resp(401, null, { "x-mas-rejected": "malformed" }); }
    const rel = fotmobRelUrl(url);
    if (d.body.url !== rel) return resp(401, null, { "x-mas-rejected": "url-mismatch" });
    const ok = acceptSets.some((s) => d.body.foo === s.foo && d.body.buildTime === s.buildTime
      && h === xmasRef(rel, d.body.code, s.foo, s.buildTime, s.salt));
    if (!ok) return resp(401, null, { "x-mas-rejected": "build-too-old" });
    return jsonResp({ leagues: [] });
  };
  return { mock, calls };
}
async function captureLogs(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => { lines.push(a.join(" ")); };
  try {
    const ret = await fn();
    return { ret, lines, events: lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) };
  } finally { console.log = orig; }
}
const fmEvents = (evts, event) => evts.filter((e) => e.evt === "xmas" && e.event === event);

// ---------- (1) canonical parser table ----------
{
  const c = synth(11);
  const p = fotmobParseXmasConstants(homepageHtml("AbC123_xYz"), anchoredChunk(c), CHUNK_URL);
  check("parser normal: exact_tuple", p.confidence === "exact_tuple", p.confidence);
  check("parser normal: all three constants", p.foo === c.foo && p.buildTime === c.buildTime && p.salt === c.salt);
  check("parser normal: buildId from homepage __NEXT_DATA__", p.buildId === "AbC123_xYz", p.buildId);
  check("parser normal: chunk URL carries no buildId segment", !CHUNK_URL.includes("/_next/static/AbC"));
}
{
  const c = synth(12);
  const p = fotmobParseXmasConstants(homepageHtml("R3n4m3dBuild"), renamedChunk(c), CHUNK_URL);
  check("parser renamed variable: ranked_tuple", p.confidence === "ranked_tuple", p.confidence);
  check("parser renamed variable: constants still exact", p.foo === c.foo && p.buildTime === c.buildTime && p.salt === c.salt);
  check("parser renamed variable: buildId kept", p.buildId === "R3n4m3dBuild", p.buildId);
}
{
  // Two 64-hex salts at exactly equal spread around foo/buildTime -> tie -> ambiguous.
  const c = synth(13);
  const s1 = hexN(64, 777001), s2 = hexN(64, 777002);
  const fooPart = 'foo:"' + c.foo + '"';
  const btPart = ',buildTime:"' + c.buildTime + '"';
  // Non-hex separator after s1: the salt scan needs a hex boundary
  // (the 'f' of 'foo' is itself a hex char, so a bare s1+fooPart join
  // would hide s1 from the scan). Solve pad from the MEASURED match
  // indices (foo matches at "production:", buildTime at "buildTime"):
  // spread1 = btM - s1Idx(0); spread2 = s2Idx - fooM; tie <=> s2Idx
  // = btM + fooM.
  const head = s1 + " " + fooPart + btPart;
  const fooM = head.indexOf("production:");
  const btM = head.indexOf("buildTime");
  const s2Idx = btM + fooM;
  const padLen = s2Idx - head.length;
  const js = head + " ".repeat(padLen) + s2;
  const spread1 = btM - 0, spread2 = s2Idx - fooM;
  check("parser ambiguous fixture: spreads tie by construction", spread1 === spread2 && padLen >= 0, `${spread1} vs ${spread2} pad ${padLen}`);
  const p = fotmobParseXmasConstants("", js, CHUNK_URL);
  check("parser multiple 64-hex with no ranking: ambiguous", p.confidence === "ambiguous", p.confidence);
  check("parser ambiguous: no constants returned", p.foo === null && p.buildTime === null && p.salt === null);
}
{
  const c = synth(14);
  const noBt = 'foo:"' + c.foo + '",o=u(`${JSON.stringify(n)}' + c.salt + '`)';
  check("parser missing buildTime: none", fotmobParseXmasConstants("", noBt, CHUNK_URL).confidence === "none");
  const noFoo = 'buildTime:"' + c.buildTime + '",o=u(`${JSON.stringify(n)}' + c.salt + '`)';
  check("parser missing foo: none", fotmobParseXmasConstants("", noFoo, CHUNK_URL).confidence === "none");
  const noSalt = 'foo:"' + c.foo + '",buildTime:"' + c.buildTime + '"';
  check("parser missing salt: none", fotmobParseXmasConstants("", noSalt, CHUNK_URL).confidence === "none");
}
{
  // No URL fallback by design (§5.4 correction): even a chunk URL with
  // a /_next/static/<segment>/ path yields null — "chunks" is a
  // directory, not a buildId, and the live chunk URL carries none.
  const c = synth(15);
  const urlWithSeg = "https://static.fotmob.com/_next/static/chunks/pages/_app-abcdef0123456789.js";
  const p = fotmobParseXmasConstants("<html>no next data</html>", anchoredChunk(c), urlWithSeg);
  check("parser buildId absent from homepage: null (no URL fallback)", p.buildId === null, p.buildId);
}
{
  // Shape gate, not the parser: a +8d buildTime parses fine but must not write.
  const c = synth(16, 8 * 86400000);
  const p = fotmobParseXmasConstants(homepageHtml("FutureBuild1"), anchoredChunk(c), CHUNK_URL);
  check("parser future buildTime +8d: parses", p.confidence === "exact_tuple", p.confidence);
  check("shape gate future buildTime +8d: reject", fotmobXmasShapeOk(p) === false);
  check("shape gate past buildTime -91d: reject", fotmobXmasShapeOk({ ...c, buildTime: String(Date.now() - 91 * 86400000) }) === false);
  check("shape gate current buildTime: accept", fotmobXmasShapeOk(synth(17)) === true);
  check("shape gate bad foo (39 hex): reject", fotmobXmasShapeOk({ foo: "production:" + "a".repeat(39), buildTime: synth(17).buildTime, salt: synth(17).salt }) === false);
  check("shape gate bad salt (63 hex): reject", fotmobXmasShapeOk({ foo: synth(17).foo, buildTime: synth(17).buildTime, salt: "b".repeat(63) }) === false);
}

// ---------- (2) validity gate: 200-only write ----------
{
  fotmobResetXmasState();
  const c = synth(21);
  const m = mockKv({});
  const { mock, calls } = fotmobWorld({ home: homepageHtml("Gate200Build"), chunk: anchoredChunk(c), acceptSets: [c] });
  const v = await fotmobValidateAndStore({ ...c, buildId: "Gate200Build", confidence: "exact_tuple" }, { env: envOf(m.kv), fetchFn: mock });
  check("gate 200: ok + wrote", v.ok === true && v.wrote === true, JSON.stringify(v));
  const stored = JSON.parse(m.store.get(FOTMOB_XMAS_KV_CANDIDATES));
  check("gate 200: record stored, schema 1, validated_by worker", stored.length === 1 && stored[0].schema === 1 && stored[0].validated_by === "worker" && stored[0].buildId === "Gate200Build");
  check("gate 200: stored constants are the candidate", stored[0].foo === c.foo && stored[0].buildTime === c.buildTime && stored[0].salt === c.salt);
  check("gate 200: last_good:worker written", JSON.parse(m.store.get(FOTMOB_XMAS_KV_LAST_GOOD)).buildId === "Gate200Build");
  check("gate 200: candidates put carries 7d TTL", m.puts.some((p) => p.key === FOTMOB_XMAS_KV_CANDIDATES && p.opts && p.opts.expirationTtl === 7 * 86400));
  check("gate 200: validation used a fresh date", calls.some((x) => x.url.includes("/api/data/matches?date=") && !x.url.includes("20261203")));
}
for (const status of [401, 500]) {
  fotmobResetXmasState();
  const c = synth(22 + status);
  const m = mockKv({});
  const { mock } = fotmobWorld({ home: homepageHtml("GateFail" + status), chunk: anchoredChunk(c), acceptSets: [] });
  // Force the validation fetch to return the wanted status.
  const strictMock = async (url, init = {}) => {
    if (url.includes("/api/data/matches?date=") && !url.includes("20261203")) return resp(status, null);
    return mock(url, init);
  };
  const { events } = await captureLogs(() => fotmobValidateAndStore(
    { ...c, buildId: "GateFail" + status, confidence: "exact_tuple" }, { env: envOf(m.kv), fetchFn: strictMock }));
  check(`gate ${status}: no write`, m.puts.length === 0 && !m.store.has(FOTMOB_XMAS_KV_CANDIDATES), `puts=${m.puts.length}`);
  check(`gate ${status}: gate_refuse logged`, fmEvents(events, "gate_refuse").length >= 1, JSON.stringify(events));
}
{
  // Candidate older than baked defaults -> monotonicity refuse, before any validation fetch.
  fotmobResetXmasState();
  const old = { foo: "production:" + hexN(40, 31), buildTime: String(Number(BAKED.buildTime) - 86400000), salt: hexN(64, 1031) };
  const m = mockKv({});
  const { mock, calls } = fotmobWorld({ home: homepageHtml("OlderThanBaked"), chunk: anchoredChunk(old), acceptSets: [old] });
  const { ret: v } = await captureLogs(() => fotmobValidateAndStore(
    { ...old, buildId: "OlderThanBaked", confidence: "exact_tuple" }, { env: envOf(m.kv), fetchFn: mock }));
  check("gate older-than-baked: refused", v.ok === false && v.reason === "monotonicity", JSON.stringify(v));
  check("gate older-than-baked: no write, no validation fetch", m.puts.length === 0 && !calls.some((x) => x.url.includes("/api/data/matches?date=") && !x.url.includes("20261203")));
}
{
  // Stale-cached chunk: parses fine, validation 401s -> no write.
  fotmobResetXmasState();
  const c = synth(32);
  const m = mockKv({});
  const { mock } = fotmobWorld({ home: homepageHtml("StaleCached1"), chunk: anchoredChunk(c), acceptSets: [] });
  const v = await fotmobValidateAndStore({ ...c, buildId: "StaleCached1", confidence: "exact_tuple" }, { env: envOf(m.kv), fetchFn: mock });
  check("gate stale-cached chunk: validation 401 -> no write", v.ok === false && v.reason === "validation_401" && m.puts.length === 0, JSON.stringify(v));
}

// ---------- (3) monotonicity + regression override ----------
{
  fotmobResetXmasState();
  const newer = synth(41);
  const older = synth(42, -3600000);
  const m = mockKv({
    [FOTMOB_XMAS_KV_CANDIDATES]: JSON.stringify([record(newer, "NewerBuild41")]),
    [FOTMOB_XMAS_KV_LAST_GOOD]: JSON.stringify({ buildId: "NewerBuild41", at: new Date().toISOString() }),
  });
  const { mock } = fotmobWorld({ home: homepageHtml("OlderBuild42"), chunk: anchoredChunk(older), acceptSets: [older] });
  const v = await fotmobValidateAndStore({ ...older, buildId: "OlderBuild42", confidence: "exact_tuple" }, { env: envOf(m.kv), fetchFn: mock });
  check("monotonicity: older buildTime refused", v.ok === false && v.reason === "monotonicity", JSON.stringify(v));
  check("monotonicity: store unchanged", JSON.parse(m.store.get(FOTMOB_XMAS_KV_CANDIDATES)).length === 1);
  // Regression override admits the same older buildId (F1).
  const m2 = mockKv({
    [FOTMOB_XMAS_KV_CANDIDATES]: JSON.stringify([record(newer, "NewerBuild41")]),
    [FOTMOB_XMAS_KV_LAST_GOOD]: JSON.stringify({ buildId: "NewerBuild41", at: new Date().toISOString() }),
    [FOTMOB_XMAS_KV_MODE]: "regress:OlderBuild42",
  });
  const v2 = await fotmobValidateAndStore({ ...older, buildId: "OlderBuild42", confidence: "exact_tuple" }, { env: envOf(m2.kv), fetchFn: mock });
  check("monotonicity override regress:<buildId>: admitted", v2.ok === true && v2.wrote === true, JSON.stringify(v2));
  // An override naming a DIFFERENT buildId does not admit it.
  const m3 = mockKv({
    [FOTMOB_XMAS_KV_CANDIDATES]: JSON.stringify([record(newer, "NewerBuild41")]),
    [FOTMOB_XMAS_KV_MODE]: "regress:SomeOtherBuild",
  });
  const v3 = await fotmobValidateAndStore({ ...older, buildId: "OlderBuild42", confidence: "exact_tuple" }, { env: envOf(m3.kv), fetchFn: mock });
  check("monotonicity override for another buildId: still refused", v3.ok === false && v3.reason === "monotonicity", JSON.stringify(v3));
}

// ---------- (4) KV read fallback: miss / malformed / stale / unreachable ----------
{
  fotmobResetXmasState();
  const m = mockKv({});
  const r = await fotmobLoadConstants(envOf(m.kv));
  check("kv miss: baked, never throws", r.source === "baked" && r.set.foo === BAKED.foo && r.set.buildTime === BAKED.buildTime, JSON.stringify(r));
}
{
  fotmobResetXmasState();
  const m = mockKv({ [FOTMOB_XMAS_KV_CANDIDATES]: "{not json", [FOTMOB_XMAS_KV_MODE]: "on" });
  const r = await fotmobLoadConstants(envOf(m.kv));
  check("kv malformed JSON: baked, never throws", r.source === "baked" && r.set.foo === BAKED.foo, JSON.stringify(r));
}
{
  fotmobResetXmasState();
  const c = synth(51);
  const m = mockKv({ [FOTMOB_XMAS_KV_CANDIDATES]: JSON.stringify([record(c, "StaleBuild51", { last200AgeMs: 25 * 3600000 })]) });
  const r = await fotmobLoadConstants(envOf(m.kv));
  check("kv stale last_200_at (25h): baked", r.source === "baked" && r.set.foo === BAKED.foo, JSON.stringify(r));
}
{
  fotmobResetXmasState();
  const throwingKv = { get: async () => { throw new Error("kv down"); }, put: async () => { throw new Error("kv down"); } };
  const { ret: rThrown, events } = await captureLogs(() => fotmobLoadConstants(envOf(throwingKv)));
  check("kv unreachable: baked, never throws", rThrown.source === "baked" && rThrown.set.foo === BAKED.foo, JSON.stringify(rThrown));
  const r2 = await fotmobLoadConstants(envOf(throwingKv));
  check("kv unreachable: result is baked", r2.source === "baked" && r2.set.foo === BAKED.foo, JSON.stringify(r2));
  check("kv unreachable: resolve_kv_error logged", fmEvents(events, "resolve_kv_error").length >= 1, JSON.stringify(events));
}
{
  fotmobResetXmasState();
  const r = await fotmobLoadConstants(null);
  check("kv no env at all: baked", r.source === "baked" && r.set.foo === BAKED.foo, JSON.stringify(r));
  const r2 = await fotmobLoadConstants({});
  check("kv env without binding: baked", r2.source === "baked", JSON.stringify(r2));
}

// ---------- (5) multi-candidate ----------
{
  fotmobResetXmasState();
  const a = synth(61), b = synth(62);
  const m = mockKv({
    [FOTMOB_XMAS_KV_CANDIDATES]: JSON.stringify([
      record(a, "CandA61", { last200AgeMs: 3600000 }),
      record(b, "CandB62", { last200AgeMs: 0 }),
    ]),
    [FOTMOB_XMAS_KV_LAST_GOOD]: JSON.stringify({ buildId: "CandA61", at: new Date().toISOString() }),
  });
  const r = await fotmobLoadConstants(envOf(m.kv));
  check("multi-candidate: runtime last_good preferred over fresher other", r.source === "kv" && r.set.foo === a.foo, JSON.stringify(r));
}
{
  fotmobResetXmasState();
  const a = synth(63), b = synth(64);
  const m = mockKv({
    [FOTMOB_XMAS_KV_CANDIDATES]: JSON.stringify([
      record(a, "CandA63", { last200AgeMs: 0 }),
      record(b, "CandB64", { last200AgeMs: 0 }),
    ]),
    [FOTMOB_XMAS_KV_LAST_GOOD]: JSON.stringify({ buildId: "CandA63", at: new Date().toISOString() }),
  });
  // Only B signs 200; A (last_good) is rejected -> ladder tries B.
  const { mock, calls } = fotmobWorld({ home: homepageHtml("Unused"), chunk: "", acceptSets: [b] });
  const r = await fotmobFetch(APP_URL, {}, mock, envOf(m.kv));
  check("multi-candidate: rejected current -> next valid used, 200", r && r.status === 200, String(r && r.status));
  check("multi-candidate: module now holds B", fotmobXmasConstsNow().foo === b.foo, fotmobXmasConstsNow().foo);
  check("multi-candidate: exactly 2 API attempts (A 401, B 200)", calls.filter((x) => x.url.includes("/api/")).length === 2);
}

// ---------- (6) throttle alignment + no-retry-on-identical ----------
{
  check("throttle policy value is 600000 (10 min, system-wide)", FOTMOB_XMAS_REDERIVE_MIN_MS === 600000, String(FOTMOB_XMAS_REDERIVE_MIN_MS));
  fotmobResetXmasState();
  // Homepage serves the CURRENT (shipped) chunk: re-derive is identical twice.
  const home = homepageHtml("ShippedBuild");
  const staleChunk = 'n={url:e,code:t.getTime(),foo:"' + BAKED.foo + '",buildTime:"' + BAKED.buildTime + '"},o=u(`${JSON.stringify(n)}' + BAKED.salt + '`)';
  let homeFetches = 0;
  const mock = async (url, init = {}) => {
    if (url.startsWith("https://www.fotmob.com/") && !url.includes("/api/")) { homeFetches++; return resp(200, home); }
    if (url.includes("_app-")) return resp(200, staleChunk);
    return resp(401, null, { "x-mas-rejected": "build-too-old" });
  };
  const first = await fotmobRederiveConstants(mock);
  check("identical re-derive: returns false (no retry)", first === false, JSON.stringify(first));
  const second = await fotmobRederiveConstants(mock);
  check("throttle: second re-derive inside 10 min returns null", second === null, JSON.stringify(second));
  check("throttle: second attempt fetched no homepage", homeFetches === 2, `homeFetches=${homeFetches}`);
}
{
  // The live bug, now a test: 401 + re-derive returning the identical
  // constants must NOT retry the API (old code retried anyway).
  fotmobResetXmasState();
  let apiCalls = 0;
  const home = homepageHtml("ShippedBuild");
  const staleChunk = 'n={url:e,code:t.getTime(),foo:"' + BAKED.foo + '",buildTime:"' + BAKED.buildTime + '"},o=u(`${JSON.stringify(n)}' + BAKED.salt + '`)';
  const mock = async (url, init = {}) => {
    if (url.startsWith("https://www.fotmob.com/") && !url.includes("/api/")) return resp(200, home);
    if (url.includes("_app-")) return resp(200, staleChunk);
    apiCalls++;
    return resp(401, null, { "x-mas-rejected": "build-too-old" });
  };
  const r = await fotmobFetch(APP_URL, {}, mock);
  check("no-retry-on-identical: API fetched exactly once", apiCalls === 1 && r && r.status === 401, `apiCalls=${apiCalls}`);
}

// ---------- (7) cache-busted second re-derive ----------
{
  fotmobResetXmasState();
  const fresh = synth(71);
  const staleChunk = 'n={url:e,code:t.getTime(),foo:"' + BAKED.foo + '",buildTime:"' + BAKED.buildTime + '"},o=u(`${JSON.stringify(n)}' + BAKED.salt + '`)';
  const freshChunk = anchoredChunk(fresh);
  let sawNoStore = false, sawBustParam = false;
  const mock = async (url, init = {}) => {
    if (url.startsWith("https://www.fotmob.com/") && !url.includes("/api/")) {
      if (url.includes("xmascb=")) sawBustParam = true;
      if (init && init.cache === "no-store") sawNoStore = true;
      return resp(200, homepageHtml("FreshBuild71"));
    }
    if (url.includes("_app-")) {
      if (init && init.cache === "no-store") return resp(200, freshChunk);
      return resp(200, staleChunk);
    }
    // API: 401 while signed with baked, 200 with the fresh set.
    const h = (init.headers || {})["x-mas"];
    let d = null;
    try { d = decodeXmas(h); } catch { return resp(401, null, { "x-mas-rejected": "malformed" }); }
    if (d.body.foo === fresh.foo && d.body.buildTime === fresh.buildTime
      && h === xmasRef(REL, d.body.code, fresh.foo, fresh.buildTime, fresh.salt)) return jsonResp({ leagues: [] });
    return resp(401, null, { "x-mas-rejected": "build-too-old" });
  };
  const r = await fotmobFetch(APP_URL, {}, mock);
  check("cache-busted second re-derive: final 200", r && r.status === 200, String(r && r.status));
  check("cache-busted second re-derive: used cache no-store", sawNoStore === true);
  check("cache-busted second re-derive: used cache-defeating param", sawBustParam === true);
  check("cache-busted second re-derive: fresh constants adopted", fotmobXmasConstsNow().foo === fresh.foo);
}

// ---------- (8) write-back throttle ----------
{
  fotmobResetXmasState();
  const c = synth(81);
  const m = mockKv({
    [FOTMOB_XMAS_KV_CANDIDATES]: JSON.stringify([record(c, "WbBuild81", { last200AgeMs: 10 * 60000 })]),
    [FOTMOB_XMAS_KV_LAST_GOOD]: JSON.stringify({ buildId: "WbBuild81", at: new Date().toISOString() }),
  });
  const { mock } = fotmobWorld({ home: homepageHtml("Unused"), chunk: "", acceptSets: [c] });
  const r = await fotmobFetch(APP_URL, {}, mock, envOf(m.kv));
  check("write-back: fresh last_200_at (10 min) -> no refresh write", r && r.status === 200 && m.puts.length === 0, `puts=${m.puts.length}`);
}
{
  fotmobResetXmasState();
  const c = synth(82);
  const m = mockKv({
    [FOTMOB_XMAS_KV_CANDIDATES]: JSON.stringify([record(c, "WbBuild82", { last200AgeMs: 7 * 3600000 })]),
    [FOTMOB_XMAS_KV_LAST_GOOD]: JSON.stringify({ buildId: "WbBuild82", at: new Date().toISOString() }),
  });
  const { mock } = fotmobWorld({ home: homepageHtml("Unused"), chunk: "", acceptSets: [c] });
  const r1 = await fotmobFetch(APP_URL, {}, mock, envOf(m.kv));
  const putsAfterFirst = m.puts.length;
  check("write-back: stale last_200_at (7h) -> refresh write on 200", r1 && r1.status === 200 && putsAfterFirst >= 1, `puts=${putsAfterFirst}`);
  const refreshed = JSON.parse(m.store.get(FOTMOB_XMAS_KV_CANDIDATES))[0];
  check("write-back: last_200_at refreshed to now", Date.now() - Date.parse(refreshed.last_200_at) < 60000, refreshed.last_200_at);
  const r2 = await fotmobFetch(APP_URL, {}, mock, envOf(m.kv));
  check("write-back: second 200 inside 30 min -> no further write", r2 && r2.status === 200 && m.puts.length === putsAfterFirst, `puts=${m.puts.length} vs ${putsAfterFirst}`);
}

// ---------- (9) kill switch ----------
{
  fotmobResetXmasState();
  const k = synth(91);
  const m = mockKv({
    [FOTMOB_XMAS_KV_CANDIDATES]: JSON.stringify([record(k, "KillBuild91", { last200AgeMs: 0 })]),
    [FOTMOB_XMAS_KV_LAST_GOOD]: JSON.stringify({ buildId: "KillBuild91", at: new Date().toISOString() }),
    [FOTMOB_XMAS_KV_MODE]: "off",
  });
  const r = await fotmobLoadConstants(envOf(m.kv));
  check("kill switch off: load returns disabled + baked", r.source === "disabled" && r.set.foo === BAKED.foo, JSON.stringify(r));
  // The KV candidate must be ignored by the ladder too: first API
  // attempt is signed with baked, and re-derive serves the fetch.
  const fresh = synth(92);
  const mock = async (url, init = {}) => {
    if (url.startsWith("https://www.fotmob.com/") && !url.includes("/api/")) return resp(200, homepageHtml("KillFresh92"));
    if (url.includes("_app-")) return resp(200, anchoredChunk(fresh));
    const h = (init.headers || {})["x-mas"];
    const d = decodeXmas(h);
    if (d.body.foo === fresh.foo && h === xmasRef(fotmobRelUrl(url), d.body.code, fresh.foo, fresh.buildTime, fresh.salt)) return jsonResp({ leagues: [] });
    return resp(401, null, { "x-mas-rejected": "build-too-old" });
  };
  const firstCall = await fotmobFetch(APP_URL, {}, mock, envOf(m.kv));
  check("kill switch off: legacy path serves the fetch (200)", firstCall && firstCall.status === 200, String(firstCall && firstCall.status));
  const getsBefore = m.gets.length;
  await fotmobLoadConstants(envOf(m.kv));
  check("kill switch off: mode cached, no further KV reads", m.gets.length === getsBefore, `${m.gets.length} vs ${getsBefore}`);
  check("kill switch off: no KV writes", m.puts.length === 0, `puts=${m.puts.length}`);
}

// ---------- (10) F-1 log shape: truncated constants only ----------
{
  fotmobResetXmasState();
  const c = synth(101);
  const fullFoo = c.foo, fullSalt = c.salt;
  const m = mockKv({
    [FOTMOB_XMAS_KV_CANDIDATES]: JSON.stringify([record(c, "LogBuild101", { last200AgeMs: 0 })]),
    [FOTMOB_XMAS_KV_LAST_GOOD]: JSON.stringify({ buildId: "LogBuild101", at: new Date().toISOString() }),
  });
  const { mock } = fotmobWorld({ home: homepageHtml("Unused"), chunk: "", acceptSets: [c] });
  const { lines, events } = await captureLogs(() => fotmobFetch(APP_URL, {}, mock, envOf(m.kv)));
  const xmasLines = lines.filter((l) => { try { return JSON.parse(l).evt === "xmas"; } catch { return false; } });
  check("F-1: at least one xmas log line", xmasLines.length >= 1, `lines=${xmasLines.length}`);
  const allSingleLineJson = xmasLines.every((l) => { try { JSON.parse(l); return !l.includes("\n"); } catch { return false; } });
  check("F-1: every xmas line is single-line JSON", allSingleLineJson);
  const shapeOk = xmasLines.every((l) => {
    const e = JSON.parse(l);
    return typeof e.isolate === "string" && e.isolate.length === 8 && e.runtime === "worker" && typeof e.ts === "string" && typeof e.event === "string";
  });
  check("F-1: isolate (8 chars) + runtime worker + ts + event on every line", shapeOk);
  const joined = lines.join("\n");
  check("F-1: NO full foo anywhere in output", !joined.includes(fullFoo), "full foo leaked");
  check("F-1: NO full salt anywhere in output", !joined.includes(fullSalt), "full salt leaked");
  check("F-1: truncated foo8/salt8 present instead", xmasLines.some((l) => {
    const e = JSON.parse(l);
    return e.foo8 === fullFoo.slice("production:".length, "production:".length + 8) || e.salt8 === fullSalt.slice(0, 8);
  }));
  // fmLog never throws, even when console.log does (F8 is about fmLog).
  const origLog = console.log;
  console.log = () => { throw new Error("log sink down"); };
  let threw = false;
  try { fmLog("test_event_never_throws", { foo8: "a1b2c3d4" }); } catch { threw = true; }
  console.log = origLog;
  check("F-1: fmLog never throws when the sink fails", threw === false);
}

// ---------- (11) writer-throw fallback (F6) ----------
{
  fotmobResetXmasState();
  const c = synth(111);
  const store = new Map();
  const kv = {
    get: async (key) => (store.has(key) ? store.get(key) : null),
    put: async () => { throw new Error("kv write down"); },
  };
  // First API attempt (baked) 401s; re-derive finds c; validation 200s;
  // the KV write throws; the retry with c must still 200.
  const { mock } = fotmobWorld({ home: homepageHtml("WriterThrow111"), chunk: anchoredChunk(c), acceptSets: [c] });
  const r = await fotmobFetch(APP_URL, {}, mock, envOf(kv));
  check("writer-throw: old path serves the fetch (200)", r && r.status === 200, String(r && r.status));
  check("writer-throw: re-derived constants adopted in memory", fotmobXmasConstsNow().foo === c.foo);
}

// ---------- (12) logging-never-blocks (F8) ----------
{
  fotmobResetXmasState();
  const c = synth(121);
  const m = mockKv({
    [FOTMOB_XMAS_KV_CANDIDATES]: JSON.stringify([record(c, "LogBlock121", { last200AgeMs: 0 })]),
    [FOTMOB_XMAS_KV_LAST_GOOD]: JSON.stringify({ buildId: "LogBlock121", at: new Date().toISOString() }),
  });
  const { mock } = fotmobWorld({ home: homepageHtml("Unused"), chunk: "", acceptSets: [c] });
  const origLog = console.log;
  console.log = () => { throw new Error("log sink down"); };
  let r = null, threw = false;
  try { r = await fotmobFetch(APP_URL, {}, mock, envOf(m.kv)); } catch { threw = true; }
  console.log = origLog;
  check("logging-never-blocks: signing path unaffected by a dead log sink", threw === false && r && r.status === 200, `threw=${threw} status=${r && r.status}`);
}

// ---------- (13) read-side gate ----------
{
  fotmobResetXmasState();
  const good = synth(131);
  const malformed = { schema: 99, foo: "production:zzzz", buildTime: "123", salt: "x", buildId: "Bad1", validated_at: new Date().toISOString(), status: "valid" };
  const rawList = JSON.stringify([malformed, record(good, "GoodBuild131", { last200AgeMs: 0 })]);
  const m = mockKv({ [FOTMOB_XMAS_KV_CANDIDATES]: rawList });
  const r = await fotmobLoadConstants(envOf(m.kv));
  check("read-side gate: malformed candidate ignored, valid one used", r.source === "kv" && r.set.foo === good.foo, JSON.stringify(r));
  check("read-side gate: no auto-delete (raw store unchanged, no puts)", m.puts.length === 0 && m.store.get(FOTMOB_XMAS_KV_CANDIDATES) === rawList, `puts=${m.puts.length}`);
}
{
  fotmobResetXmasState();
  const s = synth(132);
  const m = mockKv({
    [FOTMOB_XMAS_KV_CANDIDATES]: JSON.stringify([record(s, "SuspectBuild132", { last200AgeMs: 0, status: "suspect" })]),
    [FOTMOB_XMAS_KV_LAST_GOOD]: JSON.stringify({ buildId: "SuspectBuild132", at: new Date().toISOString() }),
  });
  const r = await fotmobLoadConstants(envOf(m.kv));
  check("read-side gate: suspect candidate still tried for its own runtime", r.source === "kv" && r.set.foo === s.foo, JSON.stringify(r));
}
{
  fotmobResetXmasState();
  const bad = { schema: 1, foo: "production:" + hexN(40, 133), buildTime: String(Date.now()), salt: hexN(64, 1133), buildId: "NoValidatedAt", status: "valid" };
  check("read-side gate: missing validated_at -> rejected", fotmobXmasReadGate(bad) === false);
  check("read-side gate: rejected status -> rejected", fotmobXmasReadGate({ ...record(synth(134), "Rej134"), status: "rejected" }) === false);
  check("read-side gate: schema 2 -> rejected", fotmobXmasReadGate({ ...record(synth(135), "S2"), schema: 2 }) === false);
  check("read-side gate: valid record -> accepted", fotmobXmasReadGate(record(synth(136), "Ok136")) === true);
}

// ---------- env threading: fmFetchJson / fetchFotMobNews / fotmobXmasFor ----------
{
  fotmobResetXmasState();
  const c = synth(141);
  const m = mockKv({
    [FOTMOB_XMAS_KV_CANDIDATES]: JSON.stringify([record(c, "ThreadBuild141", { last200AgeMs: 0 })]),
    [FOTMOB_XMAS_KV_LAST_GOOD]: JSON.stringify({ buildId: "ThreadBuild141", at: new Date().toISOString() }),
  });
  const savedFetch = globalThis.fetch;
  const { mock } = fotmobWorld({ home: homepageHtml("Unused"), chunk: "", acceptSets: [c] });
  globalThis.fetch = mock;
  try {
    // fmFetchJson has no fetchFn param: it uses global fetch + fetchWithTimeout.
    // fetchWithTimeout wraps global fetch, so the mock sees the call.
    const j = await fmFetchJson(APP_URL, envOf(m.kv));
    check("threading: fmFetchJson(env) resolves via the KV candidate", j && Array.isArray(j.leagues), JSON.stringify(j));
    check("threading: fmFetchJson adopted the KV constants", fotmobXmasConstsNow().foo === c.foo);
  } finally { globalThis.fetch = savedFetch; }
}
{
  fotmobResetXmasState();
  const c = synth(142);
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (url.includes("tlnews")) {
      const h = (init.headers || {})["x-mas"];
      const d = decodeXmas(h);
      if (d.body.foo !== c.foo) return resp(401, null, { "x-mas-rejected": "build-too-old" });
      return jsonResp({ data: [{ id: "n1", title: "T", lead: "L", page: { url: "/news/1" }, gmtTime: "2026-12-03" }] });
    }
    if (url.startsWith("https://www.fotmob.com/") && !url.includes("/api/")) return resp(200, homepageHtml("ThreadNews142"));
    if (url.includes("_app-")) return resp(200, anchoredChunk(c));
    return resp(404, null);
  };
  try {
    // fetchFotMobNews with NO env: re-derive path (legacy) still works.
    const items = await fetchFotMobNews({ id: 47 });
    check("threading: fetchFotMobNews() legacy re-derive works", items.length === 1 && items[0].title === "T", JSON.stringify(items));
  } finally { globalThis.fetch = savedFetch; }
}
{
  const c = synth(143);
  const h = fotmobXmasFor(REL, c, 1796283937039);
  check("fotmobXmasFor signs with the explicit set", h === xmasRef(REL, 1796283937039, c.foo, c.buildTime, c.salt));
  check("fotmobMd5Hex unchanged", fotmobMd5Hex("abc") === "900150983cd24fb0d6963f7d28e17f72");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
