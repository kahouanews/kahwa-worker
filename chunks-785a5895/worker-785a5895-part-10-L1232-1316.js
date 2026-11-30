  " وإذا ذكرت شهراً بلا يوم عن حدث الخبر نفسه فليكن شهر النشر الحالي أو الشهر الذي قبله فقط (مثل «في نوفمبر الجاري» أو «في أكتوبر الماضي»)، ولا تنسب حدثاً إلى شهر أقدم دون سنة أو يوم. ولا تضع شهراً على واقعة خلفية (تشخيص، مرض، وفاة، تعيين، إقالة، جراحة، اعتزال، تجديد عقد) إلا إذا ذكر المصدر ذلك الشهر صراحةً، وإلا فاكتبها بلا تاريخ. " +
  "ولا تكتب «النتائج الحالية» إلا إذا كان الخبر نفسه حديثاً، ولا تذكر نتائج حالية من خبر قديم. " +
  "وإذا كان العنوان عن الوضع الحالي للاعب (مثل «وضعيته الحالية») فاذكر وضعه الحالي في الخلاصة: أين يلعب الآن، وهل هو أساسي أم مستبعد، وأرقامه هذا الموسم. " +
  "ولا تكتب «نصف طائرة» إلا إذا ذكر الخبر صراحةً أنها نصف طائرة (half-volley) — والتسديدة الطائرة الكاملة هي «تسديدة طائرة» لا «نصف طائرة»." +
  // 2026-11-27 (audit E5+E6): award posts must name the winners and
  // the list; never repeat a word twice in a row — the gates enforce
  // these; this only helps the LLM get it right on the first try.
  " وإذا كان الخبر عن جائزة (لاعب الأسبوع، التشكيلة المثالية، أفضل لاعب) فاذكر اسم الفائز أو اللاعبين صراحةً في العنوان أو الخلاصة، واذكر مصدر القائمة (اليويفا الرسمية أو 365 أو مصدر التقييمات: فوت موب، سوفا سكور، لايف سكور، فلاش سكور، هو سكورد) — ولا تكتب خبر جائزة بلا أسماء. ولا تكرر الكلمة نفسها مرتين متتاليتين." +
  // 2026-11-28 (audit F6+F7): renewal/appointment posts must name
  // the person; Slegers spelling — the gates enforce these; this only
  // helps the LLM get it right on the first try.
  " وإذا كان الخبر عن تجديد عقد أو تعيين جديد فاذكر اسم اللاعب أو المدرب صراحةً في العنوان أو الخلاصة — ولا تكتب خبر تجديد أو تعيين بلا اسم. واسم رينيه سليغرس يكتب «رينيه سليغرس» لا «رينيه سليغرز»."+
  // 2026-11-28 (audit F5): one source, reproduced exactly — the MD5
  // post blended UEFA expert picks with ratings picks under a "حسب
  // التقييمات" label. The gates enforce this; the hint only helps
  // the LLM get it right on the first try.
  " وإذا كانت القائمة تشكيلة أسبوع فانسخ تشكيلة مصدر واحد فقط حرفياً كما هي، ولا تخلط لاعبين من قائمتين مختلفتين، ولا تضف لاعباً أو تحذف لاعباً منها. وإذا ذكرت «الأعلى تقييماً» فاذكر مصدر التقييم والقيمة كما هي في المصدر."+
  // 2026-11-28 (audit F4+F8): causality + specificity — the gates
  // enforce these; this only helps the LLM get it right on the first
  // try. Never attribute a cause the source does not state (بسبب/
  // نتيجة/أدى إلى), never name a body part the source does not name
  // (الفخذ/الركبة/الكاحل...), and state a match minute exactly as
  // the source states it (الدقيقة 14 تعني 14 لا 15).
  " ولا تنسب سبباً لم يذكره الخبر صراحةً (بسبب، نتيجة، أدى إلى)، ولا تحدد جزءاً من الجسم لم يذكره الخبر (الفخذ، الركبة، الكاحل)، واذكر الدقيقة كما ذكرها الخبر حرفياً."+
  // 2026-11-28 (audit F1+F2+F3): winner/loser direction + event
  // months + transfer windows — the gates enforce these; this only
  // helps the LLM get it right on the first try (and on re-picks).
  " ولا تنسب نتيجة مباراة إلى الفريق الخاسر: الفائز والخاسر كما في الخبر تماماً. ولا تقل «في <الشهر> الجاري» عن أي حدث — مباراة أو انتقال أو واقعة خلفية (تشخيص، مرض، وفاة، تعيين، إقالة، جراحة، اعتزال، تجديد عقد) — إلا إذا ذكر الخبر صراحةً أن الحدث وقع في ذلك الشهر؛ والمباراة المستعادة من شهر سابق تبقى في شهرها (مثل «في أكتوبر الماضي»)، والانتقال يبقى في النافذة التي ذكرها الخبر (مثل صيف 2027) ولا يُنسب أبداً إلى الشهر الجاري." +
  // 2026-11-28 (Sports post 122115253719518080, Al Ahly youth girls):
  // youth-team age label — the gates enforce it; this only helps the
  // LLM get it right on the first try (and on re-picks).
  " وإذا ذكر الخبر «مواليد YYYY» أو «الناشئين/الناشئات» أو «تحت N سنة» فاحفظ العبارة حرفياً في العنوان أو الخلاصة (مثل «فريق الناشئات مواليد 2010») ولا تستبدلها بـ«للسيدات» أو بـ«نسخة عام YYYY»؛ فريق الشباب ليس الفريق الأول ولا فريق السيدات.";

