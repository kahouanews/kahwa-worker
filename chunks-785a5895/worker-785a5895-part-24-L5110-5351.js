  { key: "absence", ar: ["غياب"], en: ["absen", "missing", "unavailable"] },
  { key: "crowd-trouble", ar: ["شغب"], en: ["violence", "trouble", "clash"] },
  { key: "referee-decision", ar: ["قرار", "حكم"], en: ["decision", "referee"] },
  { key: "weather", ar: ["طقس"], en: ["weather"] },
  { key: "technical-fault", ar: ["عطل"], en: ["fault", "failure"] },
];
function causeTokenMatches(tok, stems) {
  const t = bpNorm(stripArPrefix(tok));
  for (const stem of stems) {
    if (stem.length <= 3 ? t.includes(stem) : t.startsWith(stem)) return true;
  }
  return false;
}
function causeEnMatches(word, stems) {
  const w = String(word || "").toLowerCase();
  for (const stem of stems) {
    if (stem.length >= 4 ? w.startsWith(stem) : w === stem) return true;
  }
  return false;
}
function parseNumToken(tok) {
  if (/^\d+$/.test(tok)) return +tok;
  const a = AR_WORD_NUMS[normTemporalAr(tok)];
  if (a !== undefined) return a;
  const e = EN_WORD_NUMS[String(tok).toLowerCase()];
  return e !== undefined ? e : null;
}
function extractStartedWithPlayers(srcText) {
  const s = String(srcText || "");
  const low = s.toLowerCase();
  const enAlt = Object.keys(EN_WORD_NUMS).sort((a, b) => b.length - a.length).join("|");
  const enRes = [
    new RegExp(`start(?:ed|s|ing)?\\s+(?:the\\s+)?(?:game|match)?\\s*with\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
    new RegExp(`took to the field with\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
    new RegExp(`began\\s+(?:the\\s+)?(?:game|match)?\\s*with\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
    new RegExp(`fielded\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
    new RegExp(`lined up with\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
  ];
  for (const re of enRes) {
    const m = low.match(re);
    if (m) { const n = parseNumToken(m[1]); if (n !== null) return n; }
  }
  const t = normTemporalAr(s);
  const arAlt = [...minuteWordMap().keys()].sort((a, b) => b.length - a.length).join("|");
  const arRes = [
    new RegExp(`بدا(?:ت|وا)?\\s+(?:\\S+\\s+){0,3}ب\\s+(?:فقط\\s+)?(\\d+|${arAlt})\\s+لاعب`),
    new RegExp(`دخل(?:ت)?\\s+(?:\\S+\\s+){0,3}ب\\s+(?:فقط\\s+)?(\\d+|${arAlt})\\s+لاعب`),
  ];
  for (const re of arRes) {
    const m = t.match(re);
    if (m) { const n = parseNumToken(m[1]); if (n !== null) return n; }
  }
  return null;
}
function checkCausalClaims(headline, body, item) {
  const draft = normTemporalAr((headline || "") + " " + (body || ""));
  const clauses = draft.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  const srcText = (item?.title || "") + "\n" + slotSourceText(item || {});
  // (a) Reversed-count causality.
  const started = extractStartedWithPlayers(srcText);
  if (started !== null) {
    const arAlt = [...minuteWordMap().keys()].sort((a, b) => b.length - a.length).join("|");
    const reducedRe = new RegExp(`(تقلص|انخفض|تراجع|نقص|هبط|بقي|تبقي|اصبح)\\s+(?:الي\\s+)?(?:فقط\\s+)?(\\d+|${arAlt})\\s+لاعب`);
    for (let i = 0; i < clauses.length; i++) {
      const m = clauses[i].match(reducedRe);
      if (!m) continue;
      const n = parseNumToken(m[2]);
      if (n === null || n !== started) continue;
      const window = clauses[i] + " " + (clauses[i + 1] || "");
      if (CAUSAL_MARKER_RE.test(window)) return { ok: false, reason: "causal-reversed", bad: ["causal:reversed-to-" + n] };
    }
  }
  // (b) Unsupported concrete cause.
  const srcArToks = [...bpNorm(srcText).matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
  const srcEnToks = srcText.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  for (const cl of clauses) {
    const mi = cl.search(CAUSAL_MARKER_RE);
    if (mi === -1) continue;
    const causeToks = cl.slice(mi).split(/[^\u0600-\u06FFa-z]+/).filter(Boolean).slice(0, 8);
    for (const concept of CAUSE_LEXICON) {
      if (!causeToks.some((t) => causeTokenMatches(t, concept.ar))) continue;
      const groundedAr = srcArToks.some((t) => causeTokenMatches(t, concept.ar));
      const groundedEn = srcEnToks.some((w) => causeEnMatches(w, concept.en));
      if (!groundedAr && !groundedEn) return { ok: false, reason: "causal-unsupported", bad: ["causal:unsupported-" + concept.key] };
    }
  }
  return { ok: true };
}

// One call for the ladder: restoration verb, then (on a DECISION-based
// restoration story) the why-context, then national-team country,
// women's qualifier, goalless contradiction, appointment recency,
// then staleness, then current-scores freshness, then headline–body
// current-situation coverage, then the award-name gate (E5). Returns
// {ok:true} or {ok:false, reason, bad} with reason in restoration-verb
// | restoration-context | national-team-country | womens-qualifier |
// goalless-contradiction | appointment-unverified | award-nameless |
// award-count | award-unlabelled | award-list-mix | award-xi-mismatch |
// award-toprated | renewal-nameless | appointment-nameless | name-spelling | causal-reversed |
// causal-unsupported | stale-framing |
// stale-current-scores | headline-body-current. Pure function — the
// ladder logs.
function checkWriterMeaning(headline, body, item, nowMs) {
  const rv = checkRestorationVerbs(headline, body);
  if (!rv.ok) return { ok: false, reason: "restoration-verb", bad: rv.bad };
  if (isRestorationStory(headline, body) && isDecisionRestoration(headline, body)) {
    const rc = checkRestorationContext(headline, body);
    if (!rc.ok) return { ok: false, reason: "restoration-context", bad: rc.bad };
  }
  // 2026-11-25 (Sports posts 122114017071518080 + 122114119707518080
  // + 122114160069518080): three more meaning gates — national-team
  // country, women's qualifier, goalless contradiction. Grade C
  // (re-pick, never repair), same doctrine as the restoration gates.
  const nt = checkNationalTeamCountry(headline, body, item);
  if (!nt.ok) return { ok: false, reason: "national-team-country", bad: nt.bad };
  const wq = checkWomensQualifier(headline, body, item);
  if (!wq.ok) return { ok: false, reason: "womens-qualifier", bad: wq.bad };
  // 2026-11-28 (Sports post 122115253719518080, Al Ahly youth girls):
  // a youth-team age label the draft dropped or turned into an
  // edition ("نسخة عام 2010" for "مواليد 2010"). Grade C (re-pick,
  // never repair) like the other meaning gates.
  const yl = checkYouthLabel(headline, body, item);
  if (!yl.ok) return { ok: false, reason: "youth-label", bad: yl.bad };
  const gc = checkGoallessContradiction(headline, body, item);
  if (!gc.ok) return { ok: false, reason: "goalless-contradiction", bad: gc.bad };
  const ap = checkAppointmentRecency(headline, body, item);
  if (!ap.ok) return { ok: false, reason: "appointment-unverified", bad: ap.bad };
  // 2026-11-27 (audit E5): an award post naming nobody, miscounting
  // its XI, posting an XI with no list label, or attributing the XI
  // to the wrong list. Grade C (re-pick, never repair) like the other
  // meaning gates — the repair preserves wording literally.
  const aw = checkAwardNames(headline, body, item);
  if (!aw.ok) return { ok: false, reason: aw.reason, bad: aw.bad };
  // 2026-11-28 (audit F6+F7): a draft misspelling a canonical name
  // ("رينيه سليغرز" for Slegers), and a renewal/appointment post
  // naming nobody (F7: Real Madrid renewal with no player named).
  // Grade C (re-pick, never repair) like the other meaning gates.
  const ns = checkNameSpelling(headline, body);
  if (!ns.ok) return { ok: false, reason: ns.reason, bad: ns.bad };
  const np = checkNamedPersonRequired(headline, body, item);
  if (!np.ok) return { ok: false, reason: np.reason, bad: np.bad };
  // 2026-11-28 (audit F4): a causal claim whose direction the source
  // contradicts ("reduced to 7 due to injuries" for a team that
  // STARTED with 7), or a concrete cause the source never states.
  // Grade C (re-pick, never repair) like the other meaning gates.
  const ca = checkCausalClaims(headline, body, item);
  if (!ca.ok) return { ok: false, reason: ca.reason, bad: ca.bad };
  // 2026-11-28 (audit F1+F2+F3): scoreline direction (an inverted
  // 3-0), event dates (an October match dated November), transfer
  // windows (a summer-2027 move dated November). Grade C (re-pick,
  // never repair) like the other meaning gates.
  const rd = checkResultDirection(headline, body, item);
  if (!rd.ok) return { ok: false, reason: "result-direction", bad: rd.bad };
  const ed = checkEventDate(headline, body, item);
  if (!ed.ok) return { ok: false, reason: "event-date", bad: ed.bad };
  // 2026-11-29 (audit Pass C, N1): background-fact dates (a spring
  // diagnosis dated November). Contradicted = hard fail, Grade C
  // (re-pick, never repair); unsupported = the ladder / single-call /
  // breaking path strips the marker deterministically and ships the
  // post (stripFactDateUnsupported + fact_date_stripped log).
  const fd = checkFactDate(headline, body, item);
  if (!fd.ok) {
    if (fd.why === "fact_month_unsupported") return { ok: false, reason: "fact-date-unsupported", bad: fd.bad };
    return { ok: false, reason: "fact-date", bad: fd.bad };
  }
  const tw = checkTransferWindow(headline, body, item);
  if (!tw.ok) return { ok: false, reason: "transfer-window", bad: tw.bad };
  const sf = checkStaleFraming(headline, body, item);
  if (!sf.ok) return { ok: false, reason: "stale-framing", bad: sf.bad };
  const cs = checkCurrentScoresFreshness(headline, body, item, nowMs);
  if (!cs.ok) return { ok: false, reason: "stale-current-scores", bad: cs.bad };
  const cc = checkCurrentSituationCoverage(headline, body);
  if (!cc.ok) return { ok: false, reason: "headline-body-current", bad: cc.bad };
  return { ok: true };
}

// Breaking-path writer gate (fix 2026-11-25): the breaking writer
// had NO gates at all — only name canonicalization + the scorer
// crosscheck — so three live breaking posts shipped errors the slot
// ladder would have caught (bare "المنتخب الوطني" with no country,
// a stale 0-0 line contradicting the goal in the same post, future
// framing of a finished final). A breaking post runs the same
// meaning gates as the ladder, plus script purity and the
// points-deduction check; a fail skips the post (a missed post
// beats a bad post), exactly like the scorer crosscheck. No gender
// gate here: breaking stays urgent and exempt from slot gates, as
// before (the 24 Nov comment on the breaking branch).
function checkBreakingText(body, item) {
  const sp = checkScriptPurity("", body);
  if (!sp.ok) return { ok: false, reason: "script-purity", bad: sp.bad };
  let text = body;
  const wm = checkWriterMeaning("", text, item);
  if (!wm.ok) {
    // 2026-11-29 (audit Pass C N1): unsupported background month on
    // the breaking path — strip the marker and ship the stripped text
    // (returned as .body so the caller posts the stripped version);
    // a contradiction still skips the post, like every other gate.
    if (wm.reason !== "fact-date-unsupported") return wm;
    const stripped = stripFactDateUnsupported("", text, item);
    if (!stripped) return wm;
    log("fact_date_stripped", { bad: (wm.bad || []).join(",").slice(0, 120), breaking: true });
    text = stripped.body;
    const re = checkWriterMeaning("", text, item);
    if (!re.ok) return re;
  }
  const pd = checkPointsDeduction("", text, item);
  if (!pd.ok) return { ok: false, reason: "fact-check", bad: pd.bad };
  const tt = checkTechnicalTermGrounding("", text, item);
  if (!tt.ok) return { ok: false, reason: "fact-check", bad: tt.bad };
  return text === body ? { ok: true } : { ok: true, body: text };
}

// F2 repair prompt: rewrite the failed draft in pure simple Arabic,
// keep all names/numbers/results literally; line 1 short Arabic
// headline, blank line, 2-sentence body; no English.
const LLM_REPAIR_PROMPT =
  "أنت محرر أخبار عربي. أعد كتابة المسودة التالية في عربية فصحى مبسطة خالصة، " +
  "مع الحفاظ حرفياً على كل الأسماء والأرقام والنتائج والتواريخ كما هي، دون إضافة حقائق جديدة. " +
  "اكتب عنواناً عربياً قصيراً في السطر الأول، ثم سطراً فارغاً، ثم خلاصة في جملتين قصيرتين. " +
  "لا تكتب أي كلمة إنجليزية أو لاتينية في العنوان أو الخلاصة. الإجمالي أقل من 600 حرف. " +
  "المسودة في حقل النص أدناه." +
  // 2026-11-23: keep the gender/name rules through a repair — the
  // repair preserves names literally, so a gender error would survive
  // it unless the prompt restates the rule.
  " إذا كان الخبر عن منافسة نسائية (للسيدات)، حافظ على صيغ المؤنث للاعبات (قائدة، قادت، سجلت). واسم «لامين يامال» يبقى «لامين يامال»." +
  // 2026-11-24 (Senegal/CAS): keep the restoration rules through a
  // repair — the repair preserves wording literally, so a reversed
  // verb would survive it unless the prompt restates the rule.
  " وإذا كان الخبر عن استعادة لقب، حافظ على «تستعيد» أو «أُعيد اللقب إلى» — ولا تكتب «تُعيد» أو «يعيد» أو «أعاد» عن الطرف الذي استعاد اللقب. ولا تكتب عن مباراة انتهت بصيغة المستقبل." +
  // 2026-11-25: keep the new rules through a repair too.
  " وإذا كان الخبر عن منتخب وطني فاذكر اسم بلده صراحةً ولا تكتب «المنتخب الوطني» وحده إلا للمنتخب الجزائري. وإذا كان الخبر عن منافسة نسائية فاذكر «للسيدات» صراحةً. ولا تخلط التعادل السلبي القديم مع هدف أحدث في نفس المباراة." +
  // 2026-11-28 (Sports post 122115253719518080): keep the youth-team
  // age label through a repair too — the repair preserves wording
  // literally, so a dropped label would survive it unless the prompt
  // restates the rule.
  " وإذا كان الخبر عن فريق شباب/ناشئين فحافظ على عبارة «مواليد YYYY» أو «الناشئين/الناشئات» حرفياً ولا تستبدلها بـ«للسيدات» أو بـ«نسخة عام YYYY».";
const SLOT_LADDER_DEADLINE_MS = 60000; // whole-slot LLM deadline, from ladder start
const SLOT_LADDER_MAX_PICKS = 3; // 1 pick + 2 re-picks
const SLOT_LADDER_MAX_REPAIRS = 2; // max repair attempts per slot
// Repair leg order (F2 §2c): Arabic-strong legs only. (1) workers-ai-qwen
// rank 19 (@cf/qwen/qwen3.8-27b, best Arabic, proven); (2) iteracompute
// rank 20 — Groq qwen3.8-27b since 22 Nov 2026 (IteraCompute Auto dead