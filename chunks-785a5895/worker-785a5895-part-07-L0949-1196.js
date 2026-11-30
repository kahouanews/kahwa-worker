    const guid = tagContent(b, "guid") || link || title;
    const desc = tagContent(b, "description") || tagContent(b, "summary") || tagContent(b, "content:encoded") || tagContent(b, "content") || "";
    // 2026-11-26 (radical freshness fix, audit A H1): NO `updated`
    // fallback — in Atom <updated> is last-modified, not publish time,
    // so a live-blog item published 12 h ago but updated 5 min ago
    // would masquerade as fresh. Items with neither pubDate nor
    // published are undated and skipped at pick (existing behaviour).
    const pubDate = tagContent(b, "pubDate") || tagContent(b, "published") || "";
    const item = { title, link, guid, description: desc, pubDate };
    // Image, when the item carries a usable one — see
    // extractItemImage (widest rendition + effective dimensions).
    // Items without one have NO `image` key, so picked.image stays
    // undefined and text-only slots behave exactly as before.
    // Dimensions ride on the item for the slot photo-size gate.
    const image = extractItemImage(b, feedUrl);
    if (image) {
      item.image = image.url;
      if (image.width) item.imageWidth = image.width;
      if (image.height) item.imageHeight = image.height;
    }
    items.push(item);
  }
  return items;
}

function parseJsonFeed(text, feedUrl, maxItems = MAX_ITEMS_PER_FEED) {
  try {
    const j = JSON.parse(text);
    const arr = Array.isArray(j.items) ? j.items : [];
    return arr.slice(0, maxItems).map((it) => {
      const item = {
        title: cleanText(it.title || ""),
        link: it.url || it.external_url || "",
        guid: it.id || it.url || it.title || "",
        description: cleanText(it.content_text || it.summary || ""),
      };
      // JSON Feed `image` / `banner_image`, same normalization as RSS.
      const image = normalizeFeedImage(it.image || it.banner_image || "", feedUrl);
      if (image) item.image = image;
      return item;
    }).filter((it) => it.title);
  } catch {
    return [];
  }
}

async function fetchFeed(feed, maxItems = MAX_ITEMS_PER_FEED) {
  const text = await fetchCappedText(feed.url, MAX_FEED_BYTES, FETCH_TIMEOUT_MS);
  if (!text) return [];
  return feed.type === "json" ? parseJsonFeed(text, feed.url, maxItems) : parseRssItems(text, feed.url, maxItems);
}

