  // failed and the T+90 sweep retries it automatically.
  // Error 368 stops the walk (global pause, no other leg is tried).
  // Photo hook: postPickedItem forwards picked.image when a feed item
  // carries one (fetchFeed extracts item images since the
  // fix/feed-image-extraction PR; items without an image have no
  // `image` key). Slots refuse a pick with no image (photo gate
  // above), so this is always set for slots. publishViaScheduler
  // tries the photo legs (Voholabs, Shapeless, Hermoso) first when
  // a photo is present (gated by VOHO_TEST_ENABLED +
  // PUBLISHING_ENABLED + DRY_RUN as always).
  // TEXT_ONLY (owner 2026-11-20): when on, NO photo is forwarded at
  // all — publishViaScheduler runs its text-only path (no photo leg
  // is tried with a photo, no upload, no render). This covers slots
  // AND breaking (breaking already bypasses the gates above, but it
  // still forwarded picked.image until now).
  const mediaUrl = isTextOnly(env) ? undefined : (picked.image || undefined);
  const fb = await publishViaScheduler(env, page, category, message, picked.hash, mediaUrl);
  // Haya HC pinger (Hermes T2, radical-2 2026-11-19): ping haya-0800 on the
  // 08:00 Algiers slot only (base.slot === 1; burst calls pass slot:"burst"
  // and are excluded). Best-effort; unreachable while publishing is OFF
  // (dry-run early return), so this changes zero live behaviour today.
  if (page === "haya" && base && base.slot === 1) await hcPingHaya(env, fb.ok, fb.code || fb.reason);
  if (!fb.ok) {
    if (fb.isBlock) {
      await env.KAHWA_STATE.put("kahwa:fb_block", JSON.stringify({ reason: "error 368", until: now + KV_TTL_FB_BLOCK_S * 1000 }), { expirationTtl: KV_TTL_FB_BLOCK_S }).catch(() => {});
      log("fb_block_set", { ...base, code: fb.code });
    }
    if (!isBurstRecord) await env.KAHWA_STATE.put(recordKey, JSON.stringify({ page, status: "failed", leg: "worker", attempts: attempt, story_hash: picked.hash, story_title: picked.title, updated_utc: now }), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});
    log("slot_failed", { ...base, attempts: attempt, code: fb.code || fb.reason, detail: fb.detail });
    return { ok: false, reason: "facebook error " + (fb.code || fb.reason) };
  }
  // F3 (2026-11-21): a leg's acceptance is NOT proof the post is on
  // Facebook — the 13:30 slot (20 Nov) recorded a Voholabs queue id as
  // "done" and no post ever appeared. The Graph leg returns a real
  // Facebook object id: verify it exists RIGHT NOW; if it cannot be
  // verified the slot is a FAILURE, never a done (the sweep retries it,
  // and the story stays out of the seen list so the retry can re-pick
  // it). A scheduler leg (Buffer/Voholabs/...) returns a QUEUE id, so
  // the post is not on Facebook yet by construction: record that
  // honestly (verified:"queued") and let the T+90 sweep confirm it from
  // the Page feed. The stored headline is the message's first line
  // (Arabic) — the sweep matches on it, because the English source
  // title is never in an Arabic post.
  const headline = message.split("\n")[0].replace(/^[^\p{L}\p{N}]+/u, "").trim().slice(0, 80);
  let verified = "queued";
  if (fb.leg === "graph-api") {
    const exists = fb.postId ? await verifyFbPostId(env, category, fb.postId) : false;
    if (!exists) {
      if (!isBurstRecord) await env.KAHWA_STATE.put(recordKey, JSON.stringify({ page, status: "failed", reason: "unverified", leg: "worker", sched_leg: fb.leg, post_id: fb.postId, story_hash: picked.hash, story_title: picked.title, headline, attempts: attempt, updated_utc: now }), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});
      log("slot_failed", { ...base, reason: "graph post id not found on Facebook, not marking done", postId: fb.postId });
      return { ok: false, reason: "unverified" };
    }
    verified = "fb-id";
  }
  seen.add(picked.hash);
  // SHARED STORY-EVENT RECORD (fix 2026-11-26): the posted story
  // joins the per-page event set so no later slot / breaking / burst
  // post on THIS page re-posts it in another outlet's wording.
  // Real posts only (dry-run / failed publish return above); match
  // posts are exempt (the 72 h registry governs them) and the
  // breaking path's recordBreakingEvent mirrors the same record
  // afterwards — recordStoryEvent dedupes on identity/hash, so the
  // second write is a no-op. A failed record put is logged only:
  // the post already happened, and failing the slot then would make
  // the sweep re-post it, which is worse.
  if (!isMatchPost) {
    const recSid = picked.storyIdentity || extractStoryIdentity(picked.title, picked.description);
    const recOk = await recordStoryEvent(env, page, date, { title: picked.title, hash: picked.hash, identity: recSid, firstPostedMs: now });
    if (!recOk) log("story_event_record_fail", { ...base, identity: recSid || null, title: (picked.title || "").slice(0, 80) });
  }
  // MATCH-DEDUP record (2026-11-23): the posted story's team pair
  // joins the 72 h registry so no later slot re-posts the same
  // match. Slot path writes KV now; burst path appends to the
  // caller's in-memory set (batched into one KV write at the end,
  // next to the seen list). Breaking posts record only when they
  // are themselves a match result (matchKey set above); a breaking
  // goal post records nothing and never blocks the later FT post.
  if (matchKey) {
    if (opts.extraMatches) {
      opts.extraMatches.add(matchKey);
    } else {
      const cur = await loadPostedMatches(env, page);
      if (!cur.some((e) => e.m === matchKey)) {
        cur.push({ m: matchKey, ts: now });
        await savePostedMatches(env, page, cur);
      }
    }
  }
  // Slot path: write the seen list immediately (36 posts/day — cheap,
  // and a crash loses nothing). Burst path: batched by the caller.
  if (!opts.batchSeen) {
    await env.KAHWA_STATE.put(seenKey(date), JSON.stringify([...seen]), { expirationTtl: KV_TTL_SEEN_S }).catch(() => {});
  }
  if (!isBurstRecord) await env.KAHWA_STATE.put(recordKey, JSON.stringify({ page, status: "done", leg: "worker", sched_leg: fb.leg, post_id: fb.postId, verified, headline, story_hash: picked.hash, story_title: picked.title, attempts: attempt, corroborated: picked.corroborated, updated_utc: now }), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});
  log("slot_posted", { ...base, postId: fb.postId, schedLeg: fb.leg, llm: !!llmText, corroborated: picked.corroborated });
  return { ok: true, reason: "posted", postId: fb.postId, llm: !!llmText };
}

