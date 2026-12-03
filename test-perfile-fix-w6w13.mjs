// test-perfile-fix-w6w13.mjs — regression tests for wave-6 agent w6w13
// (kahwa-worker worker.js L2010–2247, chat legs). Fixes implemented:
//   w15-F01: extractChatText discards a usable choice when the body also
//     carries an error object — a usable choice now wins; error_payload
//     applies only when no usable choice exists (as the shape glossary
//     above extractChatText already promised).
//   w15-F02: callGeminiRaw treats every 429 as daily exhaustion — a 429
//     whose error body names a per-minute limit (quotaId "...PerMinute..."
//     or "...requests per minute") is now transient; per-day, generic and
//     unreadable bodies keep the old daily reading.
//   w15-F03: callGeminiRaw / callWorkersAIRaw return bare {ok:false,
//     status:200} for invalid text — both now carry badShape +
//     contentLen (empty_content / short_reply, same vocabulary as
//     extractChatText) so the /chat walker logs llm_chat_badshape.
//     (JSON mode staying hardcoded in callGeminiRaw is NOT changed here:
//     caller-selected JSON mode is a design question, still trio-queued.)
//   w15-F04: callOpenAIChatRaw's single 30 s timer was shared across both
//     attempts — each attempt now gets its own 30 s timer (2 x 30 s still
//     fits the 80 s chat chain budget, LLM_CHAT_BUDGET_MS).
//   N1 (new): extractChatText string-empty branch returned empty_content
//     even with reasoning_content — now reasoning_only, matching the
//     array/null branches and the shape glossary.
// Part A drives the real /chat endpoint (same pattern as
// test-worker-chat-fanar-badshape.mjs). Part B proves F04 by extracting
// callOpenAIChatRaw verbatim from ./worker.js and running it with a
// 120 ms stubbed timeout (LLM_CHAT_TIMEOUT_MS is a module const, so the
// real 30 s timer cannot be shortened any other way; w15 precedent).
// No network, no keys, no secrets (all keys here are fake test values).
// Run: node test-perfile-fix-w6w13.mjs — exit 0 = pass, 1 = fail.
import worker from "./worker.js";
import { readFileSync } from "node:fs";

const GLUE = "test-glue-key-123";
const FANAR_URL = "https://api.fanar.qa/v1/chat/completions";
const OK_TEXT = '{"stories": [{"title": "test"}], "ok": true}';

let pass = 0, fail = 0;
function check(name, cond, extra = "") {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name} ${extra}`); }
}

// ---------- Part A: /chat end-to-end ----------
// W1-F1/W1-F7 (3 Dec 2026): minute opens live in isolate memory, so
// a per-minute 429 in T4 would still be cooling Gemini down when T5
// runs a millisecond later. The fake clock jumps past the 60 s
// minute cooldown between the two tests.
const realNow = Date.now;
let timeOffsetMs = 0;
Date.now = () => realNow() + timeOffsetMs;
let fetchLog = [];
let fanarMode = "ok";
let geminiMode = "ok";
let fanarCalls = 0, geminiCalls = 0;

function fanarBody() {
  fanarCalls++;
  switch (fanarMode) {
    case "error-usable": return { error: { code: "gateway_echo" },
      choices: [{ message: { content: OK_TEXT }, finish_reason: "stop" }] };
    case "error-only": return { error: { code: "overloaded", message: "Service overloaded" }, choices: [] };
    case "reasoning-empty": return { choices: [{ message: { content: "", reasoning_content: "some thinking" }, finish_reason: "stop" }] };
    default: return { choices: [{ message: { content: OK_TEXT }, finish_reason: "stop" }] };
  }
}

const PER_MIN_BODY = { error: { code: 429, status: "RESOURCE_EXHAUSTED",
  message: "Quota exceeded for quota metric 'GenerateContent requests' and limit 'GenerateContent requests per minute'. Please retry in 46s.",
  details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }] }] } };
const PER_DAY_BODY = { error: { code: 429, status: "RESOURCE_EXHAUSTED",
  message: "Quota exceeded for quota metric 'GenerateContent requests' and limit 'GenerateContent requests per day'.",
  details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }] } };

function geminiResp() {
  geminiCalls++;
  switch (geminiMode) {
    case "429-per-minute": return new Response(JSON.stringify(PER_MIN_BODY), { status: 429 });
    case "429-per-day": return new Response(JSON.stringify(PER_DAY_BODY), { status: 429 });
    case "empty-candidates": return new Response(JSON.stringify({ candidates: [] }), { status: 200 });
    case "short": return new Response(JSON.stringify(
      { candidates: [{ content: { parts: [{ text: "Hello!" }] } }] }), { status: 200 });
    default: return new Response(JSON.stringify(
      { candidates: [{ content: { parts: [{ text: OK_TEXT }] } }] }), { status: 200 });
  }
}

globalThis.fetch = async (url) => {
  const u = String(url);
  fetchLog.push(u);
  if (u === FANAR_URL) return new Response(JSON.stringify(fanarBody()), { status: 200 });
  if (u.includes("generativelanguage.googleapis.com")) return geminiResp();
  return new Response("not mocked", { status: 404 });
};

function makeKv() {
  const store = new Map();
  return {
    store,
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
  };
}

function baseEnv(extra = {}) {
  return { KAHWA_GLUE_TRIGGER_KEY: GLUE, ...extra };
}

async function callChat(env, body) {
  const req = new Request("https://kahwa-worker.test/chat", {
    method: "POST",
    headers: { Authorization: `Bearer ${GLUE}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = await worker.fetch(req, env, {});
  return { status: res.status, json: await res.json() };
}

