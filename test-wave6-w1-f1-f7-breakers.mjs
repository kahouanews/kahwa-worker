#!/usr/bin/env node
// Regression tests — Wave 6 W1-F1 + W1-F7 (kahwa-worker worker.js,
// 3 Dec 2026, trio verdicts, one change).
//
// W1-F1: callGemini treated EVERY 429 as daily exhaustion (breaker
// until Pacific midnight). Now one shared pure classifier
// (classifyGemini429) serves both Gemini paths; daily needs positive
// proof, ambiguous is a minutes-scale open, never midnight; minute /
// daily 429s never touch the reliability counter; unknown counts
// once; minute opens live in isolate memory only.
// W1-F7: ONE shared clamp (clampBreakerOpen) for every breaker
// writer — 24 h hard ceiling, last step, always; the read-side guard
// in loadBreakers heals the live OVH entry (openUntil 2027-01-01)
// with NO manual KV edit; V6 fall-through + V7 code check included.
//
// Table-driven, offline, fixed now, no live Gemini calls.
// Run: node test-wave6-w1-f1-f7-breakers.mjs (expect 0 failed).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(__dirname, "worker.js"), "utf8");

let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log("PASS " + name); }
  else { failed++; console.log("FAIL " + name + (extra !== undefined ? " :: " + extra : "")); }
}

// --- fixed clock: Thu 2026-12-03 12:00:00Z (PST; Pacific midnight
// 2026-12-04T08:00:00Z, UTC midnight 2026-12-04T00:00:00Z) ---
const NOW = Date.parse("2026-12-03T12:00:00Z");
const PACIFIC_MIDNIGHT = Date.parse("2026-12-04T08:00:00Z");
const UTC_MIDNIGHT = Date.parse("2026-12-04T00:00:00Z");
let timeOffsetMs = 0;
const realNow = Date.now;
Date.now = () => NOW + timeOffsetMs;
const setNow = (ms) => { timeOffsetMs = ms - NOW; };
const advance = (ms) => { timeOffsetMs += ms; };

// --- extract helpers (same brace-matching convention as the other tests) ---
function extractFn(src, startMarker) {
  const i = src.indexOf(startMarker);
  if (i < 0) throw new Error("marker not found: " + startMarker);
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
const w1BlockStart = SRC.indexOf("// Wave 6 W1-F1 + W1-F7");
const w1BlockEnd = SRC.indexOf("// Model overrides", w1BlockStart);
if (w1BlockStart < 0 || w1BlockEnd < 0) throw new Error("W1-F1/W1-F7 block not found");
const w1BlockSrc = SRC.slice(w1BlockStart, w1BlockEnd);
const retryAfterSrc = extractFn(SRC, "function parseRetryAfter(v)");
const goDurSrc = extractFn(SRC, "function parseGoDurationMs(v)");
const pacificSrc = extractFn(SRC, "function nextMidnightPacificMs(nowMs)");
const utcMidSrc = extractFn(SRC, "function nextMidnightUtcMs(nowMs)");
const breakerSpan = extractSpan(SRC, "let BREAKERS_LOAD_OK = true;", "async function saveBreakers(env, map)");
const callLLMSrc = extractFn(SRC, "async function callLLM(env, item, opts = {})");
const callLLMChatSrc = extractFn(SRC, "async function callLLMChat(env, messages, opts)");
const keyM = SRC.match(/const LLM_BREAKERS_KEY = "([^"]+)";/);
const budgetM = SRC.match(/const LLM_CHAIN_BUDGET_MS = (\d+);/);
const openM = SRC.match(/const LLM_BREAKER_OPEN_MS = ([^;]+);/);
if (!keyM || !budgetM || !openM) throw new Error("LLM breaker consts not found");
const CONSTS = `const LLM_BREAKERS_KEY = ${JSON.stringify(keyM[1])};\nconst LLM_CHAIN_BUDGET_MS = ${budgetM[1]};\nconst LLM_BREAKER_OPEN_MS = ${openM[1]};`;
// (LLM_QUOTA_KEY lives in the W1 block itself; do not redeclare it.)
// Real module-level copies for the walker factory call below.
const LLM_BREAKERS_KEY = keyM[1];
const LLM_CHAIN_BUDGET_MS = Number(budgetM[1]);
const LLM_BREAKER_OPEN_MS = new Function("return " + openM[1])();

// --- pure helpers factory ---
const plain = new Function(
  `const log = () => {};\n${CONSTS}\n${w1BlockSrc}\n${breakerSpan}\n${utcMidSrc}\n${pacificSrc}\n${goDurSrc}\n${retryAfterSrc}\nreturn { classifyGemini429, parseRetryDelayMs, parseRetryAfterMs, parseRetryAfterInfo, parseGoDurationMs, clampBreakerOpen, effectiveBreakerEntry, geminiQuotaOpen, quotaStateForLeg, newGeminiPacer, geminiSpacingWait, migrateLegacyQuotaEntry, readErrorBody, nextMidnightUtcMs, nextMidnightPacificMs };`
)();
const { classifyGemini429, parseRetryDelayMs, parseRetryAfterMs, parseRetryAfterInfo, parseGoDurationMs,
  clampBreakerOpen, effectiveBreakerEntry, geminiQuotaOpen, quotaStateForLeg, newGeminiPacer,
  geminiSpacingWait, migrateLegacyQuotaEntry, readErrorBody, nextMidnightUtcMs, nextMidnightPacificMs } = plain;

// --- KV factory (load/save breakers + quota records) ---
function makeKv() {
  const logs = [];
  const log = (name, obj) => logs.push({ name, obj });
  const f = new Function("log",
    `${CONSTS}\n${w1BlockSrc}\n${breakerSpan}\n${utcMidSrc}\n${pacificSrc}\n${goDurSrc}\nreturn { loadBreakers, saveBreakers, loadQuotaRecords, saveQuotaRecords };`);
  return { ...f(log), logs };
}
function kvEnv(store) {
  return {
    KAHWA_STATE: {
      get: async (k) => (store.has(k) ? store.get(k) : null),
      put: async (k, v) => { store.set(k, v); },
    },
  };
}
const kvGet = (store, key) => { const raw = store.get(key); return raw ? JSON.parse(raw) : null; };

// --- fake fetch Response for the classifier ---
function fakeRes(bodyText, retryAfterHeader = null) {
  return {
    status: 429,
    headers: { get: (k) => (String(k).toLowerCase() === "retry-after" ? retryAfterHeader : null) },
    text: async () => bodyText,
  };
}
function quotaBody({ quotaId, quotaMetric, description, message, retryDelay, withType = true }) {
  const violation = {};
  if (quotaId) violation.quotaId = quotaId;
  if (quotaMetric) violation.quotaMetric = quotaMetric;
  if (description) violation.description = description;
  const detail = withType
    ? { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [violation] }
    : { violations: [violation] };
  const err = { code: 429, status: "RESOURCE_EXHAUSTED", message: message || "Quota exceeded.", details: [detail] };
  if (retryDelay) err.details.push({ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay });
  return JSON.stringify({ error: err });
}
const PER_MIN_ID = "GenerateRequestsPerMinutePerProjectPerModel-FreeTier";
const PER_DAY_ID = "GenerateRequestsPerDayPerProjectPerModel-FreeTier";
const TOKEN_MIN_ID = "InputTokensPerModelPerMinute";

