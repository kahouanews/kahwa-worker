/**
 * Kahwa — Cloudflare Worker: TEXT-ONLY backup publishing leg.
 * ============================================================
 * Part 4 of the Kahwa FINAL CHAIN (2026-11-07).
 *
 * Role: HOT TEXT-ONLY BACKUP. CircleCI Free is the primary leg (full
 * pipeline: text + cards + reels). This Worker covers EACH page's
 * own slots with TEXT-ONLY posts for slots CircleCI missed, AND is
 * the scalable TEXT capacity leg: it can post far more than
 * 100 text posts/page/day via POST /burst (see the CAPACITY note at
 * the entry points). Capacity is NOT the schedule — the scheduled
 * rate is 12 slots/day per page (8 full posts via CircleCI + 4
 * Worker-only text extras; 36 posts/day total), and the burst cap
 * defaults to that scheduled rate.
 * If CircleCI dies entirely, Worker text carries publishing; cards
 * and reels stop (there is no free, card-free way to render them —
 * see CPU-ESTIMATE.md; Workers + satori/resvg needs ~1.5 s CPU vs the
 * 10 ms free cap, and resvg has no Arabic bidi support).
 *
 * WHAT THIS WORKER DOES PER SLOT (one invocation = one slot):
 *   1. Kill-switch checks (env vars + KV flags + Facebook-block flag).
 *   2. Dedup: read the slot key in KV. Skip if CircleCI (or this
 *      Worker) already claimed/posted the slot. Claims older than
 *      15 min are treated as stale (a leg that crashed mid-run).
 *   3. Fetch at most 2 RSS/JSON feeds for the slot's category
 *      (byte-capped, first fresh item wins; second feed corroborates).
 *      Item images are extracted for the Voholabs photo path
 *      (media:content/thumbnail, image enclosure, <img> fallback).
 *   4. Build the Arabic text: one small LLM call; on ANY LLM failure
 *      fall back to a template built from the feed item itself.
 *      Never fail the slot silently.
 *   5. Content-rule filter (HANDOVER §3): never name Morocco, UAE,
 *      Algeria or Israel; filter ILS/AED/DZD/MAD; no gore, no
 *      engagement bait, no links in the post. An item that trips the
 *      filter is skipped, the next item is tried.
 *   6. If PUBLISHING_ENABLED is not "true" (default: false) or
 *      DRY_RUN is "true": log what WOULD be posted, post nothing.
 *   7. Otherwise publish immediately to the Facebook Page
 *      (POST /{page-id}/feed) and record the post id in KV.
 *
 * WHAT THIS WORKER NEVER DOES:
 *   - No image/video rendering. No satori/resvg. No FLUX calls.
 *   - No secrets in code. Tokens come only from Worker Secrets
 *     (wrangler secret put) — see wrangler.toml / README.md.
 *   - No fetching of the 349-source pack, no full-feed history:
 *     at most 2 feeds, at most 5 items each, bodies capped at 96 KB.
 *   - No double-posting by design: claim-before-post + KV slot keys
 *     + a daily seen-list. If KV is unreachable, FAIL CLOSED
 *     (post nothing) — a missed slot is better than a double post.
 *
 * CPU BUDGET: 10 ms per cron invocation on the free tier (network
 * wait does NOT count). Every step below is kept minimal on purpose.
 * See CPU-ESTIMATE.md for the per-step table and what must be
 * measured after deploy (real CPU via Workers analytics / wrangler
 * tail). The estimate is REASONED, not measured.
 *
 * Runtime: Cloudflare Workers (workerd). Zero npm dependencies,
 * zero build step: `npx wrangler deploy` ships this file as-is.
 * Syntax verified 2026-11-07 against Cloudflare docs + community
 * guides (wrangler.toml [triggers] crons, [[kv_namespaces]],
 * scheduled(controller, env, ctx), controller.scheduledTime /
 * controller.cron). Graph API shape verified the same day
 * (POST /{page-id}/feed, v26.0).
 */

