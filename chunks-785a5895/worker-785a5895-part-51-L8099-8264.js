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
    // draft is created + read back + deleted — nothing public. Each
    // runs at most once per marker TTL (7 days Shapeless, 30 days
    // Hermoso — the Hermoso proof costs 1 of the 5 monthly posts IF
    // the provider counts drafts, so it is monthly at most). Never
    // blocks the slot. Gated on the respective TEST_ENABLED flag.
    if ((env.SHAPELESS_TEST_ENABLED || "false") === "true") {
      await shapelessDryRunProbe(env, page).catch(() => {});
    }
    if ((env.HERMOSO_TEST_ENABLED || "false") === "true") {
      await hermosoDryRunProbe(env, page).catch(() => {});
    }
    return { ok: true, reason: "dry-run", message, llm: !!llmText };
  }

  // Publish-time freshness re-check (radical fix 2026-11-26, audit
  // A H7 / C H1): runs AFTER the dry-run early return above, for
  // both slot and breaking paths (opts.breakingRewrite selects the
  // limit). On fail: no KV claim is written, so the T+90 sweep
  // retries the slot with a fresh pick instead of publishing stale.
  const pf = checkPublishFreshness(picked, !!opts.breakingRewrite, Date.now(), newerItems || []);
  if (!pf.ok) {
    log("slot_publish_stale", { ...base, ageMin: pf.ageMin === undefined ? null : Math.round(pf.ageMin * 10) / 10, limitMin: opts.breakingRewrite ? 30 : 240 });
    return { ok: false, reason: "publish-stale" };
  }

  // SHARED STORY-EVENT DEDUPE, post-time backstop (fix 2026-11-26,
  // FIFA 26 Nov): the pick-time check can be stale — a breaking post
  // may have landed between pick and publish, and the ladder re-pick
  // never re-checks — so re-read the shared set now, fresh. FAIL
  // CLOSED on a store error (hold, do not post blindly). The
  // caller's own breaking claim (same hash) is ignored — it is this
  // post's 5-min hold, not another post. MATCH POSTS ARE EXEMPT
  // (matchKey from the posted text, or a team-pair key in the
  // source): the 72 h match registry governs them, untouched.
  const isMatchPost = !!matchKey
    || !!extractMatchKey(picked.title + " " + (picked.description || ""), "en")
    || !!extractMatchKey(picked.title + " " + (picked.description || ""), "ar");
  if (!isMatchPost) {
    let postStoryEvents;
    try {
      postStoryEvents = await readStoryEventsForPick(env, page, date, Date.now());
    } catch {
      log("slot_abort", { ...base, reason: "story-events read failed, failing closed" });
      return { ok: false, reason: "story-events-unavailable" };
    }
    const postSid = picked.storyIdentity || extractStoryIdentity(picked.title, picked.description);
    if (storyEventMatches(postSid, picked.title, postStoryEvents, Date.now(), picked.hash)) {
      log("slot_story_dup", { ...base, identity: postSid || null, title: (picked.title || "").slice(0, 80) });
      return { ok: false, reason: "story-dup" };
    }
  }

  // Live: claim BEFORE posting (so a concurrent leg sees it),
  // then post, then mark done + record the story as seen.
  // If the claim write fails, FAIL CLOSED: post nothing.
  const claim = { page, status: "claimed", leg: "worker", story_hash: picked.hash, story_title: picked.title, attempts: attempt, updated_utc: now };
  // R1: burst keys skip the claim (nothing reads it); slot:/brk: keys
  // keep claim-before-post with fail-closed on write failure.
  if (!isBurstRecord) {
    try {
      await env.KAHWA_STATE.put(recordKey, JSON.stringify(claim), { expirationTtl: KV_TTL_SLOT_S });
    } catch {
      log("slot_abort", { ...base, reason: "KV claim write failed, failing closed" });
      return { ok: false, reason: "KV claim failed" };
    }
  }
  // Publish via the ordered scheduler chain (rank 0 = Graph API
  // direct — identical to the old direct call when it works; on
  // failure the dispatcher walks Buffer → Voholabs (gated) →
  // Activepieces → Make → Status200 → Ampli → Zapier → Metricool
  // (manual) → manual). Ranks 8–9 have no call shape — they are the
  // human last resort if all automated legs fail; the slot is marked