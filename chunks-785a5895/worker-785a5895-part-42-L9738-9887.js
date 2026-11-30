// Sports content rule (goalbot rule): only Israel + UAE banned.
const SPORTS_BANNED_NAMES = ["uae", "الإمارات", "الامارات", "israel", "إسرائيل", "اسرائيل"];
const SPORTS_BANNED_CURRENCIES = ["ILS", "AED"];
const SPORTS_BANNED = [...SPORTS_BANNED_NAMES, ...SPORTS_BANNED_CURRENCIES, ...GORE_WORDS];
function containsBannedSports(text) {
  const t = String(text || "").toLowerCase();
  return SPORTS_BANNED.some((w) => t.includes(w.toLowerCase()));
}
// Kahwa sports voice (v2): the robot does NOT summarize the source —
// it REWRITES the story in Kahwa's own words with its own angle and
// added context. Facebook "Limited Originality of Content" (owner
// 19 Nov, FATEFUL): a post that copies the source's wording risks
// the page's monetization. The prompt enforces transformation, not
// rephrasing; the worker enforces it again at runtime (isTransformed).
const LLM_SYSTEM_PROMPT_SPORTS =
  "أنت محرر رياضي في قناة «قهوة سبور». أعد كتابة الخبر التالي بأسلوب القناة الخاص، لا بأسلوب المصدر. " +
  "القواعد: (1) نفس الحقائق والأرقام والأسماء، لكن بكلماتك أنت تماماً — لا تنسخ أي جملة أو عبارة من العنوان أو الوصف، ولا حتى ترتيب الجمل. " +
  "(2) أضف جملة سياق واحدة: ماذا يعني الخبر (للصدارة، للفريق، للاعب) أو ما الخطوة التالية (المباراة المقبلة، الموعد، القرار المنتظر). " +
  "(3) ابدأ بالخبر نفسه (من + ماذا)، لغة عربية فصحى بسيطة ومباشرة، بلا رأي وبلا مبالغة وبلا أسئلة وبلا دعوات وبلا روابط. " +
  "(4) «رسمي» فقط إذا كان الخبر مؤكداً رسمياً. (5) من جملتين إلى ثلاث جمل قصيرة، 120–450 حرفاً. " +
  "(6) التاريخ: تاريخ المباراة هو التاريخ المذكور في نص الخبر نفسه — وليس تاريخ نشر الخبر. إذا لم يذكر النص تاريخ المباراة صراحةً، فلا تذكر أي تاريخ. " +
  "(7) الأهداف: لا تنسب للاعب أكثر من هدف إلا إذا ذكر النص صراحةً عدد أهدافه — الهدف الواحد مع تمريرة حاسمة ليس هدفين، والثنائية تعني هدفين للاعب نفسه. " +
  "(8) الاستعادة: إذا كان الخبر عن لقب أو بطولة استُعيدت، اكتب «تستعيد» أو «أُعيد اللقب إلى» — ولا تكتب أبداً «تُعيد» أو «يعيد» أو «أعاد» أو «أعادت» عن الطرف الذي استعاد اللقب. واذكر من سحب اللقب ومتى ومن أعاده ومتى، فقط إن ذكرها النص حرفياً. " +
  "(9) الزمن: لا تكتب عن مباراة أو نهائي بصيغة المستقبل (ستقام، المقبلة، قبل المباراة، لضمان سير) إذا كان النص نفسه يذكر أن المباراة انتهت أو يذكر نتيجتها. " +
  // 2026-11-25 (morning audit): (10) المنتخب الوطني والمنافسة
  // النسائية، (11) التعادل السلبي، (12) توقيت الواقعة — the
  // breaking path now gates these (checkBreakingText); the prompt is
  // the first-try help.
  "(10) المنتخب الوطني: إذا كان الخبر عن منتخب وطني فاذكر اسم بلده صراحةً (مثل «المنتخب السنغالي»)، ولا تكتب «المنتخب الوطني» وحده إلا إذا كان الخبر عن المنتخب الجزائري. وإذا كان الخبر عن منافسة نسائية فاذكر «للسيدات» صراحةً. " +
  "(11) التعادل السلبي: لا تخلط لقطة قديمة من مباراة (مثل التعادل السلبي بعد 75 دقيقة) مع هدف أحدث في نفس المباراة — إذا ذُكر هدف في المباراة فلا تكتب أن التعادل السلبي سيطر عليها. " +
  "(12) توقيت الواقعة: لا تنسب واقعة إلى ما قبل المباراة النهائية إلا إذا ذكر النص صراحةً أنها وقعت قبلها؛ وإذا ذكر النص تاريخ الواقعة فاذكره كما هو. " +
  // 2026-11-25 (Sports posts 122114317233518080 + 122114354751518080):
  // (13) bare month + technical terms — the breaking path gates the
  // term (checkBreakingText); the prompt is the first-try help.
  "(13) الزمن والمصطلحات: إذا ذكرت شهراً بلا يوم فليكن شهر النشر الحالي أو الشهر الذي قبله فقط؛ ولا تكتب «نصف طائرة» إلا إذا ذكر النص صراحةً أنها نصف طائرة (half-volley) — والتسديدة الطائرة الكاملة هي «تسديدة طائرة». " +
  // 2026-11-28 (Sports post 122115253719518080, Al Ahly youth girls):
  // (14) youth-team age label — the breaking path gates it
  // (checkBreakingText); the prompt is the first-try help.
  "(14) فريق الشباب/الناشئين: إذا ذكر النص «مواليد YYYY» أو «الناشئين/الناشئات» أو «تحت N سنة» فاحفظ العبارة حرفياً (مثل «فريق الناشئات مواليد 2010») ولا تستبدلها بـ«للسيدات» أو بـ«نسخة عام YYYY»؛ فريق الشباب ليس الفريق الأول ولا فريق السيدات. " +
  "لا عنوان ولا مقدمة ولا روابط. اكتب نص المنشور كاملاً — سيُنشر كما كتبته، دون عنوان المصدر. " +
  "لا تذكر إسرائيل أو الإمارات، ولا أي عملة من هذه: ILS AED.";

