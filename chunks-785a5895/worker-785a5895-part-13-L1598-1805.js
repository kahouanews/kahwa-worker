const LLM_CHAT_TIMEOUT_MS = 30000; // per-leg timeout for /chat (long JSON replies need more than callLLM's 8 s)
const LLM_CHAT_BUDGET_MS = 80000; // whole-chain budget for /chat (keeps the request under the ~100 s edge timeout)
const LLM_CHAT_MAX_TOKENS_DEFAULT = 4000; // a morning script JSON is thousands of tokens
const LLM_CHAT_MAX_TOKENS_MAX = 8000;

// Model overrides (auto-updater, 2026-11-16): KV key "kahwa:llm-models"
// maps leg id -> model id. Written ONLY by the kahwa-model-checker
// worker after a newer FREE model in the same family appears AND
// passes the Arabic smoke test. One KV read per callLLM/callLLMChat/
// healthCheck invocation (same pattern as loadBreakers). Missing /
// invalid / no-KV -> {} (plain var / hardcoded default rules).
// Values must be non-empty strings; "_meta" (audit trail) is ignored.
// Delete the key to revert every leg to its pinned model, no deploy.
const LLM_MODELS_KEY = "kahwa:llm-models";
async function loadModelOverrides(env) {
  if (!env.KAHWA_STATE) return {};
  try {
    const raw = await env.KAHWA_STATE.get(LLM_MODELS_KEY).catch(() => null);
    if (!raw) return {};
    const map = JSON.parse(raw);
    if (!map || typeof map !== "object" || Array.isArray(map)) return {};
    const out = {};
    for (const [k, val] of Object.entries(map)) {
      if (k === "_meta") continue;
      if (typeof val === "string" && val.trim()) out[k] = val.trim();
    }
    return out;
  } catch { return {}; }
}

async function loadBreakers(env) {
  if (!env.KAHWA_STATE) return {};
  try {
    const raw = await env.KAHWA_STATE.get(LLM_BREAKERS_KEY).catch(() => null);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

async function saveBreakers(env, map) {
  if (!env.KAHWA_STATE) return;
  try { await env.KAHWA_STATE.put(LLM_BREAKERS_KEY, JSON.stringify(map)); } catch { /* breaker state is best-effort; the chain works without it */ }
}

function nextMidnightUtcMs(nowMs) {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0);
}

function nextMidnightPacificMs(nowMs) {
  // Midnight Pacific = 07:00 UTC (PDT) / 08:00 UTC (PST). 08:00 UTC
  // is at most 1 h late — safe: the breaker simply opens a little long.
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 8, 0, 0);
}