// ================= A. Classifier matrix =================
{
  const c = classifyGemini429(fakeRes(""), quotaBody({ quotaId: PER_MIN_ID }), NOW);
  check("A1 per-minute quotaId -> minute/quota_id", c.kind === "minute" && c.source === "quota_id" && c.quotaIds[0] === PER_MIN_ID, JSON.stringify(c));
}
{
  const c = classifyGemini429(fakeRes(""), quotaBody({ quotaId: PER_DAY_ID }), NOW);
  check("A2 per-day quotaId -> daily/quota_id", c.kind === "daily" && c.source === "quota_id", JSON.stringify(c));
}
{
  const body = JSON.stringify({ error: { code: 429, message: "Quota exceeded.", details: [
    { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: PER_MIN_ID }] },
    { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: PER_DAY_ID }] },
  ] } });
  const c = classifyGemini429(fakeRes(""), body, NOW);
  check("A3 both PerDay + PerMinute -> daily (binding)", c.kind === "daily" && c.source === "quota_id", JSON.stringify(c));
}
{
  const c = classifyGemini429(fakeRes(""), quotaBody({ quotaId: TOKEN_MIN_ID }), NOW);
  check("A4 token per-minute quotaId -> minute/quota_id", c.kind === "minute" && c.source === "quota_id", JSON.stringify(c));
}
{
  const c = classifyGemini429(fakeRes(""), quotaBody({ quotaId: "SomeOtherQuota" }), NOW);
  check("A5 unknown quotaId -> unknown/unknown", c.kind === "unknown" && c.source === "unknown", JSON.stringify(c));
}
{
  const c = classifyGemini429(fakeRes(""), quotaBody({ quotaMetric: "generativelanguage.googleapis.com/generate_requests_per_day" }), NOW);
  check("A6 quotaMetric per-day -> daily/quota_metric", c.kind === "daily" && c.source === "quota_metric", JSON.stringify(c));
}
{
  const c = classifyGemini429(fakeRes(""), quotaBody({ description: "Requests per minute exceeded" }), NOW);
  check("A7 description per-minute -> minute/quota_metric", c.kind === "minute" && c.source === "quota_metric", JSON.stringify(c));
}
{
  const c = classifyGemini429(fakeRes(""), JSON.stringify({ error: { code: 429, message: "Quota exceeded for limit 'requests per day'." } }), NOW);
  check("A8 raw body per-day -> daily/body_regex", c.kind === "daily" && c.source === "body_regex", JSON.stringify(c));
}
{
  const c = classifyGemini429(fakeRes(""), JSON.stringify({ error: { code: 429, message: "Quota exceeded for limit 'requests per-minute'." } }), NOW);
  check("A9 raw body per-minute (hyphen) -> minute/body_regex", c.kind === "minute" && c.source === "body_regex", JSON.stringify(c));
}
{
  const c = classifyGemini429(fakeRes(""), "", NOW);
  check("A10 empty body -> unknown/unknown", c.kind === "unknown" && c.source === "unknown", JSON.stringify(c));
}
{
  const c = classifyGemini429(fakeRes(""), "<html><body>Bad Gateway</body></html>", NOW);
  check("A11 HTML body -> unknown/unknown", c.kind === "unknown" && c.source === "unknown", JSON.stringify(c));
}
{
  const full = quotaBody({ quotaId: PER_MIN_ID });
  const c = classifyGemini429(fakeRes(""), full.slice(0, 40), NOW); // truncated mid-quotaId
  check("A12 truncated JSON -> unknown (no usable signal)", c.kind === "unknown" && c.source === "unknown", JSON.stringify(c));
}
{
  // A short retry delay never downgrades a proven DAILY.
  const c = classifyGemini429(fakeRes("", "5"), quotaBody({ quotaId: PER_DAY_ID, retryDelay: "5s" }), NOW);
  check("A13 daily + RetryInfo 5s stays daily, retryAfterMs 5000", c.kind === "daily" && c.retryAfterMs === 5000, JSON.stringify(c));
}
{
  // Retry delay: larger of RetryInfo and header wins.
  const c = classifyGemini429(fakeRes("", "30"), quotaBody({ quotaId: PER_MIN_ID, retryDelay: "27s" }), NOW);
  check("A14 RetryInfo 27s vs header 30s -> 30000", c.retryAfterMs === 30000, JSON.stringify(c));
  const c2 = classifyGemini429(fakeRes(""), quotaBody({ quotaId: PER_MIN_ID, retryDelay: "27s" }), NOW);
  check("A15 RetryInfo 27s alone -> 27000", c2.retryAfterMs === 27000, JSON.stringify(c2));
  const c3 = classifyGemini429(fakeRes("", "30"), quotaBody({ quotaId: PER_MIN_ID }), NOW);
  check("A16 header 30s alone -> 30000", c3.retryAfterMs === 30000, JSON.stringify(c3));
}
{
  const past = new Date(NOW - 3600 * 1000).toUTCString();
  const c = classifyGemini429(fakeRes("", past), quotaBody({ quotaId: PER_MIN_ID }), NOW);
  check("A17 Retry-After HTTP-date in the past -> 0", c.retryAfterMs === 0, JSON.stringify(c));
  const c2 = classifyGemini429(fakeRes("", "999999"), quotaBody({ quotaId: PER_MIN_ID }), NOW);
  check("A18 Retry-After 999999s (>24h) -> absent (0)", c2.retryAfterMs === 0, JSON.stringify(c2));
  const c3 = classifyGemini429(fakeRes(""), quotaBody({ quotaId: PER_MIN_ID, retryDelay: "999999h" }), NOW);
  check("A19 RetryInfo 999999h (>24h) -> absent (0)", c3.retryAfterMs === 0, JSON.stringify(c3));
}

