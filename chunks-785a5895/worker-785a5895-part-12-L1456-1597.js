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