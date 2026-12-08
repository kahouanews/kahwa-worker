// test-layer2-sports-stop-gateway-2026-12-04.mjs — kahwa-worker/kahwa-bulletin-gw.js Layer 2 (4 Dec 2026).
// Bulletin structural fix, Layer 2 (follows Layer 1, kahwa-bulletin #473): the gateway itself
// refuses Sports posts while the Sports stop holds, and the SchedDO alarm holds scheduled
// jobs instead of firing them. One live signal, same as Layer 1: goalbot /ping "enabled":true.
// Fail CLOSED everywhere: fetch failure, timeout, HTTP error, unparsable body, or enabled !== true
// (strict JSON boolean) -> HOLD, never post.
// Drives the real /post route (default export) and the real SchedDO.run() (exported class)
// with a stubbed GOAL service binding. No network, no keys, no secrets.
// Run: node test-layer2-sports-stop-gateway-2026-12-04.mjs (exit 0 = all pass).
// GW_SRC env var overrides the gateway file under test (default ./kahwa-bulletin-gw.js).
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const SRC = process.env.GW_SRC || "./kahwa-bulletin-gw.js";
const mod = await import(pathToFileURL(resolve(SRC)).href);
const gw = mod.default;
const { SchedDO } = mod;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// --- stubs -----------------------------------------------------------------
function mkKv() {
  const store = new Map();
  return {
    store,
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
  };
}

// pingMode: "ok" (return pingBody) | "throw" (fetch rejects) | "hang" (never answers,
// honours the abort signal, so the 10 s gate timeout can fire) | "garbage" (json() rejects).
function mkGoal(pingMode, pingBody) {
  const calls = [];
  return {
    calls,
    fetch: async (url, init = {}) => {
      const u = new URL(url);
      calls.push(u.pathname + u.search);
      if (u.pathname === "/ping") {
        if (pingMode === "throw") throw new Error("goal down");
        if (pingMode === "hang") {
          await new Promise((_, rej) => {
            const sig = init.signal;
            if (!sig) return; // no signal: never resolves (must not happen — the gate passes one)
            if (sig.aborted) rej(sig.reason || new Error("aborted"));
            else sig.addEventListener("abort", () => rej(sig.reason || new Error("aborted")), { once: true });
          });
        }
        if (pingMode === "garbage") return { status: 200, json: async () => { throw new Error("bad json"); } };
        return { status: 200, json: async () => pingBody };
      }
      if (u.pathname === "/bulletin") return { status: 200, json: async () => ({ via: "buffer", provider: "buffer" }) };
      return { status: 200, json: async () => ({ ok: true }) };
    },
  };
}

function mkEnv(pingMode, pingBody) {
  const kv = mkKv();
  return { KAHWA_KEY: "K", QUOTA_KEY: "qk", BUL_TOKEN: "bt", KV: kv, _store: kv.store, GOAL: mkGoal(pingMode, pingBody) };
}

const BODY = { date: "2026-12-05-video", kind: "video", video: "https://res.cloudinary.com/rilfrzt6/image/upload/v1/test.mp4", title: "t", message: "m" };
async function post(env, body = BODY) {
  const r = await gw.fetch(new Request("https://gw.test/post", {
    method: "POST",
    headers: { "x-kahwa-key": "K", "content-type": "application/json" },
    body: JSON.stringify(body),
  }), env);
  return { status: r.status, body: await r.json() };
}
const sawBulletin = (env) => env.GOAL.calls.some((c) => c.startsWith("/bulletin"));
const sawPing = (env) => env.GOAL.calls.some((c) => c === "/ping");