// ------------------------------------------------------------------
// CONFIG — edit here, then redeploy. No secret VALUES in this file.
// ------------------------------------------------------------------

// Slots are PER PAGE. Slots 1-8 run every 2 h, 07:00–21:00 UTC =
// 08:00–22:00 CET (Africa/Algiers, UTC+1 year-round — the GLUE.md
// §1.2 slot table): slot N starts at hour 7 + (N-1)*2 UTC. These
// are the CircleCI slots (full posts: text + cards + reels).
// Slots 9-12 are WORKER-ONLY text extras at 08:00, 12:00, 16:00,
// 20:00 UTC — CircleCI never claims them (CircleCI Free credits,
// 30,000/month, cannot afford more than the 8 full-post runs/day);
// the Worker posts them text-only at their T+30 check, with a T+90
// sweep like any other slot. EVERY page runs its OWN slots (the old
// shared page-per-slot table S1 news, S2 sports, ... is GONE — a
// slot is now identified by PAGE + slot number, and the KV key
// carries the page: slot:<page>:<YYYY-MM-DD>:<N>.
// SLOT_COUNT = the SCHEDULED slots per page (12 — 8 CircleCI full
// posts + 4 Worker text extras, 36 posts/day total). It is NOT the
// capacity: the Worker text leg can post far more via POST /burst
// (see the CAPACITY note at the entry points) — capacity and
// schedule are separate by design (2026-11-07 clarification).
// 16 slots/page/day is the documented next ceiling (Facebook-safe
// rate) — it needs a leg that lifts the Activepieces 1,000/mo bind
// (WoopSocial proven live, Buffer GraphQL, or Graph) plus a sweep
// bound past hour 22; do NOT raise SLOT_COUNT to 16 on this code.
const SLOT_START_HOUR = 7;          // first slot of the day (UTC)
const SLOT_COUNT = 12;              // scheduled slots per day PER PAGE
const SLOT_INTERVAL_HOURS = 2;      // CircleCI slots 1-8 only
const CIRCLECI_SLOT_COUNT = 8;      // slots 1-8: CircleCI full posts
// Worker-only extra slots (text-only, never claimed by CircleCI):
// slot -> start hour (UTC). Even 4 h spacing, inside the day window.
const WORKER_EXTRA_SLOT_HOUR = { 9: 8, 10: 12, 11: 16, 12: 20 };
const CLAIM_STALE_MS = 15 * 60 * 1000; // a claim older than this = crashed leg
// Pages (GLUE.md §1.2 page names). "haya" is the GLUE name for the
// Haya Tech page; internally the Worker uses "tech" for its feeds
// and Facebook bindings (see pageToCategory()).
const PAGES = ["news", "sports", "haya"];
function pageToCategory(page) { return page === "haya" ? "tech" : page; }
// The Worker fires 30 min AFTER the slot start (:30) on purpose:
// CircleCI claims the slot at :00 and marks it done at the END of
// its ~5 min run, so at :30 the run is finished (or clearly missed)
// and KV has had time to propagate (~60 s). The retry sweep fires
// 90 min after the slot start (:30 of the NEXT hour) — see
// wrangler.toml. Checking at :10 (the old timing) was a race: a
// healthy CircleCI run is still mid-flight at :10, so the Worker
// could only see the claim, never the outcome.

// Per-invocation ceilings. These are the CPU guards: smaller input
// = smaller parse cost. Lower them first if CPU exceeds 10 ms.
const MAX_FEED_BYTES = 96 * 1024;   // bytes read per feed, then stop
const MAX_ITEMS_PER_FEED = 5;       // items parsed per feed
const FETCH_TIMEOUT_MS = 8000;      // per HTTP fetch (RSS / LLM / FB)
const LLM_TIMEOUT_MS = 8000;
const MAX_POST_CHARS = 600;         // Facebook text post ceiling (ours)

