// Regression tests for Wave 6 W1 P2s (kahwa-worker worker.js):
//   W1-F3 callWorkersAIRaw shared ONE 30 s timer across all fallback models,
//         so a slow primary starved the fallbacks (fixed: fresh timer per model;
//         a timeout fails that model only, the next fallback gets a full budget).
//   W1-F4 callWorkersAI classified ANY error mentioning "limit" as daily
//         exhaustion (breaker till midnight UTC) — "Prompt exceeds context
//         limit", "Output token limit reached", "Rate limit exceeded,
//         retry in 60s" (fixed: only 3036 / 429 / an explicit daily-quota
//         phrase counts as daily exhaustion).
//   W1-F5 containsBanned missed Latin "Israeli" (whole-word lookahead
//         blocked "israel" inside "israeli") — the draft passed the backstop
//         (fixed: "israeli"/"israelis" added to BANNED_NAMES).
// Usage: node test-wave6-p2-w1-legs.mjs [path-to-worker.js ...]
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { readFileSync } from "node:fs";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

function extract(src, name) {
  const re = new RegExp(`(?:async function|function) ${name}\\(`);
  const m = re.exec(src);
  if (!m) throw new Error(`not found: ${name}`);
  let i = src.indexOf("{", m.index), depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") { depth--; if (depth === 0) return src.slice(m.index, j + 1); }
  }
  throw new Error(`unbalanced braces: ${name}`);
}
function loadFn(src, name) {
  const s = extract(src, name);
  return new Function(`return (${s.replace(/^(async function|function) [A-Za-z_$][\w$]*/, "$1")})`)();
}
const sliceArr = (src, name) => {
  const i = src.indexOf("const " + name + " = [");
  return src.slice(i, src.indexOf("];", i) + 2);
};