// Haya slot prompt (owner 2026-11-21, Arabic-first headlines): Haya Tech
// headlines are Arabic first; the English technical term stays in
// parentheses ONLY when it has no clean Arabic equivalent — e.g.
// «الذكاء الاصطناعي (AI)» / «وحدة معالجة الرسومات (GPU)». The shared
// LLM_SLOT_PROMPT above (total English ban) stays untouched for
// News/Sports. The Haya fact line is tech-flavoured (company / product /
// technology) instead of the shared prompt's player-or-team line. The
// Arabic gate (validArabicText: ratio >= 0.7, no Latin run >= 16) already
// tolerates a short parenthetical term, so no gate change is needed.
const LLM_SLOT_PROMPT_HAYA =
  "أنت محرر أخبار تقنية عربي. اكتب للخبر التالي عنواناً عربياً قصيراً في السطر الأول، " +
  "ثم سطراً فارغاً، ثم خلاصة في جملتين قصيرتين بالعربية الفصحى المبسطة، " +
  "بدون رأي شخصي، بدون أسئلة للجمهور، بدون دعوة للتفاعل، بدون روابط، " +
  "وبدون ذكر المغرب أو الإمارات أو الجزائر أو إسرائيل، وبدون أي عملة من هذه: ILS AED DZD MAD. " +
  "العنوان عربي أولاً: اكتب المصطلح التقني بالعربية، وأبقِ الاسم الإنجليزي بين قوسين فقط " +
  "عندما لا يوجد له مقابل عربي واضح، مثل «الذكاء الاصطناعي (AI)» و«وحدة معالجة الرسومات (GPU)»؛ " +
  "لا تكتب جملة إنجليزية كاملة ولا اسماً إنجليزياً طويلاً في العنوان أو الخلاصة. " +
  "الإجمالي أقل من 600 حرف. " +
  "الخلاصة يجب أن تذكر حقيقة ملموسة من الخبر: اسم شركة أو منتج أو تقنية، ورقم أو تاريخ أو نتيجة — " +
  "فقط إن ذكرها الخبر حرفياً. لا تذكر أي رقم أو تاريخ أو اسم غير موجود حرفياً في الخبر؛ " +
  "إذا لم يذكر الخبر الرقم أو التاريخ فلا تخترعهما، واكتب الخلاصة بدونهما. " +
  "لا تبدأ بـ «ستستعرض» أو «تشير تقارير» ولا تكتب جملاً عامة بلا أسماء ولا أرقام." +
  // 2026-11-28 (Sports post 122115253719518080): youth-team age label
  // — same rule as the news/sports prompts, for any item that carries one.
  " وإذا ذكر الخبر «مواليد YYYY» أو «الناشئين/الناشئات» فاحفظ العبارة حرفياً ولا تستبدلها بـ«للسيدات» أو بـ«نسخة عام YYYY».";

// Ordered LLM leg table — BEST → WEAKEST, new legs on top, old
// legs below as the safety net (owner rule 2026-11-07: add on top,
// never delete). Statuses: "proven" (verified free tier),
// "test-first" (unproven, flag-gated), "candidate" (new, not
// production), "legacy" (old legs, last-resort), "known-dead"
// (kept, fail fast). `dead: true` = one failure opens the breaker.
// Legs with no key (or no endpoint/model) configured are skipped
// with a log — an unconfigured leg costs nothing and breaks nothing.
function llmLegs(env, overrides) {
  const v = (name, dflt) => env[name] || dflt;
  const ov = overrides || {};
  // Auto-updater (2026-11-16, general — all legs, Qwen first): a KV
  // override for this leg wins over the plain var and the hardcoded
  // default. The checker writes it only after a newer FREE model in
  // the same family appears AND passes the Arabic smoke test. Rank
  // order, failover and every other leg are untouched by a switch.
  const m = (legId, varName, dflt) => ov[legId] || v(varName, dflt);
  const mh = (legId, dflt) => ov[legId] || dflt; // hardcoded-model legs
  return [
    // --- NEW legs (revised order 2026-11-08, Groq-alternative
    // research: Gemini is the production primary because Groq
    // signup is blocked; Groq retakes #1 the day a signup
    // succeeds) ---
    // PRODUCTION PRIMARY — Gemini Flash-Lite 3.5 (gemini-3.5-flash-lite):
    // PROMOTED to rank 0 on 2026-11-16 (fix2-gemma-rank0): Gemma 4
    // 31B returns chronic 500s (0 ok in tail log 14–16 Nov, breaker