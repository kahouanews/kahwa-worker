// test-perfile-fix-w23-bulletin-Q048.mjs — kahwa-worker/kahwa-bulletin-gw.js Q-048 (9 Dec 2026; v2 11 Dec 2026).
// The /gemini TTS daily cap is a DO lease (TtsCapDO): claim before the voice call,
// confirm on 2xx, release on non-2xx; a 60 s lease bounds a stuck slot; a DO-unreachable
// claim fails closed with 429. v2: confirmed and pending are separate (claim adds pending
// only, confirm moves it to confirmed, expiry prunes to a tombstone whose confirm still
// re-debits), reads expose confirmed (monotonic) apart from pending, the KV mirror/seed/
// fallback are sunset, the voice fetch is bounded by a 50 s timeout inside the 60 s lease,
// an optional x-idempotency-key dedupes claims, and confirm-latency stats are kept.
// Drives the real /gemini route with a stubbed VOICE binding; the TTSCAP stub wraps the
// REAL TtsCapDO class over in-memory storage (deep-copied like real DO storage), so the
// gateway path and the class can never drift apart. The class is also driven directly (§9).
// Run: node test-perfile-fix-w23-bulletin-Q048.mjs (exit 0 = all pass).
// GW_SRC env var overrides the gateway file under test (default ./kahwa-bulletin-gw.js).
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { createHash } from "node:crypto";

const SRC = process.env.GW_SRC || "./kahwa-bulletin-gw.js";
const mod = await import(pathToFileURL(resolve(SRC)).href);
const gw = mod.default;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const MODEL = "gemini-tts-test";
const CAP = 8;
// --- controllable clock: Date.now is mocked so leases (60 s) and day rollovers are exact ---
const realNow = Date.now;
let fakeNow = Date.parse("2026-12-09T12:00:00Z"); // mid-day: today() is stable across +/-61 s
Date.now = () => fakeNow;
const advance = (ms) => { fakeNow += ms; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date(Date.now() + 3600000).toISOString().slice(0, 10);
const K = () => `tts:${today()}:${MODEL}`, KT = () => `tts:${today()}`;

// --- in-memory KV (get/put/delete/list over one Map) ---
function makeKv(seed = {}) {
  const store = new Map(Object.entries(seed));
  return {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, String(v)); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix = "" } = {}) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((k) => ({ name: k })), list_complete: true }),
    _store: store,
  };
}

// --- TTSCAP stub: the REAL TtsCapDO over in-memory storage, one instance per day name.
// failOps injects DO failures per op (fail-closed / fail-soft paths).
function makeDoInstance(kv) {
  const store = new Map(); let alarmAt = null, puts = 0;
  const storage = {
    get: async (k) => (store.has(k) ? structuredClone(store.get(k)) : undefined),
    put: async (k, v) => { store.set(k, structuredClone(v)); puts++; },
    delete: async (k) => { store.delete(k); },
    getAlarm: async () => alarmAt,
    setAlarm: async (t) => { alarmAt = t; },
    deleteAlarm: async () => { alarmAt = null; },
  };
  // Emulate the runtime: blockConcurrencyWhile serialises ops like a real DO.
  let tail = Promise.resolve();
  const blockConcurrencyWhile = (fn) => { const p = tail.then(fn, fn); tail = p.then(() => {}, () => {}); return p; };
  const inst = new mod.TtsCapDO({ storage, blockConcurrencyWhile }, { KV: kv });
  const failOps = new Set();
  return {
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      if (failOps.has(body.op)) throw new Error("do down: " + body.op);
      return inst.fetch(new Request("https://x/", { method: "POST", body: init.body }));
    },
    alarm: async () => inst.alarm(),
    _blob: () => (store.has("cap") ? structuredClone(store.get("cap")) : null),
    _seedBlob: (b) => { store.set("cap", structuredClone(b)); },
    _writes: () => puts, _alarm: () => alarmAt, _failOps: failOps, _inst: inst,
  };
}
function makeTtsCap(kv) {
  const instances = new Map();
  return {
    idFromName: (name) => name,
    get: (id) => { if (!instances.has(id)) instances.set(id, makeDoInstance(kv)); return instances.get(id); },
    _instances: instances,
  };
}

function mkEnv(seed = {}, voice) {
  const kv = makeKv(seed);
  const ttscap = makeTtsCap(kv);
  return { KAHWA_KEY: "K", VOICE_TOKEN: "vt", KV: kv, TTSCAP: ttscap, _store: kv._store, _ttscap: ttscap, VOICE: { fetch: voice } };
}
async function call(env, model = MODEL, headers = {}) {
  return gw.fetch(new Request(`https://gw.test/gemini?m=${model}`, {
    method: "POST",
    headers: { "x-kahwa-key": "K", "content-type": "application/json", ...headers },
    body: JSON.stringify({ contents: [] }),
  }), env);
}
async function status(env, m) {
  const q = m ? `?m=${encodeURIComponent(m)}` : "";
  const r = await gw.fetch(new Request("https://gw.test/status" + q, { headers: { "x-kahwa-key": "K" } }), env);
  return { status: r.status, json: await r.json() };
}
async function dostats(env) {
  const r = await gw.fetch(new Request("https://gw.test/dostats", { headers: { "x-kahwa-key": "K" } }), env);
  return { status: r.status, json: await r.json() };
}
async function doOp(env, body, day = today()) {
  const inst = env.TTSCAP.get("tts:" + day);
  const r = await inst.fetch("https://x/", { method: "POST", body: JSON.stringify(body) });
  return { status: r.status, json: await r.json(), _inst: inst };
}
const okVoice = () => new Response(JSON.stringify({ audio: "x" }), { status: 200, headers: { "content-type": "application/json" } });
const errVoice = (status) => new Response(JSON.stringify({ error: "boom" }), { status, headers: { "content-type": "application/json" } });
const noMirror = (env) => ![...env._store.keys()].some((k) => k.startsWith("tts:"));
// Pre-fill n confirmed units for MODEL through real claim+confirm ops (no KV seed in v2).
async function prefill(env, n, model = MODEL) {
  for (let i = 0; i < n; i++) {
    const c = await doOp(env, { op: "claim", m: model, cap: 1000 });
    await doOp(env, { op: "confirm", claimId: c.json.claimId });
  }
}

