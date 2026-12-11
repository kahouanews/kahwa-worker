// test-perfile-fix-w23-bulletin-F04.mjs — kahwa-worker/kahwa-bulletin-gw.js F04 (1 Dec 2026).
// The /gemini TTS daily cap was incremented BEFORE the voice call, so a failed
// call burned the day's quota. Now only a 2xx voice answer consumes quota.
// (Q-048, 9 Dec 2026: the residual race is closed by the DO lease — /gemini claims one
// unit in TtsCapDO before the voice call, confirms on 2xx, releases on non-2xx, so two
// parallel calls at the exact cap boundary can no longer both pass. Q-048 v2, 11 Dec 2026:
// confirmed/pending split, KV mirror sunset — quota assertions read the DO confirmed
// count and assert no tts: mirror key is written.)
// Drives the real /gemini route (default export) with a stubbed VOICE binding.
// Run: node test-perfile-fix-w23-bulletin-F04.mjs (exit 0 = all pass).
// GW_SRC env var overrides the gateway file under test (default ./kahwa-bulletin-gw.js).
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const SRC = process.env.GW_SRC || "./kahwa-bulletin-gw.js";
const mod = await import(pathToFileURL(resolve(SRC)).href);
const gw = mod.default;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const MODEL = "gemini-tts-test";
const today = () => new Date(Date.now() + 3600000).toISOString().slice(0, 10);
const K = `tts:${today()}:${MODEL}`, KT = `tts:${today()}`;

// Q-048: the /gemini cap is a DO lease, so mkEnv needs a TTSCAP stub — without it every
// TTS call 429s at claim under the fail-closed design. The stub wraps the REAL TtsCapDO
// class over in-memory storage (blockConcurrencyWhile emulated as a serialising chain),
// so this test can never drift from the shipped semantics.
function makeTtsCap(kv) {
  const instances = new Map();
  const makeInst = () => {
    const store = new Map(); let alarmAt = null;
    const storage = {
      get: async (k) => (store.has(k) ? structuredClone(store.get(k)) : undefined),
      put: async (k, v) => { store.set(k, structuredClone(v)); },
      delete: async (k) => { store.delete(k); },
      getAlarm: async () => alarmAt,
      setAlarm: async (t) => { alarmAt = t; },
      deleteAlarm: async () => { alarmAt = null; },
    };
    let tail = Promise.resolve();
    const blockConcurrencyWhile = (fn) => { const p = tail.then(fn, fn); tail = p.then(() => {}, () => {}); return p; };
    const inst = new mod.TtsCapDO({ storage, blockConcurrencyWhile }, { KV: kv });
    return { fetch: (_url, init) => inst.fetch(new Request("https://x/", { method: "POST", body: init.body })) };
  };
  return { idFromName: (name) => name, get: (id) => { if (!instances.has(id)) instances.set(id, makeInst()); return instances.get(id); } };
}

function mkEnv(seed = {}, voice) {
  const store = new Map(Object.entries(seed));
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
    list: async ({ prefix = "" } = {}) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((k) => ({ name: k })), list_complete: true }),
  };
  return { KAHWA_KEY: "K", VOICE_TOKEN: "vt", KV: kv, TTSCAP: makeTtsCap(kv), _store: store, VOICE: { fetch: voice } };
}
async function call(env) {
  return gw.fetch(new Request(`https://gw.test/gemini?m=${MODEL}`, {
    method: "POST",
    headers: { "x-kahwa-key": "K", "content-type": "application/json" },
    body: JSON.stringify({ contents: [] }),
  }), env);
}
const okVoice = () => new Response(JSON.stringify({ audio: "x" }), { status: 200, headers: { "content-type": "application/json" } });
const errVoice = (status) => new Response(JSON.stringify({ error: "boom" }), { status, headers: { "content-type": "application/json" } });
async function read(env) {
  const r = await env.TTSCAP.get("tts:" + today()).fetch("https://x/", { method: "POST", body: JSON.stringify({ op: "read", m: MODEL }) });
  return r.json();
}
const noMirror = (env) => ![...env._store.keys()].some((k) => k.startsWith("tts:"));