// ------------------------------------------------------------------
// LLM — ordered failover chain, BEST → WEAKEST, automatic.
// Standing rule (2026-11-07): rank best→weakest with automatic
// failover in that order, based on the latest news. Owner rule
// (Momo, 2026-11-07 ~23:51 CET): ADD ON TOP, NEVER DELETE — new
// legs go on top of the old ones; when a new leg runs out or stops,
// the OLD legs automatically take over. Old legs are the safety net
// UNDER the new ones, never deleted, never dropped from the order.
// The chain below is FIXED (no provider selector var): callLLM
// walks it top→bottom and returns the first usable text; the
// caller falls back to the template only when every leg fails.
// One request per leg tried, max_tokens 150, temperature 0.3.
// The slot never fails because the LLM failed.
//
// Rank 0 — PRODUCTION PRIMARY — Gemini 3.5 Flash-Lite
//   (gemini-3.5-flash-lite). PROMOTED 2026-11-16 (fix2-gemma-rank0):
//   Gemma 4 31B returns chronic 500s (0 ok in tail log 14–16 Nov,
//   breaker OPEN; known Google-side 31B instability since Apr 2026,
//   forum #140940 — NOT quota, NOT deprecation, NOT an outage).
//   Flash-Lite 15 RPM / 250K TPM / 500 RPD (re-verified 2026-11-16,
//   RESEARCH.md in fix2-gemma-rank0) covers the 300/day workload;
//   34/34 live successes. Key "kahwa-worker" already exists on
//   tffh (AI Studio, Default Gemini Project, Free tier, created
//   2026-11-08, no phone/card). CAVEATS: limits are per-project,
//   console-only, NOT guaranteed; Google no longer publishes
//   per-model free-tier numbers (check AI Studio).
//   Rank 1 — Gemini Gemma 4 (gemma-4-31b-it): REMOVED 2026-11-18
//   (owner order — cancelled, weaker than the main brain, no
//   automatic role). Was DEMOTED 2026-11-16 for chronic 500s.
//   Historical limits (kept for the record):
//   VERIFIED in our own AI Studio 2026-11-08 ~00:17 CET: Gemma 4
//   30 RPM / 16K TPM / 14.4K RPD; Flash-Lite 15 / 250K / 500;
//   Flash 5 / 250K / 20. Live smoke test PASSED 2026-11-08
//   ~00:19 CET (AI Studio Playground, gemma-4-31b-it returned
//   Arabic headlines, no rate-limit error — the banner was a stale
//   peak warning). Latency 24.9s for one headline prompt (875
//   tokens — the prompt invited multiple options); real post
//   prompts ask for ONE short headline, and a slow leg is moved
//   past by the chain's 25s budget / breaker.
//   Free-tier content is used to improve Google's products; Paid
//   tier is required to serve end users in the EEA/CH/UK. Secret
//   GEMINI_API_KEY.
//   Gemini 3.8 Flash is NOT a leg: 20 RPD — fails outright at
//   300/day. Excluded, not deleted as knowledge.
//   Gemma uses DIRECT AI Studio ONLY: Gemma via OpenRouter is DEAD
//   (0/20 in a 10-day test, 28 Oct–6 Nov 2026). Gemini 2.5
//   Pro/Flash were DEPRECATED 2 Nov 2026 and auto-reroute on
//   1 Dec — do not use 2.5 ids. Model ids are vars (verify at
//   deploy — Google renames models; a 404 moves to the next leg).
//   InfraOne (community check) logged 7,726 successes vs 5,366
//   failures on Gemini (mostly 429/503) — the breaker matters.
//   Rank 26 — RE-POINTED 2026-11-22 (Momo's order — the account works):
//   NVIDIA NIM, primary moonshotai/kimi-k3.1-pro + auto-failover chain
//   (minimax-m3.1-flash → muse-glimmer-30b → nemotron-3.5-lightning →
//   mistral-large-4-1t; all live-probed 22 Nov 2026, see the leg entry).
//   Account VERIFIED live 22 Nov (momomani1995, org "kahwa-coding",
//   API User Verified, 40 rpm); old model deepseek-ai/deepseek-v4.1-flash
//   EOL'd 16 Nov 2026 (HTTP 410). Key NIM_API_KEY in Infisical
//   (Never Expire). Eval-only: Trial Terms bar production use.
//   Ranks are not renumbered.
// Rank 3 (PAPER #1, PROTOTYPE-ONLY) — Z.ai GLM-4.7-Flash —
//   TEST-FIRST ONLY, never the default. Secret ZAI_API_KEY, flag
//   ZAI_TEST_ENABLED="true" REQUIRED. $0 on official pricing, no
//   cap published — UNPROVEN. Community verification (2026-11-07):
//   Z.ai is #1 ON PAPER only — PROTOTYPE-ONLY (no SLA, can change
//   without notice; trackers show ~1,000/day, 1 concurrent
//   request). Signup is email-only on international z.ai (no phone,
//   no card); mainland open.bigmodel.cn needs a Chinese phone.
//   Do NOT make it the default until a live test confirms signup
//   (no card/phone) + a successful call. Endpoint (verified
//   2026-11-07): https://api.z.ai/api/paas/v4/chat/completions,
//   model "glm-4.7-flash", OpenAI-compatible.
//   Rank 4 — Workers AI (env.AI binding, gpt-oss-120b:
//   "@cf/openai/gpt-oss-120b", ~4,841 neurons/day of the
//   10,000/day free pool — fits; alternates GLM-4.7-Flash /
//   Gemma-4-26b "@cf/google/gemma-4-26b-a4b-it", ~1,700/day).
//   Qwen3.8-27B does NOT fit (~13,541/day) — NEVER use it here.
//   Enable by uncommenting the [ai] binding in wrangler.toml.
//   Rank 5 — IteraCompute Qwen3.8-27B: REMOVED 2026-11-11
//   (hopeless-legs PR) — 13-day bridge only, free promotion ends
//   2026-11-24 00:00 PT; not a durable leg. Its vars were removed
//   with the leg. Do not re-add without freeing a binding slot.
//   Rank 6 — Hetzner Inference API: REMOVED 2026-11-11
//   (hopeless-legs PR) — no new keys are issued, experiment ends
//   8 Dec 2026. Its vars were removed with the leg. Do not re-add
//   without freeing a binding slot.
// Groq (ranks 7–9) — IF signup ever unblocks. Still the best
//   published free tier (30 RPM / 1,000 RPD / 200k TPD per model
//   confirmed, 100% uptime last 7 days, no outages in 90 days;
//   community check 2026-11-07) — it retakes #1 the day a signup
//   succeeds. Production default within Groq — Rank 7:
//   openai/gpt-oss-120b. Rank 8: qwen/qwen3.8-27b (best Arabic,
//   but PREVIEW — Groq: "evaluation purposes only, should not be
//   used in production", research 2026-11-08; used AFTER
//   gpt-oss-120b, never as the production default). Rank 9:
//   openai/gpt-oss-20b. Secret GROQ_API_KEY, endpoint
//   https://api.groq.com/openai/v1/chat/completions. 300 posts/day
//   = 30% of RPD and ~45% of TPD on ONE model; rotating 3 models
//   = 3,000 RPD / 600k TPD. CORRECTION: the model is qwen3.8-27b —
//   "qwen3-32b" does NOT exist on Groq (qwen3.6-27b was renamed
//   qwen3.8-27b on 14 Sep 2026). NOTE (2026-11-08): Groq signup is
//   BLOCKED for the project email (signup_blocked, 4 attempts) —
//   at deploy the chain skips ranks 7–9 (no key). No public source
//   documents the error or a workaround — only route is
//   support@groq.com / console.groq.com/support.
// OLD LEGS — last-resort, kept per the owner rule (never delete).
//   Rank 10 — Mistral (ministral-8b-latest; alternates
//   ministral-14b-latest, mistral-small-latest): phone/SMS
//   verification CONFIRMED mandatory by multiple guides
//   (community check 2026-11-07); limits unpublished since
//   7 Oct 2026; Large 3 deprecated 31 Oct. LAST-RESORT ONLY,
//   never relied on. The old key expires 2026-12-01 — renew it
//   ONLY if the owner wants this leg alive. Secret MISTRAL_API_KEY.
//   Rank 11 — LLM7 (100k tokens/24h, 1 req/s, 60/min, 250/hour;
//   key expires 2026-12-01). Model/endpoint are vars (set from
//   the project's lane config at deploy). Secret LLM7_API_KEY.
//   Rank 12 — Dahl (100M tokens ONCE per account, one-time trial,
//   not recurring; models GLM-5.3-Flash / DeepSeek V4 Flash /
//   MiniMax M2.7). Endpoint/model are vars (unverified — set from
//   lane config at deploy). Secret DAHL_API_KEY.
//   Rank 13 — InferX ($0 models, cap unpublished; no community
//   report in the window). Endpoint/model are vars. Secret
//   INFERX_API_KEY.
//   Rank 14 — Zro (NEW 1 Nov 2026: free daily GLM-5.3 Flash,
//   amount UNPUBLISHED, zero retention; promising, unresolved
//   quantity). Endpoint/model are vars. Secret ZRO_API_KEY.
//   Rank 15 — OpenRouter :free (50/day; CORRECTED DOWN: 16→12
//   free models, only 5/16 answered reliably in a 10-day test;
//   Gemma via OpenRouter is DEAD — use direct AI Studio only).
//   Model is a var (pick a :free model at deploy). Secret
//   OPENROUTER_API_KEY.
//   Rank 16 — SambaNova (DeepSeek-V3.1): REMOVED 2026-11-11
//   (cleanup PR) — known-dead (402 / free tier dead since
//   Aug/Sep 2026); its vars were already removed 2026-11-10.
//   Rank 27 (was 17) — Cohere (1,000 calls/month, EVAL-ONLY, barred from
//   production use — DEMOTED 2026-11-13 to last-resort, llm-chain audit;
//   endpoint shape UNVERIFIED — the OpenAI
//   compatibility endpoint is used, verify at deploy). Secret
//   COHERE_API_KEY.
//   Rank 18 — BeatAPI (limited-time, 1 RPM; no community report).
//   Endpoint/model are vars. Secret BEATAPI_API_KEY.
//   Rank 19 — IONET: REMOVED 2026-11-11 (hopeless-legs PR) —
//   no verified free tier (official page publishes no free
//   amount; do NOT attach a payment method). Its vars were
//   removed with the leg. Do not re-add without freeing a
//   binding slot.
//   Rank 20 — MANUS: NOT an LLM API (audit 2026-11-07). Kept at
//   the very bottom per the owner rule; the dispatcher logs and
//   skips it (no call shape, no key, no endpoint).
// KNOWN-DEAD — REMOVED 2026-11-11 (cleanup PR): Hugging Face
//   Inference (free credit $0 since 7 Oct 2026) and GitHub Models
//   (retired 30 Jul 2026) — both known-dead; their vars were
//   already removed 2026-11-10.
//   Rank 23 — template fallback (no LLM at all): pure feed data.
//     Always works; shorter, plainer posts.
//   DeepSeek OWN API: NO free tier (prepaid + phone) — NOT a leg.
//   Only a possible PAID fallback (~$1.60/month at this volume) if
//   the owner ever decides to pay — he has not. Do not add it.
//   NO thinking/reasoning models in the post legs (DeepSeek-R1 and
//   similar): ~1,500–3,000 thinking tokens/post, 50–90s latency,
//   300 posts ≈ 600k tokens/day = 3× Groq TPD. Non-thinking
//   instruct models only.
// Circuit breaker (KV key "kahwa:llm-breakers", one write only
// when a leg's state changed — the common case costs no write):
// 3 consecutive 429/5xx → OPEN 15 min; a daily-exhaustion signal
// (Groq remaining-requests = 0, Gemini 429, Workers AI 3036/429)
// → OPEN until the known reset (Retry-After, midnight Pacific for
// Gemini, midnight UTC otherwise); known-dead legs → OPEN after
// ONE failure. A passed openUntil is a half-open probe (one call
// decides). The chain budget is 25 s per post — then the template
// saves the post. The LLM quota is NOT the binding constraint for
// 300/day — Gemini Gemma 4 alone covers it (14,400 RPD = 48x the
// workload; research verdict 2026-11-08). What breaks first at
// 100/page/day is Facebook's tolerance, then KV writes, then
// Gemini quotas, then model churn — see the CAPACITY note.
// ------------------------------------------------------------------