// --- (1) concurrency: 12 parallel calls at cap-1 -> exactly 1x200, 11x429, final confirmed = cap ---
{
  let voiceCalls = 0;
  const env = mkEnv({}, async () => { voiceCalls++; await sleep(30); return okVoice(); });
  await prefill(env, CAP - 1);
  const rs = await Promise.all(Array.from({ length: 12 }, () => call(env)));
  const n200 = rs.filter((r) => r.status === 200).length, n429 = rs.filter((r) => r.status === 429).length;
  check("1: 12 parallel at cap-1 -> exactly 1x200", n200 === 1, `200s=${n200}`);
  check("1: 12 parallel at cap-1 -> exactly 11x429", n429 === 11, `429s=${n429}`);
  check("1: 12 parallel at cap-1 -> voice called once", voiceCalls === 1, `calls=${voiceCalls}`);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("1: final confirmed = cap, pending 0", rd.json.confirmed === CAP && rd.json.totalConfirmed === CAP && rd.json.pending === 0, JSON.stringify(rd.json));
  check("1: read source is do", rd.json.source === "do", `source=${rd.json.source}`);
  check("1: no KV mirror written (sunset)", noMirror(env), [...env._store.keys()].join(","));
  const r429 = rs.find((r) => r.status === 429);
  const body429 = r429 ? await r429.text() : "(no 429 response)";
  check("1: cap 429 body is the old gateway message", body429 === `{"err":"tts daily cap reached in gateway for ${MODEL}"}`, body429);
}
{
  // ...and a live pending claim must NOT double-count: at 6 confirmed + 1 in-flight, a second call still has a free slot.
  const resolvers = [];
  const env = mkEnv({}, () => new Promise((res) => resolvers.push(() => res(okVoice()))));
  await prefill(env, 6);
  const pA = call(env);
  await sleep(10); // A has claimed (6 confirmed + 1 pending) and is waiting on voice
  const mid = await doOp(env, { op: "read", m: MODEL });
  check("1b: in-flight claim reads confirmed=6 pending=1 used=7", mid.json.confirmed === 6 && mid.json.pending === 1 && mid.json.used === 7, JSON.stringify(mid.json));
  const pB = call(env);
  await sleep(10); // B claims too (6 + 2 pending = cap) instead of 429ing on the pending claim
  resolvers.forEach((f) => f());
  const [rA, rB] = await Promise.all([pA, pB]);
  check("1b: pending claim does not double-count (both succeed below cap)", rA.status === 200 && rB.status === 200, `statuses=${rA.status},${rB.status}`);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("1b: both confirms land at cap confirmed", rd.json.confirmed === CAP && rd.json.pending === 0, JSON.stringify(rd.json));
}

// --- (2) release-on-error: voice 500 -> confirmed unchanged, pending dropped ---
{
  const env = mkEnv({}, async () => errVoice(500));
  const r = await call(env);
  check("2: voice 500 passes through as 500", r.status === 500, "status=" + r.status);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("2: voice 500 leaves confirmed 0 pending 0", rd.json.confirmed === 0 && rd.json.totalConfirmed === 0 && rd.json.pending === 0, JSON.stringify(rd.json));
  check("2: voice 500 writes no KV mirror", noMirror(env), [...env._store.keys()].join(","));
}

// --- (3) confirm: voice 200 -> confirmed +1 and stays ---
{
  const env = mkEnv({}, async () => okVoice());
  const r = await call(env);
  check("3: voice 200 passes through as 200", r.status === 200, "status=" + r.status);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3: voice 200 confirms exactly 1", rd.json.confirmed === 1 && rd.json.totalConfirmed === 1 && rd.json.pending === 0, JSON.stringify(rd.json));
  await sleep(10);
  const rd2 = await doOp(env, { op: "read", m: MODEL });
  check("3: confirmed stays +1 after the response", rd2.json.confirmed === 1, JSON.stringify(rd2.json));
  check("3: no KV mirror written (sunset)", noMirror(env), [...env._store.keys()].join(","));
}

// --- (4) lease expiry: claim, no confirm/release, +61 s + alarm -> pending prunes to tombstone, slot reusable ---
{
  const env = mkEnv({}, async () => okVoice());
  const inst = env.TTSCAP.get("tts:" + today());
  const c = await doOp(env, { op: "claim", m: MODEL, cap: CAP });
  check("4: claim succeeds", c.json.ok === true && !!c.json.claimId, JSON.stringify(c.json));
  const rd0 = await doOp(env, { op: "read", m: MODEL });
  check("4: claimed reads confirmed=0 pending=1 used=1", rd0.json.confirmed === 0 && rd0.json.pending === 1 && rd0.json.used === 1, JSON.stringify(rd0.json));
  check("4: alarm is set at the lease expiry", inst._alarm() === fakeNow + 60000, `alarm=${inst._alarm()} now=${fakeNow}`);
  advance(61000);
  await inst.alarm();
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("4: after +61 s + alarm pending is 0, confirmed still 0", rd.json.confirmed === 0 && rd.json.pending === 0 && rd.json.used === 0, JSON.stringify(rd.json));
  check("4: expired lease is a tombstone in the blob", !!inst._blob().expired?.[c.json.claimId], JSON.stringify(inst._blob()));
  check("4: alarm stops when no pending remain", inst._alarm() === null, `alarm=${inst._alarm()}`);
  const r = await call(env);
  check("4: the slot is usable again", r.status === 200, "status=" + r.status);
}