// --- a 500 from the voice worker consumes no quota ---
{
  const env = mkEnv({}, async () => errVoice(500));
  const r = await call(env);
  check("voice 500 passes through as 500", r.status === 500, "status=" + r.status);
  const rd0 = await read(env);
  check("voice 500 consumes no per-model quota", rd0.confirmed === 0 && rd0.pending === 0, JSON.stringify(rd0));
  check("voice 500 consumes no daily-total quota", rd0.totalConfirmed === 0, JSON.stringify(rd0));
  check("voice 500 writes no KV mirror (sunset)", noMirror(env), [...env._store.keys()].join(","));
  // ...so the next call still works instead of being 429-blocked by the failure.
  env.VOICE.fetch = async () => okVoice();
  const r2 = await call(env);
  check("next call after the failure still succeeds", r2.status === 200, "status=" + r2.status);
  const rd1 = await read(env);
  check("that success consumes exactly 1", rd1.confirmed === 1 && rd1.totalConfirmed === 1, JSON.stringify(rd1));
  check("that success writes no KV mirror (sunset)", noMirror(env), [...env._store.keys()].join(","));
}

// --- a throwing voice fetch consumes no quota either ---
{
  const env = mkEnv({}, async () => { throw new Error("voice down"); });
  let threw = false;
  try { await call(env); } catch { threw = true; }
  check("throwing voice fetch still throws (pre-existing behaviour)", threw === true);
  check("throwing voice fetch writes no KV mirror (sunset)", noMirror(env), [...env._store.keys()].join(","));
  // Q-048 CORR (research §3.3): the release-then-rethrow wrapper frees the claim at once —
  // the DO count is 0 immediately, not only after the 60 s lease expires.
  const inst = env.TTSCAP.get("tts:" + today());
  const rr = await inst.fetch("https://x/", { method: "POST", body: JSON.stringify({ op: "read", m: MODEL }) });
  const rj = await rr.json();
  check("throwing voice fetch releases the claim at once (confirmed 0 pending 0, no 61 s wait)", rj.confirmed === 0 && rj.pending === 0, JSON.stringify(rj));
}

// --- a 200 consumes exactly 1, and the cap still bites at 8 ---
{
  const env = mkEnv({}, async () => okVoice());
  const r = await call(env);
  check("voice 200 passes through as 200", r.status === 200, "status=" + r.status);
  const rd = await read(env);
  check("voice 200 consumes exactly 1 per-model", rd.confirmed === 1, JSON.stringify(rd));
  check("voice 200 consumes exactly 1 daily-total", rd.totalConfirmed === 1, JSON.stringify(rd));
  check("voice 200 writes no KV mirror (sunset)", noMirror(env), [...env._store.keys()].join(","));
}
{
  const env = mkEnv({ [K]: "7", [KT]: "7" }, async () => okVoice()); // stale mirror must be ignored (sunset)
  for (let i = 0; i < 7; i++) { // pre-fill 7 confirmed through real claim+confirm ops
    const inst = env.TTSCAP.get("tts:" + today());
    const c = await (await inst.fetch("https://x/", { method: "POST", body: JSON.stringify({ op: "claim", m: MODEL, cap: 1000 }) })).json();
    await inst.fetch("https://x/", { method: "POST", body: JSON.stringify({ op: "confirm", claimId: c.claimId }) });
  }
  const r = await call(env);
  const rd = await read(env);
  check("7/8 + success -> 200 and confirmed reaches 8", r.status === 200 && rd.confirmed === 8, "status=" + r.status + " " + JSON.stringify(rd));
  check("stale mirror keys untouched (sunset)", env._store.get(K) === "7" && env._store.get(KT) === "7", `${K}=${env._store.get(K)}`);
  let voiceCalls = 0;
  env.VOICE.fetch = async () => { voiceCalls++; return okVoice(); };
  const r2 = await call(env);
  check("8/8 -> 429 cap", r2.status === 429, "status=" + r2.status);
  check("429 makes no voice call", voiceCalls === 0, "calls=" + voiceCalls);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
