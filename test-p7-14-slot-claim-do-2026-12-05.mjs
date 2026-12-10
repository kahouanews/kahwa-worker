// test-p7-14-slot-claim-do-2026-12-05.mjs — P7-14 Worker side:
// the SlotClaimDO atomic claim store + the contract's /mark-done
// claim/release shapes, POST /slot-renew, /slot-state lease fields,
// and the lease rule in runSlot step 3 / /slot-check / sweep / /health.
// The DO's ctx.storage.sql is backed by node:sqlite (DatabaseSync)
// — the same synchronous exec + toArray cursor surface the real
// runtime exposes — so the CAS, the renewal fencing and the legacy
// adoption are exercised for real, not stubbed.
// Run: node test-p7-14-slot-claim-do-2026-12-05.mjs (exit 0 = all pass)
import { DatabaseSync } from "node:sqlite";
import worker, { SlotClaimDO } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const GLUE_KEY = "test-glue-key";
const DATE = "2026-12-05";
const slotKey = (page, date, slot) => `slot:${page}:${date}:${slot}`;
const algiersToday = () => {
  const now = new Date();
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Algiers", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
};
const algiersYesterday = () => {
  const d = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Algiers", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
};

// --- node:sqlite-backed mock of ctx.storage.sql -------------------------
// exec() mirrors the real SqlStorage cursor surface used by the DO:
// synchronous, bound params, .toArray(). Non-reader statements return
// [] from .all() (probed on this Node build), so one code path serves.
function mockSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...params) {
      const rows = db.prepare(query).all(...params);
      return {
        toArray: () => rows,
        [Symbol.iterator]: function* () { yield* rows; },
      };
    },
  };
}
function mockDoCtx() {
  return { storage: { sql: mockSql() }, blockConcurrencyWhile(fn) { fn(); } };
}
// One SlotClaimDO instance per slot key, like idFromName routing.
function mockDoBinding(env) {
  const instances = new Map();
  return {
    idFromName(key) { return key; },
    get(id) {
      if (!instances.has(id)) instances.set(id, new SlotClaimDO(mockDoCtx(), env));
      return { fetch: (req) => instances.get(id).fetch(req) };
    },
    _instances: instances,
  };
}

function mockEnv({ withDo = true, rejectGet = false, rejectPut = false } = {}) {
  const store = new Map();
  const env = {
    store,
    KAHWA_GLUE_TRIGGER_KEY: GLUE_KEY,
    PUBLISHING_ENABLED: "false",
    DRY_RUN: "true",
    WORKER_ENABLED: "true",
    NEWS_POST_ENABLED: "false",
    SPORTS_POST_ENABLED: "false",
    HAYA_POST_ENABLED: "true",
    KAHWA_STATE: {
      async get(key, type) {
        if (rejectGet) throw new Error("kv down");
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) {
        if (rejectPut) throw new Error("kv put down");
        store.set(key, String(value));
      },
      async delete(key) { store.delete(key); },
    },
  };
  if (withDo) env.SLOT_CLAIM_DO = mockDoBinding(env);
  return env;
}

const waitUntilCalls = [];
const ctx = { waitUntil(p) { waitUntilCalls.push(p); if (p && typeof p.catch === "function") p.catch(() => {}); } };