// --- (5) TTL boundary: two claims 61 s apart at cap-1 -> both succeed (lazy prune, no alarm);
// confirming the expired first claim now RE-DEBITS via its tombstone (truth over cap) ---
{
  const env = mkEnv({}, async () => okVoice());
  await prefill(env, CAP - 1);
  const c1 = await doOp(env, { op: "claim", m: MODEL, cap: CAP });
  check("5: first claim at cap-1 succeeds", c1.json.ok === true, JSON.stringify(c1.json));
  advance(61000); // no alarm invoked: the second claim's lazy prune must tombstone the first lease
  const c2 = await doOp(env, { op: "claim", m: MODEL, cap: CAP });
  check("5: second claim 61 s later succeeds", c2.json.ok === true, JSON.stringify(c2.json));
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("5: used is back at cap (not cap+1) before the late confirm", rd.json.used === CAP && rd.json.confirmed === CAP - 1 && rd.json.pending === 1, JSON.stringify(rd.json));
  const cf = await doOp(env, { op: "confirm", claimId: c1.json.claimId });
  check("5: confirming the expired first claim re-debits (late, not noop)", cf.json.ok === true && cf.json.late === true && !cf.json.noop, JSON.stringify(cf.json));
  const rd2 = await doOp(env, { op: "read", m: MODEL });
  check("5: confirmed reaches cap with c2 still pending (used cap+1, truth over cap)", rd2.json.confirmed === CAP && rd2.json.pending === 1 && rd2.json.used === CAP + 1, JSON.stringify(rd2.json));
}

// --- (6) fail-closed: DO stub throws on claim -> exact §5 429, voice never invoked ---
{
  let voiceCalls = 0;
  const env = mkEnv({}, async () => { voiceCalls++; return okVoice(); });
  env.TTSCAP.get("tts:" + today())._failOps.add("claim");
  const r = await call(env);
  const body = await r.text();
  check("6: DO down at claim -> 429", r.status === 429, "status=" + r.status);
  check("6: fail-closed message is exact", body === `{"err":"tts counter unavailable (fail-closed) for ${MODEL}"}`, body);
  check("6: voice is never invoked", voiceCalls === 0, `calls=${voiceCalls}`);
  check("6: no KV mirror written", noMirror(env), [...env._store.keys()].join(","));
}

// --- (7) day rollover: claim at day D, advance to D+1 -> new day-object starts at 0, D untouched ---
{
  const env = mkEnv({}, async () => okVoice());
  const dayD = today();
  const r1 = await call(env);
  check("7: day-D call succeeds", r1.status === 200, "status=" + r1.status);
  const rdD = await doOp(env, { op: "read", m: MODEL }, dayD);
  check("7: day-D confirmed is 1", rdD.json.confirmed === 1 && rdD.json.totalConfirmed === 1, JSON.stringify(rdD.json));
  advance(86400000);
  const dayE = today();
  check("7: clock advanced to the next day", dayE !== dayD, `${dayD} -> ${dayE}`);
  const r2 = await call(env);
  check("7: day-D+1 call succeeds", r2.status === 200, "status=" + r2.status);
  const rdE = await doOp(env, { op: "read", m: MODEL }, dayE);
  check("7: new day-object starts at 0 then confirms its own 1", rdE.json.confirmed === 1 && rdE.json.totalConfirmed === 1, JSON.stringify(rdE.json));
  const rdD2 = await doOp(env, { op: "read", m: MODEL }, dayD);
  check("7: day-D object is untouched", rdD2.json.confirmed === 1 && rdD2.json.totalConfirmed === 1, JSON.stringify(rdD2.json));
  check("7: no per-day KV mirror keys (sunset)", noMirror(env), [...env._store.keys()].join(","));
}

// --- (8) sunset: a pre-populated KV mirror is IGNORED — fresh day starts at 0 ---
{
  const seed = { [K()]: "3", [KT()]: "3" };
  const env = mkEnv(seed, async () => okVoice());
  const r = await call(env);
  check("8: first call of a mirror-seeded day succeeds", r.status === 200, "status=" + r.status);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("8: fresh day starts at 0 despite the mirror (confirmed 1 after one call)", rd.json.confirmed === 1 && rd.json.totalConfirmed === 1, JSON.stringify(rd.json));
  check("8: mirror keys untouched", env._store.get(K()) === "3" && env._store.get(KT()) === "3", `${K()}=${env._store.get(K())}`);
}

