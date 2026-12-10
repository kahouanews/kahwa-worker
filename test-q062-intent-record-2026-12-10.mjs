// test-q062-intent-record-2026-12-10.mjs — Q-062 (W3-F07-QUEUED-P2):
// pre-publish intent record. One KV key per slot, phase-1 `intended`
// write inside publishViaScheduler (W-1, fail-closed), phase-2 `queued`
// upgrade in the success blocks (W-2, best-effort), sweep holds
// `queued_not_due` until hold_deadline_utc, 3-hold alert-only
// escalation on the intent's own counter, and the time-and-evidence-
// gated stale rule plus the 5-minute-grace phantom rule (with the
// Crash-C second witness) as the only paths to a re-run.
//
// Fixtures follow Q-062-UNIFIED-DESIGN.md §10.1 (1–8) + §10.2
// (regression: the same fixture with NO intent record re-fires —
// today's behaviour, proven by the no-intent control in this file).
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
//   node test-q062-intent-record-2026-12-10.mjs
import { sweepRecover, sweepHoldEscalatedKey } from "./worker.js";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// publishViaScheduler is NOT exported from worker.js (the photo tests
// append `export { publishViaScheduler };` to temp copies — exporting
// it twice is a SyntaxError). Load it the same way here.
const { publishViaScheduler } = await (async () => {
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "q062-pub-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { publishViaScheduler };\n");
  return import(pathToFileURL(file).href);
})();

// The Q-062 helpers exist only on patched code (the test-only export
// block at the end of worker.js). On pristine code this import fails
// and the intent checks below fail as designed (fail-first); the
// sweep fixtures still run against the pristine sweepRecover.
let intentHelpers = null;
try {
  intentHelpers = await (async () => {
    const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
    const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "q062-hlp-"));
    const file = join(dir, "worker-helpers.mjs");
    writeFileSync(file, src + "\nexport { intentKey, intentIdempotencyKey, intentHoldState, INTENT_MAX_DELAY_MS, INTENT_DISPATCH_GRACE_MS, INTENT_HOLD_GRACE_MS };\n");
    return import(pathToFileURL(file).href);
  })();
} catch { intentHelpers = null; }
const { intentKey, intentIdempotencyKey, intentHoldState,
  INTENT_MAX_DELAY_MS, INTENT_DISPATCH_GRACE_MS, INTENT_HOLD_GRACE_MS } = intentHelpers || {};

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const H = 3600e3;
const MIN = 60e3;
const ORG = "6ae20e35308b90c0ffb63392";
const HAYA_CH = "6b083dab8541f09ecbb00ffe";
const TEXT = "💻 اختراق مزوّد تقنيات سجون أمريكية\n\nسرقت مجموعة حنظلة بيانات نزلاء في سجون محلية أمريكية بعد اختراق شركة «بروديجي سوليوشنز». وعرضت المجموعة تهديدات بالقنابل على الأجهزة اللوحية الخاصة بالنزلاء نتيجة لهذا الاختراق التقني.\n\n#هايا_تك";
const HEADLINE = "اختراق مزوّد تقنيات سجون أمريكية";
const TITLE = "FIFA victim of cyber attack, files related to World Cup stake selloff unaffected";
const HASH = "12345";
const SLOT_HAYA = "slot:haya:2026-12-04:3";
const INTENT_HAYA = "kahwa:intent:haya:2026-12-04:3";

// Yesterday's Algiers date, slot 1 (07:00 UTC start — 17–41 h old,
// inside the 46 h sweep horizon and the 72 h stale guard; the w56
// pattern). All sweep fixtures use this slot.
const algiersToday = () => new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 10);
const DATE = new Date(Date.parse(algiersToday() + "T00:00:00Z") - 24 * 3600 * 1000).toISOString().slice(0, 10);
const SLOT_KEY = `slot:sports:${DATE}:1`;
const INTENT_KEY_SPORTS = `kahwa:intent:sports:${DATE}:1`;

