    // slot done and re-create NOTHING — already-queued or
    // already-published posts are NEVER moved (double-post risk).
    const state = await readSlotState(env, page, date, slot);
    // F3 (2026-11-21): match the stored Arabic HEADLINE (the message's
    // first line), not the English source title — an Arabic post never
    // contains the English title, so the old check always missed and the
    // sweep re-posted. Legacy records without a headline fall back to
    // the title (same behaviour as before for those).
    if (state?.story_hash && (state?.headline || state?.story_title)) {
      const category = pageToCategory(page);
      if (await pageFeedHasStory(env, category, state.headline || state.story_title)) {
        // F3: the post IS on the Page — the record is now verified, so
        // a later sweep trusts it and never re-checks this slot.
        await env.KAHWA_STATE.put(slotKey(page, date, slot), JSON.stringify({ ...state, status: "done", leg: "sweep-verified", verified: "fb-id", updated_utc: Date.now() }), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});
        log("sweep_found_on_page", { date, slot, page });
        continue;
      }
    }
    // F3 (2026-11-21): a "done"-but-unverified record must not block the
    // backup — runSlot refuses to re-run a "done" slot ("already done").
    // The post is confirmed missing from the Page (the feed check above
    // just missed), so downgrade the record to failed/unverified FIRST;
    // the re-fire / backup then re-runs the slot. Verified ("fb-id")
    // records never reach here: the sweep never selects them.
    if (state?.status === "done" && state?.verified !== "fb-id") {
      await env.KAHWA_STATE.put(slotKey(page, date, slot), JSON.stringify({ ...state, status: "failed", reason: "unverified", updated_utc: Date.now() }), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});
      log("sweep_unverified_downgrade", { date, slot, page, postId: state.post_id || null });
    }
    // Worker-only extra slots (9-12) have no CircleCI slot: re-firing
    // would burn a pipeline run on a slot the engine does not know.
    // Go straight to the Worker backup for them.
    const refired = slot <= CIRCLECI_SLOT_COUNT ? await reFireCircleCI(env, date, slot, page) : false;
    if (refired) continue;
    // No per-page skip here: runSlot step 3b (HAYA_POST_ENABLED) is
    // the single gate for Haya — "false" skips with no record,
    // "true" runs the backup like any page.
    await runSlot(env, page, slot, "sweep", date);
  }
}


