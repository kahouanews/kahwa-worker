// test-fix-w3-f07-d1-gate-leak-2026-12-05.mjs — W3-F07 D1 gate-leak alarm
// (Momo's order "إيه، ابنوه", 5 Dec 2026; design
// w3-f07-bindings/D1-GATE-LEAK-ALARM-DESIGN.md).
//
// The alarm scans stopped pages' Buffer ledger channels for `sent`
// nodes after the 4 Dec 00:54 CET stop, looks the node up in the
// backstop records, and logs a `gate_leak` line unless the record
// shows a legitimate pre-stop dispatch.
//
//   node test-fix-w3-f07-d1-gate-leak-2026-12-05.mjs   (exit 0 = all pass)
//
// Fixture dates are FIXED and every scan takes an explicit nowMs, so
// this file never goes date-stale (unlike the TOKENFREE daily-cap
// check, which seeds 2026-12-04 and fails once today moves on).
import {
  backstopGateLeakScan, pageStopped, backstopFingerprint,
  backstopResetLedgerCache, BACKSTOP_GATE_LEAK_STOP_MS,
} from "./worker.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

// --- Live values (verified 5 Dec from live-settings-worker-2026-12-05.json) ---
const ORG = "6ae20e35308b90c0ffb63392";
const SPORTS_CH = "6b083dab8541f09ecbb01000";
const NEWS_CH = "6ae2134d2f1f5ed648fd6f66";
const HAYA_CH = "6b083dab8541f09ecbb00ffe";
const STOP_ISO = "2026-12-04T00:54:00+01:00";
const NOW = Date.parse("2026-12-05T14:00:00Z");
const MIN = 60e3;

