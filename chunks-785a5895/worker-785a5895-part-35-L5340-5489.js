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
// 24 Nov); (3) fanar rank 2, only if FANAR_TEST_ENABLED=true;
// (4) gemini-flashlite rank 0,
// last resort. NEVER workers-ai (gpt-oss-120b) for Arabic — standing
// rule — excluded by construction: it is not in this list.
const SLOT_REPAIR_LEG_IDS = ["workers-ai-qwen", "iteracompute", "fanar", "gemini-flashlite"];
function repairLegs(env, overrides) {
  const all = llmLegs(env, overrides);
  return SLOT_REPAIR_LEG_IDS.map((id) => all.find((l) => l.id === id)).filter(Boolean);
}

// One repair attempt: walk the Arabic-strong legs in order until one
// returns usable text, and return {text, leg} or null. Uses the existing
// PLAIN-TEXT leg callers (callWorkersAI / callOpenAIChat / callGemini) —
// NOT callLLM, which would re-walk the whole chain including
// gpt-oss-120b. NOTE on the design text: it names callWorkersAIRaw /
// callGeminiRaw, but callGeminiRaw forces responseMimeType
// application/json — wrong for a plain-text headline+body repair — so
// the plain-text callers are used instead. Breakers are NOT touched
// here: the main walk already records quality failures (§2e(i)); a
// repair miss just falls through to re-pick.
async function repairSlotLlm(env, picked, draftText) {
  const overrides = await loadModelOverrides(env);
  const breakers = await loadBreakers(env);
  const legs = repairLegs(env, overrides);
  const item = { title: picked.title, description: draftText, sourceName: picked.sourceName };
  for (const leg of legs) {
    if (leg.testFlag && (env[leg.testFlag] || "false") !== "true") { log("llm_repair_skip", { leg: leg.id, reason: "test-first flag off" }); continue; }
    if (leg.kind === "none") { log("llm_repair_skip", { leg: leg.id, reason: "no call shape" }); continue; }
    if (leg.kind === "workers-ai") {
      if (!env.AI) { log("llm_repair_skip", { leg: leg.id, reason: "no AI binding" }); continue; }
    } else if (!leg.key) { log("llm_repair_skip", { leg: leg.id, reason: "no key secret configured" }); continue; }
    const br = breakers[leg.id];
    if (br && br.openUntil > Date.now()) { log("llm_repair_skip", { leg: leg.id, reason: "breaker OPEN" }); continue; }
    let res;
    try {
      if (leg.kind === "openai") res = await callOpenAIChat(env, leg.endpoint, leg.key, leg.model, item, leg.reasoning, LLM_REPAIR_PROMPT);
      else if (leg.kind === "gemini") res = await callGemini(env, leg.key, leg.model, item, LLM_REPAIR_PROMPT);
      else if (leg.kind === "workers-ai") res = await callWorkersAI(env, leg.model, item, leg.models, LLM_REPAIR_PROMPT);
      else continue;
    } catch { res = { ok: false, status: 0 }; }
    if (res.ok) { log("llm_repair_ok", { leg: leg.id }); return { text: res.text, leg: leg.id }; }
    log("llm_repair_fail", { leg: leg.id, status: res.status || 0 });
  }
  return null;
}