// ------------------------------------------------------------------
// CAPACITY leg — POST /burst (see the CAPACITY note at the entry
// points). The scheduled rate is 12 slots/day per page (8 via
// CircleCI + 4 Worker-only text extras); this leg is the HEADROOM:
// it can post text far beyond that, up to the daily cap, when the
// owner raises it. Capacity is NOT the schedule — the cap defaults
// to the scheduled rate.
// ------------------------------------------------------------------

// Daily text-post counter per page (KV, plain integer string).
// NOT atomic (KV has no increment): two concurrent bursts can read
// the same value and both post, overshooting the cap by a couple.
// The cap is a guardrail, not a hard limit — overshoot of 1–2 posts
// is accepted and logged; the hard protections are the seen-list
// dedup and the Facebook 368 block flag.
const countKey = (page, date) => `kahwa:count:${page}:${date}`;
const burstKey = (page, date, n) => `burst:${page}:${date}:${n}`;

function dailyTextCap(env) {
  const v = parseInt(env.DAILY_TEXT_CAP_PER_PAGE || "8", 10);
  return Number.isFinite(v) && v >= 0 ? v : 8;
}

function burstMaxPerCall(env) {
  // CPU bound: one post costs ~2–4 ms of the 10 ms cap, so a single
  // invocation can safely do ~2 posts. More per call would 1102.
  // Scale comes from FREQUENCY (more calls), not from bigger calls.
  const v = parseInt(env.BURST_MAX_PER_CALL || "2", 10);
  return Number.isFinite(v) && v >= 1 && v <= 2 ? v : 2;
}

async function getDailyTextCount(env, page, date) {
  const raw = await env.KAHWA_STATE.get(countKey(page, date)).catch(() => null);
  const n = parseInt(raw || "0", 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

// ------------------------------------------------------------------
// DESK posts — POST /desk-post (P12-followup 2026-11-18).
// One staged desk story (newsroom desk_publish.py) becomes one
// Facebook LINK post on the News page: Arabic message + the primary
// official source URL as the link attachment. Desks are a News
// programme only (page is always "news"); the endpoint refuses any
// other page rather than silently posting elsewhere.
// ------------------------------------------------------------------
const deskKey = (idempotencyKey) => `desk:${idempotencyKey}`;
const deskCountKey = (page, date) => `kahwa:desk-count:${page}:${date}`;

function deskMaxPerDay(env) {
  // Default 12: one US edition (3–6 stories) + one CN edition
  // (3–6 stories) can land on the same day (Mon/Wed/Fri). The
  // owner raises it deliberately, with measurement — same rule as
  // DAILY_TEXT_CAP_PER_PAGE.
  const v = parseInt(env.DESK_MAX_PER_DAY || "12", 10);
  return Number.isFinite(v) && v >= 0 ? v : 12;
}

async function getDeskCount(env, page, date) {
  const raw = await env.KAHWA_STATE.get(deskCountKey(page, date)).catch(() => null);
  const n = parseInt(raw || "0", 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function deskLinkHostOk(link) {
  // The link MUST be an official source: desk stories always carry
  // >= 1 official source (desk_publish enforces it), and official
  // desk sources are .gov (US) or .gov.cn (CN), plus the two
  // non-.gov.cn Chinese official hosts (cma.cn, ceic.ac.cn).
  // Anything else — a wire, a blog, a shortener — is refused.
  let host = "";
  try { host = new URL(link).hostname.toLowerCase(); } catch { return false; }