// --- Mock KV (Map-based, with list() — the first use in this worker) ---
function makeKv() {
  const m = new Map();
  return {
    _map: m,
    async get(k, type) {
      const v = m.get(k);
      if (v === undefined) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    async delete(k) { m.delete(k); },
    async list({ prefix } = {}) {
      const keys = [...m.keys()].filter((k) => !prefix || k.startsWith(prefix)).map((name) => ({ name }));
      return { keys, list_complete: true, cursor: undefined };
    },
  };
}

// --- Mock fetch: canned GraphQL posts() response, call-counted ---
function makeFetch(nodes, { fail = false } = {}) {
  let calls = 0;
  const fn = async () => {
    calls++;
    if (fail) throw new Error("mock fetch down");
    return {
      ok: true,
      headers: { get: () => null },
      json: async () => ({ data: { posts: { edges: nodes.map((n) => ({ node: n })), pageInfo: { hasNextPage: false, endCursor: null } } } }),
    };
  };
  fn.calls = () => calls;
  return fn;
}

function makeEnv(nodes, opts = {}) {
  const kv = makeKv();
  const fetchFn = makeFetch(nodes, opts);
  const env = {
    KAHWA_STATE: kv,
    BUFFER_API_KEY: "test-key",
    BUFFER_ORG_ID: ORG,
    BUFFER_CHANNEL_ID_SPORTS: SPORTS_CH,
    BUFFER_CHANNEL_ID_NEWS: NEWS_CH,
    BUFFER_CHANNEL_ID_HAYA: HAYA_CH,
    NEWS_POST_ENABLED: "false",
    SPORTS_POST_ENABLED: "false",
    HAYA_POST_ENABLED: "true",
    KAHWA_BACKSTOP_MODE: "shadow",
  };
  return { env, kv, fetchFn };
}

function node(id, channelId, sentAt, text, status = "sent", objectId = "122116008681529208") {
  return { id, status, sentAt, dueAt: sentAt, externalLink: `https://www.facebook.com/1376897938841799/posts/${objectId}`, text, channelId, createdAt: sentAt, updatedAt: sentAt, metricsUpdatedAt: sentAt };
}

async function seedRecord(kv, rec) {
  await kv.put(`backstop:${rec.page}:${rec.date}:${rec.idempotency_key}`, JSON.stringify(rec));
}

function record({ page, date, keyHex, storyId, legPostId, fingerprint, dispatchedAt, leg = "buffer" }) {
  return {
    version: 2, idempotency_key: keyHex, story_id: storyId, page, date, leg,
    leg_post_id: legPostId, platform_post_id: null, channel_id: SPORTS_CH,
    legs_attempted: ["buffer"], dispatch_mode: "scheduled",
    due_at: dispatchedAt, dispatched_at: dispatchedAt, fingerprint,
    verdict: "unknown_pending", evidence_tier: "E2", evidence_snapshot: null,
    verdict_locked_at: null, requeue_count: 0, polls: [],
  };
}

// --- Fixture nodes ---
const PRESTOP_SPORTS = node("pre-sports-1", SPORTS_CH, "2026-11-29T10:00:00Z", "old sports post");
const PRESTOP_NEWS = node("pre-news-1", NEWS_CH, "2026-11-29T11:00:00Z", "old news post");
const EXTERNAL = node("ext-1", SPORTS_CH, "2026-12-05T10:00:00Z", "leaked sports post nobody dispatched");
const WORKER_LEAK = node("buf-worker-1", SPORTS_CH, "2026-12-05T11:00:00Z", "worker leaked post");
const LEGIT_ID = node("buf-legit-1", SPORTS_CH, "2026-12-05T12:00:00Z", "legit late post");
const LEGIT_FP = node("buf-legit-2", SPORTS_CH, "2026-12-05T13:00:00Z", "legit fingerprint post");
const ERROR_NODE = node("err-1", SPORTS_CH, "2026-12-05T10:30:00Z", "errored post", "error");
const HAYA_NODE = node("haya-1", HAYA_CH, "2026-12-05T10:00:00Z", "live haya post");

// --- 0. Constants + page-stopped semantics ---
// BACKSTOP-D1-ALIGN (trio FINAL 3/3): the scan now reads the shared
// pageStopped() (step-3b defaults: haya false / news false / sports false).
// Q-044 (W7-W1-N1, 9 Dec 2026): the News default flipped "true" -> "false",
// so a missing NEWS_POST_ENABLED now counts as STOPPED like the other two
// pages — no missing var counts as enabled any more. The old
// "(same as inline gates)" label was false for 2 of 3 pages — it is
// replaced by the accurate split below.
check("stop constant is the 4 Dec 00:54 CET bulletin stop", BACKSTOP_GATE_LEAK_STOP_MS === Date.parse(STOP_ISO), String(BACKSTOP_GATE_LEAK_STOP_MS));
{
  const { env } = makeEnv([]);
  check("sports stopped (var false)", pageStopped(env, "sports") === true);
  check("news stopped (var false)", pageStopped(env, "news") === true);
  check("haya enabled (var true)", pageStopped(env, "haya") === false);
  const missingNews = { ...env };
  delete missingNews.NEWS_POST_ENABLED;
  check("missing news -> stopped (Q-044 fail-closed default)", pageStopped(missingNews, "news") === true);
  const missingHaya = { ...env };
  delete missingHaya.HAYA_POST_ENABLED;
  check("missing haya -> stopped (fail-closed default)", pageStopped(missingHaya, "haya") === true);
  const missingSports = { ...env };
  delete missingSports.SPORTS_POST_ENABLED;
  check("missing sports -> stopped (fail-closed default)", pageStopped(missingSports, "sports") === true);
  const emptySports = { ...env, SPORTS_POST_ENABLED: "" };
  check("empty sports var -> stopped (empty folds to default)", pageStopped(emptySports, "sports") === true);
}

// --- 0b. §2.7 scenario: a deleted SPORTS_POST_ENABLED must NOT blind the scan ---
// Before the fix the scan computed stopped = [news] only; after the fix it
// must include sports, so a post arriving through an external path after a
// Sports stop is still detected.
{
  backstopResetLedgerCache();
  const { env, fetchFn } = makeEnv([]);
  delete env.SPORTS_POST_ENABLED;
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn });
  check("0b deleted SPORTS_POST_ENABLED: scan still runs", r.scanned === true, JSON.stringify(r));
  check("0b deleted SPORTS_POST_ENABLED: pages include sports", r.pages.includes("sports"), JSON.stringify(r.pages));
  check("0b deleted SPORTS_POST_ENABLED: pages still include news", r.pages.includes("news"), JSON.stringify(r.pages));
  check("0b deleted SPORTS_POST_ENABLED: haya still not scanned (var true)", !r.pages.includes("haya"), JSON.stringify(r.pages));
}

// --- 1. Pre-stop nodes never alarm (incl. error-status + Haya filtering) ---
{
  backstopResetLedgerCache();
  const { env, fetchFn } = makeEnv([PRESTOP_SPORTS, PRESTOP_NEWS, ERROR_NODE, HAYA_NODE]);
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn });
  check("1 pre-stop + error + haya nodes: scanned, zero leaks", r.scanned === true && r.leaks.length === 0, JSON.stringify(r.leaks));
  check("1 ledger read used", fetchFn.calls() === 1, String(fetchFn.calls()));
}

