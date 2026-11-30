  return host.endsWith(".gov") || host.endsWith(".gov.cn") || host === "cma.cn" || host === "ceic.ac.cn";
}

function deskMessageOk(message) {
  // Guard parity with the slot path (containsBanned) + the
  // Arabic-only rule: a desk message is Arabic prose. The rendered
  // message embeds the official source URL (desk_publish format
  // "... — <url>"), so URLs are stripped BEFORE the Latin check —
  // a Latin word OUTSIDE a URL is still rejected, exactly like the
  // caption guard that blocked the FIFA sweep post (fix32 P1).
  // Returns { ok: true } or { ok: false, error }.
  const text = (message || "").replace(/https?:\/\/\S+/g, " ");
  if (/[A-Za-z]/.test(text)) return { ok: false, error: "message must be Arabic-only (Latin letters outside the source URL are not allowed)" };
  const arabic = (text.match(/[\u0621-\u064A]/g) || []).length;
  if (arabic < 20) return { ok: false, error: "message must contain at least 20 Arabic letters" };
  if (containsBanned(message)) return { ok: false, error: "message tripped content filter" };
  return { ok: true };
}

async function runBurst(env, page, date, planned) {
  // Runs AFTER the /burst response (ctx.waitUntil). Posts up to
  // `planned` fresh text posts for the page, then STOPS at the first
  // failure (backoff — never hammer a failing leg), the first empty
  // pick (no more fresh stories), or a dry-run (nothing to post).
  // Haya is check-only: the burst refuses to post for it, same as
  // runSlot (GLUE.md §1.2).
  //
  // KV WRITE BUDGET (see the CAPACITY note above): free KV allows
  // 1,000 writes/day. Per-post record writes are SKIPPED (KV
  // reduction 2026-11-26, R1 — burst: keys are never read, so the
  // claim/done/failed records were write-only evidence); the dedup
  // that actually works is the batched seen-list + daily counter,
  // written ONCE at the end, merged with concurrent updates
  // (union / max). If a burst invocation dies before the end-writes,
  // its seen hashes are lost and a story may repeat once — accepted:
  // a duplicate is better than a lost day.
  const base = { page, date, attempt: "burst" };
  const live = isLive(env);
  const kill = await checkKillSwitches(env);
  if (!kill.ok) { log("burst_abort", { ...base, reason: kill.reason }); return { posted: 0, reason: kill.reason }; }
  if (page === "haya" && (env.HAYA_POST_ENABLED || "false") !== "true") {
    log("burst_skip", { ...base, reason: "haya-no-publish (check-only)" });
    return { posted: 0, reason: "haya-no-publish" };
  }
  // News stop (owner order 21 Nov 2026 19:37 CET) — mirrors the Haya
  // gate above. NEWS_POST_ENABLED "false" = the Worker never posts
  // for News via /burst. Default "true" so a missing var never
  // blocks News by accident. Flip back to "true" only on the
  // owner's order.
  if (page === "news" && (env.NEWS_POST_ENABLED || "true") !== "true") {
    log("burst_skip", { ...base, reason: "news-no-publish" });
    return { posted: 0, reason: "news-no-publish" };
  }
  const cap = dailyTextCap(env);
  const startCount = await getDailyTextCount(env, page, date);
  const postedHashes = new Set(); // hashes posted by THIS call (not yet in KV)
  const postedMatchKeys = new Set(); // match pairs posted by THIS call (batched like the hashes)
  let posted = 0;
  for (let i = 0; i < planned; i++) {
    // Cap check against the LOCAL count (startCount + posted): the
    // KV counter is written once at the end, so a re-read here would
    // be stale anyway. A concurrent burst can still overshoot the
    // cap by a couple — accepted and logged (same as the counter
    // note above).
    if (startCount + posted >= cap) { log("burst_cap", { ...base, posted, cap }); break; }
    const { picked, allCandidates } = await pickFreshItem(env, page, date, postedHashes, postedMatchKeys);
    if (!picked) { log("burst_empty", { ...base, posted }); break; }
    const seq = startCount + posted + 1;
    const r = await postPickedItem(env, page, date, picked, postedHashes, burstKey(page, date, seq), { ...base, slot: "burst" }, seq, { batchSeen: true, extraMatches: postedMatchKeys, newerItems: allCandidates || [] });
    if (r.reason === "dry-run") { log("burst_dry_run", { ...base, posted }); break; }
    if (r.reason === "match-dup") { log("burst_match_dup", { ...base, posted }); continue; } // same match, next pick — not a failure
    if (!r.ok) { log("burst_stop", { ...base, posted, reason: r.reason }); break; } // backoff: stop at first failure
    if (r.reason === "posted") posted++;
    if (!live) break; // publishing off: postPickedItem dry-ran, stop
  }
  if (posted > 0) {
    // Batched end-writes (see the KV WRITE BUDGET note above):
    // union the seen hashes with whatever KV has now, and take the
    // max of the KV counter and our local count — so a concurrent
    // burst's posts are never lost by our write.
    const cur = await env.KAHWA_STATE.get(seenKey(date)).catch(() => null);
    const merged = new Set(cur ? JSON.parse(cur) : []);
    for (const h of postedHashes) merged.add(h);
    await env.KAHWA_STATE.put(seenKey(date), JSON.stringify([...merged]), { expirationTtl: KV_TTL_SEEN_S }).catch(() => {});
    // MATCH-DEDUP batched end-write (2026-11-23): union this call's
    // posted match pairs with whatever KV has now (one write, next
    // to the seen list — same merge-with-concurrent-updates rule).
    if (postedMatchKeys.size > 0) {
      const curM = await loadPostedMatches(env, page);
      let added = 0;
      for (const k of postedMatchKeys) if (!curM.some((e) => e.m === k)) { curM.push({ m: k, ts: now }); added++; }
      if (added > 0) await savePostedMatches(env, page, curM);
    }
    const fresh = await getDailyTextCount(env, page, date);
    await env.KAHWA_STATE.put(countKey(page, date), String(Math.max(fresh, startCount + posted)), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});
  }
  log("burst_done", { ...base, posted, planned });
  return { posted, reason: posted === planned ? "complete" : "stopped early" };
}

