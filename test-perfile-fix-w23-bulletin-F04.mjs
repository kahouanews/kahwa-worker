// test-perfile-fix-w23-bulletin-F04.mjs — kahwa-worker/kahwa-bulletin-gw.js F04 (1 Dec 2026).
// The /gemini TTS daily cap was incremented BEFORE the voice call, so a failed
// call burned the day's quota. Now only a 2xx voice answer consumes quota.
// (Residual, stated in the code: plain KV has no atomic increment, so two
// parallel calls at the exact cap boundary can still both pass.)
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

function mkEnv(seed = {}, voice) {
  const store = new Map(Object.entries(seed));
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
  };
  return { KAHWA_KEY: "K", VOICE_TOKEN: "vt", KV: kv, _store: store, VOICE: { fetch: voice } };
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

// --- a 500 from the voice worker consumes no quota ---
{
  const env = mkEnv({}, async () => errVoice(500));
  const r = await call(env);
  check("voice 500 passes through as 500", r.status === 500, "status=" + r.status);
  check("voice 500 consumes no per-model quota", env._store.get(K) === undefined, K + "=" + env._store.get(K));
  check("voice 500 consumes no daily-total quota", env._store.get(KT) === undefined, KT + "=" + env._store.get(KT));
  // ...so the next call still works instead of being 429-blocked by the failure.
  env.VOICE.fetch = async () => okVoice();
  const r2 = await call(env);
  check("next call after the failure still succeeds", r2.status === 200, "status=" + r2.status);
  check("that success consumes exactly 1", env._store.get(K) === "1" && env._store.get(KT) === "1", `${K}=${env._store.get(K)} ${KT}=${env._store.get(KT)}`);
}

// --- a throwing voice fetch consumes no quota either ---
{
  const env = mkEnv({}, async () => { throw new Error("voice down"); });
  let threw = false;
  try { await call(env); } catch { threw = true; }
  check("throwing voice fetch still throws (pre-existing behaviour)", threw === true);
  check("throwing voice fetch consumes no quota", env._store.get(K) === undefined, K + "=" + env._store.get(K));
}

// --- a 200 consumes exactly 1, and the cap still bites at 8 ---
{
  const env = mkEnv({}, async () => okVoice());
  const r = await call(env);
  check("voice 200 passes through as 200", r.status === 200, "status=" + r.status);
  check("voice 200 consumes exactly 1 per-model", env._store.get(K) === "1", K + "=" + env._store.get(K));
  check("voice 200 consumes exactly 1 daily-total", env._store.get(KT) === "1", KT + "=" + env._store.get(KT));
}
{
  const env = mkEnv({ [K]: "7", [KT]: "7" }, async () => okVoice());
  const r = await call(env);
  check("7/8 + success -> 200 and counter reaches 8", r.status === 200 && env._store.get(K) === "8", "status=" + r.status + " " + K + "=" + env._store.get(K));
  let voiceCalls = 0;
  env.VOICE.fetch = async () => { voiceCalls++; return okVoice(); };
  const r2 = await call(env);
  check("8/8 -> 429 cap", r2.status === 429, "status=" + r2.status);
  check("429 makes no voice call", voiceCalls === 0, "calls=" + voiceCalls);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