// --- /status (confirmed + pending) + /dostats (tts writes + latency fold-in) ---
{
  const env = mkEnv({}, async () => okVoice());
  await call(env);
  const st = await status(env, MODEL);
  check("status: tts_today=1 tts_model=1 (confirmed)", st.json.tts_today === 1 && st.json.tts_model === 1, JSON.stringify(st.json));
  check("status: tts_pending=0 tts_model_pending=0", st.json.tts_pending === 0 && st.json.tts_model_pending === 0, JSON.stringify(st.json));
  const st2 = await status(env);
  check("status: no ?m -> tts_model/tts_model_pending stay undefined, tts_pending present", st2.json.tts_today === 1 && st2.json.tts_model === undefined && st2.json.tts_model_pending === undefined && st2.json.tts_pending === 0, JSON.stringify(st2.json));
  const ds = await dostats(env);
  check("dostats: tts writes counted", typeof ds.json.tts === "number" && ds.json.tts >= 2, `tts=${ds.json.tts}`);
  check("dostats: tts_latency exposed", ds.json.tts_latency && ds.json.tts_latency.n === 1 && Array.isArray(ds.json.tts_latency.buckets), JSON.stringify(ds.json.tts_latency));
  check("dostats: pct/total exclude tts writes (watchdog unchanged)", ds.json.total === 0 && ds.json.pct === 0, `total=${ds.json.total} pct=${ds.json.pct}`);
}
{
  // /status with a live pending claim: tts_today stays at confirmed, pending rides separately.
  const resolvers = [];
  const env = mkEnv({}, () => new Promise((res) => resolvers.push(() => res(okVoice()))));
  await prefill(env, 2);
  const p = call(env);
  await sleep(10);
  const st = await status(env, MODEL);
  check("status: in-flight claim does not move tts_today (2) but shows pending 1", st.json.tts_today === 2 && st.json.tts_model === 2 && st.json.tts_pending === 1 && st.json.tts_model_pending === 1, JSON.stringify(st.json));
  resolvers.forEach((f) => f());
  await p;
  const st2 = await status(env, MODEL);
  check("status: after confirm tts_today=3 pending=0", st2.json.tts_today === 3 && st2.json.tts_pending === 0, JSON.stringify(st2.json));
}
{
  // /status DO read failure: nulls (honest unknown), NEVER the KV mirror (sunset).
  const seed = { [K()]: "5", [KT()]: "5" };
  const env = mkEnv(seed, async () => okVoice());
  env.TTSCAP.get("tts:" + today())._failOps.add("read");
  const st = await status(env, MODEL);
  check("status: DO read failure answers nulls, no KV fallback", st.json.tts_today === null && st.json.tts_model === null && st.json.tts_pending === null && st.json.tts_model_pending === null, JSON.stringify(st.json));
}

// --- Q-048 CORR pinning tests, v2 semantics ---
// (§3.3) voice-throw: release-then-rethrow — handler throws, pending dropped at once, no mirror.
{
  const env = mkEnv({}, async () => { throw new Error("voice down"); });
  let threw = false;
  try { await call(env); } catch { threw = true; }
  check("3.3: throwing voice fetch still throws (F04 behaviour preserved)", threw === true);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3.3: confirmed 0 pending 0 immediately after the throw", rd.json.confirmed === 0 && rd.json.pending === 0, JSON.stringify(rd.json));
  check("3.3: throwing voice fetch writes no KV mirror", noMirror(env), [...env._store.keys()].join(","));
}

// (§3.4) /dostats fail-soft: TTSCAP read throws -> 200 with tts/tts_latency null, pct/total intact.
{
  const env = mkEnv({}, async () => okVoice());
  await call(env);
  env.TTSCAP.get("tts:" + today())._failOps.add("read");
  const ds = await dostats(env);
  check("3.4: /dostats still returns 200 when TTSCAP read throws", ds.status === 200, "status=" + ds.status);
  check("3.4: /dostats returns tts: null and tts_latency: null on TTSCAP failure", ds.json.tts === null && ds.json.tts_latency === null, JSON.stringify(ds.json));
  check("3.4: /dostats pct/total intact on TTSCAP failure", ds.json.total === 0 && ds.json.pct === 0, `total=${ds.json.total} pct=${ds.json.pct}`);
}

// (§3.6 i) two concurrent confirms for the same model both land in confirmed; no mirror.
{
  const resolvers = [];
  const env = mkEnv({}, () => new Promise((res) => resolvers.push(() => res(okVoice()))));
  await prefill(env, 6);
  const pA = call(env);
  await sleep(10);
  const pB = call(env);
  await sleep(10);
  resolvers.forEach((f) => f());
  const [rA, rB] = await Promise.all([pA, pB]);
  check("3.6(i): two concurrent confirms both succeed", rA.status === 200 && rB.status === 200, `statuses=${rA.status},${rB.status}`);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3.6(i): confirmed is 8/8 after both confirms", rd.json.confirmed === 8 && rd.json.totalConfirmed === 8 && rd.json.pending === 0, JSON.stringify(rd.json));
  check("3.6(i): no KV mirror written (sunset)", noMirror(env), [...env._store.keys()].join(","));
}

// (§3.6 ii) KV failure cannot touch the counter: mirror pre-populated 5, KV gets then fail;
// the DO count is unaffected and the mirror is never read or written.
{
  const kv = makeKv({ [K()]: "5", [KT()]: "5" });
  let failGets = false;
  const flakyKv = {
    get: async (k) => { if (failGets) throw new Error("kv down"); return kv.get(k); },
    put: kv.put, delete: kv.delete, list: kv.list, _store: kv._store,
  };
  const env = { KAHWA_KEY: "K", VOICE_TOKEN: "vt", KV: flakyKv, TTSCAP: makeTtsCap(flakyKv), _store: kv._store, VOICE: { fetch: async () => okVoice() } };
  const r1 = await call(env);
  check("3.6(ii): first call succeeds, mirror ignored", r1.status === 200, "status=" + r1.status);
  failGets = true;
  const r2 = await call(env);
  check("3.6(ii): second call still succeeds with KV gets failing", r2.status === 200, "status=" + r2.status);
  check("3.6(ii): mirror untouched at 5/5", env._store.get(K()) === "5" && env._store.get(KT()) === "5", `${K()}=${env._store.get(K())}`);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3.6(ii): DO confirmed is 2/2", rd.json.confirmed === 2 && rd.json.totalConfirmed === 2, JSON.stringify(rd.json));
}