// ================= B. Body-read discipline + parsers =================
{
  const text = await readErrorBody({ text: async () => "x".repeat(20000) });
  check("B1 body read caps at 8 KB", text.length === 8192, "len=" + text.length);
  const empty = await readErrorBody({ text: async () => { throw new Error("boom"); } });
  check("B2 body read throwing -> empty string", empty === "");
  const t0 = realNow();
  const hung = await readErrorBody({ text: () => new Promise(() => {}) });
  const took = realNow() - t0;
  check("B3 body read hanging -> resolves empty in ~1 s", hung === "" && took >= 900 && took < 3000, "took=" + took);
  check("B4 body read with no text() -> empty", (await readErrorBody({})) === "");
}
{
  check("B5 parse 37s -> 37000", parseGoDurationMs("37s") === 37000);
  check("B6 parse 500ms -> 500", parseGoDurationMs("500ms") === 500);
  check("B7 parse 1.5s -> 1500", parseGoDurationMs("1.5s") === 1500);
  check("B8 parse 59.6s -> 59600", parseGoDurationMs("59.6s") === 59600);
  check("B9 parse 1h0m0.5s -> 3600500", parseGoDurationMs("1h0m0.5s") === 3600500);
  const future = new Date(NOW + 3600 * 1000).toUTCString();
  check("B10 Retry-After HTTP-date -> ~3600000 ms", (() => { const v = parseRetryAfterMs(future, NOW); return v > 3590000 && v <= 3600000; })());
  check("B11 Retry-After 120 -> 120000 ms", parseRetryAfterMs("120", NOW) === 120000);
  check("B12 Retry-After garbage -> 0", parseRetryAfterMs("abc", NOW) === 0);
  check("B13 Retry-After -5 -> 0", parseRetryAfterMs("-5", NOW) === 0);
  const info = parseRetryAfterInfo(future, NOW);
  check("B14 Retry-After info form is retry-after-date", info.form === "retry-after-date" && info.ms > 3590000, JSON.stringify(info));
  check("B15 Retry-After info secs form", parseRetryAfterInfo("30", NOW).form === "retry-after-secs");
  check("B16 RetryInfo + header larger wins", parseRetryDelayMs(quotaBody({ quotaId: PER_MIN_ID, retryDelay: "27s" }), "30", NOW).ms === 30000);
}

// ================= C. Shared clamp (W1-F7 §4.3) =================
{
  const t = (o) => clampBreakerOpen({ nowMs: NOW, isGemini: false, jitterMs: 0, ...o });
  let c = t({ requestedMs: 30000, kind: "transient", src: "retry-after-secs" });
  check("C1 transient 30s -> 15 min floor, capped=false", c.openUntil === NOW + 900000 && c.capped === false, JSON.stringify(c));
  c = t({ requestedMs: 1800000, kind: "transient" });
  check("C2 transient 1800s -> 30 min exact", c.openUntil === NOW + 1800000 && c.capped === false, JSON.stringify(c));
  c = t({ requestedMs: 7200000, kind: "transient" });
  check("C3 transient 7200s -> 60 min cap, capped=true", c.openUntil === NOW + 3600000 && c.capped === true, JSON.stringify(c));
  c = t({ requestedMs: 10 * 86400000, kind: "transient" });
  check("C4 transient HTTP-date 10 days ahead -> 60 min", c.openUntil === NOW + 3600000 && c.capped === true, JSON.stringify(c));
  c = t({ requestedMs: 0, kind: "transient" });
  check("C5 transient no header -> 15 min floor", c.openUntil === NOW + 900000, JSON.stringify(c));
  c = t({ requestedMs: NaN, kind: "transient" });
  check("C6 transient NaN -> 15 min floor, no NaN", Number.isFinite(c.openUntil) && c.openUntil === NOW + 900000, JSON.stringify(c));
  c = t({ requestedMs: -5000, kind: "transient" });
  check("C7 transient -5s -> 15 min floor", c.openUntil === NOW + 900000, JSON.stringify(c));
  c = t({ requestedMs: Infinity, kind: "transient" });
  check("C8 transient Infinity -> 15 min floor", c.openUntil === NOW + 900000, JSON.stringify(c));
  c = t({ requestedMs: 3 * 3600000, kind: "daily", src: "reset-requests" });
  check("C9 daily 3h -> 3h exact, capped=false", c.openUntil === NOW + 3 * 3600000 && c.capped === false, JSON.stringify(c));
  c = t({ requestedMs: 120000, kind: "daily" });
  check("C10 daily 2m -> 15 min floor", c.openUntil === NOW + 900000, JSON.stringify(c));
  c = t({ requestedMs: 0, kind: "daily" });
  check("C11 daily no header -> next UTC midnight", c.openUntil === UTC_MIDNIGHT && c.capped === false, JSON.stringify(c));
  c = t({ requestedMs: 0, kind: "daily", isGemini: true });
  check("C12 daily no header (Gemini) -> next Pacific midnight", c.openUntil === PACIFIC_MIDNIGHT, JSON.stringify(c));
  c = t({ requestedMs: 720 * 3600000, kind: "daily", src: "reset-requests" });
  check("C13 daily 720h -> next UTC boundary, capped=true", c.openUntil === UTC_MIDNIGHT && c.capped === true, JSON.stringify(c));
  c = t({ requestedMs: 2400000, kind: "daily" });
  check("C14 daily Retry-After 2400s (40 min) -> now+40min", c.openUntil === NOW + 2400000, JSON.stringify(c));
  c = t({ requestedMs: 3 * 3600000, kind: "daily" });
  check("C15 daily x-ratelimit 3h -> 15:00, capped=false", c.openUntil === NOW + 3 * 3600000 && c.capped === false, JSON.stringify(c));
  c = t({ requestedMs: 720 * 3600000, kind: "long", src: "reset-requests" });
  check("C16 long 720h -> next UTC boundary, capped=true", c.openUntil === UTC_MIDNIGHT && c.capped === true, JSON.stringify(c));
  c = t({ requestedMs: 300000, kind: "unknown" });
  check("C17 unknown 5 min -> exact (NO 15-min floor)", c.openUntil === NOW + 300000, JSON.stringify(c));
  c = t({ requestedMs: 30000, kind: "unknown" });
  check("C18 unknown 30s -> exact (NO floor)", c.openUntil === NOW + 30000, JSON.stringify(c));
  c = t({ requestedMs: 0, kind: "dead", src: "dead" });
  check("C19 dead no duration -> now+24h", c.openUntil === NOW + 86400000, JSON.stringify(c));
  c = t({ requestedMs: 48 * 3600000, kind: "dead", src: "dead" });
  check("C20 dead 48h requested -> now+24h, capped=true", c.openUntil === NOW + 86400000 && c.capped === true, JSON.stringify(c));
  c = t({ requestedMs: 25 * 3600000, kind: "daily" });
  check("C21 daily 25h -> next UTC boundary binds first (12h), capped=true", c.openUntil === UTC_MIDNIGHT && c.capped === true, JSON.stringify(c));
  c = clampBreakerOpen({ nowMs: NOW, isGemini: true, requestedMs: 720 * 3600000, kind: "daily", jitterMs: 0 });
  check("C22 daily 720h (Gemini) -> next Pacific midnight, capped=true", c.openUntil === PACIFIC_MIDNIGHT && c.capped === true, JSON.stringify(c));
}
{
  // Boundary/floor edge: 23:59:30 UTC, daily, no header -> floor wins.
  const late = Date.parse("2026-12-03T23:59:30Z");
  const c = clampBreakerOpen({ nowMs: late, isGemini: false, requestedMs: 0, kind: "daily", jitterMs: 0 });
  check("C23 daily 23:59:30 no header -> now+15 min (floor wins)", c.openUntil === late + 900000, JSON.stringify(c));
  // HTTP-date 2027-01-01 daily -> next UTC midnight.
  const c2 = clampBreakerOpen({ nowMs: NOW, isGemini: false, requestedMs: Date.parse("2027-01-01T00:00:00Z") - NOW, kind: "daily", jitterMs: 0 });
  check("C24 daily HTTP-date 2027-01-01 -> next UTC midnight", c2.openUntil === UTC_MIDNIGHT && c2.capped === true, JSON.stringify(c2));
  // Pacific fall-back day (25 h day): boundary 24.5 h away, ceiling cuts to 24 h.
  const fb = Date.parse("2026-11-01T07:30:00Z");
  const c3 = clampBreakerOpen({ nowMs: fb, isGemini: true, requestedMs: 720 * 3600000, kind: "daily", jitterMs: 0 });
  check("C25 daily 720h on fall-back day -> now+24h (ceiling cuts 25 h boundary)", c3.openUntil === fb + 86400000 && c3.capped === true, JSON.stringify(c3));
  // Jitter is applied before the ceiling: 25 h + jitter on the
  // fall-back day still caps at 24 h.
  const fb2 = Date.parse("2026-11-01T07:30:00Z");
  const c4 = clampBreakerOpen({ nowMs: fb2, isGemini: true, requestedMs: 25 * 3600000, kind: "daily", jitterMs: 60000 });
  check("C26 daily 25h + 60 s jitter on fall-back day -> still now+24h", c4.openUntil === fb2 + 86400000, JSON.stringify(c4));
  // DST vectors for the Pacific boundary itself (Mar/Nov transitions).
  check("C27 pacific Mar spring-forward", nextMidnightPacificMs(Date.parse("2026-03-08T06:00:00Z")) === Date.parse("2026-03-08T08:00:00Z"));
  check("C28 pacific Nov fall-back", nextMidnightPacificMs(Date.parse("2026-11-01T07:30:00Z")) === Date.parse("2026-11-02T08:00:00Z"));
}