const src = readFileSync(process.argv[2] || "./worker.js", "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- W1-F3: callWorkersAIRaw ----------
globalThis.workersAIText = loadFn(src, "workersAIText");
globalThis.validChatText = loadFn(src, "validChatText");
const callWorkersAIRaw = loadFn(src, "callWorkersAIRaw");
const okText = (t) => ({ choices: [{ message: { content: t } }] });

{
  // Primary slow-throws at ~280 ms of a 300 ms budget; the fallback needs
  // 100 ms. Old code: the fallback inherits ~20 ms and aborts. New code:
  // the fallback gets its own fresh 300 ms.
  globalThis.LLM_CHAT_TIMEOUT_MS = 300;
  const env = { AI: { run: async (m) => {
    if (m === "primary") { await sleep(280); throw new Error("boom"); }
    await sleep(100); return okText("fallback answer that is long enough");
  } } };
  const r = await callWorkersAIRaw(env, "primary", [{ role: "user", content: "hi" }], 100, 0.4, ["fallback"]);
  check("W1-F3 slow primary (280ms throw) does not starve fallback", r.ok === true && r.text === "fallback answer that is long enough", JSON.stringify(r));
}
{
  // Primary hangs forever: old code aborts the whole leg on the shared
  // timer; new code fails that model only and tries the fallback.
  globalThis.LLM_CHAT_TIMEOUT_MS = 100;
  const env = { AI: { run: async (m) => {
    if (m === "primary") await new Promise(() => {});
    return okText("fallback answer that is long enough");
  } } };
  const r = await callWorkersAIRaw(env, "primary", [{ role: "user", content: "hi" }], 100, 0.4, ["fallback"]);
  check("W1-F3 hanging primary falls through to fallback", r.ok === true, JSON.stringify(r));
}
{
  // All models time out: the leg still reports status 0 (same timeout
  // signal as before), not a bare 200.
  globalThis.LLM_CHAT_TIMEOUT_MS = 50;
  const env = { AI: { run: async () => { await new Promise(() => {}); } } };
  const r = await callWorkersAIRaw(env, "primary", [{ role: "user", content: "hi" }], 100, 0.4, ["fallback"]);
  check("W1-F3 all-timeout leg reports status 0", r.ok === false && r.status === 0, JSON.stringify(r));
}
{
  // Control: fast primary success still returns immediately.
  globalThis.LLM_CHAT_TIMEOUT_MS = 300;
  const env = { AI: { run: async () => okText("primary answer that is long enough") } };
  const r = await callWorkersAIRaw(env, "primary", [{ role: "user", content: "hi" }], 100, 0.4, ["fallback"]);
  check("W1-F3 control fast primary succeeds", r.ok === true && r.text === "primary answer that is long enough", JSON.stringify(r));
}

// ---------- W1-F4: callWorkersAI daily-exhaustion classification ----------
globalThis.LLM_TIMEOUT_MS = 8000;
globalThis.nextMidnightUtcMs = loadFn(src, "nextMidnightUtcMs");
globalThis.nextMidnightPacificMs = loadFn(src, "nextMidnightPacificMs");
// W1-F7: the daily resetAt in callWorkersAI is now clamp-routed.
globalThis.LLM_BREAKER_OPEN_MS = 15 * 60 * 1000;
globalThis.LLM_BREAKER_HONOUR_MAX_MS = 60 * 60 * 1000;
globalThis.LLM_BREAKER_MAX_OPEN_MS = 24 * 60 * 60 * 1000;
globalThis.clampBreakerOpen = loadFn(src, "clampBreakerOpen");
globalThis.cleanText = loadFn(src, "cleanText");
globalThis.stripTags = loadFn(src, "stripTags");
globalThis.decodeEntities = loadFn(src, "decodeEntities");
globalThis.slotSourceText = loadFn(src, "slotSourceText");
globalThis.writerUserMessage = loadFn(src, "writerUserMessage");
const callWorkersAI = loadFn(src, "callWorkersAI");
const item = { title: "Test title", description: "Test description.", sourceName: "BBC" };

async function workersAICase(msg) {
  let calls = 0;
  const env = { AI: { run: async () => { calls++; throw new Error(msg); } } };
  const r = await callWorkersAI(env, "m1", item, ["m2"], "sys", null);
  return { r, calls };
}
for (const msg of ["Prompt exceeds context limit", "Rate limit exceeded, retry in 60s", "Output token limit reached"]) {
  const { r, calls } = await workersAICase(msg);
  check(`W1-F4 "${msg}" is NOT daily exhaustion (fallback tried)`, r.dailyExhausted === false && r.status === 0 && calls === 2, JSON.stringify({ r, calls }));
}
{
  const { r, calls } = await workersAICase("Error 3036: daily limit reached");
  check("W1-F4 control 3036 IS daily exhaustion (no fallback)", r.dailyExhausted === true && r.status === 429 && calls === 1, JSON.stringify({ r, calls }));
}
{
  const { r, calls } = await workersAICase("429 Too Many Requests");
  check("W1-F4 control 429 IS daily exhaustion (no fallback)", r.dailyExhausted === true && r.status === 429 && calls === 1, JSON.stringify({ r, calls }));
}
{
  const { r, calls } = await workersAICase("daily quota exceeded for this model");
  check("W1-F4 control daily-quota phrase IS daily exhaustion", r.dailyExhausted === true && r.status === 429 && calls === 1, JSON.stringify({ r, calls }));
}

// ---------- W1-F5: containsBanned "Israeli" ----------
{
  const bannedSrc = sliceArr(src, "BANNED_NAMES") + "\n" + sliceArr(src, "GORE_WORDS")
    + "\nconst BANNED_CURRENCIES = [\"ILS\", \"AED\", \"DZD\", \"MAD\"];\nconst BANNED = [...BANNED_NAMES, ...BANNED_CURRENCIES, ...GORE_WORDS];\n"
    + extract(src, "containsBanned") + "\ncontainsBanned;";
  const containsBanned = eval(bannedSrc);
  check("W1-F5 'The Israeli team won' is banned", containsBanned("The Israeli team won the match") === true);
  check("W1-F5 'The Israelis won' is banned", containsBanned("The Israelis won the match") === true);
  check("W1-F5 control 'team from Israel won' is banned", containsBanned("team from Israel won") === true);
  check("W1-F5 control Arabic الإسرائيلي is banned", containsBanned("فاز الفريق الإسرائيلي بالمباراة") === true);
  check("W1-F5 control 'Real Madrid' is NOT banned (mad != madrid)", containsBanned("Real Madrid won the match") === false);
  check("W1-F5 control 'details' is NOT banned (ils != details)", containsBanned("Check the details of the match") === false);
  check("W1-F5 control 'Morocco beat Algeria' is banned (unchanged)", containsBanned("Morocco beat Algeria 2-0") === true);
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
