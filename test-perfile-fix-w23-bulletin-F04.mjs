// test-perfile-fix-w23-bulletin-F04.mjs — kahwa-worker/kahwa-bulletin-gw.js F04 (1 Dec 2026).
// The /gemini TTS daily cap was incremented BEFORE the voice call, so a failed
// call burned the day's quota. Now only a 2xx voice answer consumes quota.
// (Q-048, 9 Dec 2026: the residual race is closed by the DO lease — /gemini claims one
// unit in TtsCapDO before the voice call, confirms on 2xx, releases on non-2xx, so two
// parallel calls at the exact cap boundary can no longer both pass.)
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
// TTS call 429s at claim under the fail-closed design. Single-blob semantics like the
// real TtsCapDO (claim debits + 60 s lease, confirm keeps it, release/expiry returns it,
// one-time seed from the KV mirror).
function makeTtsCap(kv) {
  const instances = new Map();
  const makeInst = () => {
    let blob = null, writes = 0;
    const load = () => blob || { day: today(), perModel: {}, total: 0, pending: {}, seeded: false, seeded_from_kv: false };
    const put = (b) => { blob = b; writes++; };
    const prune = (b, now) => { let c = false; for (const [id, p] of Object.entries(b.pending)) if (p.exp <= now) { delete b.pending[id]; b.perModel[p.m] = Math.max(0, (b.perModel[p.m] || 0) - 1); b.total = Math.max(0, b.total - 1); c = true; } return c; };
    const seed = async (b) => {
      if (b.seeded) return false;
      b.seeded = true;
      let found = false;
      const list = await kv.list({ prefix: "tts:" + b.day + ":" });
      for (const k of (list.keys || [])) {
        const model = String(k.name || "").slice(("tts:" + b.day + ":").length);
        if (!model) continue;
        const v = await kv.get(k.name);
        if (v !== null && v !== undefined) { b.perModel[model] = +v || 0; found = true; }
      }
      b.seeded_from_kv = found;
      // Q-048 CORR (research §3.7): seeded total = SUM of the seeded per-model counts —
      // never the KV "tts:<day>" total key (the old two-put RMW could leave it divergent).
      b.total = Object.values(b.perModel).reduce((a, b2) => a + b2, 0);
      return true;
    };
    return {
      fetch: async (_url, init) => {
        const b = JSON.parse(init.body), now = Date.now();
        if (b.op === "wc") return new Response(JSON.stringify({ writes }), { status: 200 });
        if (b.op === "claim") {
          if (!b.m || typeof b.m !== "string") return new Response(JSON.stringify({ err: "m" }), { status: 400 });
          const s = load(), seeded = await seed(s), pruned = prune(s, now);
          if ((s.perModel[b.m] || 0) >= (+b.cap || 0)) { if (seeded || pruned) put(s); return new Response(JSON.stringify({ err: "tts cap reached" }), { status: 429 }); }
          const claimId = "f04-" + Math.random().toString(36).slice(2);
          s.perModel[b.m] = (s.perModel[b.m] || 0) + 1; s.total += 1;
          s.pending[claimId] = { m: b.m, exp: now + 60000 };
          put(s);
          return new Response(JSON.stringify({ ok: true, claimId, used: s.perModel[b.m], total: s.total }), { status: 200 });
        }
        if (b.op === "confirm") {
          const s = load(), pruned = prune(s, now), p = s.pending[b.claimId];
          if (!p) { if (pruned) put(s); return new Response(JSON.stringify({ ok: true, noop: true }), { status: 200 }); }
          delete s.pending[b.claimId]; put(s);
          return new Response(JSON.stringify({ ok: true, used: s.perModel[p.m] || 0, total: s.total }), { status: 200 });
        }
        if (b.op === "release") {
          const s = load(), pruned = prune(s, now), p = s.pending[b.claimId];
          if (!p) { if (pruned) put(s); return new Response(JSON.stringify({ ok: true, noop: true }), { status: 200 }); }
          delete s.pending[b.claimId];
          s.perModel[p.m] = Math.max(0, (s.perModel[p.m] || 0) - 1); s.total = Math.max(0, s.total - 1);
          put(s);
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        if (b.op === "read") {
          const s = load(), seeded = await seed(s), pruned = prune(s, now);
          if (seeded || pruned) put(s);
          return new Response(JSON.stringify({ day: s.day, used: b.m ? (s.perModel[b.m] || 0) : s.perModel, total: s.total, pending: Object.keys(s.pending).length, cap: null }), { status: 200 });
        }
        return new Response(JSON.stringify({ err: "op" }), { status: 400 });
      },
    };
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
  // Q-048 CORR (research §3.3): the release-then-rethrow wrapper frees the claim at once —
  // the DO count is 0 immediately, not only after the 60 s lease expires.
  const inst = env.TTSCAP.get("tts:" + today());
  const rr = await inst.fetch("https://x/", { method: "POST", body: JSON.stringify({ op: "read", m: MODEL }) });
  const rj = await rr.json();
  check("throwing voice fetch releases the claim at once (DO count 0, no 61 s wait)", rj.used === 0 && rj.total === 0, JSON.stringify(rj));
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