function legAttempt(json, id) {
  return (json.legs || []).find((l) => l.id === id);
}

function breakersOf(kv) {
  const raw = kv.store.get("kahwa:llm-breakers");
  return raw ? JSON.parse(raw) : {};
}

const smallMsg = [{ role: "user", content: 'Return ONLY JSON: {"stories": []}' }];

function reset(fMode, gMode) {
  fetchLog = []; fanarCalls = 0; geminiCalls = 0;
  fanarMode = fMode; geminiMode = gMode;
  return makeKv();
}

// T1 (F01): error object + usable choice — the choice is served, no retry, no breaker.
{
  const kv = reset("error-usable", "ok");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv, FANAR_TEST_ENABLED: "true", FANAR_API_KEY: "test-fanar-key" }, { messages: smallMsg });
  check("T1 F01: error+usable choice served by fanar", r.status === 200 && r.json.leg === "fanar", `status=${r.status} leg=${r.json.leg}`);
  check("T1 F01: no retry spent (1 fetch)", fetchLog.filter((u) => u === FANAR_URL).length === 1, `fetches=${fetchLog.length}`);
  check("T1 F01: no breaker entry", !breakersOf(kv).fanar, JSON.stringify(breakersOf(kv)));
}

// T2 (F01 control): error object + NO usable choice — still error_payload, retried once.
{
  const kv = reset("error-only", "ok");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv, FANAR_TEST_ENABLED: "true", FANAR_API_KEY: "test-fanar-key" }, { messages: smallMsg });
  const a = legAttempt(r.json, "fanar");
  check("T2 F01: error-only still badshape error_payload [overloaded]", a && a.reason === "badshape error_payload [overloaded]", JSON.stringify(a));
  check("T2 F01: error-only still retried once (2 fetches)", fetchLog.filter((u) => u === FANAR_URL).length === 2, `fetches=${fetchLog.length}`);
}

// T3 (N1): string "" + reasoning_content — reasoning_only, not empty_content.
{
  const kv = reset("reasoning-empty", "ok");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv, FANAR_TEST_ENABLED: "true", FANAR_API_KEY: "test-fanar-key" }, { messages: smallMsg });
  const a = legAttempt(r.json, "fanar");
  check("T3 N1: reason names badshape reasoning_only (len 0)", a && a.reason === "badshape reasoning_only (len 0) (finish_reason stop)", JSON.stringify(a));
}

