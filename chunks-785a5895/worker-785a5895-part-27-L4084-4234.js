// builder: the post is composed by the slot/breaking LLM writer from
// a multi-match feed item, so the fix is a consistency gate on the
// composed text, grounded in the source: a goalless claim about a
// match the source reports a goal for is stale. Pair-scoped (a
// genuinely goalless match in the same roundup still passes), and a
// first-half goalless line ("انتهى الشوط الأول بالتعادل السلبي") is
// exempt — a halftime state is legitimately goalless even when the
// match later had goals. Grade C (re-pick, never repair). Known
// limit: a source that reports the goal in a clause naming no teams
// (a minute-by-minute live blog) fails open — the cost is a missed
// catch, not a false positive.
const GOALLESS_RE = /(التعادل السلبي|تعادل سلبي|تعادل دون أهداف|تعادل بدون أهداف|بدون أهداف|دون أهداف)/;
const GOAL_WORDS_EN = /\b(goal|goals|scored|scores|scoring|header|winner|beat|beats|beaten|won|victory)\b/i;
const GOAL_WORDS_AR = /سجل|سجلت|أحرز|أحرزت/;
function clauseGoalEvidence(clause) {
  if (scorePairsIn(clause).some((p) => p.a + p.b > 0)) return true;
  if (GOAL_WORDS_EN.test(clause) || GOAL_WORDS_AR.test(clause)) return true;
  return false;
}
function checkGoallessContradiction(headline, body, item) {
  const text = (headline || "") + "\n" + (body || "");
  const clauses = text.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  const src = (item?.title || "") + "\n" + slotSourceText(item || {});
  const srcClauses = src.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  for (let ci = 0; ci < clauses.length; ci++) {
    const cl = clauses[ci];
    if (!GOALLESS_RE.test(cl)) continue;
    if (/الشوط الأول/.test(cl)) continue; // halftime state — exempt
    const pair = extractMatchTeams(cl, "ar");
    if (!pair) continue; // cannot scope the claim — fail open
    const key = pair[0] + "|" + pair[1];
    // (a) the same clause also reports a goal for the pair, or (b)
    // another clause of the composed text does, or (c) the source does.
    const goalClauses = clauses.filter((_, i) => i !== ci);
    if (clauseGoalEvidence(cl.replace(GOALLESS_RE, ""))) return { ok: false, bad: ["goalless:" + key] };
    for (const other of goalClauses) {
      const op = extractMatchTeams(other, "ar");
      if (op && op[0] + "|" + op[1] === key && clauseGoalEvidence(other)) return { ok: false, bad: ["goalless:" + key] };
    }
    for (const scl of srcClauses) {
      const sp = extractMatchTeams(scl, "en") || extractMatchTeams(scl, "ar");
      if (sp && sp[0] + "|" + sp[1] === key && clauseGoalEvidence(scl)) return { ok: false, bad: ["goalless:" + key] };
    }
  }
  return { ok: true };
}

// Current-scores freshness (fix 2026-11-25, Sports post 122114400597518080):
// "تشير النتائج الحالية إلى تقدم برشلونة على صباح بهدف مقابل لا شيء،
// وتعادل سلافيا براغ مع فياريال بدون أهداف" — STALE. At post time
// (20:05 CET) the live scores were Sabah 0–4 Barcelona (goals 31'/51'/
// 55'/60') and Slavia–Villarreal 0–1; the writer presented HT scores
// as "current". A "current results" claim is only as fresh as its
// source: when the body frames scores as current AND the source item
// is older than 15 minutes at post time, the scores cannot be trusted
// as current. Fires ONLY on "النتائج الحالية"/"النتائج حتى الآن" + at
// least one score (a digit pair, or a worded score phrase — the live
// post's scores were worded, not digitised) + pubDate > 15 min old.
// Missing/unparseable pubDate → FAIL (fail-closed, radical fix
// 2026-11-26 audit A H9: a "current results" claim from an undated
// source is unverifiable). Grade C (re-pick, never repair). nowMs is
// an optional post-time override (tests);
// production callers omit it and the gate uses Date.now().
const WORDED_SCORE_RE = /(بهدف مقابل|بهدفين مقابل|بثلاثة أهداف مقابل|بدون أهداف|دون أهداف|تعادل سلبي|التعادل السلبي|بهدف نظيف|بهدفين نظيفين)/;
function checkCurrentScoresFreshness(headline, body, item, nowMs) {
  const text = (headline || "") + " " + (body || "");
  if (!/النتائج الحالية|النتائج حتى الآن/.test(text)) return { ok: true };
  if (scorePairsIn(text).length === 0 && !WORDED_SCORE_RE.test(text)) return { ok: true };
  const pub = Date.parse(item?.pubDate || "");
  if (Number.isNaN(pub)) return { ok: false, bad: ["stale:current-scores-undated"] };
  const now = nowMs || Date.now();
  if (now - pub > 15 * 60 * 1000) return { ok: false, bad: ["stale:current-scores"] };
  return { ok: true };
}