function mockKV(failIntentPutAfter = null) {
  const store = new Map();
  let intentPuts = 0;
  return {
    store,
    async get(k, type) {
      const v = store.get(k);
      if (v === undefined) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) {
      if (failIntentPutAfter !== null && k.startsWith("kahwa:intent:")) {
        intentPuts++;
        if (intentPuts > failIntentPutAfter) throw new Error("kv down (intent put)");
      }
      store.set(k, String(v));
    },
    async delete(k) { store.delete(k); },
  };
}
function mockEnv(extra = {}) {
  return {
    KAHWA_STATE: mockKV(),
    KAHWA_BACKSTOP_MODE: "shadow",
    WORKER_ENABLED: "false", // runSlot (if ever reached) aborts before any write/fetch
    FB_PAGE_ID_SPORTS: "111",
    FB_PAGE_TOKEN_SPORTS: "tok",
    FB_PAGE_ID_NEWS: "222",
    FB_PAGE_TOKEN_NEWS: "tokn",
    FB_PAGE_ID_TECH: "333",
    FB_PAGE_TOKEN_TECH: "tokt",
    BUFFER_API_KEY: "fake",
    BUFFER_ORG_ID: ORG,
    BUFFER_CHANNEL_ID_HAYA: HAYA_CH,
    BUFFER_CHANNEL_ID_NEWS: "6ae2134d2f1f5ed648fd6f66",
    BUFFER_CHANNEL_ID_SPORTS: "6b083dab8541f09ecbb01000",
    ...extra,
  };
}
function jsonResp(body, { status = 200, headers = {} } = {}) {
  const lower = {};
  for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
  return { ok: status >= 200 && status < 300, status, json: async () => body, headers: { get: (n) => lower[String(n).toLowerCase()] ?? null } };
}
const realFetch = globalThis.fetch;
function setFetch(fn) { globalThis.fetch = fn; }
function restoreFetch() { globalThis.fetch = realFetch; }
// Buffer GraphQL (createPost -> queue id) + Graph POST (fails unless
// graphOk is set) + Status200 endpoint. Anything else -> 404.
function legFetch({ graphOk = null, status200 = null } = {}) {
  const calls = [];
  const fn = async (url, opts) => {
    const u = String(url);
    calls.push(u);
    if (u === "https://api.buffer.com") {
      const body = JSON.parse(String(opts?.body || "{}"));
      if (typeof body.query === "string" && body.query.includes("createPost")) {
        return jsonResp({ data: { createPost: { id: "6bTESTBUFFERID00000000001" } } });
      }
      return jsonResp({ errors: [{ message: "unexpected query" }] });
    }
    if (u.includes("graph.facebook.com")) {
      if (graphOk) return jsonResp({ id: graphOk });
      return jsonResp({ error: { message: "not found", code: 404 } }, { status: 404 });
    }
    if (status200 && u === status200.endpoint) {
      return jsonResp({ code: "scheduled", scheduled_post_id: null, scheduled_at: new Date(Date.now() + 5 * MIN).toISOString() });
    }
    return jsonResp({}, { status: 404 });
  };
  fn.calls = calls;
  return fn;
}
async function captureLogs(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => { lines.push(a.join(" ")); };
  try { const ret = await fn(); return { ret, lines }; }
  finally { console.log = orig; }
}
// Mocked Graph feed for the sweep: a flat newest-first feed, sliced by
// limit/offset (the worker follows paging.next verbatim). Single page
// with no `next` = cursors run out = coverage proven.
function stubGraphFeed(feed) {
  let feedGets = 0;
  let idGets = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/posts?")) {
      feedGets++;
      const q = new URL(u);
      const limit = Number(q.searchParams.get("limit") || 100);
      const offset = Number(q.searchParams.get("offset") || 0);
      const data = feed.slice(offset, offset + limit);
      const body = { data };
      if (offset + limit < feed.length) {
        body.paging = { next: `https://graph.facebook.com/mock/posts?offset=${offset + limit}&limit=${limit}` };
      }
      return new Response(JSON.stringify(body), { status: 200 });
    }
    const m = u.match(/\/v26\.0\/([^/?]+)\?fields=id/);
    if (m) { idGets++; return new Response(JSON.stringify({ error: { message: "not found" } }), { status: 404 }); }
    return new Response(JSON.stringify({}), { status: 404 });
  };
  return { get feedGets() { return feedGets; }, get idGets() { return idGets; } };
}
function post(i, ageMs, message) {
  return { id: `p${i}`, created_time: new Date(Date.now() - ageMs).toISOString(), message: message ?? `regular story number ${i} from the feed` };
}
function seedSlot(env, extra = {}) {
  env.KAHWA_STATE.store.set(SLOT_KEY, JSON.stringify({
    page: "sports", status: "failed", leg: "worker", story_hash: "abc123",
    headline: TITLE, story_title: TITLE, updated_utc: Date.now(), ...extra,
  }));
}
function seedIntent(env, extra = {}) {
  const now = Date.now();
  env.KAHWA_STATE.store.set(INTENT_KEY_SPORTS, JSON.stringify({
    v: 1, state: "queued", page: "sports", date: DATE, slot: 1,
    story_hash: "abc123", headline: TITLE,
    idempotency_key: "slot:sports:" + DATE + ":1:abc123",
    leg: "buffer", queue_id: "6bTESTBUFFERID00000000001",
    intended_publish_at: now + 5 * MIN, intended_publish_source: "api_supplied",
    queued_at: now, max_delay_ms: 120 * MIN,
    hold_deadline_utc: now + 5 * MIN + 120 * MIN + 10 * MIN,
    post_id: null, dedupes: false, confirm_mode: "feedscan",
    hold_count: 0, created_utc: now, updated_utc: now, ...extra,
  }));
}
async function readIntent(env, key) { return env.KAHWA_STATE.get(key, "json"); }