async function runDeskPost(env, page, date, desk, message, link, idemKey, editionDate, storyId) {
  // One desk story -> one Facebook link post. Synchronous (unlike
  // runBurst): the caller is the desks workflow and needs the
  // post_id back to verify the post. Guard order mirrors the slot
  // path: kill switches first, then the cap, then dry-run, then
  // claim-before-post with fail-closed on claim failure. The desk
  // counter is a guardrail like the burst cap (overshoot of 1–2 on
  // a concurrent race is accepted; the hard dedup is the desk: key).
  // Returns { http, body } — the route returns it verbatim.
  const base = { page, date, desk, idempotency_key: idemKey };
  const now = Date.now();
  const recordKey = deskKey(idemKey);

  const kill = await checkKillSwitches(env);
  if (!kill.ok) {
    log("desk_blocked", { ...base, reason: kill.reason });
    return { http: 503, body: { page, date, status: "blocked", reason: kill.reason, idempotency_key: idemKey } };
  }
  // News stop (owner order 21 Nov 2026 19:37 CET): /desk-post is
  // News-only by route validation, so a disabled News flag blocks
  // every desk post. Default "true"; flip back only on the owner's
  // order.
  if (page === "news" && (env.NEWS_POST_ENABLED || "true") !== "true") {
    log("desk_blocked", { ...base, reason: "news-no-publish" });
    return { http: 503, body: { page, date, status: "blocked", reason: "news-no-publish", idempotency_key: idemKey } };
  }
  const cap = deskMaxPerDay(env);
  const count = await getDeskCount(env, page, date);
  if (count >= cap) {
    log("desk_cap", { ...base, cap, posted_today: count });
    return { http: 200, body: { page, date, status: "cap-reached", cap, posted_today: count, idempotency_key: idemKey } };
  }

  const live = isLive(env);
  const record = (status, extra = {}) => ({
    page, date, desk, status, leg: "desk-post",
    edition_date: editionDate || null, story_id: storyId || null,
    updated_utc: now, ...extra,
  });
  if (!live) {
    // Publishing OFF (default) or DRY_RUN: log only, post nothing.
    // Mirror postPickedItem: record dry-run-done so a retry is
    // recognised, but do NOT touch the desk counter — nothing posted.
    await env.KAHWA_STATE.put(recordKey, JSON.stringify(record("dry-run-done")), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});
    log("desk_dry_run", { ...base, cap, posted_today: count });
    return { http: 200, body: { page, date, status: "dry-run", cap, posted_today: count, idempotency_key: idemKey } };
  }

  // Live: claim BEFORE posting (so a concurrent caller sees it),
  // then post, then mark done + bump the counter. If the claim
  // write fails, FAIL CLOSED: post nothing.
  try {
    await env.KAHWA_STATE.put(recordKey, JSON.stringify(record("claimed")), { expirationTtl: KV_TTL_SLOT_S });
  } catch {
    log("desk_abort", { ...base, reason: "KV claim write failed, failing closed" });
    return { http: 502, body: { page, date, status: "failed", reason: "KV claim failed", idempotency_key: idemKey } };
  }
  const category = pageToCategory(page);
  const fb = await postToFacebook(env, category, message, link);
  if (!fb.ok) {
    if (fb.isBlock) {
      await env.KAHWA_STATE.put("kahwa:fb_block", JSON.stringify({ reason: "error 368", until: now + KV_TTL_FB_BLOCK_S * 1000 }), { expirationTtl: KV_TTL_FB_BLOCK_S }).catch(() => {});
      log("fb_block_set", { ...base, code: fb.code });
    }
    await env.KAHWA_STATE.put(recordKey, JSON.stringify(record("failed")), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});
    log("desk_failed", { ...base, code: fb.code || fb.reason, detail: fb.detail });
    return { http: 502, body: { page, date, status: "failed", code: fb.code || fb.reason, detail: fb.detail, idempotency_key: idemKey } };
  }
  await env.KAHWA_STATE.put(recordKey, JSON.stringify(record("done", { post_id: fb.postId })), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});