// --- 2. Post-stop node, NO record -> DOES alarm (origin external) ---
{
  backstopResetLedgerCache();
  const { env, fetchFn } = makeEnv([EXTERNAL]);
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn });
  check("2 external leak alarms", r.leaks.length === 1, JSON.stringify(r.leaks));
  check("2 origin is external", r.leaks[0]?.origin === "external", r.leaks[0]?.origin);
  check("2 node id carried", r.leaks[0]?.node_id === "ext-1", r.leaks[0]?.node_id);
  check("2 object id extracted from externalLink", r.leaks[0]?.object_id === "122116008681529208", String(r.leaks[0]?.object_id));
  check("2 scan reason is leaks_found", r.reason === "leaks_found", r.reason);
  check("2 one ledger read", fetchFn.calls() === 1, String(fetchFn.calls()));
}

// --- 3. Post-stop node WITH a record dispatched BEFORE the stop -> does NOT alarm (id match) ---
{
  backstopResetLedgerCache();
  const { env, kv, fetchFn } = makeEnv([LEGIT_ID]);
  const fp = await backstopFingerprint("legit late post");
  await seedRecord(kv, record({ page: "sports", date: "2026-12-03", keyHex: "aa01", storyId: "legit-story-1", legPostId: "buf-legit-1", fingerprint: fp, dispatchedAt: Date.parse("2026-12-03T20:00:00Z") }));
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn });
  check("3 legit pre-stop dispatch (id match): no alarm", r.leaks.length === 0, JSON.stringify(r.leaks));
  check("3 scan reason is clean", r.reason === "clean", r.reason);
}

// --- 4. Same, via the fingerprint fallback (leg_post_id does NOT match) ---
{
  backstopResetLedgerCache();
  const { env, kv } = makeEnv([LEGIT_FP]);
  const fp = await backstopFingerprint("legit fingerprint post");
  await seedRecord(kv, record({ page: "sports", date: "2026-12-03", keyHex: "aa02", storyId: "legit-story-2", legPostId: "buf-some-other-id", fingerprint: fp, dispatchedAt: Date.parse("2026-12-03T21:00:00Z") }));
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn: makeFetch([LEGIT_FP]) });
  check("4 legit pre-stop dispatch (fingerprint match): no alarm", r.leaks.length === 0, JSON.stringify(r.leaks));
}

// --- 5. Post-stop node WITH a record dispatched AFTER the stop -> DOES alarm (origin worker) ---
{
  backstopResetLedgerCache();
  const { env, kv } = makeEnv([WORKER_LEAK]);
  const fp = await backstopFingerprint("worker leaked post");
  await seedRecord(kv, record({ page: "sports", date: "2026-12-05", keyHex: "aa03", storyId: "worker-story-1", legPostId: "buf-worker-1", fingerprint: fp, dispatchedAt: Date.parse("2026-12-05T10:30:00Z") }));
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn: makeFetch([WORKER_LEAK]) });
  check("5 worker leak alarms", r.leaks.length === 1, JSON.stringify(r.leaks));
  check("5 origin is worker", r.leaks[0]?.origin === "worker", r.leaks[0]?.origin);
  check("5 story id carried from the record", r.leaks[0]?.story_id === "worker-story-1", String(r.leaks[0]?.story_id));
}