// ---------- unit: key shape + constants + pure hold decision ----------
check("helpers present (patched code)", !!intentHelpers, intentHelpers ? "" : "intent helpers failed to import — pristine code?");
if (intentHelpers) {
  check("intentKey shape", intentKey("haya", "2026-12-04", 3) === "kahwa:intent:haya:2026-12-04:3", intentKey("haya", "2026-12-04", 3));
  check("intentIdempotencyKey shape", intentIdempotencyKey("haya", "2026-12-04", 3, "12345") === "slot:haya:2026-12-04:3:12345", intentIdempotencyKey("haya", "2026-12-04", 3, "12345"));
  check("constants: 120 min seed / 5 min grace / 10 min hold grace",
    INTENT_MAX_DELAY_MS === 120 * MIN && INTENT_DISPATCH_GRACE_MS === 5 * MIN && INTENT_HOLD_GRACE_MS === 10 * MIN,
    JSON.stringify({ max: INTENT_MAX_DELAY_MS, grace: INTENT_DISPATCH_GRACE_MS, hold: INTENT_HOLD_GRACE_MS }));
  const T = 1_796_000_000_000;
  check("holdState: queued before deadline -> hold queued_not_due",
    intentHoldState({ state: "queued", hold_deadline_utc: T + 10 * MIN }, T).decision === "hold", JSON.stringify(intentHoldState({ state: "queued", hold_deadline_utc: T + 10 * MIN }, T)));
  check("holdState: queued past deadline -> stale",
    intentHoldState({ state: "queued", hold_deadline_utc: T - 1 }, T).decision === "stale");
  check("holdState: intended within grace -> hold",
    intentHoldState({ state: "intended", created_utc: T - 1 * MIN }, T).decision === "hold");
  check("holdState: intended past grace -> phantom",
    intentHoldState({ state: "intended", created_utc: T - 6 * MIN }, T).decision === "phantom");
  check("holdState: delivered -> delivered",
    intentHoldState({ state: "delivered" }, T).decision === "delivered");
  check("holdState: failed -> none (today's behaviour)",
    intentHoldState({ state: "failed" }, T).decision === "none");
  check("holdState: null intent -> none",
    intentHoldState(null, T).decision === "none");
}