// ================= D. Read-side guard + legacy migration =================
{
  const { loadBreakers, loadQuotaRecords, logs } = makeKv();
  // Live OVH shape: openUntil 2027-01-01, failures 16, no openedAt.
  const store = new Map([["kahwa:llm-breakers", JSON.stringify({
    ovh: { failures: 16, openUntil: Date.parse("2027-01-01T00:00:00.876Z") },
    numes: { failures: 3, openUntil: NOW + 23 * 3600000 },
  })]]);
  const env = kvEnv(store);
  const before = store.get("kahwa:llm-breakers");
  const loaded = await loadBreakers(env);
  check("D1 legacy OVH 2027-01-01 (no openedAt) -> dropped (half-open)", !loaded.ovh, JSON.stringify(loaded.ovh));
  check("D2 guard logs breaker_overcap_on_read once", logs.filter((l) => l.name === "breaker_overcap_on_read" && l.obj.leg === "ovh").length === 1, JSON.stringify(logs));
  check("D3 guard writes nothing to KV", store.get("kahwa:llm-breakers") === before);
  check("D4 stored entry now+23h -> kept, leg skipped", loaded.numes && loaded.numes.openUntil === NOW + 23 * 3600000, JSON.stringify(loaded.numes));
}
{
  const { loadBreakers, logs } = makeKv();
  const openedAt = new Date(NOW - 25 * 3600000).toISOString();
  const store = new Map([["kahwa:llm-breakers", JSON.stringify({
    old: { failures: 4, openUntil: NOW + 7 * 86400000, openedAt },
    fresh: { failures: 1, openUntil: NOW + 3 * 3600000, openedAt: new Date(NOW - 3600000).toISOString() },
    malformed: "not-an-object",
    noopen: { failures: 2 },
  })]]);
  const loaded = await loadBreakers(kvEnv(store));
  check("D5 openedAt 25h ago, openUntil a week ahead -> capped at openedAt+24h+60s (past, failures kept)",
    loaded.old && loaded.old.openUntil === (NOW - 25 * 3600000) + 86400000 + 60000 && loaded.old.failures === 4, JSON.stringify(loaded.old));
  check("D6 openedAt 1h ago, openUntil 3h ahead -> open, unchanged",
    loaded.fresh && loaded.fresh.openUntil === NOW + 3 * 3600000, JSON.stringify(loaded.fresh));
  check("D7 malformed (non-object) entry -> dropped", !("malformed" in loaded));
  check("D8 entry without openUntil -> kept (failures survive)", loaded.noopen && loaded.noopen.failures === 2, JSON.stringify(loaded.noopen));
  // Repeated loads never extend the window (no now+24h re-anchoring).
  const again = await loadBreakers(kvEnv(store));
  check("D9 repeated load never extends the capped window", again.old && again.old.openUntil === loaded.old.openUntil, JSON.stringify(again.old));
  check("D10 no overcap log for openedAt entries", !logs.some((l) => l.name === "breaker_overcap_on_read"));
}
{
  // Legacy migration: dailyExhausted:true + future resetAt.
  const { loadBreakers, loadQuotaRecords } = makeKv();
  const resetAt = PACIFIC_MIDNIGHT;
  const store = new Map([["kahwa:llm-breakers", JSON.stringify({
    "gemini-flashlite": { failures: 0, openUntil: resetAt, dailyExhausted: true, resetAt },
    stale: { failures: 0, openUntil: NOW - 1000, dailyExhausted: true, resetAt: NOW - 1000 },
  })]]);
  const env = kvEnv(store);
  const breakers = await loadBreakers(env);
  const { map, migrated } = await loadQuotaRecords(env, breakers);
  const rec = map["gemini-flashlite"];
  check("D11 legacy daily migrates to class daily / source legacy",
    rec && rec.class === "daily" && rec.source === "legacy", JSON.stringify(rec));
  check("D12 legacy probe in 5 min", rec && rec.nextProbeMs === NOW + 300000, JSON.stringify(rec && rec.nextProbeMs));
  check("D13 legacy cooldown is the stored resetAt", rec && rec.cooldownUntilMs === resetAt, JSON.stringify(rec && rec.cooldownUntilMs));
  check("D14 migration reported in migrated list", migrated.includes("gemini-flashlite"), JSON.stringify(migrated));
  check("D15 stale legacy (resetAt past) does not migrate", !map.stale, JSON.stringify(map.stale));
  check("D16 migrateLegacyQuotaEntry: non-daily -> null",
    migrateLegacyQuotaEntry({ failures: 1, openUntil: NOW + 3600000 }, "x", NOW) === null);
  check("D17 migrateLegacyQuotaEntry: daily + 29-day resetAt caps at now+24h",
    migrateLegacyQuotaEntry({ dailyExhausted: true, resetAt: NOW + 29 * 86400000 }, "x", NOW).cooldownUntilMs === NOW + 86400000);
}

