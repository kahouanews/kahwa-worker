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
  if (!diag.ok) failedAt = "diagnose";
  // 2026-11-23 (posts 122113745997518080 + 122113770801518080):
  // canonicalize names + gender-agreement gate FIRST, so the fact
  // check, the match-dup check and the posted message all see the
  // fixed text. A gender fail is Grade C (re-pick, never repair).
  if (diag.ok) {
    const fin = finalizeSlotText(diag.headline, diag.body, cur);
    if (!fin.gender.ok) {
      log("slot_gender_fail", { ...base, pick: pickNo, bad: fin.gender.bad.join(",").slice(0, 120), ...tag });
      diag = { ...diag, ok: false, reason: "gender-check" };
      failedAt = "gender";
    } else {
      if (fin.fixed.length) log("slot_name_fix", { ...base, pick: pickNo, fixed: fin.fixed.join(","), ...tag });
      diag = { ...diag, headline: fin.headline, body: fin.body };
    }
  }
  if (diag.ok) {
    // 2026-11-24 (Senegal/CAS): restoration-verb + why-context +
    // staleness gates. Grade C (re-pick, never repair) — same
    // doctrine as fact/gender: the repair preserves wording literally.
    const wm = checkWriterMeaning(diag.headline, diag.body, cur);
    if (!wm.ok && wm.reason === "fact-date-unsupported") {
      // 2026-11-29 (audit Pass C N1): unsupported background month —
      // delete the marker deterministically and re-run the gate; the
      // post ships stripped, it is never dropped for this.
      const stripped = stripFactDateUnsupported(diag.headline, diag.body, cur);
      if (stripped) {
        log("fact_date_stripped", { ...base, pick: pickNo, bad: (wm.bad || []).join(",").slice(0, 120), ...tag });
        diag = { ...diag, headline: stripped.headline, body: stripped.body };
      } else {
        log("slot_fact_date_fail", { ...base, pick: pickNo, bad: (wm.bad || []).join(",").slice(0, 120), ...tag });
        diag = { ...diag, ok: false, reason: wm.reason };
        failedAt = "writer";
      }
    } else if (!wm.ok) {
      log(wm.reason === "stale-framing" || wm.reason === "stale-current-scores" ? "slot_stale_fail" : wm.reason === "headline-body-current" ? "slot_current_fail" : wm.reason === "fact-date" ? "slot_fact_date_fail" : "slot_restoration_fail", { ...base, pick: pickNo, bad: wm.bad.join(",").slice(0, 120), ...tag });
      diag = { ...diag, ok: false, reason: wm.reason };
      failedAt = "writer";
    }
  }
  if (diag.ok) {
    // 2026-11-29 (Man City audit): result-claims gate — verify a
    // finished scoreline / form count / manager pairing against the
    // live schedule (ESPN first, FotMob fallback) before the slot
    // is accepted. A fail is Grade C (re-pick, never repair), like
    // every other invented-fact gate. A strippable fail removes the
    // offending clause(s) and re-runs the writer + result gates
    // once on the stripped text (Opus strip-and-rerun).
    rc = await checkResultClaims(env, diag.headline, diag.body, cur, Date.now(), base);
    if (!rc.ok && rc.stripped) {
      log("slot_result_stripped", { ...base, pick: pickNo, reason: rc.reason, stripped: (rc.bad || []).join(",").slice(0, 120), ...tag });
      diag = { ...diag, headline: rc.stripped.headline, body: rc.stripped.body };
      const wm2 = checkWriterMeaning(diag.headline, diag.body, cur);
      if (!wm2.ok) {
        diag = { ...diag, ok: false, reason: wm2.reason };
        failedAt = "writer";
      } else {
        rc = await checkResultClaims(env, diag.headline, diag.body, cur, Date.now(), base);
      }
    }
    if (diag.ok && !rc.ok) {
      log("slot_result_claims_fail", { ...base, pick: pickNo, reason: rc.reason, bad: (rc.bad || []).join(",").slice(0, 120), ...tag });
      diag = { ...diag, ok: false, reason: rc.reason };
      failedAt = "rc";
    }
  }
  if (diag.ok) {
    const fc = checkSlotFacts(diag.headline, diag.body, cur);
    if (!fc.ok) {
      factBad = fc.bad;
      diag = { ...diag, ok: false, reason: "fact-check" };
      failedAt = "facts";
    } else {
      // 2026-11-25 (Gordon live-score incident): verify any score /
      // fixture claim against FotMob live data BEFORE the match-dedup
      // accept. A stale 1-0 presented as "current", or an unfinished
      // match presented as a finished result, is Grade C (re-pick,
      // never repair). Fetch failure fails OPEN (post as-is, logged).
      const live = await checkLiveMatchFacts(env, diag.headline, diag.body, cur, Date.now(), base);
      if (!live.ok) {
        log(live.reason === "fixture-pairing" ? "slot_fixture_fail" : "slot_live_score_fail", { ...base, pick: pickNo, bad: (live.bad || []).join(",").slice(0, 120), ...tag });
        diag = { ...diag, ok: false, reason: live.reason };
        failedAt = "live";
        liveReason = live.reason;
      } else {
        // MATCH-DEDUP post-time check (2026-11-23): the Arabic text's
        // pair. Catches the roundup case (feed item was a multi-match
        // article, so the pick-time check saw no pair) and any
        // pick-time miss. A hit is Grade C -> re-pick below.
        const mk = extractMatchKey(diag.headline + "\n" + diag.body, "ar");
        // F-WAVE F-18 (27 Nov 2026): check the KNOWN item key too.
        // The LLM text can use a team alias extractMatchKey misses
        // (null), so a text-only check let a posted match through
        // while cur.matchKey — stashed at pick time — was never
        // compared against the registry.
        const knownMk = cur.matchKey || null;
        if (knownMk && (matchKeySet.has(knownMk) || rejectedMatchKeys.has(knownMk))) {
          log("slot_match_dup", { ...base, pick: pickNo, key: knownMk, known: true, ...tag });
          rejectedMatchKeys.add(knownMk);
          diag = { ...diag, ok: false, reason: "match-dup" };
          failedAt = "match-dup";
          matchDup = true;
        } else if (mk) {
          acceptedMatchKey = mk;
          if (matchKeySet.has(mk) || rejectedMatchKeys.has(mk)) {
            log("slot_match_dup", { ...base, pick: pickNo, key: mk, ...tag });
            rejectedMatchKeys.add(mk);
            acceptedMatchKey = null;
            diag = { ...diag, ok: false, reason: "match-dup" };
            failedAt = "match-dup";
            matchDup = true;
          }
        }
      }
    }
  }