// T6 (F03a): Gemini 200 with empty candidates — named badshape, not bare 200.
{
  const kv = reset("ok", "empty-candidates");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv, GEMINI_API_KEY: "test-gemini-key" }, { messages: smallMsg });
  const a = legAttempt(r.json, "gemini-flashlite");
  check("T6 F03a: reason names badshape empty_content (len 0)", a && a.reason === "badshape empty_content (len 0)", JSON.stringify(a));
}

// T7 (F03a): Gemini 200 with a short reply — named badshape short_reply.
{
  const kv = reset("ok", "short");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv, GEMINI_API_KEY: "test-gemini-key" }, { messages: smallMsg });
  const a = legAttempt(r.json, "gemini-flashlite");
  check("T7 F03a: reason names badshape short_reply (len 6)", a && a.reason === "badshape short_reply (len 6)", JSON.stringify(a));
}

// T8/T9 (F03b): Workers AI invalid text — named badshape, not bare 200.
{
  const kv = reset("ok", "ok");
  const mockShort = { run: async () => ({ response: "Hi" }) };
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv, AI: mockShort }, { messages: smallMsg });
  const a = legAttempt(r.json, "workers-ai");
  check("T8 F03b: workers-ai short text names badshape short_reply (len 2)", a && a.reason === "badshape short_reply (len 2)", JSON.stringify(a));
}
{
  const kv = reset("ok", "ok");
  const mockEmpty = { run: async () => ({ response: "" }) };
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv, AI: mockEmpty }, { messages: smallMsg });
  const a = legAttempt(r.json, "workers-ai");
  check("T9 F03b: workers-ai empty text names badshape empty_content (len 0)", a && a.reason === "badshape empty_content (len 0)", JSON.stringify(a));
}

// T4 (F02, reworded by W1-F1): Gemini per-minute 429 — NOT daily
// exhaustion. A minute 429 writes NO breaker entry at all (no
// reliability count, no KV write); the 60 s open lives in isolate
// memory only. Runs after T6–T9 so the memory cooldown cannot
// pollute the 200-shape tests above.
{
  const kv = reset("ok", "429-per-minute");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv, GEMINI_API_KEY: "test-gemini-key" }, { messages: smallMsg });
  const a = legAttempt(r.json, "gemini-flashlite");
  check("T4 F02: per-minute 429 reason is plain http 429", a && a.reason === "http 429", JSON.stringify(a));
  const b = breakersOf(kv)["gemini-flashlite"];
  check("T4 F02: per-minute 429 writes no breaker entry", !b, JSON.stringify(b));
  check("T4 F02: per-minute 429 writes no quota KV entry either", !kv.store.get("kahwa:llm-quota"), kv.store.get("kahwa:llm-quota") || "");
  // An immediate second call skips Gemini on the in-memory
  // cooldown instead of calling it again.
  const r2 = await callChat({ ...baseEnv(), KAHWA_STATE: kv, GEMINI_API_KEY: "test-gemini-key" }, { messages: smallMsg });
  const a2 = legAttempt(r2.json, "gemini-flashlite");
  check("T4 F02: immediate re-call skips Gemini on the memory cooldown", a2 && a2.outcome === "skip" && String(a2.reason || "").startsWith("quota cooldown"), JSON.stringify(a2));
  check("T4 F02: re-call made no second Gemini fetch", geminiCalls === 1, `geminiCalls=${geminiCalls}`);
}

// Past the 60 s minute cooldown, so T5 can call Gemini again.
timeOffsetMs += 61000;

// T5 (F02 control, reworded by W1-F1/W1-F7): Gemini per-day 429 —
// still daily exhaustion until Pacific midnight (+60 s cushion +
// jitter), but a 429 is a scheduling signal, not a health signal:
// the reliability counter is NOT incremented (failures stays 0).
// The daily quota record persists with an hourly first probe.
{
  const kv = reset("ok", "429-per-day");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv, GEMINI_API_KEY: "test-gemini-key" }, { messages: smallMsg });
  const a = legAttempt(r.json, "gemini-flashlite");
  check("T5 F02: per-day 429 reason is daily quota exhausted", a && a.reason === "http 429 daily quota exhausted", JSON.stringify(a));
  const b = breakersOf(kv)["gemini-flashlite"];
  check("T5 F02: per-day 429 opens breaker past now, failures NOT counted", b && b.failures === 0 && b.openUntil > Date.now() && b.openUntil <= Date.now() + 24 * 3600 * 1000, JSON.stringify(b));
  const q = kv.store.get("kahwa:llm-quota") ? JSON.parse(kv.store.get("kahwa:llm-quota"))["gemini-flashlite"] : null;
  check("T5 F02: per-day 429 persists a daily quota record with hourly probe", q && q.class === "daily" && q.source === "quota_id" && q.nextProbeMs > Date.now() && q.nextProbeMs <= Date.now() + 3600 * 1000 + 60000, JSON.stringify(q));
}

