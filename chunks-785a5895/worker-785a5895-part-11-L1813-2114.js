async function callOpenAIChat(env, endpoint, apiKey, model, item, reasoning, systemPrompt, bannedCheck, maxTokens) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LLM_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      signal: ctrl.signal,
      headers: (() => {
        const h = { "Content-Type": "application/json" };
        if (apiKey) h.Authorization = `Bearer ${apiKey}`;
        return h;
      })(),
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt || LLM_SYSTEM_PROMPT },
          { role: "user", content: writerUserMessage(item) },
        ],
        max_tokens: maxTokens || 150,
        temperature: 0.3,
        ...(reasoning ? { reasoning } : {}),
      }),
    });
    if (!res.ok) {
      const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
      const remainingReq = res.headers.get("x-ratelimit-remaining-requests");
      const dailyExhausted = res.status === 429 && remainingReq !== null && remainingReq.trim() === "0";
      const resetMs = parseGoDurationMs(res.headers.get("x-ratelimit-reset-requests"));
      const resetAt = dailyExhausted
        ? (resetMs > 0 ? Date.now() + resetMs : nextMidnightUtcMs(Date.now()))
        : 0;
      log("llm_error", { status: res.status, dailyExhausted });
      return { ok: false, status: res.status, retryAfter, dailyExhausted, resetAt };
    }
    const j = await res.json();
    const text = (j?.choices?.[0]?.message?.content || "").trim();
    return validLlmText(text, bannedCheck)
      ? { ok: true, text }
      : { ok: false, status: 200, invalidText: true };
  } catch {
    // Timeout (abort) or network error: transient, no daily signal.
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

// OpenAI-compatible leg with an in-leg model chain (NIM auto-failover,
// 2026-11-22): tries leg.model then each of leg.models in order, in the
// SAME call — a dead model (410/404/429/timeout/empty content) moves to
// the next model automatically, no human step, no new invocation. The
// model that finally answers is logged as nim_model_used; each failed
// model is logged as nim_model_fail. Legs without leg.models behave
// exactly as a single callOpenAIChat (no extra logs, byte-identical
// request body). maxTokens comes from leg.maxTokens (NIM: 1200 —
// reasoning models need the headroom; Kimi needed 300 for one sentence,
// Mistral/Nemotron need ~1200); legs without it use 150.
async function callOpenAIChain(env, leg, item, systemPrompt, bannedCheck) {
  const models = [leg.model, ...(leg.models || [])];
  const chained = models.length > 1;
  let last = { ok: false, status: 0 };
  for (const m of models) {
    const res = await callOpenAIChat(env, leg.endpoint, leg.key, m, item, leg.reasoning, systemPrompt, bannedCheck, leg.maxTokens);
    if (res.ok) {
      if (chained) log("nim_model_used", { leg: leg.id, model: m });
      return res;
    }
    last = res;
    if (chained) log("nim_model_fail", { leg: leg.id, model: m, status: res.status || 0 });
  }
  return last;
}

// Gemini generateContent call (Google AI Studio). API key in the
// x-goog-api-key header; model ids are vars (verify at deploy —
// Google renames models; a 404 moves to the next leg, it never
// breaks the chain). Returns the same result shape as
// callOpenAIChat. 429 RESOURCE_EXHAUSTED = daily exhaustion,
// reset at midnight Pacific. Gemma uses DIRECT AI Studio only —
// Gemma via OpenRouter is DEAD (0/20 in a 10-day test).
async function callGemini(env, apiKey, model, item, systemPrompt, bannedCheck) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LLM_TIMEOUT_MS);
  try {
    const base = env.LLM_GEMINI_ENDPOINT || "https://generativelanguage.googleapis.com/v1beta/models";
    const url = `${base}/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(url, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${systemPrompt || LLM_SYSTEM_PROMPT}\n\n${writerUserMessage(item)}` }] }],
        generationConfig: { maxOutputTokens: 150, temperature: 0.3 },
      }),
    });
    if (!res.ok) {
      const dailyExhausted = res.status === 429;
      log("llm_error", { leg: "gemini", status: res.status, dailyExhausted });
      return { ok: false, status: res.status, retryAfter: 0, dailyExhausted, resetAt: dailyExhausted ? nextMidnightPacificMs(Date.now()) : 0 };
    }
    const j = await res.json();
    const text = (j?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "").trim();
    return validLlmText(text, bannedCheck)
      ? { ok: true, text }
      : { ok: false, status: 200, invalidText: true };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

