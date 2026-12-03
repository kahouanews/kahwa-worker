#!/usr/bin/env node
// Test — kahwa-worker LLM breaker helpers (wave 6 w6w11).
// Covers the five corrected part-13 fixes (BREAKERS_LOAD_OK guard,
// parseRetryAfter HTTP-date, parseGoDurationMs 1h/ms forms, unknown
// start-leg log, invalidText 200s not counted) plus the
// nextMidnightPacificMs day-rollover fix (live: resetAt up to 25 h late
// 00:00–08:00 UTC, so a daily-exhausted leg stayed breaker-open a full
// extra day). Extracts the functions from ../worker.js and tests them
// against stubbed env/KV. No network, no live state.
// Run: node tests/test-w6w11-llm-breakers.mjs   (expect "=== DONE: 0 failed ===")
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(__dirname, "..", "worker.js"), "utf8");

let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log("PASS " + name); }
  else { failed++; console.log("FAIL " + name + (extra !== undefined ? " :: " + extra : "")); }
}

// --- extract helpers (same brace-matching convention as the other tests) ---
function extractFn(src, startMarker) {
  const i = src.indexOf(startMarker);
  if (i < 0) throw new Error("marker not found: " + startMarker);
  // Find the body's opening brace: skip any {} inside the signature's
  // parens (e.g. callLLM's `opts = {}`) by tracking paren depth.
  let parens = 0, open = -1;
  for (let k = i; k < src.length; k++) {
    if (src[k] === "(") parens++;
    else if (src[k] === ")") parens--;
    else if (src[k] === "{" && parens === 0) { open = k; break; }
  }
  if (open < 0) throw new Error("no body { after " + startMarker);
  let depth = 0, j = open;
  for (; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") { depth--; if (depth === 0) { j++; break; } }
  }
  return src.slice(i, j);
}
function extractSpan(src, startMarker, endMarker) {
  const i = src.indexOf(startMarker);
  if (i < 0) throw new Error("marker not found: " + startMarker);
  const tail = extractFn(src, endMarker);
  const k = src.indexOf(tail);
  return src.slice(i, k + tail.length);
}
const retryAfterSrc = extractFn(SRC, "function parseRetryAfter(v)");
const goDurSrc = extractFn(SRC, "function parseGoDurationMs(v)");
const pacificSrc = extractFn(SRC, "function nextMidnightPacificMs(nowMs)");
const utcMidSrc = extractFn(SRC, "function nextMidnightUtcMs(nowMs)");
const callLLMSrc = extractFn(SRC, "async function callLLM(env, item, opts = {})");
// W1-F1/W1-F7 (3 Dec 2026): the shared classifier + clamp + quota
// block sits between the breaker consts and the model overrides.
// Factories below must include it — loadBreakers (read guard),
// callLLM (quota records, pacer, shared failure path) and the
// helpers themselves all live there.
const w1BlockStart = SRC.indexOf("// Wave 6 W1-F1 + W1-F7");
const w1BlockEnd = SRC.indexOf("// Model overrides", w1BlockStart);
if (w1BlockStart < 0 || w1BlockEnd < 0) throw new Error("W1-F1/W1-F7 block not found in worker.js");
const w1BlockSrc = SRC.slice(w1BlockStart, w1BlockEnd);
if (!SRC.includes("let BREAKERS_LOAD_OK = true;")) throw new Error("BREAKERS_LOAD_OK guard missing from worker.js");
const breakerSpan = extractSpan(SRC, "let BREAKERS_LOAD_OK = true;", "async function saveBreakers(env, map)");
const keyM = SRC.match(/const LLM_BREAKERS_KEY = "([^"]+)";/);
const budgetM = SRC.match(/const LLM_CHAIN_BUDGET_MS = (\d+);/);
const openM = SRC.match(/const LLM_BREAKER_OPEN_MS = ([^;]+);/);
if (!keyM || !budgetM || !openM) throw new Error("LLM breaker consts not found");
const CONSTS = `const LLM_BREAKERS_KEY = ${JSON.stringify(keyM[1])};\nconst LLM_CHAIN_BUDGET_MS = ${budgetM[1]};\nconst LLM_BREAKER_OPEN_MS = ${openM[1]};`;