// ---------- W-1/W-2: clean Buffer dispatch writes intended -> queued ----------
{
  const env = mockEnv();
  const fetch = legFetch({});
  setFetch(fetch);
  const res = await publishViaScheduler(env, "haya", "tech", TEXT, HASH, undefined, { slotKey: SLOT_HAYA });
  restoreFetch();
  check("clean dispatch -> ok via buffer", res.ok === true && res.leg === "buffer" && res.postId === "6bTESTBUFFERID00000000001", JSON.stringify(res));
  const rec = await readIntent(env, INTENT_HAYA);
  check("W-1+W-2: intent record exists, state queued", !!rec && rec.state === "queued", JSON.stringify(rec && { state: rec.state, leg: rec.leg }));
  check("intent: leg buffer, queue_id is the Buffer queue id (never a FB id in post_id)",
    !!rec && rec.leg === "buffer" && rec.queue_id === "6bTESTBUFFERID00000000001" && rec.post_id === null, JSON.stringify(rec && { leg: rec.leg, queue_id: rec.queue_id, post_id: rec.post_id }));
  check("intent: idempotency_key slot:{page}:{date}:{slot}:{hash}",
    !!rec && rec.idempotency_key === "slot:haya:2026-12-04:3:12345", JSON.stringify(rec && rec.idempotency_key));
  check("intent: intended_publish_at is dueAtMs (now+5m), source api_supplied, hold_deadline = dueAt + 120m + 10m",
    !!rec && rec.intended_publish_source === "api_supplied" && rec.max_delay_ms === 120 * MIN
      && rec.hold_deadline_utc === rec.intended_publish_at + 120 * MIN + 10 * MIN
      && Math.abs(rec.intended_publish_at - (rec.created_utc + 5 * MIN)) < 60_000,
    JSON.stringify(rec && { at: rec.intended_publish_at, src: rec.intended_publish_source, deadline: rec.hold_deadline_utc, created: rec.created_utc }));
  check("intent: story_hash + headline (first message line, stripped)",
    !!rec && rec.story_hash === HASH && rec.headline === HEADLINE, JSON.stringify(rec && { story_hash: rec.story_hash, headline: rec.headline }));
  check("intent: confirm_mode feedscan, dedupes false, hold_count 0",
    !!rec && rec.confirm_mode === "feedscan" && rec.dedupes === false && rec.hold_count === 0, JSON.stringify(rec && { confirm_mode: rec.confirm_mode, dedupes: rec.dedupes, hold_count: rec.hold_count }));
}

// ---------- fixture 6: W-1 fail-closed ----------
{
  const env = mockEnv();
  env.KAHWA_STATE = mockKV(0); // every intent put throws (W-1 is the first)
  const fetch = legFetch({});
  setFetch(fetch);
  const { ret: res, lines } = await captureLogs(() =>
    publishViaScheduler(env, "haya", "tech", TEXT, HASH, undefined, { slotKey: SLOT_HAYA }));
  restoreFetch();
  check("fixture 6: intent-put failure -> dispatch refused, zero leg calls",
    res.ok === false && res.reason === "intent write failed" && fetch.calls.length === 0,
    JSON.stringify({ ok: res.ok, reason: res.reason, calls: fetch.calls.length }));
  check("fixture 6: intent_write_fail logged", lines.some((l) => l.includes("intent_write_fail")), lines.filter((l) => l.includes("intent_")).join(" | "));
}

// ---------- fixture 7: Graph direct collapses intended -> delivered ----------
{
  const env = mockEnv(); // FB_PAGE_ID_TECH/TOKEN are in the defaults, so the graph leg attempts
  const fetch = legFetch({ graphOk: "FB123456" });
  setFetch(fetch);
  const res = await publishViaScheduler(env, "haya", "tech", TEXT, HASH, undefined, { slotKey: SLOT_HAYA });
  restoreFetch();
  check("fixture 7: graph direct -> ok, leg graph-api, real FB id", res.ok === true && res.leg === "graph-api" && res.postId === "FB123456", JSON.stringify(res));
  const rec = await readIntent(env, INTENT_HAYA);
  check("fixture 7: intent collapses to delivered with the real FB id",
    !!rec && rec.state === "delivered" && rec.post_id === "FB123456" && typeof rec.delivered_at_utc_ms === "number" && rec.confirm_mode === "postid",
    JSON.stringify(rec && { state: rec.state, post_id: rec.post_id, confirm_mode: rec.confirm_mode }));
}