// ================= E. Per-kind quota open (geminiQuotaOpen) =================
{
  const cls = (kind, source, retryAfterMs = 0, quotaIds = []) => ({ kind, source, quotaIds, retryAfterMs });
  const q = (c, prev = null, now = NOW, opts = {}) => geminiQuotaOpen(c, prev, now, { legId: "gemini-flashlite", jitterMs: 0, ...opts });
  let r = q(cls("minute", "quota_id", 30000, [PER_MIN_ID]));
  check("E1 minute hint 30s, 1st -> 30s, no count, no persist", r.openMs === 30000 && r.countFailure === false && r.persist === false && r.consecutive429 === 1 && r.cooldownUntilMs === NOW + 30000, JSON.stringify(r));
  r = q(cls("minute", "quota_id", 0));
  check("E2 minute no hint, 1st -> 60s", r.openMs === 60000, JSON.stringify(r));
  r = q(cls("minute", "quota_id", 120000), { class: "minute", consecutive429: 1, lastSeen429Ms: NOW, cooldownUntilMs: NOW + 60000 });
  check("E3 minute 2nd consecutive, hint 120s -> 120s (ladder)", r.openMs === 120000 && r.consecutive429 === 2, JSON.stringify(r));
  r = q(cls("minute", "quota_id", 15000), { class: "minute", consecutive429: 1, lastSeen429Ms: NOW, cooldownUntilMs: NOW + 60000 });
  check("E4 minute 2nd consecutive, hint 15s -> 120s (ladder wins)", r.openMs === 120000, JSON.stringify(r));
  r = q(cls("minute", "quota_id", 0), { class: "minute", consecutive429: 2, lastSeen429Ms: NOW, cooldownUntilMs: NOW + 120000 });
  check("E5 minute 3rd consecutive -> 300s cap", r.openMs === 300000 && r.consecutive429 === 3, JSON.stringify(r));
  r = q(cls("minute", "quota_id", 0), { class: "minute", consecutive429: 5, lastSeen429Ms: NOW, cooldownUntilMs: NOW + 300000 });
  check("E6 minute 6th consecutive stays 300s", r.openMs === 300000, JSON.stringify(r));
  const prevMin = { class: "minute", consecutive429: 1, lastSeen429Ms: NOW, cooldownUntilMs: NOW + 60000 };
  r = q(cls("minute", "quota_id", 0), prevMin, NOW, { alreadyEscalated: true });
  check("E7 one escalation per invocation: 2nd 429 same invocation changes nothing",
    r.openMs === 60000 && r.consecutive429 === 1 && r.countFailure === false, JSON.stringify(r));
  r = q(cls("unknown", "unknown", 0));
  check("E8 unknown 1st no hint -> 5 min, counts once, persists", r.openMs === 300000 && r.countFailure === true && r.persist === true && r.consecutive429 === 1, JSON.stringify(r));
  r = q(cls("unknown", "unknown", 30000));
  check("E9 unknown 1st hint 30s -> 30s, does NOT persist (<60s)", r.openMs === 30000 && r.persist === false, JSON.stringify(r));
  const prevUnk = (n, lastSeen) => ({ class: "unknown", consecutive429: n, lastSeen429Ms: lastSeen, cooldownUntilMs: lastSeen + 300000 });
  r = q(cls("unknown", "unknown", 0), prevUnk(1, NOW), NOW + 360000);
  check("E10 unknown 2nd in 6h window -> 15 min", r.openMs === 900000 && r.consecutive429 === 2, JSON.stringify(r));
  r = q(cls("unknown", "unknown", 0), prevUnk(2, NOW), NOW + 360000);
  check("E11 unknown 3rd in window -> 30 min", r.openMs === 1800000 && r.consecutive429 === 3, JSON.stringify(r));
  r = q(cls("unknown", "unknown", 0), prevUnk(3, NOW), NOW + 360000);
  check("E12 unknown 4th stays 30 min", r.openMs === 1800000 && r.consecutive429 === 4, JSON.stringify(r));
  r = q(cls("unknown", "unknown", 0), prevUnk(2, NOW - 7 * 3600000), NOW);
  check("E13 unknown after 6h+ window -> resets to 1st (5 min)", r.openMs === 300000 && r.consecutive429 === 1, JSON.stringify(r));
  r = q(cls("unknown", "unknown", 0), prevUnk(1, NOW), NOW, { alreadyEscalated: true });
  check("E14 unknown already-escalated -> unchanged, no count", r.openMs === 300000 && r.countFailure === false, JSON.stringify(r));
  r = q(cls("daily", "quota_id", 0, [PER_DAY_ID]), null, NOW, { jitterMs: 30000 });
  check("E15 daily quotaId -> Pacific midnight +60s +jitter, probe T+60min",
    r.cooldownUntilMs === PACIFIC_MIDNIGHT + 90000 && r.nextProbeMs === NOW + 3600000 && r.persist === true && r.countFailure === false, JSON.stringify(r));
  r = q(cls("daily", "quota_metric", 0), null, NOW, { jitterMs: 0 });
  check("E16 daily quota_metric -> same midnight path as quota_id", r.cooldownUntilMs === PACIFIC_MIDNIGHT + 60000 && r.nextProbeMs === NOW + 3600000, JSON.stringify(r));
  r = q(cls("daily", "body_regex", 0));
  check("E17 daily message/body_regex -> 60-min open, then one probe",
    r.openMs === 3600000 && r.nextProbeMs === NOW + 3600000 && r.persist === true, JSON.stringify(r));
  const prevMsg = { class: "daily", source: "body_regex", consecutive429: 1, lastSeen429Ms: NOW, cooldownUntilMs: NOW + 3600000, nextProbeMs: NOW + 3600000, probeCount: 0 };
  r = q(cls("daily", "body_regex", 0), prevMsg, NOW + 3600000, { jitterMs: 0, isProbe: true });
  check("E18 message-daily probe returns daily -> midnight +60s",
    r.cooldownUntilMs === PACIFIC_MIDNIGHT + 60000 && r.nextProbeMs === NOW + 7200000, JSON.stringify(r));
  check("E19 daily record keyGroup is the leg id (leg-scoped)", r.keyGroup === "gemini-flashlite", JSON.stringify(r));
  check("E20 quotaIdSeen truncated to 120 chars",
    q(cls("minute", "quota_id", 0, ["x".repeat(200)]), null, NOW).quotaIdSeen.length === 120);
  // 24 h ceiling on the daily quota record itself (just after a
  // Pacific midnight the next one is ~24 h away).
  const justAfter = Date.parse("2026-12-04T08:00:01Z");
  r = q(cls("daily", "quota_id", 0, [PER_DAY_ID]), null, justAfter, { jitterMs: 60000 });
  check("E21 daily just after Pacific midnight caps at now+24h", r.cooldownUntilMs === justAfter + 86400000, JSON.stringify(r));
}

