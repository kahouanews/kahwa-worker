// test-wave7-q046-slot-check-do-reconcile-2026-12-10.mjs — Q-046 (W7-W5-N1):
// stale KV must never authorise a backup or a post. Heal-on-read
// (confirmFree) + DO-arbitrated claim + kv_stale / kv_dirty + the
// three heal paths, behind the kahwa:slot-check-do-reconcile flag
// (absent/shadow/active).
//
// The design's §9 U1–U14 matrix lives here: the original N1 harness
// (/tmp/w7w5-n1.mjs, real-time 65 s sleeps) no longer exists on disk,
// so the matrix is re-built with seeded state (the same end states
// the harness produced — a stale KV lease + a live DO publishing
// lease — without the sleeps) plus the DO unit tests. The decision
// logic asserted is identical; the timing path (lease expiry) is
// covered by seeding expired leases, as the P7-14 suite does.
//
// Run: node test-wave7-q046-slot-check-do-reconcile-2026-12-10.mjs
// (exit 0 = all pass)
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import worker, { SlotClaimDO, confirmFree, slotDoClaim, runSlot } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// --- log capture (worker log() is console.log(JSON.stringify(...))) ---
const logs = [];
const realLog = console.log;
console.log = (...a) => { const s = a.join(" "); try { const j = JSON.parse(s); if (j && j.event) logs.push(j); } catch { /* PASS/FAIL lines */ } realLog(...a); };
const events = (name) => logs.filter((l) => l.event === name);
const clearLogs = () => { logs.length = 0; };

// --- global fetch stub: counts every outbound call; nothing in these
// tests may publish, so any call is counted (U3/U4 assert zero).
// Background runSlot executions (waitUntil) may call it for feeds —
// those tests assert on waitUntilCalls, not on this counter, except
// the synchronous runSlot cases where the counter is reset first.
let fetchCalls = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (...args) => { fetchCalls++; throw new Error("fetch stubbed: " + String(args[0]).slice(0, 80)); };

const GLUE_KEY = "test-glue-key";
const DATE = "2026-12-09";
const slotKey = (page, date, slot) => `slot:${page}:${date}:${slot}`;
const RECONCILE_FLAG = "kahwa:slot-check-do-reconcile";
const algiersToday = () => {
  const now = new Date();
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Algiers", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
};
const algiersYesterday = () => {
  const d = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Algiers", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
};

// --- node:sqlite-backed mock of ctx.storage.sql (P7-14 pattern) --------
function mockSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...params) {
      const rows = db.prepare(query).all(...params);
      return { toArray: () => rows, [Symbol.iterator]: function* () { yield* rows; } };
    },
  };
}
function mockDoCtx(onAlarm) {
  return { storage: { sql: mockSql(), setAlarm: async (t) => { if (onAlarm) onAlarm(t); } }, blockConcurrencyWhile(fn) { fn(); } };
}
// One SlotClaimDO instance per slot key, like idFromName routing.
// The fetch wrapper counts DO ops and honours env.flags.doDown.
function mockDoBinding(env, onAlarm, onOp) {
  const instances = new Map();
  return {
    idFromName(key) { return key; },
    get(id) {
      if (!instances.has(id)) instances.set(id, new SlotClaimDO(mockDoCtx(onAlarm), env));
      const inst = instances.get(id);
      return {
        fetch: async (req) => {
          if (env.flags.doDown) throw new Error("do down");
          const op = new URL(req.url).pathname.slice(1);
          if (onOp) onOp(op);
          return inst.fetch(req);
        },
      };
    },
    _instances: instances,
  };
}

function mockEnv({ withDo = true } = {}) {
  const store = new Map();
  const flags = { failPut: false, failGet: false, doDown: false };
  const doOps = { state: 0, claim: 0, renew: 0, sync: 0, release: 0, total: 0 };
  const alarmCalls = [];
  const env = {
    store, flags, doOps, alarmCalls,
    KAHWA_GLUE_TRIGGER_KEY: GLUE_KEY,
    PUBLISHING_ENABLED: "false",
    DRY_RUN: "true",
    WORKER_ENABLED: "true",
    NEWS_POST_ENABLED: "false",
    SPORTS_POST_ENABLED: "false",
    HAYA_POST_ENABLED: "true",
    KAHWA_STATE: {
      async get(key, type) {
        if (flags.failGet) throw new Error("kv down");
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) {
        if (flags.failPut) throw new Error("kv put down");
        store.set(key, String(value));
      },
      async delete(key) { store.delete(key); },
    },
  };
  if (withDo) env.SLOT_CLAIM_DO = mockDoBinding(env, (t) => alarmCalls.push(t), (op) => { if (op in doOps) doOps[op]++; doOps.total++; });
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
const kvPut = (env, page, date, slot, record) => env.store.set(slotKey(page, date, slot), JSON.stringify(record));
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
    record.lease_expires_at_ms ?? 0, record.updated_utc ?? Date.now(), JSON.stringify(record),
  );
}
// Raw DO row (incl. kv_dirty) — bypasses the /state response shape.
function doRowData(env, page, date, slot) {
  const inst = env.SLOT_CLAIM_DO._instances.get(slotKey(page, date, slot));
  if (!inst) return null;
  const rows = inst.ctx.storage.sql.exec("SELECT data FROM slot_claims WHERE key = ?", slotKey(page, date, slot)).toArray();
  return rows.length ? JSON.parse(rows[0].data) : null;
}
const setFlag = (env, v) => { if (v === null || v === undefined) env.store.delete(RECONCILE_FLAG); else env.store.set(RECONCILE_FLAG, v); };
// Zero all DO-op counters in place (the binding closure holds the
// same object — reassigning env.doOps would not reset it).
const resetDoOps = (env) => { for (const k of Object.keys(env.doOps)) env.doOps[k] = 0; };