// Google News RSS titles append " - <source>"; strip a trailing suffix
// that matches the source name (the title feeds scoring + the LLM prompt,
// never the post — breaking posts carry no source-credit line).
// that matches the source name. Only strips an exact match.
function cleanBreakingTitle(title, sourceName) {
  const t = String(title || "").trim();
  const s = String(sourceName || "").trim();
  if (!t || !s) return t;
  const suffix = " - " + s;
  if (t.toLowerCase().endsWith(suffix.toLowerCase())) return t.slice(0, t.length - suffix.length).trim();
  return t;
}

function breakingAgeMin(item, nowMs) {
  const raw = String(item.pubDate || "").trim();
  if (!raw) return Infinity;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return Infinity;
  // 2026-11-26 (radical freshness fix, audit A H6): a future-dated
  // item (feed clock skew / bad date) had a NEGATIVE age, passed the
  // `age > 30` filter, and sorted FIRST — winning the breaking pick
  // over every real item. Future dates are unverifiable: Infinity.
  if (ms > nowMs) return Infinity;
  return (nowMs - ms) / 60000;
}

// ------------------------------------------------------------------
// IMPORTANCE (owner 19 Nov: NOT any news — only IMPORTANT news).
// Mirrors the wire services' urgency ladder: FLASH (rare, utmost) >
// URGENT (breaking, significant) > ALERT (front-page worthy) > routine.
// Score 0-100; an item reaches the LLM only at BREAKING_MIN_SCORE (50).
// Dimensions: official confirmation, competition tier, stakes, event
// type, names (big clubs / national teams), federation announcements,
// rumour / friendly / FPL / opinion penalties. Reasons are logged.
// ------------------------------------------------------------------
const BREAKING_MIN_SCORE = 50;
const BREAKING_BIG_CLUBS = ["ريال مدريد", "برشلونة", "ليفربول", "مانشستر سيتي", "مانشستر يونايتد", "أرسنال", "تشيلسي", "بايرن", "باريس سان جيرمان", "يوفنتوس", "إنتر", "ميلان", "الأهلي", "الزمالك", "real madrid", "barcelona", "liverpool", "manchester city", "manchester united", "arsenal", "chelsea", "bayern", "psg", "juventus", "inter", "milan"];
// 2026-11-20: added the 4 missing Nations League QF teams — a
// Germany-Belgium or Netherlands-Norway title earned no national-team
// points before this (the 20 Nov draw finalists were half uncovered).
const BREAKING_NATIONAL_TEAMS = ["المغرب", "الجزائر", "مصر", "تونس", "السنغال", "نيجيريا", "إسبانيا", "فرنسا", "إنجلترا", "البرازيل", "الأرجنتين", "البرتغال", "هولندا", "بلجيكا", "ألمانيا", "النرويج", "morocco", "algeria", "egypt", "spain", "france", "england", "brazil", "argentina", "portugal", "netherlands", "belgium", "germany", "norway"];
function scoreBreakingItem(it) {
  // Two texts: the TITLE is what the story IS — competition, stakes
  // and names are scored on the title only. A description that merely
  // mentions the World Cup in passing must not inflate the score
  // (Guardian live Q&A false positive, 19 Nov: "Will Pochettino fix
  // Manchester United?" scored 55 on world-cup + ucl from its
  // description). The DESCRIPTION carries the event facts (official,
  // transfer, injury...). A title that is a QUESTION is a Q&A or a
  // preview, never breaking news.
  const title = (it.title || "")
    // Google News appends " - <outlet>" to titles; an outlet named after
    // a country ("France 24") would false-match the national-team list
    // (FIFA candidacies, 19 Nov: +10 from "France 24"). Strip a trailing
    // Latin outlet name before scoring. Arabic " - " segments are kept.
    .replace(/\s+-\s+[A-Za-z0-9][A-Za-z0-9 .&']{0,30}$/, "").toLowerCase();
  const t = title + " " + (it.description || "").toLowerCase();
  const hasTitle = (...terms) => terms.some((w) => title.includes(w.toLowerCase()));
  const has = (...terms) => terms.some((w) => t.includes(w.toLowerCase()));
  let score = 0; const reasons = [];
  const add = (n, why) => { score += n; reasons.push(why); };
  // Arabic verb forms matter: يعلن (announces) ≠ أعلن (announced) as a
  // substring — both forms (and the present tense of the other verbs)
  // must be listed, or real announcements score 0 on "official".
  // "official" is a WHOLE WORD here: the substring matched "officials"
  // (match referees) — a Leeds 4-1 Chelsea match report scored +30
  // on it (official+big-club=40, 21 Nov) and a BBC handball-opinion
  // piece did too. "officially" still counts. "يكشف" (reveals) is NOT
  // an official confirmation — a Laporta interview scored 30 on it
  // (21 Nov) — removed from this list.
  const officialWord = /\bofficial(ly)?\b/i.test(t);
  if (officialWord || has("رسمي", "رسمياً", "رسميا", "confirms", "announces", "أعلن", "يعلن", "تعلن", "أعلنت")) add(30, "official");
  if (hasTitle("كأس أمم إفريقيا", "afcon", "أمم إفريقيا")) add(25, "afcon");
  if (hasTitle("كأس العالم", "world cup")) add(25, "world-cup");
  if (hasTitle("دوري أبطال أوروبا", "champions league", "ucl")) add(20, "ucl");
  if (hasTitle("دوري أبطال إفريقيا")) add(15, "caf-cl");
  if (hasTitle("الدوري الإنجليزي", "الدوري الإسباني", "الدوري الإيطالي", "الدوري الألماني", "الدوري الفرنسي", "الدوري السعودي", "premier league", "la liga", "serie a", "bundesliga", "ligue 1")) add(10, "top-league");
  if (hasTitle("الدوري الأوروبي", "europa league")) add(10, "uel");
  if (hasTitle("كأس الملك", "كأس إسبانيا", "كأس إنجلترا", "fa cup", "كأس فرنسا")) add(5, "cup");
  // "نهائي" is a substring of "ربع النهائي"/"نصف النهائي" and "final"
  // of "quarter-final"/"semi-final" — the knockout rule covers those;
  // the final rule must not double-count them (Egypt amputee QF, 19 Nov).
  // Both article forms count: "ربع النهائي" and "ربع نهائي".
  if ((hasTitle("نهائي") && !hasTitle("ربع النهائي", "ربع نهائي", "نصف النهائي", "نصف نهائي")) || (hasTitle("final") && !hasTitle("quarter-final", "semi-final"))) add(15, "final");
  if (hasTitle("نصف النهائي", "نصف نهائي", "ربع النهائي", "ربع نهائي", "semi-final", "quarter-final")) add(10, "knockout");
  if (hasTitle("حسم اللقب", "الصدارة", "title race", "لقب الدوري")) add(10, "title-race");
  if (hasTitle("قرعة", "draw")) add(10, "draw");
  // Major-draw rule (fix 2026-11-20, Nations League QF draw missed):
  // a draw-results item scores ~10-20 without it (beIN's real results
  // item scored 10 — "knockout" only; a team-named draw title scores 20),
  // so no draw ever reaches the 50 threshold. A major draw is a draw /
  // knockout-stage item for a top competition, NOT a preview: preview
  // markers exclude it, and the question penalty already kills Q&As.
  // Live blogs are the same class: a rolling "live updates" page is not
  // a results item (the Guardian live blog scored 50 on the first draft
  // of this rule — verified by direct re-run, 20 Nov — so
  // live markers are excluded here too).
  if (hasTitle("قرعة", "draw", "ربع النهائي", "ربع نهائي", "نصف النهائي", "نصف نهائي", "quarter-final", "semi-final")
    && hasTitle("دوري الأمم", "nations league", "كأس الأمم", "afcon", "كأس العالم", "world cup", "دوري أبطال أوروبا", "champions league", "ucl")
    && !hasTitle("موعد", "القنوات الناقلة", "قبل القرعة", "محتمل", "متوقع", "تعرف على", "كل ما تريد", "when is", "how to watch", "preview", "live", "live blog", "blog", "update", "updates", "مباشر", "تغطية مباشرة", "لحظة بلحظة", "مدونة", "لايف")) add(40, "major-draw");
  if (hasTitle("الكلاسيكو", "ديربي", "el clasico", "derby")) add(10, "clasico-derby");
  if (hasTitle("الهبوط", "الصعود", "relegation")) add(5, "relegation");
  // Bare "وقع" is a trap: it is a substring of "التوقعات" (expectations)
  // and of the idiom "وقع الاختيار" (the choice fell on...) — neither is
  // a signing. Use only the unambiguous signing forms: "وقّع" (signed),
  // "وقع عقد" (signed a contract), "وقع رسمياً" (signed officially).
  if (has("انتقل", "ينتقل", "انضم", "ينضم", "يوقع", "وقّع", "وقع عقد", "وقع رسمياً", "joins", "signs", "completes move")) add(20, "transfer-done");
  if (has("مدرب جديد", "أقال", "يقيل", "تعيين مدرب", "appointed", "sacked")) add(20, "manager");