// (§3.6 iii + §3.9) confirm throws: response still 200; the lease tombstones after 61 s and
// a later confirm RE-DEBITS — the one-unit under-count is recoverable, not permanent.
{
  const env = mkEnv({}, async () => okVoice());
  await prefill(env, 3);
  env.TTSCAP.get("tts:" + today())._failOps.add("confirm");
  const r = await call(env);
  check("3.6(iii)/3.9: voice 200 still passes through when confirm throws", r.status === 200, "status=" + r.status);
  check("3.6(iii)/3.9: no KV mirror written", noMirror(env), [...env._store.keys()].join(","));
  const rd0 = await doOp(env, { op: "read", m: MODEL });
  check("3.9: confirmed 3 pending 1 before the lease expires", rd0.json.confirmed === 3 && rd0.json.pending === 1, JSON.stringify(rd0.json));
  advance(61000);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3.9: after 61 s pending tombstones, confirmed still 3 (not yet re-debited)", rd.json.confirmed === 3 && rd.json.pending === 0, JSON.stringify(rd.json));
  env.TTSCAP.get("tts:" + today())._failOps.delete("confirm");
  const tombId = Object.keys(env.TTSCAP.get("tts:" + today())._blob().expired || {})[0];
  const cf = await doOp(env, { op: "confirm", claimId: tombId });
  check("3.9: a later confirm on the tombstone re-debits to 4", cf.json.ok === true && cf.json.late === true && cf.json.confirmed === 4, JSON.stringify(cf.json));
}

// (§3.7) divergent / total-only mirror seeds are ignored entirely (sunset).
{
  const env = mkEnv({ [K()]: "3", [KT()]: "5" }, async () => okVoice());
  const r = await call(env);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3.7(i): divergent mirror seed ignored (confirmed 1, not 4)", r.status === 200 && rd.json.confirmed === 1 && rd.json.totalConfirmed === 1, JSON.stringify(rd.json));
}
{
  const env = mkEnv({ [KT()]: "5" }, async () => okVoice());
  const r = await call(env);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3.7(ii): total-only mirror seed ignored (confirmed 1, not 6)", r.status === 200 && rd.json.confirmed === 1 && rd.json.totalConfirmed === 1, JSON.stringify(rd.json));
}

// (§3.8) non-TTS model: 200 passthrough, no TtsCapDO instance, no mirror key, TTS still works after.
{
  const env = mkEnv({}, async () => okVoice());
  const r = await call(env, "gemini-2.5-flash");
  check("3.8: non-TTS model passes through 200", r.status === 200, "status=" + r.status);
  check("3.8: non-TTS call creates no TtsCapDO instance", env._ttscap._instances.size === 0, `instances=${env._ttscap._instances.size}`);
  check("3.8: non-TTS call writes no KV mirror key", noMirror(env), [...env._store.keys()].join(","));
  const r2 = await call(env);
  check("3.8: a subsequent TTS call still works", r2.status === 200, "status=" + r2.status);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3.8: the TTS call confirmed exactly 1", rd.json.confirmed === 1 && rd.json.totalConfirmed === 1, JSON.stringify(rd.json));
}

// (§3.10) no TTSCAP binding at all: stub resolution throws inside the try -> exact fail-closed 429.
{
  let voiceCalls = 0;
  const kv = makeKv({});
  const env = { KAHWA_KEY: "K", VOICE_TOKEN: "vt", KV: kv, _store: kv._store, VOICE: { fetch: async () => { voiceCalls++; return okVoice(); } } };
  const r = await call(env);
  const body = await r.text();
  check("3.10: missing TTSCAP binding -> 429", r.status === 429, "status=" + r.status);
  check("3.10: missing TTSCAP binding -> exact fail-closed message", body === `{"err":"tts counter unavailable (fail-closed) for ${MODEL}"}`, body);
  check("3.10: voice is never invoked", voiceCalls === 0, `calls=${voiceCalls}`);
}

// --- v2 (A) read semantics + confirmed monotonic property loop ---
{
  const env = mkEnv({}, async () => okVoice());
  let lastConfirmed = 0, mono = true, shape = true;
  let seedRand = 42; const rnd = () => (seedRand = (seedRand * 1103515245 + 12345) % 2147483648) / 2147483648;
  const live = [];
  for (let i = 0; i < 200; i++) {
    const a = rnd();
    if (a < 0.45) { const c = await doOp(env, { op: "claim", m: MODEL, cap: 1000 }); if (c.json.ok) live.push(c.json.claimId); }
    else if (a < 0.7 && live.length) await doOp(env, { op: "confirm", claimId: live.splice(Math.floor(rnd() * live.length), 1)[0] });
    else if (a < 0.85 && live.length) await doOp(env, { op: "release", claimId: live.splice(Math.floor(rnd() * live.length), 1)[0] });
    else advance(17000);
    const rd = await doOp(env, { op: "read", m: MODEL });
    if (typeof rd.json.confirmed !== "number" || rd.json.used !== rd.json.confirmed + rd.json.pending || rd.json.total !== rd.json.totalConfirmed + rd.json.totalPending || rd.json.source !== "do") shape = false;
    if (rd.json.confirmed < lastConfirmed) mono = false;
    lastConfirmed = rd.json.confirmed;
  }
  check("v2-A: read shape holds over 200 mixed ops (used=confirmed+pending, source=do)", shape === true);
  check("v2-A: confirmed is monotonic over 200 mixed ops", mono === true, `final=${lastConfirmed}`);
  check("v2-A: property loop actually confirmed some units", lastConfirmed > 0, `final=${lastConfirmed}`);
}

