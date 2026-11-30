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
// caller-supplied maxTokens). Used by callLLMChat.
async function callOpenAIChatChain(env, leg, messages, maxTokens, temperature) {
  const models = [leg.model, ...(leg.models || [])];
  const chained = models.length > 1;
  let last = { ok: false, status: 200, badShape: "empty_choices" };
  for (const m of models) {
    const res = await callOpenAIChatRaw(env, leg.endpoint, leg.key, m, messages, maxTokens, temperature);
    if (res.ok) {
      if (chained) log("nim_model_used", { leg: leg.id, model: m });
      return res;
    }
    last = res;
    if (chained) log("nim_model_fail", { leg: leg.id, model: m, status: res.status || 0 });
  }
  return last;
}

// One Gemini generateContent call with caller-supplied messages
// (OpenAI shape, converted to Gemini contents). system messages become
// systemInstruction; consecutive same-role messages are merged (Gemini
// requires alternating user/model roles). responseMimeType application/json
// matches what the brain's gw.gemini_text() requests. Timeout 30 s.
// Same return shape as callOpenAIChatRaw. Never throws past the caller.
async function callGeminiRaw(env, apiKey, model, messages, maxTokens, temperature) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LLM_CHAT_TIMEOUT_MS);
  try {
    const contents = [];
    let systemText = "";
    for (const m of messages) {
      const role = m.role === "system" ? "system" : (m.role === "assistant" || m.role === "model" ? "model" : "user");
      if (role === "system") { systemText += (systemText ? "\n\n" : "") + m.content; continue; }
      const last = contents[contents.length - 1];
      if (last && last.role === role) last.parts[0].text += "\n\n" + m.content;
      else contents.push({ role, parts: [{ text: m.content }] });
    }
    const body = {
      contents,
      generationConfig: { maxOutputTokens: maxTokens, temperature, responseMimeType: "application/json" },
    };
    if (systemText) body.systemInstruction = { parts: [{ text: systemText }] };
    const base = env.LLM_GEMINI_ENDPOINT || "https://generativelanguage.googleapis.com/v1beta/models";
    const res = await fetch(
      `${base}/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      }
    );
    if (!res.ok) {
      // Failure handling mirrors callGemini exactly (429 = daily
      // exhaustion, reset at midnight Pacific).
      const dailyExhausted = res.status === 429;
      log("llm_chat_error", { leg: "gemini", status: res.status, dailyExhausted });
      return { ok: false, status: res.status, retryAfter: 0, dailyExhausted, resetAt: dailyExhausted ? nextMidnightPacificMs(Date.now()) : 0 };
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("");
    return validChatText(text)
      ? { ok: true, text }
      : { ok: false, status: 200 };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

// One Workers AI call with caller-supplied messages. Timeout 30 s.
// Same return shape as callOpenAIChatRaw. Never throws past the caller.
// In-leg fallbacks (2026-11-18): `fallbacks` is tried in order after
// the primary model. reasoning_effort "low" is retried once without
// it when the run throws (some Workers AI models reject the option).
async function callWorkersAIRaw(env, model, messages, maxTokens, temperature, fallbacks) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LLM_CHAT_TIMEOUT_MS);
  try {
    for (const m of [model, ...(fallbacks || [])]) {
      let out = null;
      for (const opts of [{ reasoning_effort: "low" }, {}]) {
        try {
          out = await Promise.race([
            // reasoning_effort "low" (v3): gpt-oss-120b is a reasoning
            // model; low effort leaves more of the token budget for the
            // actual answer — the brain's replies are thousands of tokens
            // of JSON. Verified live via REST 2026-11-10 (reasoning low +
            // max_tokens 4000 returned a correct JSON answer).
            env.AI.run(m, { messages, max_tokens: maxTokens, temperature, ...opts }),
            new Promise((_, rej) => ctrl.signal.addEventListener("abort", () => rej(new Error("timeout")), { once: true })),
          ]);
          break;
        } catch (e) {
          if (String(e?.message || e) === "timeout") throw e;