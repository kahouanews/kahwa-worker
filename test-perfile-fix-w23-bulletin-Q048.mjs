// test-perfile-fix-w23-bulletin-Q048.mjs — kahwa-worker/kahwa-bulletin-gw.js Q-048 (9 Dec 2026).
// The /gemini TTS daily cap is a DO lease (TtsCapDO): claim before the voice call,
// confirm on 2xx, release on non-2xx; a 60 s lease bounds a stuck slot; a DO-unreachable
// claim fails closed with 429. Drives the real /gemini route with a stubbed VOICE binding
// and an in-memory TTSCAP stub (single-blob semantics + alarm hook, serialised like a
// real single-threaded DO). The real TtsCapDO class is also driven directly (§9).
// Run: node test-perfile-fix-w23-bulletin-Q048.mjs (exit 0 = all pass).
// GW_SRC env var overrides the gateway file under test (default ./kahwa-bulletin-gw.js).
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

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

// --- in-memory TTSCAP stub: one single-blob DO instance per day name, ops serialised
// through a promise chain (the real DO is single-threaded, so concurrent claims queue).
// Mirrors the real TtsCapDO semantics: claim debits + 60 s lease, confirm keeps the debit,
// release/expiry returns the slot, one-time KV seed, alarm re-arms only while pending remain.
function makeDoInstance(kv) {
  let blob = null, writes = 0, alarmAt = null, claimSeq = 0, tail = Promise.resolve();
  const failOps = new Set();
  const load = () => blob || { day: today(), perModel: {}, total: 0, pending: {}, seeded: false, seeded_from_kv: false };
  const put = (b) => { blob = b; writes++; };
  const prune = (b, now) => { let c = false; for (const [id, p] of Object.entries(b.pending)) if (p.exp <= now) { delete b.pending[id]; b.perModel[p.m] = Math.max(0, (b.perModel[p.m] || 0) - 1); b.total = Math.max(0, b.total - 1); c = true; } return c; };
  const seed = async (b) => {
    if (b.seeded) return false;
    b.seeded = true;
    try {
      let found = false;
      const list = await kv.list({ prefix: "tts:" + b.day + ":" });
      for (const k of (list.keys || [])) {
        const model = String(k.name || "").slice(("tts:" + b.day + ":").length);
        if (!model) continue;
        const v = await kv.get(k.name);
        if (v !== null && v !== undefined) { b.perModel[model] = +v || 0; found = true; }
      }
      b.seeded_from_kv = found;
    } catch { b.seeded_from_kv = false; }
    // Q-048 CORR (research §3.7): seeded total = SUM of the seeded per-model counts —
    // never the KV "tts:<day>" total key (the old two-put RMW could leave it divergent).
    b.total = Object.values(b.perModel).reduce((a, b2) => a + b2, 0);
    return true;
  };
  const arm = (b) => { alarmAt = Math.min(...Object.values(b.pending).map((p) => p.exp)); };
  async function handle(body) {
    const b = body, now = Date.now();
    if (failOps.has(b.op)) throw new Error("do down: " + b.op);
    if (b.op === "wc") return { status: 200, json: { writes } };
    if (b.op === "claim") {
      if (!b.m || typeof b.m !== "string") return { status: 400, json: { err: "m" } };
      const s = load(), seeded = await seed(s), pruned = prune(s, now);
      if ((s.perModel[b.m] || 0) >= (+b.cap || 0)) { if (seeded || pruned) put(s); return { status: 429, json: { err: "tts cap reached" } }; }
      const claimId = "stub-" + (++claimSeq);
      s.perModel[b.m] = (s.perModel[b.m] || 0) + 1; s.total += 1;
      s.pending[claimId] = { m: b.m, exp: now + 60000 };
      put(s); arm(s);
      return { status: 200, json: { ok: true, claimId, used: s.perModel[b.m], total: s.total } };
    }
    if (b.op === "confirm") {
      const s = load(), pruned = prune(s, now), p = s.pending[b.claimId];
      if (!p) { if (pruned) put(s); return { status: 200, json: { ok: true, noop: true } }; }
      delete s.pending[b.claimId]; put(s);
      return { status: 200, json: { ok: true, used: s.perModel[p.m] || 0, total: s.total } };
    }
    if (b.op === "release") {
      const s = load(), pruned = prune(s, now), p = s.pending[b.claimId];
      if (!p) { if (pruned) put(s); return { status: 200, json: { ok: true, noop: true } }; }
      delete s.pending[b.claimId];
      s.perModel[p.m] = Math.max(0, (s.perModel[p.m] || 0) - 1); s.total = Math.max(0, s.total - 1);
      put(s);
      return { status: 200, json: { ok: true } };
    }
    if (b.op === "read") {
      const s = load(), seeded = await seed(s), pruned = prune(s, now);
      if (seeded || pruned) put(s);
      return { status: 200, json: { day: s.day, used: b.m ? (s.perModel[b.m] || 0) : s.perModel, total: s.total, pending: Object.keys(s.pending).length, cap: typeof b.cap === "number" ? b.cap : null } };
    }
    return { status: 400, json: { err: "op" } };
  }
  const run = async (fn) => { const p = tail.then(fn, fn); tail = p.then(() => {}, () => {}); return p; };
  return {
    fetch: async (_url, init) => {
      const out = await run(() => handle(JSON.parse(init.body)));
      return new Response(JSON.stringify(out.json), { status: out.status, headers: { "content-type": "application/json" } });
    },
    alarm: async () => run(async () => {
      const s = load(), pruned = prune(s, Date.now());
      if (pruned) put(s);
      const exps = Object.values(s.pending).map((p) => p.exp);
      alarmAt = exps.length ? Math.min(...exps) : null;
    }),
    _blob: () => blob, _writes: () => writes, _alarm: () => alarmAt, _failOps: failOps,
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
async function call(env, model = MODEL) {
  return gw.fetch(new Request(`https://gw.test/gemini?m=${model}`, {
    method: "POST",
    headers: { "x-kahwa-key": "K", "content-type": "application/json" },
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

// --- (1) concurrency: 12 parallel calls at cap-1 -> exactly 1x200, 11x429, final count = cap ---
{
  const seed = { [K()]: "7", [KT()]: "7" };
  let voiceCalls = 0;
  const env = mkEnv(seed, async () => { voiceCalls++; await sleep(30); return okVoice(); });
  const rs = await Promise.all(Array.from({ length: 12 }, () => call(env)));
  const n200 = rs.filter((r) => r.status === 200).length, n429 = rs.filter((r) => r.status === 429).length;
  check("1: 12 parallel at cap-1 -> exactly 1x200", n200 === 1, `200s=${n200}`);
  check("1: 12 parallel at cap-1 -> exactly 11x429", n429 === 11, `429s=${n429}`);
  check("1: 12 parallel at cap-1 -> voice called once", voiceCalls === 1, `calls=${voiceCalls}`);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("1: final per-model count = cap", rd.json.used === CAP && rd.json.total === CAP, `used=${rd.json.used} total=${rd.json.total}`);
  check("1: KV mirror reaches cap too", env._store.get(K()) === "8" && env._store.get(KT()) === "8", `${K()}=${env._store.get(K())} ${KT()}=${env._store.get(KT())}`);
  // Q-048 CORR (research §3.11): the gateway cap-reached 429 body is the OLD L575 message.
  const r429 = rs.find((r) => r.status === 429);
  const body429 = await r429.text();
  check("1: cap 429 body is the old gateway message", body429 === `{"err":"tts daily cap reached in gateway for ${MODEL}"}`, body429);
}
{
  // ...and a live pending claim must NOT double-count: at 6 confirmed + 1 in-flight, a second call still has a free slot.
  const seed = { [K()]: "6", [KT()]: "6" };
  const resolvers = [];
  const env = mkEnv(seed, () => new Promise((res) => resolvers.push(() => res(okVoice()))));
  const pA = call(env);
  await sleep(10); // A has claimed (7, 1 pending) and is waiting on voice
  const pB = call(env);
  await sleep(10); // B claims too (8, 2 pending) instead of 429ing on the pending claim
  resolvers.forEach((f) => f());
  const [rA, rB] = await Promise.all([pA, pB]);
  check("1b: pending claim does not double-count (both succeed below cap)", rA.status === 200 && rB.status === 200, `statuses=${rA.status},${rB.status}`);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("1b: both confirms land at cap", rd.json.used === CAP && rd.json.total === CAP, `used=${rd.json.used} total=${rd.json.total}`);
}

// --- (2) release-on-error: voice 500 -> count unchanged ---
{
  const env = mkEnv({}, async () => errVoice(500));
  const r = await call(env);
  check("2: voice 500 passes through as 500", r.status === 500, "status=" + r.status);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("2: voice 500 leaves DO count at 0", rd.json.used === 0 && rd.json.total === 0, `used=${rd.json.used} total=${rd.json.total}`);
  check("2: voice 500 writes no KV mirror", env._store.get(K()) === undefined && env._store.get(KT()) === undefined, `${K()}=${env._store.get(K())}`);
}

// --- (3) confirm: voice 200 -> count +1 and stays ---
{
  const env = mkEnv({}, async () => okVoice());
  const r = await call(env);
  check("3: voice 200 passes through as 200", r.status === 200, "status=" + r.status);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3: voice 200 consumes exactly 1", rd.json.used === 1 && rd.json.total === 1, `used=${rd.json.used} total=${rd.json.total}`);
  await sleep(10);
  const rd2 = await doOp(env, { op: "read", m: MODEL });
  check("3: count stays +1 after the response", rd2.json.used === 1 && rd2.json.total === 1, `used=${rd2.json.used}`);
  check("3: KV mirror is 1/1", env._store.get(K()) === "1" && env._store.get(KT()) === "1", `${K()}=${env._store.get(K())} ${KT()}=${env._store.get(KT())}`);
}

// --- (4) lease expiry: claim, no confirm/release, +61 s + alarm -> count returns, slot reusable ---
{
  const env = mkEnv({}, async () => okVoice());
  const inst = env.TTSCAP.get("tts:" + today());
  const c = await doOp(env, { op: "claim", m: MODEL, cap: CAP });
  check("4: claim succeeds", c.json.ok === true && !!c.json.claimId, JSON.stringify(c.json));
  const rd0 = await doOp(env, { op: "read", m: MODEL });
  check("4: claimed count is 1 with 1 pending", rd0.json.used === 1 && rd0.json.pending === 1, `used=${rd0.json.used} pending=${rd0.json.pending}`);
  check("4: alarm is set at the lease expiry", inst._alarm() === fakeNow + 60000, `alarm=${inst._alarm()} now=${fakeNow}`);
  advance(61000);
  await inst.alarm();
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("4: after +61 s + alarm the count returns to 0", rd.json.used === 0 && rd.json.total === 0 && rd.json.pending === 0, `used=${rd.json.used} pending=${rd.json.pending}`);
  check("4: alarm stops when no pending remain", inst._alarm() === null, `alarm=${inst._alarm()}`);
  const r = await call(env);
  check("4: the slot is usable again", r.status === 200, "status=" + r.status);
}

// --- (5) TTL boundary: two claims 61 s apart at cap-1 -> both succeed (lazy prune, no alarm) ---
{
  const seed = { [K()]: "7", [KT()]: "7" };
  const env = mkEnv(seed, async () => okVoice());
  const c1 = await doOp(env, { op: "claim", m: MODEL, cap: CAP });
  check("5: first claim at cap-1 succeeds", c1.json.ok === true, JSON.stringify(c1.json));
  advance(61000); // no alarm invoked: the second claim's lazy prune must expire the first lease
  const c2 = await doOp(env, { op: "claim", m: MODEL, cap: CAP });
  check("5: second claim 61 s later succeeds", c2.json.ok === true, JSON.stringify(c2.json));
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("5: count is back at cap (not cap+1)", rd.json.used === CAP && rd.json.total === CAP, `used=${rd.json.used} total=${rd.json.total}`);
  const cf = await doOp(env, { op: "confirm", claimId: c1.json.claimId });
  check("5: confirming the expired first claim is a noop", cf.json.ok === true && cf.json.noop === true, JSON.stringify(cf.json));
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
  check("6: no KV mirror written", env._store.get(K()) === undefined, `${K()}=${env._store.get(K())}`);
}

// --- (7) day rollover: claim at day D, advance to D+1 -> new day-object starts at 0, D untouched ---
{
  const env = mkEnv({}, async () => okVoice());
  const dayD = today();
  const instD = env.TTSCAP.get("tts:" + dayD);
  const r1 = await call(env);
  check("7: day-D call succeeds", r1.status === 200, "status=" + r1.status);
  const rdD = await doOp(env, { op: "read", m: MODEL }, dayD);
  check("7: day-D count is 1", rdD.json.used === 1 && rdD.json.total === 1, `used=${rdD.json.used}`);
  advance(86400000);
  const dayE = today();
  check("7: clock advanced to the next day", dayE !== dayD, `${dayD} -> ${dayE}`);
  const r2 = await call(env);
  check("7: day-D+1 call succeeds", r2.status === 200, "status=" + r2.status);
  const rdE = await doOp(env, { op: "read", m: MODEL }, dayE);
  check("7: new day-object starts at 0 then counts its own 1", rdE.json.used === 1 && rdE.json.total === 1, `used=${rdE.json.used} total=${rdE.json.total}`);
  const rdD2 = await doOp(env, { op: "read", m: MODEL }, dayD);
  check("7: day-D object is untouched", rdD2.json.used === 1 && rdD2.json.total === 1, `used=${rdD2.json.used} total=${rdD2.json.total}`);
  check("7: KV mirror keys are per-day", env._store.get(`tts:${dayD}:${MODEL}`) === "1" && env._store.get(`tts:${dayE}:${MODEL}`) === "1", `D=${env._store.get(`tts:${dayD}:${MODEL}`)} D+1=${env._store.get(`tts:${dayE}:${MODEL}`)}`);
}

// --- (8) seed: KV pre-populated 3 -> first claim starts from 3 ---
{
  const seed = { [K()]: "3", [KT()]: "3" };
  const env = mkEnv(seed, async () => okVoice());
  const r = await call(env);
  check("8: first call of a seeded day succeeds", r.status === 200, "status=" + r.status);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("8: first claim starts from the seeded 3", rd.json.used === 4 && rd.json.total === 4, `used=${rd.json.used} total=${rd.json.total}`);
  const blob = env.TTSCAP.get("tts:" + today())._blob();
  check("8: seed ran once from KV", blob.seeded === true && blob.seeded_from_kv === true, `seeded=${blob.seeded} from_kv=${blob.seeded_from_kv}`);
}

// --- /status (DO-first) + /dostats (tts wc fold-in) ---
{
  const env = mkEnv({}, async () => okVoice());
  await call(env);
  const st = await status(env, MODEL);
  check("status: DO-first read shows tts_today=1, tts_model=1", st.json.tts_today === 1 && st.json.tts_model === 1, JSON.stringify(st.json));
  const st2 = await status(env);
  check("status: no ?m -> tts_model stays undefined", st2.json.tts_today === 1 && st2.json.tts_model === undefined, JSON.stringify(st2.json));
  const ds = await dostats(env);
  check("dostats: tts writes counted", typeof ds.json.tts === "number" && ds.json.tts >= 2, `tts=${ds.json.tts}`);
  check("dostats: pct/total exclude tts writes (watchdog unchanged)", ds.json.total === 0 && ds.json.pct === 0, `total=${ds.json.total} pct=${ds.json.pct}`);
}
{
  // /status falls back to the KV mirror when the DO read fails.
  const seed = { [K()]: "5", [KT()]: "5" };
  const env = mkEnv(seed, async () => okVoice());
  env.TTSCAP.get("tts:" + today())._failOps.add("read");
  const st = await status(env, MODEL);
  check("status: DO read failure falls back to KV mirror", st.json.tts_today === 5 && st.json.tts_model === 5, JSON.stringify(st.json));
}

// --- Q-048 CORR pinning tests (research §3.3, §3.4, §3.6, §3.7, §3.8, §3.10) ---
// (§3.3) voice-throw: release-then-rethrow — the handler still throws, the DO count is 0
// immediately (no 61 s wait), and no KV mirror key is written.
{
  const env = mkEnv({}, async () => { throw new Error("voice down"); });
  let threw = false;
  try { await call(env); } catch { threw = true; }
  check("3.3: throwing voice fetch still throws (F04 behaviour preserved)", threw === true);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3.3: DO count is 0 immediately after the throw (released, no 61 s wait)", rd.json.used === 0 && rd.json.total === 0, `used=${rd.json.used} total=${rd.json.total}`);
  check("3.3: throwing voice fetch writes no KV mirror", env._store.get(K()) === undefined && env._store.get(KT()) === undefined, `${K()}=${env._store.get(K())}`);
}

// (§3.4) /dostats fail-soft: TTSCAP wc throws -> 200 with tts: null, pct/total intact.
{
  const env = mkEnv({}, async () => okVoice());
  await call(env);
  env.TTSCAP.get("tts:" + today())._failOps.add("wc");
  const ds = await dostats(env);
  check("3.4: /dostats still returns 200 when TTSCAP wc throws", ds.status === 200, "status=" + ds.status);
  check("3.4: /dostats returns tts: null on TTSCAP failure", ds.json.tts === null, `tts=${ds.json.tts}`);
  check("3.4: /dostats pct/total intact on TTSCAP failure", ds.json.total === 0 && ds.json.pct === 0, `total=${ds.json.total} pct=${ds.json.pct}`);
}

// (§3.6 i) mirror from confirm: two concurrent confirms for the same model both land and
// the mirror equals the DO count — the old RMW could lose one increment here.
{
  const seed = { [K()]: "6", [KT()]: "6" };
  const resolvers = [];
  const env = mkEnv(seed, () => new Promise((res) => resolvers.push(() => res(okVoice()))));
  const pA = call(env);
  await sleep(10);
  const pB = call(env);
  await sleep(10);
  resolvers.forEach((f) => f());
  const [rA, rB] = await Promise.all([pA, pB]);
  check("3.6(i): two concurrent confirms both succeed", rA.status === 200 && rB.status === 200, `statuses=${rA.status},${rB.status}`);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3.6(i): DO count is 8/8 after both confirms", rd.json.used === 8 && rd.json.total === 8, `used=${rd.json.used} total=${rd.json.total}`);
  check("3.6(i): KV mirror equals the DO count (no lost increment)", env._store.get(K()) === "8" && env._store.get(KT()) === "8", `${K()}=${env._store.get(K())} ${KT()}=${env._store.get(KT())}`);
}

// (§3.6 ii) mirror from confirm: a failing KV get must not reset the mirror to 1 — the new
// mirror never reads KV, so there is nothing to fail. (The old RMW read n=0 on a failed
// get via kvSafe and wrote "1", clobbering the true value.)
{
  const kv = makeKv({ [K()]: "5", [KT()]: "5" });
  let failGets = false;
  const flakyKv = {
    get: async (k) => { if (failGets) throw new Error("kv down"); return kv.get(k); },
    put: kv.put, delete: kv.delete, list: kv.list, _store: kv._store,
  };
  const env = { KAHWA_KEY: "K", VOICE_TOKEN: "vt", KV: flakyKv, TTSCAP: makeTtsCap(flakyKv), _store: kv._store, VOICE: { fetch: async () => okVoice() } };
  const r1 = await call(env);
  check("3.6(ii): first call succeeds and mirrors 6/6", r1.status === 200 && env._store.get(K()) === "6" && env._store.get(KT()) === "6", `status=${r1.status} ${K()}=${env._store.get(K())}`);
  failGets = true; // every KV get now throws (kvSafe turns it into null) — the seed is already done, so only the mirror path can observe it
  const r2 = await call(env);
  check("3.6(ii): second call still succeeds with KV gets failing", r2.status === 200, "status=" + r2.status);
  check("3.6(ii): mirror is 7/7, not reset to 1", env._store.get(K()) === "7" && env._store.get(KT()) === "7", `${K()}=${env._store.get(K())} ${KT()}=${env._store.get(KT())}`);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3.6(ii): DO count is 7/7", rd.json.used === 7 && rd.json.total === 7, `used=${rd.json.used} total=${rd.json.total}`);
}

// (§3.6 iii + §3.9) confirm throws: response still 200, no mirror write, and the DO count
// returns to the pre-claim value after 61 s — the one-unit under-count, documented not hidden.
{
  const env = mkEnv({ [K()]: "3", [KT()]: "3" }, async () => okVoice());
  env.TTSCAP.get("tts:" + today())._failOps.add("confirm");
  const r = await call(env);
  check("3.6(iii)/3.9: voice 200 still passes through when confirm throws", r.status === 200, "status=" + r.status);
  check("3.6(iii)/3.9: no mirror write when confirm throws", env._store.get(K()) === "3" && env._store.get(KT()) === "3", `${K()}=${env._store.get(K())} ${KT()}=${env._store.get(KT())}`);
  const rd0 = await doOp(env, { op: "read", m: MODEL });
  check("3.9: DO count is still 4 before the lease expires", rd0.json.used === 4 && rd0.json.total === 4, `used=${rd0.json.used} total=${rd0.json.total}`);
  advance(61000);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3.9: DO count returns to the pre-claim 3 after 61 s (one-unit under-count)", rd.json.used === 3 && rd.json.total === 3, `used=${rd.json.used} total=${rd.json.total}`);
}

// (§3.7 i) divergent seed: per-model 3 + total 5 -> first claim -> used=4, total=4 (the sum, not 5).
{
  const seed = { [K()]: "3", [KT()]: "5" };
  const env = mkEnv(seed, async () => okVoice());
  const r = await call(env);
  check("3.7(i): divergent seed still serves the call", r.status === 200, "status=" + r.status);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3.7(i): seeded total is the sum of per-model counts (4, not 5)", rd.json.used === 4 && rd.json.total === 4, `used=${rd.json.used} total=${rd.json.total}`);
  check("3.7(i): mirror carries the sum too", env._store.get(K()) === "4" && env._store.get(KT()) === "4", `${K()}=${env._store.get(K())} ${KT()}=${env._store.get(KT())}`);
}

// (§3.7 ii) total-only seed: total 5, no per-model keys -> first claim -> used=1, total=1.
{
  const seed = { [KT()]: "5" };
  const env = mkEnv(seed, async () => okVoice());
  const r = await call(env);
  check("3.7(ii): total-only seed still serves the call", r.status === 200, "status=" + r.status);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3.7(ii): total restarts from the per-model sum (1, not 6)", rd.json.used === 1 && rd.json.total === 1, `used=${rd.json.used} total=${rd.json.total}`);
}

// (§3.8) non-TTS model: 200 passthrough, no TtsCapDO instance, no mirror key, TTS still works after.
{
  const env = mkEnv({}, async () => okVoice());
  const r = await call(env, "gemini-2.5-flash");
  check("3.8: non-TTS model passes through 200", r.status === 200, "status=" + r.status);
  check("3.8: non-TTS call creates no TtsCapDO instance", env._ttscap._instances.size === 0, `instances=${env._ttscap._instances.size}`);
  check("3.8: non-TTS call writes no KV mirror key", env._store.get(`tts:${today()}:gemini-2.5-flash`) === undefined && env._store.get(K()) === undefined, `flash=${env._store.get(`tts:${today()}:gemini-2.5-flash`)}`);
  const r2 = await call(env);
  check("3.8: a subsequent TTS call still works", r2.status === 200, "status=" + r2.status);
  const rd = await doOp(env, { op: "read", m: MODEL });
  check("3.8: the TTS call consumed exactly 1", rd.json.used === 1 && rd.json.total === 1, `used=${rd.json.used} total=${rd.json.total}`);
}

// (§3.10) no TTSCAP binding at all: stub resolution throws inside the try -> exact
// fail-closed 429, voice never invoked.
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

// --- (§9) the real TtsCapDO class, driven directly: in-memory storage (deep-copied like
// real DO storage, so a missing put is caught) + in-memory KV ---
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
    check("real: claim ok with used=1", c1.status === 200 && c1.json.ok === true && c1.json.used === 1, JSON.stringify(c1.json));
    const c2 = await realOp(inst, { op: "claim", m: MODEL, cap: CAP });
    check("real: second claim below cap succeeds (pending does not double-count)", c2.status === 200 && c2.json.used === 2, JSON.stringify(c2.json));
    for (let i = 0; i < 6; i++) await realOp(inst, { op: "claim", m: MODEL, cap: CAP });
    const c9 = await realOp(inst, { op: "claim", m: MODEL, cap: CAP });
    check("real: 9th claim at cap -> 429 tts cap reached", c9.status === 429 && c9.json.err === "tts cap reached", JSON.stringify(c9.json));
    const cf1 = await realOp(inst, { op: "confirm", claimId: c1.json.claimId });
    check("real: confirm keeps the debit", cf1.status === 200 && cf1.json.ok === true && cf1.json.used === 8, JSON.stringify(cf1.json));
    const cf2 = await realOp(inst, { op: "confirm", claimId: c1.json.claimId });
    check("real: second confirm is an idempotent noop", cf2.json.ok === true && cf2.json.noop === true, JSON.stringify(cf2.json));
    const rl1 = await realOp(inst, { op: "release", claimId: c2.json.claimId });
    check("real: release returns the slot", rl1.json.ok === true, JSON.stringify(rl1.json));
    const rd = await realOp(inst, { op: "read", m: MODEL });
    check("real: count after release is 7", rd.json.used === 7 && rd.json.total === 7, JSON.stringify(rd.json));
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
  // seed + alarm + wc on the real class
  {
    const st = makeStorage();
    const inst = new TtsCapDO({ storage: st }, realEnv({ [K()]: "3", [KT()]: "3" }));
    const c = await realOp(inst, { op: "claim", m: MODEL, cap: CAP });
    check("real: seeded first claim starts from 3", c.json.used === 4 && c.json.total === 4, JSON.stringify(c.json));
    check("real: alarm set at lease expiry", st._alarm() === fakeNow + 60000, `alarm=${st._alarm()} now=${fakeNow}`);
    advance(61000);
    await inst.alarm();
    const rd = await realOp(inst, { op: "read", m: MODEL });
    check("real: alarm expiry returns the count to the seeded 3", rd.json.used === 3 && rd.json.total === 3, JSON.stringify(rd.json));
    check("real: alarm stops when no pending remain", st._alarm() === null, `alarm=${st._alarm()}`);
    const wc = await realOp(inst, { op: "wc" });
    check("real: wc counts storage puts (claim + alarm-prune = 2)", wc.json.writes === 2, `writes=${wc.json.writes}`);
  }
  // Q-048 CORR (research §3.7): divergent / total-only seeds on the real class.
  {
    const inst = new TtsCapDO({ storage: makeStorage() }, realEnv({ [K()]: "3", [KT()]: "5" }));
    const c = await realOp(inst, { op: "claim", m: MODEL, cap: CAP });
    check("real: divergent seed (per-model 3 + total 5) claims from the sum", c.json.used === 4 && c.json.total === 4, JSON.stringify(c.json));
  }
  {
    const inst = new TtsCapDO({ storage: makeStorage() }, realEnv({ [KT()]: "5" }));
    const c = await realOp(inst, { op: "claim", m: MODEL, cap: CAP });
    check("real: total-only seed claims from 0", c.json.used === 1 && c.json.total === 1, JSON.stringify(c.json));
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
}

Date.now = realNow;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