// --- v2 (B) confirm-after-expiry through the gateway: slow voice (clock +61 s) still counts ---
{
  const env = mkEnv({}, async () => { advance(61000); return okVoice(); });
  const r = await call(env);
  check("v2-B: slow voice 200 passes through", r.status === 200, "status=" + r.status);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("v2-B: confirm after lease expiry re-debits (confirmed 1, pending 0)", rd.json.confirmed === 1 && rd.json.pending === 0, JSON.stringify(rd.json));
}

// --- v2 (C) cap with tombstone: admit, tombstone confirm -> cap+1, next claim cap-429 ---
{
  const env = mkEnv({}, async () => okVoice());
  const c1 = await doOp(env, { op: "claim", m: MODEL, cap: 2 });
  advance(61000); // c1 tombstones on next op
  const c2 = await doOp(env, { op: "claim", m: MODEL, cap: 2 });
  await doOp(env, { op: "confirm", claimId: c2.json.claimId }); // confirmed 1
  const c3 = await doOp(env, { op: "claim", m: MODEL, cap: 2 }); // 1 confirmed + 0 pending < 2
  check("v2-C: claim admitted while tombstone outstanding", c3.json.ok === true, JSON.stringify(c3.json));
  const cf = await doOp(env, { op: "confirm", claimId: c1.json.claimId }); // tombstone re-debit
  check("v2-C: tombstone confirm lands (late)", cf.json.ok === true && cf.json.late === true, JSON.stringify(cf.json));
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("v2-C: used is cap+1 (confirmed 2 + pending 1)", rd.json.confirmed === 2 && rd.json.pending === 1 && rd.json.used === 3, JSON.stringify(rd.json));
  const c4 = await doOp(env, { op: "claim", m: MODEL, cap: 2 });
  check("v2-C: next claim is cap-429", c4.status === 429 && c4.json.err === "tts cap reached", JSON.stringify(c4.json));
  // release on a tombstone deletes it without touching confirmed
  const env2 = mkEnv({}, async () => okVoice());
  const d1 = await doOp(env2, { op: "claim", m: MODEL, cap: CAP });
  advance(61000);
  await doOp(env2, { op: "read", m: MODEL }); // prune to tombstone
  const rl = await doOp(env2, { op: "release", claimId: d1.json.claimId });
  const rd2 = await doOp(env2, { op: "read", m: MODEL });
  const blob2 = env2.TTSCAP.get("tts:" + today())._blob();
  check("v2-C: release on tombstone deletes it, confirmed untouched", rl.json.ok === true && rd2.json.confirmed === 0 && !blob2.expired?.[d1.json.claimId], JSON.stringify(rd2.json));
}

// --- v2 (D) voice timeout: 50 s AbortSignal on the VOICE fetch; abort rejection releases ---
{
  let seenSignal = null;
  const env = mkEnv({}, async (_url, init) => { seenSignal = init.signal; return okVoice(); });
  const r = await call(env);
  check("v2-D: voice fetch carries an AbortSignal", r.status === 200 && seenSignal instanceof AbortSignal && seenSignal.aborted === false, String(seenSignal));
  const env2 = mkEnv({}, async () => { const e = new Error("timed out"); e.name = "TimeoutError"; throw e; });
  let threw = false;
  try { await call(env2); } catch { threw = true; }
  const rd = await doOp(env2, { op: "read", m: MODEL });
  check("v2-D: voice timeout releases the claim and propagates", threw === true && rd.json.confirmed === 0 && rd.json.pending === 0, JSON.stringify(rd.json));
}

// --- v2 (E) sunset: no tts: KV reads or writes on claim/read/status paths ---
{
  const kv = makeKv({ [K()]: "7", [KT()]: "7" });
  let ttsKvOps = 0;
  const spyKv = {
    get: async (k) => { if (String(k).startsWith("tts:")) ttsKvOps++; return kv.get(k); },
    put: async (k, v) => { if (String(k).startsWith("tts:")) ttsKvOps++; return kv.put(k, v); },
    delete: kv.delete,
    list: async (o) => { if (String(o?.prefix || "").startsWith("tts:")) ttsKvOps++; return kv.list(o); },
    _store: kv._store,
  };
  const env = { KAHWA_KEY: "K", VOICE_TOKEN: "vt", KV: spyKv, TTSCAP: makeTtsCap(spyKv), _store: kv._store, VOICE: { fetch: async () => okVoice() } };
  await call(env);
  await status(env, MODEL);
  await dostats(env);
  check("v2-E: zero tts: KV reads/writes (mirror fully sunset)", ttsKvOps === 0, `ops=${ttsKvOps}`);
}