// Headline–body current-situation coverage (fix 2026-11-25, Sports post
// 122114395185518080): the headline promised Garnacho's CURRENT
// situation at Aston Villa; the body was history only (Nov 2023, May
// 2024) — the verified current facts (season-long loan from Chelsea,
// frozen out, 95 min in 7 apps, left out of the UCL squad vs
// Galatasaray 24 Nov) were nowhere in it. When the headline promises
// the present ("الحالية", "وضعيته"), the body must carry at least one
// current-status marker. Matching is token-based (whole word, or the
// word starting with the marker, after ال/prefix stripping) so "تأخر"
// does not match "آخر". Known false-positive risk: a body that states
// the present in words outside the marker list fails and costs one
// re-pick — never a bad post. Grade C (re-pick, never repair).
const CURRENT_STATUS_WORDS = ["حاليا", "الان", "منذ", "اخر", "يلعب", "يجلس", "مستبعد", "مجمد", "يعاني", "يتدرب"];
const CURRENT_STATUS_PHRASES = ["هذا الموسم"];
function checkCurrentSituationCoverage(headline, body) {
  const h = normTemporalAr(headline || "");
  if (!/الحالية|وضعيته/.test(h)) return { ok: true };
  const text = normTemporalAr(body || "");
  if (CURRENT_STATUS_PHRASES.some((p) => text.includes(p))) return { ok: true };
  const words = text.split(/[^\u0600-\u06FF]+/).filter(Boolean).map(stripArPrefix);
  const hit = words.some((w) => CURRENT_STATUS_WORDS.some((m) => w === m || w.startsWith(m)));
  return hit ? { ok: true } : { ok: false, bad: ["headline-body-current"] };
}

// Technical-term grounding (fix 2026-11-25, Sports post 122114354751518080):
// Bellingham's 60' goal was a full VOLLEY (FotMob "stunning 60th-minute
// volley", Al Jazeera "flicked it up and then sliced a stunning volley");
// the post wrote "تسديدة نصف طائرة" (half-volley). Narrow check in the
// fact-check path, same pattern as AR_TYPO_DENY: "نصف طائرة" in the
// output must be grounded in the source ("half-volley"/"half volley"
// or Arabic "نصف طائرة"). A genuine half-volley story passes.
// Grade C (re-pick, never repair) via the fact-check path.
function checkTechnicalTermGrounding(headline, body, item) {
  const out = normTemporalAr((headline || "") + " " + (body || ""));
  if (!out.includes("نصف طائرة")) return { ok: true };
  const src = normTemporalAr((item?.title || "") + "\n" + slotSourceText(item || {})).toLowerCase();
  if (src.includes("half-volley") || src.includes("half volley") || src.includes("halfvolley") || src.includes("نصف طائرة")) return { ok: true };
  return { ok: false, bad: ["term:نصف-طائرة"] };
}

// --- Audit F4+F8 (28 Nov 2026, sports morning audit) -----------------
// F8 — the summariser over-specifies: Atlético's club statement says
// only "muscle injury in his right leg", the post wrote "إصابة في
// الفخذ" (thigh). F4 — the summariser reverses causality AND picks
// the minority minute: Karbalaa STARTED with 7 players (financial
// crisis); the injury cut them 7 -> 6; the post wrote "تقلص إلى 7
// لاعبين نتيجة الإصابات" and "بعد 15 دقيقة" for the 14th minute.
// Root cause, proven by reproduction on main ae1237e (both live
// drafts pass checkSlotFacts AND checkWriterMeaning): (a) no gate
// inspects RELATIONS between grounded facts — 7 and 15 both appear
// in the source (7 = "started with seven", 15 = "Round 15"), so the
// bag-of-numbers check passes a reversed causal claim; (b) the prompt
// rule "mention a number/date/name only if literally in the source"
// covers numbers/dates/names, NOT body parts or causal links; (c)
// "الفخذ" is not a number, so no numeric gate can ever see it.
// The three checks below close exactly those holes. All are pure
// functions; the body-part + minute checks run in checkSlotFacts
// (fact-check path: Grade C ladder, skip News/Haya, skip breaking)
// and the causality check runs in checkWriterMeaning (ladder +
// News/Haya + breaking via checkBreakingText).

// Body-part normalisation for this section: hamza + alef folded,
// ة -> ه, ى -> ي, tashkeel stripped (ص stays ص, so stems below are
// written with ص: "اصاب", not "اساب").
const bpNorm = (s) => String(s || "").replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
// Specific body parts the writer may name ONLY when the source names
// them (Arabic surface stem, English equivalents). DELIBERATELY
// EXCLUDED as too ambiguous: الظهر (also "noon"), القدم (also the
// verb "presented"), الرأس ("رأس الحربة" = the striker, not a head
// injury), الساق/الرجل (generic "leg" — a source "right leg" grounds
// them, so they are not over-specification). A term is checked only
// inside an injury clause (same clause carries إصابة/ألم/كسر/تمزق/
// التواء/جراحة/عملية/علاج/تعاف/غياب) — "ركبة" in a non-injury clause
// is fail-open.
const BODY_PARTS = [
  { key: "thigh", ar: ["فخذ"], en: ["thigh"] },