// F2 ladder (SPORTS ONLY): graded gate + re-pick + one repair pass.
// Up to 3 picks (1 + 2 re-picks), 1 repair call per pick, max 2 repairs
// per slot, 60 s whole-slot deadline from ladder start. A failed pick's
// hash goes into the per-attempt exclusion set (NOT the daily seen list
// — it never posted and stays eligible later). Every re-pick still
// passes the scorer (>= 25), facts, age and photo gates inside
// pickFreshItem. Returns {ok:true, picked, seen, message, llmText} or
// {ok:false, reason:"arabic gate", grade, bestRatio, leg, story} where
// story is the last pick tried (for the §2e(ii) failed record).
// Man City gate v2 (2026-11-29, trio TQ1–TQ5): retry-with-facts.
// When a slot draft fails checkResultClaims AND stripping leaves
// nothing (or the post-strip re-run still fails), the ladder spends
// its ONE per-slot retry (TQ2: shared by all picks and both legs)
// on a fresh callLLM draft with the verified ESPN facts injected
// into the slot prompt. The retry draft runs the FULL gate chain as
// a fresh pick (TQ4); if it fails any gate, the pick is done —
// Grade C, re-pick or missed slot — never a second retry, never a
// repair of the retry draft. Eligibility (TQ1/TQ3): the reason must
// be a mismatch/manager/unparsed claim AND facts must be non-null;
// facts:null is the single check — unresolved/nodata never retry
// because there is nothing true to inject.
const RESULT_RETRY_REASONS = new Set(["result_inverted", "result_score_mismatch", "result_month_mismatch", "form_count_mismatch", "manager_unverified", "unparsed_result_claim"]);
function resultRetryEligible(rc) {
  return !!rc && rc.facts != null && RESULT_RETRY_REASONS.has(rc.reason);
}
const AR_MONTH_NAMES = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
function arDateStr(dateMs) {
  const d = new Date(dateMs);
  if (Number.isNaN(d.getTime())) return "";
  return d.getUTCDate() + " " + AR_MONTH_NAMES[d.getUTCMonth()] + " " + d.getUTCFullYear();
}
function arCount(n, one, two, many) {
  if (n === 0) return "بلا " + many;
  if (n === 1) return one;
  if (n === 2) return two;
  return n + " " + many;
}
// The facts block injected into the slot prompt on a retry: the
// verified truth only, plus one instruction line. The facts object
// carries the machine fields (TQ1); this block is the Arabic text
// the model reads. Nothing is invented: a missing field is omitted,
// never guessed.
function resultFactsBlock(facts) {
  if (!facts) return "";
  const src = facts.source === "fotmob" ? "فوت موب" : facts.source === "verified-table" ? "القائمة الموثقة" : "ESPN";
  const tail = "استخدم هذه الحقائق لتصحيح الخبر، ولا تذكر أي رقم أو تاريخ غير موجود في الخبر أو في هذه الحقائق.";
  if (facts.kind === "score") {
    const win = facts.winner, lose = win === facts.team ? facts.opponent : facts.team;
    const wg = win === facts.team ? facts.score_for : facts.score_against;
    const lg = win === facts.team ? facts.score_against : facts.score_for;
    const dateTxt = facts.fixture_date ? " في " + arDateStr(new Date(facts.fixture_date + "T12:00:00Z").getTime()) : "";
    const line = win === "draw"
      ? "تعادل " + facts.team + " و" + facts.opponent + " بنتيجة " + facts.score_for + "-" + facts.score_against + dateTxt
      : "فاز " + win + " على " + lose + " بنتيجة " + wg + "-" + lg + dateTxt;
    return "الحقائق المؤكدة من " + src + ": " + line + ". " + tail;
  }
  if (facts.kind === "form") {
    return "الحقائق المؤكدة من " + src + ": " + facts.team + " في آخر " + facts.window + " مباريات: " +
      arCount(facts.wins, "انتصار واحد", "انتصاران", "انتصارات") + "، " +
      arCount(facts.draws, "تعادل واحد", "تعادلان", "تعادلات") + "، " +
      arCount(facts.losses, "هزيمة واحدة", "هزيمتان", "هزائم") + ". " + tail;
  }
  if (facts.kind === "manager") {
    return "الحقائق المؤكدة من " + src + ": " + facts.manager + " هو مدرب " + facts.team + "، وليس مدرب " + facts.claimed_team + ". " + tail;
  }
  return "";
}

// Man City gate v2 (2026-11-29): the FULL per-draft gate chain
// as one function, shared by the main leg, the repair leg and the
// retry draft — diagnose -> gender/canonicalize -> writer-meaning
// -> result-claims (+strip) -> slot-facts -> live-score ->
// match-dedup. Moved verbatim out of slotLadder so a retry draft
// runs the identical chain as a fresh pick (TQ4) instead of a
// second copy that could drift. matchState carries the shared
// registry ({matchKeySet, rejectedMatchKeys}); repaired marks
// repaired-draft log rows. Returns {ok:true, headline, body,
// matchKey, headlineRatio, bodyRatio} on accept, or {ok:false,
// reason, rc, failedAt, matchDup, liveReason, factBad, headline,
// body, headlineRatio, bodyRatio} — rc is the last
// checkResultClaims result (the retry hook reads its facts);
// failedAt is one of "diagnose"|"gender"|"writer"|"rc"|"facts"|
// "live"|"match-dup". The slot_fact_fail log is NOT emitted here:
// the main leg logs it inline (v1 shape) and the repair leg logs
// it in its bookkeeping — the helper returns factBad for the
// caller to log, so it is never double-logged.
async function runSlotPickChain(env, cur, base, pickNo, text, repaired, matchState) {
  const { matchKeySet, rejectedMatchKeys } = matchState;
  const tag = repaired ? { repaired: true } : {};
  let acceptedMatchKey = null;
  let rc = null, failedAt = null, matchDup = false, liveReason = "", factBad = null;
  let diag = diagnoseSlotLlm(text, { strictFiller: true });