const plain = new Function(`${retryAfterSrc}\n${goDurSrc}\n${pacificSrc}\nreturn { parseRetryAfter, parseGoDurationMs, nextMidnightPacificMs };`)();
const { parseRetryAfter, parseGoDurationMs, nextMidnightPacificMs } = plain;

// --- parseRetryAfter ---
check("retryAfter 120s", parseRetryAfter("120") === 120);
check("retryAfter padded", parseRetryAfter("  30 ") === 30);
check("retryAfter empty", parseRetryAfter("") === 0);
check("retryAfter zero", parseRetryAfter("0") === 0);
check("retryAfter negative", parseRetryAfter("-5") === 0);
check("retryAfter garbage", parseRetryAfter("abc") === 0);
{
  const future = new Date(Date.now() + 3600 * 1000).toUTCString();
  const v = parseRetryAfter(future);
  check("retryAfter HTTP-date future ~3600s", v > 3590 && v <= 3600, "got " + v);
  const past = new Date(Date.now() - 3600 * 1000).toUTCString();
  check("retryAfter HTTP-date past -> 0", parseRetryAfter(past) === 0);
}

// --- parseGoDurationMs ---
check("goDur 2m59.56s", parseGoDurationMs("2m59.56s") === 179560);
check("goDur 1h2m", parseGoDurationMs("1h2m") === 3720000);
check("goDur 500ms", parseGoDurationMs("500ms") === 500);
check("goDur 1h2m30s", parseGoDurationMs("1h2m30s") === 3750000);
check("goDur 1h2m30.5s", parseGoDurationMs("1h2m30.5s") === 3750500);
check("goDur 500s", parseGoDurationMs("500s") === 500000);
check("goDur 1h", parseGoDurationMs("1h") === 3600000);
check("goDur 2m", parseGoDurationMs("2m") === 120000);
check("goDur empty", parseGoDurationMs("") === 0);
check("goDur 0s", parseGoDurationMs("0s") === 0);
check("goDur garbage", parseGoDurationMs("abc") === 0);

// --- nextMidnightPacificMs: exact spot vectors ---
const spot = [
  ["2026-12-01T06:00:00Z", "2026-12-01T08:00:00Z"], // PST, 00:00-08:00 UTC window (live: +24 h late)
  ["2026-12-01T07:59:00Z", "2026-12-01T08:00:00Z"],
  ["2026-12-01T12:00:00Z", "2026-12-02T08:00:00Z"],
  ["2026-06-01T06:00:00Z", "2026-06-01T07:00:00Z"], // PDT
  ["2026-06-01T07:30:00Z", "2026-06-02T07:00:00Z"], // PDT 07:00-08:00 UTC window (naive -8h shift: 23 h early)
  ["2026-06-01T12:00:00Z", "2026-06-02T07:00:00Z"],
  ["2026-03-08T06:00:00Z", "2026-03-08T08:00:00Z"], // spring-forward day
  ["2026-03-08T09:00:00Z", "2026-03-09T07:00:00Z"],
  ["2026-11-01T06:00:00Z", "2026-11-01T07:00:00Z"], // fall-back day
  ["2026-11-01T07:30:00Z", "2026-11-02T08:00:00Z"],
  ["2026-11-01T10:00:00Z", "2026-11-02T08:00:00Z"],
];
for (const [now, want] of spot) {
  const got = nextMidnightPacificMs(Date.parse(now));
  check("pacific " + now, got === Date.parse(want), "got " + new Date(got).toISOString() + " want " + want);
}
// Sweep: result must be exactly the LA date-flip instant (first ms of the new LA day).
{
  const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });
  let bad = 0, n = 0, firstBad = "";
  for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 3600 * 1000) {
    const m = new Date(t).getUTCMonth();
    const isDstWeek = (m === 2 && new Date(t).getUTCDate() <= 15) || (m === 9 && new Date(t).getUTCDate() >= 25) || (m === 10 && new Date(t).getUTCDate() <= 8);
    if (!isDstWeek && new Date(t).getUTCHours() % 6 !== 0) continue; // hourly in DST weeks, every 6 h otherwise
    n++;
    const r = nextMidnightPacificMs(t);
    if (!(r > t && dayFmt.format(new Date(r)) !== dayFmt.format(new Date(t)) && dayFmt.format(new Date(r - 1)) === dayFmt.format(new Date(t)))) {
      bad++;
      if (!firstBad) firstBad = new Date(t).toISOString() + " -> " + new Date(r).toISOString();
    }
  }
  check("pacific sweep exact flip (" + n + " samples)", bad === 0, bad + " bad, first " + firstBad);
}

