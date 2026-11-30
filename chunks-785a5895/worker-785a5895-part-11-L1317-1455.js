    // OPEN; known Google-side 31B instability since Apr 2026, forum
    // #140940 — NOT quota, NOT deprecation). Flash-Lite 15 RPM /
    // 500 RPD (re-verified 2026-11-16, RESEARCH.md) covers the
    // 300/day workload; 34/34 live successes. Full Flash 3.8 is
    // NOT a leg (20 RPD — fails outright at 300/day).
    { id: "gemini-flashlite", rank: 0, status: "proven", kind: "gemini",
      model: m("gemini-flashlite", "LLM_GEMINI_FLASHLITE_MODEL", "gemini-3.5-flash-lite"), key: env.GEMINI_API_KEY },
    // REMOVED 2026-11-18 (owner order — Gemma 4 31B cancelled:
    // weaker than the main brain, no automatic role). Was rank 1,
    // gemma-4-31b-it, status "proven", key GEMINI_API_KEY.
    // Definition deleted (was DEMOTED 2026-11-16 for chronic
    // 500s; limits were 30 RPM / 16k TPM / 14,400 RPD on paper).
    // Re-add only on a new owner order. Ranks are not renumbered.
    // Fanar (QCRI/HBKU) — TOP Arabic leg (Fanar-C-2-27B). GATED:
    // test-first (FANAR_TEST_ENABLED; var absent = off). Keys
    // deactivate after 90 days idle — keep-alive required.
    // Base https://api.fanar.qa/v1. Secret FANAR_API_KEY.
    // Endpoint/model are vars with hardcoded defaults (no new
    // vars — Workers Free 64-var cap).
    // maxPromptChars (2026-11-12, Sports pipeline #39): Fanar
    // answered HTTP 413 to the morning-select /chat prompt
    // (thousands of tokens). No published Fanar request-size limit
    // was found, so the cap is conservative: slot prompts are
    // < ~1,000 chars and Fanar takes those; above the cap the
    // /chat walker SKIPS Fanar (never truncates — truncating a
    // brain prompt that demands ONLY JSON would corrupt the
    // reply) and the next leg serves the prompt.
    { id: "fanar", rank: 2, status: "test-first", kind: "openai", testFlag: "FANAR_TEST_ENABLED",
      endpoint: v("LLM_FANAR_ENDPOINT", "https://api.fanar.qa/v1/chat/completions"),
      model: m("fanar", "LLM_FANAR_MODEL", "Fanar-C-2-27B"), key: env.FANAR_API_KEY, maxPromptChars: 4000 },
    // Rank 3 (NIM) — DEMOTED 2026-11-13 to rank 26 (last-resort, llm-chain audit:
    // NVIDIA API Trial Terms §1.2/§1.4 bar production use). Entry moved to the bottom.
    { id: "zai", rank: 4, status: "test-first", kind: "openai", testFlag: "ZAI_TEST_ENABLED",
      endpoint: v("LLM_ZAI_ENDPOINT", "https://api.z.ai/api/paas/v4/chat/completions"),
      model: m("zai", "LLM_ZAI_MODEL", "glm-4.7-flash"), key: env.ZAI_API_KEY },
    // Workers AI: gpt-oss-120b fits (~4,841 neurons/day of the
    // 10,000/day pool); alternates GLM-4.7-Flash / Gemma-4-26b
    // (~1,700/day). CORRECTION 2026-11-18: the old "~13,541/day"
    // Qwen3.8-27B estimate was wrong — live probe (PROBE-2026-11-18)
    // measured 41.17 Neurons/call ≈ 2,060/day ≈ 21% of the pool.
    // Qwen3.8-27B now has its own leg at rank 19 (below).
    { id: "workers-ai", rank: 5, status: "proven", kind: "workers-ai",
      model: m("workers-ai", "LLM_WORKERS_AI_MODEL", "@cf/openai/gpt-oss-120b"), key: null },
    // REMOVED 2026-11-11 (hopeless-legs PR): rank 6 IteraCompute —
    // 13-day bridge only (free promotion ends 2026-11-24 00:00 PT),
    // not a durable leg. Its vars were removed with the leg.
    // Ranks are not renumbered.
    // REMOVED 2026-11-11 (hopeless-legs PR): rank 7 Hetzner —
    // no new keys issued, experiment ends 8 Dec 2026. Its vars
    // were removed with the leg. Ranks are not renumbered.
    // Groq — IF signup ever unblocks. Still the best published
    // free tier (30 RPM / 1,000 RPD / 200k TPD per model); retakes
    // #1 the day a signup succeeds. Signup BLOCKED (signup_blocked,
    // 4 attempts) — at deploy the chain skips ranks 7–9 (no key).
    // Only documented route: support@groq.com / console.groq.com/support.
    { id: "groq-120b", rank: 8, status: "proven", kind: "openai",
      endpoint: v("LLM_GROQ_ENDPOINT", "https://api.groq.com/openai/v1/chat/completions"),
      model: mh("groq-120b", "openai/gpt-oss-120b"), key: env.GROQ_API_KEY },
    // PREVIEW — Groq: "evaluation purposes only, should not be used
    // in production" (research 2026-11-08). Best Arabic, so it stays
    // as the second Groq leg (used after gpt-oss-120b), never the
    // production default.
    { id: "groq-qwen", rank: 9, status: "proven", kind: "openai",
      endpoint: v("LLM_GROQ_ENDPOINT", "https://api.groq.com/openai/v1/chat/completions"),
      model: m("groq-qwen", "LLM_GROQ_MODEL", "qwen/qwen3.8-27b"), key: env.GROQ_API_KEY },
    { id: "groq-20b", rank: 10, status: "proven", kind: "openai",
      endpoint: v("LLM_GROQ_ENDPOINT", "https://api.groq.com/openai/v1/chat/completions"),
      model: mh("groq-20b", "openai/gpt-oss-20b"), key: env.GROQ_API_KEY },
    // KEYLESS (v3): the OVH endpoint is anonymous (2 RPM, no key
    // needed — verified live 2026-11-10: empty-Bearer accepted,
    // Qwen3.8-27B answered in 1.7 s). `noKey: true` exempts this
    // leg from the "no key secret configured" skip in both walkers
    // and in the health check — a dummy OVH_API_KEY secret is NOT
    // possible (Worker is at 64/64 bindings, zero spare slots).
    // Model default is Qwen3.8-27B (the deployed var agrees); the
    // old default Qwen3.5-397B-A17B is a reasoning model that returns
    // no content within the 30 s per-leg timeout — never use it here.
    { id: "ovh", rank: 11, status: "test-first", kind: "openai", testFlag: "OVH_TEST_ENABLED", noKey: true,
      endpoint: v("LLM_OVH_ENDPOINT", "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions"),
      model: m("ovh", "LLM_OVH_MODEL", "Qwen3.8-27B"), key: env.OVH_API_KEY || "" },
    // --- OLD legs (legacy last-resort) ---
    // REMOVED 2026-11-14 (dormant-legs package, approved by Momo): rank 12 Mistral — legacy last-resort leg, key expires 2026-12-01, no verified free tier path. Ranks are not renumbered.
    { id: "llm7", rank: 13, status: "legacy", kind: "openai",
      endpoint: v("LLM_LLM7_ENDPOINT", "https://api.llm7.io/v1/chat/completions"),
      model: m("llm7", "LLM_LLM7_MODEL", ""), key: env.LLM7_API_KEY },
    { id: "dahl", rank: 14, status: "legacy", kind: "openai",
      endpoint: v("LLM_DAHL_ENDPOINT", ""),
      model: m("dahl", "LLM_DAHL_MODEL", ""), key: env.DAHL_API_KEY },
    { id: "inferx", rank: 15, status: "legacy", kind: "openai",
      endpoint: v("LLM_INFERX_ENDPOINT", ""),
      model: m("inferx", "LLM_INFERX_MODEL", ""), key: env.INFERX_API_KEY },
    { id: "zro", rank: 16, status: "legacy", kind: "openai",
      endpoint: v("LLM_ZRO_ENDPOINT", ""),
      model: m("zro", "LLM_ZRO_MODEL", ""), key: env.ZRO_API_KEY },
    { id: "openrouter", rank: 17, status: "legacy", kind: "openai",
      endpoint: v("LLM_OPENROUTER_ENDPOINT", "https://openrouter.ai/api/v1/chat/completions"),
      model: m("openrouter", "LLM_OPENROUTER_MODEL", ""), key: env.OPENROUTER_API_KEY },
    // OpenRouter #2 — Ling 3.2 Flash :free (verified $0, 1M ctx, vision,
    // live on openrouter.ai/api/v1/models 2026-11-17). Same key/endpoint
    // as the ERNIE leg; rank 18 (vacant since SambaNova's removal).
    // CAUTION (2026-11-14): Ling returned NULL content in the live test
    // that picked ERNIE — unproven as a Worker leg. It sits AFTER ERNIE
    // so it only fires when ERNIE fails, and null content fails over
    // (validLlmText) — it can never poison output. Hardcoded model via
    // mh(): no new var (worker is at the 64-binding cap).
    // FIX (2026-11-18, B2 followup): Ling is a hybrid-reasoning model with
    // thinking ON by default; at max_tokens 150 it spent the whole budget
    // thinking and returned NULL content. OpenRouter's reasoning docs +
    // live /models metadata confirm reasoning.effort "none" is accepted
    // for this exact model (mandatory: false, default_enabled: true) and
    // disables reasoning entirely, so the 150-token budget goes to visible
    // text. Sent via leg.reasoning -> callOpenAIChat. Smoke test pending
    // the OpenRouter daily-quota reset (Thu 2026-11-19 01:00 CET).
    { id: "openrouter-ling", rank: 18, status: "legacy", kind: "openai",
      endpoint: v("LLM_OPENROUTER_ENDPOINT", "https://openrouter.ai/api/v1/chat/completions"),
      model: mh("openrouter-ling", "inclusionai/ling-3.2-flash:free"), key: env.OPENROUTER_API_KEY,
      reasoning: { effort: "none" } },
    // Workers AI — Qwen3.8-27B (ADDED 2026-11-18, owner order: the
    // IteraCompute free promo ends 2026-11-24 00:00 Pacific; this is
    // the stronger free replacement, probed live 2026-11-18: HTTP 200,
    // 7.0 s, correct Arabic headline, 41.17 Neurons/call ≈ 2,060/day
    // ≈ 21% of the 10,000/day free pool). env.AI binding (already in
    // wrangler.toml [ai]) — no key, no token: the kahwa-guard token
    // 401s on ai/run (no Workers AI permission) and the Global API Key
    // must never be a worker secret. In-leg fallbacks, same free pool:
    // qwen3-30b-a3b-fp8 (15.01 N/call) → llama-3.3-70b-instruct-fp8-fast
    // (6.43 N/call). Daily exhaustion (error 3036 / 429) is shared
    // across all three models, so the leg stops at the first such
    // error. Parsing: workersAIText already reads
    // choices[0].message.content first (qwen3.8-27b returns no
    // result.response). Primary model is KV-overridable via mh()
    // ("kahwa:llm-models" {"workers-ai-qwen": "<id>"}).
    { id: "workers-ai-qwen", rank: 19, status: "proven", kind: "workers-ai",
      model: mh("workers-ai-qwen", "@cf/qwen/qwen3.8-27b"),
      models: ["@cf/qwen/qwen3-30b-a3b-fp8", "@cf/meta/llama-3.3-70b-instruct-fp8-fast"], key: null },
    // Rank 20 REPOINTED 2026-11-22 — IteraCompute Auto is DEAD after the
    // free promo ends Tue 24 Nov 2026 00:00 Pacific (09:00 CET): free Auto
    // after the cutoff is reserved for existing recharge users only
    // (iteracompute.com/free, fetched live 22 Nov) and our account never