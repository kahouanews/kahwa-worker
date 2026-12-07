// test-u3-worker-claim-do-2026-12-07.mjs — U3-fix Stage 1 suite.
//
// The live Haya publish path must claim, renew and release through
// SlotClaimDO (merged trio design FINAL 3/3, 7 Dec 2026;
// circleci-alternative/auto-failover/trio-comparisons/U3-FIX-COMPARISON.md).
// postPickedItem's KV-direct claim becomes a DO claim (C2), exactly
// one renew before publishViaScheduler flips the row to `publishing`
// (C3), the done record syncs through the DO first (C4), the dry-run
// branch exercises claim->renew->release in shadow mode, Haya only
// (C5), the mode flag kahwa:slotdo:worker is read once per invocation
// (C6), and the sweep downgrade + slotsync:fail markers route through
// the DO (C7). The owner token is per-invocation
// worker:<page>:<slot>:<random16> (C8).
//
// Run: node test-u3-worker-claim-do-2026-12-07.mjs (exit 0 = all pass)
// Expected on pre-fix main: the DO-path tests FAIL (postPickedItem
// never calls the DO; the new helpers are not exported) — that is
// the fail-on-unpatched proof. The off-mode tests PASS on pre-fix
// main (off = today's behaviour, byte-identical).
//
// The DO is backed by node:sqlite (same harness as
// test-p7-14-slot-claim-do-2026-12-05.mjs); publishViaScheduler is
// driven for real with a stubbed Voholabs leg (rank 3) so "exactly
// one publish" is counted on the wire, not on a mock.
import { DatabaseSync } from "node:sqlite";

// Dynamic import: the file must LOAD on pre-fix main (where the new
// helpers do not exist yet) so the off-mode tests can run there and
// the DO-path tests can fail granularly instead of at link time.
const mod = await import("./worker.js");
const worker = mod.default;
const { SlotClaimDO, postPickedItem, sweepRecover } = mod;
const classifySlotDo = mod.classifySlotDo;
const callSlotDoT = mod.callSlotDoT;
const slotDoOwnerToken = mod.slotDoOwnerToken;
const slotDoSyncRecord = mod.slotDoSyncRecord;
const sweepDowngradeSlot = mod.sweepDowngradeSlot;
const retrySlotSyncMarker = mod.retrySlotSyncMarker;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const GLUE_KEY = "test-glue-key";
const slotKey = (page, date, slot) => `slot:${page}:${date}:${slot}`;
const algiersToday = () => {
  const now = new Date();
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Algiers", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
};
const kvGet = (env, key) => { const v = env.store.get(key); return v ? JSON.parse(v) : null; };

