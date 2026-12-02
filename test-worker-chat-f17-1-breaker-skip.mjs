// F-17-1 (Opus part 17, P1): status-200 content shapes must NOT count
// toward the shared callLLM/callLLMChat breaker. Three unusable /chat
// answers (short_reply, empty_content, null_content, reasoning_only)
// used to open the breaker for 15 min and disable a healthy leg for the
// slot writer too. Gateway shapes (empty_choices, error_payload) and
// malformed bodies (bad_json, no_message) still count.
// Run: node test-worker-chat-f17-1-breaker-skip.mjs
// Stubs: global fetch (leg providers), KV, env. No network, no secrets.
import worker from "./worker.js";

const GLUE = "test-glue-key-123";
const FANAR_URL = "https://api.fanar.qa/v1/chat/completions";
const OK_TEXT = '{"stories": [{"title": "test"}], "ok": true}';

let fetchLog = [];
let fanarMode = "ok";
let fanarCalls = 0;

function fanarBody() {
  fanarCalls++;
  switch (fanarMode) {
    case "short": return { choices: [{ message: { content: "Hello!" }, finish_reason: "stop" }] };
    case "empty": return { choices: [{ message: { content: "" }, finish_reason: "stop" }] };
    case "null": return { choices: [{ message: { content: null }, finish_reason: "stop" }] };
    case "nochoices": return { choices: [] };
    case "no-message": return { choices: [{}] };
    case "reasoning-only": return { choices: [{ message: { content: null, reasoning_content: "some thinking trace" }, finish_reason: "stop" }] };
    default: return { choices: [{ message: { content: OK_TEXT }, finish_reason: "stop" }] };
  }
}

globalThis.fetch = async (url) => {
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

// Capture structured log lines (worker log() writes JSON to console.log).
const origLog = console.log;
let logLines = [];
console.log = (...a) => { logLines.push(a.join(" ")); origLog(...a); };
function chatFailLogs() {
  return logLines.map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter((o) => o && o.event === "llm_chat_fail");
}

let pass = 0, fail = 0;
function check(name, cond, extra = "") {
  if (cond) { pass++; origLog(`PASS: ${name}`); }
  else { fail++; origLog(`FAIL: ${name} ${extra}`); }
}

function reset(mode) {
  fetchLog = []; fanarCalls = 0; fanarMode = mode; logLines = [];
  return makeKv();
}

// T1: three short_reply answers must NOT touch the breaker at all.
{
  const kv = reset("short");
  for (let i = 0; i < 3; i++) {
    const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
    check(`T1.${i + 1}: short reply is 502`, r.status === 502, `status=${r.status}`);
  }
  check("T1: no fanar breaker entry after 3x short_reply", !breakersOf(kv).fanar, JSON.stringify(breakersOf(kv)));
  const fails = chatFailLogs().filter((o) => o.leg === "fanar");
  check("T1: 3 llm_chat_fail lines logged", fails.length === 3, `n=${fails.length}`);
  check("T1: log shows breakerSkipped + prev values (0/0)", fails.every((o) => o.breakerSkipped === "content shape" && o.failures === 0 && o.openUntil === 0), JSON.stringify(fails));
}

// T2: three empty_content answers — same, no breaker entry.
{
  const kv = reset("empty");
  for (let i = 0; i < 3; i++) await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  check("T2: no fanar breaker entry after 3x empty_content", !breakersOf(kv).fanar, JSON.stringify(breakersOf(kv)));
}

// T3: three null_content answers — same, no breaker entry.
{
  const kv = reset("null");
  for (let i = 0; i < 3; i++) await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  check("T3: no fanar breaker entry after 3x null_content", !breakersOf(kv).fanar, JSON.stringify(breakersOf(kv)));
}

// T4: three reasoning_only answers — same, no breaker entry.
{
  const kv = reset("reasoning-only");
  for (let i = 0; i < 3; i++) await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  check("T4: no fanar breaker entry after 3x reasoning_only", !breakersOf(kv).fanar, JSON.stringify(breakersOf(kv)));
}

// T5 (control): three empty_choices (gateway shed) MUST still open the breaker.
{
  const kv = reset("nochoices");
  for (let i = 0; i < 3; i++) await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  const b = breakersOf(kv).fanar;
  check("T5: 3x empty_choices records failures=3", b && b.failures === 3, JSON.stringify(breakersOf(kv)));
  check("T5: 3x empty_choices opens the breaker", b && b.openUntil > Date.now(), JSON.stringify(b));
  check("T5: gateway log has NO breakerSkipped", chatFailLogs().filter((o) => o.leg === "fanar").every((o) => o.breakerSkipped === undefined), JSON.stringify(chatFailLogs()));
  const r4 = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  const a4 = fanarAttempt(r4.json);
  check("T5: 4th call skips fanar (breaker OPEN)", a4 && a4.outcome === "skip" && String(a4.reason || "").startsWith("breaker OPEN until"), JSON.stringify(a4));
}

// T6 (control): three no_message (malformed body) MUST still open the breaker.
{
  const kv = reset("no-message");
  for (let i = 0; i < 3; i++) await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  const b = breakersOf(kv).fanar;
  check("T6: 3x no_message records failures=3", b && b.failures === 3, JSON.stringify(breakersOf(kv)));
  check("T6: 3x no_message opens the breaker", b && b.openUntil > Date.now(), JSON.stringify(b));
}

// T7: content shape after a pre-existing breaker entry — the log must show
// the PREVIOUS failures/openUntil, never the incremented pair.
{
  const kv = reset("short");
  kv.store.set("kahwa:llm-breakers", JSON.stringify({ fanar: { failures: 2, openUntil: 0 } }));
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  check("T7: short reply is 502", r.status === 502, `status=${r.status}`);
  const b = breakersOf(kv).fanar;
  check("T7: pre-existing failures=2 untouched by content shape", b && b.failures === 2 && b.openUntil === 0, JSON.stringify(b));
  const f = chatFailLogs().filter((o) => o.leg === "fanar");
  check("T7: log shows prev failures=2 + breakerSkipped", f.length === 1 && f[0].failures === 2 && f[0].openUntil === 0 && f[0].breakerSkipped === "content shape", JSON.stringify(f));
}

console.log = origLog;
origLog(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
