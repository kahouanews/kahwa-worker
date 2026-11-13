// Mock test of the Fanar 413 guard in POST /chat (worker.js).
//   2026-11-12, Sports pipeline #39: the morning-select /chat prompt
//   (thousands of tokens) made Fanar answer HTTP 413. Fix under test:
//   (1) /chat skips Fanar when the caller prompt exceeds
//   maxPromptChars (4000) — never truncates; (2) a 413 that still
//   arrives does not count toward the shared circuit breaker, so
//   large /chat prompts cannot disable Fanar for small slot prompts.
// Run: node test-worker-chat-fanar-413.mjs
// Stubs: global fetch (leg providers), KV, env, AI binding. No network,
// no real secrets (FANAR_API_KEY here is a fake test value, mock only).
import worker from "./worker.js";

const GLUE = "test-glue-key-123";
const FANAR_URL = "https://api.fanar.qa/v1/chat/completions";
const OK_TEXT = '{"stories": [{"title": "test"}], "ok": true}';

let fetchLog = [];
let fanarMode = "ok"; // "ok" | "413"

globalThis.fetch = async (url, init) => {
  const u = String(url);
  fetchLog.push(u);
  if (u === FANAR_URL) {
    if (fanarMode === "413") {
      return new Response(JSON.stringify({ error: { message: "payload too large" } }), { status: 413, headers: { "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: OK_TEXT } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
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

const smallMsg = [{ role: "user", content: 'Return ONLY JSON: {"stories": []}' }];
const largeMsg = [{ role: "user", content: "x".repeat(10000) }];

let pass = 0, fail = 0;
function check(name, cond, extra = "") {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name} ${extra}`); }
}

// A: large prompt skips Fanar, next leg (Workers AI) answers.
{
  fetchLog = []; fanarMode = "ok";
  const kv = makeKv();
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv, AI: mockAI }, { messages: largeMsg });
  check("A: large prompt returns 200", r.status === 200, JSON.stringify(r.json).slice(0, 200));
  check("A: large prompt served by workers-ai, not fanar", r.json.leg === "workers-ai", `leg=${r.json.leg}`);
  check("A: fanar never fetched for large prompt", !fetchLog.includes(FANAR_URL), `fetched=${fetchLog.join(",")}`);
}

// B: small prompt still reaches Fanar and its answer wins.
{
  fetchLog = []; fanarMode = "ok";
  const kv = makeKv();
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv, AI: mockAI }, { messages: smallMsg });
  check("B: small prompt returns 200", r.status === 200, JSON.stringify(r.json).slice(0, 200));
  check("B: small prompt served by fanar", r.json.leg === "fanar", `leg=${r.json.leg}`);
  check("B: fanar fetched once for small prompt", fetchLog.filter((u) => u === FANAR_URL).length === 1, `count=${fetchLog.filter((u) => u === FANAR_URL).length}`);
}

// C: a 413 does not poison the shared breaker — Fanar is retried on
// the next call, no breaker entry is recorded, and the 502 legs array
// names the 413 distinctly.
{
  fetchLog = []; fanarMode = "413";
  const kv = makeKv();
  const env = { ...baseEnv(), KAHWA_STATE: kv }; // no AI binding: nothing after fanar answers
  const r1 = await callChat(env, { messages: smallMsg });
  const r2 = await callChat(env, { messages: smallMsg });
  check("C: first 413 call is 502 all-legs-failed", r1.status === 502 && r1.json.error === "all legs failed", `status=${r1.status}`);
  const fanarCalls = fetchLog.filter((u) => u === FANAR_URL).length;
  check("C: fanar attempted on BOTH calls (no breaker OPEN skip)", fanarCalls === 2, `fanarCalls=${fanarCalls}`);
  const fanarAttempt = (r2.json.legs || []).find((l) => l.id === "fanar");
  check("C: 502 legs array reports http 413 distinctly", fanarAttempt && fanarAttempt.reason === "http 413 prompt too large for leg", JSON.stringify(fanarAttempt));
  const breakersRaw = kv.store.get("kahwa:llm-breakers");
  const breakers = breakersRaw ? JSON.parse(breakersRaw) : {};
  check("C: no breaker failures recorded for fanar", !breakers.fanar || breakers.fanar.failures === 0, `breakers=${breakersRaw}`);
}

// D: large prompt + fanar in 413 mode still never calls Fanar
// (the skip guard runs before any fetch).
{
  fetchLog = []; fanarMode = "413";
  const kv = makeKv();
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv, AI: mockAI }, { messages: largeMsg });
  check("D: large prompt with 413-mode fanar still 200", r.status === 200 && r.json.leg === "workers-ai", `status=${r.status} leg=${r.json.leg}`);
  check("D: fanar never fetched", !fetchLog.includes(FANAR_URL), `fetched=${fetchLog.join(",")}`);
}

// E: boundary — exactly 4000 chars reaches Fanar; 4001 skips it.
{
  fetchLog = []; fanarMode = "ok";
  const kv = makeKv();
  const atCap = [{ role: "user", content: "y".repeat(4000) }];
  const overCap = [{ role: "user", content: "y".repeat(4001) }];
  const rAt = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: atCap });
  check("E: 4000-char prompt served by fanar", rAt.status === 200 && rAt.json.leg === "fanar", `status=${rAt.status} leg=${rAt.json.leg}`);
  fetchLog = [];
  const rOver = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: overCap });
  const skip = (rOver.json.legs || []).find((l) => l.id === "fanar");
  check("E: 4001-char prompt skips fanar with reason", rOver.status === 502 && skip && skip.outcome === "skip" && /prompt too large/.test(skip.reason || ""), JSON.stringify(skip));
  check("E: fanar never fetched for 4001-char prompt", !fetchLog.includes(FANAR_URL), `fetched=${fetchLog.join(",")}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
