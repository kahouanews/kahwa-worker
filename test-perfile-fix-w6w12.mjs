// Regression test for w6w12 (kahwa-worker worker.js L1813-2009):
//   1. Q-003 P1-2 — callWorkersAI had NO timeout: a hung env.AI.run blocked
//      the slot walker forever. Now each model attempt races env.AI.run
//      against LLM_TIMEOUT_MS (fresh timer per model, same race pattern as
//      callWorkersAIRaw).
//   2. NEW — callOpenAIChain dropped the dailyExhausted signal when a later
//      model failed differently (e.g. model 1 daily 429, model 2 404), so
//      callLLM never opened the breaker until resetAt. Now the chain
//      returns the daily-exhausted result when every model fails.
// Usage: node test-perfile-fix-w6w12.mjs [path-to-worker.js ...]
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { readFileSync } from "node:fs";

const AR = "فاز فريق الهلال على فريق النصر بهدفين مقابل هدف واحد في مباراة قوية جدا أقيمت على ملعب الملك فهد الدولي";
const failures = [];
function check(name, cond, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!cond) failures.push(name);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extract(src, name) {
  const re = new RegExp(`(?:async function|function) ${name}\\(`);
  const m = re.exec(src);
  if (!m) throw new Error(`not found: ${name}`);
  let i = src.indexOf("{", m.index);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") { depth--; if (depth === 0) return src.slice(m.index, j + 1); }
  }
  throw new Error(`unbalanced braces: ${name}`);
}
function loadFn(src, name) {
  const s = extract(src, name);
  const expr = s.replace(/^(async function|function) [A-Za-z_$][\w$]*/, "$1");
  return new Function(`return (${expr})`)();
}

const noBanned = () => false;
const item = { title: "t", sourceName: "s" };

