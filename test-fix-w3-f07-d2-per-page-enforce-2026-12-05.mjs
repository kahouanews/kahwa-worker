// test-fix-w3-f07-d2-per-page-enforce-2026-12-05.mjs — D2 per-page enforce
// switches (Momo's order "كل واحدة مفتاح", 5 Dec 2026 14:40 CET; design
// w3-f07-bindings/D2-PER-PAGE-ENFORCE-DESIGN.md).
//
// KAHWA_BACKSTOP_MODE_<PAGE> (news|sports|haya) replaces the single
// global KAHWA_BACKSTOP_MODE as the mode source for that page:
// per-page wins over global; absent/empty per-page var falls back to
// the global; both absent = "shadow". A present-but-unrecognised
// value FAILS CLOSED: the sweep refuses to evaluate for that page
// (backstop_mode_unknown_fail_closed, no ledger read, no record
// write). "enforce" still behaves as shadow (enforce actions are NOT
// implemented — same as the global switch today).
//   node test-fix-w3-f07-d2-per-page-enforce-2026-12-05.mjs   (exit 0 = all pass)
import worker, {
  backstopFingerprint, backstopIdempotencyKey,
  backstopSweepEvaluate, backstopResetLedgerCache,
} from "./worker.js";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

// --- Live fixtures (same bytes as the TOKENFREE test, 4 Dec 2026) ---
const ORG = "6ae20e35308b90c0ffb63392";
const HAYA_CH = "6b083dab8541f09ecbb00ffe";
const TEXT_1235 = "💻 اختراق مزوّد تقنيات سجون أمريكية\n\nسرقت مجموعة حنظلة بيانات نزلاء في سجون محلية أمريكية بعد اختراق شركة «بروديجي سوليوشنز». وعرضت المجموعة تهديدات بالقنابل على الأجهزة اللوحية الخاصة بالنزلاء نتيجة لهذا الاختراق التقني.\n\n#هايا_تك";
const NODE_1235 = { id: "6b12b3e35437d3106072cff9", status: "sent", sentAt: "2026-12-04T12:35:46.000Z", dueAt: "2026-12-04T12:35:46.000Z", externalLink: "https://www.facebook.com/122114146473529208/posts/122116565691529208", text: TEXT_1235, channelId: HAYA_CH, createdAt: "2026-12-04T12:35:46.000Z", updatedAt: "2026-12-04T12:35:46.000Z", metricsUpdatedAt: "2026-12-04T12:36:51.000Z" };

const T0 = Date.parse("2026-12-04T12:30:46.000Z");
const DUE_1235 = Date.parse("2026-12-04T12:35:46.000Z");
const NOW_1240 = Date.parse("2026-12-04T12:40:00.000Z");