const OWNER_A = "pipe-1:workflow-1:aaaaaaaaaaaaaaaa";
const OWNER_B = "pipe-2:workflow-2:bbbbbbbbbbbbbbbb";

// ============ U1: N1 replay — renew with failing KV puts, stale KV,
// /slot-check must NOT start a backup ================================
{
  const env = mockEnv();
  setFlag(env, "active");
  // Step 1: /mark-done claim ttl_s=60 -> DO acquired, KV claimed.
  const c = await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", leg: "circleci", status: "claimed", owner_token: OWNER_A, ttl_s: 60 }) });
  check("U1 claim -> acquired, KV claimed lease 60s", c.body?.state === "acquired" && kvGet(env, "haya", DATE, 3)?.status === "claimed", JSON.stringify(c.body));
  // Step 2: KV write outage at renewal time (both writers fail).
  env.flags.failPut = true;
  clearLogs();
  const rn = await call(env, "/slot-renew", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", owner_token: OWNER_A, ttl_s: 3300 }) });
  check("U1 renew with KV down -> 200 renewed + kv_stale:true", rn.status === 200 && rn.body?.state === "renewed" && rn.body?.kv_stale === true, JSON.stringify(rn.body));
  check("U1 renew still 200 (never 503) with kv_stale", rn.status === 200, String(rn.status));
  check("U1 DO row carries kv_dirty after failed write-through", doRowData(env, "haya", DATE, 3)?.kv_dirty === true, JSON.stringify(doRowData(env, "haya", DATE, 3)));
  check("U1 alarm scheduled on kv_write false", env.alarmCalls.length >= 1, `alarms=${env.alarmCalls.length}`);
  check("U1 KV still holds the old claimed/60s lease", kvGet(env, "haya", DATE, 3)?.phase === "claimed" && (kvGet(env, "haya", DATE, 3)?.lease_expires_at_ms || 0) <= Date.now() + 61 * 1000, JSON.stringify(kvGet(env, "haya", DATE, 3)));
  env.flags.failPut = false;
  // Step 3: 65 s pass — the stale KV lease is now expired (seeded:
  // same record shape the real harness produces after the sleeps).
  const stale = kvGet(env, "haya", DATE, 3);
  kvPut(env, "haya", DATE, 3, { ...stale, lease_expires_at_ms: Date.now() - 1000 });
  // Step 4: /slot-check must NOT start a backup.
  waitUntilCalls.length = 0;
  clearLogs();
  const sc = await call(env, `/slot-check?date=${DATE}&slot=3&page=haya`);
  check("U1 slot-check on stale KV + live DO -> already-done, NO backup", sc.body?.status === "already-done" && waitUntilCalls.length === 0, JSON.stringify(sc.body) + ` waitUntil=${waitUntilCalls.length}`);
  check("U1 slot_check_do_live_kv_stale logged (P2 signal)", events("slot_check_do_live_kv_stale").length === 1, JSON.stringify(events("slot_check_do_live_kv_stale")));
  check("U1 heal C fired: KV re-read shows the renewed lease", kvGet(env, "haya", DATE, 3)?.phase === "publishing" && (kvGet(env, "haya", DATE, 3)?.lease_expires_at_ms || 0) > Date.now() + 3000 * 1000, JSON.stringify(kvGet(env, "haya", DATE, 3)));
  check("U1 slot_confirm_free logged decided_by do, verdict busy", events("slot_confirm_free").some((e) => e.verdict === "busy" && e.decided_by === "do"), JSON.stringify(events("slot_confirm_free")));
  check("U1 publish calls = 0", fetchCalls === 0, `fetchCalls=${fetchCalls}`);
}
// ============ U2: KV recovers mid-window — first confirmFree heals,
// next /slot-check decides busy from KV alone, zero DO calls ========
{
  const env = mockEnv();
  setFlag(env, "active");
  await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 4, page: "haya", leg: "circleci", status: "claimed", owner_token: OWNER_A, ttl_s: 60 }) });
  env.flags.failPut = true;
  await call(env, "/slot-renew", { method: "POST", body: JSON.stringify({ date: DATE, slot: 4, page: "haya", owner_token: OWNER_A, ttl_s: 3300 }) });
  env.flags.failPut = false;
  const stale = kvGet(env, "haya", DATE, 4);
  kvPut(env, "haya", DATE, 4, { ...stale, lease_expires_at_ms: Date.now() - 1000 });
  resetDoOps(env);
  waitUntilCalls.length = 0;
  const first = await call(env, `/slot-check?date=${DATE}&slot=4&page=haya`);
  check("U2 first slot-check -> already-done, no backup", first.body?.status === "already-done" && waitUntilCalls.length === 0, JSON.stringify(first.body));
  check("U2 first slot-check made exactly 1 DO call (/state)", env.doOps.total === 1 && env.doOps.state === 1, JSON.stringify(env.doOps));
  check("U2 KV healed after first check (publishing lease)", kvGet(env, "haya", DATE, 4)?.phase === "publishing", JSON.stringify(kvGet(env, "haya", DATE, 4)));
  check("U2 kv_dirty cleared after heal", doRowData(env, "haya", DATE, 4)?.kv_dirty !== true, JSON.stringify(doRowData(env, "haya", DATE, 4)));
  const before = env.doOps.total;
  const second = await call(env, `/slot-check?date=${DATE}&slot=4&page=haya`);
  check("U2 second slot-check -> already-done, no backup", second.body?.status === "already-done" && waitUntilCalls.length === 0, JSON.stringify(second.body));
  check("U2 second slot-check made ZERO new DO calls (KV fast path)", env.doOps.total === before, `before=${before} after=${env.doOps.total}`);
}
// ============ U3: runSlot forced directly on stale-free KV ==========
// (dedupe layer) + slotDoClaim enforce mirror-failure (claim layer)
{
  const env = mockEnv();
  setFlag(env, "active");
  seedDoRow(env, "haya", DATE, 5, { status: "claimed", phase: "publishing", owner_token: OWNER_A, lease_expires_at_ms: Date.now() + 3300 * 1000, updated_utc: Date.now(), page: "haya" });
  kvPut(env, "haya", DATE, 5, { page: "haya", status: "claimed", phase: "claimed", owner_token: OWNER_A, lease_expires_at_ms: Date.now() - 1000, leg: "worker", updated_utc: Date.now() - 21 * 60 * 1000 });
  fetchCalls = 0;
  clearLogs();
  const r = await runSlot(env, "haya", 5, "slot-check", DATE);
  check("U3 runSlot on stale-free KV -> skipped as claimed by other leg", r.ok === true && r.reason === "claimed by other leg", JSON.stringify(r));
  check("U3 publish calls = 0 (no fetch at all)", fetchCalls === 0, `fetchCalls=${fetchCalls}`);
  check("U3 slot_dedupe_do_live_kv_stale logged", events("slot_dedupe_do_live_kv_stale").length === 1, JSON.stringify(events("slot_dedupe_do_live_kv_stale")));
  check("U3 KV healed by the dedupe read (publishing lease)", kvGet(env, "haya", DATE, 5)?.phase === "publishing", JSON.stringify(kvGet(env, "haya", DATE, 5)));
}
{
  // Claim layer: enforce mode, KV mirror failure after acquired ->
  // post anyway (Q-046 §4 deliberate change from #384).
  const env = mockEnv();
  const base = { slot: 6, date: DATE, page: "haya", category: "tech", attempt: "slot-check" };
  const claim = { page: "haya", status: "claimed", phase: "claimed", owner_token: "worker:haya:6:abcdefabcdefabcd", lease_expires_at_ms: Date.now() + 1200 * 1000, leg: "worker", story_hash: "h", story_title: "t", attempts: 1, updated_utc: Date.now() };
  env.flags.failPut = true;
  clearLogs();
  const ok = await slotDoClaim(env, slotKey("haya", DATE, 6), claim, claim.owner_token, base, "enforce");
  check("U3b enforce claim + KV mirror down -> ok:true, kvMirrorFailed", ok.ok === true && ok.kvMirrorFailed === true, JSON.stringify(ok));
  check("U3b slot_claim_kv_mirror_failed logged loudly", events("slot_claim_kv_mirror_failed").length === 1, JSON.stringify(events("slot_claim_kv_mirror_failed")));
  env.flags.failPut = false;
  // Held by another owner -> refused, never posts.
  seedDoRow(env, "haya", DATE, 7, { status: "claimed", phase: "claimed", owner_token: OWNER_A, lease_expires_at_ms: Date.now() + 1200 * 1000, updated_utc: Date.now(), page: "haya" });
  clearLogs();
  const held = await slotDoClaim(env, slotKey("haya", DATE, 7), { ...claim, owner_token: "worker:haya:7:0123456789abcdef" }, "worker:haya:7:0123456789abcdef", base, "enforce");
  check("U3b enforce claim held by other -> ok:false slot_held_by_other", held.ok === false && held.reason === "slot_held_by_other", JSON.stringify(held));
  check("U3b slot_claim_refused_by_do logged with holder + phase", events("slot_claim_refused_by_do").length === 1 && events("slot_claim_refused_by_do")[0].phase === "claimed", JSON.stringify(events("slot_claim_refused_by_do")));
}
// ============ U4: both stores down -> nothing posts, nothing launches
{
  const env = mockEnv();
  setFlag(env, "active");
  // KV read itself throws -> /slot-check 503 (existing fail-closed).
  env.flags.failGet = true;
  waitUntilCalls.length = 0;
  const kvDown = await call(env, `/slot-check?date=${DATE}&slot=3&page=haya`);
  check("U4 slot-check KV read down -> 503, no backup", kvDown.status === 503 && waitUntilCalls.length === 0, JSON.stringify(kvDown.body));
  env.flags.failGet = false;
  // KV healthy + free, DO down -> fail closed, no backup.
  env.flags.doDown = true;
  clearLogs();
  const doDown = await call(env, `/slot-check?date=${DATE}&slot=3&page=haya`);
  check("U4 slot-check DO down + KV free -> 503, no backup", doDown.status === 503 && waitUntilCalls.length === 0, JSON.stringify(doDown.body));
  check("U4 slot_check_do_unavailable logged", events("slot_check_do_unavailable").length === 1, JSON.stringify(events("slot_check_do_unavailable")));
  fetchCalls = 0;
  const rs = await runSlot(env, "haya", 3, "slot-check", DATE);
  check("U4 runSlot DO down + KV free -> aborts, no post", rs.ok === false && rs.reason === "slot DO unavailable", JSON.stringify(rs));
  check("U4 runSlot publish calls = 0", fetchCalls === 0, `fetchCalls=${fetchCalls}`);
  const st = await call(env, `/slot-state?date=${DATE}&slot=3&page=haya`);
  check("U4 slot-state DO down -> 503, never missing", st.status === 503 && st.body?.status !== "missing", JSON.stringify(st.body));
  env.flags.doDown = false;
  // Sweep batch with DO down + KV expired-claim: candidate excluded.
  const yday = algiersYesterday();
  kvPut(env, "haya", yday, 1, { page: "haya", status: "claimed", phase: "claimed", owner_token: "worker", lease_expires_at_ms: Date.now() - 1000, leg: "worker", updated_utc: Date.now() - 21 * 60 * 1000 });
  env.flags.doDown = true;
  const sw = await call(env, `/sweep?date=${yday}&plan=1`);
  check("U4 sweep plan with DO down excludes the stale-claim slot", !(sw.body?.still_missed || []).some((m) => m.page === "haya" && m.slot === 1), JSON.stringify(sw.body?.still_missed));
  env.flags.doDown = false;
}
// ============ U5: DO down, KV healthy + free -> fail closed this
// tick; DO restored -> next tick proceeds normally ================
{
  const env = mockEnv();
  setFlag(env, "active");
  env.flags.doDown = true;
  waitUntilCalls.length = 0;
  const down = await call(env, `/slot-check?date=${DATE}&slot=3&page=haya`);
  check("U5 DO down + KV free -> 503, no backup this tick", down.status === 503 && waitUntilCalls.length === 0, JSON.stringify(down.body));
  env.flags.doDown = false;
  clearLogs();
  const up = await call(env, `/slot-check?date=${DATE}&slot=3&page=haya`);
  check("U5 DO restored -> backup starts normally", (up.body?.status === "backup-started" || up.body?.status === "backup-dry-run-started") && waitUntilCalls.length === 1, JSON.stringify(up.body));
  check("U5 slot_check_do_confirmed_free logged on the good tick", events("slot_check_do_confirmed_free").length === 1, JSON.stringify(events("slot_check_do_confirmed_free")));
}
// ============ U6: legacy lease-less KV records =======================
{
  const env = mockEnv();
  setFlag(env, "active");
  // Inside CLAIM_STALE_MS (updated 5 min ago): adopted, live, no backup.
  const fiveMinAgo = Date.now() - 5 * 60 * 1000;
  kvPut(env, "news", DATE, 2, { page: "news", status: "claimed", leg: "worker", owner_token: "worker", updated_utc: fiveMinAgo });
  waitUntilCalls.length = 0;
  const inside = await call(env, `/slot-check?date=${DATE}&slot=2&page=news`);
  check("U6 legacy record 5m old -> adopted live, no backup", inside.body?.status === "already-done" && waitUntilCalls.length === 0, JSON.stringify(inside.body));
  const adopted = await doCall(env, "news", DATE, 2, "state", {});
  check("U6 adoption preserves updated_utc (non-extending)", adopted.body?.record?.updated_utc === fiveMinAgo, JSON.stringify(adopted.body?.record));
  // Outside (updated 20 min ago): adopted, free, backup allowed.
  kvPut(env, "news", DATE, 3, { page: "news", status: "claimed", leg: "worker", owner_token: "worker", updated_utc: Date.now() - 20 * 60 * 1000 });
  waitUntilCalls.length = 0;
  const outside = await call(env, `/slot-check?date=${DATE}&slot=3&page=news`);
  check("U6 legacy record 20m old -> adopted free, backup allowed", (outside.body?.status === "backup-started" || outside.body?.status === "backup-dry-run-started") && waitUntilCalls.length === 1, JSON.stringify(outside.body));
  // DO claim on the adopted-free slot -> acquired.
  const cl = await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "news", status: "claimed", owner_token: OWNER_B }) });
  check("U6 adopted-free slot claims -> acquired", cl.body?.state === "acquired", JSON.stringify(cl.body));
  // Second touch does not move updated_utc.
  const uBefore = (await doCall(env, "news", DATE, 3, "state", {})).body?.record?.updated_utc;
  const uAfter = (await doCall(env, "news", DATE, 3, "state", {})).body?.record?.updated_utc;
  check("U6 adoption idempotent: second touch keeps updated_utc", uBefore === uAfter, `${uBefore} vs ${uAfter}`);
}
// ============ U7: terminal conflicts ================================
{
  const env = mockEnv();
  setFlag(env, "active");
  // DO done + KV claimed-expired -> not free; divergence logged;
  // KV healed toward done.
  seedDoRow(env, "haya", DATE, 8, { status: "done", phase: "published", owner_token: OWNER_A, lease_expires_at_ms: Date.now() - 1000, updated_utc: Date.now(), page: "haya" });
  kvPut(env, "haya", DATE, 8, { page: "haya", status: "claimed", phase: "claimed", owner_token: OWNER_A, lease_expires_at_ms: Date.now() - 1000, leg: "worker", updated_utc: Date.now() - 21 * 60 * 1000 });
  clearLogs();
  const cf = await confirmFree(env, "haya", DATE, 8, kvGet(env, "haya", DATE, 8));
  check("U7 DO done + KV claimed-expired -> busy (done blocks)", cf.verdict === "busy" && cf.decided_by === "do", JSON.stringify(cf));
  check("U7 slot_divergence logged with both records", events("slot_divergence").length === 1 && !!events("slot_divergence")[0].do_record && !!events("slot_divergence")[0].kv_record, JSON.stringify(events("slot_divergence")));
  check("U7 KV converged toward done (heal C)", kvGet(env, "haya", DATE, 8)?.status === "done", JSON.stringify(kvGet(env, "haya", DATE, 8)));
  waitUntilCalls.length = 0;
  const sc = await call(env, `/slot-check?date=${DATE}&slot=8&page=haya`);
  check("U7 slot-check on the converged slot -> already-done, no backup", sc.body?.status === "already-done" && waitUntilCalls.length === 0, JSON.stringify(sc.body));
}
{
  // DO publishing + KV done -> not free; the DO converges to
  // terminal via the normal done-sync (adoption only fires when
  // no DO row exists — the row here exists, so /state alone does
  // not rewrite it; the slotsync marker / done path owns that).
  const env = mockEnv();
  setFlag(env, "active");
  seedDoRow(env, "haya", DATE, 9, { status: "claimed", phase: "publishing", owner_token: OWNER_A, lease_expires_at_ms: Date.now() + 3300 * 1000, updated_utc: Date.now(), page: "haya" });
  kvPut(env, "haya", DATE, 9, { page: "haya", status: "done", phase: "published", leg: "circleci", post_id: "123", updated_utc: Date.now() });
  waitUntilCalls.length = 0;
  const sc = await call(env, `/slot-check?date=${DATE}&slot=9&page=haya`);
  check("U7 DO publishing + KV done -> already-done, no backup", sc.body?.status === "already-done" && waitUntilCalls.length === 0, JSON.stringify(sc.body));
  const before = await doCall(env, "haya", DATE, 9, "state", {});
  check("U7 /state alone does not rewrite an existing DO row", before.body?.record?.status === "claimed" && before.body?.record?.phase === "publishing", JSON.stringify(before.body?.record));
  const done = await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 9, page: "haya", status: "done", owner_token: OWNER_A, post_id: "123" }) });
  check("U7 done-refresh over the publishing row -> recorded", done.body?.recorded === true, JSON.stringify(done.body));
  const after = await doCall(env, "haya", DATE, 9, "state", {});
  check("U7 done-sync converges the DO row to terminal", after.body?.record?.status === "done" && after.body?.record?.phase === "published", JSON.stringify(after.body?.record));
  // /mark-done guard: KV claimed-expired + DO done -> refuse overwrite.
  const env2 = mockEnv();
  setFlag(env2, "active");
  seedDoRow(env2, "haya", DATE, 10, { status: "done", phase: "published", owner_token: OWNER_A, lease_expires_at_ms: Date.now() - 1000, updated_utc: Date.now(), page: "haya" });
  kvPut(env2, "haya", DATE, 10, { page: "haya", status: "claimed", phase: "claimed", owner_token: OWNER_A, lease_expires_at_ms: Date.now() - 1000, leg: "worker", updated_utc: Date.now() - 21 * 60 * 1000 });
  clearLogs();
  const gd = await call(env2, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 10, page: "haya", status: "failed", owner_token: OWNER_A }) });
  check("U7 mark-done guard: DO done + KV stale -> overwrite refused", gd.body?.recorded === false && (gd.body?.reason || "").includes("already done"), JSON.stringify(gd.body));
  check("U7 markdone_do_done_kv_stale logged", events("markdone_do_done_kv_stale").length === 1, JSON.stringify(events("markdone_do_done_kv_stale")));
}
// ============ U8: DO unbound -> today's behaviour + markers =========
{
  const env = mockEnv({ withDo: false });
  setFlag(env, "active");
  kvPut(env, "haya", DATE, 3, { page: "haya", status: "claimed", phase: "claimed", owner_token: "worker", lease_expires_at_ms: Date.now() - 1000, leg: "worker", updated_utc: Date.now() - 21 * 60 * 1000 });
  waitUntilCalls.length = 0;
  clearLogs();
  const sc = await call(env, `/slot-check?date=${DATE}&slot=3&page=haya`);
  check("U8 unbound slot-check expired lease -> backup started (today)", (sc.body?.status === "backup-started" || sc.body?.status === "backup-dry-run-started") && waitUntilCalls.length === 1, JSON.stringify(sc.body));
  // >= 1, not === 1: the backup this check starts also runs runSlot
  // in waitUntil, whose dedupe logs the same event a second time.
  check("U8 slot_confirm_free_no_do logged", events("slot_confirm_free_no_do").length >= 1, JSON.stringify(events("slot_confirm_free_no_do")));
  check("U8 slot_check_no_do_binding logged", events("slot_check_no_do_binding").length === 1, JSON.stringify(events("slot_check_no_do_binding")));
  const st = await call(env, `/slot-state?date=${DATE}&slot=3&page=haya`);
  check("U8 slot-state unbound carries do_bound:false", st.body?.do_bound === false, JSON.stringify(st.body));
  const env2 = mockEnv();
  const st2 = await call(env2, `/slot-state?date=${DATE}&slot=3&page=haya`);
  check("U8 slot-state bound carries do_bound:true", st2.body?.do_bound === true, JSON.stringify(st2.body));
}
// ============ U9: idempotent renewal ================================
{
  const env = mockEnv();
  await doCall(env, "haya", DATE, 4, "claim", { owner_token: OWNER_A, ttl_s: 1200, record: { page: "haya", status: "claimed" } });
  const wrong = await doCall(env, "haya", DATE, 4, "renew", { owner_token: OWNER_B, ttl_s: 3300 });
  check("U9 renew different owner -> refused: held-by-other", wrong.body?.state === "refused" && wrong.body?.reason === "held-by-other", JSON.stringify(wrong.body));
  const ok = await doCall(env, "haya", DATE, 4, "renew", { owner_token: OWNER_A, ttl_s: 3300 });
  check("U9 renew right owner -> renewed, phase publishing", ok.body?.state === "renewed" && ok.body?.phase === "publishing", JSON.stringify(ok.body));
  const lease1 = ok.body?.lease_expires_at_ms;
  const again = await doCall(env, "haya", DATE, 4, "renew", { owner_token: OWNER_A, ttl_s: 3300 });
  check("U9 same-owner renewal retry -> renewed (not refused)", again.body?.state === "renewed" && again.body?.reason === "already-renewed", JSON.stringify(again.body));
  check("U9 idempotent renew does NOT extend the lease", again.body?.lease_expires_at_ms === lease1, `${again.body?.lease_expires_at_ms} vs ${lease1}`);
  clearLogs();
  const noToken = await doCall(env, "haya", DATE, 4, "renew", { owner_token: "", ttl_s: 3300 });
  check("U9 renew with no token -> lost (current behaviour)", noToken.body?.state === "lost", JSON.stringify(noToken.body));
  check("U9 slot_token_absent logged for the no-token renew", events("slot_token_absent").length === 1, JSON.stringify(events("slot_token_absent")));
  // Expired publishing lease: same-owner retry -> expired, not renewed.
  const env2 = mockEnv();
  seedDoRow(env2, "haya", DATE, 5, { status: "claimed", phase: "publishing", owner_token: OWNER_A, lease_expires_at_ms: Date.now() - 1000, updated_utc: Date.now() - 60 * 60 * 1000, page: "haya" });
  const exp = await doCall(env2, "haya", DATE, 5, "renew", { owner_token: OWNER_A, ttl_s: 3300 });
  check("U9 publishing lease already expired -> expired (no stretch)", exp.body?.state === "expired", JSON.stringify(exp.body));
}
{
  // kv_dirty lifecycle: failing write-through -> dirty + alarm;
  // next touch heals (path A); alarm() heals the rest (path B).
  const env = mockEnv();
  await doCall(env, "haya", DATE, 6, "claim", { owner_token: OWNER_A, ttl_s: 1200, record: { page: "haya", status: "claimed" } });
  env.flags.failPut = true;
  clearLogs();
  const rn = await doCall(env, "haya", DATE, 6, "renew", { owner_token: OWNER_A, ttl_s: 3300 });
  check("U9b renew with KV down -> renewed + kv_write:false", rn.body?.state === "renewed" && rn.body?.kv_write === false, JSON.stringify(rn.body));
  check("U9b kv_dirty persisted on the DO row", doRowData(env, "haya", DATE, 6)?.kv_dirty === true, JSON.stringify(doRowData(env, "haya", DATE, 6)));
  check("U9b alarm scheduled", env.alarmCalls.length >= 1, `alarms=${env.alarmCalls.length}`);
  env.flags.failPut = false;
  const touched = await doCall(env, "haya", DATE, 6, "state", {});
  check("U9b next touch heals KV (path A) + clears dirty", touched.body?.record?.kv_dirty !== true && doRowData(env, "haya", DATE, 6)?.kv_dirty !== true && kvGet(env, "haya", DATE, 6)?.phase === "publishing", JSON.stringify(doRowData(env, "haya", DATE, 6)));
  check("U9b slot_kv_dirty_cleared logged on the touch", events("slot_kv_dirty_cleared").length >= 1, JSON.stringify(events("slot_kv_dirty_cleared")));
  // Alarm path: dirty a second row, run alarm() directly.
  env.flags.failPut = true;
  await doCall(env, "haya", DATE, 7, "claim", { owner_token: OWNER_A, ttl_s: 1200, record: { page: "haya", status: "claimed" } });
  await doCall(env, "haya", DATE, 7, "renew", { owner_token: OWNER_A, ttl_s: 3300 });
  env.flags.failPut = false;
  check("U9b second row dirty before alarm", doRowData(env, "haya", DATE, 7)?.kv_dirty === true, JSON.stringify(doRowData(env, "haya", DATE, 7)));
  const inst7 = env.SLOT_CLAIM_DO._instances.get(slotKey("haya", DATE, 7));
  clearLogs();
  await inst7.alarm();
  check("U9b alarm() heals the dirty row (path B)", doRowData(env, "haya", DATE, 7)?.kv_dirty !== true && kvGet(env, "haya", DATE, 7)?.phase === "publishing", JSON.stringify(doRowData(env, "haya", DATE, 7)));
  check("U9b slot_kv_heal_write logged by the alarm", events("slot_kv_heal_write").some((e) => e.ok === true && e.via === "alarm"), JSON.stringify(events("slot_kv_heal_write")));
}
// ============ U10: cost guard — KV busy means zero DO calls ========
{
  const env = mockEnv();
  setFlag(env, "active");
  const today = algiersToday();
  kvPut(env, "haya", today, 1, { page: "haya", status: "claimed", phase: "claimed", owner_token: "worker", lease_expires_at_ms: Date.now() + 20 * 60 * 1000, leg: "worker", updated_utc: Date.now() });
  resetDoOps(env);
  waitUntilCalls.length = 0;
  const sc = await call(env, `/slot-check?date=${today}&slot=1&page=haya`);
  check("U10 slot-check KV-busy -> already-done, no backup", sc.body?.status === "already-done" && waitUntilCalls.length === 0, JSON.stringify(sc.body));
  check("U10 DO calls per slot-check (KV busy) = 0", env.doOps.total === 0, JSON.stringify(env.doOps));
  resetDoOps(env);
  const h = await call(env, "/health");
  check("U10 shallow /health makes no DO call", env.doOps.total === 0, JSON.stringify(env.doOps));
  check("U10 shallow /health still 200 + do_bound present", h.status === 200 && h.body?.do_bound === true && h.body?.deep === undefined, JSON.stringify({ status: h.status, do_bound: h.body?.do_bound, deep: h.body?.deep }));
}
// ============ U11: genuinely free slot ==============================
{
  const env = mockEnv();
  setFlag(env, "active");
  waitUntilCalls.length = 0;
  clearLogs();
  const sc = await call(env, `/slot-check?date=${DATE}&slot=3&page=haya`);
  check("U11 genuinely free slot -> backup started, no suppression", (sc.body?.status === "backup-started" || sc.body?.status === "backup-dry-run-started") && waitUntilCalls.length === 1, JSON.stringify(sc.body));
  check("U11 slot_check_do_confirmed_free logged", events("slot_check_do_confirmed_free").length === 1, JSON.stringify(events("slot_check_do_confirmed_free")));
}
// ============ U12: KV free, DO unreachable at the publish gate ======
{
  const env = mockEnv();
  setFlag(env, "active");
  env.flags.doDown = true;
  fetchCalls = 0;
  clearLogs();
  const rs = await runSlot(env, "haya", 3, "slot-check", DATE);
  check("U12 runSlot KV-free + DO down -> fail closed, no post", rs.ok === false && rs.reason === "slot DO unavailable", JSON.stringify(rs));
  check("U12 publish calls = 0", fetchCalls === 0, `fetchCalls=${fetchCalls}`);
  check("U12 slot_do_unavailable_fail_closed logged loudly", events("slot_do_unavailable_fail_closed").length >= 1, JSON.stringify(events("slot_do_unavailable_fail_closed")));
  check("U12 no GATE_HOLD_UNREACHABLE raised (OQ-1 still open, not wired)", events("GATE_HOLD_UNREACHABLE").length === 0, `gate-hold events=${events("GATE_HOLD_UNREACHABLE").length}`);
  env.flags.doDown = false;
}
// ============ Shadow mode + flag absent =============================
{
  const env = mockEnv();
  setFlag(env, "shadow");
  seedDoRow(env, "haya", DATE, 11, { status: "claimed", phase: "publishing", owner_token: OWNER_A, lease_expires_at_ms: Date.now() + 3300 * 1000, updated_utc: Date.now(), page: "haya" });
  kvPut(env, "haya", DATE, 11, { page: "haya", status: "claimed", phase: "claimed", owner_token: OWNER_A, lease_expires_at_ms: Date.now() - 1000, leg: "worker", updated_utc: Date.now() - 21 * 60 * 1000 });
  waitUntilCalls.length = 0;
  clearLogs();
  const sc = await call(env, `/slot-check?date=${DATE}&slot=11&page=haya`);
  check("Shadow slot-check logs the stale-live hit but still starts the backup (KV decides)", (sc.body?.status === "backup-started" || sc.body?.status === "backup-dry-run-started") && waitUntilCalls.length === 1, JSON.stringify(sc.body));
  check("Shadow slot_check_do_live_kv_stale carries shadow:true", events("slot_check_do_live_kv_stale").length === 1 && events("slot_check_do_live_kv_stale")[0].shadow === true, JSON.stringify(events("slot_check_do_live_kv_stale")));
  check("Shadow still heals KV (repair, not a decision)", kvGet(env, "haya", DATE, 11)?.phase === "publishing", JSON.stringify(kvGet(env, "haya", DATE, 11)));
}
{
  // Flag absent = today's behaviour, byte-identical decision.
  const env = mockEnv();
  setFlag(env, null);
  seedDoRow(env, "haya", DATE, 12, { status: "claimed", phase: "publishing", owner_token: OWNER_A, lease_expires_at_ms: Date.now() + 3300 * 1000, updated_utc: Date.now(), page: "haya" });
  kvPut(env, "haya", DATE, 12, { page: "haya", status: "claimed", phase: "claimed", owner_token: OWNER_A, lease_expires_at_ms: Date.now() - 1000, leg: "worker", updated_utc: Date.now() - 21 * 60 * 1000 });
  waitUntilCalls.length = 0;
  resetDoOps(env);
  const sc = await call(env, `/slot-check?date=${DATE}&slot=12&page=haya`);
  check("Flag absent: stale KV still starts the backup (old behaviour)", (sc.body?.status === "backup-started" || sc.body?.status === "backup-dry-run-started") && waitUntilCalls.length === 1, JSON.stringify(sc.body));
  check("Flag absent: zero DO calls (no reconcile at all)", env.doOps.total === 0, JSON.stringify(env.doOps));
}
// ============ /mark-done claim kv_stale + /health deep ==============
{
  const env = mockEnv();
  env.flags.failPut = true;
  clearLogs();
  const c = await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 3, page: "haya", leg: "circleci", status: "claimed", owner_token: OWNER_A }) });
  check("mark-done claim + KV mirror down -> 200 recorded:true + kv_stale:true (was 503)", c.status === 200 && c.body?.recorded === true && c.body?.kv_stale === true, JSON.stringify(c.body));
  check("mark-done slot_markdone_kv_mirror_failed logged", events("slot_markdone_kv_mirror_failed").length === 1, JSON.stringify(events("slot_markdone_kv_mirror_failed")));
  env.flags.failPut = false;
  const c2 = await call(env, "/mark-done", { method: "POST", body: JSON.stringify({ date: DATE, slot: 4, page: "haya", leg: "circleci", status: "claimed", owner_token: OWNER_A }) });
  check("mark-done claim healthy -> recorded:true + kv_stale:false", c2.status === 200 && c2.body?.recorded === true && c2.body?.kv_stale === false, JSON.stringify(c2.body));
}
{
  const env = mockEnv();
  setFlag(env, "active");
  const today = algiersToday();
  seedDoRow(env, "haya", today, 1, { status: "claimed", phase: "publishing", owner_token: OWNER_A, lease_expires_at_ms: Date.now() + 3300 * 1000, updated_utc: Date.now(), page: "haya" });
  kvPut(env, "haya", today, 1, { page: "haya", status: "claimed", phase: "claimed", owner_token: OWNER_A, lease_expires_at_ms: Date.now() - 1000, leg: "worker", updated_utc: Date.now() - 21 * 60 * 1000 });
  const deep = await call(env, "/health?deep=1");
  check("health deep=1 reports the kv-free-do-live divergence", deep.body?.deep?.divergence === true && (deep.body?.deep?.divergences || []).some((d) => d.page === "haya" && d.slot === 1 && d.kind === "kv-free-do-live"), JSON.stringify(deep.body?.deep));
  check("health deep=1 still 200", deep.status === 200, String(deep.status));
  // DO down in deep mode: reported, heartbeat still 200.
  env.flags.doDown = true;
  const deepDown = await call(env, "/health?deep=1");
  check("health deep=1 with DO down -> 200, do_unavailable reported", deepDown.status === 200 && (deepDown.body?.deep?.do_unavailable || []).length > 0, JSON.stringify(deepDown.body?.deep));
  env.flags.doDown = false;
}
// ============ U14: static checks (on the PR bytes) ===================
{
  const src = fs.readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const cfStart = src.indexOf("async function confirmFree(");
  const cfEnd = src.indexOf("async function healSlotKvFromDo(");
  const cfSrc = src.slice(cfStart, cfEnd);
  check("U14 confirmFree present in worker.js", cfStart > 0 && cfEnd > cfStart, `cfStart=${cfStart} cfEnd=${cfEnd}`);
  // No decision branch reads the diagnostics: every line mentioning
  // kvDoDeltaS / deltaBucket is the computation, a log call, or a
  // return-object field — never an if/while condition.
  const diagAllowed = (l) =>
    l.includes("const kvDoDeltaS") || l.includes("const deltaBucket") ||
    l.includes("logPrimitive") || l.includes("return { verdict") ||
    l.includes("kv_do_delta_s:") || l.includes("delta_bucket:");
  const diagLines = cfSrc.split("\n").filter((l) => l.includes("kvDoDeltaS") || l.includes("deltaBucket"));
  const diagOk = diagLines.every(diagAllowed);
  check("U14 no decision branch reads kv_do_delta_s / delta_bucket", diagOk, JSON.stringify(diagLines.filter((l) => !diagAllowed(l))));
  // Every confirmFree call site handles `unknown` (fail-closed):
  // 5 call sites (/slot-check, runSlot dedupe, /mark-done guard,
  // /sweep batch, sweepRecover loop) and 5 unknown checks.
  const callSites = (src.match(/await confirmFree\(/g) || []).length;
  const unknownChecks = (src.match(/cf\.verdict === "unknown"/g) || []).length;
  check("U14 confirmFree has 5 call sites", callSites === 5, `callSites=${callSites}`);
  check("U14 every call site checks verdict === \"unknown\"", unknownChecks === 5, `unknownChecks=${unknownChecks}`);
  // `unknown` is a distinct third verdict in the primitive.
  check("U14 primitive returns verdict \"unknown\" distinctly", cfSrc.includes('verdict: "unknown"'), "no unknown return in confirmFree");
  // No caller treats unknown as free or busy: no `unknown` string
  // appears in a free/busy assignment outside the primitive.
  // (The OQ-1 gate-hold name appears only in a comment explaining
  // it is NOT wired — the check below is for a log() call, which
  // would be the wiring.)
  check("U14 no GATE_HOLD_UNREACHABLE wired anywhere (OQ-1 open)", !src.includes('log("GATE_HOLD_UNREACHABLE"'), "gate hold log present in source");
}

globalThis.fetch = realFetch;
console.log = realLog;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