// --- A. /post ---------------------------------------------------------------
{
  // A1 gate OPEN: post goes through exactly as before.
  const env = mkEnv("ok", { ok: true, enabled: true });
  const r = await post(env);
  check("A1 gate open -> 200 via buffer", r.status === 200 && r.body.via === "buffer", "status=" + r.status + " " + JSON.stringify(r.body));
  check("A1 gate open -> posted: recorded", env._store.get("posted:2026-12-05-video") === "buffer", "posted=" + env._store.get("posted:2026-12-05-video"));
  check("A1 gate open -> goalbot /bulletin called", sawBulletin(env), "calls=" + env.GOAL.calls.join(","));
  check("A1 gate open -> claim kept as buffer", env._store.get("claim:item:2026-12-05-video") === "buffer", "claim=" + env._store.get("claim:item:2026-12-05-video"));
}
{
  // A2 gate CLOSED: held, 200 (a hold is not a failure — kahwa_gw.call() raises on non-2xx),
  // no claim taken (a later run after resume can still post), no posted:, no /bulletin call.
  const env = mkEnv("ok", { ok: true, enabled: false });
  const r = await post(env);
  check("A2 gate closed -> 200 via sports_stopped", r.status === 200 && r.body.via === "sports_stopped", "status=" + r.status + " " + JSON.stringify(r.body));
  check("A2 gate closed -> no claim taken", !env._store.has("claim:item:2026-12-05-video"), "claim=" + env._store.get("claim:item:2026-12-05-video"));
  check("A2 gate closed -> no posted: mark", !env._store.has("posted:2026-12-05-video"));
  check("A2 gate closed -> no last: mark", !env._store.has("last:2026-12-05-video"));
  check("A2 gate closed -> goalbot /bulletin never called", !sawBulletin(env), "calls=" + env.GOAL.calls.join(","));
  check("A2 gate closed -> /ping was consulted", sawPing(env), "calls=" + env.GOAL.calls.join(","));
}
{
  // A3 gate UNREACHABLE (fetch throws): fail closed, same as A2.
  const env = mkEnv("throw");
  const r = await post(env);
  check("A3 gate unreachable (throw) -> 200 via sports_stopped", r.status === 200 && r.body.via === "sports_stopped", "status=" + r.status + " " + JSON.stringify(r.body));
  check("A3 gate unreachable (throw) -> no claim, no posted:", !env._store.has("claim:item:2026-12-05-video") && !env._store.has("posted:2026-12-05-video"));
  check("A3 gate unreachable (throw) -> /bulletin never called", !sawBulletin(env));
}
{
  // A4 gate HANGS (no answer): the 10 s timeout fires and the post is held, not hung forever.
  // (The ref'd interval keeps Node's event loop alive while waiting: AbortSignal.timeout's
  // own timer is unref'd and alone would let the process exit before the 10 s elapse.)
  const env = mkEnv("hang");
  const keepAlive = setInterval(() => {}, 1000);
  const t0 = Date.now();
  const r = await post(env);
  const dt = Date.now() - t0;
  clearInterval(keepAlive);
  check("A4 gate hangs -> 200 via sports_stopped", r.status === 200 && r.body.via === "sports_stopped", "status=" + r.status + " " + JSON.stringify(r.body));
  check("A4 gate hangs -> timeout fired in ~10 s (not forever)", dt >= 9000 && dt < 30000, "elapsed=" + dt + "ms");
  check("A4 gate hangs -> /bulletin never called", !sawBulletin(env));
}
{
  // A5 unparsable /ping body: fail closed.
  const env = mkEnv("garbage");
  const r = await post(env);
  check("A5 garbage /ping body -> 200 via sports_stopped", r.status === 200 && r.body.via === "sports_stopped", "status=" + r.status + " " + JSON.stringify(r.body));
  check("A5 garbage /ping body -> /bulletin never called", !sawBulletin(env));
}
{
  // A6 enabled as the STRING "true": strict JSON boolean only — fail closed.
  const env = mkEnv("ok", { ok: true, enabled: "true" });
  const r = await post(env);
  check('A6 enabled:"true" (string) -> 200 via sports_stopped', r.status === 200 && r.body.via === "sports_stopped", "status=" + r.status + " " + JSON.stringify(r.body));
}
{
  // A7 enabled missing: fail closed.
  const env = mkEnv("ok", { ok: true });
  const r = await post(env);
  check("A7 enabled missing -> 200 via sports_stopped", r.status === 200 && r.body.via === "sports_stopped", "status=" + r.status + " " + JSON.stringify(r.body));
}
{
  // A8 dry run bypasses the gate (Layer 1 parity: dry never posts) — /ping not even consulted.
  const env = mkEnv("ok", { ok: true, enabled: false });
  const r = await post(env, { ...BODY, dry: true });
  check("A8 dry + gate closed -> 200 via dry", r.status === 200 && r.body.via === "dry", "status=" + r.status + " " + JSON.stringify(r.body));
  check("A8 dry + gate closed -> /ping never consulted", env.GOAL.calls.length === 0, "calls=" + env.GOAL.calls.join(","));
}
{
  // A9 already-posted key returns dup without consulting the gate.
  const env = mkEnv("ok", { ok: true, enabled: false });
  env._store.set("posted:2026-12-05-video", "buffer");
  const r = await post(env);
  check("A9 already posted + gate closed -> dup", r.status === 200 && r.body.dup === true, "status=" + r.status + " " + JSON.stringify(r.body));
  check("A9 already posted + gate closed -> /ping never consulted", env.GOAL.calls.length === 0, "calls=" + env.GOAL.calls.join(","));
}