// ================= F. Spacing governor =================
{
  const pacer = newGeminiPacer();
  const last = { "gemini-flashlite": NOW - 1000 };
  check("F1 2nd call 1s after 1st waits 3.5s", geminiSpacingWait(last, "gemini-flashlite", pacer, NOW) === 3500);
  check("F2 pacer counts the wait", pacer.waits === 1 && pacer.waitedMs === 3500, JSON.stringify(pacer));
  check("F3 2nd call 5s after 1st waits 0", geminiSpacingWait({ "gemini-flashlite": NOW - 5000 }, "gemini-flashlite", newGeminiPacer(), NOW) === 0);
  const capped = newGeminiPacer(); capped.waits = 2; capped.waitedMs = 7000;
  check("F4 cap 2 waits -> proceed (0)", geminiSpacingWait(last, "gemini-flashlite", capped, NOW) === 0);
  const spent = newGeminiPacer(); spent.waits = 1; spent.waitedMs = 9000;
  check("F5 cap 9s waited -> proceed (0)", geminiSpacingWait(last, "gemini-flashlite", spent, NOW) === 0);
  const partial = newGeminiPacer(); partial.waits = 1; partial.waitedMs = 8000;
  check("F6 wait clamped to remaining budget (1000ms)", geminiSpacingWait(last, "gemini-flashlite", partial, NOW) === 1000);
  check("F7 no previous call -> 0", geminiSpacingWait({}, "gemini-flashlite", newGeminiPacer(), NOW) === 0);
}