// FEEDS — PLACEHOLDERS. These are a few well-known public RSS
// endpoints so the code runs and can be tested. They are NOT the
// project's real source list. Before first live use, REPLACE them
// with feeds from the project's 349 official sources (owner-approved
// list) and verify each URL actually returns RSS/Atom. Keep the list
// SHORT: at most 2 feeds per category — the CPU budget forbids more.
// News rule (HANDOVER §3): >=2 reputable outlets, primary/official
// only. The Worker fetches both feeds and prefers a story that
// appears in both (see corroboration below); a single-source story
// is still posted in backup mode, flagged single_source in the log,
// because the backup leg trades strictness for availability — the
// CircleCI primary leg enforces the full >=2-outlet rule.
const FEEDS = {
  news: [
    { name: "بي بي سي عربي", url: "https://feeds.bbci.co.uk/arabic/rss.xml", type: "rss" },
    { name: "فرانس 24 عربي", url: "https://www.france24.com/ar/rss", type: "rss" },
  ],
  sports: [
    // Soccer-only (fix 2026-11-20, sports-posts disaster): the old
    // feed 1 was ESPN's GENERAL news RSS (NFL/NBA/college/MLB) — a
    // placeholder the code itself said to replace before first live
    // use. pickFreshItem takes candidates ONLY from feed 1 and reads
    // only its top 5 items, so every sports pick was American sports.
    // BBC Sport Football + Guardian Football are soccer-only, and
    // both carry item images (BBC: media:thumbnail, Guardian:
    // media:content — verified live 2026-11-20), so the photo path
    // can fire for sports picks again.
    { name: "بي بي سي كرة القدم", url: "https://feeds.bbci.co.uk/sport/football/rss.xml", type: "rss" },
    { name: "الغارديان كرة القدم", url: "https://www.theguardian.com/football/rss", type: "rss" },
    // UEFA via Google News (fix 2026-11-20, Nations League QF draw
    // missed): UEFA's own draw coverage is the fastest primary
    // source, but UEFA.com has no public RSS and is unreachable
    // from the VM — the GN site:uefa.com mirror is the verified
    // free route (draw page live in the mirror 12:06 CET, 20 Nov).
    // Feed 3 is corroboration + fallback only: GN items carry no
    // images, so the slot photo gate means a GN item can corroborate
    // a BBC/Guardian pick but never post as the pick itself.
    { name: "يويفا (أخبار جوجل)", url: "https://news.google.com/rss/search?q=when:24h+site:uefa.com&hl=en-US&gl=US&ceid=US:en", type: "rss" },
  ],
  tech: [
    // Re-anchor 2026-11-22 (Momo's order, option A): Haya sources are
    // Arabic tech news now — AIT News (feed 1, candidates) + Google
    // News Arabic-tech mirror (feed 2, corroboration/fallback).
    // Replaces Ars Technica + TechCrunch (English blogs). Feed 1 was
    // Ars Technica for its images, but TEXT_ONLY is live so imageless
    // items post as text; when photos return, the photo gate will need
    // an image-carrying Arabic tech feed — flagged, not solved here.
    // Both feeds verified live 22 Nov (AIT 200, GN 200, 10/10 and
    // 100/100 Arabic titles). No other page changes (news/sports
    // order untouched).
    { name: "AIT News", url: "https://aitnews.com/feed/", type: "rss" },
    { name: "أخبار جوجل تكنولوجيا", url: "https://news.google.com/rss/search?q=%D8%AA%D9%83%D9%86%D9%88%D9%84%D9%88%D8%AC%D9%8A%D8%A7&hl=ar&gl=EG&ceid=EG:ar", type: "rss" },
  ],
};