// ------------------------------------------------------------------
// BREAKING SPORTS ROBOT (2026-11-19, owner order: beat the big
// channels on sports breaking news). SPORTS ONLY — no news/tech.
// The goalbot already covers live match events (goals, standings,
// rankings); this covers everything AROUND the matches: transfers,
// injuries, line-ups, results, tournaments (AFCON), club news.
//
// How it wins (honest): it does NOT beat Reuters/AP on the wire.
// It wins by (1) polling every 5 min instead of the hourly slots,
// (2) drafting in Arabic the moment a story appears on a fast feed,
// while the Arabic desks of the big channels still translate, and
// (3) using Google News RSS as the backbone — GN surfaced a story
// 0-1 min after publication in the 19 Nov probe, while the native
// sports RSS feeds (BBC Sport, Guardian) timed out from the VM.
// Where it cannot win: stories that break ONLY on X, or on a wire
// the robot cannot poll free (Reuters/AP), or on Al Jazeera Arabic
// native (times out from the VM; covered only via GN).
//
// v2 (2026-11-19, owner upgrade): (1) IMPORTANCE — only important
// news posts (scoreBreakingItem, threshold 50, wire-style urgency
// ladder); (2) SOURCES — the feed list now mirrors what the big
// channels use (wires via GN site: mirrors, broadcast native RSS,
// Arabic outlets, FotMob league timelines), all measured live on
// 19 Nov (probe-result-2.json); (3) STYLE + ORIGINALITY — every
// draft is a real rewrite in Kahwa's voice with added context, and
// the worker ENFORCES transformation (isTransformed) so Facebook
// can never call the post unoriginal content (owner rule, FATEFUL,
// 19 Nov — monetization eligibility).
//
// Cadence: wrangler cron "*/5 * * * *" (Cloudflare free allows
// 1-min crons). Detection latency = poll interval (avg 2.5 min,
// max 5) + feed fetch (~1-8 s, 4 feeds in parallel) + LLM draft
// (~2-10 s) + publish leg (~1-5 s). Feed rotation: the Google News
// backbone is polled every tick; slots A + B rotate one feed per
// tick (each every 15 min); FotMob rotates one league per tick
// (each every 30 min).
// Caps: at most BREAKING_MAX_PER_DAY ordinary breaking posts/day
// (10, owner 19 Nov 2026 — was 5). NO day window: the robot runs
// around the clock (owner 19 Nov 2026 — night stories count
// too). Kill switch: BREAKING_ENABLED="true" (plain var,
// default false) AND the master publishing switch
// (PUBLISHING_ENABLED + DRY_RUN).
// Budget (cap-exhaustion fix, owner 19 Nov 2026): the day is split
// into four 6-hour UTC blocks (00-06, 06-12, 12-18, 18-24) with
// WEIGHTED ordinary slots (owner 19 Nov 2026 — most breaking news
// happens in the day, the night is quiet): deep night 1, morning
// 3, afternoon 3, evening 2 (BREAKING_BLOCK_SLOTS = [1,3,3,2]),
// plus BREAKING_FLEX_BASE (1) shared flex slot that grows with
// the unspent slots of earlier blocks (rollover) — so a morning
// burst can never spend the night's slots. A MAJOR story (score >=
// BREAKING_MAJOR_MIN_SCORE, 75) bypasses block/flex/daily and is
// governed only by its own small cap (BREAKING_MAJOR_MAX_PER_DAY,
// 3/day). The old single daily counter (brk:count:sports:<date>)
// is retired; counts live in the existing KAHWA_STATE KV
// namespace — no new var, no new secret, no wrangler.toml change.
// Content rule (SPORTS): the GOALBOT rule — only Israel + UAE
// are banned. Morocco and Algeria MUST be nameable: AFCON
// coverage without them is impossible, and the goalbot already
// posts their standings live. This deliberately diverges from the
// worker's news rule (HANDOVER §3); it is the sports rule.
// Dedupe: the day's shared seen set (kahwa:seen:<date>) — a story
// posted by a slot is never re-posted by breaking and vice versa.
// PLUS per-event dedupe, three layers (fix 2026-11-20 + D13 2026-11-26):
// (1) TITLE: the seen set is per-ITEM (hash = fnv1a(guid||link||title)),
// so the same event in two outlets' wordings has two hashes and posts
// twice. The event set (brk:events:sports:<date>, see
// recordBreakingEvent) stores the cleaned title of every breaking post
// made today; a candidate whose title overlaps a stored title by
// >= 0.7 is the same event and is skipped. D13 reads YESTERDAY's set
// too — a story posted at 23:5x re-posted after midnight (still
// within its 30-min freshness) until the date key rolled over.
// (2) MATCH: the breaking pick never read the 72 h match registry
// (kahwa:matches:sports) the slot pick reads — a result re-posted in
// a second wording, Arabic after English or vice versa, slipped
// through because title overlap across scripts is 0. D13 checks
// extractMatchKey(title + description, ar||en) against the registry
// at pick time, mirroring the slot pick; non-match stories yield
// null and pass through untouched.
// (3) CLAIM: after the lane check, runBreaking claims the event in
// the events list (no new key) for 5 min, so a second tick inside
// the ~15 s LLM/post window cannot pick the same event. A failed
// post records nothing and the claim expires, so the story stays
// retryable inside its 30-min freshness window.
// Record keys: brk:sports:<date>:<hash> (same value shape as slot
// keys). Single-source is enough for breaking — speed beats
// corroboration; the feed list admits reputable outlets only.
// ------------------------------------------------------------------
const BREAKING_FEEDS_GN = { name: "أخبار جوجل — كرة القدم", url: "https://news.google.com/rss/search?q=when:24h+%D9%83%D8%B1%D8%A9+%D8%A7%D9%84%D9%82%D8%AF%D9%85&hl=ar&gl=EG&ceid=EG:ar", type: "rss" };
// UEFA primary mirror — fetched EVERY tick, like the backbone (fix
// 2026-11-20, Nations League QF draw missed): UEFA's own draw page
// was live in this mirror at 12:06 CET, 20 Nov, while rotating Slot B
// only fetches beIN 1 tick in 3 — the draw was missed because neither
// the backbone (no draw item in its top 100) nor the rotated feed
// carried it in time. GN items carry no image; breaking posts are
// exempt from the photo gate, so a mirror item still posts.
const BREAKING_FEEDS_GN_UEFA = { name: "يويفا (أخبار جوجل)", url: "https://news.google.com/rss/search?q=when:24h+site:uefa.com&hl=en-US&gl=US&ceid=US:en", type: "rss" };
// Slot A — broadcast native RSS (1/tick, each every 15 min). Measured
// 19 Nov: Guardian newest 12.6 min, Sky All 32.3, BBC 51.6 (slow but
// 82 items; still passes the 30-min gate when fresh).
const BREAKING_FEEDS_A = [
  { name: "الغارديان — كرة القدم", url: "https://www.theguardian.com/football/rss", type: "rss" },
  { name: "سكاي سبورتس", url: "https://www.skysports.com/rss/12040", type: "rss" },
  { name: "بي بي سي سبورت — كرة القدم", url: "https://feeds.bbci.co.uk/sport/football/rss.xml", type: "rss" },
];
// Slot B — wire mirrors (Google News site:) + Arabic (1/tick, each 15 min).
// Measured 19 Nov: Reuters 7.3 min, beIN 9.0, Kooora 21.0. Reuters/AP/AFP
// have NO working public RSS (dead since 2020/2024/2008) — GN site:
// mirrors are the free route the big channels' wires reach us through.
const BREAKING_FEEDS_B = [
  { name: "رويترز (أخبار جوجل)", url: "https://news.google.com/rss/search?q=when:24h+site:reuters.com/sports&hl=en-US&gl=US&ceid=US:en", type: "rss" },