// ================= G. Walker behaviour (callLLM / callLLMChat) =================
async function runWalker() {
  // One factory call per scenario (fresh GEMINI_QUOTA_MEM from the
  // W1 block inside each factory closure).
  const mk = (geminiMode) => {
    const state = { geminiCalls: 0, openaiCalls: 0, geminiRawCalls: 0, openaiChainCalls: 0 };
    const logs = [];
    const store = new Map();
    const env = kvEnv(store);
    const gemini = async () => {
      state.geminiCalls++;
      return geminiMode(state);
    };
    const openai = async () => { state.openaiCalls++; return { ok: true, text: "openai reply text" }; };
    const geminiRaw = async () => {
      state.geminiRawCalls++;
      return geminiMode(state);
    };
    const openaiChain = async () => { state.openaiChainCalls++; return { ok: true, text: "openai chat reply text" }; };
    const f = new Function("log", "env", "store", "logs", "callGemini", "callOpenAIChain", "callGeminiRaw", "callOpenAIChatChain", "LLM_BREAKERS_KEY", "LLM_BREAKER_OPEN_MS", "LLM_CHAIN_BUDGET_MS",
      "const validLlmText = (t) => typeof t === \"string\" && t.trim().length >= 8;\n" +
      "const LLM_LEGS = [{ id: \"gemini-flashlite\", kind: \"gemini\", key: \"gemini-key\", model: \"gemini-3.5-flash-lite\", endpoint: \"\" }, { id: \"fake-openai\", kind: \"openai\", key: \"k\", model: \"m\", endpoint: \"https://x.invalid\" }];\n" +
      "const validChatText = (t) => typeof t === \"string\" && t.length > 0;\n" +
      "const LLM_CHAT_BUDGET_MS = 80000;\n" +
      "const LLM_CHAT_MAX_TOKENS_DEFAULT = 4000;\n" +
      "const LLM_CHAT_MAX_TOKENS_MAX = 8000;\n" +
      "const llmLegs = (env) => LLM_LEGS;\n" +
      "const loadModelOverrides = async (env) => ({});\n" +
      "const arabicRatio = (t) => { const s = String(t || \"\"); const m = s.match(/[\\u0600-\\u06FF]/g); return m ? m.length / Math.max(1, s.length) : 0; };\n" +
      "const callWorkersAI = async () => ({ ok: true, text: \"workers ai reply\" });\n" +
      "const callWorkersAIRaw = async () => ({ ok: true, text: \"workers ai reply\" });\n" +
      breakerSpan + "\n" + utcMidSrc + "\n" + pacificSrc + "\n" + goDurSrc + "\n" + w1BlockSrc + "\n" + callLLMSrc + "\n" + callLLMChatSrc + "\n" +
      "return { callLLM, callLLMChat, env, store, logs, quotaMem: GEMINI_QUOTA_MEM, getGeminiLastCall: () => GEMINI_LAST_CALL_MS };");
    const out = f(
      (name, obj) => logs.push({ name, obj }), env, store, logs, gemini, openai, geminiRaw, openaiChain,
      LLM_BREAKERS_KEY, LLM_BREAKER_OPEN_MS, LLM_CHAIN_BUDGET_MS);
    out.state = state;
    return out;
  };
  const minute429 = () => ({ ok: false, status: 429, retryAfter: 30, retryAfterMs: 30000, dailyExhausted: false, resetAt: 0, rateKind: "minute", quotaSource: "quota_id", quotaIds: [PER_MIN_ID], retryAfterRaw: 30, bodyPreview: "" });
  const daily429 = () => ({ ok: false, status: 429, retryAfter: 0, retryAfterMs: 0, dailyExhausted: true, resetAt: 0, rateKind: "daily", quotaSource: "quota_id", quotaIds: [PER_DAY_ID], retryAfterRaw: null, bodyPreview: "" });
  const msgDaily429 = () => ({ ok: false, status: 429, retryAfter: 0, retryAfterMs: 0, dailyExhausted: true, resetAt: 0, rateKind: "daily", quotaSource: "body_regex", quotaIds: [], retryAfterRaw: null, bodyPreview: "quota exceeded" });
  const unknown429 = () => ({ ok: false, status: 429, retryAfter: 0, retryAfterMs: 0, dailyExhausted: false, resetAt: 0, rateKind: "unknown", quotaSource: "unknown", quotaIds: [], retryAfterRaw: null, bodyPreview: "" });
  const okText = (t) => () => ({ ok: true, text: t });

  // H1: minute-429 falls through to the next leg; immediate re-call
  // skips Gemini on the memory cooldown; after +61 s it is callable.
  {
    setNow(NOW);
    const w = mk(() => minute429());
    const r1 = await w.callLLM(w.env, "hello world");
    check("H1a minute-429 -> falls through to openai", r1 === "openai reply text" && w.state.geminiCalls === 1 && w.state.openaiCalls === 1, "r=" + r1 + " gemini=" + w.state.geminiCalls);
    check("H1b minute-429 wrote NO breaker entry and NO quota KV", w.store.size === 0, JSON.stringify([...w.store.keys()]));
    check("H1c minute cooldown lives in memory", w.quotaMem.has("gemini-flashlite") && w.quotaMem.get("gemini-flashlite").class === "minute", JSON.stringify([...w.quotaMem.keys()]));
    const r2 = await w.callLLM(w.env, "hello world");
    check("H1d immediate 2nd call skips Gemini (memory cooldown)", w.state.geminiCalls === 1 && r2 === "openai reply text", "gemini=" + w.state.geminiCalls);
    advance(61000);
    // After +61 s the memory cooldown has expired: a fresh walker
    // seeded with the expired record can call Gemini again.
    const w3 = mk(okText("gemini ok reply"));
    w3.quotaMem.set("gemini-flashlite", { class: "minute", cooldownUntilMs: NOW + 60000, nextProbeMs: null, consecutive429: 1, lastSeen429Ms: NOW, source: "quota_id", keyGroup: "gemini-flashlite" });
    const r3 = await w3.callLLM(w3.env, "hello world");
    check("H1e after +61s Gemini callable again, returns its text", r3 === "gemini ok reply" && w3.state.geminiCalls === 1, "r=" + r3);
  }
  // H2: a later 500 does NOT inherit the uncounted 429 (failures start at 1).
  {
    setNow(NOW);
    const w = mk(() => minute429());
    await w.callLLM(w.env, "hello world");
    const w2 = mk(() => ({ ok: false, status: 500, retryAfter: 0, dailyExhausted: false, resetAt: 0 }));
    const r = await w2.callLLM(w2.env, "hello world");
    const b2 = kvGet(w2.store, "kahwa:llm-breakers");
    check("H2 minute-429 then 500 -> breaker failures start at 1 (not 2)",
      r === "openai reply text" && b2 && b2["gemini-flashlite"].failures === 1 && b2["gemini-flashlite"].openUntil === 0,
      "r=" + r + " breakers=" + JSON.stringify(b2));
  }
  // H3: daily-from-quotaId -> breaker failures 0, openUntil in
  // (midnight, midnight+120s], persisted daily quota record.
  {
    setNow(NOW);
    const w = mk(() => daily429());
    const r = await w.callLLM(w.env, "hello world");
    check("H3a daily-429 still falls through to openai", r === "openai reply text", "r=" + r);
    const breakers = kvGet(w.store, "kahwa:llm-breakers");
    const quota = kvGet(w.store, "kahwa:llm-quota");
    check("H3b breaker failures === 0 (not counted)", breakers && breakers["gemini-flashlite"] && breakers["gemini-flashlite"].failures === 0, JSON.stringify(breakers));
    check("H3c breaker openUntil in (Pacific midnight, +120s]",
      breakers && breakers["gemini-flashlite"].openUntil > PACIFIC_MIDNIGHT && breakers["gemini-flashlite"].openUntil <= PACIFIC_MIDNIGHT + 120000,
      JSON.stringify(breakers && breakers["gemini-flashlite"].openUntil));
    check("H3d persisted quota record daily/quota_id", quota && quota["gemini-flashlite"] && quota["gemini-flashlite"].class === "daily" && quota["gemini-flashlite"].source === "quota_id", JSON.stringify(quota));
    check("H3e nextProbeMs === now+60min", quota && quota["gemini-flashlite"].nextProbeMs === NOW + 3600000, JSON.stringify(quota && quota["gemini-flashlite"].nextProbeMs));
    check("H3f no misclassify log for a confirmed daily", !w.logs.some((l) => l.name === "llm.quota.misclassify_suspect"), JSON.stringify(w.logs.map((l) => l.name)));
  }
  // H4: daily-from-message -> 60-min open, probe at +61 min returns
  // 200 -> leg closes, no misclassify.
  {
    setNow(NOW);
    const w = mk(() => msgDaily429());
    await w.callLLM(w.env, "hello world");
    const breakers = kvGet(w.store, "kahwa:llm-breakers");
    const quota = kvGet(w.store, "kahwa:llm-quota");
    check("H4a message-daily -> 60-min open", breakers && breakers["gemini-flashlite"].openUntil === NOW + 3600000, JSON.stringify(breakers && breakers["gemini-flashlite"].openUntil));
    check("H4b message-daily quota record stored", quota && quota["gemini-flashlite"].class === "daily" && quota["gemini-flashlite"].source === "body_regex", JSON.stringify(quota));
    // Probe: same walker, gemini now ok; advance past the cooldown.
    const w2 = mk(okText("gemini ok reply"));
    w2.store.set("kahwa:llm-breakers", w.store.get("kahwa:llm-breakers"));
    w2.store.set("kahwa:llm-quota", w.store.get("kahwa:llm-quota"));
    setNow(NOW + 61 * 60 * 1000);
    const r2 = await w2.callLLM(w2.env, "hello world");
    check("H4c probe at +61min returns 200 -> leg closes, returns gemini text", r2 === "gemini ok reply" && w2.state.geminiCalls === 1, "r=" + r2 + " gemini=" + w2.state.geminiCalls);
    check("H4d probe closes breaker + quota records", !kvGet(w2.store, "kahwa:llm-breakers")?.["gemini-flashlite"] && !kvGet(w2.store, "kahwa:llm-quota")?.["gemini-flashlite"], JSON.stringify([...w2.store.keys()]));
    check("H4e llm.quota.close probe_ok logged", w2.logs.some((l) => l.name === "llm.quota.close" && l.obj.reason === "probe_ok"), JSON.stringify(w2.logs.map((l) => l.name)));
    check("H4f no misclassify for a message-daily close", !w2.logs.some((l) => l.name === "llm.quota.misclassify_suspect"));
    // Probe-returns-daily-429 variant: midnight open.
    const w3 = mk(() => daily429());
    w3.store.set("kahwa:llm-breakers", w.store.get("kahwa:llm-breakers"));
    w3.store.set("kahwa:llm-quota", w.store.get("kahwa:llm-quota"));
    setNow(NOW + 61 * 60 * 1000);
    const r3 = await w3.callLLM(w3.env, "hello world");
    const b3 = kvGet(w3.store, "kahwa:llm-breakers");
    check("H4g probe returns daily-429 -> falls through, midnight open",
      r3 === "openai reply text" && b3 && b3["gemini-flashlite"].openUntil > PACIFIC_MIDNIGHT && b3["gemini-flashlite"].openUntil <= PACIFIC_MIDNIGHT + 120000,
      "r=" + r3 + " open=" + (b3 && b3["gemini-flashlite"].openUntil));
  }
  // H5: unknown escalation across invocations (5m -> 15m -> 30m,
  // failures 1 -> 2 -> 3), then success clears.
  {
    setNow(NOW);
    const w = mk(() => unknown429());
    await w.callLLM(w.env, "hello world");
    let b = kvGet(w.store, "kahwa:llm-breakers");
    check("H5a unknown 1st -> 5 min open, failures 1", b && b["gemini-flashlite"].openUntil === NOW + 300000 && b["gemini-flashlite"].failures === 1, JSON.stringify(b));
    const w2 = mk(() => unknown429());
    w2.store.set("kahwa:llm-breakers", w.store.get("kahwa:llm-breakers"));
    w2.store.set("kahwa:llm-quota", w.store.get("kahwa:llm-quota"));
    setNow(NOW + 6 * 60 * 1000);
    await w2.callLLM(w2.env, "hello world");
    b = kvGet(w2.store, "kahwa:llm-breakers");
    check("H5b unknown 2nd -> 15 min open, failures 2", b && b["gemini-flashlite"].openUntil === NOW + 6 * 60000 + 900000 && b["gemini-flashlite"].failures === 2, JSON.stringify(b));
    const w3 = mk(() => unknown429());
    w3.store.set("kahwa:llm-breakers", w2.store.get("kahwa:llm-breakers"));
    w3.store.set("kahwa:llm-quota", w2.store.get("kahwa:llm-quota"));
    setNow(NOW + 22 * 60 * 1000); // past the 15-min open from +6min (expires +21min)
    await w3.callLLM(w3.env, "hello world");
    b = kvGet(w3.store, "kahwa:llm-breakers");
    check("H5c unknown 3rd -> 30 min open, failures 3", b && b["gemini-flashlite"].openUntil === NOW + 22 * 60000 + 1800000 && b["gemini-flashlite"].failures === 3, JSON.stringify(b));
    const w4 = mk(okText("gemini ok reply"));
    w4.store.set("kahwa:llm-breakers", w3.store.get("kahwa:llm-breakers"));
    w4.store.set("kahwa:llm-quota", w3.store.get("kahwa:llm-quota"));
    setNow(NOW + 53 * 60 * 1000); // past the 30-min open from +22min (expires +52min)
    const r4 = await w4.callLLM(w4.env, "hello world");
    check("H5d success after the cooldown clears breaker + quota", r4 === "gemini ok reply" && !kvGet(w4.store, "kahwa:llm-breakers")?.["gemini-flashlite"], "r=" + r4);
  }
  // H6: V6 fall-through on a probe (callLLM + callLLMChat).
  {
    setNow(NOW + 3600000);
    const seed = (store) => {
      store.set("kahwa:llm-breakers", JSON.stringify({ "gemini-flashlite": { failures: 0, openUntil: PACIFIC_MIDNIGHT } }));
      store.set("kahwa:llm-quota", JSON.stringify({ "gemini-flashlite": {
        class: "daily", source: "quota_id", cooldownUntilMs: PACIFIC_MIDNIGHT + 60000,
        nextProbeMs: NOW + 3600000, consecutive429: 1, lastSeen429Ms: NOW, quotaIdSeen: PER_DAY_ID, keyGroup: "gemini-flashlite", probeCount: 0,
      } }));
    };
    // callLLM
    const w = mk(() => daily429());
    seed(w.store);
    const r = await w.callLLM(w.env, "hello world");
    const q = kvGet(w.store, "kahwa:llm-quota");
    check("H6a V6 callLLM: probe 429 falls through to openai", r === "openai reply text" && w.state.geminiCalls === 1 && w.state.openaiCalls === 1, "r=" + r + " gemini=" + w.state.geminiCalls);
    check("H6b V6 callLLM: probe advances nextProbeMs +60min", q && q["gemini-flashlite"].nextProbeMs === NOW + 7200000, JSON.stringify(q && q["gemini-flashlite"].nextProbeMs));
    check("H6c V6 callLLM: probe 429 logged", w.logs.some((l) => l.name === "llm.quota.probe" && l.obj.result === "429"), JSON.stringify(w.logs.map((l) => l.name)));
    // callLLMChat
    const w2 = mk(() => daily429());
    seed(w2.store);
    const r2 = await w2.callLLMChat(w2.env, [{ role: "user", content: "hello world" }]);
    check("H6d V6 callLLMChat: probe 429 falls through to openai", r2 && r2.text === "openai chat reply text" && r2.leg === "fake-openai" && w2.state.geminiRawCalls === 1 && w2.state.openaiChainCalls === 1, JSON.stringify({ text: r2 && r2.text, leg: r2 && r2.leg, geminiRaw: w2.state.geminiRawCalls }));
    check("H6e V6 callLLMChat: gemini fail logged before the openai success", w2.logs.some((l) => l.name === "llm_chat_fail" && l.obj.leg === "gemini-flashlite" && l.obj.status === 429) && w2.logs.some((l) => l.name === "llm_chat_ok" && l.obj.leg === "fake-openai"), JSON.stringify(w2.logs.map((l) => l.name)));
  }
  // H7: V7 source scan — no openUntil/resetAt computation outside the
  // shared clamp in the LLM region (before the sched section).
  {
    const schedStart = SRC.indexOf("//   kahwa:sched-breakers");
    const llmRegion = schedStart >= 0 ? SRC.slice(0, schedStart) : SRC;
    const lines = llmRegion.split("\n");
    const badOpenUntil = lines.filter((l) => /openUntil\s*=/.test(l) && !/openUntil\s*=\s*(0|clamped\.openUntil|c\.openUntil|prev\.openUntil|applied\.openUntil)/.test(l) && !/Number\.isFinite\(entry\.openUntil\)/.test(l) && !/openUntil:/.test(l) && !/\/\//.test(l.split("openUntil")[0]));
    // (The clamp-routed resetAt is a two-line ternary: the
    // clampBreakerOpen call sits on the line after "const resetAt =".)
    const badResetAt = lines.filter((l, i) => /resetAt\s*=/.test(l) && !/clampBreakerOpen/.test(l) && !/clampBreakerOpen/.test(lines[i + 1] || "") && !/resetAt\s*=\s*0/.test(l) && !/Number\(entry\.resetAt\)/.test(l));
    const directNowPlus = lines.filter((l) => /openUntil\s*=\s*Date\.now\(\)\s*\+|resetAt\s*=\s*Date\.now\(\)\s*\+/.test(l));
    check("H7a no direct openUntil = Date.now() + ... anywhere in the LLM region", directNowPlus.length === 0, JSON.stringify(directNowPlus.slice(0, 3)));
    check("H7b every openUntil assignment is 0 / clamp-routed / a copy", badOpenUntil.length === 0, JSON.stringify(badOpenUntil.slice(0, 3)));
    check("H7c every resetAt assignment is clamp-routed or literal 0", badResetAt.length === 0, JSON.stringify(badResetAt.slice(0, 3)));
    const writerFns = ["callLLM", "callLLMChat", "callOpenAIChat", "callOpenAIChatRaw", "applyLlmFailure", "gemini429Result", "callGemini", "callGeminiRaw", "callWorkersAI"];
    const noClamp = writerFns.filter((f) => {
      const s = extractFn(SRC, "function " + f) || "";
      return /openUntil\s*=\s*Date\.now|resetAt\s*=\s*Date\.now|nextMidnightUtcMs\(Date\.now\(\)\)|nextMidnightPacificMs\(Date\.now\(\)\)/.test(s);
    });
    check("H7d none of the 9 writer functions computes openUntil/resetAt directly", noClamp.length === 0, JSON.stringify(noClamp));
  }
}

await runWalker();
setNow(NOW);

console.log(`\n=== DONE: ${passed} passed, ${failed} failed ===`);
if (failed > 0) process.exit(1);