async function call(env, path, opts = {}) {
  const req = new Request(`https://worker.test${path}`, {
    method: opts.method || "GET",
    headers: { Authorization: `Bearer ${GLUE_KEY}`, ...(opts.headers || {}) },
    body: opts.body,
  });
  const res = await worker.fetch(req, env, ctx);
  return { status: res.status, body: await res.json().catch(() => null) };
}
const kvGet = (env, page, date, slot) => {
  const v = env.store.get(slotKey(page, date, slot));
  return v ? JSON.parse(v) : null;
};
// Direct DO call (bypasses the Worker) — for unit-testing the CAS.
async function doCall(env, page, date, slot, op, body) {
  const stub = env.SLOT_CLAIM_DO.get(env.SLOT_CLAIM_DO.idFromName(slotKey(page, date, slot)));
  const res = await stub.fetch(new Request(`https://slot-claim-do.internal/${op}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: slotKey(page, date, slot), ...body }),
  }));
  return { status: res.status, body: await res.json().catch(() => null) };
}
// Seed one DO row directly (expired leases, publishing/published rows).
function seedDoRow(env, page, date, slot, record) {
  const inst = env.SLOT_CLAIM_DO._instances.get(slotKey(page, date, slot))
    || (() => { const s = env.SLOT_CLAIM_DO.get(env.SLOT_CLAIM_DO.idFromName(slotKey(page, date, slot))); return env.SLOT_CLAIM_DO._instances.get(slotKey(page, date, slot)); })();
  inst.ctx.storage.sql.exec(
    "INSERT INTO slot_claims (key, status, phase, owner_token, lease_expires_at_ms, updated_utc, data) VALUES (?, ?, ?, ?, ?, ?, ?)",
    slotKey(page, date, slot), record.status, record.phase || null, record.owner_token || null,
    record.lease_expires_at_ms ?? 0, record.updated_utc ?? Date.now(), JSON.stringify(record),
  );
}

const OWNER_A = "pipe-1:workflow-1:aaaaaaaaaaaaaaaa";
const OWNER_B = "pipe-2:workflow-2:bbbbbbbbbbbbbbbb";

// ============ DO unit: claim ============================================
{
  const env = mockEnv();
  const r = await doCall(env, "haya", DATE, 3, "claim", { owner_token: OWNER_A, ttl_s: 1200, record: { page: "haya", status: "claimed" } });
  check("DO claim free slot -> acquired", r.status === 200 && r.body?.state === "acquired", JSON.stringify(r.body));
  check("DO claim lease = now+1200s", Math.abs((r.body?.lease_expires_at_ms || 0) - (Date.now() + 1200 * 1000)) < 5000, String(r.body?.lease_expires_at_ms));
  check("DO claim phase claimed + owner echoed", r.body?.phase === "claimed" && r.body?.record?.owner_token === OWNER_A, JSON.stringify(r.body));
  check("DO claim writes through to KV", kvGet(env, "haya", DATE, 3)?.status === "claimed" && kvGet(env, "haya", DATE, 3)?.owner_token === OWNER_A, JSON.stringify(kvGet(env, "haya", DATE, 3)));
  const r2 = await doCall(env, "haya", DATE, 3, "claim", { owner_token: OWNER_A, ttl_s: 1200, record: { page: "haya", status: "claimed" } });
  check("DO same-owner re-claim -> already_yours", r2.body?.state === "already_yours" && (r2.body?.lease_expires_at_ms || 0) >= (r.body?.lease_expires_at_ms || 0), JSON.stringify(r2.body));
  const r3 = await doCall(env, "haya", DATE, 3, "claim", { owner_token: OWNER_B, ttl_s: 1200, record: { page: "haya", status: "claimed" } });
  check("DO other-owner claim on live lease -> held_by_other", r3.body?.state === "held_by_other" && r3.body?.phase === "claimed", JSON.stringify(r3.body));
}
// ============ DO unit: 100 concurrent claims, exactly one winner =======
{
  const env = mockEnv();
  const results = await Promise.all(Array.from({ length: 100 }, (_, i) =>
    doCall(env, "news", DATE, 5, "claim", { owner_token: `pipe-${i}:wf-${i}:${String(i).padStart(16, "0")}`, ttl_s: 1200, record: { page: "news", status: "claimed" } })));
  const acquired = results.filter((r) => r.body?.state === "acquired");
  const held = results.filter((r) => r.body?.state === "held_by_other");
  check("DO 100 concurrent claims -> exactly 1 acquired", acquired.length === 1, `acquired=${acquired.length}`);
  check("DO 100 concurrent claims -> 99 held_by_other", held.length === 99, `held=${held.length}`);
}
// ============ DO unit: stale takeover, publishing/published never ======
{
  const env = mockEnv();
  seedDoRow(env, "sports", DATE, 2, { status: "claimed", phase: "claimed", owner_token: OWNER_A, lease_expires_at_ms: Date.now() - 1000, updated_utc: Date.now() - 21 * 60 * 1000, page: "sports" });
  const r = await doCall(env, "sports", DATE, 2, "claim", { owner_token: OWNER_B, ttl_s: 1200, record: { page: "sports", status: "claimed" } });
  check("DO stale lease takeover -> acquired", r.body?.state === "acquired", JSON.stringify(r.body));
  check("DO stale takeover names superseded_owner", r.body?.superseded_owner === OWNER_A, JSON.stringify(r.body));
}
{
  const env = mockEnv();
  seedDoRow(env, "sports", DATE, 2, { status: "claimed", phase: "publishing", owner_token: OWNER_A, lease_expires_at_ms: Date.now() - 1000, updated_utc: Date.now() - 60 * 60 * 1000, page: "sports" });
  const r = await doCall(env, "sports", DATE, 2, "claim", { owner_token: OWNER_B, ttl_s: 1200, record: { page: "sports", status: "claimed" } });
  check("DO publishing never taken over, even with expired lease", r.body?.state === "held_by_other" && r.body?.phase === "publishing", JSON.stringify(r.body));
}
{
  const env = mockEnv();
  seedDoRow(env, "sports", DATE, 2, { status: "done", phase: "published", owner_token: OWNER_A, lease_expires_at_ms: Date.now() - 1000, updated_utc: Date.now() - 60 * 60 * 1000, page: "sports" });
  const r = await doCall(env, "sports", DATE, 2, "claim", { owner_token: OWNER_B, ttl_s: 1200, record: { page: "sports", status: "claimed" } });
  check("DO published never taken over", r.body?.state === "held_by_other" && r.body?.phase === "published", JSON.stringify(r.body));
}
// ============ DO unit: renew ============================================
{
  const env = mockEnv();
  await doCall(env, "haya", DATE, 4, "claim", { owner_token: OWNER_A, ttl_s: 1200, record: { page: "haya", status: "claimed" } });
  const wrong = await doCall(env, "haya", DATE, 4, "renew", { owner_token: OWNER_B, ttl_s: 3300 });
  check("DO renew wrong owner -> refused: held-by-other (Q-046: was lost)", wrong.body?.state === "refused" && wrong.body?.reason === "held-by-other", JSON.stringify(wrong.body));
  const ok = await doCall(env, "haya", DATE, 4, "renew", { owner_token: OWNER_A, ttl_s: 3300 });
  check("DO renew right owner -> renewed", ok.body?.state === "renewed", JSON.stringify(ok.body));
  check("DO renew flips phase to publishing", ok.body?.phase === "publishing", JSON.stringify(ok.body));
  check("DO renew lease = now+3300s", Math.abs((ok.body?.lease_expires_at_ms || 0) - (Date.now() + 3300 * 1000)) < 5000, String(ok.body?.lease_expires_at_ms));
  const again = await doCall(env, "haya", DATE, 4, "renew", { owner_token: OWNER_A, ttl_s: 3300 });
  check("DO second renewal (same owner) -> renewed, lease NOT extended (Q-046: was refused/already-renewed)", again.body?.state === "renewed" && again.body?.reason === "already-renewed" && again.body?.lease_expires_at_ms === ok.body?.lease_expires_at_ms, JSON.stringify(again.body));
  const recl = await doCall(env, "haya", DATE, 4, "claim", { owner_token: OWNER_A, ttl_s: 1200, record: { page: "haya", status: "claimed" } });
  check("DO re-claim on publishing record -> held (no phase regress)", recl.body?.state === "held_by_other" && recl.body?.phase === "publishing", JSON.stringify(recl.body));
}
{
  const env = mockEnv();
  const none = await doCall(env, "haya", DATE, 6, "renew", { owner_token: OWNER_A, ttl_s: 3300 });
  check("DO renew with no claim -> expired", none.body?.state === "expired", JSON.stringify(none.body));
  seedDoRow(env, "haya", DATE, 7, { status: "claimed", phase: "claimed", owner_token: OWNER_A, lease_expires_at_ms: Date.now() - 1000, updated_utc: Date.now() - 21 * 60 * 1000, page: "haya" });
  const stale = await doCall(env, "haya", DATE, 7, "renew", { owner_token: OWNER_A, ttl_s: 3300 });
  check("DO renew expired lease -> expired", stale.body?.state === "expired", JSON.stringify(stale.body));
}
// ============ DO unit: release + legacy adoption ========================
{
  const env = mockEnv();
  await doCall(env, "haya", DATE, 3, "claim", { owner_token: OWNER_A, ttl_s: 1200, record: { page: "haya", status: "claimed" } });
  const wrong = await doCall(env, "haya", DATE, 3, "release", { owner_token: OWNER_B, status: "failed" });
  check("DO release wrong owner -> not_owner, record kept", wrong.body?.state === "not_owner" && kvGet(env, "haya", DATE, 3)?.status === "claimed", JSON.stringify(wrong.body));
  const ok = await doCall(env, "haya", DATE, 3, "release", { owner_token: OWNER_A, status: "failed" });
  check("DO release right owner -> failed", ok.body?.state === "failed" && ok.body?.phase === "failed", JSON.stringify(ok.body));
  const reclaim = await doCall(env, "haya", DATE, 3, "claim", { owner_token: OWNER_B, ttl_s: 1200, record: { page: "haya", status: "claimed" } });
  check("DO claim over released -> acquired", reclaim.body?.state === "acquired", JSON.stringify(reclaim.body));
}
{
  const env = mockEnv();
  // Legacy KV claim, no DO row: live lease (updated 5 min ago).
  env.store.set(slotKey("news", DATE, 2), JSON.stringify({ page: "news", status: "claimed", leg: "worker", owner_token: "worker", updated_utc: Date.now() - 5 * 60 * 1000 }));
  const held = await doCall(env, "news", DATE, 2, "claim", { owner_token: OWNER_B, ttl_s: 1200, record: { page: "news", status: "claimed" } });
  check("DO adopts live legacy KV claim -> held_by_other", held.body?.state === "held_by_other", JSON.stringify(held.body));
  // Legacy KV claim, stale (updated 20 min ago, no lease fields).
  env.store.set(slotKey("news", DATE, 3), JSON.stringify({ page: "news", status: "claimed", leg: "worker", owner_token: "worker", updated_utc: Date.now() - 20 * 60 * 1000 }));
  const taken = await doCall(env, "news", DATE, 3, "claim", { owner_token: OWNER_B, ttl_s: 1200, record: { page: "news", status: "claimed" } });
  check("DO adopts stale legacy KV claim -> acquired", taken.body?.state === "acquired", JSON.stringify(taken.body));
  check("DO stale legacy takeover names worker as superseded", taken.body?.superseded_owner === "worker", JSON.stringify(taken.body));
  // Legacy KV done record: adopted, claim refused as published.
  env.store.set(slotKey("news", DATE, 4), JSON.stringify({ page: "news", status: "done", leg: "circleci", updated_utc: Date.now() - 60 * 60 * 1000 }));
  const doneClaim = await doCall(env, "news", DATE, 4, "claim", { owner_token: OWNER_B, ttl_s: 1200, record: { page: "news", status: "claimed" } });
  check("DO adopts legacy done record -> held, phase published", doneClaim.body?.state === "held_by_other" && doneClaim.body?.phase === "published", JSON.stringify(doneClaim.body));
}
// ============ Worker: /mark-done claim (contract + legacy shapes) =======
{
  const env = mockEnv();
  // Current run_haya.py shape: token-less claim, reads `recorded`.
  const r = await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", leg: "circleci", status: "claimed" }) });
  check("mark-done token-less claim -> 200 recorded:true", r.status === 200 && r.body?.recorded === true, JSON.stringify(r.body));
  check("mark-done claim answers contract shape too", r.body?.state === "acquired" && r.body?.phase === "claimed" && typeof r.body?.lease_expires_at_ms === "number" && typeof r.body?.now_ms === "number" && r.body?.key === slotKey("haya", DATE, 3), JSON.stringify(r.body));
  check("mark-done claim record carries lease fields in KV", kvGet(env, "haya", DATE, 3)?.phase === "claimed" && typeof kvGet(env, "haya", DATE, 3)?.lease_expires_at_ms === "number" && kvGet(env, "haya", DATE, 3)?.owner_token === "circleci", JSON.stringify(kvGet(env, "haya", DATE, 3)));
  // A second pipeline's claim on the live lease: 200 recorded:false.
  const r2 = await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", leg: "circleci", status: "claimed", owner_token: OWNER_B, pipeline_id: "pipe-2" }) });
  check("mark-done claim held -> 200 recorded:false + held_by_other", r2.status === 200 && r2.body?.recorded === false && r2.body?.state === "held_by_other", JSON.stringify(r2.body));
  // Same pipeline re-claims (lost-response retry) -> already_yours.
  const r3 = await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", leg: "circleci", status: "claimed", owner_token: "circleci" }) });
  check("mark-done same-owner re-claim -> already_yours, recorded:true", r3.body?.state === "already_yours" && r3.body?.recorded === true, JSON.stringify(r3.body));
}
{
  const env = mockEnv();
  // Claim over a done slot: guard refusal in the contract shape.
  env.store.set(slotKey("news", DATE, 2), JSON.stringify({ page: "news", status: "done", leg: "circleci", phase: "published", updated_utc: Date.now() }));
  const r = await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 2, page: "news", status: "claimed", owner_token: OWNER_A }) });
  check("mark-done claim over done -> held_by_other + phase published", r.status === 200 && r.body?.recorded === false && r.body?.state === "held_by_other" && r.body?.phase === "published", JSON.stringify(r.body));
}
{
  const env = mockEnv();
  // Legacy path (no DO binding): byte-identical to today.
  const envNoDo = mockEnv({ withDo: false });
  const r = await call(envNoDo, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", status: "claimed" }) });
  check("mark-done claim without DO binding -> legacy {recorded,key}", r.status === 200 && r.body?.recorded === true && r.body?.key === slotKey("haya", DATE, 3) && r.body?.state === undefined, JSON.stringify(r.body));
  void env;
}
// ============ Worker: /mark-done release (owner fencing) ================
{
  const env = mockEnv();
  await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", status: "claimed", owner_token: OWNER_A, pipeline_id: "pipe-1" }) });
  const wrong = await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", status: "done", owner_token: OWNER_B, post_id: "123" }) });
  check("mark-done done with wrong owner -> not_owner, KV kept", wrong.body?.state === "not_owner" && wrong.body?.recorded === false && kvGet(env, "haya", DATE, 3)?.status === "claimed", JSON.stringify(wrong.body));
  const right = await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", status: "done", owner_token: OWNER_A, post_id: "123" }) });
  check("mark-done done with right owner -> recorded, phase published", right.body?.recorded === true && kvGet(env, "haya", DATE, 3)?.status === "done" && kvGet(env, "haya", DATE, 3)?.phase === "published", JSON.stringify(right.body));
  const st = await call(env, `/slot-state?date=${DATE}&slot=3&page=haya`);
  check("slot-state after done shows published (DO authoritative)", st.body?.status === "done" && st.body?.phase === "published", JSON.stringify(st.body));
  // A failed release frees the slot for a new claim.
  const env2 = mockEnv();
  await call(env2, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", status: "claimed", owner_token: OWNER_A }) });
  await call(env2, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", status: "failed", owner_token: OWNER_A }) });
  check("mark-done failed -> phase failed in KV", kvGet(env2, "haya", DATE, 3)?.phase === "failed", JSON.stringify(kvGet(env2, "haya", DATE, 3)));
  const reclaim = await call(env2, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", status: "claimed", owner_token: OWNER_B }) });
  check("mark-done claim over failed -> acquired", reclaim.body?.state === "acquired" && reclaim.body?.recorded === true, JSON.stringify(reclaim.body));
}
// ============ Worker: POST /slot-renew ===================================
{
  const env = mockEnv();
  await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 4, page: "haya", status: "claimed", owner_token: OWNER_A, pipeline_id: "pipe-1" }) });
  const wrong = await call(env, "/slot-renew", { method: "POST", body: JSON.stringify({ date: DATE, slot: 4, page: "haya", owner_token: OWNER_B }) });
  check("slot-renew wrong owner -> 200 refused: held-by-other (Q-046: was lost)", wrong.status === 200 && wrong.body?.state === "refused" && wrong.body?.reason === "held-by-other", JSON.stringify(wrong.body));
  const noOwner = await call(env, "/slot-renew", { method: "POST", body: JSON.stringify({ date: DATE, slot: 4, page: "haya" }) });
  check("slot-renew missing owner_token -> 400", noOwner.status === 400, JSON.stringify(noOwner.body));
  const ok = await call(env, "/slot-renew", { method: "POST", body: JSON.stringify({ date: DATE, slot: 4, page: "haya", owner_token: OWNER_A, ttl_s: 3300 }) });
  check("slot-renew right owner -> renewed", ok.status === 200 && ok.body?.state === "renewed", JSON.stringify(ok.body));
  check("slot-renew response carries all contract fields", ok.body?.phase === "publishing" && typeof ok.body?.lease_expires_at_ms === "number" && typeof ok.body?.now_ms === "number" && ok.body?.owner_token === OWNER_A, JSON.stringify(ok.body));
  check("slot-renew lease = now+3300s", Math.abs((ok.body?.lease_expires_at_ms || 0) - (Date.now() + 3300 * 1000)) < 5000, String(ok.body?.lease_expires_at_ms));
  check("slot-renew wrote publishing to KV", kvGet(env, "haya", DATE, 4)?.phase === "publishing", JSON.stringify(kvGet(env, "haya", DATE, 4)));
  const again = await call(env, "/slot-renew", { method: "POST", body: JSON.stringify({ date: DATE, slot: 4, page: "haya", owner_token: OWNER_A }) });
  check("slot-renew second time (same owner) -> renewed, lease NOT extended (Q-046: was refused/already-renewed)", again.body?.state === "renewed" && again.body?.reason === "already-renewed" && again.body?.lease_expires_at_ms === ok.body?.lease_expires_at_ms, JSON.stringify(again.body));
  const envNoDo = mockEnv({ withDo: false });
  const noDo = await call(envNoDo, "/slot-renew", { method: "POST", body: JSON.stringify({ date: DATE, slot: 4, page: "haya", owner_token: OWNER_A }) });
  check("slot-renew without DO binding -> 503 fail closed", noDo.status === 503, JSON.stringify(noDo.body));
}
// ============ Worker: /slot-state contract fields ========================
{
  const env = mockEnv();
  const missing = await call(env, `/slot-state?date=${DATE}&slot=3&page=haya`);
  check("slot-state missing -> status missing + nulls + now_ms", missing.body?.status === "missing" && missing.body?.phase === null && missing.body?.owner_token === null && missing.body?.lease_expires_at_ms === null && typeof missing.body?.now_ms === "number", JSON.stringify(missing.body));
  await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", status: "claimed", owner_token: OWNER_A }) });
  const st = await call(env, `/slot-state?date=${DATE}&slot=3&page=haya`);
  check("slot-state claimed carries contract fields", st.body?.status === "claimed" && st.body?.phase === "claimed" && st.body?.owner_token === OWNER_A && typeof st.body?.lease_expires_at_ms === "number" && typeof st.body?.now_ms === "number" && st.body?.slot === 3, JSON.stringify(st.body));
  // Legacy path: a KV record without lease fields still answers the
  // contract shape (nulls), and keeps the legacy fields.
  const envNoDo = mockEnv({ withDo: false });
  envNoDo.store.set(slotKey("news", DATE, 2), JSON.stringify({ page: "news", status: "claimed", leg: "worker", updated_utc: Date.now() - 5 * 60 * 1000 }));
  const leg = await call(envNoDo, `/slot-state?date=${DATE}&slot=2&page=news`);
  check("slot-state legacy path answers contract fields (nulls)", leg.body?.status === "claimed" && leg.body?.phase === null && leg.body?.owner_token === null && leg.body?.lease_expires_at_ms === null && typeof leg.body?.now_ms === "number" && leg.body?.leg === "worker", JSON.stringify(leg.body));
}
// ============ Worker: DO error fails closed ==============================
{
  const env = mockEnv();
  env.SLOT_CLAIM_DO = { idFromName: (k) => k, get: () => ({ fetch: async () => { throw new Error("do down"); } }) };
  const m = await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", status: "claimed", owner_token: OWNER_A }) });
  check("mark-done claim with DO down -> 503, nothing written", m.status === 503 && kvGet(env, "haya", DATE, 3) === null, JSON.stringify(m.body));
  const s = await call(env, `/slot-state?date=${DATE}&slot=3&page=haya`);
  check("slot-state with DO down -> 503, never missing", s.status === 503 && s.body?.status !== "missing", JSON.stringify(s.body));
  const rn = await call(env, "/slot-renew", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", owner_token: OWNER_A }) });
  check("slot-renew with DO down -> 503", rn.status === 503, JSON.stringify(rn.body));
}
// ============ Readers: lease rule in /slot-check, sweep, /health ========
{
  const env = mockEnv({ withDo: false });
  const today = algiersToday();
  // Live-lease claim (lease 20 min from now) -> mid-flight, no backup.
  env.store.set(slotKey("haya", today, 1), JSON.stringify({ page: "haya", status: "claimed", phase: "claimed", owner_token: "worker", lease_expires_at_ms: Date.now() + 20 * 60 * 1000, leg: "worker", updated_utc: Date.now() }));
  waitUntilCalls.length = 0;
  const live = await call(env, `/slot-check?date=${today}&slot=1&page=haya`);
  check("slot-check live-lease claim -> already-done, no backup", live.body?.status === "already-done" && waitUntilCalls.length === 0, JSON.stringify(live.body));
  // Expired-lease claim -> backup starts.
  env.store.set(slotKey("haya", today, 1), JSON.stringify({ page: "haya", status: "claimed", phase: "claimed", owner_token: "worker", lease_expires_at_ms: Date.now() - 1000, leg: "worker", updated_utc: Date.now() - 21 * 60 * 1000 }));
  waitUntilCalls.length = 0;
  const stale = await call(env, `/slot-check?date=${today}&slot=1&page=haya`);
  check("slot-check expired-lease claim -> backup started", (stale.body?.status === "backup-started" || stale.body?.status === "backup-dry-run-started") && waitUntilCalls.length === 1, JSON.stringify(stale.body));
  // Publishing phase, lease expired: never taken over.
  env.store.set(slotKey("haya", today, 1), JSON.stringify({ page: "haya", status: "claimed", phase: "publishing", owner_token: "worker", lease_expires_at_ms: Date.now() - 1000, leg: "worker", updated_utc: Date.now() - 60 * 60 * 1000 }));
  waitUntilCalls.length = 0;
  const pub = await call(env, `/slot-check?date=${today}&slot=1&page=haya`);
  check("slot-check publishing claim -> already-done even past lease", pub.body?.status === "already-done" && waitUntilCalls.length === 0, JSON.stringify(pub.body));
  // Legacy fallback: no lease fields, updated 10 min ago -> still fresh.
  env.store.set(slotKey("haya", today, 1), JSON.stringify({ page: "haya", status: "claimed", leg: "worker", updated_utc: Date.now() - 10 * 60 * 1000 }));
  waitUntilCalls.length = 0;
  const legFresh = await call(env, `/slot-check?date=${today}&slot=1&page=haya`);
  check("slot-check legacy claim 10m old -> already-done (15m fallback)", legFresh.body?.status === "already-done" && waitUntilCalls.length === 0, JSON.stringify(legFresh.body));
  // Legacy fallback: updated 20 min ago -> stale, backup starts.
  env.store.set(slotKey("haya", today, 1), JSON.stringify({ page: "haya", status: "claimed", leg: "worker", updated_utc: Date.now() - 20 * 60 * 1000 }));
  waitUntilCalls.length = 0;
  const legStale = await call(env, `/slot-check?date=${today}&slot=1&page=haya`);
  check("slot-check legacy claim 20m old -> backup started", (legStale.body?.status === "backup-started" || legStale.body?.status === "backup-dry-run-started") && waitUntilCalls.length === 1, JSON.stringify(legStale.body));
}
{
  // Sweep (plan mode: selection only, no recovery runs, no KV writes).
  const env = mockEnv({ withDo: false });
  const yday = algiersYesterday();
  env.store.set(slotKey("haya", yday, 1), JSON.stringify({ page: "haya", status: "claimed", phase: "claimed", owner_token: "worker", lease_expires_at_ms: Date.now() - 1000, leg: "worker", updated_utc: Date.now() - 21 * 60 * 1000 }));
  env.store.set(slotKey("news", yday, 1), JSON.stringify({ page: "news", status: "claimed", phase: "claimed", owner_token: "worker", lease_expires_at_ms: Date.now() + 20 * 60 * 1000, leg: "worker", updated_utc: Date.now() }));
  const sw = await call(env, `/sweep?date=${yday}&plan=1`);
  const missed = sw.body?.still_missed || [];
  check("sweep plan selects expired-lease claim", missed.some((m) => m.page === "haya" && m.slot === 1), JSON.stringify(missed));
  check("sweep plan skips live-lease claim", !missed.some((m) => m.page === "news" && m.slot === 1), JSON.stringify(missed));
}
{
  // /health: an expired-lease claim past T+30 counts as missed; a live
  // one does not. /health reads ALL pages x ALL 12 slots, so every
  // slot of every page is seeded; the expected count is computed from
  // the real start hours (slots 1-8 at 07:00+(N-1)*2 UTC, extras
  // 9-12 at 08/12/16/20 UTC) so the assertion holds whatever the
  // time of day (expected = start+30m passed).
  const env = mockEnv({ withDo: false });
  const today = algiersToday();
  const extraHour = { 9: 8, 10: 12, 11: 16, 12: 20 };
  const startUtcMs = (slot) => { const [y, m, d] = today.split("-").map(Number); const h = slot <= 8 ? 7 + (slot - 1) * 2 : extraHour[slot]; return Date.UTC(y, m - 1, d, h, 0, 0); };
  const expectedPerPage = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].filter((s) => Date.now() > startUtcMs(s) + 30 * 60 * 1000).length;
  for (const page of ["news", "sports", "haya"]) {
    for (let s = 1; s <= 12; s++) {
      env.store.set(slotKey(page, today, s), JSON.stringify({ page, status: "claimed", phase: "claimed", owner_token: "worker", lease_expires_at_ms: Date.now() - 1000, leg: "worker", updated_utc: Date.now() - 21 * 60 * 1000 }));
    }
  }
  const h1 = await call(env, "/health");
  check("health counts expired-lease claims as missed", (h1.body?.missed_slots || []).length === expectedPerPage * 3, `missed=${(h1.body?.missed_slots || []).length} expected=${expectedPerPage * 3}`);
  for (const page of ["news", "sports", "haya"]) {
    for (let s = 1; s <= 12; s++) {
      env.store.set(slotKey(page, today, s), JSON.stringify({ page, status: "claimed", phase: "claimed", owner_token: "worker", lease_expires_at_ms: Date.now() + 20 * 60 * 1000, leg: "worker", updated_utc: Date.now() }));
    }
  }
  const h2 = await call(env, "/health");
  check("health does not count live-lease claims as missed", (h2.body?.missed_slots || []).length === 0, `missed=${(h2.body?.missed_slots || []).length}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