// ---------- fixture 8: Status200 success with null postId -> queued, queue_id null ----------
{
  const env = mockEnv({
    BUFFER_API_KEY: undefined, // Buffer unconfigured so the walk reaches Status200
    STATUS200_ENDPOINT: "https://status200.example/api/v2/posts", STATUS200_API_KEY: "s200key",
  });
  delete env.BUFFER_API_KEY;
  const fetch = legFetch({ status200: { endpoint: "https://status200.example/api/v2/posts" } });
  setFetch(fetch);
  const res = await publishViaScheduler(env, "news", "news", TEXT, HASH, undefined, { slotKey: "slot:news:2026-12-04:3" });
  restoreFetch();
  check("fixture 8: status200 -> ok, leg status200, postId null", res.ok === true && res.leg === "status200" && res.postId === null, JSON.stringify(res));
  const rec = await readIntent(env, "kahwa:intent:news:2026-12-04:3");
  check("fixture 8: intent is queued with queue_id null (never a phantom)",
    !!rec && rec.state === "queued" && rec.queue_id === null && rec.leg === "status200",
    JSON.stringify(rec && { state: rec.state, queue_id: rec.queue_id, leg: rec.leg }));
}

// ---------- W-2 upgrade failure is fail-open (dispatch stands) ----------
{
  const env = mockEnv();
  env.KAHWA_STATE = mockKV(1); // W-1 put succeeds; the W-2 upgrade put throws (both retries)
  const fetch = legFetch({});
  setFetch(fetch);
  const { ret: res, lines } = await captureLogs(() =>
    publishViaScheduler(env, "haya", "tech", TEXT, HASH, undefined, { slotKey: SLOT_HAYA }));
  restoreFetch();
  check("W-2 failure -> dispatch still ok (fail-open, post already accepted)",
    res.ok === true && res.leg === "buffer", JSON.stringify(res));
  check("W-2 failure -> intent_upgrade_fail logged", lines.some((l) => l.includes("intent_upgrade_fail")), lines.filter((l) => l.includes("intent_")).join(" | "));
  const rec = await readIntent(env, INTENT_HAYA);
  check("W-2 failure -> record stays intended (Crash C: phantom rule's second witness bounds it)",
    !!rec && rec.state === "intended" && rec.queue_id === null, JSON.stringify(rec && { state: rec.state }));
}

// ---------- fixture 1: hold while queued (feed scan skipped) ----------
{
  const env = mockEnv();
  seedSlot(env);
  seedIntent(env); // queued, hold_deadline ~now+135m (future)
  const stub = stubGraphFeed([post(0, 5 * MIN, "unrelated tennis news")]);
  const { lines } = await captureLogs(() => sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]));
  restoreFetch();
  const rec = await readIntent(env, INTENT_KEY_SPORTS);
  const slot = JSON.parse(env.KAHWA_STATE.store.get(SLOT_KEY));
  check("fixture 1: feed scan SKIPPED while queued (0 feed GETs)", stub.feedGets === 0, JSON.stringify({ feedGets: stub.feedGets }));
  check("fixture 1: sweep_intent_hold logged, reason queued_not_due", lines.some((l) => l.includes("sweep_intent_hold") && l.includes("queued_not_due")), lines.filter((l) => l.includes("intent")).join(" | "));
  check("fixture 1: hold_count incremented to 1", !!rec && rec.hold_count === 1 && rec.state === "queued", JSON.stringify(rec && { hold_count: rec.hold_count, state: rec.state }));
  check("fixture 1: no downgrade, no re-fire (slot record untouched, no sweep_no_token)",
    slot.status === "failed" && !lines.some((l) => l.includes("sweep_no_token") || l.includes("sweep_refire")),
    JSON.stringify({ status: slot.status, refire: lines.filter((l) => l.includes("sweep_no_token") || l.includes("sweep_refire")) }));
}

