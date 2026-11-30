    log("slot_failed", { ...base, reason: "no concrete fact in source, skipped" });
    return { ok: false, reason: "no concrete fact" };
  }
  // Text: LLM first. Slots use the slot prompt (Arabic headline +
  // body); Haya (tech) slots use the Arabic-first Haya variant
  // (LLM_SLOT_PROMPT_HAYA — English technical term in parentheses only
  // when it has no clean Arabic equivalent); breaking keeps its own
  // rewrite path. The slot prompt is passed via opts so the breaking
  // caller is untouched.
  // F2 ladder (2026-11-21, SPORTS ONLY): the graded gate + re-pick +
  // one repair pass lives in slotLadder; News/Haya and breaking keep
  // the single callLLM + binary gate below, unchanged.
  let llmText;
  let message;
  if (!opts.breakingRewrite && category === "sports") {
    const lad = await slotLadder(env, page, date, picked, seen, base, attempt, opts.extraMatches || new Set(), opts.newerItems || []);
    if (!lad.ok) {
      // F2 §2e(ii): a terminal gate failure leaves a VISIBLE KV record
      // (the 14:30 slot left none) so runSlot's "failed twice" cap
      // engages and the T+90 sweep retries from a real state.
      if (!isBurstRecord) await env.KAHWA_STATE.put(recordKey, JSON.stringify({ page, status: "failed", reason: "arabic gate", attempts: attempt, grade: lad.grade, bestRatio: lad.bestRatio, leg: lad.leg, story_hash: lad.story.hash, story_title: lad.story.title, updated_utc: now }), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});
      log("slot_failed", { ...base, reason: "arabic gate: no usable Arabic headline+body, skipped", grade: lad.grade, bestRatio: lad.bestRatio, leg: lad.leg });
      return { ok: false, reason: "arabic gate" };
    }
    // The ladder may have re-picked: the WINNING pick + seen set drive
    // the photo gates, the seen write and the done record below.
    picked = lad.picked; seen = lad.seen;
    if (lad.newerItems && lad.newerItems.length) newerItems = lad.newerItems;
    llmText = lad.llmText;
    message = lad.message;
    matchKey = lad.matchKey || null;
  } else {
    llmText = await callLLM(env, picked, opts.breakingRewrite ? opts : { ...opts, systemPrompt: category === "tech" ? LLM_SLOT_PROMPT_HAYA : LLM_SLOT_PROMPT, arabicOnly: true });
    // BREAKING + ORIGINALITY (owner 19 Nov, FATEFUL — Facebook "Limited
    // Originality of Content"): a breaking post is LLM-only and must be
    // a real rewrite. No draft, or a draft too close to the source, means
    // NO post — the template fallback would copy the source's words and
    // risk the page's monetization. Slots are unaffected (no flag).
    if (opts.breakingRewrite) {
      if (!llmText) {
        log("slot_failed", { ...base, reason: "breaking rewrite unavailable, skipped (originality)" });
        return { ok: false, reason: "no rewrite" };
      }
      const t = isTransformed(llmText, picked.title + " " + (picked.description || ""));
      if (!t.ok) {
        log("slot_failed", { ...base, reason: "draft too close to source", jaccard: t.jaccard, maxRun: t.maxRun });
        return { ok: false, reason: "draft too close to source" };
      }
    }
    // Breaking posts carry no source title as a headline: the rewrite IS
    // the whole post. Slots use the parsed Arabic headline + body — and
    // a slot whose LLM reply fails the Arabic gate (or has no LLM at
    // all) posts NOTHING: the template fallback would put the English
    // feed text on the page (the 2026-11-20 disaster). A missed slot
    // is better than a bad post; the T+90 sweep retries the next slot.
    if (opts.breakingRewrite) {
      // 2026-11-23: canonicalize names in breaking text too (exact
      // rewrite, zero risk). No gender gate here: breaking is urgent
      // and exempt from slot gates, like the match-dup check.
      let body = canonicalizeArNames(llmText || templateText(picked)).text;
      // 2026-11-24 (morning-audit follow-up, Vinberg "scored twice"):
      // verify scorer-count claims against FotMob before posting.
      // crosscheckBreakingScorers never throws; a skip means the
      // scorer claim could not be verified and nothing postable
      // remains, so the post is skipped (a missed post beats a
      // false scorer count).
      const checked = await crosscheckBreakingScorers(env, body, picked, base);
      if (checked.action === "skip" || !checked.text) {
        log("slot_failed", { ...base, reason: "scorer claim unverified, nothing left to post" });
        return { ok: false, reason: "scorer-unverified" };
      }
      body = checked.text;
      // 2026-11-25 (morning audit): breaking posts now run the
      // writer-meaning gates (checkBreakingText) — three live breaking
      // posts shipped ladder-catchable errors. A fail skips the post,
      // exactly like the scorer crosscheck above.
      const bt = checkBreakingText(body, picked);
      if (!bt.ok) {
        log("slot_failed", { ...base, reason: "breaking text failed: " + bt.reason, bad: (bt.bad || []).join(",").slice(0, 120) });
        return { ok: false, reason: bt.reason };
      }
      if (bt.body) body = bt.body; // 2026-11-29 (Pass C N1): breaking text shipped stripped of an unsourced month marker
      // 2026-11-26 (Lille post): the breaking path never ran the
      // FotMob live-score gate, so a scoreless result would post.
      // Pure check, no fetch (breaking stays urgent): a result post
      // must carry a score. A fail skips the post.
      const rs = checkResultHasScore("", body);
      if (!rs.ok) {
        log("slot_failed", { ...base, reason: "breaking result without a score", bad: (rs.bad || []).join(",").slice(0, 120) });
        return { ok: false, reason: "result-no-score" };
      }
      message = buildBreakingMessage(category, body, picked.sourceName);
      // 2026-11-26 (radical freshness fix, audit B H4): breaking ran
      // scorer-counts + checkBreakingText only — an invented number /
      // date / score, or a wrong live score, shipped unchecked. Run
      // the full fact check and the FotMob live-score gate here, same
      // log mapping as the News/Haya path. Placed AFTER the message
      // build (order preserved: checkBreakingText first, then these);
      // the two-post fix inserts checkResultHasScore immediately
      // BEFORE the message line — a different anchor, so the rebase
      // is mechanical. A fail returns before the message is used.
      const bfc = checkSlotFacts("", body, picked);
      if (!bfc.ok) {
        log("slot_fact_fail", { ...base, bad: (bfc.bad || []).join(",").slice(0, 120) });
        return { ok: false, reason: "fact check" };
      }
      const blive = await checkLiveMatchFacts(env, "", body, picked, Date.now(), base);
      if (!blive.ok) {
        log(blive.reason === "fixture-pairing" ? "slot_fixture_fail" : "slot_live_score_fail", { ...base, bad: (blive.bad || []).join(",").slice(0, 120) });
        return { ok: false, reason: blive.reason };
      }
      // MATCH-DEDUP write-only (2026-11-23): a breaking post is exempt
      // from the CHECK (urgency), but when it IS a match result it
      // records its pair so a later slot cannot re-post the same
      // result. A breaking goal/lineup post has no result markers, so
      // it records nothing and never blocks the later FT post.
      matchKey = extractMatchKey(body, "ar") || extractMatchKey(body, "en");
    } else {
      let parsed = parseSlotLlm(llmText, { strictFiller: category === "sports" });
      if (!parsed) {
        log("slot_failed", { ...base, reason: "arabic gate: no usable Arabic headline+body, skipped" });
        return { ok: false, reason: "arabic gate" };
      }
      // 2026-11-23 (posts 122113745997518080 + 122113770801518080):
      // same name-canonicalization + gender gate as the Sports ladder,
      // for the single-call path (News/Haya). A gender fail skips the
      // slot (a missed slot is better than a bad post; the T+90 sweep
      // retries). The fixed text drives the fact check below.
      const fin = finalizeSlotText(parsed.headline, parsed.body, picked);
      if (!fin.gender.ok) {
        log("slot_gender_fail", { ...base, bad: fin.gender.bad.join(",").slice(0, 120) });
        return { ok: false, reason: "gender-check" };
      }
      if (fin.fixed.length) log("slot_name_fix", { ...base, fixed: fin.fixed.join(",") });
      parsed = { headline: fin.headline, body: fin.body };
      // 2026-11-23 (sports audit): same invented-fact class as Sports —
      // the Arabic gate never checked the numbers/dates against the
      // source. A fail skips the slot (a missed slot is better than a
      // bad post; the T+90 sweep retries). Breaking posts keep their
      // own path above and are untouched.
      const fc = checkSlotFacts(parsed.headline, parsed.body, picked);
      if (!fc.ok) {
        log("slot_fact_fail", { ...base, bad: fc.bad.join(",").slice(0, 120) });
        return { ok: false, reason: "fact check" };
      }
      // 2026-11-26 (radical freshness fix, audit B H3): the News/Haya
      // single-call path never ran the writer-meaning bundle — a
      // reversed restoration verb, future-framed finished final, bare
      // "المنتخب الوطني", missing women's qualifier, stale goalless
      // line, stale "current" scores, or history-only body under a
      // present headline all passed here while the Sports ladder
      // rejected them. Same call + log mapping as the ladder (~L3823).
      const wm = checkWriterMeaning(parsed.headline, parsed.body, picked);
      if (!wm.ok && wm.reason === "fact-date-unsupported") {
        // 2026-11-29 (audit Pass C N1): same deterministic strip on the
        // News/Haya single-call path — the post ships stripped.
        const stripped = stripFactDateUnsupported(parsed.headline, parsed.body, picked);
        if (stripped) {
          log("fact_date_stripped", { ...base, bad: (wm.bad || []).join(",").slice(0, 120) });