function parseRetryAfter(v) {
  if (!v) return 0;
  const n = parseInt(String(v).trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// Go duration strings ("2m59.56s", "1h2m", "500ms") → ms, or 0.
function parseGoDurationMs(v) {
  if (!v) return 0;
  const m = String(v).trim().match(/^(?:(\d+)h)?(?:(\d+)m)?([\d.]+)s$/);
  if (!m) return 0;
  const h = parseInt(m[1] || "0", 10), min = parseInt(m[2] || "0", 10), s = parseFloat(m[3] || "0");
  const ms = (h * 3600 + min * 60 + s) * 1000;
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

// Walk the ordered legs top→bottom and return the first usable
// text, or null (caller uses the template fallback). A leg is
// skipped when: its test-first flag is off, it has no key (or no
// endpoint/model) configured, it has no call shape, or its breaker
// is OPEN. Any failure moves to the next leg — the slot never fails
// because one LLM failed. LLM_START_LEG (a leg id, testing only —
// leave unset in production) starts the walk at that leg; the
// order below it is unchanged.
async function callLLM(env, item, opts = {}) {
  // opts.systemPrompt / opts.bannedCheck: the sports robot passes its
  // own prompt + goalbot banned rule; slots pass nothing (defaults).
  const overrides = await loadModelOverrides(env);
  if (Object.keys(overrides).length) log("llm_model_override", { overrides });
  const legs = llmLegs(env, overrides);
  const breakers = await loadBreakers(env);
  const t0 = Date.now();
  let dirty = false;
  const startId = (env.LLM_START_LEG || "").toLowerCase();
  const startIdx = startId ? Math.max(0, legs.findIndex((l) => l.id === startId)) : 0;
  // F2 (2026-11-21): best quality-failed draft (highest arabicRatio among
  // legs that returned usable text below the 0.7 ratio). callLLM's
  // arabicOnly acceptance discards weak drafts, so without this the
  // ladder could never see a Grade-B-ratio draft to repair — the repair
  // input would not exist. Only opts.returnBest callers (the Sports
  // ladder) receive it; every other caller keeps today's null.
  let best = null;

  for (let i = startIdx; i < legs.length; i++) {
    const leg = legs[i];
    if (Date.now() - t0 > LLM_CHAIN_BUDGET_MS) {
      log("llm_budget", { reason: "chain budget exceeded, no LLM text" });
      break;
    }
    if (leg.testFlag && (env[leg.testFlag] || "false") !== "true") {
      log("llm_skip", { leg: leg.id, reason: "test-first flag off" });
      continue;
    }
    if (leg.evalOnly && env.NIM_EVAL_ONLY !== "true") {
      log("llm_skip", { leg: leg.id, reason: "eval-only leg (NIM trial terms bar production use)" });
      continue;
    }
    if (leg.kind === "none") {
      log("llm_skip", { leg: leg.id, reason: "no call shape (kept in order only)" });
      continue;
    }
    if (leg.kind === "workers-ai") {
      // Workers AI needs the AI binding, not a key secret.
      if (!env.AI) { log("llm_skip", { leg: leg.id, reason: "no AI binding" }); continue; }
    } else {
      if (!leg.key && !leg.noKey) { log("llm_skip", { leg: leg.id, reason: "no key secret configured" }); continue; }
      if (leg.kind === "openai" && (!leg.endpoint || !leg.model)) {
        log("llm_skip", { leg: leg.id, reason: "endpoint/model not configured" });
        continue;
      }
      if (leg.kind === "gemini" && !leg.model) {
        log("llm_skip", { leg: leg.id, reason: "model not configured" });
        continue;
      }
    }
    const br = breakers[leg.id];
    if (br && br.openUntil > Date.now()) {
      log("llm_skip", { leg: leg.id, reason: "breaker OPEN", openUntil: br.openUntil });
      continue;
    }

    let res;
    try {
      if (leg.kind === "openai") res = await callOpenAIChain(env, leg, item, opts.systemPrompt, opts.bannedCheck);
      else if (leg.kind === "gemini") res = await callGemini(env, leg.key, leg.model, item, opts.systemPrompt, opts.bannedCheck);
      else res = await callWorkersAI(env, leg.model, item, leg.models, opts.systemPrompt, opts.bannedCheck);
    } catch (e) {
      res = { ok: false, status: 0 };
      log("llm_error", { leg: leg.id, reason: String(e?.name || e).slice(0, 80) });
    }
    if (res.ok && validLlmText(res.text, opts.bannedCheck) && (!opts.arabicOnly || arabicRatio(res.text) >= 0.7)) {
      if (breakers[leg.id]) { delete breakers[leg.id]; dirty = true; }
      if (dirty) await saveBreakers(env, breakers);
      log("llm_ok", { leg: leg.id });
      return res.text;
    }
    // F2 §2e(i) (2026-11-21): a leg that RETURNED text but weak Arabic
    // is a QUALITY failure, not a reliability failure — log it and move
    // on WITHOUT counting it toward the breaker. Only transport/HTTP/5xx
    // failures count. (Before: a weak-Arabic leg opened its own breaker
    // after 3 quality fails — the 14:30 trace shows gemini-flashlite
    // status 0 + a Fanar gate fail; the primary must not be breaker-
    // opened by bad Arabic, only by being down.)
    if (res.ok && validLlmText(res.text, opts.bannedCheck) && opts.arabicOnly && arabicRatio(res.text) < 0.7) {
      const r = arabicRatio(res.text);
      if (!best || r > best.ratio) best = { text: res.text, ratio: r };
      log("llm_quality_fail", { leg: leg.id, ratio: +r.toFixed(2) });
      continue;
    }
    // Failure: record it, open the breaker per the rule, move on.
    const prev = breakers[leg.id] || { failures: 0, openUntil: 0 };
    const failures = prev.failures + 1;
    let openUntil = 0;
    if (leg.dead) {
      openUntil = nextMidnightUtcMs(Date.now()); // known-dead: ONE failure opens it
    } else if (res.dailyExhausted) {
      openUntil = res.resetAt || nextMidnightUtcMs(Date.now());
    } else if (failures >= 3) {
      const waitMs = res.retryAfter ? res.retryAfter * 1000 : 0;
      openUntil = Date.now() + Math.max(LLM_BREAKER_OPEN_MS, waitMs);
    }
    breakers[leg.id] = { failures, openUntil };
    dirty = true;
    log("llm_fail", { leg: leg.id, status: res.status || 0, failures, openUntil });
  }
  if (dirty) await saveBreakers(env, breakers);
  // F2: the ladder repairs the best failed draft instead of re-walking
  // the chain (which would return the same weak result). Only when the
  // caller asked for it — the ladder grades the draft itself and posts
  // only on Grade A, so a weak draft can never leak into a post.
  if (opts.returnBest && best) return best.text;
  return null;
}

// One OpenAI-compatible chat-completions call. Timeout 8 s.
// Returns { ok: true, text } or { ok: false, status, retryAfter,
// dailyExhausted, resetAt }. Never throws past the caller.
// Optional 9th arg `maxTokens`: a per-leg token budget (NIM chain: 1200 —
// reasoning models need the headroom). Legs without it send max_tokens 150,
// byte-identical to before.
// Optional 6th arg `reasoning`: a per-leg OpenRouter `reasoning` object
// (e.g. { effort: "none" }) spread into the request body only when
// provided — legs without it send a byte-identical body to before.
// dailyExhausted is true only on a 429 whose
// x-ratelimit-remaining-requests header is 0 (the day's request
// budget is spent — retrying today is pointless); a plain 429 is
// an RPM/TPM hit and the leg stays eligible after backoff.
  // (5) Writer user message (fix 2026-11-25): the writer's user
  // message carried NO date at all — no pubDate, no today — so the
  // model conflated the source's two dates (Ronaldinho: Sept 2015 vs
  // 15 Nov 2026) and the "dates literally in the source" rule blessed
  // the wrong month. The message now carries the item's publish date
  // and today's date (UTC) whenever a pubDate exists; items without