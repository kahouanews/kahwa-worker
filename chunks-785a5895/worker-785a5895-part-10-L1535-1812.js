    // REMOVED 2026-11-14 (dormant-legs package, approved by Momo): rank 22 Manus — kind "none", no call shape. Ranks are not renumbered.
    // REMOVED 2026-11-11 (cleanup PR): ranks 23 HF Inference (free
    // credit $0 since 7 Oct 2026) and 24 GitHub Models (retired
    // 30 Jul 2026) — both known-dead; their vars were already
    // removed 2026-11-10. Ranks are not renumbered.
    // BazaarLink (rank 25, last resort): free $0, OpenAI-compatible
    // (api.bazaarlink.ai/v1/chat/completions), model qwen/qwen3.7-flash:free
    // (:free suffix = $0/$0 per 1M tokens per live catalog probe 2026-11-21;
    // the bare model bills $0.03/$0.13 per 1M).
    // Test call 2026-11-10 returned HTTP 200 with a correct Arabic
    // answer, cost $0. Free quota is small (10 RPM / ~60 req/day per
    // the docs) so it sits last — an emergency leg only. Endpoint +
    // model are hardcoded defaults (no new vars — Workers Free
    // 64-var cap). Secret BAZAARLINK_API_KEY (set after the key is
    // created; leg is skipped while the key is absent).
    { id: "bazaarlink", rank: 25, status: "proven", kind: "openai",
      endpoint: v("LLM_BAZAARLINK_ENDPOINT", "https://api.bazaarlink.ai/v1/chat/completions"),
      model: m("bazaarlink", "LLM_BAZAARLINK_MODEL", "qwen/qwen3.7-flash:free"), key: env.BAZAARLINK_API_KEY },
    // RE-POINTED 2026-11-22 (Momo's order — the account works, verified live
    // 22 Nov: momomani1995, org "kahwa-coding", API User Verified, 40 rpm).
    // Old model deepseek-ai/deepseek-v4.1-flash EOL'd 16 Nov 2026 (HTTP 410).
    // Primary moonshotai/kimi-k3.1-pro — live-probed 22 Nov (HTTP 200,
    // finish=stop, real Arabic). AUTO-FAILOVER inside the leg: `models`
    // holds the chain in order (minimax-m3.1-flash → muse-glimmer-30b →
    // nemotron-3.5-lightning → mistral-large-4-1t, all live-probed 22 Nov);
    // a dead model (410/404/429/timeout/empty content) moves to the next
    // model in the SAME call — no human step, no new invocation. The model
    // that finally answers is logged as nim_model_used. EXCLUDED:
    // z-ai/glm-5.3-flash (chat times out twice), google/gemma-3-12b-it
    // (404 "not found for account"). Nemotron sits 4th and Mistral last:
    // both need the 1200 budget (708 / 261 reasoning tokens for one
    // sentence; empty at 300, works at 1200).
    // EVAL-ONLY (NIM demotion 2026-11-15): NVIDIA API Trial Terms
    // §1.2/§1.4 bar production use, so the leg never fires on live
    // traffic — only when NIM_EVAL_ONLY=true (explicit testing), or via
    // the admin POST /chat {"evalLeg":"nim"} probe (2026-11-22), which
    // runs this leg directly for one authenticated request (no var,
    // no ladder effect — the live-firing proof, since the 64-var
    // ceiling leaves no slot for an NIM_EVAL_ONLY var).
    // maxTokens 1200: the chain models are reasoning models — Kimi needed
    // 300 tokens for one sentence, Nemotron 720, Mistral 272; 1200 leaves
    // room for a rewrite answer. Models that answer early stop early, so
    // the cap costs nothing when the primary answers. Key NIM_API_KEY
    // (Infisical, Never Expire, minted 22 Nov 2026).
    { id: "nim", rank: 26, status: "legacy", kind: "openai", evalOnly: true,
      endpoint: v("LLM_NIM_ENDPOINT", "https://integrate.api.nvidia.com/v1/chat/completions"),
      model: m("nim", "LLM_NIM_MODEL", "moonshotai/kimi-k3.1-pro"),
      models: ["minimaxai/minimax-m3.1-flash", "meta/muse-glimmer-30b", "nvidia/nemotron-3.5-lightning-30b-a3b", "mistralai/mistral-large-4-1t-a52b"],
      maxTokens: 1200, key: env.NIM_API_KEY },
    // REMOVED 2026-11-14 (dormant-legs package, approved by Momo): rank 27 Cohere — trial terms bar production/commercial use; key kept in CircleCI/repos for evaluation only. Ranks are not renumbered.
  ];
}

// Circuit-breaker state (KV, one key for all legs):
//   kahwa:llm-breakers = { "<legId>": { failures, openUntil } }
// Loaded once per callLLM invocation (one KV read); written back
// ONLY when a leg's state changed — the common case (the first leg
// works) costs no extra write, so the 1,000/day KV write budget is
// untouched. A passed openUntil is a half-open probe: exactly the
// one call that follows decides whether the leg is healthy again.
const LLM_BREAKERS_KEY = "kahwa:llm-breakers";
const LLM_CHAIN_BUDGET_MS = 25000; // stop walking after this long; the template saves the post
const LLM_BREAKER_OPEN_MS = 15 * 60 * 1000; // default OPEN window when no reset time is known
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
  // one (repair drafts) get the byte-identical old message.
  function writerUserMessage(item) {
    const base = `العنوان: ${item.title}\nالنص: ${slotSourceText(item)}\nالمصدر: ${item.sourceName}`;
    if (!item.pubDate) return base;
    return base + `\nتاريخ نشر الخبر: ${item.pubDate}\nتاريخ اليوم: ${new Date().toISOString().slice(0, 10)}`;
  }