const LLM_SYSTEM_PROMPT =
  "أنت محرر أخبار عربي. لخّص الخبر التالي في جملتين قصيرتين بالعربية الفصحى المبسطة، " +
  "بدون رأي شخصي، بدون أسئلة للجمهور، بدون دعوة للتفاعل، بدون روابط، " +
  "وبدون ذكر المغرب أو الإمارات أو الجزائر أو إسرائيل، وبدون أي عملة من هذه: ILS AED DZD MAD. " +
  "اكتب الخلاصة فقط، لا تضف عنواناً ولا مقدمة.";

// Slot prompt (fix 2026-11-20): slots need an ARABIC HEADLINE as well
// as the body. The old prompt said "اكتب الخلاصة فقط، لا تضف عنواناً
// ولا مقدمة" — so the LLM never wrote a headline and postPickedItem
// fell back to the RAW ENGLISH source title (picked.title) as the
// headline on every post. Format: line 1 = Arabic headline (one
// short line), blank line, then the 2-sentence body. Total under 600
// chars so the chain's validLlmText cap holds.
const LLM_SLOT_PROMPT =
  "أنت محرر أخبار عربي. اكتب للخبر التالي عنواناً عربياً قصيراً في السطر الأول، " +
  "ثم سطراً فارغاً، ثم خلاصة في جملتين قصيرتين بالعربية الفصحى المبسطة، " +
  "بدون رأي شخصي، بدون أسئلة للجمهور، بدون دعوة للتفاعل، بدون روابط، " +
  "وبدون ذكر المغرب أو الإمارات أو الجزائر أو إسرائيل، وبدون أي عملة من هذه: ILS AED DZD MAD. " +
  "الإجمالي أقل من 600 حرف. لا تكتب أي كلمة إنجليزية في العنوان أو الخلاصة. " +