// ---------- fixture 1b: 3rd consecutive hold escalates (alert-only) ----------
{
  const env = mockEnv();
  seedSlot(env);
  seedIntent(env, { hold_count: 2 }); // third hold this sweep
  stubGraphFeed([post(0, 5 * MIN, "unrelated tennis news")]);
  const { lines } = await captureLogs(() => sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]));
  restoreFetch();
  const rec = await readIntent(env, INTENT_KEY_SPORTS);
  const flag = await env.KAHWA_STATE.get(sweepHoldEscalatedKey(DATE, 1), "json");
  check("fixture 1b: hold_count reaches 3", !!rec && rec.hold_count === 3, JSON.stringify(rec && rec.hold_count));
  check("fixture 1b: sweep_feed_check_unresolved logged with reason queued_not_due",
    lines.some((l) => l.includes("sweep_feed_check_unresolved") && l.includes("queued_not_due")), lines.filter((l) => l.includes("unresolved")).join(" | "));
  check("fixture 1b: sweep_hold_escalated flag set", !!flag && flag.reason === "queued_not_due", JSON.stringify(flag));
  check("fixture 1b: alert-only — still no re-fire", !lines.some((l) => l.includes("sweep_no_token") || l.includes("sweep_refire")), lines.filter((l) => l.includes("sweep_")).join(" | "));
}

// ---------- fixture 2: verified-done after publish (feed-scan promotion) ----------
{
  const env = mockEnv();
  seedSlot(env);
  const now = Date.now();
  seedIntent(env, {
    created_utc: now - 200 * MIN, queued_at: now - 200 * MIN,
    intended_publish_at: now - 195 * MIN, hold_deadline_utc: now - 60 * MIN, // past deadline: stale path runs the scan
  });
  const stub = stubGraphFeed([post(0, 30 * MIN, "roundup: " + TITLE), post(1, 60 * MIN, "older story")]);
  const { lines } = await captureLogs(() => sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]));
  restoreFetch();
  const rec = await readIntent(env, INTENT_KEY_SPORTS);
  const slot = JSON.parse(env.KAHWA_STATE.store.get(SLOT_KEY));
  check("fixture 2: feed scan ran (past deadline, confirmation attempted)", stub.feedGets > 0, JSON.stringify({ feedGets: stub.feedGets }));
  check("fixture 2: intent promoted queued -> delivered, post_id stays null (feed scan carries no id)",
    !!rec && rec.state === "delivered" && rec.post_id === null && typeof rec.delivered_at_utc_ms === "number",
    JSON.stringify(rec && { state: rec.state, post_id: rec.post_id }));
  check("fixture 2: intent_delivered_observed logged", lines.some((l) => l.includes("intent_delivered_observed")), lines.filter((l) => l.includes("intent")).join(" | "));
  check("fixture 2: slot record done + verified fb-id, no re-fire",
    slot.status === "done" && slot.verified === "fb-id" && !lines.some((l) => l.includes("sweep_no_token")),
    JSON.stringify({ status: slot.status, verified: slot.verified }));
}

// ---------- fixture 3: stale -> one re-run (exactly one submit) ----------
{
  const env = mockEnv();
  seedSlot(env);
  const now = Date.now();
  seedIntent(env, {
    created_utc: now - 200 * MIN, queued_at: now - 200 * MIN,
    intended_publish_at: now - 195 * MIN, hold_deadline_utc: now - 60 * MIN,
  });
  stubGraphFeed([post(0, 30 * MIN, "unrelated tennis news")]); // confirmed miss, coverage proven
  const { lines } = await captureLogs(() => sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]));
  restoreFetch();
  const rec = await readIntent(env, INTENT_KEY_SPORTS);
  const refires = lines.filter((l) => l.includes("sweep_no_token"));
  check("fixture 3: intent marked failed", !!rec && rec.state === "failed", JSON.stringify(rec && rec.state));
  check("fixture 3: intent_stale_refire logged, reason stale", lines.some((l) => l.includes("intent_stale_refire") && l.includes("stale")), lines.filter((l) => l.includes("intent")).join(" | "));
  check("fixture 3: exactly ONE re-fire attempt (one sweep_no_token, runSlot then aborts on WORKER_ENABLED=false)",
    refires.length === 1, JSON.stringify({ refires: refires.length }));
}