// --- v2 (F) idempotency: x-idempotency-key dedupes the claim, no re-debit ---
{
  const env = mkEnv({}, async () => okVoice());
  const key = "req-abc-123";
  const wantId = createHash("sha256").update(today() + key).digest("hex");
  const c1 = await doOp(env, { op: "claim", m: MODEL, cap: CAP, claimId: wantId });
  const c2 = await doOp(env, { op: "claim", m: MODEL, cap: CAP, claimId: wantId });
  check("v2-F: duplicate claim returns existing claim with dup:true", c2.json.ok === true && c2.json.dup === true && c2.json.claimId === wantId, JSON.stringify(c2.json));
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("v2-F: duplicate claim does not re-debit (pending 1)", rd.json.pending === 1 && rd.json.confirmed === 0, JSON.stringify(rd.json));
  await doOp(env, { op: "confirm", claimId: wantId });
  const cf2 = await doOp(env, { op: "confirm", claimId: wantId });
  check("v2-F: second confirm of the same id is a noop", cf2.json.ok === true && cf2.json.noop === true, JSON.stringify(cf2.json));
  // gateway level: same header twice -> one confirmed unit total
  const env2 = mkEnv({}, async () => okVoice());
  const r1 = await call(env2, MODEL, { "x-idempotency-key": key });
  const blob = env2.TTSCAP.get("tts:" + today())._blob();
  check("v2-F: gateway derives claimId = SHA-256(day+key)", r1.status === 200 && blob.confirmed?.[MODEL] === 1, JSON.stringify(blob));
  const env3 = mkEnv({}, async () => okVoice());
  const resolvers = [];
  env3.VOICE.fetch = () => new Promise((res) => resolvers.push(() => res(okVoice())));
  const pA = call(env3, MODEL, { "x-idempotency-key": key });
  await sleep(10);
  const pB = call(env3, MODEL, { "x-idempotency-key": key }); // dup claim while first in flight
  await sleep(10);
  resolvers.forEach((f) => f());
  const [rA, rB] = await Promise.all([pA, pB]);
  const rd3 = await doOp(env3, { op: "read", m: MODEL });
  check("v2-F: concurrent same-key calls confirm exactly 1 unit", rA.status === 200 && rB.status === 200 && rd3.json.confirmed === 1 && rd3.json.pending === 0, JSON.stringify(rd3.json));
  env3.VOICE.fetch = async () => okVoice();
  const rC = await call(env3, MODEL, { "x-idempotency-key": "other-key" });
  const rd4 = await doOp(env3, { op: "read", m: MODEL });
  check("v2-F: a different key is a separate unit", rC.status === 200 && rd4.json.confirmed === 2, JSON.stringify(rd4.json));
}

// --- v2 (G) latency buckets exact ---
{
  const env = mkEnv({}, async () => okVoice());
  for (const ms of [3000, 10000, 20000, 40000, 50000]) {
    const c = await doOp(env, { op: "claim", m: MODEL, cap: 1000 });
    advance(ms);
    await doOp(env, { op: "confirm", claimId: c.json.claimId });
  }
  const rd = await doOp(env, { op: "read", m: MODEL });
  const L = rd.json.latency;
  check("v2-G: latency buckets exact [1,1,1,1,1]", JSON.stringify(L?.buckets) === "[1,1,1,1,1]", JSON.stringify(L));
  check("v2-G: latency n/sumMs/maxMs exact", L?.n === 5 && L?.sumMs === 123000 && L?.maxMs === 50000, JSON.stringify(L));
  const c = await doOp(env, { op: "claim", m: MODEL, cap: 1000 });
  advance(70000); // tombstone, then late confirm folds into >=45s
  await doOp(env, { op: "confirm", claimId: c.json.claimId });
  const rd2 = await doOp(env, { op: "read", m: MODEL });
  check("v2-G: late confirm folds into the >=45s bucket", rd2.json.latency?.n === 6 && rd2.json.latency?.buckets?.[4] === 2 && rd2.json.latency?.maxMs === 70000, JSON.stringify(rd2.json.latency));
}

// --- v2 (H) v1 -> v2 migration on first load (mid-day deploy safe) ---
{
  const env = mkEnv({}, async () => okVoice());
  const inst = env.TTSCAP.get("tts:" + today());
  inst._seedBlob({
    day: today(), perModel: { [MODEL]: 5, "gemini-tts-other": 2 }, total: 7,
    pending: {
      "v1-live": { m: MODEL, exp: fakeNow + 30000 },
      "v1-dead": { m: MODEL, exp: fakeNow - 1000 },
    },
    seeded: true, seeded_from_kv: true,
  });
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("v2-H: migration confirmed = perModel - pending (3), totalConfirmed = total - pending count (5)",
    rd.json.confirmed === 3 && rd.json.totalConfirmed === 5, JSON.stringify(rd.json));
  check("v2-H: live pending carried, dead pending tombstoned", rd.json.pending === 1 && !!inst._blob().expired?.["v1-dead"], JSON.stringify(inst._blob()));
  check("v2-H: blob persisted as v2", inst._blob().v === 2 && !("perModel" in inst._blob()), JSON.stringify(inst._blob()));
  const cf = await doOp(env, { op: "confirm", claimId: "v1-live" });
  check("v2-H: migrated live claim confirms normally", cf.json.ok === true && cf.json.confirmed === 4, JSON.stringify(cf.json));
  const cf2 = await doOp(env, { op: "confirm", claimId: "v1-dead" });
  check("v2-H: migrated dead claim re-debits via tombstone", cf2.json.ok === true && cf2.json.late === true && cf2.json.confirmed === 5, JSON.stringify(cf2.json));
  const c = await doOp(env, { op: "claim", m: MODEL, cap: CAP });
  check("v2-H: admission unchanged after migration (claim below cap ok)", c.json.ok === true, JSON.stringify(c.json));
}

