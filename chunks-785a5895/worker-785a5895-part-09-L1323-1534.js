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
    // recharged. The leg now points at GROQ — qwen/qwen3.8-27b, the same
    // model family this worker already proved at rank 9 (groq-qwen,
    // status "proven"). Groq free tier, no card: 30 RPM / 1,000 RPD /
    // 8K TPM / 200K TPD (console.groq.com/docs/rate-limits, fetched live
    // 22 Nov 2026). The KEY lives in the existing secret
    // ITERACOMPUTE_API_KEY (slot reused — no new var, 64-var ceiling
    // untouched): it must hold a Groq gsk_ key, minted in the existing
    // momomani1995 org ("kahwa-news-tffh" lineage, Never expiry) —
    // tffh signup was REFUSED by Groq support 12 Nov 2026 (email flagged
    // suspicious), so there is no tffh Groq path. Until that secret holds
    // a Groq key this leg 401s and fails safe (breaker moves on).
    // Id + rank + key env name UNCHANGED on purpose: the ladder, the
    // SLOT_REPAIR_LEG_IDS list and the KV model override key
    // ("kahwa:llm-models" {"iteracompute": ...}) all keep working.
    // Endpoint + model are hardcoded defaults via v()/mh(): no new var.
    // Old rank-6 IteraCompute leg removed 2026-11-11 (hopeless-legs PR).
    { id: "iteracompute", rank: 20, status: "proven", kind: "openai",
      endpoint: v("LLM_ITERACOMPUTE_ENDPOINT", "https://api.groq.com/openai/v1/chat/completions"),
      model: mh("iteracompute", "qwen/qwen3.8-27b"), key: env.ITERACOMPUTE_API_KEY },
    // Numes — Kimi K3.1 Pro (free, per Numes' own X posts 2026-11-12:
    // free Kimi K3.1 Pro, GLM 5.3, DeepSeek V4.1 Flash).
    // ENDPOINT VERIFIED 2026-11-17 from Numes' own docs
    // (numes.ai/docs/api-reference/overview): base
    // https://api.numes.ai/api/v1, POST /chat/completions, OpenAI
    // shape + OpenRouter conventions, Inference key kind. MODEL
    // UNVERIFIED: keyless GET /v1/models returns 403 "Your request
    // was blocked" (bot wall) and the docs list no model ids, so
    // "moonshotai/kimi-k3.1-pro" is a BEST GUESS from the docs'
    // {author}/{slug} id shape — confirm with a live GET /models
    // using the key, or Momo reading numes.ai/models on his phone.
    // If the id is wrong the leg fails safe (breaker + walker move
    // on); correct it with NO deploy via the KV override
    // "kahwa:llm-models" {"numes": "<exact id>"} (mh() lets the KV
    // override win). Fallbacks, same caveat: "z-ai/glm-5.3",
    // "deepseek/deepseek-v4.1-flash". Rank 21 (was 20; moved
    // 2026-11-18 when the Workers AI Qwen leg took 19; BeatAPI's
    // old slot was 20). No testFlag: no new *_TEST_ENABLED var
    // is possible at the 64-binding cap, so status "test-first" is
    // informational only — the leg is gated by the missing key until
    // the secret is added, then by the breaker. Secret NUMES_API_KEY
    // added 2026-11-17 (key "kahwa-nume", created by Momo on his phone).
    { id: "numes", rank: 21, status: "test-first", kind: "openai",
      endpoint: v("LLM_NUMES_ENDPOINT", "https://api.numes.ai/api/v1/chat/completions"),
      model: mh("numes", "moonshotai/kimi-k3.1-pro"), key: env.NUMES_API_KEY },
    // Coarena — gpt-6-luna (VERIFIED LIVE 2026-11-17: GET /limits 200,
    // POST /chat/completions 200, model returned as requested, no
    // substitution; reply content confirmed at the worker's 150-token
    // budget — at max_tokens 16 the reply is null because the model
    // spends all 16 tokens on reasoning). Rank 22 (was 21; moved
    // 2026-11-18 when the Workers AI Qwen leg took 19; io.net's old
    // slot was 21).
    // Free tier LIVE limits (tighter than docs): $1/day, 10 RPM/key,
    // concurrency 2, resets 00:00 UTC — late-chain fallback only.
    // NON-SENSITIVE PUBLIC NEWS TEXT ONLY: Coarena stores all
    // requests/responses and may use them in training datasets.
    // Key: Infisical kahwa-news/dev COARENA_API_KEY (last4 cb85,
    // created 2026-11-15; if 30-day, expires ~2026-12-15).
    // Secret COARENA_API_KEY added 2026-11-17.
    // Hardcoded model via mh(): no new var (64-binding cap). Endpoint
    // via v() with hardcoded default — the var does not exist yet and
    // the default is used (same pattern as the Fanar leg).
    { id: "coarena", rank: 22, status: "proven", kind: "openai",
      endpoint: v("LLM_COARENA_ENDPOINT", "https://coarena.ai/api/v1/chat/completions"),
      model: mh("coarena", "gpt-6-luna"), key: env.COARENA_API_KEY },
    // REMOVED 2026-11-11 (cleanup PR): rank 18 SambaNova — known-dead
    // (402 / free tier dead since Aug/Sep 2026); its vars were already
    // removed 2026-11-10. Ranks are not renumbered.
    // Rank 19 REUSED 2026-11-17 by IteraCompute, then 2026-11-18 by
    // workers-ai-qwen (above); IteraCompute moved to rank 20. Cohere was
    // DEMOTED 2026-11-13 to rank 27 (last-resort, llm-chain audit:
    // trial keys are evaluation-only, barred from production/commercial use). Entry moved below.
    // Rank 20 REUSED 2026-11-17 by Numes, then 2026-11-18 by
    // IteraCompute (above); Numes moved to rank 21. BeatAPI was REMOVED
    // 2026-11-14 (dormant-legs package, approved by Momo): limited-time, 1 RPM, no key, empty endpoint/model.
    // REMOVED 2026-11-11 (hopeless-legs PR): rank 21 io.net —
    // no verified free tier (official page publishes no free
    // amount; do NOT attach a payment method). Its vars were
    // removed with the leg. Rank 21 REUSED 2026-11-17 by Coarena,
    // then 2026-11-18 by Numes (above); Coarena moved to rank 22.