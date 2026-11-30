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
          out = null; // retry without reasoning_effort, then next model
        }
      }
      if (!out) continue;
      const text = workersAIText(out);
      if (validChatText(text)) return { ok: true, text };
      // Invalid text on this model: try the next fallback model.
    }
    return { ok: false, status: 200 };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

// Walk the ordered legs top->bottom (strongest -> weakest, ranks 0..25,
// the SAME order and the SAME KV circuit breakers as callLLM) with
// caller-supplied messages, and return the first usable text as
// { text, leg } or null when every leg failed. Mirrors callLLM exactly:
// same skip rules (test-first flag, kind "none", no key, no
// endpoint/model, breaker OPEN), same breaker recording rules (dead leg
// -> open till midnight UTC; dailyExhausted -> resetAt/midnight; 3+
// failures -> open 15 min + Retry-After), same LLM_START_LEG support
// (testing only). Differences from callLLM: per-leg timeout 30 s (not
// 8 s), chain budget 80 s (not 25 s), validChatText instead of
// validLlmText (a brain JSON reply is thousands of chars), NO system
// prompt prepended (the brain's prompts are self-contained and demand
// ONLY JSON), and log lines use the llm_chat_* prefix so the chat
// walker is distinguishable from the text leg in Workers Logs.
// Chat walker: mirrors callLLM exactly (same legs, same skip rules, same
// breaker rules, same LLM_START_LEG support) with longer timeouts, no
// system prompt, and llm_chat_* log lines. DIAGNOSABILITY (2026-11-10):
// on total failure it returns { attempts } — one entry per visited leg
// ({ id, outcome: "skip"|"fail"|"not tried", reason, status? }) — so the
// /chat 502 response names every leg and why it did not answer. No secret
// ever appears in a reason (only leg ids, HTTP statuses, short fixed
// strings and a breaker timestamp, truncated to 120 chars).
async function callLLMChat(env, messages, opts) {
  const maxTokens = opts?.maxTokens ?? LLM_CHAT_MAX_TOKENS_DEFAULT;
  const temperature = opts?.temperature ?? 0.4;
  const overrides = await loadModelOverrides(env);
  if (Object.keys(overrides).length) log("llm_model_override", { overrides });
  const legs = llmLegs(env, overrides);
  const breakers = await loadBreakers(env);
  const t0 = Date.now();
  let dirty = false;
  const startId = (env.LLM_START_LEG || "").toLowerCase();
  const startIdx = startId ? Math.max(0, legs.findIndex((l) => l.id === startId)) : 0;
  const attempts = [];
  const why = (s) => String(s || "").slice(0, 120);
  // Total caller-prompt size, once: legs with maxPromptChars
  // (Fanar — 413 guard, see the leg entry) skip above their cap.
  const promptChars = messages.reduce((n, m) => n + (m.content || "").length, 0);

  for (let i = startIdx; i < legs.length; i++) {
    const leg = legs[i];
    if (Date.now() - t0 > LLM_CHAT_BUDGET_MS) {
      log("llm_chat_budget", { reason: "chain budget exceeded, all legs failed" });
      attempts.push({ id: leg.id, outcome: "not tried", reason: "chain budget exceeded" });
      for (let j = i + 1; j < legs.length; j++) attempts.push({ id: legs[j].id, outcome: "not tried", reason: "chain budget exceeded" });
      break;
    }
    if (leg.testFlag && (env[leg.testFlag] || "false") !== "true") {
      log("llm_chat_skip", { leg: leg.id, reason: "test-first flag off" });
      attempts.push({ id: leg.id, outcome: "skip", reason: "test-first flag off" });
      continue;
    }
    if (leg.evalOnly && env.NIM_EVAL_ONLY !== "true") {
      log("llm_chat_skip", { leg: leg.id, reason: "eval-only leg (NIM trial terms bar production use)" });
      attempts.push({ id: leg.id, outcome: "skip", reason: "eval-only leg" });
      continue;
    }
    if (leg.kind === "none") {
      log("llm_chat_skip", { leg: leg.id, reason: "no call shape (kept in order only)" });
      attempts.push({ id: leg.id, outcome: "skip", reason: "no call shape" });
      continue;
    }
    if (leg.kind === "workers-ai") {
      // Workers AI needs the AI binding, not a key secret.
      if (!env.AI) { log("llm_chat_skip", { leg: leg.id, reason: "no AI binding" }); attempts.push({ id: leg.id, outcome: "skip", reason: "no AI binding" }); continue; }
    } else {
      if (!leg.key && !leg.noKey) { log("llm_chat_skip", { leg: leg.id, reason: "no key secret configured" }); attempts.push({ id: leg.id, outcome: "skip", reason: "no key secret configured" }); continue; }
      if (leg.kind === "openai" && (!leg.endpoint || !leg.model)) {
        log("llm_chat_skip", { leg: leg.id, reason: "endpoint/model not configured" });
        attempts.push({ id: leg.id, outcome: "skip", reason: "endpoint/model not configured" });
        continue;
      }
      if (leg.kind === "gemini" && !leg.model) {
        log("llm_chat_skip", { leg: leg.id, reason: "model not configured" });
        attempts.push({ id: leg.id, outcome: "skip", reason: "model not configured" });
        continue;
      }
    }
    const br = breakers[leg.id];
    if (br && br.openUntil > Date.now()) {
      log("llm_chat_skip", { leg: leg.id, reason: "breaker OPEN", openUntil: br.openUntil });
      attempts.push({ id: leg.id, outcome: "skip", reason: why("breaker OPEN until " + new Date(br.openUntil).toISOString()) });
      continue;
    }
    if (leg.maxPromptChars && promptChars > leg.maxPromptChars) {
      log("llm_chat_skip", { leg: leg.id, reason: "prompt too large", promptChars, maxPromptChars: leg.maxPromptChars });
      attempts.push({ id: leg.id, outcome: "skip", reason: why(`prompt too large for ${leg.id} (${promptChars} chars > ${leg.maxPromptChars})`) });
      continue;
    }

    let res;
    try {
      if (leg.kind === "openai") res = await callOpenAIChatChain(env, leg, messages, maxTokens, temperature);
      else if (leg.kind === "gemini") res = await callGeminiRaw(env, leg.key, leg.model, messages, maxTokens, temperature);
      else res = await callWorkersAIRaw(env, leg.model, messages, maxTokens, temperature, leg.models);
    } catch (e) {
      res = { ok: false, status: 0 };
      log("llm_chat_error", { leg: leg.id, reason: String(e?.name || e).slice(0, 80) });
    }
    if (res.ok && validChatText(res.text)) {
      if (breakers[leg.id]) { delete breakers[leg.id]; dirty = true; }
      if (dirty) await saveBreakers(env, breakers);
      log("llm_chat_ok", { leg: leg.id });
      return { text: res.text, leg: leg.id };
    }
    if (res.status === 413) {
      // 413 = THIS prompt is too large for this leg, not leg
      // ill-health: it must not count toward the breaker, or a few
      // large /chat prompts would disable the leg for the small slot
      // prompts too (the breakers KV key is shared with callLLM).
      // The prompt-size skip above should prevent this; a 413 that
      // still arrives is reported distinctly in the 502 legs array.
      log("llm_chat_fail", { leg: leg.id, status: 413 });
      attempts.push({ id: leg.id, outcome: "fail", status: 413, reason: "http 413 prompt too large for leg" });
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
    if (res.status === 200 && res.badShape) {
      // DIAGNOSABILITY (2026-11-13, Fanar Path A probe): the old code
      // logged only status 200 here, so a short reply, an empty body,
      // a gateway shed and a content filter were indistinguishable in
      // Workers Logs. The shape is logged (never reply text, never
      // the key) and carried into the 502 legs array below, so the
      // next probe names the failure instead of guessing it.
      log("llm_chat_badshape", { leg: leg.id, shape: res.badShape,
        finishReason: res.finishReason || null, choices: res.choices ?? null,
        contentLen: res.contentLen ?? null,
        ...(res.errorCode ? { errorCode: res.errorCode } : {}) });
    }
    log("llm_chat_fail", { leg: leg.id, status: res.status || 0, failures, openUntil });
    const reason = res.dailyExhausted
      ? "http 429 daily quota exhausted"
      : res.status === 0
        ? "timeout/no response (30s)"
        : res.status === 200
          ? (res.badShape
            ? `badshape ${res.badShape}` + (res.contentLen !== undefined && res.contentLen !== null ? ` (len ${res.contentLen})` : "") + (res.finishReason ? ` (finish_reason ${res.finishReason})` : "") + (res.errorCode ? ` [${res.errorCode}]` : "")
            : "empty/invalid response")
          : res.status
            ? "http " + res.status
            : "invalid response text";
    attempts.push({ id: leg.id, outcome: "fail", status: res.status || 0, reason: why(reason) });
  }
  if (dirty) await saveBreakers(env, breakers);
  return { attempts };
}


function validLlmText(t, bannedCheck) {
  // Short, real text, no banned words, no hallucinated link/CTA.
  // bannedCheck defaults to the news rule; the sports robot passes
  // its own (goalbot) rule so Morocco/Algeria stories keep their LLM draft.
  if (!t || t.length < 40 || t.length > 600) return false;
  if ((bannedCheck || containsBanned)(t)) return false;
  if (/https?:\/\//i.test(t)) return false;
  if (/ما رأيكم|شارك|تفاعل|اضغط|اشترك/i.test(t)) return false;
  // 2026-11-25 (Sports post 122114067741518080): a draft with a
  // foreign-script letter is rejected outright — the chain tries the
  // next leg instead of posting garbled text (see foreignScriptLetters).
  if (foreignScriptLetters(t).length) return false;
  return true;
}

// Arabic-script ratio (fix 2026-11-20): the old validLlmText had NO
// Arabic check at all — any 40+ char text passed, however garbled or
// English. Arabic letters = U+0600–U+06FF, U+0750–U+077F,
// U+08A0–U+08FF. A real Arabic headline/body is >= 70% Arabic
// letters; an English headline is ~0%.