// --- (§9) the real TtsCapDO class, driven directly ---
{
  const { TtsCapDO } = mod;
  check("real: TtsCapDO is exported", typeof TtsCapDO === "function");
  const makeStorage = () => {
    const store = new Map(); let alarmAt = null;
    return {
      get: async (k) => (store.has(k) ? structuredClone(store.get(k)) : undefined),
      put: async (k, v) => { store.set(k, structuredClone(v)); },
      delete: async (k) => { store.delete(k); },
      getAlarm: async () => alarmAt,
      setAlarm: async (t) => { alarmAt = t; },
      deleteAlarm: async () => { alarmAt = null; },
      _alarm: () => alarmAt,
    };
  };
  const realOp = async (inst, body) => {
    const r = await inst.fetch(new Request("https://x/", { method: "POST", body: JSON.stringify(body) }));
    return { status: r.status, json: await r.json() };
  };
  const realEnv = (seed = {}) => ({ KV: makeKv(seed) });

  // claim/confirm/release + cap + idempotence on the real class
  {
    const inst = new TtsCapDO({ storage: makeStorage() }, realEnv());
    const c1 = await realOp(inst, { op: "claim", m: MODEL, cap: CAP });
    check("real: claim ok, pending=1 confirmed=0 used=1", c1.status === 200 && c1.json.ok === true && c1.json.pending === 1 && c1.json.confirmed === 0 && c1.json.used === 1, JSON.stringify(c1.json));
    const c2 = await realOp(inst, { op: "claim", m: MODEL, cap: CAP });
    check("real: second claim below cap succeeds (pending does not double-count)", c2.status === 200 && c2.json.used === 2, JSON.stringify(c2.json));
    for (let i = 0; i < 6; i++) await realOp(inst, { op: "claim", m: MODEL, cap: CAP });
    const c9 = await realOp(inst, { op: "claim", m: MODEL, cap: CAP });
    check("real: 9th claim at cap -> 429 tts cap reached", c9.status === 429 && c9.json.err === "tts cap reached", JSON.stringify(c9.json));
    const cf1 = await realOp(inst, { op: "confirm", claimId: c1.json.claimId });
    check("real: confirm moves pending to confirmed (1 confirmed, 7 pending, used 8)", cf1.status === 200 && cf1.json.confirmed === 1 && cf1.json.pending === 7 && cf1.json.used === 8, JSON.stringify(cf1.json));
    const cf2 = await realOp(inst, { op: "confirm", claimId: c1.json.claimId });
    check("real: second confirm is an idempotent noop", cf2.json.ok === true && cf2.json.noop === true, JSON.stringify(cf2.json));
    const rl1 = await realOp(inst, { op: "release", claimId: c2.json.claimId });
    check("real: release drops the pending lease", rl1.json.ok === true, JSON.stringify(rl1.json));
    const rd = await realOp(inst, { op: "read", m: MODEL });
    check("real: after release confirmed=1 pending=6 used=7", rd.json.confirmed === 1 && rd.json.pending === 6 && rd.json.used === 7, JSON.stringify(rd.json));
    const rl2 = await realOp(inst, { op: "release", claimId: c2.json.claimId });
    check("real: second release is an idempotent noop", rl2.json.ok === true && rl2.json.noop === true, JSON.stringify(rl2.json));
  }
  // error shapes on the real class
  {
    const inst = new TtsCapDO({ storage: makeStorage() }, realEnv());
    const badOp = await realOp(inst, { op: "nope" });
    check("real: unknown op -> 400 err op", badOp.status === 400 && badOp.json.err === "op", JSON.stringify(badOp.json));
    const badM = await realOp(inst, { op: "claim", cap: CAP });
    check("real: claim without m -> 400 err m", badM.status === 400 && badM.json.err === "m", JSON.stringify(badM.json));
  }
  // sunset + alarm + wc on the real class: KV seed ignored
  {
    const st = makeStorage();
    const inst = new TtsCapDO({ storage: st }, realEnv({ [K()]: "3", [KT()]: "3" }));
    const c = await realOp(inst, { op: "claim", m: MODEL, cap: CAP });
    check("real: KV mirror seed ignored, first claim used=1", c.json.used === 1 && c.json.confirmed === 0, JSON.stringify(c.json));
    check("real: alarm set at lease expiry", st._alarm() === fakeNow + 60000, `alarm=${st._alarm()} now=${fakeNow}`);
    advance(61000);
    await inst.alarm();
    const rd = await realOp(inst, { op: "read", m: MODEL });
    check("real: alarm expiry tombstones pending, confirmed stays 0", rd.json.confirmed === 0 && rd.json.pending === 0, JSON.stringify(rd.json));
    check("real: alarm stops when no pending remain", st._alarm() === null, `alarm=${st._alarm()}`);
    const wc = await realOp(inst, { op: "wc" });
    check("real: wc counts storage puts (claim + alarm-prune = 2)", wc.json.writes === 2, `writes=${wc.json.writes}`);
    check("real: wc exposes latency stats", wc.json.latency && wc.json.latency.n === 0, JSON.stringify(wc.json.latency));
  }
  // wc exactness on a fresh real instance: one put per mutation
  {
    const inst = new TtsCapDO({ storage: makeStorage() }, realEnv());
    const w0 = await realOp(inst, { op: "wc" });
    check("real: wc starts at 0", w0.json.writes === 0, JSON.stringify(w0.json));
    const c = await realOp(inst, { op: "claim", m: MODEL, cap: CAP });
    const w1 = await realOp(inst, { op: "wc" });
    check("real: one claim is one put", w1.json.writes === 1, JSON.stringify(w1.json));
    await realOp(inst, { op: "confirm", claimId: c.json.claimId });
    const w2 = await realOp(inst, { op: "wc" });
    check("real: confirm is one more put", w2.json.writes === 2, JSON.stringify(w2.json));
  }
  // blockConcurrencyWhile wraps every op when the runtime provides it
  {
    let bcwCalls = 0;
    const state = { storage: makeStorage(), blockConcurrencyWhile: async (fn) => { bcwCalls++; return fn(); } };
    const inst = new TtsCapDO(state, realEnv());
    const c = await realOp(inst, { op: "claim", m: MODEL, cap: CAP });
    await realOp(inst, { op: "confirm", claimId: c.json.claimId });
    await realOp(inst, { op: "read", m: MODEL });
    await inst.alarm();
    check("real: blockConcurrencyWhile wraps fetch ops and alarm", bcwCalls === 4, `calls=${bcwCalls}`);
  }
}

Date.now = realNow;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
