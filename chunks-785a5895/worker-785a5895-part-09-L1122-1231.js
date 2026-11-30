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
  "الخلاصة يجب أن تذكر حقيقة ملموسة من الخبر: اسم لاعب أو فريق، ونتيجة أو رقم أو تاريخ — " +
  "فقط إن ذكرها الخبر حرفياً. لا تذكر أي رقم أو تاريخ أو اسم غير موجود حرفياً في الخبر؛ " +
  "إذا لم يذكر الخبر النتيجة أو التاريخ فلا تخترعهما، واكتب الخلاصة بدونهما. " +
  "لا تكتب أبداً عبارة 'بنتيجة غير معروفة' أو ما يشبهها؛ إن لم تعرف النتيجة فلا تصغ المنشور كخبر نتيجة. " +
  "لا تبدأ بـ «ستستعرض» أو «تشير تقارير» ولا تكتب جملاً عامة بلا أسماء ولا أرقام." +
  // F2 §3D (2026-11-21): prompt hardening — pure simple Arabic only,
  // every name/club transliterated; short simple sentences instead of
  // generic filler when a clean Arabic sentence is hard.
  " اكتب عربية فصحى مبسطة خالصة، بلا أي كلمة إنجليزية أو لاتينية، وترجم كل اسم لاعب ونادٍ إلى العربية. " +
  "إذا تعذّرت عليك جملة عربية سليمة، اكتب جملاً قصيرة بسيطة بدلاً من حشو عام." +
  // 2026-11-23 (posts 122113745997518080 + 122113770801518080): prompt
  // hardening to match the post-generation gate + canonicalization —
  // the gate is the enforcement, this only helps the LLM get it right
  // on the first try (and on re-picks).
  " إذا كان الخبر عن منافسة نسائية (للسيدات)، استخدم صيغ المؤنث للاعبات في العنوان والخلاصة: قائدة، قادت، سجلت، قدمت، لاعبة، نجمة. " +
  "واسم لامين يامال يكتب «لامين يامال» لا «لامين جمال»." +
  // 2026-11-24 (post 122114107827518080, Senegal/CAS): the model wrote
  // "السنغال تُعيد لقب" — BACKWARDS (تُعيد = gives the title back).
  // Restoration verbs + why-context + tense rules.
  " إذا كان الخبر عن استعادة لقب أو بطولة أو كأس، استخدم «تستعيد» أو «أُعيد اللقب إلى» — ولا تكتب أبداً «تُعيد» أو «يعيد» أو «أعاد» أو «أعادت» عن الطرف الذي استعاد اللقب، فهي تعني أنه يرجعه لا أنه يستعيده. " +
  "وإذا كان الخبر عن لقب سُحب ثم أُعيد، اذكر في الخلاصة السبب كاملاً: من سحب اللقب ومتى، ومن أعاده ومتى — فقط إن ذكرها الخبر حرفياً. " +
  "ولا تكتب عن مباراة أو نهائي بصيغة المستقبل (ستقام، المقبلة، قبل المباراة، لضمان سير) إذا كان الخبر نفسه يذكر أن المباراة انتهت أو يذكر نتيجتها." +
  // 2026-11-25 (Sports posts 122114017071518080 + 122114119707518080
  // + 122114160069518080 + 122114102445518080): national-team
  // country, women's qualifier, goalless snapshot, complaint timing
  // — the gates enforce these; this only helps the LLM get it right
  // on the first try (and on re-picks).
  " وإذا كان الخبر عن منتخب وطني، اذكر اسم بلده صراحةً في العنوان أو الخلاصة (مثل «المنتخب السنغالي»)، ولا تكتب «المنتخب الوطني» وحده إلا إذا كان الخبر عن المنتخب الجزائري. " +
  "وإذا كان الخبر عن منافسة نسائية، اذكر «للسيدات» صراحةً في العنوان أو الخلاصة. " +
  "ولا تخلط لقطة قديمة من مباراة (مثل التعادل السلبي بعد 75 دقيقة) مع هدف أحدث في نفس المباراة — إذا ذُكر هدف في المباراة فلا تكتب أن التعادل السلبي سيطر عليها. " +
  "ولا تنسب واقعة إلى ما قبل المباراة النهائية إلا إذا ذكر الخبر صراحةً أنها وقعت قبلها؛ وإذا ذكر الخبر تاريخ الواقعة فاذكره كما هو." +
  // 2026-11-25 (Sports posts 122114317233518080 + 122114400597518080
  // + 122114395185518080 + 122114354751518080): temporal grounding —
  // the gates enforce these; this only helps the LLM get it right
  // on the first try (and on re-picks).