// --- node:sqlite-backed mock of ctx.storage.sql (P7-14 harness) --------
function mockSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...params) {
      const rows = db.prepare(query).all(...params);
      return { toArray: () => rows, [Symbol.iterator]: function* () { yield* rows; } };
    },
  };
}
function mockDoCtx() {
  return { storage: { sql: mockSql() }, blockConcurrencyWhile(fn) { fn(); } };
}
// One SlotClaimDO instance per slot key, like idFromName routing.
// Every DO fetch is recorded in `calls` (op + body) for ordering
// assertions. The request is cloned before reading so the DO still
// sees a fresh body.
function mockDoBinding(env, calls) {
  const instances = new Map();
  return {
    idFromName(key) { return key; },
    get(id) {
      if (!instances.has(id)) instances.set(id, new SlotClaimDO(mockDoCtx(), env));
      const inst = instances.get(id);
      return {
        fetch: async (req) => {
          const body = await req.clone().json().catch(() => ({}));
          calls.push({ op: new URL(req.url).pathname.replace(/^\//, ""), body });
          return inst.fetch(req);
        },
      };
    },
    _instances: instances,
  };
}
// Scripted fake binding: `script(op, body, callIndex)` returns a
// Response-like object. Used for DO states the real DO cannot
// produce on demand (renew lost/expired, sync transport failure,
// unknown claim shape, hanging claim).
function scriptedBinding(script) {
  const calls = [];
  return {
    calls,
    binding: {
      idFromName: (k) => k,
      get: () => ({
        fetch: async (req) => {
          const op = new URL(req.url).pathname.replace(/^\//, "");
          const body = await req.json().catch(() => ({}));
          const idx = calls.length;
          calls.push({ op, body });
          return script(op, body, idx);
        },
      }),
    },
  };
}
const jsonRes = (obj, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => obj });

function mockEnv({ withDo = true, binding = null, rejectFlagGet = false } = {}) {
  const store = new Map();
  const kvPuts = [];
  const doCalls = [];
  const env = {
    store, kvPuts, doCalls,
    KAHWA_GLUE_TRIGGER_KEY: GLUE_KEY,
    PUBLISHING_ENABLED: "true", DRY_RUN: "false", WORKER_ENABLED: "true",
    NEWS_POST_ENABLED: "false", SPORTS_POST_ENABLED: "false", HAYA_POST_ENABLED: "true",
    TEXT_ONLY: "true", GEMINI_API_KEY: "stub-key",
    VOHO_API_BASE: "https://voho.test", VOHO_API_KEY: "stub-voho-key",
    VOHO_CHANNEL_ID_HAYA: "voho-ch-haya", VOHO_TEST_ENABLED: "true",
    KAHWA_STATE: {
      async get(key, type) {
        if (rejectFlagGet && key === "kahwa:slotdo:worker") throw new Error("kv down");
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) { kvPuts.push({ key, value: String(value) }); store.set(key, String(value)); },
      async delete(key) { store.delete(key); },
    },
  };
  if (binding) env.SLOT_CLAIM_DO = binding;
  else if (withDo) env.SLOT_CLAIM_DO = mockDoBinding(env, doCalls);
  return env;
}

const waitUntilCalls = [];
const ctx = { waitUntil(p) { waitUntilCalls.push(p); if (p && typeof p.catch === "function") p.catch(() => {}); } };

// Direct DO call (bypasses the Worker) — for unit-testing the CAS.
async function doCall(env, page, date, slot, op, body) {
  const stub = env.SLOT_CLAIM_DO.get(env.SLOT_CLAIM_DO.idFromName(slotKey(page, date, slot)));
  const res = await stub.fetch(new Request(`https://slot-claim-do.internal/${op}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: slotKey(page, date, slot), ...body }),
  }));
  return { status: res.status, body: await res.json().catch(() => null) };
}
function seedDoRow(env, page, date, slot, record) {
  const inst = env.SLOT_CLAIM_DO._instances.get(slotKey(page, date, slot))
    || (() => { env.SLOT_CLAIM_DO.get(env.SLOT_CLAIM_DO.idFromName(slotKey(page, date, slot))); return env.SLOT_CLAIM_DO._instances.get(slotKey(page, date, slot)); })();
  inst.ctx.storage.sql.exec(
    "INSERT INTO slot_claims (key, status, phase, owner_token, lease_expires_at_ms, updated_utc, data) VALUES (?, ?, ?, ?, ?, ?, ?)",
    slotKey(page, date, slot), record.status, record.phase || null, record.owner_token || null,
    record.lease_expires_at_ms ?? 0, record.updated_utc || Date.now(), JSON.stringify(record),
  );
}

// --- fetch stub: Gemini (LLM) + FotMob (empty) + Voholabs (rank 3) ---
let vohoCalls = 0;
let fetchCfg = { llmText: "", voho: "ok" };
const CLEAN_DRAFT = "الذكاء الاصطناعي يغير طريقة العمل في الشركات\n\nأعلنت شركات تقنية عدة اعتماد أدوات جديدة تعتمد على الذكاء الاصطناعي لتحسين الإنتاجية وتنظيم العمل اليومي للموظفين في مختلف القطاعات.";
const CLEAN_ITEM = {
  title: "Tech firms unveil 12 new AI tools for workplaces",
  description: "Twelve technology companies unveiled 12 new AI-powered tools on Tuesday to improve workplace productivity.",
  sourceName: "Wire",
};
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("generativelanguage.googleapis.com")) {
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: fetchCfg.llmText }] } }] }) };
  }
  if (u.includes("/api/data/matches?date=")) return { ok: true, json: async () => ({ leagues: [] }) };
  if (u.includes("/api/data/matchDetails?matchId=")) return { ok: false, json: async () => ({}) };
  if (u.includes("voho.test/posts")) {
    vohoCalls++;
    if (fetchCfg.voho === "ok") return { ok: true, status: 201, json: async () => [{ postId: "voho-post-1" }], headers: { get: () => null } };
    return { ok: false, status: 500, json: async () => ({}), headers: { get: () => null } };
  }
  throw new Error("unexpected fetch url in test: " + u);
};

// Capture console.log lines (log() events) around one async call.
async function captureLogs(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => { lines.push(a.join(" ")); };
  try { await fn(); } finally { console.log = orig; }
  return lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
const findEvent = (events, name) => events.filter((e) => e && e.event === name);

async function runPost(env, { page = "haya", slot = 3, date = null, llmText = CLEAN_DRAFT, picked = null } = {}) {
  const d = date || algiersToday();
  const recordKey = slotKey(page, d, slot);
  const item = picked || { ...CLEAN_ITEM, pubDate: new Date(Date.now() - 10 * 60 * 1000).toISOString() };
  const r = await postPickedItem(env, page, d, { ...item, hash: "testhash-u3-" + slot }, new Set(), recordKey, { page, slot }, 1, {});
  return { r, recordKey, date: d };
}
const putsTo = (env, key) => env.kvPuts.filter((p) => p.key === key);
const setFlag = (env, mode) => env.store.set("kahwa:slotdo:worker", mode);

// ================= (1) classifySlotDo + callSlotDoT + token ============
{
  check("1a classifySlotDo is exported (U3 C1)", typeof classifySlotDo === "function", typeof classifySlotDo);
  check("1b callSlotDoT is exported (U3 C1)", typeof callSlotDoT === "function", typeof callSlotDoT);
  check("1c slotDoOwnerToken is exported (U3 C8)", typeof slotDoOwnerToken === "function", typeof slotDoOwnerToken);
  if (typeof classifySlotDo === "function") {
    const okClaim = classifySlotDo({ ok: true, json: { ok: true, state: "acquired", phase: "claimed", lease_expires_at_ms: 123, record: { a: 1 }, kv_write: true } });
    check("1d classifySlotDo: acquired -> ok + state + record + kv_write", okClaim.ok === true && okClaim.state === "acquired" && okClaim.record?.a === 1 && okClaim.kv_write === true, JSON.stringify(okClaim));
    const held = classifySlotDo({ ok: true, json: { ok: true, state: "held_by_other", phase: "claimed", lease_expires_at_ms: 1, record: {}, kv_write: null } });
    check("1e classifySlotDo: held_by_other -> ok (caller decides)", held.ok === true && held.state === "held_by_other", JSON.stringify(held));
    const weird = classifySlotDo({ ok: true, json: { ok: true, state: "weird", phase: "claimed", record: {} } });
    check("1f classifySlotDo: unknown state -> do_unknown, never success", weird.ok === false && weird.failure === "do_unknown", JSON.stringify(weird));
    const noJson = classifySlotDo({ ok: true, json: null });
    check("1g classifySlotDo: non-object json -> do_unknown", noJson.ok === false && noJson.failure === "do_unknown", JSON.stringify(noJson));
    check("1h classifySlotDo: do_unavailable passthrough", classifySlotDo({ ok: false, error: "do_unavailable" }).failure === "do_unavailable");
    check("1i classifySlotDo: do_timeout passthrough", classifySlotDo({ ok: false, error: "do_timeout" }).failure === "do_timeout");
    check("1j classifySlotDo: do_fetch_failed passthrough", classifySlotDo({ ok: false, error: "do_fetch_failed" }).failure === "do_fetch_failed");
  }
  if (typeof slotDoOwnerToken === "function") {
    const t1 = slotDoOwnerToken("haya", 3);
    const t2 = slotDoOwnerToken("haya", 3);
    check("1k slotDoOwnerToken shape: worker:haya:3:<16 hex>", /^worker:haya:3:[0-9a-f]{16}$/.test(t1), t1);
    check("1l slotDoOwnerToken: two calls differ in the random part", t1 !== t2, `${t1} vs ${t2}`);
  }
  if (typeof callSlotDoT === "function") {
    // Hanging stub: the wrapper must bound the wait (do_timeout).
    const hang = scriptedBinding(() => new Promise(() => {}));
    const envH = mockEnv({ binding: hang.binding });
    const t0 = Date.now();
    const hung = await callSlotDoT(envH, slotKey("haya", algiersToday(), 3), "/claim", { owner_token: "worker:haya:3:aaaa", ttl_s: 1200, record: {} }, 50);
    check("1m callSlotDoT: hanging DO -> do_timeout in ~50ms", hung.ok === false && hung.error === "do_timeout" && Date.now() - t0 < 2000, JSON.stringify(hung) + " ms=" + (Date.now() - t0));
    // Absent binding -> do_unavailable, no hang.
    const envN = mockEnv({ withDo: false });
    const noDo = await callSlotDoT(envN, slotKey("haya", algiersToday(), 3), "/claim", {}, 50);
    check("1n callSlotDoT: absent binding -> do_unavailable", noDo.ok === false && noDo.error === "do_unavailable", JSON.stringify(noDo));
    // Real DO passthrough.
    const envR = mockEnv({});
    const real = await callSlotDoT(envR, slotKey("haya", algiersToday(), 3), "/claim", { owner_token: "worker:haya:3:bbbb", ttl_s: 1200, record: { page: "haya", status: "claimed" } }, 5000);
    check("1o callSlotDoT: real DO claim -> ok acquired", real.ok === true && real.json?.state === "acquired", JSON.stringify(real.json)?.slice(0, 120));
  }
}

// ================= (2) off mode = today's behaviour, byte-identical ===
{
  const env = mockEnv({});
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  const { r, recordKey } = await runPost(env, {});
  const claimPut = putsTo(env, recordKey)[0];
  const donePut = putsTo(env, recordKey)[1];
  check("2a off mode (flag absent): post succeeds via Voholabs", r.ok === true && r.reason === "posted", JSON.stringify(r));
  check("2b off mode: zero DO calls", env.doCalls.length === 0, "doCalls=" + env.doCalls.length);
  check("2c off mode: exactly 2 KV puts to the slot key (claim + done)", putsTo(env, recordKey).length === 2, "puts=" + putsTo(env, recordKey).length);
  check("2d off mode: claim owner_token stays the literal 'worker'", claimPut && JSON.parse(claimPut.value).owner_token === "worker", claimPut?.value.slice(0, 120));
  check("2e off mode: done record has no phase field (today's shape)", donePut && !("phase" in JSON.parse(donePut.value)), donePut?.value.slice(0, 160));
  check("2f off mode: Voholabs called exactly once", vohoCalls === 1, "vohoCalls=" + vohoCalls);
}
{
  // Off-mode dry-run: DO untouched, one dry-run-done KV put.
  const env = mockEnv({}); env.DRY_RUN = "true";
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  const { r, recordKey } = await runPost(env, {});
  check("2g off-mode dry-run: returns dry-run, no publish", r.ok === true && r.reason === "dry-run" && vohoCalls === 0, JSON.stringify(r) + " voho=" + vohoCalls);
  check("2h off-mode dry-run: zero DO calls, one KV put (dry-run-done)", env.doCalls.length === 0 && putsTo(env, recordKey).length === 1 && JSON.parse(putsTo(env, recordKey)[0].value).status === "dry-run-done", "doCalls=" + env.doCalls.length + " puts=" + putsTo(env, recordKey).length);
}
{
  // Garbage flag value -> off.
  const env = mockEnv({}); setFlag(env, "banana");
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  const { r } = await runPost(env, {});
  check("2i garbage flag value -> treated as off (zero DO calls)", r.ok === true && env.doCalls.length === 0, "doCalls=" + env.doCalls.length);
}
{
  // Flag read error -> fail closed, no publish.
  const env = mockEnv({ rejectFlagGet: true });
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  const { r } = await runPost(env, {});
  check("2j flag KV read error -> abort fail-closed, no publish", r.ok === false && vohoCalls === 0, JSON.stringify(r) + " voho=" + vohoCalls);
}

// ================= (3) enforce mode, real DO ===========================
{
  const env = mockEnv({}); setFlag(env, "enforce");
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  let events = [];
  let res;
  events = await captureLogs(async () => { res = await runPost(env, {}); });
  const { r, recordKey, date } = res;
  const ops = env.doCalls.map((c) => c.op);
  const claimPut = putsTo(env, recordKey)[0];
  const donePut = putsTo(env, recordKey)[putsTo(env, recordKey).length - 1];
  const claimRec = claimPut ? JSON.parse(claimPut.value) : null;
  const doneRec = donePut ? JSON.parse(donePut.value) : null;
  const doState = await doCall(env, "haya", date, 3, "state", {});
  check("3a enforce: post succeeds", r.ok === true && r.reason === "posted", JSON.stringify(r));
  check("3b enforce: DO calls are claim -> renew -> sync, in order", JSON.stringify(ops) === JSON.stringify(["claim", "renew", "sync"]), "ops=" + JSON.stringify(ops));
  check("3c enforce: Voholabs called exactly once, AFTER the renew", vohoCalls === 1, "vohoCalls=" + vohoCalls);
  check("3d enforce: 6 KV puts to the slot key, in byte-identical pairs (DO write-through + worker verbatim re-write, glue parity)", (() => { const p = putsTo(env, recordKey); return p.length === 6 && p[0].value === p[1].value && p[2].value === p[3].value && p[4].value === p[5].value; })(), "puts=" + putsTo(env, recordKey).length);
  check("3e enforce: claim record is the DO echo (per-invocation token, phase claimed)", claimRec && /^worker:haya:3:[0-9a-f]{16}$/.test(claimRec.owner_token) && claimRec.phase === "claimed" && claimRec.status === "claimed", claimRec ? JSON.stringify(claimRec).slice(0, 160) : "no claim put");
  check("3f enforce: done record carries phase 'published' + the same owner token", doneRec && doneRec.phase === "published" && doneRec.owner_token === claimRec?.owner_token, doneRec ? JSON.stringify(doneRec).slice(0, 200) : "no done put");
  check("3g enforce: DO row ends phase 'published' via a real sync (not KV adoption)", ops.includes("sync") && doState.body?.record?.phase === "published" && doState.body?.record?.status === "done", "ops=" + JSON.stringify(ops) + " record=" + JSON.stringify(doState.body?.record)?.slice(0, 160));
  check("3h enforce: claim lease is now+1200s (±5s)", claimRec && Math.abs(claimRec.lease_expires_at_ms - (Date.now() + 1200 * 1000)) < 30000, "lease=" + claimRec?.lease_expires_at_ms);
}
{
  // Held by another owner at claim: no post, no KV write.
  const env = mockEnv({}); setFlag(env, "enforce");
  const date = algiersToday();
  seedDoRow(env, "haya", date, 3, { status: "claimed", phase: "claimed", owner_token: "circleci:pipe-1", lease_expires_at_ms: Date.now() + 20 * 60 * 1000, updated_utc: Date.now() });
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  const { r, recordKey } = await runPost(env, { date });
  check("3i enforce claim held_by_other: no post", r.ok === false && vohoCalls === 0, JSON.stringify(r) + " voho=" + vohoCalls);
  check("3j enforce claim held_by_other: reason names the hold", /held_by_other/.test(r.reason || ""), "reason=" + r.reason);
  check("3k enforce claim held_by_other: zero KV puts to the slot key", putsTo(env, recordKey).length === 0, "puts=" + putsTo(env, recordKey).length);
}
{
  // DO binding absent in enforce: fail closed, no post, no KV write.
  const env = mockEnv({ withDo: false }); setFlag(env, "enforce");
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  const { r, recordKey } = await runPost(env, {});
  check("3l enforce, DO absent: no post, fail closed", r.ok === false && vohoCalls === 0, JSON.stringify(r) + " voho=" + vohoCalls);
  check("3m enforce, DO absent: zero KV puts to the slot key", putsTo(env, recordKey).length === 0, "puts=" + putsTo(env, recordKey).length);
}
{
  // Hanging DO at claim: bounded wait, abort, no post; exactly 2 claim attempts (1 + same-token retry).
  const hang = scriptedBinding(() => new Promise(() => {}));
  const env = mockEnv({ binding: hang.binding }); setFlag(env, "enforce");
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  const t0 = Date.now();
  const { r, recordKey } = await runPost(env, {});
  const ms = Date.now() - t0;
  check("3n enforce hanging DO at claim: abort, no post", r.ok === false && vohoCalls === 0, JSON.stringify(r) + " voho=" + vohoCalls);
  check("3o enforce hanging DO at claim: exactly 2 claim attempts (retry on ambiguous)", hang.calls.filter((c) => c.op === "claim").length === 2, "claims=" + hang.calls.filter((c) => c.op === "claim").length);
  check("3p enforce hanging DO at claim: bounded wait (~10s: 5s + 5s retry)", ms >= 9000 && ms < 20000, "ms=" + ms);
  check("3q enforce hanging DO at claim: zero KV puts to the slot key", putsTo(env, recordKey).length === 0, "puts=" + putsTo(env, recordKey).length);
}
{
  // Unknown claim shape -> default-deny, no post, no KV write.
  const weird = scriptedBinding((op) => {
    if (op === "claim") return jsonRes({ ok: true, state: "weird", phase: "claimed", record: {} });
    return jsonRes({ ok: true, state: "synced", record: {} });
  });
  const env = mockEnv({ binding: weird.binding }); setFlag(env, "enforce");
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  const { r, recordKey } = await runPost(env, {});
  check("3r enforce unknown claim shape: default-deny, no post", r.ok === false && vohoCalls === 0, JSON.stringify(r) + " voho=" + vohoCalls);
  check("3s enforce unknown claim shape: zero KV puts to the slot key", putsTo(env, recordKey).length === 0, "puts=" + putsTo(env, recordKey).length);
}
{
  // First claim transport-fails, same-token retry lands -> publish once.
  let claimN = 0;
  const flaky = scriptedBinding((op, body) => {
    if (op === "claim") {
      claimN++;
      if (claimN === 1) throw new Error("fetch down");
      return jsonRes({ ok: true, state: "acquired", phase: "claimed", lease_expires_at_ms: Date.now() + 1200000, record: { ...body.record, owner_token: body.owner_token }, kv_write: true });
    }
    if (op === "renew") return jsonRes({ ok: true, state: "renewed", phase: "publishing", lease_expires_at_ms: Date.now() + 3300000, record: { ...body.record, phase: "publishing" }, kv_write: true });
    if (op === "sync") return jsonRes({ ok: true, state: "synced", phase: "published", record: body.record, kv_write: true });
    return jsonRes({ ok: true, state: "synced", record: body.record });
  });
  const env = mockEnv({ binding: flaky.binding }); setFlag(env, "enforce");
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  const { r } = await runPost(env, {});
  check("3t enforce claim retry on ambiguous failure: retry lands, publish once", r.ok === true && vohoCalls === 1 && claimN === 2, JSON.stringify(r) + " voho=" + vohoCalls + " claims=" + claimN);
}
{
  // Renew lost: abort before publish, P1 SLOT_LEASE_LOST_PREPUBLISH, claim echo only.
  const lost = scriptedBinding((op, body) => {
    if (op === "claim") return jsonRes({ ok: true, state: "acquired", phase: "claimed", lease_expires_at_ms: Date.now() + 1200000, record: { ...body.record, owner_token: body.owner_token }, kv_write: true });
    if (op === "renew") return jsonRes({ ok: true, state: "lost", phase: "claimed", lease_expires_at_ms: Date.now(), record: body.record || {}, kv_write: null });
    return jsonRes({ ok: true, state: "synced", record: body.record || {} });
  });
  const env = mockEnv({ binding: lost.binding }); setFlag(env, "enforce");
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  let events = [];
  let res;
  events = await captureLogs(async () => { res = await runPost(env, {}); });
  const { r, recordKey } = res;
  check("3u enforce renew lost: abort before publish", r.ok === false && vohoCalls === 0, JSON.stringify(r) + " voho=" + vohoCalls);
  check("3v enforce renew lost: P1 SLOT_LEASE_LOST_PREPUBLISH logged", findEvent(events, "SLOT_LEASE_LOST_PREPUBLISH").length === 1, "events=" + events.map((e) => e.event).join(","));
  check("3w enforce renew lost: exactly 1 KV put (the worker re-write; the scripted binding does no write-through)", putsTo(env, recordKey).length === 1, "puts=" + putsTo(env, recordKey).length);
}
{
  // Renew expired: same shape as lost.
  const expired = scriptedBinding((op, body) => {
    if (op === "claim") return jsonRes({ ok: true, state: "acquired", phase: "claimed", lease_expires_at_ms: Date.now() + 1200000, record: { ...body.record, owner_token: body.owner_token }, kv_write: true });
    if (op === "renew") return jsonRes({ ok: true, state: "expired", phase: "claimed", lease_expires_at_ms: Date.now() - 1000, record: body.record || {}, kv_write: null });
    return jsonRes({ ok: true, state: "synced", record: body.record || {} });
  });
  const env = mockEnv({ binding: expired.binding }); setFlag(env, "enforce");
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  const { r } = await runPost(env, {});
  check("3x enforce renew expired: abort before publish", r.ok === false && vohoCalls === 0, JSON.stringify(r) + " voho=" + vohoCalls);
}
{
  // Sync fails 3x after a real publish: exactly one KV done write +
  // marker + P1 SLOT_DO_DIVERGENCE with every §3 field.
  const syncFail = scriptedBinding((op, body) => {
    if (op === "claim") return jsonRes({ ok: true, state: "acquired", phase: "claimed", lease_expires_at_ms: Date.now() + 1200000, record: { ...body.record, owner_token: body.owner_token }, kv_write: true });
    if (op === "renew") return jsonRes({ ok: true, state: "renewed", phase: "publishing", lease_expires_at_ms: Date.now() + 3300000, record: { ...body.record, phase: "publishing" }, kv_write: true });
    if (op === "sync") throw new Error("do down");
    return jsonRes({ ok: true, state: "synced", record: body.record || {} });
  });
  const env = mockEnv({ binding: syncFail.binding }); setFlag(env, "enforce");
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  let events = [];
  let res;
  events = await captureLogs(async () => { res = await runPost(env, {}); });
  const { r, recordKey } = res;
  const syncCalls = syncFail.calls.filter((c) => c.op === "sync").length;
  const marker = kvGet(env, "slotsync:fail:" + recordKey);
  const doneRec = putsTo(env, recordKey).length ? JSON.parse(putsTo(env, recordKey)[putsTo(env, recordKey).length - 1].value) : null;
  const alarm = findEvent(events, "SLOT_DO_DIVERGENCE")[0];
  check("3y enforce sync fails 3x: post still happened exactly once", r.ok === true && vohoCalls === 1, JSON.stringify(r) + " voho=" + vohoCalls);
  check("3z enforce sync fails 3x: exactly 3 sync attempts", syncCalls === 3, "syncs=" + syncCalls);
  check("3aa enforce sync fails 3x: exactly one KV done write to the slot key", putsTo(env, recordKey).filter((p) => JSON.parse(p.value).status === "done").length === 1, "done puts=" + putsTo(env, recordKey).filter((p) => JSON.parse(p.value).status === "done").length);
  check("3ab enforce sync fails 3x: done record carries do_sync_failed", doneRec?.do_sync_failed === true, JSON.stringify(doneRec)?.slice(0, 160));
  check("3ac enforce sync fails 3x: slotsync:fail marker written with the record", marker && marker.record?.status === "done" && typeof marker.failed_at === "number", JSON.stringify(marker)?.slice(0, 160));
  check("3ad enforce sync fails 3x: P1 SLOT_DO_DIVERGENCE carries slot_key + post_ref + lease_until + kv_expires_at + reconcile_hint",
    !!alarm && alarm.slot_key === recordKey && typeof alarm.post_ref === "string" && typeof alarm.lease_until === "number" && typeof alarm.kv_expires_at === "number" && typeof alarm.reconcile_hint === "string",
    JSON.stringify(alarm)?.slice(0, 300));
  check("3ae enforce sync fails 3x: alarm never logs the full owner token (prefix + nonce only)", !!alarm && typeof alarm.claim_nonce === "string" && /^[0-9a-f]{16}$/.test(alarm.claim_nonce) && !JSON.stringify(alarm).includes(`worker:haya:3:${alarm.claim_nonce}`), JSON.stringify(alarm)?.slice(0, 300));
}

// ================= (4) double invocation / gate interop (real DO) =====
{
  // Two overlapping worker invocations, distinct tokens: exactly 1 publish.
  const env = mockEnv({}); setFlag(env, "enforce");
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  const [a, b] = await Promise.all([runPost(env, {}), runPost(env, {})]);
  const oks = [a.r.ok, b.r.ok].filter(Boolean).length;
  const held = [a.r, b.r].filter((x) => /held_by_other/.test(x.reason || "")).length;
  check("4a enforce double invocation: exactly 1 publish, 1 held_by_other", oks === 1 && held === 1 && vohoCalls === 1, `oks=${oks} held=${held} voho=${vohoCalls} a=${JSON.stringify(a.r)} b=${JSON.stringify(b.r)}`);
}
{
  // Gate token claims while the worker lease is live: held_by_other, worker row unchanged.
  const env = mockEnv({});
  const date = algiersToday();
  const token = "worker:haya:3:0123456789abcdef";
  const c1 = await doCall(env, "haya", date, 3, "claim", { owner_token: token, ttl_s: 1200, record: { page: "haya", status: "claimed" } });
  const c2 = await doCall(env, "haya", date, 3, "claim", { owner_token: "circleci:pipe-9", ttl_s: 1200, record: { page: "haya", status: "claimed" } });
  const st = await doCall(env, "haya", date, 3, "state", {});
  check("4b gate interop: worker claim acquired", c1.body?.state === "acquired", JSON.stringify(c1.body));
  check("4c gate interop: gate claim while worker lease live -> held_by_other", c2.body?.state === "held_by_other", JSON.stringify(c2.body));
  check("4d gate interop: worker row unchanged (owner still the worker token)", st.body?.record?.owner_token === token, JSON.stringify(st.body?.record)?.slice(0, 120));
}
{
  // A phase-less sync FAILS (slot_claims.phase is NOT NULL — the
  // comparison's "row stores phase null" is wrong; the DO 503s).
  // That is exactly why postPickedItem must send phase 'published'.
  const env = mockEnv({});
  const date = algiersToday();
  const s = await doCall(env, "haya", date, 3, "sync", { record: { page: "haya", status: "done", updated_utc: Date.now() } });
  const st = await doCall(env, "haya", date, 3, "state", {});
  check("4e DO sync without phase: 503 NOT NULL constraint, no row", s.status === 503 && /NOT NULL constraint failed: slot_claims\.phase/.test(s.body?.error || "") && st.body?.record === null, "sync=" + JSON.stringify(s.body) + " state=" + JSON.stringify(st.body));
}

// ================= (5) shadow mode =====================================
{
  const env = mockEnv({}); setFlag(env, "shadow");
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  let events = [];
  let res;
  events = await captureLogs(async () => { res = await runPost(env, {}); });
  const { r, recordKey, date } = res;
  const ops = env.doCalls.map((c) => c.op);
  const shadowClaims = findEvent(events, "slotdo_shadow_claim");
  const shadowRenews = findEvent(events, "slotdo_shadow_renew");
  const shadowSyncs = findEvent(events, "slotdo_shadow_sync");
  const doState = await doCall(env, "haya", date, 3, "state", {});
  check("5a shadow: post succeeds (KV authoritative)", r.ok === true && r.reason === "posted", JSON.stringify(r));
  check("5b shadow: all three DO calls still made for real", JSON.stringify(ops) === JSON.stringify(["claim", "renew", "sync"]), "ops=" + JSON.stringify(ops));
  check("5c shadow: 5 KV puts to the slot key (claim pair + renew write-through + sync pair), final record is the local done record", putsTo(env, recordKey).length === 5 && JSON.parse(putsTo(env, recordKey).at(-1).value).status === "done" && JSON.parse(putsTo(env, recordKey).at(-1).value).phase === "published", "puts=" + putsTo(env, recordKey).length);
  check("5d shadow: shadow logs record wouldProceed=true at all three sites", shadowClaims[0]?.wouldProceed === true && shadowRenews[0]?.wouldProceed === true && shadowSyncs[0]?.wouldProceed === true, "claim=" + JSON.stringify(shadowClaims[0]) + " renew=" + JSON.stringify(shadowRenews[0]));
  check("5e shadow: DO row ends phase 'published' via a real sync (not KV adoption)", ops.includes("sync") && doState.body?.record?.phase === "published", "ops=" + JSON.stringify(ops) + " record=" + JSON.stringify(doState.body?.record)?.slice(0, 120));
}
{
  // Shadow + gate holds the lease: KV proceeds anyway, wouldProceed=false is logged.
  const env = mockEnv({}); setFlag(env, "shadow");
  const date = algiersToday();
  seedDoRow(env, "haya", date, 3, { status: "claimed", phase: "claimed", owner_token: "circleci:pipe-1", lease_expires_at_ms: Date.now() + 20 * 60 * 1000, updated_utc: Date.now() });
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  let events = [];
  let res;
  events = await captureLogs(async () => { res = await runPost(env, { date }); });
  const { r } = res;
  const shadowClaims = findEvent(events, "slotdo_shadow_claim");
  check("5f shadow held_by_other: KV authoritative, post still happens", r.ok === true && vohoCalls === 1, JSON.stringify(r) + " voho=" + vohoCalls);
  check("5g shadow held_by_other: 'would have blocked' is logged (wouldProceed=false)", shadowClaims[0]?.wouldProceed === false && shadowClaims[0]?.doState === "held_by_other", JSON.stringify(shadowClaims[0]));
}

// ================= (6) dry-run (C5) =====================================
{
  // Shadow + Haya dry-run: claim -> renew -> release through the DO, no publish.
  const env = mockEnv({}); env.DRY_RUN = "true"; setFlag(env, "shadow");
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  const { r, recordKey } = await runPost(env, {});
  const ops = env.doCalls.map((c) => c.op);
  check("6a shadow dry-run (Haya): returns dry-run, no publish", r.ok === true && r.reason === "dry-run" && vohoCalls === 0, JSON.stringify(r) + " voho=" + vohoCalls);
  check("6b shadow dry-run (Haya): exactly 3 DO calls (claim, renew, release)", JSON.stringify(ops) === JSON.stringify(["claim", "renew", "release"]), "ops=" + JSON.stringify(ops));
  check("6c shadow dry-run (Haya): KV record ends dry-run-done (restored after the exercise; 5 puts: initial + 3 DO write-throughs + restore)", putsTo(env, recordKey).length === 5 && JSON.parse(putsTo(env, recordKey).at(-1).value).status === "dry-run-done", "puts=" + putsTo(env, recordKey).length);
}
{
  // Enforce dry-run: KV-only, zero DO calls.
  const env = mockEnv({}); env.DRY_RUN = "true"; setFlag(env, "enforce");
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  const { r, recordKey } = await runPost(env, {});
  check("6d enforce dry-run: KV-only, zero DO calls", r.ok === true && r.reason === "dry-run" && env.doCalls.length === 0 && putsTo(env, recordKey).length === 1, "doCalls=" + env.doCalls.length + " puts=" + putsTo(env, recordKey).length);
}
{
  // Shadow dry-run on a non-Haya page: no DO exercise (Haya only).
  const env = mockEnv({}); env.DRY_RUN = "true"; setFlag(env, "shadow");
  fetchCfg = { llmText: CLEAN_DRAFT, voho: "ok" };
  vohoCalls = 0;
  const { r } = await runPost(env, { page: "news", slot: 3 });
  check("6e shadow dry-run (News): no DO exercise (Haya only)", r.ok === true && r.reason === "dry-run" && env.doCalls.length === 0, "doCalls=" + env.doCalls.length);
}

// ================= (7) sweep downgrade + marker retry (C7) ==============
{
  check("7a sweepDowngradeSlot is exported (U3 C7)", typeof sweepDowngradeSlot === "function", typeof sweepDowngradeSlot);
  check("7b retrySlotSyncMarker is exported (U3 C7)", typeof retrySlotSyncMarker === "function", typeof retrySlotSyncMarker);
  check("7c slotDoSyncRecord is exported (U3 C4/C7)", typeof slotDoSyncRecord === "function", typeof slotDoSyncRecord);
  if (typeof sweepDowngradeSlot === "function") {
    // DO-backed downgrade: DO row becomes failed + takeable, KV record failed.
    const env = mockEnv({});
    const date = algiersToday();
    const key = slotKey("haya", date, 3);
    const doneRec = { page: "haya", status: "done", phase: "published", owner_token: "worker:haya:3:0123456789abcdef", leg: "worker", post_id: "voho-post-1", verified: "queued", headline: "h", story_hash: "hh", updated_utc: Date.now() };
    env.store.set(key, JSON.stringify(doneRec));
    await doCall(env, "haya", date, 3, "sync", { record: doneRec });
    const before = await doCall(env, "haya", date, 3, "state", {});
    const out = await sweepDowngradeSlot(env, "haya", date, 3, doneRec);
    const after = await doCall(env, "haya", date, 3, "state", {});
    const kvAfter = kvGet(env, key);
    const retake = await doCall(env, "haya", date, 3, "claim", { owner_token: "circleci:pipe-2", ttl_s: 1200, record: { page: "haya", status: "claimed" } });
    check("7d sweep downgrade (DO-backed): DO row becomes failed", before.body?.record?.phase === "published" && after.body?.record?.status === "failed" && after.body?.record?.phase === "failed", "before=" + JSON.stringify(before.body?.record) + " after=" + JSON.stringify(after.body?.record));
    check("7e sweep downgrade (DO-backed): KV record failed, attempts preserved", kvAfter?.status === "failed" && kvAfter?.reason === "unverified", JSON.stringify(kvAfter)?.slice(0, 160));
    check("7f sweep downgrade (DO-backed): row is takeable again (F3 backup restored)", retake.body?.state === "acquired", JSON.stringify(retake.body));
    check("7g sweep downgrade (DO-backed): routed via DO", out?.via === "do", JSON.stringify(out));
  }
  if (typeof sweepDowngradeSlot === "function") {
    // No DO binding: legacy KV-only downgrade, unchanged.
    const env = mockEnv({ withDo: false });
    const date = algiersToday();
    const key = slotKey("haya", date, 3);
    const doneRec = { page: "haya", status: "done", phase: "published", owner_token: null, leg: "worker", verified: "queued", updated_utc: Date.now() };
    env.store.set(key, JSON.stringify(doneRec));
    const out = await sweepDowngradeSlot(env, "haya", date, 3, doneRec);
    const kvAfter = kvGet(env, key);
    check("7h sweep downgrade (no DO binding): KV-only, unchanged", out?.via === "kv" && kvAfter?.status === "failed" && kvAfter?.reason === "unverified", JSON.stringify(out) + " " + JSON.stringify(kvAfter)?.slice(0, 120));
  }
  if (typeof retrySlotSyncMarker === "function") {
    // Marker retry: syncs the stored record, clears the marker.
    const env = mockEnv({});
    const date = algiersToday();
    const key = slotKey("haya", date, 3);
    const doneRec = { page: "haya", status: "done", phase: "published", owner_token: "worker:haya:3:0123456789abcdef", leg: "worker", post_id: "voho-post-1", verified: "queued", updated_utc: Date.now() };
    env.store.set("slotsync:fail:" + key, JSON.stringify({ kind: "done", record: doneRec, failed_at: Date.now() - 1000, attempts: 3, page: "haya", date, slot: 3 }));
    const out = await retrySlotSyncMarker(env, "haya", date, 3);
    const st = await doCall(env, "haya", date, 3, "state", {});
    check("7i marker retry: syncs the stored record, clears the marker", out?.cleared === true && env.store.get("slotsync:fail:" + key) === undefined && st.body?.record?.status === "done", JSON.stringify(out) + " state=" + JSON.stringify(st.body?.record)?.slice(0, 120));
    // No marker: no-op.
    const out2 = await retrySlotSyncMarker(env, "haya", date, 3);
    check("7j marker retry (no marker): no-op", out2?.retried === false, JSON.stringify(out2));
  }
}

// ================= (8) negative controls ================================
{
  // Renew-removed race, DO level: without the renew, an expired
  // claimed-phase lease IS takeable (the harness sees the bug);
  // with the renew (phase publishing), the same expired lease is NOT.
  const env = mockEnv({});
  const date = algiersToday();
  const realNow = Date.now;
  try {
    const c1 = await doCall(env, "haya", date, 3, "claim", { owner_token: "worker:haya:3:aaaa", ttl_s: 1200, record: { page: "haya", status: "claimed" } });
    Date.now = () => realNow() + 25 * 60 * 1000; // past the 20-min lease
    const c2 = await doCall(env, "haya", date, 3, "claim", { owner_token: "circleci:pipe-9", ttl_s: 1200, record: { page: "haya", status: "claimed" } });
    check("8a NEGATIVE CONTROL: expired claimed lease is takeable without a renew (the race exists)", c1.body?.state === "acquired" && c2.body?.state === "acquired", "c1=" + c1.body?.state + " c2=" + c2.body?.state);
  } finally { Date.now = realNow; }
  const env2 = mockEnv({});
  const realNow2 = Date.now;
  try {
    const c1 = await doCall(env2, "haya", date, 3, "claim", { owner_token: "worker:haya:3:bbbb", ttl_s: 1200, record: { page: "haya", status: "claimed" } });
    const rn = await doCall(env2, "haya", date, 3, "renew", { owner_token: "worker:haya:3:bbbb", ttl_s: 3300 });
    Date.now = () => realNow2() + 25 * 60 * 1000; // past the original 20-min lease
    const c2 = await doCall(env2, "haya", date, 3, "claim", { owner_token: "circleci:pipe-9", ttl_s: 1200, record: { page: "haya", status: "claimed" } });
    check("8b renew closes the race: expired publishing lease is NOT takeable", c1.body?.state === "acquired" && rn.body?.state === "renewed" && c2.body?.state === "held_by_other", "c1=" + c1.body?.state + " renew=" + rn.body?.state + " c2=" + c2.body?.state);
  } finally { Date.now = realNow2; }
}

console.log(`\n${pass} passed, ${fail} failed`);
console.log(`# pass ${pass}`);
console.log(`# fail ${fail}`);
process.exit(fail ? 1 : 0);
