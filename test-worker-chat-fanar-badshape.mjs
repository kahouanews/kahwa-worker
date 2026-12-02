// Mock test of the Fanar 200-badshape fix in POST /chat (worker.js).
//   2026-11-13, Path A probe (pipeline 114, 19:37:09Z): the Fanar leg
//   failed a small prompt with llm_chat_fail {status:200} — Fanar
//   answered HTTP 200 with an unusable body — and the old code logged
//   only the status, so a short reply, an empty body, a gateway shed
//   and a content filter were indistinguishable. Fix under test:
//   (1) callOpenAIChatRaw classifies the 200 payload (extractChatText)
//   into a named shape and the walker logs llm_chat_badshape + carries
//   the shape into the 502 legs array; (2) transient gateway shapes
//   (empty_choices, error_payload) get exactly ONE immediate retry;
//   content shapes (short/empty/null) are never retried; (3) the
//   spec-legal content-parts form is accepted (text parts joined).
//   Shapes follow Fanar's official schema (api.fanar.qa/openapi.json):
//   content may be a string, an array of parts, or null; finish_reason
//   is stop|length|tool_calls|content_filter|function_call; errors are
//   { error: { code, message, status } }.
// Run: node test-worker-chat-fanar-badshape.mjs
// Stubs: global fetch (leg providers), KV, env, AI binding. No network,
// no real secrets (FANAR_API_KEY here is a fake test value, mock only).
import worker from "./worker.js";

const GLUE = "test-glue-key-123";
const FANAR_URL = "https://api.fanar.qa/v1/chat/completions";
const OK_TEXT = '{"stories": [{"title": "test"}], "ok": true}';

let fetchLog = [];
let fanarMode = "ok"; // ok | short | empty | null | nochoices | error | parts | parts-short | filter | no-message | reasoning-only | retry-ok
let fanarCalls = 0;

function fanarBody() {
  fanarCalls++;
  switch (fanarMode) {
    case "short": return { choices: [{ message: { content: "Hello!" }, finish_reason: "stop" }] };
    case "empty": return { choices: [{ message: { content: "" }, finish_reason: "stop" }] };
    case "null": return { choices: [{ message: { content: null }, finish_reason: "stop" }] };
    case "nochoices": return { choices: [] };
    case "error": return { error: { code: "overloaded", message: "Service overloaded", status: 503 } };
    case "parts": return { choices: [{ message: { content: [{ type: "text", text: OK_TEXT }] }, finish_reason: "stop" }] };
    case "parts-short": return { choices: [{ message: { content: [{ type: "text", text: "Hi!" }] }, finish_reason: "stop" }] };
    case "filter": return { choices: [{ message: { content: null }, finish_reason: "content_filter" }] };
    case "no-message": return { choices: [{}] };
    case "reasoning-only": return { choices: [{ message: { content: null, reasoning_content: "some thinking trace" }, finish_reason: "stop" }] };
    case "retry-ok":
      if (fanarCalls === 1) return { choices: [] };
      return { choices: [{ message: { content: OK_TEXT }, finish_reason: "stop" }] };
    default: return { choices: [{ message: { content: OK_TEXT }, finish_reason: "stop" }] };
  }
}

