        if (!evalLeg.evalOnly) return Response.json({ ok: false, error: "evalLeg is only for eval-only legs", leg: evalId }, { status: 400 });
        if (evalLeg.kind !== "openai" || !evalLeg.endpoint || !evalLeg.model || !evalLeg.key) {
          return Response.json({ ok: false, error: "eval leg not configured", leg: evalId }, { status: 502 });
        }
        const evalMaxTokens = Math.min(evalLeg.maxTokens || maxTokens, LLM_CHAT_MAX_TOKENS_MAX);
        log("llm_chat_eval", { leg: evalLeg.id, eval: true, maxTokens: evalMaxTokens });
        const evalRes = await callOpenAIChatChain(env, evalLeg, norm, evalMaxTokens, temperature);
        if (!evalRes || !evalRes.ok || !evalRes.text) return Response.json({ ok: false, error: "eval leg failed", leg: evalLeg.id, status: (evalRes && evalRes.status) || 0 }, { status: 502 });
        return Response.json({ ok: true, leg: evalLeg.id, eval: true, text: evalRes.text });
      }
      const res = await callLLMChat(env, norm, { maxTokens, temperature });
      if (!res || !res.text) return Response.json({ ok: false, error: "all legs failed", legs: (res && res.attempts) || [] }, { status: 502 });
      return Response.json({ ok: true, leg: res.leg, text: res.text });
    }
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  },
};

// Radical freshness fix (2026-11-26): new exports in a SEPARATE
// statement placed BEFORE the existing export list (still the
// end-of-file export section) — the existing list is untouched, and
// the two-post fix's change to that list's line stays a clean merge.
export { reorderFreshestTop, checkPublishFreshness, breakingAgeMin, parseRssItems };
// F-WAVE F-7 (27 Nov 2026): test-only export for the breaking-picker
// regression test (test-fwave-f7-f18-2026-11-27.mjs). No runtime behaviour.
export { pickBreakingItem };

// Audit E5+E6 (2026-11-27): news-leg guards — same separate-statement
// convention as the radical fix above, so the existing export list
// stays untouched for rebase.
export { checkAwardNames, checkDuplicatedWords, checkDevelopingStoryFreshness, sameDevelopingStory, checkNamedPersonRequired, checkNameSpelling, checkTopRatedClaim, extractSourceXi, extractDraftXiPlayers, extractSourceRatings, xiNameMatches, hasXiMarker, checkCausalClaims, checkBodyPartGrounding, checkMatchMinute };

// F2 test surface (2026-11-21): named exports for the node test harness
// (test-f2-arabic-ladder.mjs) only. The Worker entrypoint is the default
// export above; these add no runtime behaviour.
export { diagnoseSlotLlm, gradeSlotDiag, parseSlotLlm, validArabicText, arabicRatio, repairLegs, repairSlotLlm, slotLadder, postPickedItem, runSlot, pickFreshItem, searchKeenable, searchSerper, parseSerperDate, searchYoucom, parseYoucomSSE, mapYoucomResults, callLLM, llmLegs, loadBreakers, LLM_SLOT_PROMPT, LLM_SLOT_PROMPT_HAYA, LLM_REPAIR_PROMPT, LLM_SYSTEM_PROMPT_SPORTS, SLOT_LADDER_DEADLINE_MS, scoreSlotItem, hasConcreteFact, fnv1a, guardianArticlePhotoFromHtml, fetchGuardianArticlePhoto, upgradeGuardianPhotos, isGuardianItem, checkSlotFacts, checkRestorationVerbs, checkRestorationContext, checkStaleFraming, checkWriterMeaning, isRestorationStory, isDecisionRestoration, normArTokens, slotSourceText, checkArabicTypos, extractMatchKey, extractMatchTeams, isMatchStory, loadPostedMatches, savePostedMatches, normArKey, normLatin, stripArTeamPrefix, arTeamTokens, canonicalizeArNames, checkGenderAgreement, finalizeSlotText, isWomensStory, AR_NAME_FIXES, extractScorerClaims, applyClaimVerdicts, crosscheckBreakingScorers, tokenOverlap, eventMatchesTitle, readBreakingEvents, readBreakingEventsWindow, recordBreakingEvent, claimBreakingEvent, prevAlgiersDate, breakingLatinTeams, fmFindMatch, fmScorerCounts, fmTeamKey, arNameSkeleton, latinNameSkeleton, scorerNamesMatch, foreignScriptLetters, checkScriptPurity, correctNearMissTeamNames, editDistIsOne, checkNationalTeamCountry, detectSourceCountries, checkWomensQualifier, checkYouthLabel, checkGoallessContradiction, checkPointsDeduction, checkBreakingText, checkLiveMatchFacts, extractScoreClaims, wordedScoreIn, liveGoalsCount, goalCountClaimIn, fmFindMatchEntry, fmHalfTimeScore, checkBareMonths, checkResultDirection, checkEventDate, checkTransferWindow, checkCurrentScoresFreshness, checkCurrentSituationCoverage, checkTechnicalTermGrounding, checkResultHasScore, checkAppointmentRecency, scoreFraming, writerUserMessage, arToLatinTeamMap, isRoundupDraft, extractStoryIdentity, storyClasses, storyEntity, extractStoryTeams, storySubject, latinTeamTokens, storyEventMatches, isLiveStoryEvent, storyEventAgeMs, readStoryEvents, readStoryEventsStrict, readStoryEventsWindow, readStoryEventsWindowStrict, readStoryEventsForPick, recordStoryEvent, claimStoryEvent, storyEventsKey, STORY_EVENT_MAX_AGE_MS, STORY_EVENTS_MAX };

// N1 fact-date gate (PR #91)
export {
  checkFactDate, stripFactDateMarkers, stripFactDateUnsupported,
  clauseKindAr, enDateClaim, enSeasonsIn, bgNounsIn, factDateMarkersIn,
  nameSkeletonLinks, BG_FACT_NOUNS, FACT_DATE_COUNTERS,
};

// Man City result-claims gate (2026-11-29): test-only named exports
// for test-result-claims-2026-11-29.mjs. No runtime behaviour.
export { checkResultClaims, extractFormClaims, extractManagerClaims, stripResultClaims, stripManagerName, espnTeamKey, espnParseEvent, espnFixturesVs, espnLastN, espnFormOf, checkClaimVsFixtures, claimWinner, claimMonthIn, unparsedNumberIn, ESPN_TEAM_IDS, MANAGER_CLUB_VERIFIED, resultFactsBlock, resultRetryEligible };