// --- Mocks (same shape as the TOKENFREE test) ---
function mockKV() {
  const store = new Map();
  return {
    store,
    async get(k, type) {
      const v = store.get(k);
      if (v === undefined) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); },
  };
}
function mockEnv(extra = {}) {
  return {
    KAHWA_STATE: mockKV(),
    KAHWA_BACKSTOP_MODE: "shadow",
    BUFFER_API_KEY: "test-key",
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
function bufferPostsBody(nodes, pageInfo = { hasNextPage: false, endCursor: null }) {
  return { data: { posts: { edges: nodes.map((node) => ({ node })), pageInfo } } };
}
function bufferFetch(nodes, { calls = null } = {}) {
  return async (url, opts) => {
    if (calls) calls.push({ url, body: opts?.body });
    if (url !== "https://api.buffer.com") return jsonResp({}, { status: 404 });
    const body = JSON.parse(String(opts?.body || "{}"));
    if (typeof body.query === "string" && body.query.includes("posts(")) {
      return jsonResp(bufferPostsBody(nodes));
    }
    return jsonResp({ errors: [{ message: "unexpected query" }] });
  };
}
async function makeRecord(env, overrides = {}) {
  const fp = await backstopFingerprint(TEXT_1235);
  const keyHex = await backstopIdempotencyKey("story-1235", "haya", "2026-12-04");
  return {
    version: 2, idempotency_key: keyHex, story_id: "story-1235", page: "haya", date: "2026-12-04",
    leg: "buffer", leg_post_id: NODE_1235.id, platform_post_id: null, channel_id: HAYA_CH,
    legs_attempted: ["buffer"], dispatch_mode: "scheduled", due_at: DUE_1235, dispatched_at: T0,
    fingerprint: fp, verdict: "unknown_pending", evidence_tier: "E2",
    evidence_snapshot: null, verdict_locked_at: null, requeue_count: 0, polls: [],
    ...overrides,
  };
}
async function putRecord(env) {
  const rec = await makeRecord(env);
  const key = await backstopIdempotencyKey("story-1235", "haya", "2026-12-04");
  await env.KAHWA_STATE.put(`backstop:haya:2026-12-04:${key}`, JSON.stringify(rec));
  return key;
}
async function readRecord(env, key) {
  return env.KAHWA_STATE.get(`backstop:haya:2026-12-04:${key}`, "json");
}
// Run one sweep with log capture; returns { verdict, calls, logs, recordAfter }.
async function runSweep(env, key) {
  backstopResetLedgerCache();
  const calls = [];
  setFetch(bufferFetch([NODE_1235], { calls }));
  const logs = [];
  const origLog = console.log;
  console.log = (...a) => { logs.push(a.join(" ")); };
  let v;
  try {
    v = await backstopSweepEvaluate(env, { page: "haya", date: "2026-12-04", slot: 3, state: { story_hash: "story-1235" }, nowMs: NOW_1240 });
  } finally {
    console.log = origLog;
    restoreFetch();
  }
  const recordAfter = key ? await readRecord(env, key) : null;
  return { verdict: v, calls, logs, recordAfter };
}
const hasLog = (logs, ev) => logs.some((l) => l.includes(ev));

// --- D2 cases ---
{
  const realNow = Date.now;
  Date.now = () => NOW_1240;
  try {
    // (1) Per-page "enforce" -> still shadow verdict + ignored logged (per page).
    {
      const env = mockEnv({ KAHWA_BACKSTOP_MODE_HAYA: "enforce" });
      const key = await putRecord(env);
      const r = await runSweep(env, key);
      check("per-page enforce -> shadow verdict + ignored logged", r.verdict?.verdict === "verified_posted" && hasLog(r.logs, "backstop_mode_enforce_ignored_shadow_only"), JSON.stringify({ verdict: r.verdict?.verdict, logs: r.logs.filter((l) => l.includes("backstop_mode")) }));
    }
    // (2) Per-page "shadow" + global "enforce" -> shadow, NO ignored log (per-page wins).
    {
      const env = mockEnv({ KAHWA_BACKSTOP_MODE: "enforce", KAHWA_BACKSTOP_MODE_HAYA: "shadow" });
      const key = await putRecord(env);
      const r = await runSweep(env, key);
      check("per-page shadow beats global enforce", r.verdict?.verdict === "verified_posted" && !hasLog(r.logs, "backstop_mode_enforce_ignored_shadow_only"), JSON.stringify({ verdict: r.verdict?.verdict, logs: r.logs.filter((l) => l.includes("backstop_mode")) }));
    }
    // (3) Global "enforce", no per-page var -> ignored logged (existing behaviour).
    {
      const env = mockEnv({ KAHWA_BACKSTOP_MODE: "enforce" });
      const key = await putRecord(env);
      const r = await runSweep(env, key);
      check("global enforce, no per-page -> ignored logged", r.verdict?.verdict === "verified_posted" && hasLog(r.logs, "backstop_mode_enforce_ignored_shadow_only"), JSON.stringify({ verdict: r.verdict?.verdict }));
    }
    // (4) Per-page "banana" -> FAIL CLOSED: null, zero fetches, no record write, fail-closed log.
    {
      const env = mockEnv({ KAHWA_BACKSTOP_MODE_HAYA: "banana" });
      const key = await putRecord(env);
      const r = await runSweep(env, key);
      check("per-page unknown -> null + zero fetches + fail-closed log", r.verdict === null && r.calls.length === 0 && hasLog(r.logs, "backstop_mode_unknown_fail_closed"), JSON.stringify({ verdict: r.verdict, calls: r.calls.length, logs: r.logs.filter((l) => l.includes("backstop_mode")) }));
      check("per-page unknown -> record untouched", r.recordAfter?.verdict === "unknown_pending" && !r.recordAfter?.verdict_locked_at && (r.recordAfter?.polls || []).length === 0, JSON.stringify({ verdict: r.recordAfter?.verdict, locked: !!r.recordAfter?.verdict_locked_at }));
    }
    // (5) Global "banana", no per-page var -> same fail-closed.
    {
      const env = mockEnv({ KAHWA_BACKSTOP_MODE: "banana" });
      const key = await putRecord(env);
      const r = await runSweep(env, key);
      check("global unknown, no per-page -> null + zero fetches + fail-closed log", r.verdict === null && r.calls.length === 0 && hasLog(r.logs, "backstop_mode_unknown_fail_closed"), JSON.stringify({ verdict: r.verdict, calls: r.calls.length }));
    }
    // (6) Neither var set -> shadow (default preserved).
    {
      const env = mockEnv();
      delete env.KAHWA_BACKSTOP_MODE;
      const key = await putRecord(env);
      const r = await runSweep(env, key);
      check("neither var set -> shadow default", r.verdict?.verdict === "verified_posted" && !hasLog(r.logs, "backstop_mode_enforce_ignored_shadow_only") && !hasLog(r.logs, "backstop_mode_unknown_fail_closed"), JSON.stringify({ verdict: r.verdict?.verdict }));
    }
    // (7) Per-page "ENFORCE" (uppercase) -> enforce-ignored log (case-insensitive).
    {
      const env = mockEnv({ KAHWA_BACKSTOP_MODE_HAYA: "ENFORCE" });
      const key = await putRecord(env);
      const r = await runSweep(env, key);
      check("per-page ENFORCE uppercase -> ignored logged", r.verdict?.verdict === "verified_posted" && hasLog(r.logs, "backstop_mode_enforce_ignored_shadow_only"), JSON.stringify({ verdict: r.verdict?.verdict }));
    }
    // (8) Per-page "" (empty) + global "enforce" -> enforce-ignored log (empty = unset).
    {
      const env = mockEnv({ KAHWA_BACKSTOP_MODE: "enforce", KAHWA_BACKSTOP_MODE_HAYA: "" });
      const key = await putRecord(env);
      const r = await runSweep(env, key);
      check("per-page empty + global enforce -> ignored logged", r.verdict?.verdict === "verified_posted" && hasLog(r.logs, "backstop_mode_enforce_ignored_shadow_only"), JSON.stringify({ verdict: r.verdict?.verdict }));
    }
    // (9) Another page's garbage does NOT affect this page (page scoping).
    {
      const env = mockEnv({ KAHWA_BACKSTOP_MODE_NEWS: "banana" });
      const key = await putRecord(env);
      const r = await runSweep(env, key);
      check("other page unknown -> this page evaluates normally", r.verdict?.verdict === "verified_posted" && !hasLog(r.logs, "backstop_mode_unknown_fail_closed"), JSON.stringify({ verdict: r.verdict?.verdict }));
    }
    // (10) Per-page " enforce " (padded) -> trimmed, enforce-ignored log.
    {
      const env = mockEnv({ KAHWA_BACKSTOP_MODE_HAYA: " enforce " });
      const key = await putRecord(env);
      const r = await runSweep(env, key);
      check("per-page padded enforce -> trimmed + ignored logged", r.verdict?.verdict === "verified_posted" && hasLog(r.logs, "backstop_mode_enforce_ignored_shadow_only"), JSON.stringify({ verdict: r.verdict?.verdict }));
    }
  } finally {
    Date.now = realNow;
  }
}

console.log(`\n# pass ${passed}`);
console.log(`# fail ${failed}`);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