// Workers AI text extraction (v3 — verified live via the REST API
// 2026-11-10): gpt-oss-120b returns an OpenAI envelope — the answer
// is in out.choices[0].message.content, while out.response is null.
// The old code read only out.response, so the leg ALWAYS failed with
// "empty/invalid response" even when the model answered (the 22:11
// /chat tests: test 1 skipped past it to Dahl, test 2 recorded it as
// FAIL status 200). The legacy { response } shape stays as fallback.
function workersAIText(out) {
  const c = out?.choices?.[0]?.message?.content;
  if (typeof c === "string" && c.trim()) return c.trim();
  return typeof out?.response === "string" ? out.response.trim() : "";
}

// Workers AI branch (env.AI binding). Returns the same result
// shape as callOpenAIChat. Exhaustion surfaces as error 3036 /
// HTTP 429 "Account limited" — daily exhaustion, reset 00:00 UTC.
// In-leg fallbacks (2026-11-18): `fallbacks` is tried in order after
// the primary model; daily exhaustion is shared across all models in
// the same free pool, so the first such error stops the loop.
async function callWorkersAI(env, model, item, fallbacks, systemPrompt, bannedCheck) {
  let last = { ok: false, status: 0 };
  for (const m of [model, ...(fallbacks || [])]) {
    try {
      const out = await env.AI.run(m, {
        messages: [
          { role: "system", content: systemPrompt || LLM_SYSTEM_PROMPT },
          { role: "user", content: writerUserMessage(item) },
        ],
        max_tokens: 150,
      });
      const text = workersAIText(out);
      if (validLlmText(text, bannedCheck)) return { ok: true, text };
      last = { ok: false, status: 200, invalidText: true };
    } catch (e) {
      const msg = String(e?.message || e);
      const dailyExhausted = /3036|429|limit/i.test(msg);
      last = { ok: false, status: dailyExhausted ? 429 : 0, dailyExhausted, resetAt: dailyExhausted ? nextMidnightUtcMs(Date.now()) : 0 };
      if (dailyExhausted) break;
    }
  }
  return last;
}

// One OpenAI-compatible chat-completions call with caller-supplied
// messages. Timeout 30 s. Returns { ok: true, text } or
// { ok: false, status, retryAfter, dailyExhausted, resetAt }.
// Never throws past the caller.
// Response-shape classifier for OpenAI-compatible chat completions.
// Fanar's official schema (api.fanar.qa/openapi.json, read 2026-11-13):
// ChatCompletionResponse { id, choices[], created, model },
// ChatCompletionChoice { finish_reason: stop|length|tool_calls|
// content_filter|function_call, message }, ChatCompletionChoiceMessage
// { content: string | parts[] | null, role: "assistant" }.
// The 2026-11-13 Path A probe proved the old code destroyed the
// evidence: a 200 with an unusable body returned { ok:false,
// status:200 } and the walker logged only that — choices length,
// finish_reason, content type/length and any error object were all
// discarded, so the next diagnosis had to guess between a short
// reply, an empty body, a gateway shed and a content filter.
// This classifier names the shape so the failure is diagnosable
// from the log alone. It never touches the key and never logs
// reply text (only lengths, types and short error codes).
// Shapes:
//   ok             — content is a string passing validChatText
//   short_reply    — content is a string, 1..9 chars after trim
//                    (e.g. a bare greeting "Hello!" to a greeting
//                    prompt — the 19:37:09Z probe failure)
//   empty_content  — content is "" or whitespace-only
//   null_content   — content is null (spec-legal per Fanar's schema)
//   content_parts  — content is an array of parts (spec-legal);
//                    text parts are joined; an empty join is
//                    empty_content, a short join is short_reply
//   empty_choices  — choices missing or an empty array (the
//                    shared-gateway shed pattern)
//   no_message     — choices[0] has no message object
//   error_payload  — HTTP 200 body carries { error: {...} } and no
//                    usable choice (off-spec; a gateway shed)
//   reasoning_only — message has reasoning_content but no usable
//                    content. Fanar's enable_thinking defaults to
//                    false, needs extra authorization, and the
//                    field is not in the official response schema —
//                    recorded if a gateway ever emits it. The
//                    thinking text is NEVER used as the answer.
//   bad_json       — body is not a JSON object, or content is a
//                    non-string, non-array, non-null value
function extractChatText(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { shape: "bad_json", text: null, finishReason: null, choices: 0, contentLen: null };
  }
  if (data.error && typeof data.error === "object") {
    return { shape: "error_payload", text: null, finishReason: null,
      choices: Array.isArray(data.choices) ? data.choices.length : 0, contentLen: null,
      errorCode: String(data.error.code || "").slice(0, 80) };
  }
  const choices = data.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return { shape: "empty_choices", text: null, finishReason: null, choices: 0, contentLen: null };
  }
  const first = choices[0] || {};
  const finishReason = typeof first.finish_reason === "string" ? first.finish_reason : null;
  const msg = first.message;
  if (!msg || typeof msg !== "object") {
    return { shape: "no_message", text: null, finishReason, choices: choices.length, contentLen: null };
  }
  const hasReasoning = typeof msg.reasoning_content === "string" && msg.reasoning_content.trim() !== "";
  const content = msg.content;
  if (Array.isArray(content)) {
    const joined = content.map((p) => (p && typeof p.text === "string" ? p.text : "")).join("");
    if (validChatText(joined)) {
      // Parts form accepted (spec-legal); a successful join is just ok.
      return { shape: "ok", text: joined.trim(), finishReason, choices: choices.length, contentLen: joined.trim().length };
    }
    if (joined.trim() === "") {
      return { shape: hasReasoning ? "reasoning_only" : "empty_content", text: null, finishReason, choices: choices.length, contentLen: 0 };
    }
    return { shape: "short_reply", text: null, finishReason, choices: choices.length, contentLen: joined.trim().length };
  }
  if (content === null || content === undefined) {
    return { shape: hasReasoning ? "reasoning_only" : "null_content", text: null, finishReason, choices: choices.length, contentLen: 0 };
  }
  if (typeof content !== "string") {
    return { shape: "bad_json", text: null, finishReason, choices: choices.length, contentLen: null };
  }
  const trimmed = content.trim();
  if (validChatText(content)) {
    return { shape: "ok", text: trimmed, finishReason, choices: choices.length, contentLen: trimmed.length };
  }
  if (trimmed === "") {
    return { shape: "empty_content", text: null, finishReason, choices: choices.length, contentLen: 0 };
  }
  return { shape: "short_reply", text: null, finishReason, choices: choices.length, contentLen: trimmed.length };
}