// --- B. SchedDO.run ----------------------------------------------------------
// Relative NOW: SchedDO.run() re-reads the real clock on loop
// iterations after the first (`now = guard === 0 ? now0 :
// Math.max(now0, Date.now())`), so a frozen NOW in the past makes a
// held job immediately re-due with its window past — calPlace finds
// no slot and the job is DROPPED, not held. NOW must therefore be
// current-or-future at runtime. It is the NEXT 16:05 Algiers: past
// the OTD window on every weekday (12:00-14:00, Friday 14:00-16:00)
// and past the 13:30 fixtures-reel cutoff, so calCheck() passes and
// a due job fires (B1) or is held +5 min inside its window (B2/B3),
// and the +2 h window still lies ahead of the real clock.
function nextSlotNow() {
  const nowMs = Date.now();
  const dzDay = new Date(nowMs + 3600e3).toISOString().slice(0, 10); // Algiers date
  let t = Date.parse(`${dzDay}T16:05:00Z`) - 3600e3; // 16:05 Algiers
  if (t <= nowMs) t += 86400e3; // already past today's 16:05 -> tomorrow
  return t;
}
const NOW = nextSlotNow();
const JOB_KEY = new Date(NOW + 3600e3).toISOString().slice(0, 10) + "-fixtures";
function mkDOStorage() {
  const m = new Map();
  let alarm = null;
  return {
    _map: m,
    get alarm() { return alarm; },
    get: async (k) => (m.has(k) ? m.get(k) : undefined),
    put: async (k, v) => {
      if (k && typeof k === "object") { for (const [kk, vv] of Object.entries(k)) m.set(kk, vv); return; }
      m.set(k, v);
    },
    delete: async (k) => { m.delete(k); },
    getAlarm: async () => alarm,
    setAlarm: async (t) => { alarm = t; },
    deleteAlarm: async () => { alarm = null; },
  };
}
function seedJob(storage, { latest } = {}) {
  const job = { key: JOB_KEY, type: "sched", at: NOW, latest: latest ?? NOW + 2 * 3600e3,
    payload: { kind: "video", video: "https://res.cloudinary.com/rilfrzt6/image/upload/v1/test.mp4", title: "t", message: "m" } };
  storage._map.set("jobs", { [job.key]: job });
  storage._map.set("hist", []);
  storage._map.set("log", []);
  return job;
}
{
  // B1 gate OPEN: the due job fires through postItem exactly as before.
  const storage = mkDOStorage();
  seedJob(storage);
  const env = mkEnv("ok", { ok: true, enabled: true });
  const sdo = new SchedDO({ storage }, env);
  await sdo.run(NOW, true);
  const jobs = storage._map.get("jobs") || {}, hist = storage._map.get("hist") || [], log = storage._map.get("log") || [];
  check("B1 gate open -> job consumed", !jobs[JOB_KEY], "jobs=" + JSON.stringify(jobs));
  check("B1 gate open -> hist records the fire", hist.some((h) => h.key === JOB_KEY), "hist=" + JSON.stringify(hist));
  check("B1 gate open -> log status 200 via buffer", log.some((e) => e.key === JOB_KEY && e.status === 200 && e.via === "buffer"), "log=" + JSON.stringify(log));
  check("B1 gate open -> posted: recorded", env._store.get("posted:" + JOB_KEY) === "buffer", "posted=" + env._store.get("posted:" + JOB_KEY));
  check("B1 gate open -> /bulletin called", sawBulletin(env), "calls=" + env.GOAL.calls.join(","));
}
{
  // B2 gate CLOSED: the job is HELD, not fired and not consumed — re-placed 5 min later
  // inside its window (same shape as a calendar conflict), alarm re-armed to the new slot.
  const storage = mkDOStorage();
  seedJob(storage);
  const env = mkEnv("ok", { ok: true, enabled: false });
  const sdo = new SchedDO({ storage }, env);
  await sdo.run(NOW, true);
  const jobs = storage._map.get("jobs") || {}, hist = storage._map.get("hist") || [], log = storage._map.get("log") || [];
  check("B2 gate closed -> job kept, moved +5 min", jobs[JOB_KEY] && jobs[JOB_KEY].at === NOW + 5 * 60e3, "jobs=" + JSON.stringify(jobs));
  check("B2 gate closed -> hist empty (not marked posted)", hist.length === 0, "hist=" + JSON.stringify(hist));
  check('B2 gate closed -> log held "sports stopped"', log.some((e) => e.key === JOB_KEY && e.held === "sports stopped" && e.at === NOW + 5 * 60e3), "log=" + JSON.stringify(log));
  check("B2 gate closed -> /bulletin never called", !sawBulletin(env), "calls=" + env.GOAL.calls.join(","));
  check("B2 gate closed -> no posted: mark", !env._store.has("posted:" + JOB_KEY));
  check("B2 gate closed -> alarm re-armed to the moved slot", storage.alarm === NOW + 5 * 60e3, "alarm=" + storage.alarm);
}
{
  // B3 gate UNREACHABLE (fetch throws): fail closed, same hold as B2.
  const storage = mkDOStorage();
  seedJob(storage);
  const env = mkEnv("throw");
  const sdo = new SchedDO({ storage }, env);
  await sdo.run(NOW, true);
  const jobs = storage._map.get("jobs") || {}, hist = storage._map.get("hist") || [], log = storage._map.get("log") || [];
  check("B3 gate unreachable -> job kept, moved +5 min", jobs[JOB_KEY] && jobs[JOB_KEY].at === NOW + 5 * 60e3, "jobs=" + JSON.stringify(jobs));
  check("B3 gate unreachable -> hist empty", hist.length === 0, "hist=" + JSON.stringify(hist));
  check('B3 gate unreachable -> log held "sports stopped"', log.some((e) => e.key === JOB_KEY && e.held === "sports stopped"), "log=" + JSON.stringify(log));
  check("B3 gate unreachable -> /bulletin never called", !sawBulletin(env));
}
{
  // B4 gate CLOSED and the job's window is already past: no slot left -> dropped, logged.
  const storage = mkDOStorage();
  seedJob(storage, { latest: NOW });
  const env = mkEnv("ok", { ok: true, enabled: false });
  const sdo = new SchedDO({ storage }, env);
  await sdo.run(NOW, true);
  const jobs = storage._map.get("jobs") || {}, hist = storage._map.get("hist") || [], log = storage._map.get("log") || [];
  check("B4 gate closed + window past -> job dropped", !jobs[JOB_KEY], "jobs=" + JSON.stringify(jobs));
  check("B4 gate closed + window past -> hist empty", hist.length === 0, "hist=" + JSON.stringify(hist));
  check('B4 gate closed + window past -> log dropped "sports stopped"', log.some((e) => e.key === JOB_KEY && e.dropped === "sports stopped"), "log=" + JSON.stringify(log));
  check("B4 gate closed + window past -> /bulletin never called", !sawBulletin(env));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