for (const path of process.argv.slice(2).length ? process.argv.slice(2) : ["worker.js"]) {
  console.log(`\n== ${path} ==`);
  const src = readFileSync(path, "utf8");

  // Short timeout so the timeout tests prove the mechanism quickly
  // (same technique as w15 prove-p2b: 120 ms there, 60 ms here).
  globalThis.LLM_TIMEOUT_MS = 60;
  globalThis.LLM_SYSTEM_PROMPT = "system prompt";
  globalThis.log = () => {};
  globalThis.writerUserMessage = () => "TITLE";
  globalThis.nextMidnightUtcMs = () => Date.now() + 3600000; // future midnight stub (W1-F7: the clamp floors a past boundary to now+15m, so a fixed 777 no longer survives)
  globalThis.nextMidnightPacificMs = () => 0;
  // W1-F1/W1-F7 (3 Dec 2026): callOpenAIChat/callWorkersAI now route
  // resetAt through the shared clamp, and callOpenAIChat parses
  // Retry-After to ms. The clamp's consts + helpers are globals here.
  globalThis.LLM_BREAKER_OPEN_MS = 15 * 60 * 1000;
  globalThis.LLM_BREAKER_HONOUR_MAX_MS = 60 * 60 * 1000;
  globalThis.LLM_BREAKER_MAX_OPEN_MS = 24 * 60 * 60 * 1000;
  globalThis.LLM_BREAKER_READ_SKEW_MS = 5 * 60 * 1000;
  globalThis.clampBreakerOpen = loadFn(src, "clampBreakerOpen");
  globalThis.parseRetryAfterInfo = loadFn(src, "parseRetryAfterInfo");
  globalThis.foreignScriptLetters = loadFn(src, "foreignScriptLetters");
  globalThis.validLlmText = loadFn(src, "validLlmText");
  globalThis.workersAIText = loadFn(src, "workersAIText");
  globalThis.parseRetryAfter = loadFn(src, "parseRetryAfter");
  globalThis.parseGoDurationMs = loadFn(src, "parseGoDurationMs");
  const callWorkersAI = loadFn(src, "callWorkersAI");
  const callOpenAIChat = loadFn(src, "callOpenAIChat");
  globalThis.callOpenAIChat = callOpenAIChat;
  const callOpenAIChain = loadFn(src, "callOpenAIChain");

  check("validLlmText accepts the fixture text", globalThis.validLlmText(AR, noBanned) === true);

  // ---- callWorkersAI: timeout (Q-003 P1-2 fix)
  {
    const envHang = { AI: { run: () => new Promise(() => {}) } };
    const settled = await Promise.race([
      callWorkersAI(envHang, "m", item, [], null, noBanned).then((r) => ["settled", r]),
      sleep(2000).then(() => ["HUNG-2s", null]),
    ]);
    check("W1 hung env.AI.run settles as transient {ok:false,status:0} (was: hangs forever)",
      settled[0] === "settled" && settled[1].ok === false && settled[1].status === 0,
      JSON.stringify(settled));
  }
  {
    // Primary hangs, fallback answers: fresh timer per model, fallback tried.
    let calls = 0;
    const env = { AI: { run: async (m) => {
      calls++;
      if (m === "m1") return new Promise(() => {});
      return { response: AR };
    } } };
    const res = await callWorkersAI(env, "m1", item, ["m2"], null, noBanned);
    check("W2 timeout on primary still tries fallback and returns its text",
      res.ok === true && res.text === AR && calls === 2, `calls=${calls} res=${JSON.stringify(res).slice(0, 60)}`);
  }
  {
    let calls = [];
    const env = { AI: { run: async (m) => {
      calls.push(m);
      return m === "m1" ? { response: "x" } : { response: AR };
    } } };
    const res = await callWorkersAI(env, "m1", item, ["m2"], null, noBanned);
    check("W3 invalid text on primary still tries fallback (unchanged)",
      res.ok === true && calls.join(",") === "m1,m2", `calls=${calls}`);
  }
  {
    let calls = 0;
    const env = { AI: { run: async () => { calls++; throw new Error("error 3036 account limited"); } } };
    const res = await callWorkersAI(env, "m1", item, ["m2"], null, noBanned);
    check("W4 daily exhaustion still breaks the loop (unchanged)",
      res.dailyExhausted === true && res.status === 429 && res.resetAt > Date.now() && calls === 1,
      `calls=${calls} res=${JSON.stringify(res)}`);
  }
  {
    let calls = 0;
    const env = { AI: { run: async () => { calls++; return { response: AR }; } } };
    const res = await callWorkersAI(env, "m1", item, [], null, noBanned);
    check("W5 success path unchanged (single model, one call)",
      res.ok === true && res.text === AR && calls === 1, `calls=${calls}`);
  }
  {
    let calls = [];
    const env = { AI: { run: async (m) => {
      calls.push(m);
      if (m === "m1") throw new Error("boom");
      return { response: AR };
    } } };
    const res = await callWorkersAI(env, "m1", item, ["m2"], null, noBanned);
    check("W6 non-daily error is transient and tries the next fallback (unchanged)",
      res.ok === true && calls.join(",") === "m1,m2", `calls=${calls}`);
  }

  // ---- callOpenAIChain: dailyExhausted preservation (NEW fix)
  const mkFetch = (byModel) => async (_url, opts) => {
    const model = JSON.parse(opts.body).model;
    return byModel(model);
  };
  const resp429daily = () => ({ ok: false, status: 429,
    headers: { get: (k) => (k === "x-ratelimit-remaining-requests" ? "0" : null) } });
  const resp404 = () => ({ ok: false, status: 404, headers: { get: () => null } });
  const resp500 = () => ({ ok: false, status: 500, headers: { get: () => null } });
  const respOk = () => ({ ok: true, status: 200, headers: { get: () => null },
    json: async () => ({ choices: [{ finish_reason: "stop", message: { content: AR } }] }) });
  const leg = (model, models) => ({ id: "t", endpoint: "https://x.example/v1/chat/completions",
    key: "k", model, models });

  globalThis.fetch = mkFetch((m) => (m === "m1" ? resp429daily() : resp404()));
  {
    const res = await callOpenAIChain({}, leg("m1", ["m2"]), item, null, noBanned);
    check("C1 daily 429 on model 1 + 404 on model 2 returns the daily result (was: status 404, signal lost)",
      res.ok === false && res.status === 429 && res.dailyExhausted === true && res.resetAt > Date.now(),
      JSON.stringify(res));
  }
  globalThis.fetch = mkFetch((m) => (m === "m1" ? resp404() : respOk()));
  {
    const res = await callOpenAIChain({}, leg("m1", ["m2"]), item, null, noBanned);
    check("C2 success on model 2 after model 1 fails (unchanged)",
      res.ok === true && res.text === AR, JSON.stringify(res).slice(0, 60));
  }
  globalThis.fetch = mkFetch((m) => (m === "m1" ? resp404() : resp500()));
  {
    const res = await callOpenAIChain({}, leg("m1", ["m2"]), item, null, noBanned);
    check("C3 all-fail non-daily returns the last failure (unchanged)",
      res.ok === false && res.status === 500 && !res.dailyExhausted, JSON.stringify(res));
  }
  globalThis.fetch = mkFetch(() => resp429daily());
  {
    const res = await callOpenAIChain({}, leg("m1", []), item, null, noBanned);
    check("C4 single-model daily 429 returned as-is (unchanged)",
      res.ok === false && res.status === 429 && res.dailyExhausted === true, JSON.stringify(res));
  }
  globalThis.fetch = mkFetch((m) => (m === "m1" ? resp404() : resp429daily()));
  {
    const res = await callOpenAIChain({}, leg("m1", ["m2"]), item, null, noBanned);
    check("C5 daily 429 on the LAST model is preserved too",
      res.ok === false && res.status === 429 && res.dailyExhausted === true, JSON.stringify(res));
  }
}

console.log(`\n${failures.length === 0 ? "ALL PASS" : "FAILURES: " + failures.join(", ")}`);
process.exit(failures.length ? 1 : 0);