// Transient gateway shapes worth exactly ONE immediate retry: a
// shed/empty 200 usually succeeds on the next call (the same pattern
// the empty-200 postmortems document for free shared endpoints).
// Content shapes (short/empty/null) are NOT retried — the model
// will answer the same way again.
const CHAT_RAW_RETRY_SHAPES = new Set(["empty_choices", "error_payload"]);

async function callOpenAIChatRaw(env, endpoint, apiKey, model, messages, maxTokens, temperature) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LLM_CHAT_TIMEOUT_MS);
  try {
    // One bounded retry, only for transient gateway shapes: a shed
    // 200 (empty choices / error payload) usually succeeds on the
    // next call. HTTP errors (!res.ok) are NOT retried here — the
    // walker's breaker owns those — and neither are content shapes.
    let last = { ok: false, status: 200, badShape: "empty_choices" };
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        // Failure handling mirrors callOpenAIChat exactly (same headers,
        // same daily-exhaustion rule, same reset computation).
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        const remainingReq = res.headers.get("x-ratelimit-remaining-requests");
        const dailyExhausted = res.status === 429 && remainingReq !== null && remainingReq.trim() === "0";
        const resetMs = parseGoDurationMs(res.headers.get("x-ratelimit-reset-requests"));
        const resetAt = dailyExhausted
          ? (resetMs > 0 ? Date.now() + resetMs : nextMidnightUtcMs(Date.now()))
          : 0;
        log("llm_chat_error", { status: res.status, dailyExhausted });
        return { ok: false, status: res.status, retryAfter, dailyExhausted, resetAt };
      }
      const data = await res.json();
      const parsed = extractChatText(data);
      if (parsed.shape === "ok") {
        return { ok: true, text: parsed.text };
      }
      last = { ok: false, status: 200, badShape: parsed.shape,
        finishReason: parsed.finishReason, choices: parsed.choices,
        contentLen: parsed.contentLen,
        ...(parsed.errorCode ? { errorCode: parsed.errorCode } : {}) };
      if (attempt === 0 && CHAT_RAW_RETRY_SHAPES.has(parsed.shape)) continue;
      return last;
    }
    return last;
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

// /chat twin of callOpenAIChain (same in-leg model chain, 30 s timeout,