// ---------- fixture 4: phantom (crash before queue) -> re-run permitted ----------
{
  const env = mockEnv();
  seedSlot(env); // status failed, no post_id, no sched_leg — no successful leg
  const now = Date.now();
  seedIntent(env, {
    state: "intended", leg: null, queue_id: null, queued_at: null,
    created_utc: now - 10 * MIN, // past DISPATCH_GRACE (5 min)
    intended_publish_at: now - 5 * MIN, hold_deadline_utc: now + 125 * MIN,
  });
  stubGraphFeed([post(0, 30 * MIN, "unrelated tennis news")]); // confirmed miss
  const { lines } = await captureLogs(() => sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]));
  restoreFetch();
  const rec = await readIntent(env, INTENT_KEY_SPORTS);
  const refires = lines.filter((l) => l.includes("sweep_no_token"));
  check("fixture 4: intent marked failed (phantom rule)", !!rec && rec.state === "failed", JSON.stringify(rec && rec.state));
  check("fixture 4: intent_stale_refire logged, reason phantom", lines.some((l) => l.includes("intent_stale_refire") && l.includes("phantom")), lines.filter((l) => l.includes("intent")).join(" | "));
  check("fixture 4: exactly ONE re-fire attempt", refires.length === 1, JSON.stringify({ refires: refires.length }));
}

// ---------- fixture 5: phantom, second witness blocks (Crash C) ----------
{
  const env = mockEnv();
  seedSlot(env, { status: "done", sched_leg: "buffer", post_id: "6bTESTBUFFERID00000000001" }); // a leg genuinely queued (W-2 write failed)
  const now = Date.now();
  seedIntent(env, {
    state: "intended", leg: null, queue_id: null, queued_at: null,
    created_utc: now - 10 * MIN, // past DISPATCH_GRACE
    intended_publish_at: now - 5 * MIN, hold_deadline_utc: now + 125 * MIN,
  });
  const stub = stubGraphFeed([post(0, 30 * MIN, "unrelated tennis news")]);
  const { lines } = await captureLogs(() => sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]));
  restoreFetch();
  const rec = await readIntent(env, INTENT_KEY_SPORTS);
  check("fixture 5: NO re-run — slot stays held (no sweep_no_token)", !lines.some((l) => l.includes("sweep_no_token") || l.includes("sweep_refire")), lines.filter((l) => l.includes("sweep_")).join(" | "));
  check("fixture 5: feed scan skipped (held before verify)", stub.feedGets === 0, JSON.stringify({ feedGets: stub.feedGets }));
  check("fixture 5: intent stays intended, hold_count 1, reason phantom_blocked_by_witness",
    !!rec && rec.state === "intended" && rec.hold_count === 1 && lines.some((l) => l.includes("phantom_blocked_by_witness")),
    JSON.stringify(rec && { state: rec.state, hold_count: rec.hold_count }));
}

// ---------- §10.2 regression: NO intent record -> old code re-fires (the duplicate) ----------
{
  const env = mockEnv();
  seedSlot(env); // slot record only — no intent record (pre-fix behaviour)
  const stub = stubGraphFeed([post(0, 30 * MIN, "unrelated tennis news")]); // confirmed miss
  const { lines } = await captureLogs(() => sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]));
  restoreFetch();
  const refires = lines.filter((l) => l.includes("sweep_no_token"));
  check("§10.2: no intent -> feed scan RUNS (the old path)", stub.feedGets > 0, JSON.stringify({ feedGets: stub.feedGets }));
  check("§10.2: no intent -> confirmed miss re-fires (the exact duplicate this finding describes)",
    refires.length === 1, JSON.stringify({ refires: refires.length }));
  check("§10.2: no intent -> no sweep_intent_hold line", !lines.some((l) => l.includes("sweep_intent_hold")), lines.filter((l) => l.includes("intent")).join(" | "));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