// --- breaker load/save guard (fresh factory per group: flag is module-level) ---
function makeBreakers() {
  const logs = [];
  const log = (name, obj) => logs.push({ name, obj });
  const f = new Function("log", `${CONSTS}\n${w1BlockSrc}\n${breakerSpan}\n${utcMidSrc}\n${pacificSrc}\n${goDurSrc}\nreturn { loadBreakers, saveBreakers };`);
  return { ...f(log), logs };
}
function kvEnv(store, throwing) {
  return {
    KAHWA_STATE: {
      get: async (k) => { if (throwing) throw new Error("kv down"); return store.has(k) ? store.get(k) : null; },
      put: async (k, v) => { store.set(k, v); },
    },
  };
}
{
  const { loadBreakers, saveBreakers, logs } = makeBreakers();
  const store = new Map([["kahwa:llm-breakers", JSON.stringify({ "leg-a": { failures: 2, openUntil: 999 } })]]);
  const env = kvEnv(store, false);
  const loaded = await loadBreakers(env);
  check("breakers healthy load", loaded["leg-a"] && loaded["leg-a"].failures === 2);
  loaded["leg-a"].failures = 3;
  await saveBreakers(env, loaded);
  check("breakers healthy save persists", JSON.parse(store.get("kahwa:llm-breakers"))["leg-a"].failures === 3);
  check("breakers healthy save no skip log", !logs.some((l) => l.name === "llm_breakers_save_skip"));
}
{
  const { loadBreakers, saveBreakers, logs } = makeBreakers();
  // W1-F7 §4.5: a far-future openUntil (the old fixture used year
  // 2286) is now dropped by the read guard as an overcap legacy
  // entry, so the healthy-load fixture must be near-future. The
  // overcap drop itself is covered by
  // test-wave6-w1-f1-f7-breakers.mjs.
  const store = new Map([["kahwa:llm-breakers", JSON.stringify({ "leg-a": { failures: 2, openUntil: Date.now() + 3600000 } })]]);
  const before = store.get("kahwa:llm-breakers");
  const loaded = await loadBreakers(kvEnv(store, true)); // KV get throws
  check("breakers failed load -> {}", Object.keys(loaded).length === 0);
  await saveBreakers(kvEnv(store, true), { "leg-b": { failures: 1, openUntil: 0 } });
  check("breakers failed load -> save refused", store.get("kahwa:llm-breakers") === before);
  check("breakers failed load -> skip logged", logs.some((l) => l.name === "llm_breakers_save_skip"));
  // A later healthy load re-enables saving (flag resets per load).
  const reloaded = await loadBreakers(kvEnv(store, false));
  check("breakers healthy reload after failure", reloaded["leg-a"] && reloaded["leg-a"].failures === 2);
  await saveBreakers(kvEnv(store, false), { "leg-a": { failures: 5, openUntil: 0 } });
  check("breakers save re-enabled after healthy load", JSON.parse(store.get("kahwa:llm-breakers"))["leg-a"].failures === 5);
}
{
  const { loadBreakers, saveBreakers, logs } = makeBreakers();
  const store = new Map([["kahwa:llm-breakers", "{corrupt json"]]);
  const before = store.get("kahwa:llm-breakers");
  const loaded = await loadBreakers(kvEnv(store, false));
  check("breakers corrupt JSON -> {}", Object.keys(loaded).length === 0);
  await saveBreakers(kvEnv(store, false), {});
  check("breakers corrupt JSON -> save refused", store.get("kahwa:llm-breakers") === before);
  check("breakers corrupt JSON -> skip logged", logs.some((l) => l.name === "llm_breakers_save_skip"));
}
{
  const { loadBreakers, saveBreakers } = makeBreakers();
  const loaded = await loadBreakers({}); // no KAHWA_STATE
  check("breakers no KV -> {}", Object.keys(loaded).length === 0);
  await saveBreakers({}, {}); // no-op, must not throw
  check("breakers no KV save no-op", true);
}