globalThis.fetch = async (url, init) => {
  const u = String(url);
  fetchLog.push(u);
  if (u === FANAR_URL) {
    return new Response(JSON.stringify(fanarBody()), { status: 200, headers: { "Content-Type": "application/json" } });
  }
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

const mockAI = { run: async () => ({ response: OK_TEXT }) };

function baseEnv(extra = {}) {
  return {
    KAHWA_GLUE_TRIGGER_KEY: GLUE,
    FANAR_TEST_ENABLED: "true",
    FANAR_API_KEY: "test-fanar-key",
    ...extra,
  };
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

function fanarAttempt(json) {
  return (json.legs || []).find((l) => l.id === "fanar");
}

function breakersOf(kv) {
  const raw = kv.store.get("kahwa:llm-breakers");
  return raw ? JSON.parse(raw) : {};
}

const smallMsg = [{ role: "user", content: 'Return ONLY JSON: {"stories": []}' }];
// The probe's 19:37 small prompt — the exact input that failed live.
const greetMsg = [{ role: "user", content: "Say hello in one short sentence." }];

let pass = 0, fail = 0;
function check(name, cond, extra = "") {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name} ${extra}`); }
}

function reset(mode) {
  fetchLog = []; fanarCalls = 0; fanarMode = mode;
  return makeKv();
}

// T1: short reply ("Hello!", 6 chars) — the 19:37:09Z failure, reproduced.
// Named badshape short_reply, NOT retried. F-17-1 (Opus part 17, APPLY21):
// a status-200 content shape is NOT leg ill-health, so it records NO
// breaker failure (pre-APPLY21 this asserted one failure — the old rule
// shared the breaker with callLLM and disabled a healthy leg).
{
  const kv = reset("short");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: greetMsg });
  const a = fanarAttempt(r.json);
  check("T1: short reply is 502", r.status === 502, `status=${r.status}`);
  check("T1: reason names badshape short_reply (len 6)", a && a.reason === "badshape short_reply (len 6) (finish_reason stop)", JSON.stringify(a));
  check("T1: short reply NOT retried (1 fetch)", fetchLog.filter((u) => u === FANAR_URL).length === 1, `fetches=${fetchLog.length}`);
  check("T1: short reply records NO breaker failure (F-17-1)", !breakersOf(kv).fanar, JSON.stringify(breakersOf(kv)));
}

// T2: empty-string content.
{
  const kv = reset("empty");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  const a = fanarAttempt(r.json);
  check("T2: reason names badshape empty_content (len 0)", a && a.reason === "badshape empty_content (len 0) (finish_reason stop)", JSON.stringify(a));
  check("T2: empty content NOT retried (1 fetch)", fetchLog.filter((u) => u === FANAR_URL).length === 1, `fetches=${fetchLog.length}`);
}

// T3: null content (spec-legal per Fanar's schema).
{
  const kv = reset("null");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  const a = fanarAttempt(r.json);
  check("T3: reason names badshape null_content (len 0)", a && a.reason === "badshape null_content (len 0) (finish_reason stop)", JSON.stringify(a));
  check("T3: null content NOT retried (1 fetch)", fetchLog.filter((u) => u === FANAR_URL).length === 1, `fetches=${fetchLog.length}`);
}

// T4: content_filter finish_reason + null content — the shape AND the
// finish reason are both named, so a filter is never confused with an
// empty body again.
{
  const kv = reset("filter");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  const a = fanarAttempt(r.json);
  check("T4: reason names null_content + content_filter", a && a.reason === "badshape null_content (len 0) (finish_reason content_filter)", JSON.stringify(a));
}

// T5: empty choices — transient gateway shed: exactly ONE retry,
// still one breaker failure (the retry does not double-count).
{
  const kv = reset("nochoices");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  const a = fanarAttempt(r.json);
  check("T5: reason names badshape empty_choices", a && a.reason === "badshape empty_choices", JSON.stringify(a));
  check("T5: empty choices retried exactly once (2 fetches)", fetchLog.filter((u) => u === FANAR_URL).length === 2, `fetches=${fetchLog.length}`);
  check("T5: one breaker failure recorded (not two)", breakersOf(kv).fanar && breakersOf(kv).fanar.failures === 1, JSON.stringify(breakersOf(kv)));
}

// T6: 200 + { error } payload (off-spec gateway shed): retried once,
// error code carried into the reason.
{
  const kv = reset("error");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  const a = fanarAttempt(r.json);
  check("T6: reason names badshape error_payload [overloaded]", a && a.reason === "badshape error_payload [overloaded]", JSON.stringify(a));
  check("T6: error payload retried exactly once (2 fetches)", fetchLog.filter((u) => u === FANAR_URL).length === 2, `fetches=${fetchLog.length}`);
}

// T7: retry heals — first call empty choices, second call valid:
// Fanar answers, NO breaker entry at all.
{
  const kv = reset("retry-ok");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  check("T7: retry heals, small prompt served by fanar", r.status === 200 && r.json.leg === "fanar", `status=${r.status} leg=${r.json.leg}`);
  check("T7: two fetches (retry used)", fetchLog.filter((u) => u === FANAR_URL).length === 2, `fetches=${fetchLog.length}`);
  check("T7: no breaker entry after healed retry", !breakersOf(kv).fanar, JSON.stringify(breakersOf(kv)));
}

// T8: content as an array of text parts (spec-legal) is accepted.
{
  const kv = reset("parts");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  check("T8: content-parts accepted, served by fanar", r.status === 200 && r.json.leg === "fanar", `status=${r.status} leg=${r.json.leg}`);
  check("T8: one fetch (no retry needed)", fetchLog.filter((u) => u === FANAR_URL).length === 1, `fetches=${fetchLog.length}`);
}

// T9: parts form with a short join is still a short reply.
{
  const kv = reset("parts-short");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  const a = fanarAttempt(r.json);
  check("T9: short parts join names badshape short_reply (len 3)", a && a.reason === "badshape short_reply (len 3) (finish_reason stop)", JSON.stringify(a));
}

// T10: regression — a valid long reply still works, one fetch, no breaker.
{
  const kv = reset("ok");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  check("T10: valid reply served by fanar", r.status === 200 && r.json.leg === "fanar", `status=${r.status} leg=${r.json.leg}`);
  check("T10: one fetch, no breaker entry", fetchLog.filter((u) => u === FANAR_URL).length === 1 && !breakersOf(kv).fanar, `fetches=${fetchLog.length} breakers=${JSON.stringify(breakersOf(kv))}`);
}

// T11: the 19:37 small call end-to-end — Fanar short-replies, the walk
// falls through to Workers AI, which answers (same as pipeline 114,
// except the failure is now named in the log instead of bare 200).
{
  const kv = reset("short");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv, AI: mockAI }, { messages: greetMsg });
  check("T11: short fanar reply falls through to workers-ai", r.status === 200 && r.json.leg === "workers-ai", `status=${r.status} leg=${r.json.leg}`);
  check("T11: fanar fetched exactly once", fetchLog.filter((u) => u === FANAR_URL).length === 1, `fetches=${fetchLog.length}`);
}

// T12: choices[0] without a message object.
{
  const kv = reset("no-message");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  const a = fanarAttempt(r.json);
  check("T12: reason names badshape no_message", a && a.reason === "badshape no_message", JSON.stringify(a));
}

// T13: reasoning_content but no usable content — recorded as
// reasoning_only, and the thinking text is NEVER used as the answer.
{
  const kv = reset("reasoning-only");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  const a = fanarAttempt(r.json);
  check("T13: reason names badshape reasoning_only (len 0)", a && a.reason === "badshape reasoning_only (len 0) (finish_reason stop)", JSON.stringify(a));
  check("T13: thinking text never served as the answer", r.status === 502, `status=${r.status}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
