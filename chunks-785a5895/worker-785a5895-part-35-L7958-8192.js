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
          parsed = { headline: stripped.headline, body: stripped.body };
        } else {
          log("slot_fact_date_fail", { ...base, bad: (wm.bad || []).join(",").slice(0, 120) });
          return { ok: false, reason: wm.reason };
        }
      } else if (!wm.ok) {
        log(wm.reason === "stale-framing" || wm.reason === "stale-current-scores" ? "slot_stale_fail" : wm.reason === "headline-body-current" ? "slot_current_fail" : wm.reason === "fact-date" ? "slot_fact_date_fail" : "slot_restoration_fail", { ...base, bad: (wm.bad || []).join(",").slice(0, 120) });
        return { ok: false, reason: wm.reason };
      }
      // MATCH-DEDUP post-time (2026-11-23): the same backstop as the
      // Sports ladder, for the single-call path (News/Haya). A hit
      // leaves the slot empty (no post, no hash recorded) — the T+90
      // sweep retries the next slot. The dup pick's hash joins the
      // in-memory seen set so a burst caller never re-picks it in
      // the same call (the slot path discards the set on return).
      const mk = extractMatchKey(parsed.headline + "\n" + parsed.body, "ar");
      // F-WAVE F-18 (27 Nov 2026): check the KNOWN item key too —
      // picked.matchKey was stashed at pick time, but a text alias
      // the extractor misses skipped this check entirely.
      const knownMk = picked.matchKey || null;
      if (mk || knownMk) {
        const reg = await loadPostedMatches(env, page);
        const dupKey = (knownMk && reg.some((e) => e.m === knownMk))
          ? knownMk
          : (mk && reg.some((e) => e.m === mk)) ? mk : null;
        if (dupKey) {
          log("slot_match_dup", { ...base, key: dupKey });
          seen.add(picked.hash);
          return { ok: false, reason: "match-dup" };
        }
      }
      // 2026-11-25 (Gordon live-score incident): same live-score /
      // result-finality gate as the Sports ladder, for the News/Haya
      // single-call path (otherwise the fix stays Sports-only — the
      // same coverage gap PR #74 already has). Grade C: skip the slot.
      const live = await checkLiveMatchFacts(env, parsed.headline, parsed.body, picked, Date.now(), base);
      if (!live.ok) {
        log(live.reason === "fixture-pairing" ? "slot_fixture_fail" : "slot_live_score_fail", { ...base, bad: (live.bad || []).join(",").slice(0, 120) });
        return { ok: false, reason: live.reason };
      }
      matchKey = mk || picked.matchKey || null;
      message = buildMessage(category, parsed.headline, parsed.body, picked.sourceName);
    }
  }
  if ((opts.bannedCheck || containsBanned)(message)) {
    // Defence in depth: even a filtered item + LLM text is re-checked.
    if (!isBurstRecord) await env.KAHWA_STATE.put(recordKey, JSON.stringify({ page, status: "failed", leg: "worker", attempts: attempt, updated_utc: now }), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});
    log("slot_failed", { ...base, reason: "built message tripped content filter" });
    return { ok: false, reason: "content filter" };
  }

  // Photo-required (fix 2026-11-20, slots only): a slot post without
  // a photo is refused — text-only scheduled posts are the disaster
  // of 2026-11-20. The feed must carry an image (BBC Football:
  // media:thumbnail, Guardian: media:content); an imageless pick is
  // skipped, not posted as text. Breaking posts are exempt (urgency
  // outweighs the photo rule there — separate decision if wanted).
  // TEXT_ONLY (owner 2026-11-20): when on, this gate is bypassed —
  // the slot posts text-only until Meta answers the photo question.
  if (!opts.breakingRewrite && !isTextOnly(env) && !picked.image) {
    log("slot_failed", { ...base, reason: "no photo — text-only refused" });
    return { ok: false, reason: "no photo" };
  }
  // Photo-size gate (fix 2026-11-20, slot-quality; F1 fix 2026-11-21
  // — now all slots, Momo's order 11:50 CET): a slot photo must be
  // at least 800x450 — the ghost post attached a 240x135 thumbnail
  // full-size ("blurry photo"). No dimension metadata means the gate
  // fails (BBC + Guardian + France24 + Ars always carry dimensions,
  // directly or in the URL). Breaking posts are exempt (urgency
  // outweighs the photo rule there — separate decision if wanted).
  // The presence-only gate above still runs first for every page.
  if (!opts.breakingRewrite && !isTextOnly(env) && !(picked.imageWidth >= 800 && picked.imageHeight >= 450)) {
    log("slot_failed", { ...base, reason: "no photo — image too small", imageWidth: picked.imageWidth, imageHeight: picked.imageHeight });
    return { ok: false, reason: "image too small" };
  }

  // Kill switch: publishing OFF (default) or DRY_RUN -> log only.
  const publishing = (env.PUBLISHING_ENABLED || "false") === "true";
  const dryRun = (env.DRY_RUN || "true") === "true";
  if (!publishing || dryRun) {
    // Deliberately do NOT write a claim or a seen-hash in dry-run:
    // nothing was posted, so the real run must still be able to
    // pick this story.
    if (!isBurstRecord) await env.KAHWA_STATE.put(recordKey, JSON.stringify({ page, status: "dry-run-done", leg: "worker", attempts: attempt, story_hash: picked.hash, updated_utc: now }), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});
    log("dry_run_post", { ...base, pageIdVar: meta.pageIdVar, corroborated: picked.corroborated, llm: !!llmText, message });
    // Dry-run photo probe (Voholabs leg proof): a dry-run slot that picks
    // an item WITH an image exercises the real callVoholabs once
    // (far-future schedule, post deleted immediately) so the leg is
    // proven without publishing anything. Runs at most once per 7 days
    // (KV marker); never blocks the slot; the image URL is never logged.
    if (!isTextOnly(env) && picked.image && (env.VOHO_TEST_ENABLED || "false") === "true") {
      await vohoDryRunPhotoProbe(env, page, picked.image).catch(() => {});
    }
    // Dry-run leg proofs (Shapeless/Hermoso): a far-future 2027 post/