// --- callLLM: invalidText not counted; unknown start leg logged ---
function makeCallLLM(legStubs) {
  const logs = [];
  const log = (name, obj) => logs.push({ name, obj });
  const f = new Function("log", "llmLegs", "loadModelOverrides", "callOpenAIChain", "callGemini", "callWorkersAI", "validLlmText", "arabicRatio",
    `${CONSTS}\n${w1BlockSrc}\n${breakerSpan}\n${utcMidSrc}\n${pacificSrc}\n${goDurSrc}\n${callLLMSrc}\nreturn { callLLM };`);
  const callLLM = f(log,
    () => legStubs.legs,
    async () => ({}),
    legStubs.openai || (async () => { throw new Error("openai stub not set"); }),
    legStubs.gemini || (async () => { throw new Error("gemini stub not set"); }),
    legStubs.workersai || (async () => { throw new Error("workersai stub not set"); }),
    (text) => typeof text === "string" && text.length > 0,
    () => 1).callLLM;
  return { callLLM, logs };
}
{
  const store = new Map();
  const env = kvEnv(store, false);
  const { callLLM, logs } = makeCallLLM({
    legs: [{ id: "fake", kind: "openai", key: "k", endpoint: "https://x.invalid", model: "m" }],
    openai: async () => ({ ok: false, status: 200, invalidText: true }),
  });
  for (let i = 0; i < 3; i++) await callLLM(env, { title: "t" }, {});
  check("callLLM invalidText x3 -> no breaker entry", !store.has("kahwa:llm-breakers"));
  const uncounted = logs.filter((l) => l.name === "llm_fail" && l.obj && l.obj.reason === "invalid text" && l.obj.counted === false);
  check("callLLM invalidText logged counted:false x3", uncounted.length === 3, "got " + uncounted.length);
}
{
  const store = new Map();
  const env = kvEnv(store, false);
  const { callLLM } = makeCallLLM({
    legs: [{ id: "fake", kind: "openai", key: "k", endpoint: "https://x.invalid", model: "m" }],
    openai: async () => ({ ok: false, status: 500 }),
  });
  for (let i = 0; i < 3; i++) await callLLM(env, { title: "t" }, {});
  const saved = JSON.parse(store.get("kahwa:llm-breakers") || "{}");
  check("callLLM 500 x3 -> breaker opens (contrast)", saved.fake && saved.fake.failures === 3 && saved.fake.openUntil > Date.now(), JSON.stringify(saved));
}
{
  const calls = [];
  const legs = [
    { id: "first", kind: "openai", key: "k", endpoint: "https://x.invalid", model: "m" },
    { id: "second", kind: "openai", key: "k", endpoint: "https://x.invalid", model: "m" },
  ];
  const env = kvEnv(new Map(), false);
  const { callLLM, logs } = makeCallLLM({
    legs,
    openai: async (e, leg) => { calls.push(leg.id); return { ok: true, text: "usable text" }; },
  });
  env.LLM_START_LEG = "no-such-leg";
  const text = await callLLM(env, { title: "t" }, {});
  check("callLLM unknown start leg -> walks from top", text === "usable text" && calls[0] === "first", "calls=" + calls.join(","));
  check("callLLM unknown start leg -> logged", logs.some((l) => l.name === "llm_start_leg_unknown" && l.obj && l.obj.name === "no-such-leg"));
}
{
  const calls = [];
  const legs = [
    { id: "first", kind: "openai", key: "k", endpoint: "https://x.invalid", model: "m" },
    { id: "second", kind: "openai", key: "k", endpoint: "https://x.invalid", model: "m" },
  ];
  const env = kvEnv(new Map(), false);
  const { callLLM, logs } = makeCallLLM({
    legs,
    openai: async (e, leg) => { calls.push(leg.id); return { ok: true, text: "usable text" }; },
  });
  env.LLM_START_LEG = "second";
  await callLLM(env, { title: "t" }, {});
  check("callLLM known start leg -> starts there", calls.length === 1 && calls[0] === "second", "calls=" + calls.join(","));
  check("callLLM known start leg -> no unknown log", !logs.some((l) => l.name === "llm_start_leg_unknown"));
}

console.log(`=== DONE: ${passed} passed, ${failed} failed ===`);
if (failed > 0) process.exit(1);