// Content rules — HANDOVER §3, hard rules, never break.
// Never NAME these in text/cards/captions (write around them). The
// Worker implements this by SKIPPING any item that mentions them:
// a backup text post cannot "write around" a name reliably, so the
// safe action is to pick another story. Same for the currencies.
const BANNED_NAMES = [
  "morocco", "المغرب", "المغربي",
  "uae", "الإمارات", "الامارات",
  "algeria", "الجزائر", "الجزائري",
  "israel", "إسرائيل", "اسرائيل",
];
const BANNED_CURRENCIES = ["ILS", "AED", "DZD", "MAD"];
// Gore heuristic (small, mechanical). The primary leg does full
// editorial review; this only keeps graphic items out of the
// degraded backup leg.
const GORE_WORDS = ["أشلاء", "جثة ممزقة", "ذبح", "قطع رأس"];
const BANNED = [...BANNED_NAMES, ...BANNED_CURRENCIES, ...GORE_WORDS];

// Non-soccer sports — defence in depth for the sports page (fix
// 2026-11-20): even a soccer-only feed can carry a stray non-soccer
// story; pickFreshItem drops any sports item whose title/description
// matches these. American-sport markers only; soccer terms are never
// listed here.
const NON_SOCCER_SPORTS = [
  "nfl", "nba", "mlb", "nhl", "ncaa",
  "super bowl", "world series", "stanley cup", "march madness",
  "college football", "college basketball", "college baseball",
  "nascar", "pga tour",
];
function isNonSoccerSports(text) {
  const t = String(text || "").toLowerCase();
  return NON_SOCCER_SPORTS.some((w) => t.includes(w));
}

const CATEGORY_META = {
  news:   { emoji: "📰", hashtag: "#قهوة_نيوز", pageIdVar: "FB_PAGE_ID_NEWS",   tokenVar: "FB_PAGE_TOKEN_NEWS" },
  sports: { emoji: "⚽", hashtag: "#قهوة_سبور", pageIdVar: "FB_PAGE_ID_SPORTS", tokenVar: "FB_PAGE_TOKEN_SPORTS" },
  tech:   { emoji: "💻", hashtag: "#هايا_تك",   pageIdVar: "FB_PAGE_ID_TECH",   tokenVar: "FB_PAGE_TOKEN_TECH" },
};

// ------------------------------------------------------------------
// KV keys (namespace binding KAHWA_STATE — see wrangler.toml)
// ------------------------------------------------------------------
//   slot:<page>:<YYYY-MM-DD>:<N>   JSON {page, status, leg, post_id?,
//                                 story_hash?, attempts, updated_utc,
//                                 pipeline_id?, corroborated?}
//     page is the GLUE page name (news|sports|haya). The page segment
//     is REQUIRED: without it, news slot 3 and sports slot 3 on the
//     same date would collide on one key (per-page structure,
//     cadence rework 2026-11-07). The slot NUMBERING (1..SLOT_COUNT)
//     is under review (Momo asked 100+/page/day) — the key format
//     itself does not depend on the count.
//     status: claimed | done | dry-run-done | failed | empty
//     This is THE contract key format (GLUE.md §4.1) — the same key
//     CircleCI reports via POST /mark-done and reads via
//     GET /slot-state. Only "done" and fresh "claimed" block a run;
//     "dry-run-done" blocks only while publishing is OFF (a slot
//     dry-run while publishing was off may still post once
//     publishing is turned on). Everything else is retryable
//     (the T+90 sweep retries once).
//   kahwa:seen:<YYYY-MM-DD>        JSON array of story hashes posted
//                                  (or claimed) that day. One read +
//                                  one write per invocation instead of
//                                  one KV read per candidate item.
//                                  TTL 7 days.
//   burst:<page>:<YYYY-MM-DD>:<N>  JSON {page, status, ...} — one
//                                  record per CAPACITY-leg post
//                                  (POST /burst), same value shape
//                                  as a slot key. N = the post's
//                                  sequence number within the day's
//                                  cap counter for that page.
//   kahwa:count:<page>:<YYYY-MM-DD>  plain integer string — Worker
//                                  text posts today for the page
//                                  (the DAILY_TEXT_CAP_PER_PAGE
//                                  guardrail; see runBurst).
//   desk:<idempotency_key>         JSON {page, date, desk, status, ...}
//                                  — one record per DESK post
//                                  (POST /desk-post), same value shape