// ---------- Part B: F04 — per-attempt timer, verbatim extraction ----------
// callOpenAIChatRaw is not exported, so the test extracts it verbatim from
// ./worker.js (same markers the scratch proof used) and runs it with a
// 120 ms stubbed LLM_CHAT_TIMEOUT_MS. Attempt 1 sheds after 70 ms; the
// retry needs 70 ms more. With the old shared timer the retry was aborted
// at 120 ms (status 0); with a per-attempt timer it succeeds.
{
  const SRC = readFileSync("./worker.js", "utf8");
  function slice(startMarker, endMarker) {
    const a = SRC.indexOf(startMarker);
    if (a < 0) throw new Error("start marker not found: " + startMarker);
    const b = endMarker ? SRC.indexOf(endMarker, a) : SRC.indexOf("\n}\n", a) + 3;
    if (b < 0) throw new Error("end marker not found: " + endMarker);
    return SRC.slice(a, b);
  }
  const chunks = [
    slice("function validChatText(t) {", null),
    slice("function extractChatText(data) {", "\n// Transient gateway shapes"),
    slice("const CHAT_RAW_RETRY_SHAPES", "\n\nasync function callOpenAIChatRaw("),
    slice("function nextMidnightUtcMs(nowMs) {", "\nfunction nextMidnightPacificMs"),
    slice("function nextMidnightPacificMs(nowMs) {", "\nfunction parseRetryAfter"),
    slice("function parseRetryAfter(v) {", "\n// Go duration strings"),
    slice("function parseGoDurationMs(v) {", "\n// Walk the ordered legs"),
    // W1-F1/W1-F7 (3 Dec 2026): callOpenAIChatRaw routes resetAt
    // through the shared clamp now — include it and the
    // Retry-After ms parser it uses.
    slice("function parseRetryAfterInfo(v, nowMs) {", "\nfunction parseRetryDelayMs"),
    slice("function clampBreakerOpen(o) {", "\n// W1-F7 §4.5"),
    slice("async function callOpenAIChatRaw(", "\n// /chat twin of callOpenAIChain"),
  ];
  const factory = new Function(
    `const LLM_CHAT_TIMEOUT_MS = 120;\nconst LLM_BREAKER_OPEN_MS = 900000;\nconst LLM_BREAKER_HONOUR_MAX_MS = 3600000;\nconst LLM_BREAKER_MAX_OPEN_MS = 86400000;\nconst log = () => {};\n${chunks.join("\n")}\nreturn { callOpenAIChatRaw };`
  );
  const { callOpenAIChatRaw } = factory();

  function delayedJson(ms, body, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException("aborted", "AbortError"));
      const t = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve(new Response(JSON.stringify(body), { status: 200 }));
      }, ms);
      const onAbort = () => { clearTimeout(t); reject(new DOMException("aborted", "AbortError")); };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
  let calls = 0;
  globalThis.fetch = (url, init) => {
    calls++;
    const body = calls === 1 ? { choices: [] }
      : { choices: [{ message: { content: OK_TEXT }, finish_reason: "stop" }] };
    return delayedJson(70, body, init?.signal);
  };
  const r = await callOpenAIChatRaw({}, "https://example.test/v1/chat/completions", "k", "m",
    [{ role: "user", content: "hi" }], 100, 0);
  check("T10 F04: slow shed + slow retry succeeds with per-attempt timer", r.ok === true && r.text === OK_TEXT && calls === 2, JSON.stringify(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