// --- 6. Mixed set: exactly the two real leaks, nothing else ---
{
  backstopResetLedgerCache();
  const { env, kv } = makeEnv([PRESTOP_SPORTS, PRESTOP_NEWS, EXTERNAL, WORKER_LEAK, LEGIT_ID, LEGIT_FP, ERROR_NODE, HAYA_NODE]);
  const fpW = await backstopFingerprint("worker leaked post");
  const fpL = await backstopFingerprint("legit late post");
  const fpF = await backstopFingerprint("legit fingerprint post");
  await seedRecord(kv, record({ page: "sports", date: "2026-12-05", keyHex: "aa03", storyId: "worker-story-1", legPostId: "buf-worker-1", fingerprint: fpW, dispatchedAt: Date.parse("2026-12-05T10:30:00Z") }));
  await seedRecord(kv, record({ page: "sports", date: "2026-12-03", keyHex: "aa01", storyId: "legit-story-1", legPostId: "buf-legit-1", fingerprint: fpL, dispatchedAt: Date.parse("2026-12-03T20:00:00Z") }));
  await seedRecord(kv, record({ page: "sports", date: "2026-12-03", keyHex: "aa02", storyId: "legit-story-2", legPostId: "buf-some-other-id", fingerprint: fpF, dispatchedAt: Date.parse("2026-12-03T21:00:00Z") }));
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn: makeFetch([PRESTOP_SPORTS, PRESTOP_NEWS, EXTERNAL, WORKER_LEAK, LEGIT_ID, LEGIT_FP, ERROR_NODE, HAYA_NODE]) });
  check("6 mixed set: exactly 2 leaks", r.leaks.length === 2, JSON.stringify(r.leaks.map((l) => l.node_id)));
  const origins = [...r.leaks].sort((a, b) => a.node_id.localeCompare(b.node_id)).map((l) => `${l.node_id}:${l.origin}`).join(",");
  check("6 origins are ext-1:external + buf-worker-1:worker", origins === "buf-worker-1:worker,ext-1:external", origins);

  // --- 7. Dedup: same nodes an hour later alarm nothing ---
  backstopResetLedgerCache();
  const r2 = await backstopGateLeakScan(env, { nowMs: NOW + 61 * MIN, fetchFn: makeFetch([PRESTOP_SPORTS, PRESTOP_NEWS, EXTERNAL, WORKER_LEAK, LEGIT_ID, LEGIT_FP, ERROR_NODE, HAYA_NODE]) });
  check("7 second scan an hour later: zero re-alarms", r2.leaks.length === 0, JSON.stringify(r2.leaks));
  check("7 second scan still scanned (throttle passed)", r2.scanned === true, String(r2.scanned));
}

// --- 8. Throttle: second scan within 60 min is skipped, no extra read ---
{
  backstopResetLedgerCache();
  const fetchFn = makeFetch([EXTERNAL]);
  const { env } = makeEnv([EXTERNAL]);
  const r1 = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn });
  check("8 first scan runs", r1.scanned === true && r1.leaks.length === 1, JSON.stringify(r1.leaks));
  backstopResetLedgerCache();
  const r2 = await backstopGateLeakScan(env, { nowMs: NOW + 30 * MIN, fetchFn });
  check("8 second scan at +30 min is throttled", r2.throttled === true && r2.scanned === false, JSON.stringify({ throttled: r2.throttled, scanned: r2.scanned }));
  check("8 no extra ledger read while throttled", fetchFn.calls() === 1, String(fetchFn.calls()));
}

// --- 9. Ledger failure -> NO alarm, scan reports unavailable ---
{
  backstopResetLedgerCache();
  const { env } = makeEnv([EXTERNAL], { fail: true });
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn: makeFetch([EXTERNAL], { fail: true }) });
  check("9 ledger down: no alarm", r.leaks.length === 0, JSON.stringify(r.leaks));
  check("9 ledger_ok is false", r.ledger_ok === false, String(r.ledger_ok));
  check("9 not scanned", r.scanned === false, String(r.scanned));
}

// --- 10. No stopped pages -> no-op, zero reads ---
{
  backstopResetLedgerCache();
  const { env, fetchFn } = makeEnv([EXTERNAL]);
  env.NEWS_POST_ENABLED = "true";
  env.SPORTS_POST_ENABLED = "true";
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn });
  check("10 no stopped pages: no-op", r.scanned === true && r.leaks.length === 0 && r.pages.length === 0, JSON.stringify(r));
  check("10 zero ledger reads", fetchFn.calls() === 0, String(fetchFn.calls()));
}

// --- 11. No KV binding: still alarms (origin external), no crash ---
{
  backstopResetLedgerCache();
  const fetchFn = makeFetch([EXTERNAL]);
  const env = {
    BUFFER_API_KEY: "test-key", BUFFER_ORG_ID: ORG,
    BUFFER_CHANNEL_ID_SPORTS: SPORTS_CH, BUFFER_CHANNEL_ID_NEWS: NEWS_CH, BUFFER_CHANNEL_ID_HAYA: HAYA_CH,
    NEWS_POST_ENABLED: "false", SPORTS_POST_ENABLED: "false", HAYA_POST_ENABLED: "true",
  };
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn });
  check("11 no KV: still alarms", r.leaks.length === 1 && r.leaks[0]?.origin === "unverified", JSON.stringify(r.leaks));
  check("11 no_kv flagged on the leak", r.leaks[0]?.no_kv === true, String(r.leaks[0]?.no_kv));
}

console.log(`\n=== DONE: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);
