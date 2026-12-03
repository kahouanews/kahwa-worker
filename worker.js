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
 *   3. Fetch at most 3 RSS/JSON feeds for the slot's category
 *      (byte-capped, first fresh item wins; later feeds corroborate).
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
 *     at most 3 feeds, at most 5 items each, bodies capped at 96 KB.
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
// SHORT: at most 3 feeds per category — the CPU budget forbids more.
// News rule (HANDOVER §3): >=2 reputable outlets, primary/official
// only. The Worker fetches the feeds and prefers a story that
// appears in more than one (see corroboration below); a single-source story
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
    // images, so while photos are on the slot photo gate means a GN
    // item can corroborate a BBC/Guardian pick but never post as the
    // pick itself. Under TEXT_ONLY (live) its imageless items may
    // post as text (see pickFreshItem); when photos return, the
    // photo gate blocks them again automatically.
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
  "israel", "إسرائيل", "اسرائيل", "israeli", "israelis",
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
  return NON_SOCCER_SPORTS.some((w) => new RegExp("\\b" + w + "\\b").test(t)); // whole-word: "nfl" must not match conflict/influence, "nba" must not match unbalanced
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
//                                  as a slot key. The key is the
//                                  caller's idempotency_key
//                                  (desk_publish.idempotency_key:
//                                  "desk-" + 20 hex). A retry with the
//                                  same key NEVER posts twice.
//   kahwa:desk-count:<page>:<YYYY-MM-DD>  plain integer string —
//                                  desk posts today for the page
//                                  (the DESK_MAX_PER_DAY guardrail;
//                                  see runDeskPost). Desks are at most
//                                  6 stories per edition and the US
//                                  daily + CN 3x/week editions can
//                                  coincide, so the default is 12.
//   kahwa:fb_block                 JSON {reason, until} — set when
//                                  Facebook returns error 368.
//                                  TTL 48 h. While present, no post.
//   kahwa:off                     "1" = operator kill flag (set in
//                                  the dashboard, no redeploy needed).
// All slot/seen keys carry expirationTtl so KV never grows forever.
const KV_TTL_SLOT_S = 2 * 24 * 3600;   // 48 h
const KV_TTL_SEEN_S = 7 * 24 * 3600;   // 7 days
const KV_TTL_FB_BLOCK_S = 48 * 3600;   // 48 h (HANDOVER: pause 36–48 h on 368)

const slotKey = (page, date, slot) => `slot:${page}:${date}:${slot}`;
const seenKey = (date) => `kahwa:seen:${date}`;

// MATCH-DEDUP REGISTRY (2026-11-23, duplicate-posts radical fix):
// the per-article hash dedup cannot catch two DIFFERENT articles
// about the same match (Leeds–Chelsea posted twice on 21 Nov;
// Man Utd–Liverpool posted twice across the midnight reset, when
// the per-day seen key reset). The registry records the TEAM PAIR
// of every posted match-result story, per page, for 72 h.
// Pick-time: a feed item whose pair is already registered is skipped
// before the LLM is ever called. Post-time: the Arabic headline+body
// pair is checked again (catches roundups whose feed item was a
// multi-match article) — a hit is Grade C (re-pick, never repair).
// Breaking posts are exempt from the CHECK (urgency) but record
// their pair when the breaking text is itself a match result, so a
// later slot cannot re-post the same result. Teams-only key (no
// date): the same pair rarely plays twice inside 72 h; a legit
// second meeting inside the window is over-blocked once and logged.
// One key per posted match story, TTL 72 h, so the registry stays
// tiny (a few dozen entries). KV cost: 1 read per pick/ladder run,
// 1 write per posted match story (slot path) or 1 batched write per
// burst call — inside the 1,000/day KV write budget.
const KV_TTL_MATCH_S = 3 * 24 * 3600;
const postedMatchesKey = (page) => `kahwa:matches:${page}`;
// Team lists generated from the goalbot's TEAMS map (the canonical
// team data in this codebase) + a Championship supplement, by
// gen_match_teams.mjs (kept with the fix record in
// ~/workspace/kahwa-project/duplicate-posts-fix-2026-11-23/).
// The canonical id is the normalised Arabic name, so Latin aliases
// ("Man Utd" / "Manchester United", "Spurs" / "Tottenham Hotspur",
// "QPR" / "Queens Park Rangers") share one id. Sorted longest
// phrase first (the index is keyed by first token, longest first
// inside each bucket). "far" (a common English word) and the
// ambiguous "temouchent" (two clubs) were dropped at generation.
// 2026-11-26: the bare alias ["نادي", "نادي بارادو"] was REMOVED
// from this table — a lone "نادي" is the generic word "club", never
// Paradou, and as a single-token phrase it poisoned pair extraction
// everywhere (extractMatchTeams needs exactly 2 teams): "فاز فريق
// ليفربول على نادي كلوب بروج …" matched THREE ids (نادي بارادو +
// كلوب بروج + ليفربول) and returned null, so the PR #75 live-score
// gate — and the new goal-count gate — never saw the match at all.
// The full phrase "نادي بارادو" still matches.
const MATCH_TEAMS_EN = [["saint vincent and the grenadines women", "سانت فنسنت والغرينادين للسيدات|w"], ["st vincent and the grenadines women", "سانت فنسنت والغرينادين للسيدات|w"], ["paris saint germain f c women", "باريس سان جيرمان للسيدات|w"], ["saint vincent and the grenadines", "سانت فنسنت والغرينادين"], ["club atletico boca juniors women", "بوكا جونيورس للسيدات|w"], ["club atletico river plate women", "ريفر بليت للسيدات|w"], ["racing club de avellaneda women", "راسينغ كلوب للسيدات|w"], ["brighton and hove albion women", "برايتون للسيدات|w"], ["turks and caicos islands women", "جسر توركس وكايكوس للسيدات|w"], ["st vincent and the grenadines", "سانت فنسنت والغرينادين"], ["estudiantes de la plata women", "استوديانتس للسيدات|w"], ["paris saint germain fc women", "باريس سان جيرمان للسيدات|w"], ["san lorenzo de almagro women", "سان لورينسو للسيدات|w"], ["saint kitts and nevis women", "سانت كيتس ونيفيس للسيدات|w"], ["al mokawloon al arab women", "المقاولون العرب للسيدات|w"], ["olympic el qanah fc women", "اولمبي القناه للسيدات|w"], ["u s virgin islands women", "جسر فيرجن الامريكيه للسيدات|w"], ["paris saint germain f c", "باريس سان جيرمان"], ["al hilal saudi fc women", "الهلال للسيدات|w"], ["1 fc union berlin women", "يونيون برلين للسيدات|w"], ["tala ea el gaish women", "طلائع الجيش للسيدات|w"], ["club atletico independiente women", "انديبندينتي للسيدات|w"], ["fc internazionale milano women", "انتر ميلان للسيدات|w"], ["saint vincent grenadines women", "سانت فنسنت والغرينادين للسيدات|w"], ["olympique de marseille women", "مارسيليا للسيدات|w"], ["bosnia and herzegovina women", "البوسنه والهرسك للسيدات|w"], ["british virgin islands women", "جسر فيرجن البريطانيه للسيدات|w"], ["al ittihad alexandria women", "الاتحاد السكندري للسيدات|w"], ["club atletico boca juniors", "بوكا جونيورس"], ["united arab emirates women", "الامارات للسيدات|w"], ["sk slovan bratislava women", "سلوفان براتيسلافا للسيدات|w"], ["union saint gilloise women", "يونيون سان جيلواس للسيدات|w"], ["turks caicos islands women", "جسر توركس وكايكوس للسيدات|w"], ["estudiantes la plata women", "استوديانتس للسيدات|w"], ["west bromwich albion women", "وست بروميتش البيون للسيدات|w"], ["club atletico river plate", "ريفر بليت"], ["racing club de avellaneda", "راسينغ كلوب"], ["paris saint germain women", "باريس سان جيرمان للسيدات|w"], ["republic of ireland women", "ايرلندا للسيدات|w"], ["trinidad and tobago women", "ترينيداد وتوباغو للسيدات|w"], ["antigua and barbuda women", "انتيغوا وباربودا للسيدات|w"], ["queens park rangers women", "كوينس بارك رينجرس للسيدات|w"], ["brighton and hove albion", "برايتون"], ["turks and caicos islands", "جسر توركس وكايكوس"], ["atletico de madrid women", "اتلتيكو مدريد للسيدات|w"], ["al ittihad tripoli women", "اتحاد طرابلس للسيدات|w"], ["esperance de tunis women", "الترجي التونسي للسيدات|w"], ["al sharkeyah enppi women", "انبي للسيدات|w"], ["estudiantes de la plata", "استوديانتس"], ["al hilal omdurman women", "الهلال السوداني للسيدات|w"], ["red bull salzburg women", "سالسبورغ للسيدات|w"], ["saint kitts nevis women", "سانت كيتس ونيفيس للسيدات|w"], ["us virgin islands women", "جسر فيرجن الامريكيه للسيدات|w"], ["preston north end women", "بريستون نورس اند للسيدات|w"], ["paris saint germain fc", "باريس سان جيرمان"], ["san lorenzo de almagro", "سان لورينسو"], ["paris st germain women", "باريس سان جيرمان للسيدات|w"], ["as saint etienne women", "سانت اتيان للسيدات|w"], ["ghazl al mahalla women", "غسل المحله للسيدات|w"], ["turks and caicos women", "جسر توركس وكايكوس للسيدات|w"], ["papua new guinea women", "بابوا غينيا الجديده للسيدات|w"], ["saint kitts and nevis", "سانت كيتس ونيفيس"], ["al ahli tripoli women", "اهلي طرابلس للسيدات|w"], ["1 fc heidenheim women", "هايدنهايم للسيدات|w"], ["modern sport fc women", "مودرن سبورت للسيدات|w"], ["west ham united women", "وست هام يونايتد للسيدات|w"], ["etoile du sahel women", "النجم الساحلي للسيدات|w"], ["al mokawloon al arab", "المقاولون العرب"], ["real madrid cf women", "ريال مدريد للسيدات|w"], ["al ahli jeddah women", "الاهلي للسيدات|w"], ["inter miami cf women", "انتر ميامي للسيدات|w"], ["olympic el qanah fc", "اولمبي القناه"], ["celta de vigo women", "سيلتا فيغو للسيدات|w"], ["al ittihad fc women", "الاتحاد للسيدات|w"], ["es ben aknoun women", "نجم بن عكنون للسيدات|w"], ["cote d ivoire women", "كوت ديفوار للسيدات|w"], ["aek athens fc women", "ايك اسينا للسيدات|w"], ["wadi degla fc women", "وادي دجله للسيدات|w"], ["abo qir semad women", "ابو قير للاسمده للسيدات|w"], ["vasco da gama women", "فاسكو دا غاما للسيدات|w"], ["u s virgin islands", "جسر فيرجن الامريكيه"], ["al hilal sfc women", "الهلال للسيدات|w"], ["mc el bayadh women", "مولوديه البيض للسيدات|w"], ["fsv mainz 05 women", "ماينس للسيدات|w"], ["al hilal saudi fc", "الهلال"], ["1 fc union berlin", "يونيون برلين"], ["al nassr fc women", "النسر للسيدات|w"], ["al ahli sfc women", "الاهلي للسيدات|w"], ["fc st pauli women", "سانت باولي للسيدات|w"], ["el gouna fc women", "الجونه للسيدات|w"], ["al masry sc women", "المسري للسيدات|w"], ["al fateh fc women", "الفتح للسيدات|w"], ["tala ea el gaish", "طلائع الجيش"], ["js el biar women", "شبيبه الابيار للسيدات|w"], ["al ahly sc women", "الاهلي المسري للسيدات|w"], ["el ahly sc women", "الاهلي المسري للسيدات|w"], ["paris s g women", "باريس سان جيرمان للسيدات|w"], ["1 fc koln women", "كولن للسيدات|w"], ["p s g women", "باريس سان جيرمان للسيدات|w"], ["borussia monchengladbach women", "بوروسيا مونشنغلادباخ للسيدات|w"], ["wolverhampton wanderers women", "وولفرهامبتون للسيدات|w"], ["independiente rivadavia women", "انديبندينتي ريفادافيا للسيدات|w"], ["club atletico independiente", "انديبندينتي"], ["eintracht frankfurt women", "اينتراخت فرانكفورت للسيدات|w"], ["olympique marseille women", "مارسيليا للسيدات|w"], ["feyenoord rotterdam women", "فاينورد للسيدات|w"], ["sheffield wednesday women", "شيفيلد وينسداي للسيدات|w"], ["fc internazionale milano", "انتر ميلان"], ["saint vincent grenadines", "سانت فنسنت والغرينادين"], ["olympique lyonnais women", "ليون للسيدات|w"], ["ceramica cleopatra women", "سيراميكا كليوباترا للسيدات|w"], ["dominican republic women", "جمهوريه الدومينيكان للسيدات|w"], ["manchester united women", "مانشستر يونايتد للسيدات|w"], ["tottenham hotspur women", "توتنهام للسيدات|w"], ["nottingham forest women", "نوتنغهام فورست للسيدات|w"], ["borussia dortmund women", "بوروسيا دورتموند للسيدات|w"], ["equatorial guinea women", "غينيا الاستوائيه للسيدات|w"], ["mamelodi sundowns women", "ماميلودي سنداونس للسيدات|w"], ["slovan bratislava women", "سلوفان براتيسلافا للسيدات|w"], ["charlton athletic women", "تشارلتون اسلتيك للسيدات|w"], ["olympique de marseille", "مارسيليا"], ["bosnia and herzegovina", "البوسنه والهرسك"], ["british virgin islands", "جسر فيرجن البريطانيه"], ["bayer leverkusen women", "باير ليفركوسن للسيدات|w"], ["wydad casablanca women", "الوداد للسيدات|w"], ["deportivo alaves women", "الافيس للسيدات|w"], ["newcastle united women", "نيوكاسل يونايتد للسيدات|w"], ["northern ireland women", "ايرلندا الشماليه للسيدات|w"], ["kahrbaa ismailia women", "كهرباء الاسماعيليه للسيدات|w"], ["racing santander women", "راسينغ سانتاندير للسيدات|w"], ["shakhtar donetsk women", "شاختار دونيتسك للسيدات|w"], ["atletico mineiro women", "اتلتيكو مينيرو للسيدات|w"], ["blackburn rovers women", "بلاكبيرن روفرس للسيدات|w"], ["sheffield united women", "شيفيلد يونايتد للسيدات|w"], ["al ittihad alexandria", "الاتحاد السكندري"], ["atletico boca juniors", "بوكا جونيورس"], ["atletico madrid women", "اتلتيكو مدريد للسيدات|w"], ["athletic bilbao women", "اتلتيك بلباو للسيدات|w"], ["manchester city women", "مانشستر سيتي للسيدات|w"], ["olympique akbou women", "اولمبي اقبو للسيدات|w"], ["mouloudia alger women", "مولوديه الجسائر للسيدات|w"], ["sporting lisbon women", "سبورتينغ لشبونه للسيدات|w"], ["north macedonia women", "مقدونيا الشماليه للسيدات|w"], ["raja casablanca women", "الرجاء للسيدات|w"], ["esperance tunis women", "الترجي التونسي للسيدات|w"], ["orlando pirates women", "اورلاندو بايرتس للسيدات|w"], ["asyut petroleum women", "بترول اسيوط للسيدات|w"], ["real valladolid women", "بلد الوليد للسيدات|w"], ["antigua barbuda women", "انتيغوا وباربودا للسيدات|w"], ["solomon islands women", "جسر سليمان للسيدات|w"], ["birmingham city women", "برمنغهام سيتي للسيدات|w"], ["plymouth argyle women", "بليموس ارغايل للسيدات|w"], ["brighton hove albion", "برايتون"], ["united arab emirates", "الامارات"], ["sk slovan bratislava", "سلوفان براتيسلافا"], ["union saint gilloise", "يونيون سان جيلواس"], ["turks caicos islands", "جسر توركس وكايكوس"], ["atletico river plate", "ريفر بليت"], ["estudiantes la plata", "استوديانتس"], ["west bromwich albion", "وست بروميتش البيون"], ["crystal palace women", "كريستال بالاس للسيدات|w"], ["bayern munchen women", "بايرن ميونخ للسيدات|w"], ["olympique lyon women", "ليون للسيدات|w"], ["cs constantine women", "شباب قسنطينه للسيدات|w"], ["galatasaray sk women", "غلطه سراي للسيدات|w"], ["korea republic women", "كوريا الجنوبيه للسيدات|w"], ["czech republic women", "التشيك للسيدات|w"], ["leicester city women", "ليستر سيتي للسيدات|w"], ["rayo vallecano women", "رايو فاليكانو للسيدات|w"], ["stade brestois women", "بريست للسيدات|w"], ["young africans women", "يانغ افريكانس للسيدات|w"], ["cayman islands women", "جسر كايمان للسيدات|w"], ["american samoa women", "ساموا الامريكيه للسيدات|w"], ["estudiantes rc women", "استوديانتس ريو كوارتو للسيدات|w"], ["paris saint germain", "باريس سان جيرمان"], ["republic of ireland", "ايرلندا"], ["trinidad and tobago", "ترينيداد وتوباغو"], ["antigua and barbuda", "انتيغوا وباربودا"], ["san lorenzo almagro", "سان لورينسو"], ["queens park rangers", "كوينس بارك رينجرس"], ["athletic club women", "اتلتيك بلباو للسيدات|w"], ["real sociedad women", "ريال سوسيداد للسيدات|w"], ["bayern munich women", "بايرن ميونخ للسيدات|w"], ["psv eindhoven women", "بي اس في ايندهوفن للسيدات|w"], ["cr temouchent women", "شباب عين تموشنت للسيدات|w"], ["usm khenchela women", "اتحاد خنشله للسيدات|w"], ["cr belouizdad women", "شباب بلوسداد للسيدات|w"], ["es mostaganem women", "ترجي مستغانم للسيدات|w"], ["fenerbahce sk women", "فنربخشه للسيدات|w"], ["faroe islands women", "جسر فارو للسيدات|w"], ["united states women", "الولايات المتحده للسيدات|w"], ["saint etienne women", "سانت اتيان للسيدات|w"], ["fc copenhagen women", "كوبنهاغن للسيدات|w"], ["coventry city women", "كوفنتري سيتي للسيدات|w"], ["dinamo zagreb women", "دينامو سغرب للسيدات|w"], ["hellas verona women", "هيلاس فيرونا للسيدات|w"], ["national bank women", "البنك الاهلي للسيدات|w"], ["petrojet suez women", "بتروجيت للسيدات|w"], ["rc strasbourg women", "ستراسبورغ للسيدات|w"], ["stade rennais women", "رين للسيدات|w"], ["slavia prague women", "سلافيا براغ للسيدات|w"], ["vfb stuttgart women", "شتوتغارت للسيدات|w"], ["vfl wolfsburg women", "فولفسبورغ للسيدات|w"], ["werder bremen women", "فيردر بريمن للسيدات|w"], ["saint vincent women", "سانت فنسنت والغرينادين للسيدات|w"], ["french guiana women", "غويانا الفرنسيه للسيدات|w"], ["new caledonia women", "كاليدونيا الجديده للسيدات|w"], ["oxford united women", "اوكسفورد يونايتد للسيدات|w"], ["atletico de madrid", "اتلتيكو مدريد"], ["al ittihad tripoli", "اتحاد طرابلس"], ["esperance de tunis", "الترجي التونسي"], ["al sharkeyah enppi", "انبي"], ["fc barcelona women", "برشلونه للسيدات|w"], ["nottm forest women", "نوتنغهام فورست للسيدات|w"], ["leeds united women", "ليدس يونايتد للسيدات|w"], ["south africa women", "جنوب افريقيا للسيدات|w"], ["saudi arabia women", "السعوديه للسيدات|w"], ["union berlin women", "يونيون برلين للسيدات|w"], ["al qadisiyah women", "القادسيه للسيدات|w"], ["burkina faso women", "بوركينا فاسو للسيدات|w"], ["hamburger sv women", "هامبورغ للسيدات|w"], ["ipswich town women", "ايبسويتش تاون للسيدات|w"], ["rcd mallorca women", "مايوركا للسيدات|w"], ["stade malien women", "الملعب المالي للسيدات|w"], ["turks caicos women", "جسر توركس وكايكوس للسيدات|w"], ["sint maarten women", "سينت مارتن للسيدات|w"], ["saint martin women", "سان مارتن للسيدات|w"], ["cook islands women", "جسر كوك للسيدات|w"], ["diriyah club women", "الدرعيه للسيدات|w"], ["boca juniors women", "بوكا جونيورس للسيدات|w"], ["derby county women", "ديربي كاونتي للسيدات|w"], ["norwich city women", "نورويتش سيتي للسيدات|w"], ["swansea city women", "سوانسي سيتي للسيدات|w"], ["bristol city women", "بريستول سيتي للسيدات|w"], ["cardiff city women", "كارديف سيتي للسيدات|w"], ["al hilal omdurman", "الهلال السوداني"], ["red bull salzburg", "سالسبورغ"], ["saint kitts nevis", "سانت كيتس ونيفيس"], ["us virgin islands", "جسر فيرجن الامريكيه"], ["preston north end", "بريستون نورس اند"], ["real madrid women", "ريال مدريد للسيدات|w"], ["aston villa women", "استون فيلا للسيدات|w"], ["juventus fc women", "يوفنتوس للسيدات|w"], ["inter milan women", "انتر ميلان للسيدات|w"], ["atalanta bc women", "اتالانتا للسيدات|w"], ["mb rouissat women", "مستقبل الرويسات للسيدات|w"], ["mb rouisset women", "مستقبل الرويسات للسيدات|w"], ["sporting cp women", "سبورتينغ لشبونه للسيدات|w"], ["ivory coast women", "كوت ديفوار للسيدات|w"], ["south korea women", "كوريا الجنوبيه للسيدات|w"], ["fc augsburg women", "اوغسبورغ للسيدات|w"], ["club brugge women", "كلوب بروج للسيدات|w"], ["inter miami women", "انتر ميامي للسيدات|w"], ["new zealand women", "نيوسيلندا للسيدات|w"], ["pyramids fc women", "بيراميدس للسيدات|w"], ["real oviedo women", "ريال اوفييدو للسيدات|w"], ["el salvador women", "السلفادور للسيدات|w"], ["saint lucia women", "سانت لوسيا للسيدات|w"], ["puerto rico women", "بورتوريكو للسيدات|w"], ["timor leste women", "تيمور الشرقيه للسيدات|w"], ["river plate women", "ريفر بليت للسيدات|w"], ["racing club women", "راسينغ كلوب للسيدات|w"], ["san lorenzo women", "سان لورينسو للسيدات|w"], ["paris st germain", "باريس سان جيرمان"], ["as saint etienne", "سانت اتيان"], ["olympic el qanah", "اولمبي القناه"], ["ghazl al mahalla", "غسل المحله"], ["turks and caicos", "جسر توركس وكايكوس"], ["papua new guinea", "بابوا غينيا الجديده"], ["real betis women", "ريال بيتيس للسيدات|w"], ["celta vigo women", "سيلتا فيغو للسيدات|w"], ["man united women", "مانشستر يونايتد للسيدات|w"], ["ssc napoli women", "نابولي للسيدات|w"], ["rb leipzig women", "لايبسيغ للسيدات|w"], ["losc lille women", "ليل للسيدات|w"], ["al ittihad women", "الاتحاد للسيدات|w"], ["qarabag fk women", "قره باغ للسيدات|w"], ["ben aknoun women", "نجم بن عكنون للسيدات|w"], ["js kabylie women", "شبيبه القبائل للسيدات|w"], ["paradou ac women", "نادي بارادو للسيدات|w"], ["sl benfica women", "بنفيكا للسيدات|w"], ["san marino women", "سان مارينو للسيدات|w"], ["zamalek sc women", "السمالك للسيدات|w"], ["fc cologne women", "كولن للسيدات|w"], ["aek athens women", "ايك اسينا للسيدات|w"], ["az alkmaar women", "الكمار للسيدات|w"], ["al ettifaq women", "الاتفاق للسيدات|w"], ["al merrikh women", "المريخ للسيدات|w"], ["al qadsiah women", "القادسيه للسيدات|w"], ["al taawoun women", "التعاون للسيدات|w"], ["bodo glimt women", "بودو غليمت للسيدات|w"], ["cs sfaxien women", "النادي السفاقسي للسيدات|w"], ["cabo verde women", "الراس الاخضر للسيدات|w"], ["cape verde women", "الراس الاخضر للسيدات|w"], ["costa rica women", "كوستاريكا للسيدات|w"], ["las palmas women", "لاس بالماس للسيدات|w"], ["rs berkane women", "نهضه بركان للسيدات|w"], ["east timor women", "تيمور الشرقيه للسيدات|w"], ["al faisaly women", "الفيسلي للسيدات|w"], ["al khaleej women", "الخليج للسيدات|w"], ["al kholood women", "الخلود للسيدات|w"], ["al diriyah women", "الدرعيه للسيدات|w"], ["stoke city women", "ستوك سيتي للسيدات|w"], ["luton town women", "لوتون تاون للسيدات|w"], ["al ahli tripoli", "اهلي طرابلس"], ["1 fc heidenheim", "هايدنهايم"], ["modern sport fc", "مودرن سبورت"], ["west ham united", "وست هام يونايتد"], ["etoile du sahel", "النجم الساحلي"], ["fc bayern women", "بايرن ميونخ للسيدات|w"], ["lille osc women", "ليل للسيدات|w"], ["aso chlef women", "جمعيه الشلف للسيدات|w"], ["us biskra women", "اتحاد بسكره للسيدات|w"], ["usm alger women", "اتحاد العاسمه للسيدات|w"], ["js saoura women", "شبيبه الساوره للسيدات|w"], ["al shabab women", "الشباب للسيدات|w"], ["al taawon women", "التعاون للسيدات|w"], ["como 1907 women", "كومو للسيدات|w"], ["fc nantes women", "نانت للسيدات|w"], ["hull city women", "هال سيتي للسيدات|w"], ["lask linz women", "لاسك لينتس للسيدات|w"], ["smouha sc women", "سموحه للسيدات|w"], ["viking fk women", "فيكينغ للسيدات|w"], ["sri lanka women", "سريلانكا للسيدات|w"], ["al riyadh women", "الرياض للسيدات|w"], ["sao paulo women", "ساو باولو للسيدات|w"], ["west brom women", "وست بروميتش البيون للسيدات|w"], ["real madrid cf", "ريال مدريد"], ["al hilal saudi", "الهلال"], ["al ahli jeddah", "الاهلي"], ["inter miami cf", "انتر ميامي"], ["man city women", "مانشستر سيتي للسيدات|w"], ["west ham women", "وست هام يونايتد للسيدات|w"], ["ac milan women", "ميلان للسيدات|w"], ["paris sg women", "باريس سان جيرمان للسيدات|w"], ["ogc nice women", "نيس للسيدات|w"], ["al hilal women", "الهلال للسيدات|w"], ["al nassr women", "النسر للسيدات|w"], ["es setif women", "وفاق سطيف للسيدات|w"], ["nc magra women", "نجم مقره للسيدات|w"], ["mc alger women", "مولوديه الجسائر للسيدات|w"], ["fc porto women", "بورتو للسيدات|w"], ["wydad ac women", "الوداد للسيدات|w"], ["congo dr women", "الكونغو الديمقراطيه للسيدات|w"], ["dr congo women", "الكونغو الديمقراطيه للسيدات|w"], ["es tunis women", "الترجي التونسي للسيدات|w"], ["st pauli women", "سانت باولي للسيدات|w"], ["mainz 05 women", "ماينس للسيدات|w"], ["le havre women", "لوهافر للسيدات|w"], ["us lecce women", "ليتشي للسيدات|w"], ["paris fc women", "باريس اف سي للسيدات|w"], ["sabah fc women", "سباح للسيدات|w"], ["sabah fk women", "سباح للسيدات|w"], ["simba sc women", "سيمبا للسيدات|w"], ["al fateh women", "الفتح للسيدات|w"], ["al fayha women", "الفيحاء للسيدات|w"], ["al hazem women", "الحسم للسيدات|w"], ["celta de vigo", "سيلتا فيغو"], ["al ittihad fc", "الاتحاد"], ["es ben aknoun", "نجم بن عكنون"], ["cote d ivoire", "كوت ديفوار"], ["aek athens fc", "ايك اسينا"], ["wadi degla fc", "وادي دجله"], ["abo qir semad", "ابو قير للاسمده"], ["vasco da gama", "فاسكو دا غاما"], ["man utd women", "مانشستر يونايتد للسيدات|w"], ["as roma women", "روما للسيدات|w"], ["rc lens women", "لانس للسيدات|w"], ["al ahli women", "الاهلي للسيدات|w"], ["mc oran women", "مولوديه وهران للسيدات|w"], ["ir iran women", "ايران للسيدات|w"], ["al ahly women", "الاهلي المسري للسيدات|w"], ["el ahly women", "الاهلي المسري للسيدات|w"], ["raja ca women", "الرجاء للسيدات|w"], ["al hazm women", "الحسم للسيدات|w"], ["neom sc women", "نيوم للسيدات|w"], ["al hilal sfc", "الهلال"], ["mc el bayadh", "مولوديه البيض"], ["fsv mainz 05", "ماينس"], ["as far women", "الجيش الملكي للسيدات|w"], ["al nassr fc", "النسر"], ["al ahli sfc", "الاهلي"], ["fc st pauli", "سانت باولي"], ["el gouna fc", "الجونه"], ["al masry sc", "المسري"], ["al fateh fc", "الفتح"], ["js el biar", "شبيبه الابيار"], ["al ahly sc", "الاهلي المسري"], ["el ahly sc", "الاهلي المسري"], ["paris s g", "باريس سان جيرمان"], ["1 fc koln", "كولن"], ["p s g", "باريس سان جيرمان"], ["borussia monchengladbach", "بوروسيا مونشنغلادباخ"], ["wolverhampton wanderers", "وولفرهامبتون"], ["independiente rivadavia", "انديبندينتي ريفادافيا"], ["atletico independiente", "انديبندينتي"], ["internazionale milano", "انتر ميلان"], ["monchengladbach women", "بوروسيا مونشنغلادباخ للسيدات|w"], ["eintracht frankfurt", "اينتراخت فرانكفورت"], ["olympique marseille", "مارسيليا"], ["feyenoord rotterdam", "فاينورد"], ["sheffield wednesday", "شيفيلد وينسداي"], ["wolverhampton women", "وولفرهامبتون للسيدات|w"], ["liechtenstein women", "ليختنشتاين للسيدات|w"], ["independiente women", "انديبندينتي للسيدات|w"], ["middlesbrough women", "ميدلسبره للسيدات|w"], ["olympique lyonnais", "ليون"], ["bosnia herzegovina", "البوسنه والهرسك"], ["ceramica cleopatra", "سيراميكا كليوباترا"], ["dominican republic", "جمهوريه الدومينيكان"], ["manchester united", "مانشستر يونايتد"], ["tottenham hotspur", "توتنهام"], ["nottingham forest", "نوتنغهام فورست"], ["borussia dortmund", "بوروسيا دورتموند"], ["equatorial guinea", "غينيا الاستوائيه"], ["mamelodi sundowns", "ماميلودي سنداونس"], ["slovan bratislava", "سلوفان براتيسلافا"], ["racing avellaneda", "راسينغ كلوب"], ["charlton athletic", "تشارلتون اسلتيك"], ["bournemouth women", "بورنموس للسيدات|w"], ["galatasaray women", "غلطه سراي للسيدات|w"], ["netherlands women", "هولندا للسيدات|w"], ["switzerland women", "سويسرا للسيدات|w"], ["southampton women", "ساوسهامبتون للسيدات|w"], ["afghanistan women", "افغانستان للسيدات|w"], ["corinthians women", "كورينسيانس للسيدات|w"], ["estudiantes women", "استوديانتس للسيدات|w"], ["bayer leverkusen", "باير ليفركوسن"], ["wydad casablanca", "الوداد"], ["deportivo alaves", "الافيس"], ["newcastle united", "نيوكاسل يونايتد"], ["northern ireland", "ايرلندا الشماليه"], ["kahrbaa ismailia", "كهرباء الاسماعيليه"], ["racing santander", "راسينغ سانتاندير"], ["shakhtar donetsk", "شاختار دونيتسك"], ["atletico mineiro", "اتلتيكو مينيرو"], ["blackburn rovers", "بلاكبيرن روفرس"], ["sheffield united", "شيفيلد يونايتد"], ["villarreal women", "فياريال للسيدات|w"], ["manchester women", "مانشستر سيتي للسيدات|w"], ["nottingham women", "نوتنغهام فورست للسيدات|w"], ["sunderland women", "سندرلاند للسيدات|w"], ["fiorentina women", "فيورنتينا للسيدات|w"], ["leverkusen women", "باير ليفركوسن للسيدات|w"], ["temouchent women", "عين تموشنت للسيدات|w"], ["fenerbahce women", "فنربخشه للسيدات|w"], ["luxembourg women", "لوكسمبورغ للسيدات|w"], ["kazakhstan women", "كاساخستان للسيدات|w"], ["azerbaijan women", "اسربيجان للسيدات|w"], ["montenegro women", "الجبل الاسود للسيدات|w"], ["mauritania women", "موريتانيا للسيدات|w"], ["heidenheim women", "هايدنهايم للسيدات|w"], ["copenhagen women", "كوبنهاغن للسيدات|w"], ["equatorial women", "غينيا الاستوائيه للسيدات|w"], ["hoffenheim women", "هوفنهايم للسيدات|w"], ["madagascar women", "مدغشقر للسيدات|w"], ["mozambique women", "موسمبيق للسيدات|w"], ["olympiacos women", "اولمبياكوس للسيدات|w"], ["strasbourg women", "ستراسبورغ للسيدات|w"], ["uzbekistan women", "اوسبكستان للسيدات|w"], ["montserrat women", "مونتسيرات للسيدات|w"], ["martinique women", "مارتينيك للسيدات|w"], ["guadeloupe women", "غوادلوب للسيدات|w"], ["bangladesh women", "بنغلاديش للسيدات|w"], ["birmingham women", "برمنغهام سيتي للسيدات|w"], ["portsmouth women", "بورتسموس للسيدات|w"], ["atletico madrid", "اتلتيكو مدريد"], ["athletic bilbao", "اتلتيك بلباو"], ["manchester city", "مانشستر سيتي"], ["olympique akbou", "اولمبي اقبو"], ["mouloudia alger", "مولوديه الجسائر"], ["sporting lisbon", "سبورتينغ لشبونه"], ["north macedonia", "مقدونيا الشماليه"], ["raja casablanca", "الرجاء"], ["esperance tunis", "الترجي التونسي"], ["orlando pirates", "اورلاندو بايرتس"], ["asyut petroleum", "بترول اسيوط"], ["real valladolid", "بلد الوليد"], ["trinidad tobago", "ترينيداد وتوباغو"], ["antigua barbuda", "انتيغوا وباربودا"], ["solomon islands", "جسر سليمان"], ["birmingham city", "برمنغهام سيتي"], ["plymouth argyle", "بليموس ارغايل"], ["barcelona women", "برشلونه للسيدات|w"], ["liverpool women", "ليفربول للسيدات|w"], ["tottenham women", "توتنهام للسيدات|w"], ["newcastle women", "نيوكاسل للسيدات|w"], ["brentford women", "برينتفورد للسيدات|w"], ["eintracht women", "اينتراخت فرانكفورت للسيدات|w"], ["frankfurt women", "اينتراخت فرانكفورت للسيدات|w"], ["marseille women", "مارسيليا للسيدات|w"], ["olympique women", "اولمبي اقبو للسيدات|w"], ["mouloudia women", "مولوديه الجسائر للسيدات|w"], ["lithuania women", "ليتوانيا للسيدات|w"], ["gibraltar women", "جبل طارق للسيدات|w"], ["australia women", "استراليا للسيدات|w"], ["palestine women", "فلسطين للسيدات|w"], ["argentina women", "الارجنتين للسيدات|w"], ["esperance women", "الترجي للسيدات|w"], ["deportivo women", "الافيس للسيدات|w"], ["cremonese women", "كريمونيسي للسيدات|w"], ["feyenoord women", "فاينورد للسيدات|w"], ["frosinone women", "فروسينوني للسيدات|w"], ["hamburger women", "هامبورغ للسيدات|w"], ["leicester women", "ليستر سيتي للسيدات|w"], ["stuttgart women", "شتوتغارت للسيدات|w"], ["venezuela women", "فنسويلا للسيدات|w"], ["wolfsburg women", "فولفسبورغ للسيدات|w"], ["guatemala women", "غواتيمالا للسيدات|w"], ["nicaragua women", "نيكاراغوا للسيدات|w"], ["dominican women", "جمهوريه الدومينيكان للسيدات|w"], ["blackburn women", "بلاكبيرن روفرس للسيدات|w"], ["sheffield women", "شيفيلد يونايتد للسيدات|w"], ["crystal palace", "كريستال بالاس"], ["bayern munchen", "بايرن ميونخ"], ["olympique lyon", "ليون"], ["cs constantine", "شباب قسنطينه"], ["galatasaray sk", "غلطه سراي"], ["korea republic", "كوريا الجنوبيه"], ["czech republic", "التشيك"], ["leicester city", "ليستر سيتي"], ["rayo vallecano", "رايو فاليكانو"], ["stade brestois", "بريست"], ["young africans", "يانغ افريكانس"], ["cayman islands", "جسر كايمان"], ["american samoa", "ساموا الامريكيه"], ["estudiantes rc", "استوديانتس ريو كوارتو"], ["atletico women", "اتلتيكو مدريد للسيدات|w"], ["athletic women", "اتلتيك بلباو للسيدات|w"], ["valencia women", "فالنسيا للسيدات|w"], ["brighton women", "برايتون للسيدات|w"], ["juventus women", "يوفنتوس للسيدات|w"], ["atalanta women", "اتالانتا للسيدات|w"], ["borussia women", "بوروسيا دورتموند للسيدات|w"], ["dortmund women", "بوروسيا دورتموند للسيدات|w"], ["sporting women", "سبورتينغ لشبونه للسيدات|w"], ["cameroon women", "الكاميرون للسيدات|w"], ["bulgaria women", "بلغاريا للسيدات|w"], ["portugal women", "البرتغال للسيدات|w"], ["scotland women", "اسكتلندا للسيدات|w"], ["colombia women", "كولومبيا للسيدات|w"], ["paraguay women", "باراغواي للسيدات|w"], ["augsburg women", "اوغسبورغ للسيدات|w"], ["besiktas women", "بشكتاش للسيدات|w"], ["gladbach women", "بوروسيا مونشنغلادباخ للسيدات|w"], ["botswana women", "بوتسوانا للسيدات|w"], ["cagliari women", "كالياري للسيدات|w"], ["coventry women", "كوفنتري سيتي للسيدات|w"], ["espanyol women", "اسبانيول للسيدات|w"], ["freiburg women", "فرايبورغ للسيدات|w"], ["honduras women", "هندوراس للسيدات|w"], ["republic women", "ايرلندا للسيدات|w"], ["mallorca women", "مايوركا للسيدات|w"], ["mamelodi women", "ماميلودي سنداونس للسيدات|w"], ["northern women", "ايرلندا الشماليه للسيدات|w"], ["pyramids women", "بيراميدس للسيدات|w"], ["national women", "البنك الاهلي للسيدات|w"], ["ceramica women", "سيراميكا كليوباترا للسيدات|w"], ["petrojet women", "بتروجيت للسيدات|w"], ["sassuolo women", "ساسولو للسيدات|w"], ["shakhtar women", "شاختار دونيتسك للسيدات|w"], ["slovakia women", "سلوفاكيا للسيدات|w"], ["slovenia women", "سلوفينيا للسيدات|w"], ["tanzania women", "تنسانيا للسيدات|w"], ["toulouse women", "تولوس للسيدات|w"], ["zimbabwe women", "سيمبابوي للسيدات|w"], ["trinidad women", "ترينيداد وتوباغو للسيدات|w"], ["suriname women", "سورينام للسيدات|w"], ["barbados women", "باربادوس للسيدات|w"], ["dominica women", "دومينيكا للسيدات|w"], ["anguilla women", "انغويلا للسيدات|w"], ["pakistan women", "باكستان للسيدات|w"], ["cambodia women", "كمبوديا للسيدات|w"], ["mongolia women", "منغوليا للسيدات|w"], ["maldives women", "جسر المالديف للسيدات|w"], ["american women", "ساموا الامريكيه للسيدات|w"], ["kiribati women", "كيريباتي للسيدات|w"], ["millwall women", "ميلوول للسيدات|w"], ["charlton women", "تشارلتون اسلتيك للسيدات|w"], ["plymouth women", "بليموس ارغايل للسيدات|w"], ["athletic club", "اتلتيك بلباو"], ["real sociedad", "ريال سوسيداد"], ["bayern munich", "بايرن ميونخ"], ["psv eindhoven", "بي اس في ايندهوفن"], ["cr temouchent", "شباب عين تموشنت"], ["usm khenchela", "اتحاد خنشله"], ["cr belouizdad", "شباب بلوسداد"], ["es mostaganem", "ترجي مستغانم"], ["fenerbahce sk", "فنربخشه"], ["faroe islands", "جسر فارو"], ["united states", "الولايات المتحده"], ["saint etienne", "سانت اتيان"], ["fc copenhagen", "كوبنهاغن"], ["coventry city", "كوفنتري سيتي"], ["dinamo zagreb", "دينامو سغرب"], ["hellas verona", "هيلاس فيرونا"], ["national bank", "البنك الاهلي"], ["petrojet suez", "بتروجيت"], ["rc strasbourg", "ستراسبورغ"], ["stade rennais", "رين"], ["slavia prague", "سلافيا براغ"], ["vfb stuttgart", "شتوتغارت"], ["vfl wolfsburg", "فولفسبورغ"], ["werder bremen", "فيردر بريمن"], ["saint vincent", "سانت فنسنت والغرينادين"], ["french guiana", "غويانا الفرنسيه"], ["new caledonia", "كاليدونيا الجديده"], ["oxford united", "اوكسفورد يونايتد"], ["sevilla women", "اشبيليه للسيدات|w"], ["levante women", "ليفانتي للسيدات|w"], ["osasuna women", "اوساسونا للسيدات|w"], ["arsenal women", "ارسنال للسيدات|w"], ["chelsea women", "تشيلسي للسيدات|w"], ["everton women", "ايفرتون للسيدات|w"], ["crystal women", "كريستال بالاس للسيدات|w"], ["burnley women", "بيرنلي للسيدات|w"], ["bologna women", "بولونيا للسيدات|w"], ["leipzig women", "لايبسيغ للسيدات|w"], ["ittihad women", "الاتحاد للسيدات|w"], ["algeria women", "الجسائر للسيدات|w"], ["qarabag women", "قره باغ للسيدات|w"], ["paradou women", "نادي بارادو للسيدات|w"], ["benfica women", "بنفيكا للسيدات|w"], ["morocco women", "المغرب للسيدات|w"], ["tunisia women", "تونس للسيدات|w"], ["senegal women", "السنغال للسيدات|w"], ["nigeria women", "نيجيريا للسيدات|w"], ["andorra women", "اندورا للسيدات|w"], ["moldova women", "مولدوفا للسيدات|w"], ["armenia women", "ارمينيا للسيدات|w"], ["belarus women", "بيلاروسيا للسيدات|w"], ["estonia women", "استونيا للسيدات|w"], ["turkiye women", "تركيا للسيدات|w"], ["england women", "انجلترا للسيدات|w"], ["germany women", "المانيا للسيدات|w"], ["belgium women", "بلجيكا للسيدات|w"], ["croatia women", "كرواتيا للسيدات|w"], ["denmark women", "الدنمارك للسيدات|w"], ["austria women", "النمسا للسيدات|w"], ["ukraine women", "اوكرانيا للسيدات|w"], ["uruguay women", "الاوروغواي للسيدات|w"], ["ecuador women", "الاكوادور للسيدات|w"], ["zamalek women", "السمالك للسيدات|w"], ["albania women", "البانيا للسيدات|w"], ["auxerre women", "اوكسير للسيدات|w"], ["bahrain women", "البحرين للسيدات|w"], ["bolivia women", "بوليفيا للسيدات|w"], ["burkina women", "بوركينا فاسو للسيدات|w"], ["comoros women", "جسر القمر للسيدات|w"], ["curacao women", "كوراساو للسيدات|w"], ["czechia women", "التشيك للسيدات|w"], ["finland women", "فنلندا للسيدات|w"], ["georgia women", "جورجيا للسيدات|w"], ["hamburg women", "هامبورغ للسيدات|w"], ["hungary women", "المجر للسيدات|w"], ["iceland women", "ايسلندا للسيدات|w"], ["ipswich women", "ايبسويتش تاون للسيدات|w"], ["ireland women", "ايرلندا للسيدات|w"], ["jamaica women", "جامايكا للسيدات|w"], ["lebanon women", "لبنان للسيدات|w"], ["leganes women", "ليغانيس للسيدات|w"], ["lorient women", "لوريان للسيدات|w"], ["orlando women", "اورلاندو بايرتس للسيدات|w"], ["olympic women", "اولمبي القناه للسيدات|w"], ["kahrbaa women", "كهرباء الاسماعيليه للسيدات|w"], ["romania women", "رومانيا للسيدات|w"], ["udinese women", "اودينيسي للسيدات|w"], ["venezia women", "فينيسيا للسيدات|w"], ["antigua women", "انتيغوا وباربودا للسيدات|w"], ["bermuda women", "برمودا للسيدات|w"], ["grenada women", "غرينادا للسيدات|w"], ["bahamas women", "جسر البهاما للسيدات|w"], ["british women", "جسر فيرجن البريطانيه للسيدات|w"], ["bonaire women", "بونير للسيدات|w"], ["myanmar women", "ميانمار للسيدات|w"], ["solomon women", "جسر سليمان للسيدات|w"], ["vanuatu women", "فانواتو للسيدات|w"], ["diriyah women", "الدرعيه للسيدات|w"], ["norwich women", "نورويتش سيتي للسيدات|w"], ["preston women", "بريستون نورس اند للسيدات|w"], ["swansea women", "سوانسي سيتي للسيدات|w"], ["watford women", "واتفورد للسيدات|w"], ["wrexham women", "ريكسهام للسيدات|w"], ["bristol women", "بريستول سيتي للسيدات|w"], ["cardiff women", "كارديف سيتي للسيدات|w"], ["fc barcelona", "برشلونه"], ["nottm forest", "نوتنغهام فورست"], ["leeds united", "ليدس يونايتد"], ["south africa", "جنوب افريقيا"], ["saudi arabia", "السعوديه"], ["union berlin", "يونيون برلين"], ["al qadisiyah", "القادسيه"], ["burkina faso", "بوركينا فاسو"], ["hamburger sv", "هامبورغ"], ["ipswich town", "ايبسويتش تاون"], ["rcd mallorca", "مايوركا"], ["modern sport", "مودرن سبورت"], ["stade malien", "الملعب المالي"], ["turks caicos", "جسر توركس وكايكوس"], ["sint maarten", "سينت مارتن"], ["saint martin", "سان مارتن"], ["cook islands", "جسر كوك"], ["diriyah club", "الدرعيه"], ["boca juniors", "بوكا جونيورس"], ["derby county", "ديربي كاونتي"], ["norwich city", "نورويتش سيتي"], ["swansea city", "سوانسي سيتي"], ["bristol city", "بريستول سيتي"], ["cardiff city", "كارديف سيتي"], ["atleti women", "اتلتيكو مدريد للسيدات|w"], ["getafe women", "خيتافي للسيدات|w"], ["girona women", "جيرونا للسيدات|w"], ["fulham women", "فولهام للسيدات|w"], ["wolves women", "وولفرهامبتون للسيدات|w"], ["napoli women", "نابولي للسيدات|w"], ["bayern women", "بايرن ميونخ للسيدات|w"], ["monaco women", "موناكو للسيدات|w"], ["celtic women", "سلتيك للسيدات|w"], ["cyprus women", "قبرس للسيدات|w"], ["latvia women", "لاتفيا للسيدات|w"], ["kosovo women", "كوسوفو للسيدات|w"], ["turkey women", "تركيا للسيدات|w"], ["jordan women", "الاردن للسيدات|w"], ["united women", "الامارات للسيدات|w"], ["france women", "فرنسا للسيدات|w"], ["norway women", "النرويج للسيدات|w"], ["poland women", "بولندا للسيدات|w"], ["sweden women", "السويد للسيدات|w"], ["serbia women", "سربيا للسيدات|w"], ["brazil women", "البراسيل للسيدات|w"], ["mexico women", "المكسيك للسيدات|w"], ["canada women", "كندا للسيدات|w"], ["alaves women", "الافيس للسيدات|w"], ["angers women", "انجيه للسيدات|w"], ["angola women", "انغولا للسيدات|w"], ["bosnia women", "البوسنه والهرسك للسيدات|w"], ["dinamo women", "دينامو سغرب للسيدات|w"], ["empoli women", "امبولي للسيدات|w"], ["greece women", "اليونان للسيدات|w"], ["guinea women", "غينيا للسيدات|w"], ["hellas women", "هيلاس فيرونا للسيدات|w"], ["verona women", "هيلاس فيرونا للسيدات|w"], ["kairat women", "كايرات للسيدات|w"], ["kuwait women", "الكويت للسيدات|w"], ["panama women", "بنما للسيدات|w"], ["smouha women", "سموحه للسيدات|w"], ["modern women", "مودرن سبورت للسيدات|w"], ["racing women", "راسينغ سانتاندير للسيدات|w"], ["rennes women", "رين للسيدات|w"], ["russia women", "روسيا للسيدات|w"], ["slavia women", "سلافيا براغ للسيدات|w"], ["slovan women", "سلوفان براتيسلافا للسيدات|w"], ["torino women", "تورينو للسيدات|w"], ["uganda women", "اوغندا للسيدات|w"], ["viking women", "فيكينغ للسيدات|w"], ["werder women", "فيردر بريمن للسيدات|w"], ["zambia women", "سامبيا للسيدات|w"], ["etoile women", "النجم الساحلي للسيدات|w"], ["guyana women", "غويانا للسيدات|w"], ["belize women", "بليس للسيدات|w"], ["puerto women", "بورتوريكو للسيدات|w"], ["cayman women", "جسر كايمان للسيدات|w"], ["french women", "غويانا الفرنسيه للسيدات|w"], ["brunei women", "بروناي للسيدات|w"], ["taiwan women", "تايوان للسيدات|w"], ["bhutan women", "بوتان للسيدات|w"], ["tahiti women", "تاهيتي للسيدات|w"], ["tuvalu women", "توفالو للسيدات|w"], ["santos women", "سانتوس للسيدات|w"], ["gremio women", "غريميو للسيدات|w"], ["oxford women", "اوكسفورد يونايتد للسيدات|w"], ["queens women", "كوينس بارك رينجرس للسيدات|w"], ["real madrid", "ريال مدريد"], ["aston villa", "استون فيلا"], ["juventus fc", "يوفنتوس"], ["inter milan", "انتر ميلان"], ["atalanta bc", "اتالانتا"], ["mb rouissat", "مستقبل الرويسات"], ["mb rouisset", "مستقبل الرويسات"], ["sporting cp", "سبورتينغ لشبونه"], ["ivory coast", "كوت ديفوار"], ["south korea", "كوريا الجنوبيه"], ["fc augsburg", "اوغسبورغ"], ["club brugge", "كلوب بروج"], ["saint pauli", "سانت باولي"], ["inter miami", "انتر ميامي"], ["new zealand", "نيوسيلندا"], ["pyramids fc", "بيراميدس"], ["real oviedo", "ريال اوفييدو"], ["el salvador", "السلفادور"], ["saint lucia", "سانت لوسيا"], ["puerto rico", "بورتوريكو"], ["timor leste", "تيمور الشرقيه"], ["river plate", "ريفر بليت"], ["racing club", "راسينغ كلوب"], ["san lorenzo", "سان لورينسو"], ["barca women", "برشلونه للسيدات|w"], ["celta women", "سيلتا فيغو للسيدات|w"], ["spurs women", "توتنهام للسيدات|w"], ["aston women", "استون فيلا للسيدات|w"], ["nottm women", "نوتنغهام فورست للسيدات|w"], ["leeds women", "ليدس يونايتد للسيدات|w"], ["inter women", "انتر ميلان للسيدات|w"], ["milan women", "ميلان للسيدات|w"], ["lazio women", "لاتسيو للسيدات|w"], ["bayer women", "باير ليفركوسن للسيدات|w"], ["paris women", "باريس سان جيرمان للسيدات|w"], ["lille women", "ليل للسيدات|w"], ["porto women", "بورتو للسيدات|w"], ["egypt women", "مسر للسيدات|w"], ["ivory women", "كوت ديفوار للسيدات|w"], ["ghana women", "غانا للسيدات|w"], ["malta women", "مالطا للسيدات|w"], ["faroe women", "جسر فارو للسيدات|w"], ["north women", "مقدونيا الشماليه للسيدات|w"], ["south women", "جنوب افريقيا للسيدات|w"], ["libya women", "ليبيا للسيدات|w"], ["saudi women", "السعوديه للسيدات|w"], ["qatar women", "قطر للسيدات|w"], ["japan women", "اليابان للسيدات|w"], ["korea women", "كوريا الجنوبيه للسيدات|w"], ["syria women", "سوريا للسيدات|w"], ["spain women", "اسبانيا للسيدات|w"], ["italy women", "ايطاليا للسيدات|w"], ["wales women", "ويلس للسيدات|w"], ["chile women", "تشيلي للسيدات|w"], ["wydad women", "الوداد للسيدات|w"], ["union women", "يونيون برلين للسيدات|w"], ["saint women", "سانت اتيان للسيدات|w"], ["benin women", "بنين للسيدات|w"], ["china women", "السين للسيدات|w"], ["congo women", "الكونغو الديمقراطيه للسيدات|w"], ["costa women", "كوستاريكا للسيدات|w"], ["czech women", "التشيك للسيدات|w"], ["elche women", "التشي للسيدات|w"], ["mainz women", "ماينس للسيدات|w"], ["gabon women", "الغابون للسيدات|w"], ["genoa women", "جنوي للسيدات|w"], ["haiti women", "هايتي للسيدات|w"], ["kenya women", "كينيا للسيدات|w"], ["lecce women", "ليتشي للسيدات|w"], ["monza women", "مونسا للسيدات|w"], ["niger women", "النيجر للسيدات|w"], ["pafos women", "بافوس للسيدات|w"], ["parma women", "بارما للسيدات|w"], ["asyut women", "بترول اسيوط للسيدات|w"], ["ghazl women", "غسل المحله للسيدات|w"], ["sabah women", "سباح للسيدات|w"], ["simba women", "سيمبا للسيدات|w"], ["stade women", "بريست للسيدات|w"], ["sudan women", "السودان للسيدات|w"], ["yemen women", "اليمن للسيدات|w"], ["young women", "يانغ افريكانس للسيدات|w"], ["turks women", "جسر توركس وكايكوس للسيدات|w"], ["aruba women", "اروبا للسيدات|w"], ["nepal women", "نيبال للسيدات|w"], ["macau women", "ماكاو للسيدات|w"], ["timor women", "تيمور الشرقيه للسيدات|w"], ["papua women", "بابوا غينيا الجديده للسيدات|w"], ["samoa women", "ساموا للسيدات|w"], ["tonga women", "تونغا للسيدات|w"], ["vasco women", "فاسكو دا غاما للسيدات|w"], ["river women", "ريفر بليت للسيدات|w"], ["stoke women", "ستوك سيتي للسيدات|w"], ["derby women", "ديربي كاونتي للسيدات|w"], ["luton women", "لوتون تاون للسيدات|w"], ["real betis", "ريال بيتيس"], ["celta vigo", "سيلتا فيغو"], ["man united", "مانشستر يونايتد"], ["ssc napoli", "نابولي"], ["rb leipzig", "لايبسيغ"], ["losc lille", "ليل"], ["al ittihad", "الاتحاد"], ["qarabag fk", "قره باغ"], ["ben aknoun", "نجم بن عكنون"], ["js kabylie", "شبيبه القبائل"], ["paradou ac", "نادي بارادو"], ["sl benfica", "بنفيكا"], ["san marino", "سان مارينو"], ["zamalek sc", "السمالك"], ["fc cologne", "كولن"], ["aek athens", "ايك اسينا"], ["az alkmaar", "الكمار"], ["al ettifaq", "الاتفاق"], ["al merrikh", "المريخ"], ["al qadsiah", "القادسيه"], ["al taawoun", "التعاون"], ["bodo glimt", "بودو غليمت"], ["cs sfaxien", "النادي السفاقسي"], ["cabo verde", "الراس الاخضر"], ["cape verde", "الراس الاخضر"], ["costa rica", "كوستاريكا"], ["las palmas", "لاس بالماس"], ["wadi degla", "وادي دجله"], ["rs berkane", "نهضه بركان"], ["east timor", "تيمور الشرقيه"], ["al faisaly", "الفيسلي"], ["al khaleej", "الخليج"], ["al kholood", "الخلود"], ["al diriyah", "الدرعيه"], ["stoke city", "ستوك سيتي"], ["luton town", "لوتون تاون"], ["real women", "ريال مدريد للسيدات|w"], ["west women", "وست هام يونايتد للسيدات|w"], ["roma women", "روما للسيدات|w"], ["lyon women", "ليون للسيدات|w"], ["losc women", "ليل للسيدات|w"], ["nice women", "نيس للسيدات|w"], ["lens women", "لانس للسيدات|w"], ["usma women", "اتحاد العاسمه للسيدات|w"], ["ajax women", "اياكس للسيدات|w"], ["cote women", "كوت ديفوار للسيدات|w"], ["mali women", "مالي للسيدات|w"], ["iraq women", "العراق للسيدات|w"], ["iran women", "ايران للسيدات|w"], ["oman women", "عمان للسيدات|w"], ["peru women", "بيرو للسيدات|w"], ["raja women", "الرجاء للسيدات|w"], ["koln women", "كولن للسيدات|w"], ["bodo women", "بودو غليمت للسيدات|w"], ["cabo women", "الراس الاخضر للسيدات|w"], ["cape women", "الراس الاخضر للسيدات|w"], ["club women", "كلوب بروج للسيدات|w"], ["como women", "كومو للسيدات|w"], ["hull women", "هال سيتي للسيدات|w"], ["lask women", "لاسك لينتس للسيدات|w"], ["metz women", "ميتس للسيدات|w"], ["pisa women", "بيسا للسيدات|w"], ["wadi women", "وادي دجله للسيدات|w"], ["tala women", "طلائع الجيش للسيدات|w"], ["rayo women", "رايو فاليكانو للسيدات|w"], ["togo women", "توغو للسيدات|w"], ["cuba women", "كوبا للسيدات|w"], ["sint women", "سينت مارتن للسيدات|w"], ["laos women", "لاوس للسيدات|w"], ["east women", "تيمور الشرقيه للسيدات|w"], ["guam women", "غوام للسيدات|w"], ["fiji women", "فيجي للسيدات|w"], ["cook women", "جسر كوك للسيدات|w"], ["abha women", "ابها للسيدات|w"], ["neom women", "نيوم للسيدات|w"], ["boca women", "بوكا جونيورس للسيدات|w"], ["fc bayern", "بايرن ميونخ"], ["lille osc", "ليل"], ["aso chlef", "جمعيه الشلف"], ["us biskra", "اتحاد بسكره"], ["usm alger", "اتحاد العاسمه"], ["js saoura", "شبيبه الساوره"], ["al shabab", "الشباب"], ["al taawon", "التعاون"], ["como 1907", "كومو"], ["fc nantes", "نانت"], ["hull city", "هال سيتي"], ["lask linz", "لاسك لينتس"], ["smouha sc", "سموحه"], ["viking fk", "فيكينغ"], ["sri lanka", "سريلانكا"], ["al riyadh", "الرياض"], ["sao paulo", "ساو باولو"], ["west brom", "وست بروميتش البيون"], ["man women", "مانشستر سيتي للسيدات|w"], ["ssc women", "نابولي للسيدات|w"], ["bvb women", "بوروسيا دورتموند للسيدات|w"], ["psg women", "باريس سان جيرمان للسيدات|w"], ["ogc women", "نيس للسيدات|w"], ["aso women", "جمعيه الشلف للسيدات|w"], ["psv women", "بي اس في ايندهوفن للسيدات|w"], ["ess women", "وفاق سطيف للسيدات|w"], ["ben women", "نجم بن عكنون للسيدات|w"], ["usm women", "اتحاد خنشله للسيدات|w"], ["mca women", "مولوديه الجسائر للسيدات|w"], ["crb women", "شباب بلوسداد للسيدات|w"], ["jsk women", "شبيبه القبائل للسيدات|w"], ["csc women", "شباب قسنطينه للسيدات|w"], ["san women", "سان مارينو للسيدات|w"], ["usa women", "الولايات المتحده للسيدات|w"], ["aek women", "ايك اسينا للسيدات|w"], ["fsv women", "ماينس للسيدات|w"], ["las women", "لاس بالماس للسيدات|w"], ["rcd women", "مايوركا للسيدات|w"], ["new women", "نيوسيلندا للسيدات|w"], ["abo women", "ابو قير للاسمده للسيدات|w"], ["red women", "سالسبورغ للسيدات|w"], ["vfb women", "شتوتغارت للسيدات|w"], ["vfl women", "فولفسبورغ للسيدات|w"], ["sri women", "سريلانكا للسيدات|w"], ["sao women", "ساو باولو للسيدات|w"], ["qpr women", "كوينس بارك رينجرس للسيدات|w"], ["man city", "مانشستر سيتي"], ["west ham", "وست هام يونايتد"], ["ac milan", "ميلان"], ["paris sg", "باريس سان جيرمان"], ["ogc nice", "نيس"], ["al hilal", "الهلال"], ["al nassr", "النسر"], ["es setif", "وفاق سطيف"], ["nc magra", "نجم مقره"], ["mc alger", "مولوديه الجسائر"], ["fc porto", "بورتو"], ["wydad ac", "الوداد"], ["congo dr", "الكونغو الديمقراطيه"], ["dr congo", "الكونغو الديمقراطيه"], ["es tunis", "الترجي التونسي"], ["st pauli", "سانت باولي"], ["mainz 05", "ماينس"], ["le havre", "لوهافر"], ["us lecce", "ليتشي"], ["paris fc", "باريس اف سي"], ["el gouna", "الجونه"], ["al masry", "المسري"], ["sabah fc", "سباح"], ["sabah fk", "سباح"], ["simba sc", "سيمبا"], ["al fateh", "الفتح"], ["al fayha", "الفيحاء"], ["al hazem", "الحسم"], ["ac women", "ميلان للسيدات|w"], ["as women", "روما للسيدات|w"], ["rb women", "لايبسيغ للسيدات|w"], ["om women", "مارسيليا للسيدات|w"], ["ol women", "ليون للسيدات|w"], ["rc women", "لانس للسيدات|w"], ["al women", "الهلال للسيدات|w"], ["js women", "شبيبه الابيار للسيدات|w"], ["es women", "وفاق سطيف للسيدات|w"], ["cr women", "شباب عين تموشنت للسيدات|w"], ["mb women", "مستقبل الرويسات للسيدات|w"], ["us women", "اتحاد بسكره للسيدات|w"], ["nc women", "نجم مقره للسيدات|w"], ["mc women", "مولوديه البيض للسيدات|w"], ["cs women", "شباب قسنطينه للسيدات|w"], ["sl women", "بنفيكا للسيدات|w"], ["ir women", "ايران للسيدات|w"], ["az women", "الكمار للسيدات|w"], ["fc women", "اوغسبورغ للسيدات|w"], ["dr women", "الكونغو الديمقراطيه للسيدات|w"], ["st women", "سانت باولي للسيدات|w"], ["le women", "لوهافر للسيدات|w"], ["el women", "الجونه للسيدات|w"], ["rs women", "نهضه بركان للسيدات|w"], ["sk women", "سلوفان براتيسلافا للسيدات|w"], ["man utd", "مانشستر يونايتد"], ["as roma", "روما"], ["rc lens", "لانس"], ["al ahli", "الاهلي"], ["mc oran", "مولوديه وهران"], ["ir iran", "ايران"], ["al ahly", "الاهلي المسري"], ["el ahly", "الاهلي المسري"], ["raja ca", "الرجاء"], ["al hazm", "الحسم"], ["neom sc", "نيوم"], ["p women", "باريس سان جيرمان للسيدات|w"], ["1 women", "هايدنهايم للسيدات|w"], ["u women", "جسر فيرجن الامريكيه للسيدات|w"], ["as far", "الجيش الملكي"], ["monchengladbach", "بوروسيا مونشنغلادباخ"], ["wolverhampton", "وولفرهامبتون"], ["liechtenstein", "ليختنشتاين"], ["independiente", "انديبندينتي"], ["middlesbrough", "ميدلسبره"], ["bournemouth", "بورنموس"], ["galatasaray", "غلطه سراي"], ["netherlands", "هولندا"], ["switzerland", "سويسرا"], ["southampton", "ساوسهامبتون"], ["afghanistan", "افغانستان"], ["corinthians", "كورينسيانس"], ["estudiantes", "استوديانتس ريو كوارتو"], ["villarreal", "فياريال"], ["sunderland", "سندرلاند"], ["fiorentina", "فيورنتينا"], ["leverkusen", "باير ليفركوسن"], ["belouizdad", "شباب بلوسداد"], ["fenerbahce", "فنربخشه"], ["luxembourg", "لوكسمبورغ"], ["kazakhstan", "كاساخستان"], ["azerbaijan", "اسربيجان"], ["montenegro", "الجبل الاسود"], ["mauritania", "موريتانيا"], ["heidenheim", "هايدنهايم"], ["copenhagen", "كوبنهاغن"], ["hoffenheim", "هوفنهايم"], ["madagascar", "مدغشقر"], ["mozambique", "موسمبيق"], ["olympiacos", "اولمبياكوس"], ["strasbourg", "ستراسبورغ"], ["uzbekistan", "اوسبكستان"], ["montserrat", "مونتسيرات"], ["martinique", "مارتينيك"], ["guadeloupe", "غوادلوب"], ["bangladesh", "بنغلاديش"], ["portsmouth", "بورتسموس"], ["barcelona", "برشلونه"], ["liverpool", "ليفربول"], ["tottenham", "توتنهام"], ["newcastle", "نيوكاسل"], ["brentford", "برينتفورد"], ["frankfurt", "اينتراخت فرانكفورت"], ["marseille", "مارسيليا"], ["lithuania", "ليتوانيا"], ["gibraltar", "جبل طارق"], ["australia", "استراليا"], ["palestine", "فلسطين"], ["argentina", "الارجنتين"], ["esperance", "الترجي"], ["cremonese", "كريمونيسي"], ["feyenoord", "فاينورد"], ["frosinone", "فروسينوني"], ["stuttgart", "شتوتغارت"], ["venezuela", "فنسويلا"], ["wolfsburg", "فولفسبورغ"], ["guatemala", "غواتيمالا"], ["nicaragua", "نيكاراغوا"], ["valencia", "فالنسيا"], ["brighton", "برايتون"], ["juventus", "يوفنتوس"], ["atalanta", "اتالانتا"], ["dortmund", "بوروسيا دورتموند"], ["cameroon", "الكاميرون"], ["bulgaria", "بلغاريا"], ["portugal", "البرتغال"], ["scotland", "اسكتلندا"], ["colombia", "كولومبيا"], ["paraguay", "باراغواي"], ["augsburg", "اوغسبورغ"], ["besiktas", "بشكتاش"], ["gladbach", "بوروسيا مونشنغلادباخ"], ["botswana", "بوتسوانا"], ["cagliari", "كالياري"], ["espanyol", "اسبانيول"], ["freiburg", "فرايبورغ"], ["honduras", "هندوراس"], ["mallorca", "مايوركا"], ["pyramids", "بيراميدس"], ["sassuolo", "ساسولو"], ["slovakia", "سلوفاكيا"], ["slovenia", "سلوفينيا"], ["tanzania", "تنسانيا"], ["toulouse", "تولوس"], ["zimbabwe", "سيمبابوي"], ["suriname", "سورينام"], ["barbados", "باربادوس"], ["dominica", "دومينيكا"], ["anguilla", "انغويلا"], ["pakistan", "باكستان"], ["cambodia", "كمبوديا"], ["mongolia", "منغوليا"], ["maldives", "جسر المالديف"], ["kiribati", "كيريباتي"], ["millwall", "ميلوول"], ["sevilla", "اشبيليه"], ["levante", "ليفانتي"], ["osasuna", "اوساسونا"], ["arsenal", "ارسنال"], ["chelsea", "تشيلسي"], ["everton", "ايفرتون"], ["burnley", "بيرنلي"], ["bologna", "بولونيا"], ["leipzig", "لايبسيغ"], ["ittihad", "الاتحاد"], ["algeria", "الجسائر"], ["qarabag", "قره باغ"], ["paradou", "نادي بارادو"], ["benfica", "بنفيكا"], ["morocco", "المغرب"], ["tunisia", "تونس"], ["senegal", "السنغال"], ["nigeria", "نيجيريا"], ["andorra", "اندورا"], ["moldova", "مولدوفا"], ["armenia", "ارمينيا"], ["belarus", "بيلاروسيا"], ["estonia", "استونيا"], ["turkiye", "تركيا"], ["england", "انجلترا"], ["germany", "المانيا"], ["belgium", "بلجيكا"], ["croatia", "كرواتيا"], ["denmark", "الدنمارك"], ["austria", "النمسا"], ["ukraine", "اوكرانيا"], ["uruguay", "الاوروغواي"], ["ecuador", "الاكوادور"], ["zamalek", "السمالك"], ["cologne", "كولن"], ["albania", "البانيا"], ["auxerre", "اوكسير"], ["bahrain", "البحرين"], ["bolivia", "بوليفيا"], ["comoros", "جسر القمر"], ["curacao", "كوراساو"], ["czechia", "التشيك"], ["finland", "فنلندا"], ["georgia", "جورجيا"], ["hamburg", "هامبورغ"], ["hungary", "المجر"], ["iceland", "ايسلندا"], ["ireland", "ايرلندا"], ["jamaica", "جامايكا"], ["lebanon", "لبنان"], ["leganes", "ليغانيس"], ["lorient", "لوريان"], ["romania", "رومانيا"], ["udinese", "اودينيسي"], ["venezia", "فينيسيا"], ["bermuda", "برمودا"], ["grenada", "غرينادا"], ["bahamas", "جسر البهاما"], ["bonaire", "بونير"], ["myanmar", "ميانمار"], ["vanuatu", "فانواتو"], ["diriyah", "الدرعيه"], ["watford", "واتفورد"], ["wrexham", "ريكسهام"], ["atleti", "اتلتيكو مدريد"], ["getafe", "خيتافي"], ["girona", "جيرونا"], ["fulham", "فولهام"], ["wolves", "وولفرهامبتون"], ["napoli", "نابولي"], ["bayern", "بايرن ميونخ"], ["monaco", "موناكو"], ["celtic", "سلتيك"], ["cyprus", "قبرس"], ["latvia", "لاتفيا"], ["kosovo", "كوسوفو"], ["turkey", "تركيا"], ["jordan", "الاردن"], ["france", "فرنسا"], ["norway", "النرويج"], ["poland", "بولندا"], ["sweden", "السويد"], ["serbia", "سربيا"], ["brazil", "البراسيل"], ["mexico", "المكسيك"], ["canada", "كندا"], ["alaves", "الافيس"], ["angers", "انجيه"], ["angola", "انغولا"], ["brugge", "كلوب بروج"], ["empoli", "امبولي"], ["nantes", "نانت"], ["greece", "اليونان"], ["guinea", "غينيا"], ["verona", "هيلاس فيرونا"], ["kairat", "كايرات"], ["kuwait", "الكويت"], ["panama", "بنما"], ["smouha", "سموحه"], ["rennes", "رين"], ["russia", "روسيا"], ["torino", "تورينو"], ["uganda", "اوغندا"], ["viking", "فيكينغ"], ["zambia", "سامبيا"], ["guyana", "غويانا"], ["belize", "بليس"], ["brunei", "بروناي"], ["taiwan", "تايوان"], ["bhutan", "بوتان"], ["tahiti", "تاهيتي"], ["tuvalu", "توفالو"], ["santos", "سانتوس"], ["gremio", "غريميو"], ["racing", "راسينغ كلوب"], ["barca", "برشلونه"], ["spurs", "توتنهام"], ["leeds", "ليدس يونايتد"], ["inter", "انتر ميلان"], ["milan", "ميلان"], ["lazio", "لاتسيو"], ["lille", "ليل"], ["porto", "بورتو"], ["egypt", "مسر"], ["ghana", "غانا"], ["malta", "مالطا"], ["faroe", "جسر فارو"], ["libya", "ليبيا"], ["qatar", "قطر"], ["japan", "اليابان"], ["syria", "سوريا"], ["spain", "اسبانيا"], ["italy", "ايطاليا"], ["wales", "ويلس"], ["chile", "تشيلي"], ["wydad", "الوداد"], ["benin", "بنين"], ["china", "السين"], ["elche", "التشي"], ["mainz", "ماينس"], ["gabon", "الغابون"], ["genoa", "جنوي"], ["haiti", "هايتي"], ["kenya", "كينيا"], ["lecce", "ليتشي"], ["monza", "مونسا"], ["niger", "النيجر"], ["pafos", "بافوس"], ["paris", "باريس اف سي"], ["parma", "بارما"], ["sabah", "سباح"], ["simba", "سيمبا"], ["sudan", "السودان"], ["yemen", "اليمن"], ["aruba", "اروبا"], ["nepal", "نيبال"], ["macau", "ماكاو"], ["samoa", "ساموا"], ["tonga", "تونغا"], ["roma", "روما"], ["lyon", "ليون"], ["nice", "نيس"], ["lens", "لانس"], ["usma", "اتحاد العاسمه"], ["ajax", "اياكس"], ["mali", "مالي"], ["iraq", "العراق"], ["iran", "ايران"], ["oman", "عمان"], ["peru", "بيرو"], ["raja", "الرجاء"], ["koln", "كولن"], ["como", "كومو"], ["lask", "لاسك لينتس"], ["metz", "ميتس"], ["pisa", "بيسا"], ["togo", "توغو"], ["cuba", "كوبا"], ["laos", "لاوس"], ["guam", "غوام"], ["fiji", "فيجي"], ["abha", "ابها"], ["neom", "نيوم"], ["bvb", "بوروسيا دورتموند"], ["psg", "باريس سان جيرمان"], ["psv", "بي اس في ايندهوفن"], ["ess", "وفاق سطيف"], ["mca", "مولوديه الجسائر"], ["crb", "شباب بلوسداد"], ["jsk", "شبيبه القبائل"], ["csc", "شباب قسنطينه"], ["usa", "الولايات المتحده"], ["qpr", "كوينس بارك رينجرس"], ["om", "مارسيليا"], ["ol", "ليون"]];
const MATCH_TEAMS_AR = [["بي اس في ايندهوفن للسيدات", "بي اس في ايندهوفن للسيدات|w"], ["سانت فنسنت والغرينادين للسيدات", "سانت فنسنت والغرينادين للسيدات|w"], ["استوديانتس ريو كوارتو للسيدات", "استوديانتس ريو كوارتو للسيدات|w"], ["جسر فيرجن البريطانيه للسيدات", "جسر فيرجن البريطانيه للسيدات|w"], ["جسر فيرجن الامريكيه للسيدات", "جسر فيرجن الامريكيه للسيدات|w"], ["بابوا غينيا الجديده للسيدات", "بابوا غينيا الجديده للسيدات|w"], ["وست بروميتش البيون للسيدات", "وست بروميتش البيون للسيدات|w"], ["يونيون سان جيلواس للسيدات", "يونيون سان جيلواس للسيدات|w"], ["جسر توركس وكايكوس للسيدات", "جسر توركس وكايكوس للسيدات|w"], ["كوينس بارك رينجرس للسيدات", "كوينس بارك رينجرس للسيدات|w"], ["باريس سان جيرمان للسيدات", "باريس سان جيرمان للسيدات|w"], ["سانت كيتس ونيفيس للسيدات", "سانت كيتس ونيفيس للسيدات|w"], ["بريستون نورس اند للسيدات", "بريستون نورس اند للسيدات|w"], ["شباب عين تموشنت للسيدات", "شباب عين تموشنت للسيدات|w"], ["ابو قير للاسمده للسيدات", "ابو قير للاسمده للسيدات|w"], ["وست هام يونايتد للسيدات", "وست هام يونايتد للسيدات|w"], ["فاسكو دا غاما للسيدات", "فاسكو دا غاما للسيدات|w"], ["نجم بن عكنون للسيدات", "نجم بن عكنون للسيدات|w"], ["باريس اف سي للسيدات", "باريس اف سي للسيدات|w"], ["بي اس في ايندهوفن", "بي اس في ايندهوفن"], ["انديبندينتي ريفادافيا للسيدات", "انديبندينتي ريفادافيا للسيدات|w"], ["بوروسيا مونشنغلادباخ للسيدات", "بوروسيا مونشنغلادباخ للسيدات|w"], ["الكونغو الديمقراطيه للسيدات", "الكونغو الديمقراطيه للسيدات|w"], ["جمهوريه الدومينيكان للسيدات", "جمهوريه الدومينيكان للسيدات|w"], ["اينتراخت فرانكفورت للسيدات", "اينتراخت فرانكفورت للسيدات|w"], ["سيراميكا كليوباترا للسيدات", "سيراميكا كليوباترا للسيدات|w"], ["كهرباء الاسماعيليه للسيدات", "كهرباء الاسماعيليه للسيدات|w"], ["سلوفان براتيسلافا للسيدات", "سلوفان براتيسلافا للسيدات|w"], ["كاليدونيا الجديده للسيدات", "كاليدونيا الجديده للسيدات|w"], ["بوروسيا دورتموند للسيدات", "بوروسيا دورتموند للسيدات|w"], ["مقدونيا الشماليه للسيدات", "مقدونيا الشماليه للسيدات|w"], ["الولايات المتحده للسيدات", "الولايات المتحده للسيدات|w"], ["غينيا الاستوائيه للسيدات", "غينيا الاستوائيه للسيدات|w"], ["ماميلودي سنداونس للسيدات", "ماميلودي سنداونس للسيدات|w"], ["ايرلندا الشماليه للسيدات", "ايرلندا الشماليه للسيدات|w"], ["الاتحاد السكندري للسيدات", "الاتحاد السكندري للسيدات|w"], ["راسينغ سانتاندير للسيدات", "راسينغ سانتاندير للسيدات|w"], ["ترينيداد وتوباغو للسيدات", "ترينيداد وتوباغو للسيدات|w"], ["انتيغوا وباربودا للسيدات", "انتيغوا وباربودا للسيدات|w"], ["اوكسفورد يونايتد للسيدات", "اوكسفورد يونايتد للسيدات|w"], ["مانشستر يونايتد للسيدات", "مانشستر يونايتد للسيدات|w"], ["مستقبل الرويسات للسيدات", "مستقبل الرويسات للسيدات|w"], ["مولوديه الجسائر للسيدات", "مولوديه الجسائر للسيدات|w"], ["سبورتينغ لشبونه للسيدات", "سبورتينغ لشبونه للسيدات|w"], ["الهلال السوداني للسيدات", "الهلال السوداني للسيدات|w"], ["البوسنه والهرسك للسيدات", "البوسنه والهرسك للسيدات|w"], ["النادي السفاقسي للسيدات", "النادي السفاقسي للسيدات|w"], ["نيوكاسل يونايتد للسيدات", "نيوكاسل يونايتد للسيدات|w"], ["اورلاندو بايرتس للسيدات", "اورلاندو بايرتس للسيدات|w"], ["المقاولون العرب للسيدات", "المقاولون العرب للسيدات|w"], ["غويانا الفرنسيه للسيدات", "غويانا الفرنسيه للسيدات|w"], ["ساموا الامريكيه للسيدات", "ساموا الامريكيه للسيدات|w"], ["تشارلتون اسلتيك للسيدات", "تشارلتون اسلتيك للسيدات|w"], ["سانت فنسنت والغرينادين", "سانت فنسنت والغرينادين"], ["نوتنغهام فورست للسيدات", "نوتنغهام فورست للسيدات|w"], ["كوريا الجنوبيه للسيدات", "كوريا الجنوبيه للسيدات|w"], ["الترجي التونسي للسيدات", "الترجي التونسي للسيدات|w"], ["شاختار دونيتسك للسيدات", "شاختار دونيتسك للسيدات|w"], ["اتلتيكو مينيرو للسيدات", "اتلتيكو مينيرو للسيدات|w"], ["بلاكبيرن روفرس للسيدات", "بلاكبيرن روفرس للسيدات|w"], ["شيفيلد يونايتد للسيدات", "شيفيلد يونايتد للسيدات|w"], ["شيفيلد وينسداي للسيدات", "شيفيلد وينسداي للسيدات|w"], ["استوديانتس ريو كوارتو", "استوديانتس ريو كوارتو"], ["اتلتيكو مدريد للسيدات", "اتلتيكو مدريد للسيدات|w"], ["كريستال بالاس للسيدات", "كريستال بالاس للسيدات|w"], ["باير ليفركوسن للسيدات", "باير ليفركوسن للسيدات|w"], ["شبيبه الابيار للسيدات", "شبيبه الابيار للسيدات|w"], ["مولوديه البيض للسيدات", "مولوديه البيض للسيدات|w"], ["اتحاد العاسمه للسيدات", "اتحاد العاسمه للسيدات|w"], ["شبيبه القبائل للسيدات", "شبيبه القبائل للسيدات|w"], ["مولوديه وهران للسيدات", "مولوديه وهران للسيدات|w"], ["شبيبه الساوره للسيدات", "شبيبه الساوره للسيدات|w"], ["ترجي مستغانم للسيدات", "ترجي مستغانم للسيدات|w"], ["الاهلي المسري للسيدات", "الاهلي المسري للسيدات|w"], ["الاهلي للسيدات", "الاهلي المسري للسيدات|w"], ["ايبسويتش تاون للسيدات", "ايبسويتش تاون للسيدات|w"], ["اولمبي القناه للسيدات", "اولمبي القناه للسيدات|w"], ["رايو فاليكانو للسيدات", "رايو فاليكانو للسيدات|w"], ["الملعب المالي للسيدات", "الملعب المالي للسيدات|w"], ["يانغ افريكانس للسيدات", "يانغ افريكانس للسيدات|w"], ["النجم الساحلي للسيدات", "النجم الساحلي للسيدات|w"], ["تيمور الشرقيه للسيدات", "تيمور الشرقيه للسيدات|w"], ["برمنغهام سيتي للسيدات", "برمنغهام سيتي للسيدات|w"], ["بليموس ارغايل للسيدات", "بليموس ارغايل للسيدات|w"], ["جسر فيرجن البريطانيه", "جسر فيرجن البريطانيه"], ["اتلتيك بلباو للسيدات", "اتلتيك بلباو للسيدات|w"], ["ريال سوسيداد للسيدات", "ريال سوسيداد للسيدات|w"], ["مانشستر سيتي للسيدات", "مانشستر سيتي للسيدات|w"], ["ليدس يونايتد للسيدات", "ليدس يونايتد للسيدات|w"], ["اتحاد طرابلس للسيدات", "اتحاد طرابلس للسيدات|w"], ["شباب بلوسداد للسيدات", "شباب بلوسداد للسيدات|w"], ["شباب قسنطينه للسيدات", "شباب قسنطينه للسيدات|w"], ["الجبل الاسود للسيدات", "الجبل الاسود للسيدات|w"], ["جنوب افريقيا للسيدات", "جنوب افريقيا للسيدات|w"], ["يونيون برلين للسيدات", "يونيون برلين للسيدات|w"], ["الجيش الملكي للسيدات", "الجيش الملكي للسيدات|w"], ["بوركينا فاسو للسيدات", "بوركينا فاسو للسيدات|w"], ["الراس الاخضر للسيدات", "الراس الاخضر للسيدات|w"], ["كوفنتري سيتي للسيدات", "كوفنتري سيتي للسيدات|w"], ["هيلاس فيرونا للسيدات", "هيلاس فيرونا للسيدات|w"], ["البنك الاهلي للسيدات", "البنك الاهلي للسيدات|w"], ["ريال اوفييدو للسيدات", "ريال اوفييدو للسيدات|w"], ["جسر المالديف للسيدات", "جسر المالديف للسيدات|w"], ["بوكا جونيورس للسيدات", "بوكا جونيورس للسيدات|w"], ["ديربي كاونتي للسيدات", "ديربي كاونتي للسيدات|w"], ["نورويتش سيتي للسيدات", "نورويتش سيتي للسيدات|w"], ["بريستول سيتي للسيدات", "بريستول سيتي للسيدات|w"], ["جسر فيرجن الامريكيه", "جسر فيرجن الامريكيه"], ["بابوا غينيا الجديده", "بابوا غينيا الجديده"], ["بايرن ميونخ للسيدات", "بايرن ميونخ للسيدات|w"], ["اهلي طرابلس للسيدات", "اهلي طرابلس للسيدات|w"], ["جمعيه الشلف للسيدات", "جمعيه الشلف للسيدات|w"], ["اولمبي اقبو للسيدات", "اولمبي اقبو للسيدات|w"], ["اتحاد بسكره للسيدات", "اتحاد بسكره للسيدات|w"], ["اتحاد خنشله للسيدات", "اتحاد خنشله للسيدات|w"], ["نادي بارادو للسيدات", "نادي بارادو للسيدات|w"], ["دينامو سغرب للسيدات", "دينامو سغرب للسيدات|w"], ["بترول اسيوط للسيدات", "بترول اسيوط للسيدات|w"], ["مودرن سبورت للسيدات", "مودرن سبورت للسيدات|w"], ["طلائع الجيش للسيدات", "طلائع الجيش للسيدات|w"], ["سلافيا براغ للسيدات", "سلافيا براغ للسيدات|w"], ["فيردر بريمن للسيدات", "فيردر بريمن للسيدات|w"], ["جسر البهاما للسيدات", "جسر البهاما للسيدات|w"], ["راسينغ كلوب للسيدات", "راسينغ كلوب للسيدات|w"], ["سان لورينسو للسيدات", "سان لورينسو للسيدات|w"], ["سوانسي سيتي للسيدات", "سوانسي سيتي للسيدات|w"], ["كارديف سيتي للسيدات", "كارديف سيتي للسيدات|w"], ["وست بروميتش البيون", "وست بروميتش البيون"], ["ريال مدريد للسيدات", "ريال مدريد للسيدات|w"], ["ريال بيتيس للسيدات", "ريال بيتيس للسيدات|w"], ["سيلتا فيغو للسيدات", "سيلتا فيغو للسيدات|w"], ["استون فيلا للسيدات", "استون فيلا للسيدات|w"], ["انتر ميلان للسيدات", "انتر ميلان للسيدات|w"], ["عين تموشنت للسيدات", "عين تموشنت للسيدات|w"], ["كوت ديفوار للسيدات", "كوت ديفوار للسيدات|w"], ["سان مارينو للسيدات", "سان مارينو للسيدات|w"], ["سانت اتيان للسيدات", "سانت اتيان للسيدات|w"], ["بودو غليمت للسيدات", "بودو غليمت للسيدات|w"], ["سانت باولي للسيدات", "سانت باولي للسيدات|w"], ["انتر ميامي للسيدات", "انتر ميامي للسيدات|w"], ["لاسك لينتس للسيدات", "لاسك لينتس للسيدات|w"], ["لاس بالماس للسيدات", "لاس بالماس للسيدات|w"], ["ليستر سيتي للسيدات", "ليستر سيتي للسيدات|w"], ["غسل المحله للسيدات", "غسل المحله للسيدات|w"], ["نهضه بركان للسيدات", "نهضه بركان للسيدات|w"], ["بلد الوليد للسيدات", "بلد الوليد للسيدات|w"], ["سانت فنسنت للسيدات", "سانت فنسنت للسيدات|w"], ["سانت لوسيا للسيدات", "سانت لوسيا للسيدات|w"], ["جسر كايمان للسيدات", "جسر كايمان للسيدات|w"], ["سينت مارتن للسيدات", "سينت مارتن للسيدات|w"], ["جسر سليمان للسيدات", "جسر سليمان للسيدات|w"], ["لوتون تاون للسيدات", "لوتون تاون للسيدات|w"], ["يونيون سان جيلواس", "يونيون سان جيلواس"], ["جسر توركس وكايكوس", "جسر توركس وكايكوس"], ["كوينس بارك رينجرس", "كوينس بارك رينجرس"], ["وفاق سطيف للسيدات", "وفاق سطيف للسيدات|w"], ["غلطه سراي للسيدات", "غلطه سراي للسيدات|w"], ["ايك اسينا للسيدات", "ايك اسينا للسيدات|w"], ["كلوب بروج للسيدات", "كلوب بروج للسيدات|w"], ["جسر القمر للسيدات", "جسر القمر للسيدات|w"], ["وادي دجله للسيدات", "وادي دجله للسيدات|w"], ["سان مارتن للسيدات", "سان مارتن للسيدات|w"], ["ساو باولو للسيدات", "ساو باولو للسيدات|w"], ["ريفر بليت للسيدات", "ريفر بليت للسيدات|w"], ["ستوك سيتي للسيدات", "ستوك سيتي للسيدات|w"], ["باريس سان جيرمان", "باريس سان جيرمان"], ["سانت كيتس ونيفيس", "سانت كيتس ونيفيس"], ["بريستون نورس اند", "بريستون نورس اند"], ["نجم مقره للسيدات", "نجم مقره للسيدات|w"], ["جسر فارو للسيدات", "جسر فارو للسيدات|w"], ["جبل طارق للسيدات", "جبل طارق للسيدات|w"], ["هال سيتي للسيدات", "هال سيتي للسيدات|w"], ["شباب عين تموشنت", "شباب عين تموشنت"], ["ابو قير للاسمده", "ابو قير للاسمده"], ["وست هام يونايتد", "وست هام يونايتد"], ["وست هام للسيدات", "وست هام للسيدات|w"], ["قره باغ للسيدات", "قره باغ للسيدات|w"], ["جسر كوك للسيدات", "جسر كوك للسيدات|w"], ["فاسكو دا غاما", "فاسكو دا غاما"], ["نجم بن عكنون", "نجم بن عكنون"], ["باريس اف سي", "باريس اف سي"], ["انديبندينتي ريفادافيا", "انديبندينتي ريفادافيا"], ["بوروسيا مونشنغلادباخ", "بوروسيا مونشنغلادباخ"], ["وولفرهامبتون للسيدات", "وولفرهامبتون للسيدات|w"], ["الكونغو الديمقراطيه", "الكونغو الديمقراطيه"], ["جمهوريه الدومينيكان", "جمهوريه الدومينيكان"], ["ساوسهامبتون للسيدات", "ساوسهامبتون للسيدات|w"], ["اينتراخت فرانكفورت", "اينتراخت فرانكفورت"], ["سيراميكا كليوباترا", "سيراميكا كليوباترا"], ["كهرباء الاسماعيليه", "كهرباء الاسماعيليه"], ["ليختنشتاين للسيدات", "ليختنشتاين للسيدات|w"], ["الاوروغواي للسيدات", "الاوروغواي للسيدات|w"], ["اولمبياكوس للسيدات", "اولمبياكوس للسيدات|w"], ["كورينسيانس للسيدات", "كورينسيانس للسيدات|w"], ["سلوفان براتيسلافا", "سلوفان براتيسلافا"], ["كاليدونيا الجديده", "كاليدونيا الجديده"], ["برينتفورد للسيدات", "برينتفورد للسيدات|w"], ["فيورنتينا للسيدات", "فيورنتينا للسيدات|w"], ["الكاميرون للسيدات", "الكاميرون للسيدات|w"], ["لوكسمبورغ للسيدات", "لوكسمبورغ للسيدات|w"], ["كاساخستان للسيدات", "كاساخستان للسيدات|w"], ["بيلاروسيا للسيدات", "بيلاروسيا للسيدات|w"], ["موريتانيا للسيدات", "موريتانيا للسيدات|w"], ["الارجنتين للسيدات", "الارجنتين للسيدات|w"], ["الاكوادور للسيدات", "الاكوادور للسيدات|w"], ["هايدنهايم للسيدات", "هايدنهايم للسيدات|w"], ["كوستاريكا للسيدات", "كوستاريكا للسيدات|w"], ["كريمونيسي للسيدات", "كريمونيسي للسيدات|w"], ["فروسينوني للسيدات", "فروسينوني للسيدات|w"], ["نيوسيلندا للسيدات", "نيوسيلندا للسيدات|w"], ["المقاولون للسيدات", "المقاولون العرب للسيدات|w"], ["ستراسبورغ للسيدات", "ستراسبورغ للسيدات|w"], ["اوسبكستان للسيدات", "اوسبكستان للسيدات|w"], ["فولفسبورغ للسيدات", "فولفسبورغ للسيدات|w"], ["السلفادور للسيدات", "السلفادور للسيدات|w"], ["غواتيمالا للسيدات", "غواتيمالا للسيدات|w"], ["نيكاراغوا للسيدات", "نيكاراغوا للسيدات|w"], ["بورتوريكو للسيدات", "بورتوريكو للسيدات|w"], ["مونتسيرات للسيدات", "مونتسيرات للسيدات|w"], ["افغانستان للسيدات", "افغانستان للسيدات|w"], ["كاليدونيا للسيدات", "كاليدونيا الجديده للسيدات|w"], ["بوروسيا دورتموند", "بوروسيا دورتموند"], ["مقدونيا الشماليه", "مقدونيا الشماليه"], ["الولايات المتحده", "الولايات المتحده"], ["غينيا الاستوائيه", "غينيا الاستوائيه"], ["ماميلودي سنداونس", "ماميلودي سنداونس"], ["ايرلندا الشماليه", "ايرلندا الشماليه"], ["الاتحاد السكندري", "الاتحاد السكندري"], ["راسينغ سانتاندير", "راسينغ سانتاندير"], ["ترينيداد وتوباغو", "ترينيداد وتوباغو"], ["انتيغوا وباربودا", "انتيغوا وباربودا"], ["اوكسفورد يونايتد", "اوكسفورد يونايتد"], ["اوساسونا للسيدات", "اوساسونا للسيدات|w"], ["نوتنغهام للسيدات", "نوتنغهام فورست للسيدات|w"], ["سندرلاند للسيدات", "سندرلاند للسيدات|w"], ["اتالانتا للسيدات", "اتالانتا للسيدات|w"], ["اينتراخت للسيدات", "اينتراخت فرانكفورت للسيدات|w"], ["مارسيليا للسيدات", "مارسيليا للسيدات|w"], ["سبورتينغ للسيدات", "سبورتينغ لشبونه للسيدات|w"], ["ليتوانيا للسيدات", "ليتوانيا للسيدات|w"], ["اسربيجان للسيدات", "اسربيجان للسيدات|w"], ["السعوديه للسيدات", "السعوديه للسيدات|w"], ["استراليا للسيدات", "استراليا للسيدات|w"], ["الامارات للسيدات", "الامارات للسيدات|w"], ["البرتغال للسيدات", "البرتغال للسيدات|w"], ["الدنمارك للسيدات", "الدنمارك للسيدات|w"], ["اسكتلندا للسيدات", "اسكتلندا للسيدات|w"], ["اوكرانيا للسيدات", "اوكرانيا للسيدات|w"], ["البراسيل للسيدات", "البراسيل للسيدات|w"], ["كولومبيا للسيدات", "كولومبيا للسيدات|w"], ["باراغواي للسيدات", "باراغواي للسيدات|w"], ["الولايات للسيدات", "الولايات المتحده للسيدات|w"], ["القادسيه للسيدات", "القادسيه للسيدات|w"], ["اوغسبورغ للسيدات", "اوغسبورغ للسيدات|w"], ["بوتسوانا للسيدات", "بوتسوانا للسيدات|w"], ["كوبنهاغن للسيدات", "كوبنهاغن للسيدات|w"], ["اسبانيول للسيدات", "اسبانيول للسيدات|w"], ["فرايبورغ للسيدات", "فرايبورغ للسيدات|w"], ["هوفنهايم للسيدات", "هوفنهايم للسيدات|w"], ["ايبسويتش للسيدات", "ايبسويتش تاون للسيدات|w"], ["ماميلودي للسيدات", "ماميلودي سنداونس للسيدات|w"], ["اورلاندو للسيدات", "اورلاندو بايرتس للسيدات|w"], ["بيراميدس للسيدات", "بيراميدس للسيدات|w"], ["سيراميكا للسيدات", "سيراميكا كليوباترا للسيدات|w"], ["سالسبورغ للسيدات", "سالسبورغ للسيدات|w"], ["سلوفاكيا للسيدات", "سلوفاكيا للسيدات|w"], ["سلوفينيا للسيدات", "سلوفينيا للسيدات|w"], ["شتوتغارت للسيدات", "شتوتغارت للسيدات|w"], ["اودينيسي للسيدات", "اودينيسي للسيدات|w"], ["سيمبابوي للسيدات", "سيمبابوي للسيدات|w"], ["ترينيداد للسيدات", "ترينيداد وتوباغو للسيدات|w"], ["باربادوس للسيدات", "باربادوس للسيدات|w"], ["دومينيكا للسيدات", "دومينيكا للسيدات|w"], ["مارتينيك للسيدات", "مارتينيك للسيدات|w"], ["بنغلاديش للسيدات", "بنغلاديش للسيدات|w"], ["سريلانكا للسيدات", "سريلانكا للسيدات|w"], ["كيريباتي للسيدات", "كيريباتي للسيدات|w"], ["بلاكبيرن للسيدات", "بلاكبيرن روفرس للسيدات|w"], ["برمنغهام للسيدات", "برمنغهام سيتي للسيدات|w"], ["ميدلسبره للسيدات", "ميدلسبره للسيدات|w"], ["اوكسفورد للسيدات", "اوكسفورد يونايتد للسيدات|w"], ["بورتسموس للسيدات", "بورتسموس للسيدات|w"], ["تشارلتون للسيدات", "تشارلتون اسلتيك للسيدات|w"], ["مانشستر يونايتد", "مانشستر يونايتد"], ["مستقبل الرويسات", "مستقبل الرويسات"], ["مولوديه الجسائر", "مولوديه الجسائر"], ["سبورتينغ لشبونه", "سبورتينغ لشبونه"], ["الهلال السوداني", "الهلال السوداني"], ["البوسنه والهرسك", "البوسنه والهرسك"], ["النادي السفاقسي", "النادي السفاقسي"], ["نيوكاسل يونايتد", "نيوكاسل يونايتد"], ["اورلاندو بايرتس", "اورلاندو بايرتس"], ["المقاولون العرب", "المقاولون العرب"], ["غويانا الفرنسيه", "غويانا الفرنسيه"], ["ساموا الامريكيه", "ساموا الامريكيه"], ["تشارلتون اسلتيك", "تشارلتون اسلتيك"], ["برشلونه للسيدات", "برشلونه للسيدات|w"], ["اشبيليه للسيدات", "اشبيليه للسيدات|w"], ["فياريال للسيدات", "فياريال للسيدات|w"], ["فالنسيا للسيدات", "فالنسيا للسيدات|w"], ["ليفانتي للسيدات", "ليفانتي للسيدات|w"], ["ليفربول للسيدات", "ليفربول للسيدات|w"], ["توتنهام للسيدات", "توتنهام للسيدات|w"], ["ايفرتون للسيدات", "ايفرتون للسيدات|w"], ["برايتون للسيدات", "برايتون للسيدات|w"], ["كريستال للسيدات", "كريستال بالاس للسيدات|w"], ["بورنموس للسيدات", "بورنموس للسيدات|w"], ["يوفنتوس للسيدات", "يوفنتوس للسيدات|w"], ["بولونيا للسيدات", "بولونيا للسيدات|w"], ["لايبسيغ للسيدات", "لايبسيغ للسيدات|w"], ["الجسائر للسيدات", "الجسائر للسيدات|w"], ["فنربخشه للسيدات", "فنربخشه للسيدات|w"], ["السنغال للسيدات", "السنغال للسيدات|w"], ["نيجيريا للسيدات", "نيجيريا للسيدات|w"], ["مولدوفا للسيدات", "مولدوفا للسيدات|w"], ["ارمينيا للسيدات", "ارمينيا للسيدات|w"], ["استونيا للسيدات", "استونيا للسيدات|w"], ["مقدونيا للسيدات", "مقدونيا الشماليه للسيدات|w"], ["بلغاريا للسيدات", "بلغاريا للسيدات|w"], ["اليابان للسيدات", "اليابان للسيدات|w"], ["اسبانيا للسيدات", "اسبانيا للسيدات|w"], ["انجلترا للسيدات", "انجلترا للسيدات|w"], ["المانيا للسيدات", "المانيا للسيدات|w"], ["ايطاليا للسيدات", "ايطاليا للسيدات|w"], ["كرواتيا للسيدات", "كرواتيا للسيدات|w"], ["النرويج للسيدات", "النرويج للسيدات|w"], ["المكسيك للسيدات", "المكسيك للسيدات|w"], ["السمالك للسيدات", "السمالك للسيدات|w"], ["الاتفاق للسيدات", "الاتفاق للسيدات|w"], ["التعاون للسيدات", "التعاون للسيدات|w"], ["البانيا للسيدات", "البانيا للسيدات|w"], ["البحرين للسيدات", "البحرين للسيدات|w"], ["بوليفيا للسيدات", "بوليفيا للسيدات|w"], ["البوسنه للسيدات", "البوسنه والهرسك للسيدات|w"], ["بوركينا للسيدات", "بوركينا فاسو للسيدات|w"], ["كالياري للسيدات", "كالياري للسيدات|w"], ["الكونغو للسيدات", "الكونغو الديمقراطيه للسيدات|w"], ["كوفنتري للسيدات", "كوفنتري سيتي للسيدات|w"], ["كوراساو للسيدات", "كوراساو للسيدات|w"], ["فاينورد للسيدات", "فاينورد للسيدات|w"], ["الغابون للسيدات", "الغابون للسيدات|w"], ["اليونان للسيدات", "اليونان للسيدات|w"], ["هامبورغ للسيدات", "هامبورغ للسيدات|w"], ["هندوراس للسيدات", "هندوراس للسيدات|w"], ["ايسلندا للسيدات", "ايسلندا للسيدات|w"], ["جامايكا للسيدات", "جامايكا للسيدات|w"], ["ليغانيس للسيدات", "ليغانيس للسيدات|w"], ["مايوركا للسيدات", "مايوركا للسيدات|w"], ["موسمبيق للسيدات", "موسمبيق للسيدات|w"], ["بتروجيت للسيدات", "بتروجيت للسيدات|w"], ["رومانيا للسيدات", "رومانيا للسيدات|w"], ["السودان للسيدات", "السودان للسيدات|w"], ["تنسانيا للسيدات", "تنسانيا للسيدات|w"], ["فينيسيا للسيدات", "فينيسيا للسيدات|w"], ["فنسويلا للسيدات", "فنسويلا للسيدات|w"], ["انتيغوا للسيدات", "انتيغوا وباربودا للسيدات|w"], ["سورينام للسيدات", "سورينام للسيدات|w"], ["جمهوريه للسيدات", "جمهوريه الدومينيكان للسيدات|w"], ["غرينادا للسيدات", "غرينادا للسيدات|w"], ["انغويلا للسيدات", "انغويلا للسيدات|w"], ["غوادلوب للسيدات", "غوادلوب للسيدات|w"], ["باكستان للسيدات", "باكستان للسيدات|w"], ["ميانمار للسيدات", "ميانمار للسيدات|w"], ["كمبوديا للسيدات", "كمبوديا للسيدات|w"], ["منغوليا للسيدات", "منغوليا للسيدات|w"], ["فانواتو للسيدات", "فانواتو للسيدات|w"], ["الفيسلي للسيدات", "الفيسلي للسيدات|w"], ["الفيحاء للسيدات", "الفيحاء للسيدات|w"], ["الدرعيه للسيدات", "الدرعيه للسيدات|w"], ["نورويتش للسيدات", "نورويتش سيتي للسيدات|w"], ["بريستون للسيدات", "بريستون نورس اند للسيدات|w"], ["واتفورد للسيدات", "واتفورد للسيدات|w"], ["ريكسهام للسيدات", "ريكسهام للسيدات|w"], ["بريستول للسيدات", "بريستول سيتي للسيدات|w"], ["نوتنغهام فورست", "نوتنغهام فورست"], ["كوريا الجنوبيه", "كوريا الجنوبيه"], ["الترجي التونسي", "الترجي التونسي"], ["شاختار دونيتسك", "شاختار دونيتسك"], ["اتلتيكو مينيرو", "اتلتيكو مينيرو"], ["بلاكبيرن روفرس", "بلاكبيرن روفرس"], ["شيفيلد يونايتد", "شيفيلد يونايتد"], ["شيفيلد وينسداي", "شيفيلد وينسداي"], ["اتلتيك للسيدات", "اتلتيك بلباو للسيدات|w"], ["خيتافي للسيدات", "خيتافي للسيدات|w"], ["جيرونا للسيدات", "جيرونا للسيدات|w"], ["ارسنال للسيدات", "ارسنال للسيدات|w"], ["تشيلسي للسيدات", "تشيلسي للسيدات|w"], ["فولهام للسيدات", "فولهام للسيدات|w"], ["بيرنلي للسيدات", "بيرنلي للسيدات|w"], ["نابولي للسيدات", "نابولي للسيدات|w"], ["لاتسيو للسيدات", "لاتسيو للسيدات|w"], ["موناكو للسيدات", "موناكو للسيدات|w"], ["مستقبل للسيدات", "مستقبل الرويسات للسيدات|w"], ["بنفيكا للسيدات", "بنفيكا للسيدات|w"], ["المغرب للسيدات", "المغرب للسيدات|w"], ["اندورا للسيدات", "اندورا للسيدات|w"], ["لاتفيا للسيدات", "لاتفيا للسيدات|w"], ["كوسوفو للسيدات", "كوسوفو للسيدات|w"], ["العراق للسيدات", "العراق للسيدات|w"], ["الاردن للسيدات", "الاردن للسيدات|w"], ["فلسطين للسيدات", "فلسطين للسيدات|w"], ["هولندا للسيدات", "هولندا للسيدات|w"], ["بلجيكا للسيدات", "بلجيكا للسيدات|w"], ["سويسرا للسيدات", "سويسرا للسيدات|w"], ["النمسا للسيدات", "النمسا للسيدات|w"], ["بولندا للسيدات", "بولندا للسيدات|w"], ["السويد للسيدات", "السويد للسيدات|w"], ["الوداد للسيدات", "الوداد للسيدات|w"], ["الرجاء للسيدات", "الرجاء للسيدات|w"], ["الكمار للسيدات", "الكمار للسيدات|w"], ["المريخ للسيدات", "المريخ للسيدات|w"], ["الشباب للسيدات", "الشباب للسيدات|w"], ["الافيس للسيدات", "الافيس للسيدات|w"], ["انغولا للسيدات", "انغولا للسيدات|w"], ["اوكسير للسيدات", "اوكسير للسيدات|w"], ["بشكتاش للسيدات", "بشكتاش للسيدات|w"], ["النادي للسيدات", "النادي السفاقسي للسيدات|w"], ["التشيك للسيدات", "التشيك للسيدات|w"], ["دينامو للسيدات", "دينامو سغرب للسيدات|w"], ["امبولي للسيدات", "امبولي للسيدات|w"], ["فنلندا للسيدات", "فنلندا للسيدات|w"], ["جورجيا للسيدات", "جورجيا للسيدات|w"], ["كايرات للسيدات", "كايرات للسيدات|w"], ["الكويت للسيدات", "الكويت للسيدات|w"], ["لوهافر للسيدات", "لوهافر للسيدات|w"], ["لوريان للسيدات", "لوريان للسيدات|w"], ["مدغشقر للسيدات", "مدغشقر للسيدات|w"], ["النيجر للسيدات", "النيجر للسيدات|w"], ["الجونه للسيدات", "الجونه للسيدات|w"], ["المسري للسيدات", "المسري للسيدات|w"], ["كهرباء للسيدات", "كهرباء الاسماعيليه للسيدات|w"], ["ساسولو للسيدات", "ساسولو للسيدات|w"], ["شاختار للسيدات", "شاختار دونيتسك للسيدات|w"], ["سلافيا للسيدات", "سلافيا براغ للسيدات|w"], ["سلوفان للسيدات", "سلوفان براتيسلافا للسيدات|w"], ["الملعب للسيدات", "الملعب المالي للسيدات|w"], ["تورينو للسيدات", "تورينو للسيدات|w"], ["اوغندا للسيدات", "اوغندا للسيدات|w"], ["فيكينغ للسيدات", "فيكينغ للسيدات|w"], ["سامبيا للسيدات", "سامبيا للسيدات|w"], ["برمودا للسيدات", "برمودا للسيدات|w"], ["بروناي للسيدات", "بروناي للسيدات|w"], ["تايوان للسيدات", "تايوان للسيدات|w"], ["تاهيتي للسيدات", "تاهيتي للسيدات|w"], ["توفالو للسيدات", "توفالو للسيدات|w"], ["الخليج للسيدات", "الخليج للسيدات|w"], ["الخلود للسيدات", "الخلود للسيدات|w"], ["الرياض للسيدات", "الرياض للسيدات|w"], ["سانتوس للسيدات", "سانتوس للسيدات|w"], ["غريميو للسيدات", "غريميو للسيدات|w"], ["ميلوول للسيدات", "ميلوول للسيدات|w"], ["سوانسي للسيدات", "سوانسي سيتي للسيدات|w"], ["بليموس للسيدات", "بليموس ارغايل للسيدات|w"], ["كارديف للسيدات", "كارديف سيتي للسيدات|w"], ["اتلتيكو مدريد", "اتلتيكو مدريد"], ["كريستال بالاس", "كريستال بالاس"], ["باير ليفركوسن", "باير ليفركوسن"], ["شبيبه الابيار", "شبيبه الابيار"], ["مولوديه البيض", "مولوديه البيض"], ["اتحاد العاسمه", "اتحاد العاسمه"], ["شبيبه القبائل", "شبيبه القبائل"], ["مولوديه وهران", "مولوديه وهران"], ["شبيبه الساوره", "شبيبه الساوره"], ["ترجي مستغانم", "ترجي مستغانم"], ["الاهلي المسري", "الاهلي المسري"], ["ايبسويتش تاون", "ايبسويتش تاون"], ["اولمبي القناه", "اولمبي القناه"], ["رايو فاليكانو", "رايو فاليكانو"], ["الملعب المالي", "الملعب المالي"], ["يانغ افريكانس", "يانغ افريكانس"], ["النجم الساحلي", "النجم الساحلي"], ["تيمور الشرقيه", "تيمور الشرقيه"], ["برمنغهام سيتي", "برمنغهام سيتي"], ["بليموس ارغايل", "بليموس ارغايل"], ["سيلتا للسيدات", "سيلتا فيغو للسيدات|w"], ["استون للسيدات", "استون فيلا للسيدات|w"], ["ميلان للسيدات", "ميلان للسيدات|w"], ["بايرن للسيدات", "بايرن ميونخ للسيدات|w"], ["النسر للسيدات", "النسر للسيدات|w"], ["بورتو للسيدات", "بورتو للسيدات|w"], ["اياكس للسيدات", "اياكس للسيدات|w"], ["سلتيك للسيدات", "سلتيك للسيدات|w"], ["مالطا للسيدات", "مالطا للسيدات|w"], ["الجبل للسيدات", "الجبل الاسود للسيدات|w"], ["تركيا للسيدات", "تركيا للسيدات|w"], ["ليبيا للسيدات", "ليبيا للسيدات|w"], ["كوريا للسيدات", "كوريا الجنوبيه للسيدات|w"], ["ايران للسيدات", "ايران للسيدات|w"], ["سوريا للسيدات", "سوريا للسيدات|w"], ["فرنسا للسيدات", "فرنسا للسيدات|w"], ["سربيا للسيدات", "سربيا للسيدات|w"], ["تشيلي للسيدات", "تشيلي للسيدات|w"], ["الجيش للسيدات", "الجيش الملكي للسيدات|w"], ["انجيه للسيدات", "انجيه للسيدات|w"], ["الراس للسيدات", "الراس الاخضر للسيدات|w"], ["السين للسيدات", "السين للسيدات|w"], ["التشي للسيدات", "التشي للسيدات|w"], ["ماينس للسيدات", "ماينس للسيدات|w"], ["هايتي للسيدات", "هايتي للسيدات|w"], ["هيلاس للسيدات", "هيلاس فيرونا للسيدات|w"], ["المجر للسيدات", "المجر للسيدات|w"], ["كينيا للسيدات", "كينيا للسيدات|w"], ["لبنان للسيدات", "لبنان للسيدات|w"], ["ليتشي للسيدات", "ليتشي للسيدات|w"], ["ليستر للسيدات", "ليستر سيتي للسيدات|w"], ["مونسا للسيدات", "مونسا للسيدات|w"], ["بافوس للسيدات", "بافوس للسيدات|w"], ["بارما للسيدات", "بارما للسيدات|w"], ["سموحه للسيدات", "سموحه للسيدات|w"], ["البنك للسيدات", "البنك الاهلي للسيدات|w"], ["بترول للسيدات", "بترول اسيوط للسيدات|w"], ["مودرن للسيدات", "مودرن سبورت للسيدات|w"], ["طلائع للسيدات", "طلائع الجيش للسيدات|w"], ["روسيا للسيدات", "روسيا للسيدات|w"], ["سيمبا للسيدات", "سيمبا للسيدات|w"], ["بريست للسيدات", "بريست للسيدات|w"], ["تولوس للسيدات", "تولوس للسيدات|w"], ["فيردر للسيدات", "فيردر بريمن للسيدات|w"], ["اليمن للسيدات", "اليمن للسيدات|w"], ["النجم للسيدات", "النجم الساحلي للسيدات|w"], ["اروبا للسيدات", "اروبا للسيدات|w"], ["بونير للسيدات", "بونير للسيدات|w"], ["نيبال للسيدات", "نيبال للسيدات|w"], ["ماكاو للسيدات", "ماكاو للسيدات|w"], ["بوتان للسيدات", "بوتان للسيدات|w"], ["تيمور للسيدات", "تيمور الشرقيه للسيدات|w"], ["بابوا للسيدات", "بابوا غينيا الجديده للسيدات|w"], ["تونغا للسيدات", "تونغا للسيدات|w"], ["الفتح للسيدات", "الفتح للسيدات|w"], ["الحسم للسيدات", "الحسم للسيدات|w"], ["فاسكو للسيدات", "فاسكو دا غاما للسيدات|w"], ["ديربي للسيدات", "ديربي كاونتي للسيدات|w"], ["كوينس للسيدات", "كوينس بارك رينجرس للسيدات|w"], ["لوتون للسيدات", "لوتون تاون للسيدات|w"], ["اتلتيك بلباو", "اتلتيك بلباو"], ["ريال سوسيداد", "ريال سوسيداد"], ["مانشستر سيتي", "مانشستر سيتي"], ["ليدس يونايتد", "ليدس يونايتد"], ["اتحاد طرابلس", "اتحاد طرابلس"], ["شباب بلوسداد", "شباب بلوسداد"], ["شباب قسنطينه", "شباب قسنطينه"], ["الجبل الاسود", "الجبل الاسود"], ["جنوب افريقيا", "جنوب افريقيا"], ["يونيون برلين", "يونيون برلين"], ["الجيش الملكي", "الجيش الملكي"], ["بوركينا فاسو", "بوركينا فاسو"], ["الراس الاخضر", "الراس الاخضر"], ["كوفنتري سيتي", "كوفنتري سيتي"], ["هيلاس فيرونا", "هيلاس فيرونا"], ["البنك الاهلي", "البنك الاهلي"], ["ريال اوفييدو", "ريال اوفييدو"], ["جسر المالديف", "جسر المالديف"], ["بوكا جونيورس", "بوكا جونيورس"], ["ديربي كاونتي", "ديربي كاونتي"], ["نورويتش سيتي", "نورويتش سيتي"], ["بريستول سيتي", "بريستول سيتي"], ["ليدس للسيدات", "ليدس يونايتد للسيدات|w"], ["روما للسيدات", "روما للسيدات|w"], ["باير للسيدات", "باير ليفركوسن للسيدات|w"], ["ليون للسيدات", "ليون للسيدات|w"], ["لانس للسيدات", "لانس للسيدات|w"], ["اهلي للسيدات", "اهلي طرابلس للسيدات|w"], ["وفاق للسيدات", "وفاق سطيف للسيدات|w"], ["نادي للسيدات", "نادي بارادو للسيدات|w"], ["غلطه للسيدات", "غلطه سراي للسيدات|w"], ["تونس للسيدات", "تونس للسيدات|w"], ["غانا للسيدات", "غانا للسيدات|w"], ["قبرس للسيدات", "قبرس للسيدات|w"], ["جنوب للسيدات", "جنوب افريقيا للسيدات|w"], ["مالي للسيدات", "مالي للسيدات|w"], ["عمان للسيدات", "عمان للسيدات|w"], ["ويلس للسيدات", "ويلس للسيدات|w"], ["بيرو للسيدات", "بيرو للسيدات|w"], ["كندا للسيدات", "كندا للسيدات|w"], ["كولن للسيدات", "كولن للسيدات|w"], ["بنين للسيدات", "بنين للسيدات|w"], ["بودو للسيدات", "بودو غليمت للسيدات|w"], ["كلوب للسيدات", "كلوب بروج للسيدات|w"], ["كومو للسيدات", "كومو للسيدات|w"], ["نانت للسيدات", "نانت للسيدات|w"], ["جنوي للسيدات", "جنوي للسيدات|w"], ["لاسك للسيدات", "لاسك لينتس للسيدات|w"], ["ميتس للسيدات", "ميتس للسيدات|w"], ["بنما للسيدات", "بنما للسيدات|w"], ["بيسا للسيدات", "بيسا للسيدات|w"], ["وادي للسيدات", "وادي دجله للسيدات|w"], ["انبي للسيدات", "انبي للسيدات|w"], ["نهضه للسيدات", "نهضه بركان للسيدات|w"], ["رايو للسيدات", "رايو فاليكانو للسيدات|w"], ["سباح للسيدات", "سباح للسيدات|w"], ["توغو للسيدات", "توغو للسيدات|w"], ["يانغ للسيدات", "يانغ افريكانس للسيدات|w"], ["بليس للسيدات", "بليس للسيدات|w"], ["كوبا للسيدات", "كوبا للسيدات|w"], ["سينت للسيدات", "سينت مارتن للسيدات|w"], ["لاوس للسيدات", "لاوس للسيدات|w"], ["غوام للسيدات", "غوام للسيدات|w"], ["فيجي للسيدات", "فيجي للسيدات|w"], ["ابها للسيدات", "ابها للسيدات|w"], ["نيوم للسيدات", "نيوم للسيدات|w"], ["ريفر للسيدات", "ريفر بليت للسيدات|w"], ["بوكا للسيدات", "بوكا جونيورس للسيدات|w"], ["ستوك للسيدات", "ستوك سيتي للسيدات|w"], ["بايرن ميونخ", "بايرن ميونخ"], ["اهلي طرابلس", "اهلي طرابلس"], ["جمعيه الشلف", "جمعيه الشلف"], ["اولمبي اقبو", "اولمبي اقبو"], ["اتحاد بسكره", "اتحاد بسكره"], ["اتحاد خنشله", "اتحاد خنشله"], ["نادي بارادو", "نادي بارادو"], ["دينامو سغرب", "دينامو سغرب"], ["بترول اسيوط", "بترول اسيوط"], ["مودرن سبورت", "مودرن سبورت"], ["طلائع الجيش", "طلائع الجيش"], ["سلافيا براغ", "سلافيا براغ"], ["فيردر بريمن", "فيردر بريمن"], ["جسر البهاما", "جسر البهاما"], ["راسينغ كلوب", "راسينغ كلوب"], ["سان لورينسو", "سان لورينسو"], ["سوانسي سيتي", "سوانسي سيتي"], ["كارديف سيتي", "كارديف سيتي"], ["ليل للسيدات", "ليل للسيدات|w"], ["نيس للسيدات", "نيس للسيدات|w"], ["قره للسيدات", "قره باغ للسيدات|w"], ["عين للسيدات", "عين تموشنت للسيدات|w"], ["مسر للسيدات", "مسر للسيدات|w"], ["كوت للسيدات", "كوت ديفوار للسيدات|w"], ["جبل للسيدات", "جبل طارق للسيدات|w"], ["قطر للسيدات", "قطر للسيدات|w"], ["ايك للسيدات", "ايك اسينا للسيدات|w"], ["هال للسيدات", "هال سيتي للسيدات|w"], ["لاس للسيدات", "لاس بالماس للسيدات|w"], ["ابو للسيدات", "ابو قير للاسمده للسيدات|w"], ["غسل للسيدات", "غسل المحله للسيدات|w"], ["بلد للسيدات", "بلد الوليد للسيدات|w"], ["رين للسيدات", "رين للسيدات|w"], ["ساو للسيدات", "ساو باولو للسيدات|w"], ["ريال مدريد", "ريال مدريد"], ["ريال بيتيس", "ريال بيتيس"], ["سيلتا فيغو", "سيلتا فيغو"], ["استون فيلا", "استون فيلا"], ["انتر ميلان", "انتر ميلان"], ["عين تموشنت", "عين تموشنت"], ["كوت ديفوار", "كوت ديفوار"], ["سان مارينو", "سان مارينو"], ["سانت اتيان", "سانت اتيان"], ["بودو غليمت", "بودو غليمت"], ["سانت باولي", "سانت باولي"], ["انتر ميامي", "انتر ميامي"], ["لاسك لينتس", "لاسك لينتس"], ["لاس بالماس", "لاس بالماس"], ["ليستر سيتي", "ليستر سيتي"], ["غسل المحله", "غسل المحله"], ["نهضه بركان", "نهضه بركان"], ["بلد الوليد", "بلد الوليد"], ["سانت فنسنت", "سانت فنسنت"], ["سانت لوسيا", "سانت لوسيا"], ["جسر كايمان", "جسر كايمان"], ["سينت مارتن", "سينت مارتن"], ["جسر سليمان", "جسر سليمان"], ["لوتون تاون", "لوتون تاون"], ["بي للسيدات", "بي اس في ايندهوفن للسيدات|w"], ["سد للسيدات", "سد للسيدات|w"], ["وفاق سطيف", "وفاق سطيف"], ["غلطه سراي", "غلطه سراي"], ["ايك اسينا", "ايك اسينا"], ["كلوب بروج", "كلوب بروج"], ["جسر القمر", "جسر القمر"], ["وادي دجله", "وادي دجله"], ["سان مارتن", "سان مارتن"], ["ساو باولو", "ساو باولو"], ["ريفر بليت", "ريفر بليت"], ["ستوك سيتي", "ستوك سيتي"], ["نجم مقره", "نجم مقره"], ["جسر فارو", "جسر فارو"], ["جبل طارق", "جبل طارق"], ["هال سيتي", "هال سيتي"], ["وست هام", "وست هام"], ["قره باغ", "قره باغ"], ["جسر كوك", "جسر كوك"], ["وولفرهامبتون", "وولفرهامبتون"], ["ساوسهامبتون", "ساوسهامبتون"], ["انديبندينتي", "انديبندينتي"], ["ليختنشتاين", "ليختنشتاين"], ["الاوروغواي", "الاوروغواي"], ["اولمبياكوس", "اولمبياكوس"], ["كورينسيانس", "كورينسيانس"], ["استوديانتس", "استوديانتس"], ["برينتفورد", "برينتفورد"], ["فيورنتينا", "فيورنتينا"], ["الكاميرون", "الكاميرون"], ["لوكسمبورغ", "لوكسمبورغ"], ["كاساخستان", "كاساخستان"], ["بيلاروسيا", "بيلاروسيا"], ["موريتانيا", "موريتانيا"], ["الارجنتين", "الارجنتين"], ["الاكوادور", "الاكوادور"], ["هايدنهايم", "هايدنهايم"], ["كوستاريكا", "كوستاريكا"], ["كريمونيسي", "كريمونيسي"], ["فروسينوني", "فروسينوني"], ["نيوسيلندا", "نيوسيلندا"], ["المقاولون", "المقاولون العرب"], ["ستراسبورغ", "ستراسبورغ"], ["اوسبكستان", "اوسبكستان"], ["فولفسبورغ", "فولفسبورغ"], ["السلفادور", "السلفادور"], ["غواتيمالا", "غواتيمالا"], ["نيكاراغوا", "نيكاراغوا"], ["بورتوريكو", "بورتوريكو"], ["مونتسيرات", "مونتسيرات"], ["افغانستان", "افغانستان"], ["كاليدونيا", "كاليدونيا الجديده"], ["اوساسونا", "اوساسونا"], ["نوتنغهام", "نوتنغهام فورست"], ["سندرلاند", "سندرلاند"], ["اتالانتا", "اتالانتا"], ["اينتراخت", "اينتراخت فرانكفورت"], ["مارسيليا", "مارسيليا"], ["سبورتينغ", "سبورتينغ لشبونه"], ["ليتوانيا", "ليتوانيا"], ["اسربيجان", "اسربيجان"], ["السعوديه", "السعوديه"], ["استراليا", "استراليا"], ["الامارات", "الامارات"], ["البرتغال", "البرتغال"], ["الدنمارك", "الدنمارك"], ["اسكتلندا", "اسكتلندا"], ["اوكرانيا", "اوكرانيا"], ["البراسيل", "البراسيل"], ["كولومبيا", "كولومبيا"], ["باراغواي", "باراغواي"], ["الولايات", "الولايات المتحده"], ["القادسيه", "القادسيه"], ["اوغسبورغ", "اوغسبورغ"], ["بوتسوانا", "بوتسوانا"], ["كوبنهاغن", "كوبنهاغن"], ["اسبانيول", "اسبانيول"], ["فرايبورغ", "فرايبورغ"], ["هوفنهايم", "هوفنهايم"], ["ايبسويتش", "ايبسويتش تاون"], ["ماميلودي", "ماميلودي سنداونس"], ["اورلاندو", "اورلاندو بايرتس"], ["بيراميدس", "بيراميدس"], ["سيراميكا", "سيراميكا كليوباترا"], ["سالسبورغ", "سالسبورغ"], ["سلوفاكيا", "سلوفاكيا"], ["سلوفينيا", "سلوفينيا"], ["شتوتغارت", "شتوتغارت"], ["اودينيسي", "اودينيسي"], ["سيمبابوي", "سيمبابوي"], ["ترينيداد", "ترينيداد وتوباغو"], ["باربادوس", "باربادوس"], ["دومينيكا", "دومينيكا"], ["مارتينيك", "مارتينيك"], ["بنغلاديش", "بنغلاديش"], ["سريلانكا", "سريلانكا"], ["كيريباتي", "كيريباتي"], ["بلاكبيرن", "بلاكبيرن روفرس"], ["برمنغهام", "برمنغهام سيتي"], ["ميدلسبره", "ميدلسبره"], ["اوكسفورد", "اوكسفورد يونايتد"], ["بورتسموس", "بورتسموس"], ["تشارلتون", "تشارلتون اسلتيك"], ["برشلونه", "برشلونه"], ["اشبيليه", "اشبيليه"], ["فياريال", "فياريال"], ["فالنسيا", "فالنسيا"], ["ليفانتي", "ليفانتي"], ["ليفربول", "ليفربول"], ["توتنهام", "توتنهام"], ["نيوكاسل", "نيوكاسل"], ["ايفرتون", "ايفرتون"], ["برايتون", "برايتون"], ["كريستال", "كريستال بالاس"], ["بورنموس", "بورنموس"], ["يوفنتوس", "يوفنتوس"], ["بولونيا", "بولونيا"], ["لايبسيغ", "لايبسيغ"], ["الاتحاد", "الاتحاد"], ["الجسائر", "الجسائر"], ["فنربخشه", "فنربخشه"], ["السنغال", "السنغال"], ["نيجيريا", "نيجيريا"], ["مولدوفا", "مولدوفا"], ["ارمينيا", "ارمينيا"], ["استونيا", "استونيا"], ["مقدونيا", "مقدونيا الشماليه"], ["بلغاريا", "بلغاريا"], ["اليابان", "اليابان"], ["اسبانيا", "اسبانيا"], ["انجلترا", "انجلترا"], ["المانيا", "المانيا"], ["ايطاليا", "ايطاليا"], ["كرواتيا", "كرواتيا"], ["النرويج", "النرويج"], ["المكسيك", "المكسيك"], ["السمالك", "السمالك"], ["الاتفاق", "الاتفاق"], ["التعاون", "التعاون"], ["البانيا", "البانيا"], ["البحرين", "البحرين"], ["بوليفيا", "بوليفيا"], ["البوسنه", "البوسنه والهرسك"], ["بوركينا", "بوركينا فاسو"], ["كالياري", "كالياري"], ["الكونغو", "الكونغو الديمقراطيه"], ["كوفنتري", "كوفنتري سيتي"], ["كوراساو", "كوراساو"], ["فاينورد", "فاينورد"], ["الغابون", "الغابون"], ["اليونان", "اليونان"], ["هامبورغ", "هامبورغ"], ["هندوراس", "هندوراس"], ["ايسلندا", "ايسلندا"], ["ايرلندا", "ايرلندا"], ["جامايكا", "جامايكا"], ["ليغانيس", "ليغانيس"], ["مايوركا", "مايوركا"], ["موسمبيق", "موسمبيق"], ["بتروجيت", "بتروجيت"], ["رومانيا", "رومانيا"], ["السودان", "السودان"], ["تنسانيا", "تنسانيا"], ["فينيسيا", "فينيسيا"], ["فنسويلا", "فنسويلا"], ["انتيغوا", "انتيغوا وباربودا"], ["سورينام", "سورينام"], ["جمهوريه", "جمهوريه الدومينيكان"], ["غرينادا", "غرينادا"], ["انغويلا", "انغويلا"], ["غوادلوب", "غوادلوب"], ["باكستان", "باكستان"], ["ميانمار", "ميانمار"], ["كمبوديا", "كمبوديا"], ["منغوليا", "منغوليا"], ["فانواتو", "فانواتو"], ["الفيسلي", "الفيسلي"], ["الفيحاء", "الفيحاء"], ["الدرعيه", "الدرعيه"], ["نورويتش", "نورويتش سيتي"], ["بريستون", "بريستون نورس اند"], ["واتفورد", "واتفورد"], ["ريكسهام", "ريكسهام"], ["بريستول", "بريستول سيتي"], ["اتلتيك", "اتلتيك بلباو"], ["خيتافي", "خيتافي"], ["جيرونا", "جيرونا"], ["ارسنال", "ارسنال"], ["تشيلسي", "تشيلسي"], ["فولهام", "فولهام"], ["بيرنلي", "بيرنلي"], ["نابولي", "نابولي"], ["لاتسيو", "لاتسيو"], ["موناكو", "موناكو"], ["الهلال", "الهلال"], ["الاهلي", "الاهلي"], ["مستقبل", "مستقبل الرويسات"], ["بنفيكا", "بنفيكا"], ["المغرب", "المغرب"], ["اندورا", "اندورا"], ["لاتفيا", "لاتفيا"], ["كوسوفو", "كوسوفو"], ["العراق", "العراق"], ["الاردن", "الاردن"], ["فلسطين", "فلسطين"], ["هولندا", "هولندا"], ["بلجيكا", "بلجيكا"], ["سويسرا", "سويسرا"], ["النمسا", "النمسا"], ["بولندا", "بولندا"], ["السويد", "السويد"], ["الترجي", "الترجي"], ["الوداد", "الوداد"], ["الرجاء", "الرجاء"], ["الكمار", "الكمار"], ["المريخ", "المريخ"], ["الشباب", "الشباب"], ["الافيس", "الافيس"], ["انغولا", "انغولا"], ["اوكسير", "اوكسير"], ["بشكتاش", "بشكتاش"], ["النادي", "النادي السفاقسي"], ["التشيك", "التشيك"], ["دينامو", "دينامو سغرب"], ["امبولي", "امبولي"], ["فنلندا", "فنلندا"], ["جورجيا", "جورجيا"], ["كايرات", "كايرات"], ["الكويت", "الكويت"], ["لوهافر", "لوهافر"], ["لوريان", "لوريان"], ["مدغشقر", "مدغشقر"], ["النيجر", "النيجر"], ["الجونه", "الجونه"], ["المسري", "المسري"], ["كهرباء", "كهرباء الاسماعيليه"], ["ساسولو", "ساسولو"], ["شاختار", "شاختار دونيتسك"], ["سلافيا", "سلافيا براغ"], ["سلوفان", "سلوفان براتيسلافا"], ["الملعب", "الملعب المالي"], ["تورينو", "تورينو"], ["اوغندا", "اوغندا"], ["فيكينغ", "فيكينغ"], ["سامبيا", "سامبيا"], ["غويانا", "غويانا"], ["برمودا", "برمودا"], ["بروناي", "بروناي"], ["تايوان", "تايوان"], ["تاهيتي", "تاهيتي"], ["توفالو", "توفالو"], ["الخليج", "الخليج"], ["الخلود", "الخلود"], ["الرياض", "الرياض"], ["سانتوس", "سانتوس"], ["غريميو", "غريميو"], ["ميلوول", "ميلوول"], ["سوانسي", "سوانسي سيتي"], ["بليموس", "بليموس ارغايل"], ["كارديف", "كارديف سيتي"], ["سيلتا", "سيلتا فيغو"], ["استون", "استون فيلا"], ["ميلان", "ميلان"], ["بايرن", "بايرن ميونخ"], ["النسر", "النسر"], ["بورتو", "بورتو"], ["اياكس", "اياكس"], ["سلتيك", "سلتيك"], ["مالطا", "مالطا"], ["الجبل", "الجبل الاسود"], ["تركيا", "تركيا"], ["ليبيا", "ليبيا"], ["كوريا", "كوريا الجنوبيه"], ["ايران", "ايران"], ["سوريا", "سوريا"], ["فرنسا", "فرنسا"], ["سربيا", "سربيا"], ["تشيلي", "تشيلي"], ["الجيش", "الجيش الملكي"], ["انجيه", "انجيه"], ["الراس", "الراس الاخضر"], ["السين", "السين"], ["التشي", "التشي"], ["ماينس", "ماينس"], ["غينيا", "غينيا"], ["هايتي", "هايتي"], ["هيلاس", "هيلاس فيرونا"], ["المجر", "المجر"], ["كينيا", "كينيا"], ["لبنان", "لبنان"], ["ليتشي", "ليتشي"], ["ليستر", "ليستر سيتي"], ["مونسا", "مونسا"], ["بافوس", "بافوس"], ["بارما", "بارما"], ["سموحه", "سموحه"], ["البنك", "البنك الاهلي"], ["بترول", "بترول اسيوط"], ["مودرن", "مودرن سبورت"], ["طلائع", "طلائع الجيش"], ["روسيا", "روسيا"], ["سيمبا", "سيمبا"], ["بريست", "بريست"], ["تولوس", "تولوس"], ["فيردر", "فيردر بريمن"], ["اليمن", "اليمن"], ["النجم", "النجم الساحلي"], ["اروبا", "اروبا"], ["بونير", "بونير"], ["نيبال", "نيبال"], ["ماكاو", "ماكاو"], ["بوتان", "بوتان"], ["تيمور", "تيمور الشرقيه"], ["بابوا", "بابوا غينيا الجديده"], ["ساموا", "ساموا"], ["تونغا", "تونغا"], ["الفتح", "الفتح"], ["الحسم", "الحسم"], ["فاسكو", "فاسكو دا غاما"], ["ديربي", "ديربي كاونتي"], ["كوينس", "كوينس بارك رينجرس"], ["لوتون", "لوتون تاون"], ["ليدس", "ليدس يونايتد"], ["روما", "روما"], ["باير", "باير ليفركوسن"], ["ليون", "ليون"], ["لانس", "لانس"], ["اهلي", "اهلي طرابلس"], ["وفاق", "وفاق سطيف"], ["غلطه", "غلطه سراي"], ["تونس", "تونس"], ["غانا", "غانا"], ["قبرس", "قبرس"], ["جنوب", "جنوب افريقيا"], ["مالي", "مالي"], ["عمان", "عمان"], ["ويلس", "ويلس"], ["بيرو", "بيرو"], ["كندا", "كندا"], ["كولن", "كولن"], ["بنين", "بنين"], ["بودو", "بودو غليمت"], ["كلوب", "كلوب بروج"], ["كومو", "كومو"], ["نانت", "نانت"], ["جنوي", "جنوي"], ["لاسك", "لاسك لينتس"], ["ميتس", "ميتس"], ["بنما", "بنما"], ["بيسا", "بيسا"], ["وادي", "وادي دجله"], ["انبي", "انبي"], ["نهضه", "نهضه بركان"], ["رايو", "رايو فاليكانو"], ["سباح", "سباح"], ["توغو", "توغو"], ["يانغ", "يانغ افريكانس"], ["بليس", "بليس"], ["كوبا", "كوبا"], ["سينت", "سينت مارتن"], ["لاوس", "لاوس"], ["غوام", "غوام"], ["فيجي", "فيجي"], ["ابها", "ابها"], ["نيوم", "نيوم"], ["ريفر", "ريفر بليت"], ["بوكا", "بوكا جونيورس"], ["ستوك", "ستوك سيتي"], ["ليل", "ليل"], ["نيس", "نيس"], ["قره", "قره باغ"], ["عين", "عين تموشنت"], ["مسر", "مسر"], ["كوت", "كوت ديفوار"], ["جبل", "جبل طارق"], ["قطر", "قطر"], ["ايك", "ايك اسينا"], ["هال", "هال سيتي"], ["لاس", "لاس بالماس"], ["ابو", "ابو قير للاسمده"], ["غسل", "غسل المحله"], ["بلد", "بلد الوليد"], ["رين", "رين"], ["ساو", "ساو باولو"], ["بي", "بي اس في ايندهوفن"], ["سد", "سد"]];

// ------------------------------------------------------------------
// Small helpers — all O(short string). No heavy libraries.
// ------------------------------------------------------------------

function log(event, fields = {}) {
  // Structured logs: readable in `wrangler tail` / Workers Logs.
  // NEVER log token values or full secrets — only names/booleans.
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...fields }));
}

// Algiers date (UTC+1 year-round, no DST). Slot keys are keyed on
// the ALGIERS date of the slot (GLUE.md §1.2). For every slot hour
// (07:00–21:00 UTC = 08:00–22:00 CET) the UTC and Algiers dates
// agree, but this helper makes the rule explicit instead of lucky.
function algiersDate(d) { return new Date(d.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10); }

function slotForHour(hour) {
  // Check hour 7 -> 1, 9 -> 2, ... 21 -> 8 (CircleCI slots).
  // Worker-only extras: 8 -> 9, 12 -> 10, 16 -> 11, 20 -> 12.
  // Anything else -> null.
  if (hour < SLOT_START_HOUR) return null;
  const n = (hour - SLOT_START_HOUR) / SLOT_INTERVAL_HOURS + 1;
  if (Number.isInteger(n) && n >= 1 && n <= CIRCLECI_SLOT_COUNT) return n;
  for (const [s, h] of Object.entries(WORKER_EXTRA_SLOT_HOUR)) if (h === hour) return Number(s);
  return null;
}

function slotForSweepHour(hour) {
  // Sweep hour 8 -> 1, 10 -> 2, ... 22 -> 8 (T+90 after the slot
  // start: slot N starts 7+(N-1)*2 UTC, sweep at +90 min).
  // Worker-only extras sweep 90 min after their start too:
  // 9 -> 9, 13 -> 10, 17 -> 11, 21 -> 12.
  if (hour < SLOT_START_HOUR + 1) return null;
  const n = (hour - SLOT_START_HOUR - 1) / SLOT_INTERVAL_HOURS + 1;
  if (Number.isInteger(n) && n >= 1 && n <= CIRCLECI_SLOT_COUNT) return n;
  for (const [s, h] of Object.entries(WORKER_EXTRA_SLOT_HOUR)) if (h + 1 === hour) return Number(s);
  return null;
}

// (No categoryForSlot: slots are per-page now — the page is a
// parameter everywhere, never derived from the slot number.)

function isLive(env) {
  // True only when publishing is really on: the master switch AND
  // dry-run off. Used to decide whether a "dry-run-done" record
  // still blocks a slot.
  return (env.PUBLISHING_ENABLED || "false") === "true" && (env.DRY_RUN || "true") !== "true";
}

// TEXT_ONLY mode (owner 2026-11-20, reversible — "no photos until Meta
// answers" the photo-safety question): when env.TEXT_ONLY === "true",
// every news post publishes TEXT-ONLY — no photo is attached, no photo
// is fetched or rendered, and the slot photo gates are bypassed so a
// slot posts on text alone. When "false" (the default), behaviour is
// exactly as today. The photo pipeline stays intact; flipping back is
// a one-var change (TEXT_ONLY="false"), no code change.
function isTextOnly(env) {
  return (env.TEXT_ONLY || "false") === "true";
}

// FNV-1a 32-bit hash — cheap, no crypto needed (dedup only, not
// security). crypto.subtle.digest would also work but costs an
// async round-trip for no benefit here.
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function stripTags(s) {
  return (s || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function decodeEntities(s) {
  return (s || "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, n) => { const c = Number(n); return c > 31 && c < 0x110000 ? String.fromCodePoint(c) : ""; })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => { const c = parseInt(n, 16); return c > 31 && c < 0x110000 ? String.fromCodePoint(c) : ""; })
    .replace(/&amp;/g, "&"); // last: decoding &amp; first re-scanned its output ("&amp;lt;&amp;gt;" became a tag and was stripped)
}

function cleanText(s) {
  // CDATA, tags, entities, whitespace — in that order.
  return stripTags(decodeEntities((s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1"))).trim();
}

function containsBanned(text) {
  const t = (text || "").toLowerCase();
  return BANNED.some((w) => new RegExp("(?<![a-z0-9])" + w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![a-z0-9])").test(t)); // whole-word: "mad" must not match madrid, "ils" must not match details
}

function firstSentence(text, maxLen = 200) {
  // First sentence only — keeps the post short and factual.
  const m = (text || "").split(/[.!؟\n]/).map((s) => s.trim()).find((s) => s.length > 20);
  const s = m || (text || "").trim();
  return s.length > maxLen ? s.slice(0, maxLen - 1).trimEnd() + "…" : s;
}

// 2026-11-23 (sports audit): the LLM slot legs only saw the FIRST
// sentence of the description (500 chars) — when the snippet lacked
// the number/date, the model invented one (Man Utd "lost by three
// goals" for a 4-0, "الرابع من الشهر" for 22 Nov, "Amelia Shaw 12'"
// for Khadija Shaw 10', 1 Nov for a 22 Nov match). Give the legs the
// FULL source: the whole description, HTML-stripped (RSS descriptions
// carry <p>/<a> tags; JSON feeds are already clean via cleanText),
// capped ~1500 chars. firstSentence stays for the template fallback.
function slotSourceText(item) {
  const d = cleanText(item.description || "");
  return d.length > 1500 ? d.slice(0, 1499).trimEnd() + "…" : d;
}

function normTokens(title) {
  return (title || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 2);
}

function tokenOverlap(a, b) {
  // Fraction of the shorter title's tokens found in the other title.
  // Cheap corroboration: same story in two outlets, no LLM needed.
  const ta = new Set(normTokens(a));
  const tb = new Set(normTokens(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  const [small, big] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  let hit = 0;
  for (const w of small) if (big.has(w)) hit++;
  return hit / small.size;
}

// ------------------------------------------------------------------
// MATCH-DEDUP: team-pair extraction + registry (2026-11-23).
// Token-overlap was MEASURED and REJECTED as a duplicate signal
// (true dups score 0.00–0.39, distinct stories 0.43–0.67 —
// boilerplate dominates); the team pair is the signal.
// ------------------------------------------------------------------
const normLatin = (s) => String(s || "").normalize("NFKD").replace(/\p{M}/gu, "").replace(/ß/g, "ss").replace(/ø/g, "o").replace(/đ/g, "d").replace(/ł/g, "l").toLowerCase();
const normArKey = (s) => String(s || "").replace(/[\u064B-\u065F\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[سصزظذث]/g, "س");
const toksLatin = (s) => normLatin(s).replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
const toksAr = (s) => normArKey(s).replace(/[^\u0600-\u06FFa-z0-9]+/g, " ").trim().split(" ").filter(Boolean);

// Arabic attached prefixes (2026-11-23): the definite article and the
// prepositions/conjunctions ل/ب/ك/و/ف glue onto the team name
// ("لمانشستر يونايتد", "الليفربول", "وتشيلسي") — without stripping,
// the phrase never matches and the pair is missed (the live
// 22 Nov Man Utd post writes "لمانشستر يونايتد"). A token is
// stripped only when the remainder is a real team-name token — so
// "ليدز" (ل is part of the name) and "الزمالك" (ال is part of the
// name) are never damaged, and "فريق"/"فوز" are untouched.
let _arTeamTokens = null;
function arTeamTokens() {
  if (!_arTeamTokens) {
    _arTeamTokens = new Set();
    for (const [phrase] of MATCH_TEAMS_AR) for (const t of phrase.split(" ")) _arTeamTokens.add(t);
  }
  return _arTeamTokens;
}
function stripArTeamPrefix(tok, teamTokens) {
  if (teamTokens.has(tok)) return tok;
  const cands = [];
  if (tok.startsWith("ال") && tok.length > 3) cands.push(tok.slice(2));
  // 2026-11-26 (Isak post): "ف" was in this set ("لبكوف") and it
  // stripped the first name "فلوريان" (Florian) down to "لوريان"
  // (Lorient) — a phantom third team, so extractMatchTeams returned
  // null and the live-score gate never saw the match. "ف" (fa) is a
  // VERB conjunction ("then/so"); team names take "و" (wa, "and")
  // when conjoined, never "ف" — so "ف" is not a team prefix.
  if ("لبكو".includes(tok[0]) && tok.length > 2) cands.push(tok.slice(1));
  for (const c of cands) {
    const r = stripArTeamPrefix(c, teamTokens);
    if (teamTokens.has(r)) return r;
  }
  return tok;
}

// Result markers: a story is a MATCH story only if it carries a
// result (score or result verb). A transfer/presser story naming two
// clubs ("Arsenal want Chelsea's star") yields no key and can never
// block a later real match post. Bare "هدف" is deliberately NOT a
// marker (any goal mention would qualify); match reports always
// carry فوز/خسارة/تعادل/أهداف or a score word. Season year ranges are
// NOT scores: "2024-2025" / "2024-25" / "٢٠٢٤-٢٠٢٥" must never fire the
// gate, or a season preview naming two clubs mints a phantom match key
// and blocks the real result post for 72 h (w6w06, 1 Dec 2026 —
// node-proven: the preview key equalled the real result key). The
// guard skips ONLY a 4-digit first number: no scoreline in any sport
// starts with 4 digits (max real score is 3 digits, NBA 112-98), so
// no real result is eaten. Two-digit years ("24-25") are deliberately
// NOT guarded — they are indistinguishable from real handball/basketball
// scores. EN relies on \b to block mid-number starts; AR has no \b
// (plain \b is wrong for Arabic terms), so it also needs the lookbehind
// — otherwise the engine matches "٢٤-٢٠٢٥" inside "٢٠٢٤-٢٠٢٥".
const MATCH_RESULT_EN = /(?!\d{4}\s*[-–—]\s*\d{2,4}\b)\b\d+\s*[-–—]\s*\d+\b|\b(beat|beats|beaten|defeat|defeats|defeated|draw|drew|win|wins|won|lost|lose|loses|victory|thrash|thrashes|thrashed|edge|edges|edged|stun|stuns|stunned|rout|routs|routed|comeback)\b/i;
const MATCH_RESULT_AR = /(?<![٠-٩0-9])(?![٠-٩0-9]{4}\s*[-–—]\s*[٠-٩0-9]{2,4})[٠-٩0-9]+\s*[-–—]\s*[٠-٩0-9]+|أهداف|فوز|فاز|خسر|خسارة|تعادل|انتصار|رباعية|ثلاثية|ثنائية|خماسية|سداسية|برباعية|بثلاثية|بثنائية|سقط|تغلب|هزيمة|فازت|خسرت|تعادلا|فازا|اكتسح|اكتساح|سحق|تعادلت/;
function isMatchStory(text, lang) {
  if (!text) return false;
  return lang === "ar" ? MATCH_RESULT_AR.test(text) : MATCH_RESULT_EN.test(text);
}

// First-token index over the team lists (built once per isolate):
// the extraction is O(text tokens × phrases per first token)
// instead of O(phrases × text tokens), so it costs ~nothing per
// candidate inside the 60 s ladder deadline.
let _matchIndex = null;
function matchIndex(lang) {
  if (!_matchIndex) _matchIndex = {};
  if (!_matchIndex[lang]) {
    const idx = new Map();
    for (const [phrase, id] of (lang === "ar" ? MATCH_TEAMS_AR : MATCH_TEAMS_EN)) {
      const pt = phrase.split(" ");
      if (!idx.has(pt[0])) idx.set(pt[0], []);
      idx.get(pt[0]).push([pt, id]);
    }
    for (const arr of idx.values()) arr.sort((a, b) => b[0].length - a[0].length);
    _matchIndex[lang] = idx;
  }
  return _matchIndex[lang];
}

// Longest-match phrase scan. Matched token spans are consumed, so
// "Milan" never matches inside "Inter Milan" and "City"/"United"
// alone never match (they are not in the lists). Women/youth
// markers are part of the id ("…|w", "…|u19"), so "Arsenal Women"
// never collides with "Arsenal". Returns the sorted pair of club
// ids, or null when the text does not name exactly two teams.
function extractMatchTeams(text, lang) {
  if (!text) return null;
  let toks = lang === "ar" ? toksAr(text) : toksLatin(text);
  if (lang === "ar") { const tt = arTeamTokens(); toks = toks.map((t) => stripArTeamPrefix(t, tt)); }
  if (toks.length < 2) return null;
  const idx = matchIndex(lang);
  const found = new Map();
  const used = new Array(toks.length).fill(false);
  for (let i = 0; i < toks.length; i++) {
    if (used[i]) continue;
    const cands = idx.get(toks[i]);
    if (!cands) continue;
    for (const [pt, id] of cands) {
      if (i + pt.length > toks.length) continue;
      if (used.slice(i, i + pt.length).some(Boolean)) continue;
      let ok = true;
      for (let j = 0; j < pt.length; j++) if (toks[i + j] !== pt[j]) { ok = false; break; }
      if (!ok) continue;
      for (let j = 0; j < pt.length; j++) used[i + j] = true;
      if (!found.has(id)) found.set(id, pt.length);
      break;
    }
  }
  if (found.size !== 2) return null;
  return [...found.keys()].sort();
}

// A match key from the FIRST sentence/line that names exactly two
// teams in a match story. Sentence-scoped so a multi-match roundup
// ("أبرز محطات الجولة…") still yields the pair of the match its
// sentence covers, instead of failing on the 3+ teams the whole
// article names. Returns "idA|idB" (sorted) or null.
function extractMatchKey(text, lang) {
  if (!text) return null;
  const parts = String(text).split(/[\n.!؟;؛]+/).map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    if (!isMatchStory(part, lang)) continue; // the result marker must be in the SAME sentence as the pair (a marker elsewhere keyed "Arsenal want Chelsea star. Liverpool beat Everton 2-0." as Arsenal|Chelsea)
    const teams = extractMatchTeams(part, lang);
    if (teams) return teams[0] + "|" + teams[1];
  }
  return null;
}

async function loadPostedMatches(env, page) {
  let raw = null;
  try { raw = await env.KAHWA_STATE.get(postedMatchesKey(page)); } catch { /* KV read failure: fail open, the pick-time check just sees an empty registry */ }
  let arr = [];
  try { arr = raw ? JSON.parse(raw) : []; } catch { arr = []; }
  const cutoff = Date.now() - KV_TTL_MATCH_S * 1000;
  return (Array.isArray(arr) ? arr : []).filter((e) => e && typeof e.m === "string" && typeof e.ts === "number" && e.ts > cutoff);
}
async function savePostedMatches(env, page, arr) {
  const cutoff = Date.now() - KV_TTL_MATCH_S * 1000;
  // Re-read and merge before writing: loadPostedMatches fails open to [] on a KV read error, so a caller's load->push->save
  // used to write back a one-entry array and wipe the registry. A read that fails HERE skips the write instead.
  let raw;
  try { raw = await env.KAHWA_STATE.get(postedMatchesKey(page)); } catch (e) { log("posted_matches_save_skip", { page, reason: "kv read failed" }); return; }
  let cur = [];
  try { cur = raw ? JSON.parse(raw) : []; } catch { cur = []; }
  const valid = (e) => e && typeof e.m === "string" && typeof e.ts === "number" && e.ts > cutoff;
  const merged = new Map();
  for (const e of [...(Array.isArray(cur) ? cur : []), ...(Array.isArray(arr) ? arr : [])]) if (valid(e)) { const p = merged.get(e.m); if (!p || e.ts > p.ts) merged.set(e.m, e); }
  const pruned = [...merged.values()];
  await env.KAHWA_STATE.put(postedMatchesKey(page), JSON.stringify(pruned), { expirationTtl: KV_TTL_MATCH_S }).catch((e) => log("posted_matches_write_fail", { page, reason: String(e?.name || e).slice(0, 80) }));
}

// ------------------------------------------------------------------
// HTTP fetch with a byte cap — the CPU guard for feed parsing.
// Reads at most maxBytes via the stream reader, then cancels.
// Network wait does not count as CPU; decoding/parsing the capped
// bytes is the only CPU-charged part.
// ------------------------------------------------------------------

// Reads at most maxBytes from an already-fetched response body via the
// stream reader, then cancels. Shared by fetchCappedText and the FotMob
// news fetch (which goes through fotmobFetch for its x-mas header).
async function readCappedText(res, maxBytes) {
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.byteLength > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - total));
      total = maxBytes;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  return new TextDecoder().decode(buf);
}

async function fetchCappedText(url, maxBytes, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "User-Agent": "KahwaWorker/1.0 (text-only backup)",
        Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, application/json;q=0.9",
      },
    });
    if (!res.ok || !res.body) return null;
    return await readCappedText(res, maxBytes);
  } catch {
    return null; // timeout / network error / abort — caller treats as "no feed"
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------------
// Feed parsing — regex only, bounded input, no DOM/XML library.
// Patterns have no nested quantifiers (no catastrophic backtracking)
// and run over at most MAX_FEED_BYTES of input.
// ------------------------------------------------------------------

function tagContent(block, tag) {
  // <tag>...</tag>, tolerating attributes and CDATA.
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? cleanText(m[1]) : "";
}

// ------------------------------------------------------------------
// Feed image extraction — feeds the Voholabs photo path (PR #14).
// fetchFeed used to extract NO images, so picked.image was always
// undefined and the photo path never fired in slots. Each parsed
// item now carries `image` ONLY when a usable image was found;
// items without one have no `image` key at all, so text-only slots
// behave exactly as before (postPickedItem forwards
// picked.image || undefined).
//
// Priority, per item: (1) media:content / media:thumbnail with an
// image type, (2) <enclosure> with an image type (RSS) or an Atom
// <link rel="enclosure" type="image/...">, (3) the first <img> in
// the item's description/content HTML as fallback. A candidate is
// used only if it normalizes to an https URL (see below).
//
// Normalization: relative URLs resolve against the feed URL;
// data: URIs and non-https schemes are dropped. The photo path
// (callVoholabs) accepts https URLs of at most 2048 chars only —
// an http URL handed to it would fail closed there AND count as a
// leg failure toward the scheduler breaker, so it is dropped here
// and the next candidate (or text-only) wins instead.
// ------------------------------------------------------------------

const IMAGE_EXT_RE = /\.(?:jpe?g|png|gif|webp|avif|svg)(?:[?#]|$)/i;

function normalizeFeedImage(raw, feedUrl) {
  if (typeof raw !== "string") return "";
  const u = decodeEntities(raw.trim());
  if (!u || u.length > 2048) return "";
  if (/^data:/i.test(u)) return ""; // data: URIs are never a hosted image
  let abs;
  try {
    abs = new URL(u, feedUrl || undefined).href;
  } catch {
    return "";
  }
  if (!/^https:\/\/[^/\s]+/i.test(abs) || abs.length > 2048) return "";
  return abs;
}

// attr="..." inside one raw tag string, e.g. `<media:content ...>`.
// The attribute must be preceded by whitespace so `data-type` never
// matches a lookup for `type`.
function attrFromTag(tagText, attr) {
  const m = (tagText || "").match(new RegExp(`(?:^|\\s)${attr}\\s*=\\s*["']([^"']*)["']`, "i"));
  return m ? m[1] : "";
}

// BBC ichef / Guardian Guim serving rewrites (fix 2026-11-20,
// slot-quality): feeds carry small renditions; the same image is
// served bigger. Returns the rewritten URL + the width scale factor
// (so the recorded height can be scaled by the same factor).
function rewriteFeedImageUrl(url) {
  // BBC ichef: /ace/standard/240/ or /ace/ws/240/ -> /ace/<variant>/1024/.
  // Verified live: the ghost thumbnail at /standard/1024/ is a real
  // 1024x576 image (825,765 B).
  const ichef = url.match(/^(https:\/\/ichef\.bbci\.co\.uk\/ace\/[^/]+\/)(\d+)(\/.*)$/);
  if (ichef) {
    const before = parseInt(ichef[2], 10);
    if (before > 0 && before < 1024) return { url: ichef[1] + "1024" + ichef[3], scale: 1024 / before }; // upgrade only: a /1920/ rendition was rewritten DOWN to 1024
    return { url, scale: 1 };
  }
  // Guardian Guim is deliberately NOT rewritten: the ?s= param is an
  // HMAC over the URL including width, and it expires within minutes
  // — changing width=700 to width=1000 (or dropping s) returns HTTP
  // 401 "invalid signature" (verified live 20 Nov: fresh 700 URL
  // serves 700x560, any rewritten width 401s). A rewritten Guim URL
  // would hand Voholabs a dead photo. Guardian's largest rendition
  // is 700 px, so a Guardian-sourced slot fails the 800 px photo
  // gate and is skipped (fail closed) — BBC / France24 / Ars serve
  // 1024+ and pass. The signature also expires fast: the worker
  // fetches the feed and posts within minutes, inside the window.
  return { url, scale: 1 };
}

// Effective image dimensions for a feed image. Width/height attributes
// win; otherwise the size rides in the URL itself: Guardian Guim crops
// (.../688_0_6880_5504/master/... — aspect from the crop, Guim tags
// carry width only, never height), France24 /w:1024/p:16x9/, BBC ichef
// /standard/240/ (width only — height stays unknown). Returns nulls
// when the size cannot be derived: no dimension metadata means the
// slot photo gate fails (fail closed).
function imageSizeFrom(url, wAttr, hAttr) {
  let w = parseInt(wAttr, 10) || null;
  let h = parseInt(hAttr, 10) || null;
  if (w && h) return { width: w, height: h };
  const crop = url.match(/\/(\d+)_(\d+)_(\d+)_(\d+)\/master\//);
  if (w && !h && crop) {
    const cw = parseInt(crop[3], 10), ch = parseInt(crop[4], 10);
    if (cw > 0 && ch > 0) h = Math.round((w * ch) / cw);
  }
  if (w && h) return { width: w, height: h };
  const f24 = url.match(/\/w:(\d+)\/p:(\d+)x(\d+)\//);
  if (f24) {
    const fw = parseInt(f24[1], 10), fa = parseInt(f24[2], 10), fb = parseInt(f24[3], 10);
    if (fw > 0 && fa > 0 && fb > 0) return { width: fw, height: Math.round((fw * fb) / fa) };
  }
  if (!w) {
    const ichef = url.match(/ichef\.bbci\.co\.uk\/ace\/[^/]+\/(\d+)\//);
    if (ichef) w = parseInt(ichef[1], 10) || null;
  }
  return { width: w || null, height: h || null };
}

function extractItemImage(block, feedUrl) {
  // Collect every usable image candidate, then return the WIDEST —
  // the old first-wins pick took Guardian's 140 px rendition and
  // BBC's 240 px thumbnail and published it full-size (the 2026-11-20
  // "blurry photo"). Returns {url, width, height} (width/height null
  // when underivable) or "" when the item carries no usable image.
  const cands = [];
  const push = (tagText, tagName, urlRaw) => {
    const raw = normalizeFeedImage(urlRaw, feedUrl);
    if (!raw) return;
    const type = attrFromTag(tagText, "type");
    const medium = attrFromTag(tagText, "medium");
    // (1) media:content, then media:thumbnail — an explicit image type
    // wins; with no type, an image extension (or medium="image") does.
    // A video media:content is skipped, never taken.
    const looksImage = type
      ? /^image\//i.test(type) || /^image$/i.test(medium)
      : /^image$/i.test(medium) || IMAGE_EXT_RE.test(raw) || tagName === "media:thumbnail";
    if (!looksImage) return;
    const rw = rewriteFeedImageUrl(raw);
    const size = imageSizeFrom(raw, attrFromTag(tagText, "width"), attrFromTag(tagText, "height"));
    let width = size.width, height = size.height;
    if (rw.scale !== 1 && width) {
      width = Math.round(width * rw.scale);
      if (height) height = Math.round(height * rw.scale);
    }
    cands.push({ url: rw.url, width: width || null, height: height || null });
  };
  for (const tag of ["media:content", "media:thumbnail"]) {
    for (const m of block.matchAll(new RegExp(`<${tag}\\b[^>]*>`, "gi"))) {
      push(m[0], tag, attrFromTag(m[0], "url"));
    }
  }
  // (2) RSS <enclosure> with an image type; an Atom <link
  // rel="enclosure" type="image/..."> carries the same meaning.
  for (const m of block.matchAll(/<enclosure\b[^>]*>/gi)) {
    if (/^image\//i.test(attrFromTag(m[0], "type"))) push(m[0], "enclosure", attrFromTag(m[0], "url"));
  }
  for (const m of block.matchAll(/<link\b[^>]*>/gi)) {
    if (attrFromTag(m[0], "rel") !== "enclosure") continue;
    if (!/^image\//i.test(attrFromTag(m[0], "type"))) continue;
    push(m[0], "link", attrFromTag(m[0], "href"));
  }
  // (3) First <img> in the item HTML (usually inside description /
  // content:encoded). Descriptions arrive CDATA-wrapped or
  // entity-escaped, so search the decoded block: a literal <img>
  // survives decoding unchanged, an escaped &lt;img&gt; becomes one.
  const decoded = decodeEntities(block);
  for (const m of decoded.matchAll(/<img\b[^>]*>/gi)) {
    push(m[0], "img", attrFromTag(m[0], "src") || attrFromTag(m[0], "data-src"));
  }
  if (cands.length === 0) return "";
  let best = cands[0];
  for (const c of cands) {
    if ((c.width || 0) > (best.width || 0)) best = c;
  }
  return best;
}

// Guardian option (e) — article-page photo upgrade (Momo's approval
// 2026-11-22 19:31 CET; quality bar: the ORIGINAL photo must be
// >= 800 px wide — 800 is sufficient, 1920 is nice-to-have only).
// The Guardian feed's largest rendition is 700 px (Guim ?s= HMAC —
// rewriting the width 401s, verified live 20 Nov), so a Guardian item
// can never pass the 800x450 slot gate from its feed photo alone.
// The article page itself serves its own og:image at 1200 px wide
// (verified live 22 Nov, Hull–Brighton match report: og:image
// width=1200, height=960) — the URL is used EXACTLY as served, never
// rewritten to a bigger width (no upscaling: the served rendition IS
// the original at that size). A candidate is accepted ONLY when its
// width is provably >= 800 and its height >= 450; anything smaller,
// or with underivable dimensions, fails — no small-photo fallback.
const GUARDIAN_ARTICLE_UPGRADE_MAX = 3;   // article fetches per slot, bounds latency
const GUARDIAN_ARTICLE_TIMEOUT_MS = 8000; // per article-page fetch
const GUARDIAN_ARTICLE_MAX_BYTES = 256 * 1024; // og:image lives in <head>; the cap only bounds the read

function isGuardianItem(it) {
  if (String(it.sourceName || "").includes("الغارديان")) return true;
  return String(it.image || "").includes("i.guim.co.uk");
}

// Effective dimensions for a Guim URL: width/height attributes win;
// otherwise the ?width= param in the URL declares the served width
// and the crop in the path derives the height (same derivation as
// imageSizeFrom). Returns {width, height} with nulls when underivable.
function guimSizeFromUrl(url, wAttr, hAttr) {
  let size = imageSizeFrom(url, wAttr, hAttr);
  if (!size.width) {
    const qw = String(url || "").match(/[?&]width=(\d+)/);
    if (qw) size = imageSizeFrom(url, qw[1], "");
  }
  return size;
}

// Parse a Guardian article page's HTML for its large photo. Prefers
// og:image (+ og:image:width/height when present); falls back to the
// largest <img> on the page. Returns {url, width, height} or null.
// The URL is returned exactly as served — never rewritten.
function guardianArticlePhotoFromHtml(html) {
  const text = String(html || "");
  // og:image first: the article's own hero photo at Guardian's size.
  const og = text.match(/<meta[^>]+property=["']og:image["'][^>]*content=["']([^"']+)["']/i)
    || text.match(/<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:image["']/i);
  const ogUrl = og ? decodeEntities(og[1]) : "";
  if (ogUrl) {
    const wM = text.match(/<meta[^>]+property=["']og:image:width["'][^>]*content=["'](\d+)["']/i)
      || text.match(/<meta[^>]+content=["'](\d+)["'][^>]*property=["']og:image:width["']/i);
    const hM = text.match(/<meta[^>]+property=["']og:image:height["'][^>]*content=["'](\d+)["']/i)
      || text.match(/<meta[^>]+content=["'](\d+)["'][^>]*property=["']og:image:height["']/i);
    const size = guimSizeFromUrl(ogUrl, wM ? wM[1] : "", hM ? hM[1] : "");
    if (size.width && size.width >= 800 && size.height && size.height >= 450) {
      return { url: ogUrl, width: size.width, height: size.height };
    }
    return null; // og:image present but too small / height unknown — fail, no fallback to the feed's small photo
  }
  // No og:image: largest <img> on the page, same gate.
  let best = null;
  for (const m of text.matchAll(/<img\b[^>]*>/gi)) {
    const src = attrFromTag(m[0], "src") || attrFromTag(m[0], "data-src");
    if (!src) continue;
    const size = guimSizeFromUrl(src, attrFromTag(m[0], "width"), attrFromTag(m[0], "height"));
    if (!size.width || !size.height) continue;
    if (size.width < 800 || size.height < 450) continue;
    if (!best || size.width > best.width) best = { url: src, width: size.width, height: size.height };
  }
  return best;
}

// Fetch a Guardian article page and return its large photo
// ({url, width, height}) or null. Best-effort: any failure means
// "no upgrade" — the caller leaves the item untouched. Reuses
// fetchCappedText (verified live 22 Nov: Guardian serves the article
// HTML 200 to the worker's own UA + Accept headers).
async function fetchGuardianArticlePhoto(articleUrl) {
  const html = await fetchCappedText(articleUrl, GUARDIAN_ARTICLE_MAX_BYTES, GUARDIAN_ARTICLE_TIMEOUT_MS);
  if (!html) return null;
  return guardianArticlePhotoFromHtml(html);
}

// Upgrade pass (Guardian option (e)): for Guardian items whose best
// feed photo is under the 800x450 gate, try the article page once —
// the article's own og:image is the original at 1200 px, so the item
// can pass the gate. On success the item's image/dimensions are
// replaced in place and `imageSource` records the provenance (the
// fetched width is logged, so the quality is verifiable); on failure
// the item is left untouched and the existing gates decide (a Guardian
// item with no >= 800 article photo still fails the gate — no
// small-photo fallback, no upscaling). At most
// GUARDIAN_ARTICLE_UPGRADE_MAX attempts per call, highest scorer
// first; each attempt is one bounded fetch.
async function upgradeGuardianPhotos(...lists) {
  const needy = [];
  for (const list of lists) {
    for (const it of list || []) {
      if (!isGuardianItem(it)) continue;
      if ((it.imageWidth || 0) >= 800 && (it.imageHeight || 0) >= 450) continue; // already passes the gate
      if (!it.link) continue;
      needy.push(it);
    }
  }
  needy.sort((a, b) => scoreSlotItem(b).score - scoreSlotItem(a).score);
  let attempts = 0;
  for (const it of needy) {
    if (attempts >= GUARDIAN_ARTICLE_UPGRADE_MAX) break;
    attempts++;
    let photo = null;
    try { photo = await fetchGuardianArticlePhoto(it.link); } catch { photo = null; }
    if (!photo) {
      log("guardian_photo_upgrade", { result: "no-article-photo", title: String(it.title || "").slice(0, 80) });
      continue;
    }
    it.image = photo.url;
    it.imageWidth = photo.width;
    it.imageHeight = photo.height;
    it.imageSource = "guardian-article";
    log("guardian_photo_upgrade", { result: "upgraded", width: photo.width, height: photo.height, imageSource: "guardian-article", title: String(it.title || "").slice(0, 80) });
  }
  return attempts;
}

function parseRssItems(xml, feedUrl, maxItems = MAX_ITEMS_PER_FEED) {
  const items = [];
  // RSS <item> blocks first, then Atom <entry> blocks.
  const blocks = [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)].map((m) => m[1]); // attribute-tolerant: RDF <item rdf:about="…"> parsed to zero items
  if (blocks.length === 0) {
    for (const m of xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)) blocks.push(m[1]); // same: namespaced Atom <entry xmlns:…> parsed to zero items
  }
  for (const b of blocks.slice(0, maxItems)) {
    const title = tagContent(b, "title");
    if (!title) continue;
    // Atom links are <link href="..."/>; RSS links are <link>...</link>.
    let link = tagContent(b, "link");
    if (!link) {
      const lms = [...b.matchAll(/<link\b[^>]*>/gi)];
      const lmPick = lms.find((m) => !/\brel=["']/i.test(m[0]) || /\brel=["']alternate["']/i.test(m[0])) || lms[0]; // Atom: the article is rel="alternate" (or no rel); the first <link> can be rel="replies" (Blogger) and published the comments-feed URL as the post link
      const lm = lmPick && lmPick[0].match(/href=["']([^"']+)["']/i);
      if (lm) link = lm[1];
    }
    const guid = tagContent(b, "guid") || link || title;
    const desc = tagContent(b, "description") || tagContent(b, "summary") || tagContent(b, "content:encoded") || tagContent(b, "content") || "";
    // 2026-11-26 (radical freshness fix, audit A H1): NO `updated`
    // fallback — in Atom <updated> is last-modified, not publish time,
    // so a live-blog item published 12 h ago but updated 5 min ago
    // would masquerade as fresh. Items with neither pubDate nor
    // published are undated and skipped at pick (existing behaviour).
    const pubDate = tagContent(b, "pubDate") || tagContent(b, "published") || "";
    const item = { title, link, guid, description: desc, pubDate };
    // Image, when the item carries a usable one — see
    // extractItemImage (widest rendition + effective dimensions).
    // Items without one have NO `image` key, so picked.image stays
    // undefined and text-only slots behave exactly as before.
    // Dimensions ride on the item for the slot photo-size gate.
    const image = extractItemImage(b, feedUrl);
    if (image) {
      item.image = image.url;
      if (image.width) item.imageWidth = image.width;
      if (image.height) item.imageHeight = image.height;
    }
    items.push(item);
  }
  return items;
}

function parseJsonFeed(text, feedUrl, maxItems = MAX_ITEMS_PER_FEED) {
  try {
    const j = JSON.parse(text);
    const arr = Array.isArray(j.items) ? j.items : [];
    return arr.slice(0, maxItems).map((it) => {
      const item = {
        title: cleanText(it.title || ""),
        link: it.url || it.external_url || "",
        guid: it.id || it.url || it.title || "",
        description: cleanText(it.content_text || it.summary || ""),
        pubDate: String(it.date_published || ""), // JSON feed publish time; without it every item was undated and skipped at pick. No date_modified fallback (same rule as Atom <updated>, H1)
      };
      // JSON Feed `image` / `banner_image`, same normalization as RSS.
      const image = normalizeFeedImage(it.image || it.banner_image || "", feedUrl);
      if (image) item.image = image;
      return item;
    }).filter((it) => it.title);
  } catch {
    return [];
  }
}

async function fetchFeed(feed, maxItems = MAX_ITEMS_PER_FEED) {
  const text = await fetchCappedText(feed.url, MAX_FEED_BYTES, FETCH_TIMEOUT_MS);
  if (!text) return [];
  return feed.type === "json" ? parseJsonFeed(text, feed.url, maxItems) : parseRssItems(text, feed.url, maxItems);
}

// ------------------------------------------------------------------
// LLM — ordered failover chain, BEST → WEAKEST, automatic.
// Standing rule (2026-11-07): rank best→weakest with automatic
// failover in that order, based on the latest news. Owner rule
// (Momo, 2026-11-07 ~23:51 CET): ADD ON TOP, NEVER DELETE — new
// legs go on top of the old ones; when a new leg runs out or stops,
// the OLD legs automatically take over. Old legs are the safety net
// UNDER the new ones, never deleted, never dropped from the order.
// The chain below is FIXED (no provider selector var): callLLM
// walks it top→bottom and returns the first usable text; the
// caller falls back to the template only when every leg fails.
// One request per leg tried, max_tokens 150, temperature 0.3.
// The slot never fails because the LLM failed.
//
// Rank 0 — PRODUCTION PRIMARY — Gemini 3.5 Flash-Lite
//   (gemini-3.5-flash-lite). PROMOTED 2026-11-16 (fix2-gemma-rank0):
//   Gemma 4 31B returns chronic 500s (0 ok in tail log 14–16 Nov,
//   breaker OPEN; known Google-side 31B instability since Apr 2026,
//   forum #140940 — NOT quota, NOT deprecation, NOT an outage).
//   Flash-Lite 15 RPM / 250K TPM / 500 RPD (re-verified 2026-11-16,
//   RESEARCH.md in fix2-gemma-rank0) covers the 300/day workload;
//   34/34 live successes. Key "kahwa-worker" already exists on
//   tffh (AI Studio, Default Gemini Project, Free tier, created
//   2026-11-08, no phone/card). CAVEATS: limits are per-project,
//   console-only, NOT guaranteed; Google no longer publishes
//   per-model free-tier numbers (check AI Studio).
//   Rank 1 — Gemini Gemma 4 (gemma-4-31b-it): REMOVED 2026-11-18
//   (owner order — cancelled, weaker than the main brain, no
//   automatic role). Was DEMOTED 2026-11-16 for chronic 500s.
//   Historical limits (kept for the record):
//   VERIFIED in our own AI Studio 2026-11-08 ~00:17 CET: Gemma 4
//   30 RPM / 16K TPM / 14.4K RPD; Flash-Lite 15 / 250K / 500;
//   Flash 5 / 250K / 20. Live smoke test PASSED 2026-11-08
//   ~00:19 CET (AI Studio Playground, gemma-4-31b-it returned
//   Arabic headlines, no rate-limit error — the banner was a stale
//   peak warning). Latency 24.9s for one headline prompt (875
//   tokens — the prompt invited multiple options); real post
//   prompts ask for ONE short headline, and a slow leg is moved
//   past by the chain's 25s budget / breaker.
//   Free-tier content is used to improve Google's products; Paid
//   tier is required to serve end users in the EEA/CH/UK. Secret
//   GEMINI_API_KEY.
//   Gemini 3.8 Flash is NOT a leg: 20 RPD — fails outright at
//   300/day. Excluded, not deleted as knowledge.
//   Gemma uses DIRECT AI Studio ONLY: Gemma via OpenRouter is DEAD
//   (0/20 in a 10-day test, 28 Oct–6 Nov 2026). Gemini 2.5
//   Pro/Flash were DEPRECATED 2 Nov 2026 and auto-reroute on
//   1 Dec — do not use 2.5 ids. Model ids are vars (verify at
//   deploy — Google renames models; a 404 moves to the next leg).
//   InfraOne (community check) logged 7,726 successes vs 5,366
//   failures on Gemini (mostly 429/503) — the breaker matters.
//   Rank 26 — RE-POINTED 2026-11-22 (Momo's order — the account works):
//   NVIDIA NIM, primary moonshotai/kimi-k3.1-pro + auto-failover chain
//   (minimax-m3.1-flash → muse-glimmer-30b → nemotron-3.5-lightning →
//   mistral-large-4-1t; all live-probed 22 Nov 2026, see the leg entry).
//   Account VERIFIED live 22 Nov (momomani1995, org "kahwa-coding",
//   API User Verified, 40 rpm); old model deepseek-ai/deepseek-v4.1-flash
//   EOL'd 16 Nov 2026 (HTTP 410). Key NIM_API_KEY in Infisical
//   (Never Expire). Eval-only: Trial Terms bar production use.
//   Ranks are not renumbered.
// Rank 3 (PAPER #1, PROTOTYPE-ONLY) — Z.ai GLM-4.7-Flash —
//   TEST-FIRST ONLY, never the default. Secret ZAI_API_KEY, flag
//   ZAI_TEST_ENABLED="true" REQUIRED. $0 on official pricing, no
//   cap published — UNPROVEN. Community verification (2026-11-07):
//   Z.ai is #1 ON PAPER only — PROTOTYPE-ONLY (no SLA, can change
//   without notice; trackers show ~1,000/day, 1 concurrent
//   request). Signup is email-only on international z.ai (no phone,
//   no card); mainland open.bigmodel.cn needs a Chinese phone.
//   Do NOT make it the default until a live test confirms signup
//   (no card/phone) + a successful call. Endpoint (verified
//   2026-11-07): https://api.z.ai/api/paas/v4/chat/completions,
//   model "glm-4.7-flash", OpenAI-compatible.
//   Rank 4 — Workers AI (env.AI binding, gpt-oss-120b:
//   "@cf/openai/gpt-oss-120b", ~4,841 neurons/day of the
//   10,000/day free pool — fits; alternates GLM-4.7-Flash /
//   Gemma-4-26b "@cf/google/gemma-4-26b-a4b-it", ~1,700/day).
//   Qwen3.8-27B does NOT fit (~13,541/day) — NEVER use it here.
//   Enable by uncommenting the [ai] binding in wrangler.toml.
//   Rank 5 — IteraCompute Qwen3.8-27B: REMOVED 2026-11-11
//   (hopeless-legs PR) — 13-day bridge only, free promotion ends
//   2026-11-24 00:00 PT; not a durable leg. Its vars were removed
//   with the leg. Do not re-add without freeing a binding slot.
//   Rank 6 — Hetzner Inference API: REMOVED 2026-11-11
//   (hopeless-legs PR) — no new keys are issued, experiment ends
//   8 Dec 2026. Its vars were removed with the leg. Do not re-add
//   without freeing a binding slot.
// Groq (ranks 7–9) — IF signup ever unblocks. Still the best
//   published free tier (30 RPM / 1,000 RPD / 200k TPD per model
//   confirmed, 100% uptime last 7 days, no outages in 90 days;
//   community check 2026-11-07) — it retakes #1 the day a signup
//   succeeds. Production default within Groq — Rank 7:
//   openai/gpt-oss-120b. Rank 8: qwen/qwen3.8-27b (best Arabic,
//   but PREVIEW — Groq: "evaluation purposes only, should not be
//   used in production", research 2026-11-08; used AFTER
//   gpt-oss-120b, never as the production default). Rank 9:
//   openai/gpt-oss-20b. Secret GROQ_API_KEY, endpoint
//   https://api.groq.com/openai/v1/chat/completions. 300 posts/day
//   = 30% of RPD and ~45% of TPD on ONE model; rotating 3 models
//   = 3,000 RPD / 600k TPD. CORRECTION: the model is qwen3.8-27b —
//   "qwen3-32b" does NOT exist on Groq (qwen3.6-27b was renamed
//   qwen3.8-27b on 14 Sep 2026). NOTE (2026-11-08): Groq signup is
//   BLOCKED for the project email (signup_blocked, 4 attempts) —
//   at deploy the chain skips ranks 8–10 (no key). No public source
//   documents the error or a workaround — only route is
//   support@groq.com / console.groq.com/support.
// OLD LEGS — last-resort, kept per the owner rule (never delete).
//   Rank 10 — Mistral (ministral-8b-latest; alternates
//   ministral-14b-latest, mistral-small-latest): phone/SMS
//   verification CONFIRMED mandatory by multiple guides
//   (community check 2026-11-07); limits unpublished since
//   7 Oct 2026; Large 3 deprecated 31 Oct. LAST-RESORT ONLY,
//   never relied on. The old key expires 2026-12-01 — renew it
//   ONLY if the owner wants this leg alive. Secret MISTRAL_API_KEY.
//   Rank 11 — LLM7 (100k tokens/24h, 1 req/s, 60/min, 250/hour;
//   key expires 2026-12-01). Model/endpoint are vars (set from
//   the project's lane config at deploy). Secret LLM7_API_KEY.
//   Rank 12 — Dahl (100M tokens ONCE per account, one-time trial,
//   not recurring; models GLM-5.3-Flash / DeepSeek V4 Flash /
//   MiniMax M2.7). Endpoint/model are vars (unverified — set from
//   lane config at deploy). Secret DAHL_API_KEY.
//   Rank 13 — InferX ($0 models, cap unpublished; no community
//   report in the window). Endpoint/model are vars. Secret
//   INFERX_API_KEY.
//   Rank 14 — Zro (NEW 1 Nov 2026: free daily GLM-5.3 Flash,
//   amount UNPUBLISHED, zero retention; promising, unresolved
//   quantity). Endpoint/model are vars. Secret ZRO_API_KEY.
//   Rank 15 — OpenRouter :free (50/day; CORRECTED DOWN: 16→12
//   free models, only 5/16 answered reliably in a 10-day test;
//   Gemma via OpenRouter is DEAD — use direct AI Studio only).
//   Model is a var (pick a :free model at deploy). Secret
//   OPENROUTER_API_KEY.
//   Rank 16 — SambaNova (DeepSeek-V3.1): REMOVED 2026-11-11
//   (cleanup PR) — known-dead (402 / free tier dead since
//   Aug/Sep 2026); its vars were already removed 2026-11-10.
//   Rank 27 (was 17) — Cohere (1,000 calls/month, EVAL-ONLY, barred from
//   production use — DEMOTED 2026-11-13 to last-resort, llm-chain audit;
//   endpoint shape UNVERIFIED — the OpenAI
//   compatibility endpoint is used, verify at deploy). Secret
//   COHERE_API_KEY.
//   Rank 18 — BeatAPI (limited-time, 1 RPM; no community report).
//   Endpoint/model are vars. Secret BEATAPI_API_KEY.
//   Rank 19 — IONET: REMOVED 2026-11-11 (hopeless-legs PR) —
//   no verified free tier (official page publishes no free
//   amount; do NOT attach a payment method). Its vars were
//   removed with the leg. Do not re-add without freeing a
//   binding slot.
//   Rank 20 — MANUS: NOT an LLM API (audit 2026-11-07). Kept at
//   the very bottom per the owner rule; the dispatcher logs and
//   skips it (no call shape, no key, no endpoint).
// KNOWN-DEAD — REMOVED 2026-11-11 (cleanup PR): Hugging Face
//   Inference (free credit $0 since 7 Oct 2026) and GitHub Models
//   (retired 30 Jul 2026) — both known-dead; their vars were
//   already removed 2026-11-10.
//   Rank 23 — template fallback (no LLM at all): pure feed data.
//     Always works; shorter, plainer posts.
//   DeepSeek OWN API: NO free tier (prepaid + phone) — NOT a leg.
//   Only a possible PAID fallback (~$1.60/month at this volume) if
//   the owner ever decides to pay — he has not. Do not add it.
//   NO thinking/reasoning models in the post legs (DeepSeek-R1 and
//   similar): ~1,500–3,000 thinking tokens/post, 50–90s latency,
//   300 posts ≈ 600k tokens/day = 3× Groq TPD. Non-thinking
//   instruct models only.
// Circuit breaker (KV key "kahwa:llm-breakers", one write only
// when a leg's state changed — the common case costs no write):
// 3 consecutive 429/5xx → OPEN 15 min; a daily-exhaustion signal
// (Groq remaining-requests = 0, Gemini 429, Workers AI 3036/429)
// → OPEN until the known reset (Retry-After, midnight Pacific for
// Gemini, midnight UTC otherwise); known-dead legs → OPEN after
// ONE failure. A passed openUntil is a half-open probe (one call
// decides). The chain budget is 25 s per post — then the template
// saves the post. The LLM quota is NOT the binding constraint for
// 300/day — Gemini Gemma 4 alone covers it (14,400 RPD = 48x the
// workload; research verdict 2026-11-08). What breaks first at
// 100/page/day is Facebook's tolerance, then KV writes, then
// Gemini quotas, then model churn — see the CAPACITY note.
// ------------------------------------------------------------------

const LLM_SYSTEM_PROMPT =
  "أنت محرر أخبار عربي. لخّص الخبر التالي في جملتين قصيرتين بالعربية الفصحى المبسطة، " +
  "بدون رأي شخصي، بدون أسئلة للجمهور، بدون دعوة للتفاعل، بدون روابط، " +
  "وبدون ذكر المغرب أو الإمارات أو الجزائر أو إسرائيل، وبدون أي عملة من هذه: ILS AED DZD MAD. " +
  "اكتب الخلاصة فقط، لا تضف عنواناً ولا مقدمة.";

// Slot prompt (fix 2026-11-20): slots need an ARABIC HEADLINE as well
// as the body. The old prompt said "اكتب الخلاصة فقط، لا تضف عنواناً
// ولا مقدمة" — so the LLM never wrote a headline and postPickedItem
// fell back to the RAW ENGLISH source title (picked.title) as the
// headline on every post. Format: line 1 = Arabic headline (one
// short line), blank line, then the 2-sentence body. Total under 600
// chars so the chain's validLlmText cap holds.
const LLM_SLOT_PROMPT =
  "أنت محرر أخبار عربي. اكتب للخبر التالي عنواناً عربياً قصيراً في السطر الأول، " +
  "ثم سطراً فارغاً، ثم خلاصة في جملتين قصيرتين بالعربية الفصحى المبسطة، " +
  "بدون رأي شخصي، بدون أسئلة للجمهور، بدون دعوة للتفاعل، بدون روابط، " +
  "وبدون ذكر المغرب أو الإمارات أو الجزائر أو إسرائيل، وبدون أي عملة من هذه: ILS AED DZD MAD. " +
  "الإجمالي أقل من 600 حرف. لا تكتب أي كلمة إنجليزية في العنوان أو الخلاصة. " +
  "الخلاصة يجب أن تذكر حقيقة ملموسة من الخبر: اسم لاعب أو فريق، ونتيجة أو رقم أو تاريخ — " +
  "فقط إن ذكرها الخبر حرفياً. لا تذكر أي رقم أو تاريخ أو اسم غير موجود حرفياً في الخبر؛ " +
  "إذا لم يذكر الخبر النتيجة أو التاريخ فلا تخترعهما، واكتب الخلاصة بدونهما. " +
  "لا تكتب أبداً عبارة 'بنتيجة غير معروفة' أو ما يشبهها؛ إن لم تعرف النتيجة فلا تصغ المنشور كخبر نتيجة. " +
  "لا تبدأ بـ «ستستعرض» أو «تشير تقارير» ولا تكتب جملاً عامة بلا أسماء ولا أرقام." +
  // F2 §3D (2026-11-21): prompt hardening — pure simple Arabic only,
  // every name/club transliterated; short simple sentences instead of
  // generic filler when a clean Arabic sentence is hard.
  " اكتب عربية فصحى مبسطة خالصة، بلا أي كلمة إنجليزية أو لاتينية، وترجم كل اسم لاعب ونادٍ إلى العربية. " +
  "إذا تعذّرت عليك جملة عربية سليمة، اكتب جملاً قصيرة بسيطة بدلاً من حشو عام." +
  // 2026-11-23 (posts 122113745997518080 + 122113770801518080): prompt
  // hardening to match the post-generation gate + canonicalization —
  // the gate is the enforcement, this only helps the LLM get it right
  // on the first try (and on re-picks).
  " إذا كان الخبر عن منافسة نسائية (للسيدات)، استخدم صيغ المؤنث للاعبات في العنوان والخلاصة: قائدة، قادت، سجلت، قدمت، لاعبة، نجمة. " +
  "واسم لامين يامال يكتب «لامين يامال» لا «لامين جمال»." +
  // 2026-11-24 (post 122114107827518080, Senegal/CAS): the model wrote
  // "السنغال تُعيد لقب" — BACKWARDS (تُعيد = gives the title back).
  // Restoration verbs + why-context + tense rules.
  " إذا كان الخبر عن استعادة لقب أو بطولة أو كأس، استخدم «تستعيد» أو «أُعيد اللقب إلى» — ولا تكتب أبداً «تُعيد» أو «يعيد» أو «أعاد» أو «أعادت» عن الطرف الذي استعاد اللقب، فهي تعني أنه يرجعه لا أنه يستعيده. " +
  "وإذا كان الخبر عن لقب سُحب ثم أُعيد، اذكر في الخلاصة السبب كاملاً: من سحب اللقب ومتى، ومن أعاده ومتى — فقط إن ذكرها الخبر حرفياً. " +
  "ولا تكتب عن مباراة أو نهائي بصيغة المستقبل (ستقام، المقبلة، قبل المباراة، لضمان سير) إذا كان الخبر نفسه يذكر أن المباراة انتهت أو يذكر نتيجتها." +
  // 2026-11-25 (Sports posts 122114017071518080 + 122114119707518080
  // + 122114160069518080 + 122114102445518080): national-team
  // country, women's qualifier, goalless snapshot, complaint timing
  // — the gates enforce these; this only helps the LLM get it right
  // on the first try (and on re-picks).
  " وإذا كان الخبر عن منتخب وطني، اذكر اسم بلده صراحةً في العنوان أو الخلاصة (مثل «المنتخب السنغالي»)، ولا تكتب «المنتخب الوطني» وحده إلا إذا كان الخبر عن المنتخب الجزائري. " +
  "وإذا كان الخبر عن منافسة نسائية، اذكر «للسيدات» صراحةً في العنوان أو الخلاصة. " +
  "ولا تخلط لقطة قديمة من مباراة (مثل التعادل السلبي بعد 75 دقيقة) مع هدف أحدث في نفس المباراة — إذا ذُكر هدف في المباراة فلا تكتب أن التعادل السلبي سيطر عليها. " +
  "ولا تنسب واقعة إلى ما قبل المباراة النهائية إلا إذا ذكر الخبر صراحةً أنها وقعت قبلها؛ وإذا ذكر الخبر تاريخ الواقعة فاذكره كما هو." +
  // 2026-11-25 (Sports posts 122114317233518080 + 122114400597518080
  // + 122114395185518080 + 122114354751518080): temporal grounding —
  // the gates enforce these; this only helps the LLM get it right
  // on the first try (and on re-picks).
  " وإذا ذكرت شهراً بلا يوم عن حدث الخبر نفسه فليكن شهر النشر الحالي أو الشهر الذي قبله فقط (مثل «في نوفمبر الجاري» أو «في أكتوبر الماضي»)، ولا تنسب حدثاً إلى شهر أقدم دون سنة أو يوم. ولا تضع شهراً على واقعة خلفية (تشخيص، مرض، وفاة، تعيين، إقالة، جراحة، اعتزال، تجديد عقد) إلا إذا ذكر المصدر ذلك الشهر صراحةً، وإلا فاكتبها بلا تاريخ. " +
  "ولا تكتب «النتائج الحالية» إلا إذا كان الخبر نفسه حديثاً، ولا تذكر نتائج حالية من خبر قديم. " +
  "وإذا كان العنوان عن الوضع الحالي للاعب (مثل «وضعيته الحالية») فاذكر وضعه الحالي في الخلاصة: أين يلعب الآن، وهل هو أساسي أم مستبعد، وأرقامه هذا الموسم. " +
  "ولا تكتب «نصف طائرة» إلا إذا ذكر الخبر صراحةً أنها نصف طائرة (half-volley) — والتسديدة الطائرة الكاملة هي «تسديدة طائرة» لا «نصف طائرة»." +
  // 2026-11-27 (audit E5+E6): award posts must name the winners and
  // the list; never repeat a word twice in a row — the gates enforce
  // these; this only helps the LLM get it right on the first try.
  " وإذا كان الخبر عن جائزة (لاعب الأسبوع، التشكيلة المثالية، أفضل لاعب) فاذكر اسم الفائز أو اللاعبين صراحةً في العنوان أو الخلاصة، واذكر مصدر القائمة (اليويفا الرسمية أو 365 أو مصدر التقييمات: فوت موب، سوفا سكور، لايف سكور، فلاش سكور، هو سكورد) — ولا تكتب خبر جائزة بلا أسماء. ولا تكرر الكلمة نفسها مرتين متتاليتين." +
  // 2026-11-28 (audit F6+F7): renewal/appointment posts must name
  // the person; Slegers spelling — the gates enforce these; this only
  // helps the LLM get it right on the first try.
  " وإذا كان الخبر عن تجديد عقد أو تعيين جديد فاذكر اسم اللاعب أو المدرب صراحةً في العنوان أو الخلاصة — ولا تكتب خبر تجديد أو تعيين بلا اسم. واسم رينيه سليغرس يكتب «رينيه سليغرس» لا «رينيه سليغرز»."+
  // 2026-11-28 (audit F5): one source, reproduced exactly — the MD5
  // post blended UEFA expert picks with ratings picks under a "حسب
  // التقييمات" label. The gates enforce this; the hint only helps
  // the LLM get it right on the first try.
  " وإذا كانت القائمة تشكيلة أسبوع فانسخ تشكيلة مصدر واحد فقط حرفياً كما هي، ولا تخلط لاعبين من قائمتين مختلفتين، ولا تضف لاعباً أو تحذف لاعباً منها. وإذا ذكرت «الأعلى تقييماً» فاذكر مصدر التقييم والقيمة كما هي في المصدر."+
  // 2026-11-28 (audit F4+F8): causality + specificity — the gates
  // enforce these; this only helps the LLM get it right on the first
  // try. Never attribute a cause the source does not state (بسبب/
  // نتيجة/أدى إلى), never name a body part the source does not name
  // (الفخذ/الركبة/الكاحل...), and state a match minute exactly as
  // the source states it (الدقيقة 14 تعني 14 لا 15).
  " ولا تنسب سبباً لم يذكره الخبر صراحةً (بسبب، نتيجة، أدى إلى)، ولا تحدد جزءاً من الجسم لم يذكره الخبر (الفخذ، الركبة، الكاحل)، واذكر الدقيقة كما ذكرها الخبر حرفياً."+
  // 2026-11-28 (audit F1+F2+F3): winner/loser direction + event
  // months + transfer windows — the gates enforce these; this only
  // helps the LLM get it right on the first try (and on re-picks).
  " ولا تنسب نتيجة مباراة إلى الفريق الخاسر: الفائز والخاسر كما في الخبر تماماً. ولا تقل «في <الشهر> الجاري» عن أي حدث — مباراة أو انتقال أو واقعة خلفية (تشخيص، مرض، وفاة، تعيين، إقالة، جراحة، اعتزال، تجديد عقد) — إلا إذا ذكر الخبر صراحةً أن الحدث وقع في ذلك الشهر؛ والمباراة المستعادة من شهر سابق تبقى في شهرها (مثل «في أكتوبر الماضي»)، والانتقال يبقى في النافذة التي ذكرها الخبر (مثل صيف 2027) ولا يُنسب أبداً إلى الشهر الجاري." +
  // 2026-11-28 (Sports post 122115253719518080, Al Ahly youth girls):
  // youth-team age label — the gates enforce it; this only helps the
  // LLM get it right on the first try (and on re-picks).
  " وإذا ذكر الخبر «مواليد YYYY» أو «الناشئين/الناشئات» أو «تحت N سنة» فاحفظ العبارة حرفياً في العنوان أو الخلاصة (مثل «فريق الناشئات مواليد 2010») ولا تستبدلها بـ«للسيدات» أو بـ«نسخة عام YYYY»؛ فريق الشباب ليس الفريق الأول ولا فريق السيدات.";

// Haya slot prompt (owner 2026-11-21, Arabic-first headlines): Haya Tech
// headlines are Arabic first; the English technical term stays in
// parentheses ONLY when it has no clean Arabic equivalent — e.g.
// «الذكاء الاصطناعي (AI)» / «وحدة معالجة الرسومات (GPU)». The shared
// LLM_SLOT_PROMPT above (total English ban) stays untouched for
// News/Sports. The Haya fact line is tech-flavoured (company / product /
// technology) instead of the shared prompt's player-or-team line. The
// Arabic gate (validArabicText: ratio >= 0.7, no Latin run >= 16) already
// tolerates a short parenthetical term, so no gate change is needed.
const LLM_SLOT_PROMPT_HAYA =
  "أنت محرر أخبار تقنية عربي. اكتب للخبر التالي عنواناً عربياً قصيراً في السطر الأول، " +
  "ثم سطراً فارغاً، ثم خلاصة في جملتين قصيرتين بالعربية الفصحى المبسطة، " +
  "بدون رأي شخصي، بدون أسئلة للجمهور، بدون دعوة للتفاعل، بدون روابط، " +
  "وبدون ذكر المغرب أو الإمارات أو الجزائر أو إسرائيل، وبدون أي عملة من هذه: ILS AED DZD MAD. " +
  "العنوان عربي أولاً: اكتب المصطلح التقني بالعربية، وأبقِ الاسم الإنجليزي بين قوسين فقط " +
  "عندما لا يوجد له مقابل عربي واضح، مثل «الذكاء الاصطناعي (AI)» و«وحدة معالجة الرسومات (GPU)»؛ " +
  "لا تكتب جملة إنجليزية كاملة ولا اسماً إنجليزياً طويلاً في العنوان أو الخلاصة. " +
  "الإجمالي أقل من 600 حرف. " +
  "الخلاصة يجب أن تذكر حقيقة ملموسة من الخبر: اسم شركة أو منتج أو تقنية، ورقم أو تاريخ أو نتيجة — " +
  "فقط إن ذكرها الخبر حرفياً. لا تذكر أي رقم أو تاريخ أو اسم غير موجود حرفياً في الخبر؛ " +
  "إذا لم يذكر الخبر الرقم أو التاريخ فلا تخترعهما، واكتب الخلاصة بدونهما. " +
  "لا تبدأ بـ «ستستعرض» أو «تشير تقارير» ولا تكتب جملاً عامة بلا أسماء ولا أرقام." +
  // 2026-11-28 (Sports post 122115253719518080): youth-team age label
  // — same rule as the news/sports prompts, for any item that carries one.
  " وإذا ذكر الخبر «مواليد YYYY» أو «الناشئين/الناشئات» فاحفظ العبارة حرفياً ولا تستبدلها بـ«للسيدات» أو بـ«نسخة عام YYYY».";

// Ordered LLM leg table — BEST → WEAKEST, new legs on top, old
// legs below as the safety net (owner rule 2026-11-07: add on top,
// never delete). Statuses: "proven" (verified free tier),
// "test-first" (unproven, flag-gated), "candidate" (new, not
// production), "legacy" (old legs, last-resort), "known-dead"
// (kept, fail fast). `dead: true` = one failure opens the breaker.
// Legs with no key (or no endpoint/model) configured are skipped
// with a log — an unconfigured leg costs nothing and breaks nothing.
function llmLegs(env, overrides) {
  const v = (name, dflt) => env[name] || dflt;
  const ov = overrides || {};
  // Auto-updater (2026-11-16, general — all legs, Qwen first): a KV
  // override for this leg wins over the plain var and the hardcoded
  // default. The checker writes it only after a newer FREE model in
  // the same family appears AND passes the Arabic smoke test. Rank
  // order, failover and every other leg are untouched by a switch.
  const m = (legId, varName, dflt) => ov[legId] || v(varName, dflt);
  const mh = (legId, dflt) => ov[legId] || dflt; // hardcoded-model legs
  return [
    // --- NEW legs (revised order 2026-11-08, Groq-alternative
    // research: Gemini is the production primary because Groq
    // signup is blocked; Groq retakes #1 the day a signup
    // succeeds) ---
    // PRODUCTION PRIMARY — Gemini Flash-Lite 3.5 (gemini-3.5-flash-lite):
    // PROMOTED to rank 0 on 2026-11-16 (fix2-gemma-rank0): Gemma 4
    // 31B returns chronic 500s (0 ok in tail log 14–16 Nov, breaker
    // OPEN; known Google-side 31B instability since Apr 2026, forum
    // #140940 — NOT quota, NOT deprecation). Flash-Lite 15 RPM /
    // 500 RPD (re-verified 2026-11-16, RESEARCH.md) covers the
    // 300/day workload; 34/34 live successes. Full Flash 3.8 is
    // NOT a leg (20 RPD — fails outright at 300/day).
    { id: "gemini-flashlite", rank: 0, status: "proven", kind: "gemini",
      model: m("gemini-flashlite", "LLM_GEMINI_FLASHLITE_MODEL", "gemini-3.5-flash-lite"), key: env.GEMINI_API_KEY },
    // REMOVED 2026-11-18 (owner order — Gemma 4 31B cancelled:
    // weaker than the main brain, no automatic role). Was rank 1,
    // gemma-4-31b-it, status "proven", key GEMINI_API_KEY.
    // Definition deleted (was DEMOTED 2026-11-16 for chronic
    // 500s; limits were 30 RPM / 16k TPM / 14,400 RPD on paper).
    // Re-add only on a new owner order. Ranks are not renumbered.
    // Fanar (QCRI/HBKU) — TOP Arabic leg (Fanar-C-2-27B). GATED:
    // test-first (FANAR_TEST_ENABLED; var absent = off). Keys
    // deactivate after 90 days idle — keep-alive required.
    // Base https://api.fanar.qa/v1. Secret FANAR_API_KEY.
    // Endpoint/model are vars with hardcoded defaults (no new
    // vars — Workers Free 64-var cap).
    // maxPromptChars (2026-11-12, Sports pipeline #39): Fanar
    // answered HTTP 413 to the morning-select /chat prompt
    // (thousands of tokens). No published Fanar request-size limit
    // was found, so the cap is conservative: it applies ONLY
    // in the /chat walker — the slot walker never checks it
    // (the news slot prompt alone is ~4,400 chars, Haya ~1,000);
    // above the cap the /chat walker SKIPS Fanar (never truncates —
    // truncating a brain prompt that demands ONLY JSON would corrupt
    // the reply) and the next leg serves the prompt.
    { id: "fanar", rank: 2, status: "test-first", kind: "openai", testFlag: "FANAR_TEST_ENABLED",
      endpoint: v("LLM_FANAR_ENDPOINT", "https://api.fanar.qa/v1/chat/completions"),
      model: m("fanar", "LLM_FANAR_MODEL", "Fanar-C-2-27B"), key: env.FANAR_API_KEY, maxPromptChars: 4000 },
    // Rank 3 (NIM) — DEMOTED 2026-11-13 to rank 26 (last-resort, llm-chain audit:
    // NVIDIA API Trial Terms §1.2/§1.4 bar production use). Entry moved to the bottom.
    { id: "zai", rank: 4, status: "test-first", kind: "openai", testFlag: "ZAI_TEST_ENABLED",
      endpoint: v("LLM_ZAI_ENDPOINT", "https://api.z.ai/api/paas/v4/chat/completions"),
      model: m("zai", "LLM_ZAI_MODEL", "glm-4.7-flash"), key: env.ZAI_API_KEY },
    // Workers AI: gpt-oss-120b fits (~4,841 neurons/day of the
    // 10,000/day pool); alternates GLM-4.7-Flash / Gemma-4-26b
    // (~1,700/day). CORRECTION 2026-11-18: the old "~13,541/day"
    // Qwen3.8-27B estimate was wrong — live probe (PROBE-2026-11-18)
    // measured 41.17 Neurons/call ≈ 2,060/day ≈ 21% of the pool.
    // Qwen3.8-27B now has its own leg at rank 19 (below).
    { id: "workers-ai", rank: 5, status: "proven", kind: "workers-ai",
      model: m("workers-ai", "LLM_WORKERS_AI_MODEL", "@cf/openai/gpt-oss-120b"), key: null },
    // REMOVED 2026-11-11 (hopeless-legs PR): rank 6 IteraCompute —
    // 13-day bridge only (free promotion ends 2026-11-24 00:00 PT),
    // not a durable leg. Its vars were removed with the leg.
    // Ranks are not renumbered.
    // REMOVED 2026-11-11 (hopeless-legs PR): rank 7 Hetzner —
    // no new keys issued, experiment ends 8 Dec 2026. Its vars
    // were removed with the leg. Ranks are not renumbered.
    // Groq — IF signup ever unblocks. Still the best published
    // free tier (30 RPM / 1,000 RPD / 200k TPD per model); retakes
    // #1 the day a signup succeeds. Signup BLOCKED (signup_blocked,
    // 4 attempts) — at deploy the chain skips ranks 8–10 (no key).
    // Only documented route: support@groq.com / console.groq.com/support.
    { id: "groq-120b", rank: 8, status: "proven", kind: "openai",
      endpoint: v("LLM_GROQ_ENDPOINT", "https://api.groq.com/openai/v1/chat/completions"),
      model: mh("groq-120b", "openai/gpt-oss-120b"), key: env.GROQ_API_KEY },
    // PREVIEW — Groq: "evaluation purposes only, should not be used
    // in production" (research 2026-11-08). Best Arabic, so it stays
    // as the second Groq leg (used after gpt-oss-120b), never the
    // production default.
    { id: "groq-qwen", rank: 9, status: "proven", kind: "openai",
      endpoint: v("LLM_GROQ_ENDPOINT", "https://api.groq.com/openai/v1/chat/completions"),
      model: m("groq-qwen", "LLM_GROQ_MODEL", "qwen/qwen3.8-27b"), key: env.GROQ_API_KEY },
    { id: "groq-20b", rank: 10, status: "proven", kind: "openai",
      endpoint: v("LLM_GROQ_ENDPOINT", "https://api.groq.com/openai/v1/chat/completions"),
      model: mh("groq-20b", "openai/gpt-oss-20b"), key: env.GROQ_API_KEY },
    // KEYLESS (v3): the OVH endpoint is anonymous (2 RPM, no key
    // needed — verified live 2026-11-10: empty-Bearer accepted,
    // Qwen3.8-27B answered in 1.7 s). `noKey: true` exempts this
    // leg from the "no key secret configured" skip in both walkers
    // and in the health check — a dummy OVH_API_KEY secret is NOT
    // possible (Worker is at 64/64 bindings, zero spare slots).
    // Model default is Qwen3.8-27B (the deployed var agrees); the
    // old default Qwen3.5-397B-A17B is a reasoning model that returns
    // no content within the 30 s per-leg timeout — never use it here.
    { id: "ovh", rank: 11, status: "test-first", kind: "openai", testFlag: "OVH_TEST_ENABLED", noKey: true,
      endpoint: v("LLM_OVH_ENDPOINT", "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/chat/completions"),
      model: m("ovh", "LLM_OVH_MODEL", "Qwen3.8-27B"), key: env.OVH_API_KEY || "" },
    // --- OLD legs (legacy last-resort) ---
    // REMOVED 2026-11-14 (dormant-legs package, approved by Momo): rank 12 Mistral — legacy last-resort leg, key expires 2026-12-01, no verified free tier path. Ranks are not renumbered.
    { id: "llm7", rank: 13, status: "legacy", kind: "openai",
      endpoint: v("LLM_LLM7_ENDPOINT", "https://api.llm7.io/v1/chat/completions"),
      model: m("llm7", "LLM_LLM7_MODEL", ""), key: env.LLM7_API_KEY },
    { id: "dahl", rank: 14, status: "legacy", kind: "openai",
      endpoint: v("LLM_DAHL_ENDPOINT", ""),
      model: m("dahl", "LLM_DAHL_MODEL", ""), key: env.DAHL_API_KEY },
    { id: "inferx", rank: 15, status: "legacy", kind: "openai",
      endpoint: v("LLM_INFERX_ENDPOINT", ""),
      model: m("inferx", "LLM_INFERX_MODEL", ""), key: env.INFERX_API_KEY },
    { id: "zro", rank: 16, status: "legacy", kind: "openai",
      endpoint: v("LLM_ZRO_ENDPOINT", ""),
      model: m("zro", "LLM_ZRO_MODEL", ""), key: env.ZRO_API_KEY },
    { id: "openrouter", rank: 17, status: "legacy", kind: "openai",
      endpoint: v("LLM_OPENROUTER_ENDPOINT", "https://openrouter.ai/api/v1/chat/completions"),
      model: m("openrouter", "LLM_OPENROUTER_MODEL", ""), key: env.OPENROUTER_API_KEY },
    // OpenRouter #2 — Ling 3.2 Flash :free (verified $0, 1M ctx, vision,
    // live on openrouter.ai/api/v1/models 2026-11-17). Same key/endpoint
    // as the ERNIE leg; rank 18 (vacant since SambaNova's removal).
    // CAUTION (2026-11-14): Ling returned NULL content in the live test
    // that picked ERNIE — unproven as a Worker leg. It sits AFTER ERNIE
    // so it only fires when ERNIE fails, and null content fails over
    // (validLlmText) — it can never poison output. Hardcoded model via
    // mh(): no new var (worker is at the 64-binding cap).
    // FIX (2026-11-18, B2 followup): Ling is a hybrid-reasoning model with
    // thinking ON by default; at max_tokens 150 it spent the whole budget
    // thinking and returned NULL content. OpenRouter's reasoning docs +
    // live /models metadata confirm reasoning.effort "none" is accepted
    // for this exact model (mandatory: false, default_enabled: true) and
    // disables reasoning entirely, so the 150-token budget goes to visible
    // text. Sent via leg.reasoning -> callOpenAIChat. Smoke test pending
    // the OpenRouter daily-quota reset (Thu 2026-11-19 01:00 CET).
    { id: "openrouter-ling", rank: 18, status: "legacy", kind: "openai",
      endpoint: v("LLM_OPENROUTER_ENDPOINT", "https://openrouter.ai/api/v1/chat/completions"),
      model: mh("openrouter-ling", "inclusionai/ling-3.2-flash:free"), key: env.OPENROUTER_API_KEY,
      reasoning: { effort: "none" } },
    // Workers AI — Qwen3.8-27B (ADDED 2026-11-18, owner order: the
    // IteraCompute free promo ends 2026-11-24 00:00 Pacific; this is
    // the stronger free replacement, probed live 2026-11-18: HTTP 200,
    // 7.0 s, correct Arabic headline, 41.17 Neurons/call ≈ 2,060/day
    // ≈ 21% of the 10,000/day free pool). env.AI binding (already in
    // wrangler.toml [ai]) — no key, no token: the kahwa-guard token
    // 401s on ai/run (no Workers AI permission) and the Global API Key
    // must never be a worker secret. In-leg fallbacks, same free pool:
    // qwen3-30b-a3b-fp8 (15.01 N/call) → llama-3.3-70b-instruct-fp8-fast
    // (6.43 N/call). Daily exhaustion (error 3036 / 429) is shared
    // across all three models, so the leg stops at the first such
    // error. Parsing: workersAIText already reads
    // choices[0].message.content first (qwen3.8-27b returns no
    // result.response). Primary model is KV-overridable via mh()
    // ("kahwa:llm-models" {"workers-ai-qwen": "<id>"}).
    { id: "workers-ai-qwen", rank: 19, status: "proven", kind: "workers-ai",
      model: mh("workers-ai-qwen", "@cf/qwen/qwen3.8-27b"),
      models: ["@cf/qwen/qwen3-30b-a3b-fp8", "@cf/meta/llama-3.3-70b-instruct-fp8-fast"], key: null },
    // Rank 20 REPOINTED 2026-11-22 — IteraCompute Auto is DEAD after the
    // free promo ends Tue 24 Nov 2026 00:00 Pacific (09:00 CET): free Auto
    // after the cutoff is reserved for existing recharge users only
    // (iteracompute.com/free, fetched live 22 Nov) and our account never
    // recharged. The leg now points at GROQ — qwen/qwen3.8-27b, the same
    // model family this worker already proved at rank 9 (groq-qwen,
    // status "proven"). Groq free tier, no card: 30 RPM / 1,000 RPD /
    // 8K TPM / 200K TPD (console.groq.com/docs/rate-limits, fetched live
    // 22 Nov 2026). The KEY lives in the existing secret
    // ITERACOMPUTE_API_KEY (slot reused — no new var, 64-var ceiling
    // untouched): it must hold a Groq gsk_ key, minted in the existing
    // momomani1995 org ("kahwa-news-tffh" lineage, Never expiry) —
    // tffh signup was REFUSED by Groq support 12 Nov 2026 (email flagged
    // suspicious), so there is no tffh Groq path. Until that secret holds
    // a Groq key this leg 401s and fails safe (breaker moves on).
    // Id + rank + key env name UNCHANGED on purpose: the ladder, the
    // SLOT_REPAIR_LEG_IDS list and the KV model override key
    // ("kahwa:llm-models" {"iteracompute": ...}) all keep working.
    // Endpoint + model are hardcoded defaults via v()/mh(): no new var.
    // Old rank-6 IteraCompute leg removed 2026-11-11 (hopeless-legs PR).
    { id: "iteracompute", rank: 20, status: "proven", kind: "openai",
      endpoint: v("LLM_ITERACOMPUTE_ENDPOINT", "https://api.groq.com/openai/v1/chat/completions"),
      model: mh("iteracompute", "qwen/qwen3.8-27b"), key: env.ITERACOMPUTE_API_KEY },
    // Numes — Kimi K3.1 Pro (free, per Numes' own X posts 2026-11-12:
    // free Kimi K3.1 Pro, GLM 5.3, DeepSeek V4.1 Flash).
    // ENDPOINT VERIFIED 2026-11-17 from Numes' own docs
    // (numes.ai/docs/api-reference/overview): base
    // https://api.numes.ai/api/v1, POST /chat/completions, OpenAI
    // shape + OpenRouter conventions, Inference key kind. MODEL
    // UNVERIFIED: keyless GET /v1/models returns 403 "Your request
    // was blocked" (bot wall) and the docs list no model ids, so
    // "moonshotai/kimi-k3.1-pro" is a BEST GUESS from the docs'
    // {author}/{slug} id shape — confirm with a live GET /models
    // using the key, or Momo reading numes.ai/models on his phone.
    // If the id is wrong the leg fails safe (breaker + walker move
    // on); correct it with NO deploy via the KV override
    // "kahwa:llm-models" {"numes": "<exact id>"} (mh() lets the KV
    // override win). Fallbacks, same caveat: "z-ai/glm-5.3",
    // "deepseek/deepseek-v4.1-flash". Rank 21 (was 20; moved
    // 2026-11-18 when the Workers AI Qwen leg took 19; BeatAPI's
    // old slot was 20). No testFlag: no new *_TEST_ENABLED var
    // is possible at the 64-binding cap, so status "test-first" is
    // informational only — the leg is gated by the missing key until
    // the secret is added, then by the breaker. Secret NUMES_API_KEY
    // added 2026-11-17 (key "kahwa-nume", created by Momo on his phone).
    { id: "numes", rank: 21, status: "test-first", kind: "openai",
      endpoint: v("LLM_NUMES_ENDPOINT", "https://api.numes.ai/api/v1/chat/completions"),
      model: mh("numes", "moonshotai/kimi-k3.1-pro"), key: env.NUMES_API_KEY },
    // Coarena — gpt-6-luna (VERIFIED LIVE 2026-11-17: GET /limits 200,
    // POST /chat/completions 200, model returned as requested, no
    // substitution; reply content confirmed at the worker's 150-token
    // budget — at max_tokens 16 the reply is null because the model
    // spends all 16 tokens on reasoning). Rank 22 (was 21; moved
    // 2026-11-18 when the Workers AI Qwen leg took 19; io.net's old
    // slot was 21).
    // Free tier LIVE limits (tighter than docs): $1/day, 10 RPM/key,
    // concurrency 2, resets 00:00 UTC — late-chain fallback only.
    // NON-SENSITIVE PUBLIC NEWS TEXT ONLY: Coarena stores all
    // requests/responses and may use them in training datasets.
    // Key: Infisical kahwa-news/dev COARENA_API_KEY (last4 cb85,
    // created 2026-11-15; if 30-day, expires ~2026-12-15).
    // Secret COARENA_API_KEY added 2026-11-17.
    // Hardcoded model via mh(): no new var (64-binding cap). Endpoint
    // via v() with hardcoded default — the var does not exist yet and
    // the default is used (same pattern as the Fanar leg).
    { id: "coarena", rank: 22, status: "proven", kind: "openai",
      endpoint: v("LLM_COARENA_ENDPOINT", "https://coarena.ai/api/v1/chat/completions"),
      model: mh("coarena", "gpt-6-luna"), key: env.COARENA_API_KEY },
    // REMOVED 2026-11-11 (cleanup PR): rank 18 SambaNova — known-dead
    // (402 / free tier dead since Aug/Sep 2026); its vars were already
    // removed 2026-11-10. Ranks are not renumbered.
    // Rank 19 REUSED 2026-11-17 by IteraCompute, then 2026-11-18 by
    // workers-ai-qwen (above); IteraCompute moved to rank 20. Cohere was
    // DEMOTED 2026-11-13 to rank 27 (last-resort, llm-chain audit:
    // trial keys are evaluation-only, barred from production/commercial use). Entry moved below.
    // Rank 20 REUSED 2026-11-17 by Numes, then 2026-11-18 by
    // IteraCompute (above); Numes moved to rank 21. BeatAPI was REMOVED
    // 2026-11-14 (dormant-legs package, approved by Momo): limited-time, 1 RPM, no key, empty endpoint/model.
    // REMOVED 2026-11-11 (hopeless-legs PR): rank 21 io.net —
    // no verified free tier (official page publishes no free
    // amount; do NOT attach a payment method). Its vars were
    // removed with the leg. Rank 21 REUSED 2026-11-17 by Coarena,
    // then 2026-11-18 by Numes (above); Coarena moved to rank 22.
    // REMOVED 2026-11-14 (dormant-legs package, approved by Momo): rank 22 Manus — kind "none", no call shape. Ranks are not renumbered.
    // REMOVED 2026-11-11 (cleanup PR): ranks 23 HF Inference (free
    // credit $0 since 7 Oct 2026) and 24 GitHub Models (retired
    // 30 Jul 2026) — both known-dead; their vars were already
    // removed 2026-11-10. Ranks are not renumbered.
    // BazaarLink (rank 25, last resort): free $0, OpenAI-compatible
    // (api.bazaarlink.ai/v1/chat/completions), model qwen/qwen3.7-flash:free
    // (:free suffix = $0/$0 per 1M tokens per live catalog probe 2026-11-21;
    // the bare model bills $0.03/$0.13 per 1M).
    // Test call 2026-11-10 returned HTTP 200 with a correct Arabic
    // answer, cost $0. Free quota is small (10 RPM / ~60 req/day per
    // the docs) so it sits last — an emergency leg only. Endpoint +
    // model are hardcoded defaults (no new vars — Workers Free
    // 64-var cap). Secret BAZAARLINK_API_KEY (set after the key is
    // created; leg is skipped while the key is absent).
    { id: "bazaarlink", rank: 25, status: "proven", kind: "openai",
      endpoint: v("LLM_BAZAARLINK_ENDPOINT", "https://api.bazaarlink.ai/v1/chat/completions"),
      model: m("bazaarlink", "LLM_BAZAARLINK_MODEL", "qwen/qwen3.7-flash:free"), key: env.BAZAARLINK_API_KEY },
    // RE-POINTED 2026-11-22 (Momo's order — the account works, verified live
    // 22 Nov: momomani1995, org "kahwa-coding", API User Verified, 40 rpm).
    // Old model deepseek-ai/deepseek-v4.1-flash EOL'd 16 Nov 2026 (HTTP 410).
    // Primary moonshotai/kimi-k3.1-pro — live-probed 22 Nov (HTTP 200,
    // finish=stop, real Arabic). AUTO-FAILOVER inside the leg: `models`
    // holds the chain in order (minimax-m3.1-flash → muse-glimmer-30b →
    // nemotron-3.5-lightning → mistral-large-4-1t, all live-probed 22 Nov);
    // a dead model (410/404/429/timeout/empty content) moves to the next
    // model in the SAME call — no human step, no new invocation. The model
    // that finally answers is logged as nim_model_used. EXCLUDED:
    // z-ai/glm-5.3-flash (chat times out twice), google/gemma-3-12b-it
    // (404 "not found for account"). Nemotron sits 4th and Mistral last:
    // both need the 1200 budget (708 / 261 reasoning tokens for one
    // sentence; empty at 300, works at 1200).
    // EVAL-ONLY (NIM demotion 2026-11-15): NVIDIA API Trial Terms
    // §1.2/§1.4 bar production use, so the leg never fires on live
    // traffic — only when NIM_EVAL_ONLY=true (explicit testing), or via
    // the admin POST /chat {"evalLeg":"nim"} probe (2026-11-22), which
    // runs this leg directly for one authenticated request (no var,
    // no ladder effect — the live-firing proof, since the 64-var
    // ceiling leaves no slot for an NIM_EVAL_ONLY var).
    // maxTokens 1200: the chain models are reasoning models — Kimi needed
    // 300 tokens for one sentence, Nemotron 720, Mistral 272; 1200 leaves
    // room for a rewrite answer. Models that answer early stop early, so
    // the cap costs nothing when the primary answers. Key NIM_API_KEY
    // (Infisical, Never Expire, minted 22 Nov 2026).
    { id: "nim", rank: 26, status: "legacy", kind: "openai", evalOnly: true,
      endpoint: v("LLM_NIM_ENDPOINT", "https://integrate.api.nvidia.com/v1/chat/completions"),
      model: m("nim", "LLM_NIM_MODEL", "moonshotai/kimi-k3.1-pro"),
      models: ["minimaxai/minimax-m3.1-flash", "meta/muse-glimmer-30b", "nvidia/nemotron-3.5-lightning-30b-a3b", "mistralai/mistral-large-4-1t-a52b"],
      maxTokens: 1200, key: env.NIM_API_KEY },
    // REMOVED 2026-11-14 (dormant-legs package, approved by Momo): rank 27 Cohere — trial terms bar production/commercial use; key kept in CircleCI/repos for evaluation only. Ranks are not renumbered.
  ];
}

// Circuit-breaker state (KV, one key for all legs):
//   kahwa:llm-breakers = { "<legId>": { failures, openUntil } }
// Loaded once per callLLM invocation (one KV read); written back
// ONLY when a leg's state changed — the common case (the first leg
// works) costs no extra write, so the 1,000/day KV write budget is
// untouched. A passed openUntil is a half-open probe: exactly the
// one call that follows decides whether the leg is healthy again.
const LLM_BREAKERS_KEY = "kahwa:llm-breakers";
const LLM_CHAIN_BUDGET_MS = 25000; // stop walking after this long; the template saves the post
const LLM_BREAKER_OPEN_MS = 15 * 60 * 1000; // default OPEN window when no reset time is known
const LLM_CHAT_TIMEOUT_MS = 30000; // per-leg timeout for /chat (long JSON replies need more than callLLM's 8 s)
const LLM_CHAT_BUDGET_MS = 80000; // whole-chain budget for /chat (keeps the request under the ~100 s edge timeout)
const LLM_CHAT_MAX_TOKENS_DEFAULT = 4000; // a morning script JSON is thousands of tokens
const LLM_CHAT_MAX_TOKENS_MAX = 8000;

// Model overrides (auto-updater, 2026-11-16): KV key "kahwa:llm-models"
// maps leg id -> model id. Written ONLY by the kahwa-model-checker
// worker after a newer FREE model in the same family appears AND
// passes the Arabic smoke test. One KV read per callLLM/callLLMChat/
// healthCheck invocation (same pattern as loadBreakers). Missing /
// invalid / no-KV -> {} (plain var / hardcoded default rules).
// Values must be non-empty strings; "_meta" (audit trail) is ignored.
// Delete the key to revert every leg to its pinned model, no deploy.
const LLM_MODELS_KEY = "kahwa:llm-models";
async function loadModelOverrides(env) {
  if (!env.KAHWA_STATE) return {};
  try {
    const raw = await env.KAHWA_STATE.get(LLM_MODELS_KEY).catch(() => null);
    if (!raw) return {};
    const map = JSON.parse(raw);
    if (!map || typeof map !== "object" || Array.isArray(map)) return {};
    const out = {};
    for (const [k, val] of Object.entries(map)) {
      if (k === "_meta") continue;
      if (typeof val === "string" && val.trim()) out[k] = val.trim();
    }
    return out;
  } catch { return {}; }
}

let BREAKERS_LOAD_OK = true; // set false when the breaker read fails; saveBreakers then refuses to overwrite live state with a map rebuilt from {};
async function loadBreakers(env) {
  if (!env.KAHWA_STATE) return {};
  BREAKERS_LOAD_OK = true;
  let raw = null;
  try {
    raw = await env.KAHWA_STATE.get(LLM_BREAKERS_KEY);
  } catch { BREAKERS_LOAD_OK = false; return {}; }
  try { return raw ? JSON.parse(raw) : {}; } catch { BREAKERS_LOAD_OK = false; return {}; } // a corrupt value is not an empty breaker set
}

async function saveBreakers(env, map) {
  if (!env.KAHWA_STATE) return;
  if (!BREAKERS_LOAD_OK) { log("llm_breakers_save_skip", { reason: "load failed, refusing to overwrite" }); return; } // the map was rebuilt from {}: writing it wipes every open breaker
  try { await env.KAHWA_STATE.put(LLM_BREAKERS_KEY, JSON.stringify(map)); } catch { /* breaker state is best-effort; the chain works without it */ }
}

function nextMidnightUtcMs(nowMs) {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0);
}

function nextMidnightPacificMs(nowMs) {
  // Midnight Pacific = 07:00 UTC (PDT) / 08:00 UTC (PST). Deriving the
  // Pacific date from the UTC date overshoots by a day 00:00–08:00 UTC,
  // when the Pacific date is still yesterday — resetAt then landed up
  // to 25 h late, so a daily-exhausted Gemini leg stayed breaker-open
  // a full extra day. Ask Intl for the Pacific calendar date, then take
  // the first 07:00/08:00 UTC instant after now whose Pacific date has
  // rolled over — exactly one of the two is a true midnight, in PST and
  // PDT and across both DST transitions (verified hourly, 2025–2027).
  const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });
  const today = dayFmt.format(new Date(nowMs));
  const d = new Date(nowMs);
  const base = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  for (let day = 0; day <= 2; day++) {
    for (const h of [7, 8]) {
      const t = base + day * 86400000 + h * 3600000;
      if (t > nowMs && dayFmt.format(new Date(t)) !== today) return t;
    }
  }
  return base + 3 * 86400000 + 8 * 3600000; // unreachable: a midnight falls within 2 days
}

function parseRetryAfter(v) {
  if (!v) return 0;
  const n = parseInt(String(v).trim(), 10);
  if (Number.isFinite(n) && n > 0) return n;
  const t = Date.parse(String(v)); // HTTP-date form ("Wed, 21 Oct 2026 07:28:00 GMT") parsed to NaN and fell back to the flat window
  return Number.isFinite(t) && t > Date.now() ? (t - Date.now()) / 1000 : 0;
}

// Go duration strings ("2m59.56s", "1h2m", "500ms") → ms, or 0.
function parseGoDurationMs(v) {
  if (!v) return 0;
  const m = String(v).trim().match(/^(?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)(ms|s))?$/); // "1h2m" and "500ms" both parsed to 0 and fell back to the flat 15-min window
  if (!m || (!m[1] && !m[2] && !m[3])) return 0;
  const tail = parseFloat(m[3] || "0") * (m[4] === "ms" ? 1 : 1000);
  return parseInt(m[1] || "0", 10) * 3600000 + parseInt(m[2] || "0", 10) * 60000 + tail;
}

// Walk the ordered legs top→bottom and return the first usable
// text, or null (caller uses the template fallback). A leg is
// skipped when: its test-first flag is off, it has no key (or no
// endpoint/model) configured, it has no call shape, or its breaker
// is OPEN. Any failure moves to the next leg — the slot never fails
// because one LLM failed. LLM_START_LEG (a leg id, testing only —
// leave unset in production) starts the walk at that leg; the
// order below it is unchanged.
async function callLLM(env, item, opts = {}) {
  // opts.systemPrompt / opts.bannedCheck: the sports robot passes its
  // own prompt + goalbot banned rule; slots pass nothing (defaults).
  const overrides = await loadModelOverrides(env);
  if (Object.keys(overrides).length) log("llm_model_override", { overrides });
  const legs = llmLegs(env, overrides);
  const breakers = await loadBreakers(env);
  const t0 = Date.now();
  let dirty = false;
  const startId = (env.LLM_START_LEG || "").toLowerCase();
  const found = startId ? legs.findIndex((l) => l.id === startId) : 0;
  if (startId && found < 0) log("llm_start_leg_unknown", { name: startId }); // a misspelled id silently started the walk at the top
  const startIdx = Math.max(0, found);
  // F2 (2026-11-21): best quality-failed draft (highest arabicRatio among
  // legs that returned usable text below the 0.7 ratio). callLLM's
  // arabicOnly acceptance discards weak drafts, so without this the
  // ladder could never see a Grade-B-ratio draft to repair — the repair
  // input would not exist. Only opts.returnBest callers (the Sports
  // ladder) receive it; every other caller keeps today's null.
  let best = null;

  for (let i = startIdx; i < legs.length; i++) {
    const leg = legs[i];
    if (Date.now() - t0 > LLM_CHAIN_BUDGET_MS) {
      log("llm_budget", { reason: "chain budget exceeded, no LLM text" });
      break;
    }
    if (leg.testFlag && (env[leg.testFlag] || "false") !== "true") {
      log("llm_skip", { leg: leg.id, reason: "test-first flag off" });
      continue;
    }
    if (leg.evalOnly && env.NIM_EVAL_ONLY !== "true") {
      log("llm_skip", { leg: leg.id, reason: "eval-only leg (NIM trial terms bar production use)" });
      continue;
    }
    if (leg.kind === "none") {
      log("llm_skip", { leg: leg.id, reason: "no call shape (kept in order only)" });
      continue;
    }
    if (leg.kind === "workers-ai") {
      // Workers AI needs the AI binding, not a key secret.
      if (!env.AI) { log("llm_skip", { leg: leg.id, reason: "no AI binding" }); continue; }
    } else {
      if (!leg.key && !leg.noKey) { log("llm_skip", { leg: leg.id, reason: "no key secret configured" }); continue; }
      if (leg.kind === "openai" && (!leg.endpoint || !leg.model)) {
        log("llm_skip", { leg: leg.id, reason: "endpoint/model not configured" });
        continue;
      }
      if (leg.kind === "gemini" && !leg.model) {
        log("llm_skip", { leg: leg.id, reason: "model not configured" });
        continue;
      }
    }
    const br = breakers[leg.id];
    if (br && br.openUntil > Date.now()) {
      log("llm_skip", { leg: leg.id, reason: "breaker OPEN", openUntil: br.openUntil });
      continue;
    }

    let res;
    try {
      if (leg.kind === "openai") res = await callOpenAIChain(env, leg, item, opts.systemPrompt, opts.bannedCheck);
      else if (leg.kind === "gemini") res = await callGemini(env, leg.key, leg.model, item, opts.systemPrompt, opts.bannedCheck);
      else res = await callWorkersAI(env, leg.model, item, leg.models, opts.systemPrompt, opts.bannedCheck);
    } catch (e) {
      res = { ok: false, status: 0 };
      log("llm_error", { leg: leg.id, reason: String(e?.name || e).slice(0, 80) });
    }
    if (res.ok && validLlmText(res.text, opts.bannedCheck) && (!opts.arabicOnly || arabicRatio(res.text) >= 0.7)) {
      if (breakers[leg.id]) { delete breakers[leg.id]; dirty = true; }
      if (dirty) await saveBreakers(env, breakers);
      log("llm_ok", { leg: leg.id });
      return res.text;
    }
    // F2 §2e(i) (2026-11-21): a leg that RETURNED text but weak Arabic
    // is a QUALITY failure, not a reliability failure — log it and move
    // on WITHOUT counting it toward the breaker. Only transport/HTTP/5xx
    // failures count. (Before: a weak-Arabic leg opened its own breaker
    // after 3 quality fails — the 14:30 trace shows gemini-flashlite
    // status 0 + a Fanar gate fail; the primary must not be breaker-
    // opened by bad Arabic, only by being down.)
    if (res.ok && validLlmText(res.text, opts.bannedCheck) && opts.arabicOnly && arabicRatio(res.text) < 0.7) {
      const r = arabicRatio(res.text);
      if (!best || r > best.ratio) best = { text: res.text, ratio: r };
      log("llm_quality_fail", { leg: leg.id, ratio: +r.toFixed(2) });
      continue;
    }
    // Failure: record it, open the breaker per the rule, move on.
    if (res.invalidText) { log("llm_fail", { leg: leg.id, status: res.status, reason: "invalid text", counted: false }); continue; } // F2: only transport/HTTP/5xx failures count — a 200 with unusable text is a quality failure, and three of them used to open a 15-min breaker
    const prev = breakers[leg.id] || { failures: 0, openUntil: 0 };
    const failures = prev.failures + 1;
    let openUntil = 0;
    if (leg.dead) {
      openUntil = nextMidnightUtcMs(Date.now()); // known-dead: ONE failure opens it
    } else if (res.dailyExhausted) {
      openUntil = res.resetAt || nextMidnightUtcMs(Date.now());
    } else if (failures >= 3) {
      const waitMs = res.retryAfter ? res.retryAfter * 1000 : 0;
      openUntil = Date.now() + Math.max(LLM_BREAKER_OPEN_MS, waitMs);
    }
    breakers[leg.id] = { failures, openUntil };
    dirty = true;
    log("llm_fail", { leg: leg.id, status: res.status || 0, failures, openUntil });
  }
  if (dirty) await saveBreakers(env, breakers);
  // F2: the ladder repairs the best failed draft instead of re-walking
  // the chain (which would return the same weak result). Only when the
  // caller asked for it — the ladder grades the draft itself and posts
  // only on Grade A, so a weak draft can never leak into a post.
  if (opts.returnBest && best) return best.text;
  return null;
}

// One OpenAI-compatible chat-completions call. Timeout 8 s.
// Returns { ok: true, text } or { ok: false, status, retryAfter,
// dailyExhausted, resetAt }. Never throws past the caller.
// Optional 9th arg `maxTokens`: a per-leg token budget (NIM chain: 1200 —
// reasoning models need the headroom). Legs without it send max_tokens 150,
// byte-identical to before.
// Optional 6th arg `reasoning`: a per-leg OpenRouter `reasoning` object
// (e.g. { effort: "none" }) spread into the request body only when
// provided — legs without it send a byte-identical body to before.
// dailyExhausted is true only on a 429 whose
// x-ratelimit-remaining-requests header is 0 (the day's request
// budget is spent — retrying today is pointless); a plain 429 is
// an RPM/TPM hit and the leg stays eligible after backoff.
  // (5) Writer user message (fix 2026-11-25): the writer's user
  // message carried NO date at all — no pubDate, no today — so the
  // model conflated the source's two dates (Ronaldinho: Sept 2015 vs
  // 15 Nov 2026) and the "dates literally in the source" rule blessed
  // the wrong month. The message now carries the item's publish date
  // and today's date (UTC) whenever a pubDate exists; items without
  // one (repair drafts) get the byte-identical old message.
  function writerUserMessage(item) {
    const base = `العنوان: ${item.title}\nالنص: ${slotSourceText(item)}\nالمصدر: ${item.sourceName}`;
    if (!item.pubDate) return base;
    return base + `\nتاريخ نشر الخبر: ${item.pubDate}\nتاريخ اليوم: ${new Date().toISOString().slice(0, 10)}`;
  }

async function callOpenAIChat(env, endpoint, apiKey, model, item, reasoning, systemPrompt, bannedCheck, maxTokens) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LLM_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      signal: ctrl.signal,
      headers: (() => {
        const h = { "Content-Type": "application/json" };
        if (apiKey) h.Authorization = `Bearer ${apiKey}`;
        return h;
      })(),
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt || LLM_SYSTEM_PROMPT },
          { role: "user", content: writerUserMessage(item) },
        ],
        max_tokens: maxTokens || 150,
        temperature: 0.3,
        ...(reasoning ? { reasoning } : {}),
      }),
    });
    if (!res.ok) {
      const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
      const remainingReq = res.headers.get("x-ratelimit-remaining-requests");
      const dailyExhausted = res.status === 429 && remainingReq !== null && remainingReq.trim() === "0";
      const resetMs = parseGoDurationMs(res.headers.get("x-ratelimit-reset-requests"));
      const resetAt = dailyExhausted
        ? (resetMs > 0 ? Date.now() + resetMs : nextMidnightUtcMs(Date.now()))
        : 0;
      log("llm_error", { status: res.status, dailyExhausted });
      return { ok: false, status: res.status, retryAfter, dailyExhausted, resetAt };
    }
    const j = await res.json();
    const text = (j?.choices?.[0]?.message?.content || "").trim();
    return validLlmText(text, bannedCheck)
      ? { ok: true, text }
      : { ok: false, status: 200, invalidText: true };
  } catch {
    // Timeout (abort) or network error: transient, no daily signal.
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

// OpenAI-compatible leg with an in-leg model chain (NIM auto-failover,
// 2026-11-22): tries leg.model then each of leg.models in order, in the
// SAME call — a dead model (410/404/429/timeout/empty content) moves to
// the next model automatically, no human step, no new invocation. The
// model that finally answers is logged as nim_model_used; each failed
// model is logged as nim_model_fail. Legs without leg.models behave
// exactly as a single callOpenAIChat (no extra logs, byte-identical
// request body). maxTokens comes from leg.maxTokens (NIM: 1200 —
// reasoning models need the headroom; Kimi needed 300 for one sentence,
// Mistral/Nemotron need ~1200); legs without it use 150.
async function callOpenAIChain(env, leg, item, systemPrompt, bannedCheck) {
  const models = [leg.model, ...(leg.models || [])];
  const chained = models.length > 1;
  let last = { ok: false, status: 0 };
  let daily = null;
  for (const m of models) {
    const res = await callOpenAIChat(env, leg.endpoint, leg.key, m, item, leg.reasoning, systemPrompt, bannedCheck, leg.maxTokens);
    if (res.ok) {
      if (chained) log("nim_model_used", { leg: leg.id, model: m });
      return res;
    }
    last = res;
    // w6w12 (2026-12-01): keep the daily-exhaustion signal when every model
    // fails. The chain still tries each model in turn (a 429 can be
    // per-model), but returning only `last` dropped the account-level
    // signal when a later model failed differently (e.g. model 1 daily
    // 429, model 2 404/timeout) — callLLM then never opened the breaker
    // until resetAt and retried a dead account on 15-min windows instead.
    // The preserved result is exactly what a single call returns, so the
    // caller handles it unchanged; the success path is untouched.
    if (res.dailyExhausted) daily = res;
    if (chained) log("nim_model_fail", { leg: leg.id, model: m, status: res.status || 0 });
  }
  return daily || last;
}

// Gemini generateContent call (Google AI Studio). API key in the
// x-goog-api-key header; model ids are vars (verify at deploy —
// Google renames models; a 404 moves to the next leg, it never
// breaks the chain). Returns the same result shape as
// callOpenAIChat. 429 RESOURCE_EXHAUSTED = daily exhaustion,
// reset at midnight Pacific. Gemma uses DIRECT AI Studio only —
// Gemma via OpenRouter is DEAD (0/20 in a 10-day test).
async function callGemini(env, apiKey, model, item, systemPrompt, bannedCheck) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LLM_TIMEOUT_MS);
  try {
    const base = env.LLM_GEMINI_ENDPOINT || "https://generativelanguage.googleapis.com/v1beta/models";
    const url = `${base}/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(url, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${systemPrompt || LLM_SYSTEM_PROMPT}\n\n${writerUserMessage(item)}` }] }],
        generationConfig: { maxOutputTokens: 150, temperature: 0.3 },
      }),
    });
    if (!res.ok) {
      const dailyExhausted = res.status === 429;
      log("llm_error", { leg: "gemini", status: res.status, dailyExhausted });
      return { ok: false, status: res.status, retryAfter: 0, dailyExhausted, resetAt: dailyExhausted ? nextMidnightPacificMs(Date.now()) : 0 };
    }
    const j = await res.json();
    const text = (j?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "").trim();
    return validLlmText(text, bannedCheck)
      ? { ok: true, text }
      : { ok: false, status: 200, invalidText: true };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

// Workers AI text extraction (v3 — verified live via the REST API
// 2026-11-10): gpt-oss-120b returns an OpenAI envelope — the answer
// is in out.choices[0].message.content, while out.response is null.
// The old code read only out.response, so the leg ALWAYS failed with
// "empty/invalid response" even when the model answered (the 22:11
// /chat tests: test 1 skipped past it to Dahl, test 2 recorded it as
// FAIL status 200). The legacy { response } shape stays as fallback.
function workersAIText(out) {
  const c = out?.choices?.[0]?.message?.content;
  if (typeof c === "string" && c.trim()) return c.trim();
  return typeof out?.response === "string" ? out.response.trim() : "";
}

// Workers AI branch (env.AI binding). Returns the same result
// shape as callOpenAIChat. Exhaustion surfaces as error 3036 /
// HTTP 429 "Account limited" — daily exhaustion, reset 00:00 UTC.
// In-leg fallbacks (2026-11-18): `fallbacks` is tried in order after
// the primary model; daily exhaustion is shared across all models in
// the same free pool, so the first such error stops the loop.
async function callWorkersAI(env, model, item, fallbacks, systemPrompt, bannedCheck) {
  let last = { ok: false, status: 0 };
  for (const m of [model, ...(fallbacks || [])]) {
    // Q-003 P1-2, fixed w6w12 (2026-12-01): this was the only slot-path leg
    // caller with NO timeout — a hung env.AI.run blocked the slot walker
    // forever (the 25 s chain budget is checked only between legs).
    // Each model attempt now races env.AI.run against LLM_TIMEOUT_MS (8 s,
    // same as the sibling slot legs callOpenAIChat/callGemini), using the
    // same AbortController race pattern as callWorkersAIRaw. The timer is
    // fresh per model, not shared across the loop, so a slow primary
    // cannot starve the fallback's budget (cf. w15-F04 on
    // callOpenAIChatRaw). A timeout is a transient { ok: false, status: 0 }
    // like the siblings' abort path, and the loop still tries the next
    // fallback model; worst case is bounded (3 models x 8 s on the
    // workers-ai-qwen leg). Promise.race subscribes to the run promise,
    // so a late settle/reject after a timeout is handled, not unhandled.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), LLM_TIMEOUT_MS);
    try {
      const out = await Promise.race([
        env.AI.run(m, {
          messages: [
            { role: "system", content: systemPrompt || LLM_SYSTEM_PROMPT },
            { role: "user", content: writerUserMessage(item) },
          ],
          max_tokens: 150,
        }),
        new Promise((_, rej) => ctrl.signal.addEventListener("abort", () => rej(new Error("timeout")), { once: true })),
      ]);
      const text = workersAIText(out);
      if (validLlmText(text, bannedCheck)) return { ok: true, text };
      last = { ok: false, status: 200, invalidText: true };
    } catch (e) {
      const msg = String(e?.message || e);
      // Wave 6 W1-F4 (3 Dec 2026): the old bare-"limit" alternative
      // matched errors with nothing to do with daily quota — "Prompt
      // exceeds context limit", "Output token limit reached", "Rate
      // limit exceeded, retry in 60s" — and parked the leg until
      // midnight UTC for a condition waiting cannot fix (context length)
      // or that clears in a minute. Daily exhaustion is only the 3036
      // daily-limit code, a 429 in the message, or an explicit
      // daily-quota phrase.
      const dailyExhausted = /3036|\b429\b/i.test(msg) ||
        /daily[^.]{0,60}(limit|quota|exceed)|quota[^.]{0,40}(exceed|exhaust)/i.test(msg);
      last = { ok: false, status: dailyExhausted ? 429 : 0, dailyExhausted, resetAt: dailyExhausted ? nextMidnightUtcMs(Date.now()) : 0 };
      if (dailyExhausted) break;
    } finally {
      clearTimeout(timer);
    }
  }
  return last;
}

// Response-shape classifier for OpenAI-compatible chat completions.
// Fanar's official schema (api.fanar.qa/openapi.json, read 2026-11-13):
// ChatCompletionResponse { id, choices[], created, model },
// ChatCompletionChoice { finish_reason: stop|length|tool_calls|
// content_filter|function_call, message }, ChatCompletionChoiceMessage
// { content: string | parts[] | null, role: "assistant" }.
// The 2026-11-13 Path A probe proved the old code destroyed the
// evidence: a 200 with an unusable body returned { ok:false,
// status:200 } and the walker logged only that — choices length,
// finish_reason, content type/length and any error object were all
// discarded, so the next diagnosis had to guess between a short
// reply, an empty body, a gateway shed and a content filter.
// This classifier names the shape so the failure is diagnosable
// from the log alone. It never touches the key and never logs
// reply text (only lengths, types and short error codes).
// Shapes:
//   ok             — content is a string passing validChatText
//   short_reply    — content is a string, 1..9 chars after trim
//                    (e.g. a bare greeting "Hello!" to a greeting
//                    prompt — the 19:37:09Z probe failure)
//   empty_content  — content is "" or whitespace-only
//   null_content   — content is null (spec-legal per Fanar's schema)
//   content_parts  — NOT a returned shape: content is an array of
//                    parts (spec-legal); text parts are joined and
//                    the JOIN is classified — a valid join is ok, an
//                    empty join is empty_content (reasoning_only
//                    when reasoning_content is present), a short
//                    join is short_reply
//   empty_choices  — choices missing or an empty array (the
//                    shared-gateway shed pattern)
//   no_message     — choices[0] has no message object
//   error_payload  — HTTP 200 body carries { error: {...} } and no
//                    usable choice (off-spec; a gateway shed)
//   reasoning_only — message has reasoning_content but no usable
//                    content. Fanar's enable_thinking defaults to
//                    false, needs extra authorization, and the
//                    field is not in the official response schema —
//                    recorded if a gateway ever emits it. The
//                    thinking text is NEVER used as the answer.
//   bad_json       — body is not a JSON object, or content is a
//                    non-string, non-array, non-null value
function extractChatText(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { shape: "bad_json", text: null, finishReason: null, choices: 0, contentLen: null };
  }
  if (data.error && typeof data.error === "object") {
    // A usable choice wins over an echoed error object (w15-F01):
    // the shape glossary above promises error_payload only when
    // there is "no usable choice". Probe the first choice with the
    // same text extraction the classifier below uses; only a valid
    // text returns ok, everything else falls through to error_payload.
    const first = Array.isArray(data.choices) ? data.choices[0] || {} : {};
    const firstMsg = first.message;
    const firstContent = firstMsg && typeof firstMsg === "object" ? firstMsg.content : undefined;
    const probe = typeof firstContent === "string" ? firstContent
      : Array.isArray(firstContent)
        ? firstContent.map((p) => (p && typeof p.text === "string" ? p.text : "")).join("")
        : "";
    if (validChatText(probe)) {
      const trimmed = probe.trim();
      return { shape: "ok", text: trimmed,
        finishReason: typeof first.finish_reason === "string" ? first.finish_reason : null,
        choices: data.choices.length, contentLen: trimmed.length };
    }
    return { shape: "error_payload", text: null, finishReason: null,
      choices: Array.isArray(data.choices) ? data.choices.length : 0, contentLen: null,
      errorCode: String(data.error.code || "").slice(0, 80) };
  }
  const choices = data.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return { shape: "empty_choices", text: null, finishReason: null, choices: 0, contentLen: null };
  }
  const first = choices[0] || {};
  const finishReason = typeof first.finish_reason === "string" ? first.finish_reason : null;
  const msg = first.message;
  if (!msg || typeof msg !== "object") {
    return { shape: "no_message", text: null, finishReason, choices: choices.length, contentLen: null };
  }
  const hasReasoning = typeof msg.reasoning_content === "string" && msg.reasoning_content.trim() !== "";
  const content = msg.content;
  if (Array.isArray(content)) {
    const joined = content.map((p) => (p && typeof p.text === "string" ? p.text : "")).join("");
    if (validChatText(joined)) {
      // Parts form accepted (spec-legal); a successful join is just ok.
      return { shape: "ok", text: joined.trim(), finishReason, choices: choices.length, contentLen: joined.trim().length };
    }
    if (joined.trim() === "") {
      return { shape: hasReasoning ? "reasoning_only" : "empty_content", text: null, finishReason, choices: choices.length, contentLen: 0 };
    }
    return { shape: "short_reply", text: null, finishReason, choices: choices.length, contentLen: joined.trim().length };
  }
  if (content === null || content === undefined) {
    return { shape: hasReasoning ? "reasoning_only" : "null_content", text: null, finishReason, choices: choices.length, contentLen: 0 };
  }
  if (typeof content !== "string") {
    return { shape: "bad_json", text: null, finishReason, choices: choices.length, contentLen: null };
  }
  const trimmed = content.trim();
  if (validChatText(content)) {
    return { shape: "ok", text: trimmed, finishReason, choices: choices.length, contentLen: trimmed.length };
  }
  if (trimmed === "") {
    return { shape: hasReasoning ? "reasoning_only" : "empty_content", text: null, finishReason, choices: choices.length, contentLen: 0 };
  }
  return { shape: "short_reply", text: null, finishReason, choices: choices.length, contentLen: trimmed.length };
}

// Transient gateway shapes worth exactly ONE immediate retry: a
// shed/empty 200 usually succeeds on the next call (the same pattern
// the empty-200 postmortems document for free shared endpoints).
// Content shapes (short/empty/null) are NOT retried — the model
// will answer the same way again.
const CHAT_RAW_RETRY_SHAPES = new Set(["empty_choices", "error_payload"]);

async function callOpenAIChatRaw(env, endpoint, apiKey, model, messages, maxTokens, temperature) {
  try {
    // One bounded retry, only for transient gateway shapes: a shed
    // 200 (empty choices / error payload) usually succeeds on the
    // next call. HTTP errors (!res.ok) are NOT retried here — the
    // walker's breaker owns those — and neither are content shapes.
    let last = { ok: false, status: 200, badShape: "empty_choices" };
    for (let attempt = 0; attempt < 2; attempt++) {
      // Per-attempt timer (w15-F04): the retry gets its own 30 s
      // budget — a slow first attempt that sheds must not consume
      // the retry's time as well. Two attempts x 30 s still fits
      // the 80 s chat chain budget (LLM_CHAT_BUDGET_MS).
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), LLM_CHAT_TIMEOUT_MS);
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature }),
          signal: ctrl.signal,
        });
        if (!res.ok) {
          // Failure handling mirrors callOpenAIChat exactly (same headers,
          // same daily-exhaustion rule, same reset computation).
          const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
          const remainingReq = res.headers.get("x-ratelimit-remaining-requests");
          const dailyExhausted = res.status === 429 && remainingReq !== null && remainingReq.trim() === "0";
          const resetMs = parseGoDurationMs(res.headers.get("x-ratelimit-reset-requests"));
          const resetAt = dailyExhausted
            ? (resetMs > 0 ? Date.now() + resetMs : nextMidnightUtcMs(Date.now()))
            : 0;
          log("llm_chat_error", { status: res.status, dailyExhausted });
          return { ok: false, status: res.status, retryAfter, dailyExhausted, resetAt };
        }
        const data = await res.json();
        const parsed = extractChatText(data);
        if (parsed.shape === "ok") {
          return { ok: true, text: parsed.text };
        }
        last = { ok: false, status: 200, badShape: parsed.shape,
          finishReason: parsed.finishReason, choices: parsed.choices,
          contentLen: parsed.contentLen,
          ...(parsed.errorCode ? { errorCode: parsed.errorCode } : {}) };
        if (attempt === 0 && CHAT_RAW_RETRY_SHAPES.has(parsed.shape)) continue;
        return last;
      } finally {
        clearTimeout(timer);
      }
    }
    return last;
  } catch {
    return { ok: false, status: 0 };
  }
}

// /chat twin of callOpenAIChain (same in-leg model chain, 30 s timeout,
// caller-supplied maxTokens). Used by callLLMChat.
async function callOpenAIChatChain(env, leg, messages, maxTokens, temperature) {
  const models = [leg.model, ...(leg.models || [])];
  const chained = models.length > 1;
  let last = { ok: false, status: 200, badShape: "empty_choices" };
  for (const m of models) {
    const res = await callOpenAIChatRaw(env, leg.endpoint, leg.key, m, messages, maxTokens, temperature);
    if (res.ok) {
      if (chained) log("nim_model_used", { leg: leg.id, model: m });
      return res;
    }
    last = res;
    if (chained) log("nim_model_fail", { leg: leg.id, model: m, status: res.status || 0 });
  }
  return last;
}

// One Gemini generateContent call with caller-supplied messages
// (OpenAI shape, converted to Gemini contents). system messages become
// systemInstruction; consecutive same-role messages are merged (Gemini
// requires alternating user/model roles). responseMimeType application/json
// matches what the brain's gw.gemini_text() requests. Timeout 30 s.
// Same return shape as callOpenAIChatRaw. Never throws past the caller.
async function callGeminiRaw(env, apiKey, model, messages, maxTokens, temperature) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), LLM_CHAT_TIMEOUT_MS);
  try {
    const contents = [];
    let systemText = "";
    for (const m of messages) {
      const role = m.role === "system" ? "system" : (m.role === "assistant" || m.role === "model" ? "model" : "user");
      if (role === "system") { systemText += (systemText ? "\n\n" : "") + m.content; continue; }
      const last = contents[contents.length - 1];
      if (last && last.role === role) last.parts[0].text += "\n\n" + m.content;
      else contents.push({ role, parts: [{ text: m.content }] });
    }
    const body = {
      contents,
      generationConfig: { maxOutputTokens: maxTokens, temperature, responseMimeType: "application/json" },
    };
    if (systemText) body.systemInstruction = { parts: [{ text: systemText }] };
    const base = env.LLM_GEMINI_ENDPOINT || "https://generativelanguage.googleapis.com/v1beta/models";
    const res = await fetch(
      `${base}/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      }
    );
    if (!res.ok) {
      // A 429 is NOT always daily exhaustion (w15-F02): a per-minute
      // RPM/TPM limit says so in the error body (quotaId
      // "...PerMinute..." or "...requests per minute"), and knocking
      // the leg out until Pacific midnight for a 60 s limit is wrong.
      // Only a 429 whose body does NOT name a per-minute limit counts
      // as daily exhaustion; an unreadable body keeps the old daily
      // reading (fail-closed toward the previous behavior).
      const errText = res.status === 429 ? await res.text().catch(() => "") : "";
      const dailyExhausted = res.status === 429 && !/perminute|per minute/i.test(errText);
      log("llm_chat_error", { leg: "gemini", status: res.status, dailyExhausted });
      return { ok: false, status: res.status, retryAfter: 0, dailyExhausted, resetAt: dailyExhausted ? nextMidnightPacificMs(Date.now()) : 0 };
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("");
    if (validChatText(text)) return { ok: true, text };
    // Diagnosability (w15-F03): name the invalid-text shape like
    // callOpenAIChatRaw does via extractChatText, so the /chat walker
    // logs llm_chat_badshape instead of a bare 200.
    return { ok: false, status: 200,
      badShape: typeof text === "string" && text.trim() !== "" ? "short_reply" : "empty_content",
      contentLen: typeof text === "string" ? text.trim().length : 0 };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

// One Workers AI call with caller-supplied messages. Timeout 30 s.
// Same return shape as callOpenAIChatRaw. Never throws past the caller.
// In-leg fallbacks (2026-11-18): `fallbacks` is tried in order after
// the primary model. reasoning_effort "low" is retried once without
// it when the run throws (some Workers AI models reject the option).
async function callWorkersAIRaw(env, model, messages, maxTokens, temperature, fallbacks) {
  // Wave 6 W1-F3 (3 Dec 2026, w15-F04 class): the old code created ONE
  // 30 s timer before the model loop and shared it across every model
  // and every reasoning-effort retry — a slow primary that threw at
  // ~29 s left the fallbacks ~1 s combined, so the /chat Workers AI leg
  // effectively had one model's worth of time, not three. The siblings
  // were already fixed this way (callWorkersAI: fresh timer per model;
  // callOpenAIChatRaw: fresh timer per attempt). Each model now gets its
  // own 30 s budget covering both reasoning attempts; a timeout fails
  // that model only, so the next fallback still gets a full budget.
  // Worst case is 3 models x 30 s = 90 s for this leg; the chain budget
  // (LLM_CHAT_BUDGET_MS, 80 s) is checked between legs, so the overrun
  // is bounded to this one leg. When every model timed out and nothing
  // else was recorded, the leg still reports status 0 (same timeout
  // signal as before) so the walker's "timeout/no response" reason is
  // preserved.
  // Name the last invalid-text shape (w15-F03): without it the
  // /chat walker logs a bare 200 for a short/empty Workers AI
  // reply. Models that throw keep the old bare failure (no text
  // was ever produced, so there is no shape to name).
  let lastBad = null;
  let sawTimeout = false;
  try {
    for (const m of [model, ...(fallbacks || [])]) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), LLM_CHAT_TIMEOUT_MS);
      try {
        let out = null;
        for (const opts of [{ reasoning_effort: "low" }, {}]) {
          try {
            out = await Promise.race([
              // reasoning_effort "low" (v3): gpt-oss-120b is a reasoning
              // model; low effort leaves more of the token budget for the
              // actual answer — the brain's replies are thousands of tokens
              // of JSON. Verified live via REST 2026-11-10 (reasoning low +
              // max_tokens 4000 returned a correct JSON answer).
              env.AI.run(m, { messages, max_tokens: maxTokens, temperature, ...opts }),
              new Promise((_, rej) => ctrl.signal.addEventListener("abort", () => rej(new Error("timeout")), { once: true })),
            ]);
            break;
          } catch (e) {
            // A timeout exhausts THIS model's budget: the reasoning retry
            // would abort instantly on the same expired timer, so the
            // model is done — the next fallback gets its own fresh budget.
            if (String(e?.message || e) === "timeout") { sawTimeout = true; out = null; break; }
            out = null; // retry without reasoning_effort, then next model
          }
        }
        if (!out) continue;
        const text = workersAIText(out);
        if (validChatText(text)) return { ok: true, text };
        // Invalid text on this model: record the shape, then try the next fallback model.
        lastBad = { badShape: text.trim() !== "" ? "short_reply" : "empty_content", contentLen: text.trim().length };
      } finally {
        clearTimeout(timer);
      }
    }
    if (!lastBad && sawTimeout) return { ok: false, status: 0 };
    return { ok: false, status: 200, ...(lastBad || {}) };
  } catch {
    return { ok: false, status: 0 };
  }
}

// Walk the ordered legs top->bottom (strongest -> weakest, ranks 0..25,
// the SAME order and the SAME KV circuit breakers as callLLM) with
// caller-supplied messages, and return the first usable text as
// { text, leg } or null when every leg failed. Mirrors callLLM exactly:
// same skip rules (test-first flag, kind "none", no key, no
// endpoint/model, breaker OPEN), same breaker recording rules (dead leg
// -> open till midnight UTC; dailyExhausted -> resetAt/midnight; 3+
// failures -> open 15 min + Retry-After), same LLM_START_LEG support
// (testing only). Differences from callLLM: per-leg timeout 30 s (not
// 8 s), chain budget 80 s (not 25 s), validChatText instead of
// validLlmText (a brain JSON reply is thousands of chars), NO system
// prompt prepended (the brain's prompts are self-contained and demand
// ONLY JSON), and log lines use the llm_chat_* prefix so the chat
// walker is distinguishable from the text leg in Workers Logs.
// Chat walker: mirrors callLLM exactly (same legs, same skip rules, same
// breaker rules, same LLM_START_LEG support) with longer timeouts, no
// system prompt, and llm_chat_* log lines. DIAGNOSABILITY (2026-11-10):
// on total failure it returns { attempts } — one entry per visited leg
// ({ id, outcome: "skip"|"fail"|"not tried", reason, status? }) — so the
// /chat 502 response names every leg and why it did not answer. No secret
// ever appears in a reason (only leg ids, HTTP statuses, short fixed
// strings and a breaker timestamp, truncated to 120 chars).
async function callLLMChat(env, messages, opts) {
  const maxTokens = opts?.maxTokens ?? LLM_CHAT_MAX_TOKENS_DEFAULT;
  const temperature = opts?.temperature ?? 0.4;
  const overrides = await loadModelOverrides(env);
  if (Object.keys(overrides).length) log("llm_model_override", { overrides });
  const legs = llmLegs(env, overrides);
  const breakers = await loadBreakers(env);
  const t0 = Date.now();
  let dirty = false;
  const startId = (env.LLM_START_LEG || "").toLowerCase();
  const startIdx = startId ? Math.max(0, legs.findIndex((l) => l.id === startId)) : 0;
  const attempts = [];
  const why = (s) => String(s || "").slice(0, 120);
  // Total caller-prompt size, once: legs with maxPromptChars
  // (Fanar — 413 guard, see the leg entry) skip above their cap.
  const promptChars = messages.reduce((n, m) => n + (m.content || "").length, 0);

  for (let i = startIdx; i < legs.length; i++) {
    const leg = legs[i];
    if (Date.now() - t0 > LLM_CHAT_BUDGET_MS) {
      log("llm_chat_budget", { reason: "chain budget exceeded, all legs failed" });
      attempts.push({ id: leg.id, outcome: "not tried", reason: "chain budget exceeded" });
      for (let j = i + 1; j < legs.length; j++) attempts.push({ id: legs[j].id, outcome: "not tried", reason: "chain budget exceeded" });
      break;
    }
    if (leg.testFlag && (env[leg.testFlag] || "false") !== "true") {
      log("llm_chat_skip", { leg: leg.id, reason: "test-first flag off" });
      attempts.push({ id: leg.id, outcome: "skip", reason: "test-first flag off" });
      continue;
    }
    if (leg.evalOnly && env.NIM_EVAL_ONLY !== "true") {
      log("llm_chat_skip", { leg: leg.id, reason: "eval-only leg (NIM trial terms bar production use)" });
      attempts.push({ id: leg.id, outcome: "skip", reason: "eval-only leg" });
      continue;
    }
    if (leg.kind === "none") {
      log("llm_chat_skip", { leg: leg.id, reason: "no call shape (kept in order only)" });
      attempts.push({ id: leg.id, outcome: "skip", reason: "no call shape" });
      continue;
    }
    if (leg.kind === "workers-ai") {
      // Workers AI needs the AI binding, not a key secret.
      if (!env.AI) { log("llm_chat_skip", { leg: leg.id, reason: "no AI binding" }); attempts.push({ id: leg.id, outcome: "skip", reason: "no AI binding" }); continue; }
    } else {
      if (!leg.key && !leg.noKey) { log("llm_chat_skip", { leg: leg.id, reason: "no key secret configured" }); attempts.push({ id: leg.id, outcome: "skip", reason: "no key secret configured" }); continue; }
      if (leg.kind === "openai" && (!leg.endpoint || !leg.model)) {
        log("llm_chat_skip", { leg: leg.id, reason: "endpoint/model not configured" });
        attempts.push({ id: leg.id, outcome: "skip", reason: "endpoint/model not configured" });
        continue;
      }
      if (leg.kind === "gemini" && !leg.model) {
        log("llm_chat_skip", { leg: leg.id, reason: "model not configured" });
        attempts.push({ id: leg.id, outcome: "skip", reason: "model not configured" });
        continue;
      }
    }
    const br = breakers[leg.id];
    if (br && br.openUntil > Date.now()) {
      log("llm_chat_skip", { leg: leg.id, reason: "breaker OPEN", openUntil: br.openUntil });
      attempts.push({ id: leg.id, outcome: "skip", reason: why("breaker OPEN until " + new Date(br.openUntil).toISOString()) });
      continue;
    }
    if (leg.maxPromptChars && promptChars > leg.maxPromptChars) {
      log("llm_chat_skip", { leg: leg.id, reason: "prompt too large", promptChars, maxPromptChars: leg.maxPromptChars });
      attempts.push({ id: leg.id, outcome: "skip", reason: why(`prompt too large for ${leg.id} (${promptChars} chars > ${leg.maxPromptChars})`) });
      continue;
    }

    let res;
    try {
      if (leg.kind === "openai") res = await callOpenAIChatChain(env, leg, messages, maxTokens, temperature);
      else if (leg.kind === "gemini") res = await callGeminiRaw(env, leg.key, leg.model, messages, maxTokens, temperature);
      else res = await callWorkersAIRaw(env, leg.model, messages, maxTokens, temperature, leg.models);
    } catch (e) {
      res = { ok: false, status: 0 };
      log("llm_chat_error", { leg: leg.id, reason: String(e?.name || e).slice(0, 80) });
    }
    if (res.ok && validChatText(res.text)) {
      if (breakers[leg.id]) { delete breakers[leg.id]; dirty = true; }
      if (dirty) await saveBreakers(env, breakers);
      log("llm_chat_ok", { leg: leg.id });
      return { text: res.text, leg: leg.id };
    }
    if (res.status === 413) {
      // 413 = THIS prompt is too large for this leg, not leg
      // ill-health: it must not count toward the breaker, or a few
      // large /chat prompts would disable the leg for the small slot
      // prompts too (the breakers KV key is shared with callLLM).
      // The prompt-size skip above should prevent this; a 413 that
      // still arrives is reported distinctly in the 502 legs array.
      log("llm_chat_fail", { leg: leg.id, status: 413 });
      attempts.push({ id: leg.id, outcome: "fail", status: 413, reason: "http 413 prompt too large for leg" });
      continue;
    }
    // Failure: record it, open the breaker per the rule, move on.
    const prev = breakers[leg.id] || { failures: 0, openUntil: 0 };
    const failures = prev.failures + 1;
    let openUntil = 0;
    if (leg.dead) {
      openUntil = nextMidnightUtcMs(Date.now()); // known-dead: ONE failure opens it
    } else if (res.dailyExhausted) {
      openUntil = res.resetAt || nextMidnightUtcMs(Date.now());
    } else if (failures >= 3) {
      const waitMs = res.retryAfter ? res.retryAfter * 1000 : 0;
      openUntil = Date.now() + Math.max(LLM_BREAKER_OPEN_MS, waitMs);
    }
    breakers[leg.id] = { failures, openUntil };
    dirty = true;
    if (res.status === 200 && res.badShape) {
      // DIAGNOSABILITY (2026-11-13, Fanar Path A probe): the old code
      // logged only status 200 here, so a short reply, an empty body,
      // a gateway shed and a content filter were indistinguishable in
      // Workers Logs. The shape is logged (never reply text, never
      // the key) and carried into the 502 legs array below, so the
      // next probe names the failure instead of guessing it.
      log("llm_chat_badshape", { leg: leg.id, shape: res.badShape,
        finishReason: res.finishReason || null, choices: res.choices ?? null,
        contentLen: res.contentLen ?? null,
        ...(res.errorCode ? { errorCode: res.errorCode } : {}) });
    }
    log("llm_chat_fail", { leg: leg.id, status: res.status || 0, failures, openUntil });
    const reason = res.dailyExhausted
      ? "http 429 daily quota exhausted"
      : res.status === 0
        ? "timeout/no response (30s)"
        : res.status === 200
          ? (res.badShape
            ? `badshape ${res.badShape}` + (res.contentLen !== undefined && res.contentLen !== null ? ` (len ${res.contentLen})` : "") + (res.finishReason ? ` (finish_reason ${res.finishReason})` : "") + (res.errorCode ? ` [${res.errorCode}]` : "")
            : "empty/invalid response")
          : res.status
            ? "http " + res.status
            : "invalid response text";
    attempts.push({ id: leg.id, outcome: "fail", status: res.status || 0, reason: why(reason) });
  }
  if (dirty) await saveBreakers(env, breakers);
  return { attempts };
}


function validLlmText(t, bannedCheck) {
  // Short, real text, no banned words, no hallucinated link/CTA.
  // bannedCheck defaults to the news rule; the sports robot passes
  // its own (goalbot) rule so Morocco/Algeria stories keep their LLM draft.
  if (!t || t.length < 40 || t.length > 600) return false;
  if ((bannedCheck || containsBanned)(t)) return false;
  if (/https?:\/\//i.test(t)) return false;
  // W1-F2 (Wave 6, 3 Dec 2026): the old bare-verb alternation rejected
  // legitimate drafts — "شارك محمد صلاح في المباراة" (took part),
  // "تفاعل الجمهور مع المباراة", "اشترك في التدريبات" — and burned
  // every LLM leg on a clean draft, so the slot fell back to the
  // template. Only imperative CTA phrases are rejected now: share THIS
  // post / give your opinion, press the link, subscribe to the channel.
  // The verbs on their own are ordinary reporting vocabulary.
  if (/ما رأيكم|ما رايكم|شارك(?:وا|ونا)?\s+(?:هذا\s+|هذه\s+)?(?:المنشور|المقال|الخبر|الفيديو|برأيك|برأيكم|برايك|برايكم|مع\s+أصدقائك)|تفاعل(?:وا)?\s+مع\s+(?:المنشور|المقال|الخبر|الفيديو|هذا)|اضغط(?:وا)?\s+(?:على|هنا)|اشترك(?:وا)?\s+(?:في\s+(?:القناة|قناتنا)|الآن|الان|ليصلك|معنا)/i.test(t)) return false;
  // 2026-11-25 (Sports post 122114067741518080): a draft with a
  // foreign-script letter is rejected outright — the chain tries the
  // next leg instead of posting garbled text (see foreignScriptLetters).
  if (foreignScriptLetters(t).length) return false;
  return true;
}

// Arabic-script ratio (fix 2026-11-20): the old validLlmText had NO
// Arabic check at all — any 40+ char text passed, however garbled or
// English. Arabic letters = U+0600–U+06FF, U+0750–U+077F,
// U+08A0–U+08FF. A real Arabic headline/body is >= 70% Arabic
// letters; an English headline is ~0%.
function arabicRatio(t) {
  const letters = String(t || "").match(/[\p{L}]/gu) || [];
  if (letters.length === 0) return 0;
  const arabic = letters.filter((c) => /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(c)).length;
  return arabic / letters.length;
}
// Script purity (fix 2026-11-25, Sports post 122114067741518080):
// the Diallo post rendered Motsepe's name as "موتسపే" — two Telugu
// letters (U+0C2A U+0C47) inside an Arabic name. The Arabic gate
// (ratio >= 0.7) cannot catch 2 foreign letters among hundreds of
// Arabic ones, so a post can ship garbled. Allowed letter scripts in
// writer output: Arabic and Latin (incl. Latin Extended, for short
// tokens like FIFA/UEFA and names like "L'Équipe"). Any letter from
// another script — Telugu, Devanagari, Cyrillic, CJK, Hebrew, Greek,
// … — fails. Digits and punctuation are not letters and are untouched.
// Pure function; the chain (validLlmText), the slot gate
// (diagnoseSlotLlm) and the breaking gate (checkBreakingText) all use
// it.
// 2026-11-26 (Sports post 122114418435518080): "گابرييل جيسوس" —
// گ (U+06AF, Persian/Kurdish gaf) PASSED the old check, because it
// allowlisted the WHOLE Arabic block (U+0600–U+06FF) and گ IS an
// Arabic-script letter. The check is now an ALLOWLIST of the letters
// Arabic actually uses: U+0621–U+064A (the 28-letter alphabet +
// hamza forms + tatweel), U+0671 (alef wasla), tashkeel and Quranic
// marks, plus the presentation forms. Persian/Kurdish/Urdu letters
// (گ چ پ ژ ڤ ۆ ں ی ے ھ ٹ ڈ ڑ ک ...) now fail as script-purity.
// Verified: worker.js itself contains zero non-allowlisted
// Arabic-block letters, so no own string can trip the tighter check.
function foreignScriptLetters(t) {
  const out = [];
  for (const ch of String(t || "")) {
    // Letters AND combining marks: U+0C47 (Telugu vowel sign) is a
    // mark, not a letter — the live "موتسపే" carries one of each.
    // Arabic marks (tashkeel U+064B–U+065F, U+0670) sit inside the
    // allowed ranges and stay allowed; Latin combining marks
    // (U+0300–U+036F, e.g. a decomposed é) stay allowed too.
    if (!/[\p{L}\p{M}]/u.test(ch)) continue;
    if (/[\u0621-\u064A\u0671\u064B-\u065F\u0670\u06D6-\u06ED\uFB50-\uFDFF\uFE70-\uFEFFA-Za-z\u00C0-\u024F\u0300-\u036F\u1E00-\u1EFF]/.test(ch)) continue;
    if (!out.includes(ch)) out.push(ch);
  }
  return out;
}
function checkScriptPurity(headline, body) {
  const bad = [...new Set([...foreignScriptLetters(headline), ...foreignScriptLetters(body)])];
  return bad.length === 0
    ? { ok: true }
    : { ok: false, bad: bad.map((c) => "script:U+" + c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")) };
}
// Arabic quality gate: mostly Arabic script, and no long Latin run
// (an untranslated English phrase such as "part jump shot, part
// dunk" is a Latin run of 20+ chars). Proper nouns must be
// transliterated into Arabic; a short Latin token (FIFA, UEFA) is
// tolerated up to 15 chars.
function validArabicText(t, minLen, maxLen) {
  if (!t || t.length < minLen || t.length > maxLen) return false;
  if (arabicRatio(t) < 0.7) return false;
  if (/[A-Za-z]{16,}/.test(t)) return false;
  return true;
}
// Anti-filler openers (fix 2026-11-20, slot-quality): the ghost output
// started with "ستستعرض" and sailed through the Arabic gate. Hoisted to
// module scope 2026-11-21 (F2) so parseSlotLlm and diagnoseSlotLlm share
// one list; SPORTS ONLY — News/Haya revert to the pre-#42 parse (Arabic
// gate only) via opts.strictFiller=false.
const FILLER_OPENERS = ["ستستعرض", "تشير تقارير", "تستعرض", "في هذا الخبر"];

// F2 (2026-11-21) — graded Arabic gate. Diagnose, don't just null:
// parseSlotLlm's bare null could not tell a headline fail from a body
// fail, so the caller could not grade, repair or re-pick. diagnoseSlotLlm
// returns {ok:true, headline, body, headlineRatio, bodyRatio} or
// {ok:false, reason, headline, body, headlineRatio, bodyRatio} with
// reason in unparseable | headline-ratio | headline-latin-run |
// body-ratio | body-latin-run | body-filler | body-short | script-purity. Pure function,
// same thresholds and same check order as the old parseSlotLlm (headline
// first, then body, then filler). Length buckets: a headline outside
// 8–120 maps to headline-ratio, a body over 600 chars to body-ratio
// (the design has no headline-length / body-long reasons); a body under
// 40 chars is body-short.
function diagnoseSlotLlm(text, opts = {}) {
  if (!text) return { ok: false, reason: "unparseable", headline: "", body: "", headlineRatio: 0, bodyRatio: 0 };
  let headline = "", body = "";
  const blocks = String(text).split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
  if (blocks.length >= 2) {
    headline = blocks[0].trim();
    body = blocks.slice(1).join("\n").trim();
  } else {
    const lines = String(text).split(/\n/).map((s) => s.trim()).filter(Boolean);
    if (lines.length < 2) return { ok: false, reason: "unparseable", headline: "", body: "", headlineRatio: 0, bodyRatio: 0 };
    headline = lines[0];
    body = lines.slice(1).join(" ");
  }
  const headlineRatio = arabicRatio(headline);
  const bodyRatio = arabicRatio(body);
  const latinRunLen = (t) => { const m = t.match(/[A-Za-z]{16,}/); return m ? m[0].length : 0; };
  const fail = (reason) => ({ ok: false, reason, headline, body, headlineRatio, bodyRatio });
  if (!headline || headline.length < 8 || headline.length > 120) return fail("headline-ratio");
  if (headlineRatio < 0.7) return fail("headline-ratio");
  if (latinRunLen(headline) >= 16) return fail("headline-latin-run");
  // 2026-11-25 (Sports post 122114067741518080): 2 Telugu letters
  // inside "موتسيبي" sailed through the ratio gate. Script purity is
  // a separate fail — Grade C, re-pick, never repair (the repair
  // preserves names literally, so it would keep the garbled name).
  // Checked FIRST (before the B-eligible body reasons) so a garbled
  // name can never be masked as a repairable body failure (w17-F01).
  const sp = checkScriptPurity(headline, body);
  if (!sp.ok) return fail("script-purity");
  if (!body || body.length < 40) return fail("body-short");
  if (body.length > 600) return fail("body-ratio");
  if (bodyRatio < 0.7) return fail("body-ratio");
  if (latinRunLen(body) >= 16) return fail("body-latin-run");
  if (opts.strictFiller !== false && FILLER_OPENERS.some((o) => body.startsWith(o))) return fail("body-filler");
  return { ok: true, headline, body, headlineRatio, bodyRatio };
}

// Parse a slot LLM reply (LLM_SLOT_PROMPT format) into an Arabic
// headline + body. Returns null when the reply is not parseable or
// either part fails the Arabic gate. Thin wrapper over diagnoseSlotLlm
// since F2 (2026-11-21) — same behaviour, same signature.
function parseSlotLlm(text, opts = {}) {
  const d = diagnoseSlotLlm(text, opts);
  return d.ok ? { headline: d.headline, body: d.body } : null;
}

// F2 grades. Grade A — POST (today's rule, unchanged). Grade B —
// REPAIR-ELIGIBLE: headline passes AND body >= 40 chars AND (body ratio
// in [0.5, 0.7) OR filler opener OR one Latin run of 16–40 chars).
// Facts present, rendering weak → one repair call. Grade C — REJECT, no
// repair: headline fails, body ratio < 0.5, unparseable, body < 40 chars.
function gradeSlotDiag(diag) {
  if (!diag) return "C";
  if (diag.ok) return "A";
  const r = diag.reason;
  if (r === "live-unverifiable") return "C"; // 2026-11-26: FotMob unreachable for a score claim — re-pick, never repair (fail-closed, audit B H5)
  if (r === "unparseable" || r === "body-short") return "C";
  if (r === "headline-ratio" || r === "headline-latin-run") return "C";
  if (r === "body-filler") return "B";
  if (r === "body-ratio") return (diag.bodyRatio >= 0.5) ? "B" : "C";
  if (r === "body-latin-run") {
    const runs = (diag.body || "").match(/[A-Za-z]{16,}/g) || [];
    return (runs.length === 1 && runs[0].length <= 40) ? "B" : "C";
  }
  if (r === "fact-check") return "C"; // invented number/date — re-pick, never repair
  if (r === "gender-check") return "C"; // 2026-11-23: headline/body gender mismatch — re-pick, never repair (the repair prompt preserves wording literally)
  if (r === "match-dup") return "C"; // already posted in the last 72 h — re-pick, never repair
  if (r === "restoration-verb") return "C"; // 2026-11-24: reversed restoration verb (تُعيد for the regaining side) — re-pick, never repair
  if (r === "restoration-context") return "C"; // 2026-11-24: restoration story without the why (who stripped it, who restored it, when) — re-pick, never repair
  if (r === "stale-framing") return "C"; // 2026-11-24: future framing of an event the source says is over — re-pick, never repair
  if (r === "script-purity") return "C"; // 2026-11-25: garbled foreign-script letters — re-pick, never repair (the repair preserves names literally)
  if (r === "national-team-country") return "C"; // 2026-11-25: bare "المنتخب الوطني" for a non-Algerian team — re-pick, never repair
  if (r === "goalless-contradiction") return "C"; // 2026-11-25: stale 0-0 line contradicting a goal in the same post — re-pick, never repair
  if (r === "live-score") return "C"; // 2026-11-25: claimed score contradicted by FotMob live/final — re-pick, never repair
  if (r === "goal-count") return "C"; // 2026-11-26: claimed goal total contradicted by FotMob live/final (bare "بهدفين سجلهما") — re-pick, never repair
  if (r === "result-finality") return "C"; // 2026-11-25: unfinished match presented as a finished result — re-pick, never repair
  if (r === "fixture-pairing") return "C"; // 2026-11-25: named pairing is no real fixture that day — re-pick, never repair
  if (r === "result-no-score") return "C"; // 2026-11-26: result framed with no score ("بنتيجة غير معروفة") — re-pick, never repair
  if (r === "result-stale-event") return "C"; // 2026-11-26: finished match from an earlier day as fresh news — re-pick, never repair
  if (r === "appointment-unverified") return "C"; // 2026-11-26: "new" staff/appointment with no announcement in the source — re-pick, never repair
  if (r === "award-nameless") return "C"; // 2026-11-27 (audit E5): award post naming nobody — re-pick, never repair (the repair preserves wording literally)
  if (r === "award-count") return "C"; // 2026-11-27 (audit E5): claimed XI player count != named players — re-pick, never repair
  if (r === "award-unlabelled") return "C"; // 2026-11-27 (audit E5): XI post with no list label (UEFA/365) — re-pick, never repair
  if (r === "award-list-mix") return "C"; // 2026-11-27 (audit E5): XI attributed to the wrong list — re-pick, never repair
  if (r === "renewal-nameless") return "C"; // 2026-11-28 (audit F7): renewal post naming nobody — re-pick, never repair (the repair preserves wording literally)
  if (r === "appointment-nameless") return "C"; // 2026-11-28 (audit F7): appointment post naming nobody — re-pick, never repair
  if (r === "name-spelling") return "C"; // 2026-11-28 (audit F6): wrong spelling of a canonical name — re-pick, never repair
  if (r === "award-xi-mismatch") return "C"; // 2026-11-28 (audit F5): draft XI != the single source XI (omission/addition — a blend) — re-pick, never repair
  if (r === "award-toprated") return "C"; // 2026-11-28 (audit F5): top-rated claim with no source, wrong value, or a tie presented as sole-top — re-pick, never repair
  if (r === "causal-reversed") return "C"; // 2026-11-28 (audit F4): causal claim reversed vs the source ("reduced to 7 due to injuries" for a team that STARTED with 7) — re-pick, never repair
  if (r === "causal-unsupported") return "C"; // 2026-11-28 (audit F4): concrete cause the source never states — re-pick, never repair
  if (r === "result-direction") return "C"; // 2026-11-28 (audit F1): inverted scoreline (winner/loser flipped) — re-pick, never repair
  if (r === "event-date") return "C"; // 2026-11-28 (audit F3): event dated to the wrong month — re-pick, never repair
  if (r === "transfer-window") return "C"; // 2026-11-28 (audit F2): transfer dated to the wrong window — re-pick, never repair
  if (r === "fact-date") return "C"; // 2026-11-29 (audit Pass C N1): source dates the background fact to a different month/season — hard fail, re-pick, never repair
  if (r === "fact-date-unsupported") return "B"; // 2026-11-29 (audit Pass C N1): source dates nothing — the ladder strips the marker deterministically first (stripFactDateUnsupported); B is the fallback so an LLM repair leg can still try when the strip could not run
  if (r === "womens-qualifier") return "C"; // 2026-11-25: women's story without "للسيدات" — re-pick, never repair
  if (r === "stale-current-scores") return "C"; // 2026-11-25: "current results" from a >15-min-old source — re-pick, never repair
  if (r === "headline-body-current") return "C"; // 2026-11-25: headline promises the present, body is history only — re-pick, never repair
  if (r === "result_inverted") return "C"; // 2026-11-29 (Man City audit): claimed winner != real winner — re-pick, never repair
  if (r === "result_score_mismatch") return "C"; // 2026-11-29 (Man City audit): claimed scoreline != the fixture's scoreline — re-pick, never repair
  if (r === "result_month_mismatch") return "C"; // 2026-11-29 (Man City audit): claimed month/day != the fixture's date — re-pick, never repair
  if (r === "form_count_mismatch") return "C"; // 2026-11-29 (Man City audit): claimed W/D/L count != the last N — re-pick, never repair
  if (r === "manager_unverified") return "C"; // 2026-11-29 (Man City audit): verified manager paired with the wrong club — re-pick, never repair
  if (r === "result_unresolved") return "C"; // 2026-11-29 (Man City audit): result/form claim with no locatable fixture — re-pick, never repair
  if (r === "result_nodata") return "C"; // 2026-11-29 (Man City audit): both schedule legs down, claim unverifiable — re-pick, never repair
  if (r === "unparsed_result_claim") return "C"; // 2026-11-29 (Man City audit): result verb next to an unparseable number — re-pick, never repair
  return "C";
}

// 2026-11-23 (sports audit) — deterministic fact check for slot LLM
// output. The Arabic gate grades language only; it never checked whether
// the numbers/dates the model wrote are in the source at all, so four
// Sports posts invented facts (Man Utd "بثلاثة أهداف" for a 4-0,
// "الرابع من الشهر" for 22 Nov, "Amelia Shaw 12'" for Khadija Shaw 10',
// 1 Nov for a 22 Nov match). Every number/date in the LLM output must
// appear in the source (title + full description). Pure function.
// - Digits: Arabic-Indic (٠-٩) and Eastern Arabic-Indic (۰-۹) normalised
//   to Western on both sides; thousand commas stripped.
// - Number words on both sides: Arabic in the output, English in the
//   source ("four" -> 4, "tenth" -> 10), cardinals and ordinals.
// - Scores are checked as PAIRS ("4-0" must appear as 4-0 in the source,
//   separators normalised) so a hallucinated 2-1 cannot hide behind the
//   small-number exemption.
// - Dates: a day+month ("22 نوفمبر") or an ordinal+"من الشهر" ("الرابع
//   من الشهر الجاري") must match the item's publish date (that day or
//   the day before — a match played yesterday is reported today).
// - Exempt: 0-2 (too generic — "هدفان", "فريقان"), years 1900-2099.
// - Names are NOT checked deterministically (Arabic vs English source
//   needs transliteration) — the invented minute/score/date is what this
//   catches. Known limit: a number that appears ANYWHERE in the source
//   passes even in a different sense ("lost by three goals" passes if
//   the snippet contains a "3-0" — the margin sense is not checked).
//   2026-11-28 (audit F1): the direction half of this limit is now
//   covered by checkResultDirection in checkWriterMeaning (the
//   draft's winner, read off the result verb, is verified against
//   the winner stated in the source); the number-presence check
//   itself is unchanged.
//   A fail is Grade C in the ladder: re-pick, never repair (the repair
//   prompt keeps numbers literally, so it would preserve the invention).
//   2026-11-28 (audit F4): the "appears ANYWHERE" rule above let a
//   MINUTE hide behind a different sense of the same number ("بعد 15
//   دقيقة" passed because the source contains "Round 15"). Minute
//   claims are now sense-checked separately by checkMatchMinute below:
//   a draft minute must appear in the source in a minute context
//   ("14th minute", "after 14 minutes", "الدقيقة 14"), never just as
//   a round number. Other numbers keep the anywhere rule (documented
//   residual: a margin can still hide behind a score).
const AR_WORD_NUMS = {
  "واحد": 1, "واحدة": 1, "اثنان": 2, "اثنين": 2, "اثنتان": 2,
  "ثلاثة": 3, "ثلاث": 3, "أربعة": 4, "أربع": 4, "خمسة": 5, "خمس": 5,
  "ستة": 6, "ست": 6, "سبعة": 7, "سبع": 7, "ثمانية": 8, "ثمان": 8,
  "تسعة": 9, "تسع": 9, "عشرة": 10, "عشر": 10,
  "أحد عشر": 11, "اثنا عشر": 12, "ثلاثة عشر": 13, "أربعة عشر": 14, "خمسة عشر": 15,
  "عشرون": 20, "ثلاثون": 30, "أربعون": 40, "خمسون": 50, "ستون": 60,
  "سبعون": 70, "ثمانون": 80, "تسعون": 90, "مئة": 100, "مائة": 100,
  // Sports -ية forms: "فاز برباعية" = won 4-0, "خسر بثلاثية" = lost by 3.
  "ثنائية": 2, "ثلاثية": 3, "رباعية": 4, "خماسية": 5, "سداسية": 6,
  "سباعية": 7, "تساعية": 9, "عشارية": 10,
  "أول": 1, "ثاني": 2, "ثالث": 3, "رابع": 4, "خامس": 5, "سادس": 6,
  "سابع": 7, "ثامن": 8, "تاسع": 9, "عاشر": 10,
  "حادي عشر": 11, "ثاني عشر": 12, "ثالث عشر": 13, "رابع عشر": 14, "خامس عشر": 15,
  "ستة عشر": 16, "سبعة عشر": 17, "ثمانية عشر": 18, "تسعة عشر": 19,
  "سادس عشر": 16, "سابع عشر": 17, "ثامن عشر": 18, "تاسع عشر": 19,
  // Feminine compounds (MINUTE_WORD_EXTRA already lists these as minute
  // vocabulary; the fact gate could not see them: "ثلاث عشرة مباراة"
  // was checked as 3 + 10, "الخامسة عشرة" as 10 alone).
  "إحدى عشرة": 11, "اثنتا عشرة": 12, "ثلاث عشرة": 13, "أربع عشرة": 14,
  "خمس عشرة": 15, "ست عشرة": 16, "سبع عشرة": 17, "ثماني عشرة": 18,
  "تسع عشرة": 19,
  // (stored without ال, like the masculine compounds: wordNumsIn strips
  // ال from tokens before lookup, so "الخامسة عشرة" resolves via
  // "خامسة عشرة" — the ال-forms would be dead keys.)
  "حادية عشرة": 11, "ثانية عشرة": 12, "ثالثة عشرة": 13,
  "رابعة عشرة": 14, "خامسة عشرة": 15, "سادسة عشرة": 16,
  "سابعة عشرة": 17, "ثامنة عشرة": 18, "تاسعة عشرة": 19,
  // NOTE: feminine ordinals 1-10 ("الأولى".."العاشرة") are deliberately
  // NOT added: they double as clock hours ("الثالثة عصراً", "الخامسة
  // مساءً") and would false-fail drafts against 24h-digit sources.
};
const EN_WORD_NUMS = {
  "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7,
  "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13,
  "fourteen": 14, "fifteen": 15, "sixteen": 16, "seventeen": 17,
  "eighteen": 18, "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40,
  "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90,
  "hundred": 100,
  "first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5, "sixth": 6,
  "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10, "eleventh": 11,
  "twelfth": 12, "thirteenth": 13, "fourteenth": 14, "fifteenth": 15,
  "sixteenth": 16, "seventeenth": 17, "eighteenth": 18, "nineteenth": 19,
};
const AR_MONTHS = {
  "يناير": 1, "فبراير": 2, "مارس": 3, "أبريل": 4, "مايو": 5, "يونيو": 6,
  "يوليو": 7, "أغسطس": 8, "سبتمبر": 9, "أكتوبر": 10, "نوفمبر": 11, "ديسمبر": 12,
};
function normDigitsStr(t) {
  const ar = "٠١٢٣٤٥٦٧٨٩", fa = "۰۱۲۳۴۵۶۷۸۹";
  return String(t || "")
    .replace(/[٠-٩]/g, (d) => String(ar.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(fa.indexOf(d)))
    .replace(/(\d),(\d)/g, "$1$2");
}
function stripArPrefixStages(w) {
  // Every progressive strip stage, raw first: stacked prefixes
  // survive a single pass ("بالرباعية" -> "الرباعية", "وبالثلاثة" ->
  // "بالثلاثة" — neither is a table key, so the number was invisible
  // to the fact gate). Each pass shortens the word or stops, so the
  // loop terminates. wordNumsIn tries every stage: the و of "واحد" is
  // the root, not a conjunction, so the fully-stripped "احد" must not
  // be the only form tried ("واحد"/"بواحد" match via earlier stages).
  const stages = [w];
  let s = w;
  for (;;) {
    const before = s;
    if (s.startsWith("ال")) s = s.slice(2);
    if (/^[بوفلك]/.test(s) && s.length > 3) s = s.slice(1);
    if (s === before) break;
    stages.push(s);
  }
  return stages;
}
function stripArPrefix(w) {
  const stages = stripArPrefixStages(w);
  return stages[stages.length - 1];
}
// Length-preserving Arabic normaliser for the fact gate (hamza/ة/ى
// folds only — NO tashkeel strip, so start/end spans stay valid on
// the searched string). normArWordKey additionally strips tashkeel /
// tatweel, for single tokens and table keys (no spans involved).
// Keys and tokens are compared AFTER normalisation, so hamza-less
// spellings ("اربعة", "ابريل") match the table entries ("أربعة",
// "أبريل"). The ة→ه fold is applied to BOTH sides, so no key changes
// meaning. Table keys carry no tashkeel, so normArWord(k) ===
// normArWordKey(k) for every key (verified in tests).
function normArWord(s) {
  return String(s || "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
}
const normArWordKey = (w) => normArWord(String(w || "").replace(/[\u064B-\u0652\u0670\u0640]/g, ""));
const AR_WORD_NUMS_NORM = new Map(Object.entries(AR_WORD_NUMS).map(([k, v]) => [normArWord(k), v]));
const AR_MONTHS_NORM = new Map(Object.entries(AR_MONTHS).map(([k, v]) => [normArWord(k), v]));
function wordNumsIn(t) {
  // -> [{n, index}] numbers written as words (Arabic or English).
  // Tokenisation runs on a tashkeel/tatweel-stripped copy (diacritics
  // are \p{M}, so the tokeniser would split "أَرْبَعَة" into single
  // letters); positions are mapped back to `s`, so `i` stays valid
  // for checkSlotFacts' inside() spans. Lookups are normalised
  // (normArWordKey), so hamza-less, vocalised and ة/ه spellings match
  // the table. The bigram is tried FIRST: a compound's first word is
  // itself a key ("ثلاثة عشر" — the single check used to `continue`
  // before the bigram was ever tested, so 13 was never produced), and
  // the second token is consumed (k++) so "أحد عشر" yields [11], not
  // [11, 10]. Singles are tried through every strip stage, raw first
  // (see stripArPrefixStages: "واحد" must match before its و is eaten).
  const s = normDigitsStr(t);
  const out = [];
  const pos = [];
  let sClean = "";
  for (let j = 0; j < s.length; j++) {
    if (/[\u064B-\u0652\u0670\u0640]/.test(s[j])) continue;
    pos.push(j);
    sClean += s[j];
  }
  const toks = [...sClean.matchAll(/[\p{L}]+/gu)].map((m) => ({ w: m[0], i: pos[m.index] }));
  const lookup = (w) => {
    for (const stage of stripArPrefixStages(w)) {
      const key = normArWordKey(stage);
      if (AR_WORD_NUMS_NORM.has(key)) return AR_WORD_NUMS_NORM.get(key);
    }
    return undefined;
  };
  for (let k = 0; k < toks.length; k++) {
    if (k + 1 < toks.length) {
      const biRaw = normArWordKey(toks[k].w + " " + toks[k + 1].w);
      if (AR_WORD_NUMS_NORM.has(biRaw)) { out.push({ n: AR_WORD_NUMS_NORM.get(biRaw), i: toks[k].i }); k++; continue; }
      const bi = normArWordKey(stripArPrefix(toks[k].w) + " " + stripArPrefix(toks[k + 1].w));
      if (AR_WORD_NUMS_NORM.has(bi)) { out.push({ n: AR_WORD_NUMS_NORM.get(bi), i: toks[k].i }); k++; continue; }
    }
    const n = lookup(toks[k].w);
    if (n !== undefined) { out.push({ n, i: toks[k].i }); continue; }
    const lw = toks[k].w.toLowerCase();
    if (EN_WORD_NUMS[lw] !== undefined) { out.push({ n: EN_WORD_NUMS[lw], i: toks[k].i }); continue; }
  }
  return out;
}
function allNumsIn(t) {
  // -> Set of every number present (digits + words).
  const s = normDigitsStr(t);
  const out = new Set();
  for (const m of s.matchAll(/\d+/g)) out.add(+m[0]);
  for (const w of wordNumsIn(s)) out.add(w.n);
  return out;
}
function scorePairsIn(t) {
  // -> [{a, b, start, end}] for "X-Y" / "X:Y" / "X–Y", skipping year
  // ranges and pairs followed by a month name (date ranges).
  const s = normDigitsStr(t);
  const out = [];
  const re = /(\d+)\s*[-–—:]\s*(\d+)/g;
  let m;
  while ((m = re.exec(s))) {
    const a = +m[1], b = +m[2];
    // A first component >= 1000 can never be a scoreline side: it is
    // a year ("2026-27" is the standard season shorthand — the old
    // guard skipped only both->=1000 pairs, so the season was emitted
    // as the phantom scoreline {2026, 27}).
    if (a >= 1000) continue;
    const tail = s.slice(m.index + m[0].length, m.index + m[0].length + 14).trimStart();
    // Month names are compared after normArWord, so a hamza-less
    // "ابريل" still skips the date range; "من" may precede the month
    // ("15-22 من نوفمبر" is a date range, not a score).
    const tailN = normArWord(tail);
    if ([...AR_MONTHS_NORM.keys()].some((mo) => tailN.startsWith(mo) || tailN.startsWith("من " + mo))) continue;
    out.push({ a, b, start: m.index, end: m.index + m[0].length });
  }
  return out;
}
function dateMentionsIn(t) {
  // -> [{day, month|null, start, end}] for "22 نوفمبر", "الأول من
  // نوفمبر" and "الرابع من الشهر (الجاري)". Ordinal keys are stored
  // without ال; match the longest first so "حادي عشر" wins over "حادي".
  const s = normDigitsStr(t);
  // Matching runs on a normArWord copy of the text (hamza/ة/ى folds
  // only — length-preserving, so start/end stay valid on the searched
  // string and checkSlotFacts' inside() spans still line up). That is
  // what makes hamza-less "22 ابريل" visible: the old code matched the
  // raw month keys, so it never fired. Vocalised month names (tashkeel)
  // are still missed — tashkeel stripping would shift the spans.
  const sn = normArWord(s);
  const out = [];
  const months = [...AR_MONTHS_NORM.keys()].join("|");
  let m;
  const re1 = new RegExp(`(\\d{1,2})\\s+(?:من\\s+)?(${months})`, "g");
  while ((m = re1.exec(sn))) out.push({ day: +m[1], month: AR_MONTHS_NORM.get(m[2]), start: m.index, end: m.index + m[0].length });
  const ords = [...AR_WORD_NUMS_NORM.keys()].sort((a, b) => b.length - a.length).join("|");
  const re2 = new RegExp(`(?:ال)?(${ords})\\s+(?:من\\s+)?الشهر(?:\\s+الجاري)?`, "g");
  while ((m = re2.exec(sn))) out.push({ day: AR_WORD_NUMS_NORM.get(m[1]), month: null, start: m.index, end: m.index + m[0].length });
  const re3 = new RegExp(`(?:ال)?(${ords})\\s+(?:من\\s+)?(${months})`, "g");
  while ((m = re3.exec(sn))) out.push({ day: AR_WORD_NUMS_NORM.get(m[1]), month: AR_MONTHS_NORM.get(m[2]), start: m.index, end: m.index + m[0].length });
  return out;
}
// Bare-month mentions (fix 2026-11-25, Sports post 122114317233518080):
// Ronaldinho "لعب مع رافينا في سبتمبر الماضي" — WRONG. Ravenna–Forlì
// was Sunday 15 Nov 2026 (2-0, 45 min); September 2015 was his last
// match BEFORE the return. dateMentionsIn only sees day+month ("22
// نوفمبر"), so a BARE month was invisible to the pubDate check — and
// the prompt rule "mention only dates literally in the source" blessed
// the wrong month, since "September" IS literally in the source (the
// 2015 match). Rule, MARKER-CARRYING mentions only: "الماضي"/
// "الماضية" must equal the month before publication; "الجاري"/
// "الحالي" (and their feminine forms) must equal the publication
// month. Year-qualified ("سبتمبر 2015") is an explicit historical
// reference — exempt. "الشهر الماضي" with no name is already
// consistent — nothing to check. Missing/unparseable pubDate → pass
// (fail-open, like the existing date check). "منذ <month>" is exempt:
// it anchors a span starting in that month, not a point in it.
// NARROWED FROM THE FIRST DRAFT (25 Nov, before shipping): a bare
// month with NO marker is fail-open, NOT checked against the pub
// month — the no-marker reading is genuinely ambiguous and two live
// fixtures prove it: the PR #72 GOOD text "سحب الكاف اللقب في مارس"
// (March 2026, published 24 Nov 2026) and the Diallo post "المقررة
// في شهر مارس" (the March 2027 FIFA election, published 24 Nov 2026).
// Enforcing pub-month on unmarked months would re-pick both good
// posts. A writer that wants an unmarked bare month checked must add
// a marker, a year, or a day ("في مارس 2026", "في 15 مارس").
const normTemporalAr = (s) => String(s || "").replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي");
function bareMonthsIn(t) {
  // -> [{month, name, start, end, past}] for a month name with no day
  // number and no year nearby AND a temporal marker (الماضي/الجاري/
  // الحالي…). Hamza-normalised so "ابريل" matches "أبريل"; tashkeel
  // stripped. Day-qualified ("15 سبتمبر", "15 من سبتمبر") is
  // dateMentionsIn's territory — skipped here.
  // Digits are normalised too (normDigitsStr after normTemporalAr —
  // the same composition extractDraftMinutes uses): the day-qualified
  // skip and the year check below are ASCII-\\d, so an Indic-digit day
  // ("١٥ سبتمبر الجاري") used to escape the skip and be re-judged as
  // a bare month, and an Indic-digit year ("٢٠٢٦") escaped the
  // year-qualified exemption.
  const s = normDigitsStr(normTemporalAr(t));
  const names = Object.keys(AR_MONTHS).map((n) => normTemporalAr(n));
  const byName = new Map(names.map((n, i) => [n, AR_MONTHS[Object.keys(AR_MONTHS)[i]]]));
  const re = new RegExp(`(?<![\\p{L}])(${names.join("|")})(?![\\p{L}])`, "gu");
  const out = [];
  let m;
  while ((m = re.exec(s))) {
    const name = m[1], start = m.index, end = m.index + m[0].length;
    const before = s.slice(Math.max(0, start - 10), start);
    if (/\d{1,2}\s*(من\s+)?$/.test(before)) continue; // day-qualified (no space either: "15سبتمبر")
    if (/منذ\s*$/.test(before)) continue; // span start, not a point
    const after = s.slice(end, end + 20);
    if (/\b(19|20)\d{2}\b/.test(after)) continue; // year-qualified
    const marker = after.match(/الماضي|الماضية|الجاري|الجارية|الحالي|الحالية|المقبل|القادم/);
    if (!marker) continue; // no temporal marker — genuinely ambiguous (March 2026 strip / March 2027 election), fail open
    // w19-F04: the marker must attach to the month itself (adjacent, or
    // with only "من" between). "من العام/الموسم الماضي" qualifies العام/
    // الموسم, not the month — "في سبتمبر من العام الماضي" must not mark
    // September as past.
    if (!/^\s*(من\s+)?$/.test(after.slice(0, marker.index))) continue;
    if (/المقبل|القادم/.test(marker[0])) continue; // future month — fail open
    out.push({ month: byName.get(name), name, start, end, past: /الماضي|الماضية/.test(marker[0]) });
  }
  return out;
}
function checkBareMonths(headline, body, item) {
  const pub = Date.parse(item?.pubDate || "");
  if (Number.isNaN(pub)) return { ok: true };
  const d = new Date(pub);
  const cur = d.getUTCMonth() + 1, prev = cur === 1 ? 12 : cur - 1;
  const bad = [];
  for (const bm of bareMonthsIn((headline || "") + " " + (body || ""))) {
    if (bm.month !== (bm.past ? prev : cur)) bad.push(`bare-month:${bm.month}`);
  }
  return bad.length === 0 ? { ok: true } : { ok: false, bad: [...new Set(bad)] };
}
// 2026-11-28 (audit F2+F3) — EVENT-DATE guard. checkBareMonths and
// the date check in checkSlotFacts anchor every month to the
// ARTICLE's pubDate — so a November article recalling an October
// match ("في نوفمبر الجاري" for Como 4-1 Man Utd, 21 Oct 2026)
// passes every gate: the month is right for the article and wrong
// for the event. This guard anchors the draft's month to the EVENT
// date the SOURCE itself states: when a source sentence about the
// same event (same scoreline, or same teams + a result word) carries
// a date in a different month — or the same month but a different
// day, for a day+month draft claim — the draft's date is refused.
// A linked sentence only CONTRADICTS when none of its dates supports
// the draft month (a sentence may mention both the appointment month
// and the match month). Fail-open when the source states no date for
// the event: the feed snippet is all the worker ever sees, so an
// undated recall cannot be verified deterministically — the prompt
// now also forbids dating an event the source does not date. Pure —
// wired into checkWriterMeaning. Grade C (re-pick, never repair).
const EN_MONTHS = { january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8, september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12 };
// w19-F03: bare "may"/"march"/"mar" are often a modal/verb, not a month —
// only these preceding words (or sentence start) count as date context.
const EN_DATE_CTX = new Set(["in", "last", "this", "next", "early", "late", "mid", "of", "for", "since", "until", "by", "during", "before", "after", "from", "the", "per", "around", "between", "on", "at", "a", "an"]);
function enDatesIn(t) {
  // -> [{day|null, month}] for "21 October 2026", "October 21, 2026",
  // "21 Oct", and bare "October" (day null).
  const out = [];
  const names = Object.keys(EN_MONTHS).sort((a, b) => b.length - a.length).join("|");
  const s = String(t || "");
  let m;
  const re1 = new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s+(${names})\\b`, "gi");
  while ((m = re1.exec(s))) out.push({ day: +m[1], month: EN_MONTHS[m[2].toLowerCase()], start: m.index, end: m.index + m[0].length });
  const re2 = new RegExp(`\\b(${names})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "gi");
  while ((m = re2.exec(s))) {
    if (out.some((d) => d.start === m.index)) continue;
    out.push({ day: +m[2], month: EN_MONTHS[m[1].toLowerCase()], start: m.index, end: m.index + m[0].length });
  }
  const re3 = new RegExp(`\\b(${names})\\b`, "gi");
  while ((m = re3.exec(s))) {
    if (out.some((d) => m.index >= d.start && m.index < d.end)) continue;
    // w19-F03: bare "may"/"march"/"mar" as a modal/verb ("Saka may return",
    // "They march on") must not read as a month — require a date-like
    // context (EN_DATE_CTX) or sentence start. Dated forms ("21 May",
    // "May 21") are already caught by re1/re2 above.
    if (/^(may|march|mar)$/i.test(m[1])) {
      const before = s.slice(0, m.index).replace(/[^A-Za-z]+$/, "");
      const prevWord = (before.match(/[A-Za-z]+$/) || [""])[0].toLowerCase();
      if (prevWord && !EN_DATE_CTX.has(prevWord)) continue;
    }
    out.push({ day: null, month: EN_MONTHS[m[1].toLowerCase()], start: m.index, end: m.index + m[0].length });
  }
  return out;
}
function enNumericDatesIn(s) {
  // -> [{day, month}] for ISO "2026-10-21" and numeric "21/10/2026"
  // (DD/MM) or "11/28/2026" (MM/DD when the second group is 13-31).
  // enDatesIn reads month NAMES only, so an ISO or numeric source
  // date was invisible to checkEventDate — a wrong October date passed
  // a November draft (N1/N2). The dmy rule (N3): month is the second
  // group while it is 1-12 (DD/MM reading kept for the ambiguous
  // both-<=12 case); when the second group is 13-31 the date must be
  // MM/DD, so the month is the first group; anything else yields
  // nothing (no impossible month 28). Same rule is applied inline in
  // enDateClaim's dmy branch.
  const out = [];
  const str = String(s || "");
  let m;
  const iso = /(\d{4})-(\d{1,2})-(\d{1,2})/g;
  while ((m = iso.exec(str))) {
    const mo = +m[2], day = +m[3];
    if (mo >= 1 && mo <= 12 && day >= 1 && day <= 31) out.push({ day, month: mo, start: m.index, end: m.index + m[0].length });
  }
  const dmy = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g;
  while ((m = dmy.exec(str))) {
    const a = +m[1], b = +m[2];
    const mo = b >= 1 && b <= 12 ? b : (b >= 13 && b <= 31 && a >= 1 && a <= 12 ? a : null);
    if (mo === null) continue;
    const day = mo === b ? a : b;
    if (day < 1 || day > 31) continue;
    out.push({ day, month: mo, start: m.index, end: m.index + m[0].length });
  }
  return out;
}
const SRC_RESULT_WORD_RE = /\b(?:beat|beats|defeated|won|lost|win|victory|draw|drew|scored|goal)\b|فاز|خسر|تعادل|انتهت|انتهى|سجل|هدف|فوز|هزيمة/i;
function sourceSentenceLinks(sentence, draftClause, draftTeamIds) {
  // Same scoreline, or same teams + a result word. The result-word
  // requirement keeps appointment sentences ("appointed in June")
  // from linking to a match claim about the same club.
  const sPairs = scorePairsIn(sentence), dPairs = scorePairsIn(draftClause);
  for (const sp of sPairs) for (const dp of dPairs) {
    if ((sp.a === dp.a && sp.b === dp.b) || (sp.a === dp.b && sp.b === dp.a)) return true;
  }
  if (!SRC_RESULT_WORD_RE.test(sentence)) return false;
  for (const id of draftTeamIds || []) {
    const other = (draftTeamIds || []).find((x) => x !== id);
    if (sentenceMentionsTeam(sentence, id, other)) return true;
  }
  return false;
}
function checkEventDate(headline, body, item) {
  const src = cleanText(item?.title || "") + "\n" + slotSourceText(item || {});
  const text = (headline || "") + "\n" + (body || "");
  const clauses = text.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  const sentences = String(src || "").split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const cl of clauses) {
    const claims = [];
    for (const bm of bareMonthsIn(cl)) claims.push({ month: bm.month, day: null });
    for (const dm of dateMentionsIn(cl)) if (dm.month !== null) claims.push({ month: dm.month, day: dm.day });
    if (!claims.length) continue;
    const clTeams = arTeamPositions(cl).map((t) => t.id);
    for (const dc of claims) {
      // Aggregate dates across ALL linked sentences first, then decide
      // (w20-F05): the event may be dated in a different sentence from
      // the one that links first — failing on the first linked sentence
      // lost the November sentence when October came first. Fail only
      // when NO linked sentence supports the draft month; the bad
      // string lists distinct months seen (identical to before for a
      // single linked sentence).
      const sDates = [];
      for (const sent of sentences) {
        if (!sourceSentenceLinks(sent, cl, clTeams)) continue;
        sDates.push(
          ...enDatesIn(sent),
          ...enNumericDatesIn(sent),
          ...dateMentionsIn(sent).filter((d) => d.month !== null).map((d) => ({ day: d.day, month: d.month })),
          ...bareMonthsIn(sent).map((b) => ({ day: null, month: b.month })),
        );
      }
      if (!sDates.length) continue;
      if (!sDates.some((d) => d.month === dc.month)) return { ok: false, bad: [`event-date:${dc.month}vs${[...new Set(sDates.map((d) => d.month))].join(",")}`] };
      if (dc.day !== null) {
        const sameMonth = sDates.filter((d) => d.month === dc.month && d.day !== null);
        if (sameMonth.length && !sameMonth.some((d) => d.day === dc.day)) return { ok: false, bad: [`event-date:${dc.day}/${dc.month}vs${[...new Set(sameMonth.map((d) => d.day))].join(",")}/${dc.month}`] };
      }
    }
  }
  return { ok: true };
}
// 2026-11-29 (audit Pass C, N1) — BACKGROUND-FACT DATE guard.
// Strand Larsen post 122115205131518080 (28 Nov): "جاء ذلك بعد تشخيص
// إصابة والده أتل فيستر بمرض مميت في نوفمبر الجاري" — the diagnosis
// was in the SPRING (VG/Halden Arbeiderblad, Sep 2026); November is
// when the campaign + Guardian interview happened, not the diagnosis.
// Every gate passed it by design: checkBareMonths only checks the
// publication month; checkEventDate fails open on non-match stories
// (linking needs a scoreline or team names; this clause has neither);
// checkSlotFacts only sees day+month. There was NO per-fact date
// check for non-match background facts anywhere in the writer path.
// Convergent trio design (Opus 5.5 + Fable 5.2 + GPT-6.2 Astra,
// audit-passC-comparison.md): Fable's checkFactDate shape (blanket
// marker rule on BACKGROUND clauses) + GPT-6.2's enDateClaim
// relative-date resolution + Opus's closed-class discipline
// (fail-closed ONLY inside the BG class, fail-open elsewhere).
// Clause classification: BACKGROUND iff no team positions + no
// scoreline + (a BG connective OR a BG noun hit). News-event clauses
// keep today's checkBareMonths behaviour untouched, so the 4 correct
// November uses of 28 Nov survive. Noun table = UNION of the three
// models. Name skeleton: recall-only booster — it can only ADD a
// contradiction, it NEVER licenses a month (Fable: "never as the pass
// condition"). Seasons never license, only contradict.
// Verdicts: source dates the fact in the claimed month -> pass;
// different month/season -> fact_month_contradicted (hard fail, no
// repair retry); source dates nothing / "this year" only ->
// fact_month_unsupported -> REPAIR by deleting the month marker, the
// post ships stripped (stripFactDateUnsupported). Pure — wired into
// checkWriterMeaning right after checkEventDate, so the Sports ladder
// (first draft + repair), the News/Haya single-call path and breaking
// all get it.
const BG_FACT_NOUNS = [
  // Opus closed class
  { ar: ["تشخيص", "شخص"], en: ["diagnos", "terminal"] },
  { ar: ["مرض", "مصاب"], en: ["illness", "disease", "cancer"] },
  { ar: ["تعيين", "عين"], en: ["appoint", "named", "named as"] },
  { ar: ["إقالة", "استقالة"], en: ["sack", "dismiss", "fired", "resign"] },
  { ar: ["تولى تدريب"], en: ["took charge", "appoint"] },
  { ar: ["عملية جراحية", "جراحة", "خضع لجراحة", "عملية"], en: ["surgery", "operation", "operated"] },
  { ar: ["اعتزال", "تقاعد"], en: ["retir"] },
  { ar: ["تجديد عقد", "مدد عقده", "تمديد عقد", "عقد"], en: ["renew", "contract extension", "new contract", "contract"] },
  { ar: ["إيقاف", "عقوبة", "حكم قضائي"], en: ["ban", "suspend", "sentenc", "court"] },
  // GPT-6.2 12 keys (beyond Opus): award / transfer / injury / death / birth / marriage
  { ar: ["جائزة", "تكريم"], en: ["award", "honour", "honor", "won the"] },
  { ar: ["انتقال", "انضم"], en: ["transfer", "signed", "signing", "joined", "joins"] },
  { ar: ["إصابة"], en: ["injur"] },
  { ar: ["وفاة", "توفي", "رحل عن"], en: ["died", "death", "passed away"] },
  { ar: ["ولادة", "ولد"], en: ["born", "birth"] },
  { ar: ["زواج", "تزوج"], en: ["marri", "wedding"] },
];
const BG_CONNECTIVES = ["جاء ذلك بعد", "وكان قد", "كان قد", "سبق أن", "إثر", "بعدما كان", "في وقت سابق", "في أعقاب", "بعدما", "وذلك بعد", "منذ"];
const BG_NEWS_EVENT_NOUNS = ["مباراة", "هدف", "فوز", "فاز", "خسارة", "خسر", "هزيمة", "تعادل", "انتقال", "صفقة", "حملة", "مقابلة", "تصريح", "إعلان", "مؤتمر", "سجل", "أحرز", "تقدم"];
const SEASON_MONTHS = { spring: [3, 4, 5], summer: [6, 7, 8], autumn: [9, 10, 11], fall: [9, 10, 11], winter: [12, 1, 2] };
function enSeasonsIn(s) {
  // -> [{word, months}] for "in the spring" / "in spring" / "in early
  // spring" / "this fall" / "last winter". A bare verb ("fall to
  // defeat") must not read as a season, so a determiner (in the / in /
  // this / last, optionally followed by early/mid/late) is required.
  // Never a licence, only a contradiction (see checkFactDate).
  // "in fall" now reads as a season (accepted trade-off: the bare
  // "in" form is needed for "in spring", w20-F03/N4).
  const low = String(s || "").toLowerCase();
  const out = [];
  for (const [w, months] of Object.entries(SEASON_MONTHS)) {
    if (new RegExp(`\\b(?:in the|this|last|in)\\s+(?:early\\s+|mid\\s+|late\\s+)?${w}\\b`).test(low)) out.push({ word: w, months });
  }
  return out;
}
function enDateClaim(sent, pubDate) {
  // GPT-6.2's enDateClaim: wraps/extends enDatesIn (:2800, whose
  // signature is kept for checkEventDate) with numeric/ISO dates and
  // relative-date resolution against the SOURCE pubDate.
  // -> { kind, months:Set, contradictsYear } where kind is
  // "date" (explicit month/day or numeric/ISO) | "relative" ("last
  // month"/"this month"/"today"/"yesterday"/"last night"/"on Friday"/
  // "last Friday"/"this week")
  // | "season" | "year" ("this year"/"last year"/"in 2026": no month)
  // | "none". A year that differs from the pub year contradicts the
  // claim even when the month matches ("November 2025" is not "this
  // November").
  const s = String(sent || "");
  const months = new Set();
  for (const d of enDatesIn(s)) months.add(d.month);
  const iso = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (iso) months.add(+iso[2]);
  const dmy = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(s);
  if (dmy) {
    // N3: same rule as enNumericDatesIn — second group is the month
    // while 1-12; 13-31 means MM/DD (month = first group); otherwise
    // nothing, never an impossible month like 28.
    const a = +dmy[1], b = +dmy[2];
    if (b >= 1 && b <= 12) months.add(b);
    else if (b >= 13 && b <= 31 && a >= 1 && a <= 12) months.add(a);
  }
  const pubMs = Date.parse(pubDate || "");
  const pubYear = Number.isNaN(pubMs) ? null : new Date(pubMs).getUTCFullYear();
  const yearM = /\b(?:19|20)\d{2}\b/.exec(s);
  if (months.size) {
    // w20-F01: bind the year to the month it qualifies — only a year
    // adjacent to a month name (or part of an ISO/numeric date)
    // contradicts. A stray year elsewhere in the sentence (title year,
    // founding year, "two years after the 2025 title") must not veto a
    // correctly-dated month; which year appears first is not evidence.
    if (yearM && pubYear !== null) {
      const monthNames = Object.keys(EN_MONTHS).sort((a, b) => b.length - a.length).join("|");
      const spans = [];
      for (const mm of s.matchAll(new RegExp(`\\b(${monthNames})\\b`, "gi"))) spans.push([mm.index, mm.index + mm[0].length]);
      const isoM = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
      if (isoM) spans.push([isoM.index, isoM.index + isoM[0].length]);
      const dmyM = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/.exec(s);
      if (dmyM) spans.push([dmyM.index, dmyM.index + dmyM[0].length]);
      let boundContradicts = false;
      for (const ym of s.matchAll(/\b(?:19|20)\d{2}\b/g)) {
        if (+ym[0] === pubYear) continue;
        const ys = ym.index, ye = ym.index + ym[0].length;
        if (spans.some(([a, b]) => Math.max(a - ye, ys - b, 0) <= 20)) { boundContradicts = true; break; }
      }
      if (boundContradicts) return { kind: "date", months: new Set(), contradictsYear: true };
    }
    return { kind: "date", months, contradictsYear: false };
  }
  const low = s.toLowerCase();
  if (!Number.isNaN(pubMs)) {
    const pub = new Date(pubMs);
    const pubMonth = pub.getUTCMonth() + 1;
    if (/\bthis month\b/.test(low)) months.add(pubMonth);
    if (/\blast month\b/.test(low)) months.add(pubMonth === 1 ? 12 : pubMonth - 1);
    if (/\btoday\b/.test(low)) months.add(pubMonth);
    if (/\byesterday\b/.test(low)) months.add(new Date(pubMs - 86400000).getUTCMonth() + 1);
    if (/\blast night\b/.test(low)) months.add(new Date(pubMs - 86400000).getUTCMonth() + 1);
    if (/\bthis week\b/.test(low)) months.add(pubMonth);
    const wdM = /\bon (sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(low);
    if (wdM) {
      const wd = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 }[wdM[1]];
      const back = (pub.getUTCDay() - wd + 7) % 7;
      months.add(new Date(pubMs - back * 86400000).getUTCMonth() + 1);
    }
    // N6: "last Friday" — the most recent such weekday strictly before
    // the pub day (back is never 0: same-weekday means 7 days back).
    const lastWdM = /\blast (sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(low);
    if (lastWdM) {
      const wd = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 }[lastWdM[1]];
      const back = ((pub.getUTCDay() - wd + 7) % 7) || 7;
      months.add(new Date(pubMs - back * 86400000).getUTCMonth() + 1);
    }
    if (months.size) return { kind: "relative", months, contradictsYear: false };
    if (/\bearlier this year\b/.test(low)) {
      const range = new Set();
      for (let i = 1; i < pubMonth; i++) range.add(i);
      return { kind: "season", months: range, contradictsYear: false };
    }
  }
  const seasons = enSeasonsIn(s);
  if (seasons.length) {
    const all = new Set();
    for (const sn of seasons) for (const mm of sn.months) all.add(mm);
    return { kind: "season", months: all, contradictsYear: false };
  }
  if (/\bthis year\b|\blast year\b|\bin (?:19|20)\d{2}\b/.test(low)) return { kind: "year", months: new Set(), contradictsYear: false };
  return { kind: "none", months: new Set(), contradictsYear: false };
}
// w20-F02: bare "شخص" is "a person", not a diagnosis, in a reporting
// slot — preceded by a reporting verb ("قال شخص مقرب…") or followed by
// one / an epithet ("شخص قال…", "شخص مقرب…", "شخص ما…"). A diagnosis is
// "تشخيص" / "شُخّص بـ…" (verb + بـ/disease), never a bare person noun
// there. Words below are in normTemporalAr form (hamza أ→ا).
const PERSON_REPORT_VERBS = new Set(["قال", "يقول", "اكد", "يؤكد", "اشار", "يشير", "اوضح", "يوضح", "ذكر", "يذكر", "اضاف", "يضيف", "صرح", "يصرح", "تحدث", "يتحدث"]);
const PERSON_AFTER_WORDS = new Set(["قال", "يقول", "اكد", "يؤكد", "اشار", "يشير", "اوضح", "يوضح", "ذكر", "يذكر", "مقرب", "مطلع", "ما"]);
function isPersonNounUse(norm, idx) {
  const before = norm.slice(0, idx).replace(/[^\u0621-\u064A]+$/, "");
  const prevWord = (before.match(/[\u0621-\u064A]+$/) || [""])[0];
  if (PERSON_REPORT_VERBS.has(prevWord)) return true;
  const after = norm.slice(idx + 4).replace(/^[^\u0621-\u064A]+/, "");
  const nextWord = (after.match(/^[\u0621-\u064A]+/) || [""])[0];
  return PERSON_AFTER_WORDS.has(nextWord);
}
function bgNounsIn(clause) {
  // -> BG_FACT_NOUNS entries whose AR key occurs in the clause
  // (tashkeel/hamza-normalised). Substring guards: bare "شخص" must
  // not be "شخصي" (personal) / "شخصية" (personality) / "شخصيات"
  // (personalities) / "شخصين" / "شخصان" (two people); bare "عقد" must not be
  // "معقد" (complicated) / "تعقد" (is held) / "انعقد" (convened) /
  // "يعقد" / "سيعقد" (holds / will hold a meeting) / "عقدة" (knot,
  // complication); bare "عين" must not be "عينه" (his eye) / "العين"
  // (the eye, Al Ain) / "عينين" / "عينان" / "عينيه" / "عيناه" / "عيناي" (two
  // eyes). What these guards CANNOT tell apart (left to the trio):
  // bare "شخص" = a person vs diagnosed "شُخّص", and clause-initial
  // "عقد" = held (a meeting) vs a contract — both need syntax.
  // w20-F02: …except the two cases below, which narrow string guards
  // DO tell apart — a reporting-slot "شخص" (isPersonNounUse) and a
  // clause-initial "عقد … اجتماعا/جلسة/مؤتمر/لقاء" verb slot.
  const norm = normTemporalAr(clause);
  const out = [];
  for (const n of BG_FACT_NOUNS) {
    let hit = false;
    for (const key of n.ar) {
      const k = normTemporalAr(key);
      let idx = norm.indexOf(k);
      while (idx !== -1) {
        if (k === "شخص" && (norm.slice(idx, idx + 5).startsWith("شخصي") || norm.slice(idx, idx + 5) === "شخصان")) { idx = norm.indexOf(k, idx + 1); continue; }
        if (k === "شخص" && isPersonNounUse(norm, idx)) { idx = norm.indexOf(k, idx + 1); continue; }
        if (k === "عقد" && idx === 0 && /^\s*(?:\S+\s+)?(اجتماع|جلسة|مؤتمر|لقاء)/.test(norm.slice(idx + 3))) { idx = norm.indexOf(k, idx + 1); continue; }
        if (k === "عقد" && ((idx > 0 && "متني".includes(norm[idx - 1])) || norm[idx + 3] === "ة")) { idx = norm.indexOf(k, idx + 1); continue; }
        if (k === "عين" && (norm.slice(idx, idx + 4) === "عينه" || ["عينين", "عينان", "عينيه", "عيناه", "عيناي"].includes(norm.slice(idx, idx + 5)) || norm.slice(Math.max(0, idx - 2), idx) === "ال")) { idx = norm.indexOf(k, idx + 1); continue; }
        hit = true;
        break;
      }
      if (hit) break;
    }
    if (hit && !out.includes(n)) out.push(n);
  }
  return out;
}
function clauseKindAr(clause) {
  // BACKGROUND iff no team positions + no scoreline + (a BG
  // connective OR a BG noun hit); else NEWS_EVENT. The news-event
  // noun veto (Fable's NEWS_EVENT_NOUNS) keeps goal/match/report
  // clauses out of the BG class even when they carry a connective
  // ("بعدما سجل هدفين…") — a match clause is dated by the article,
  // not by the background-fact rule.
  if (arTeamPositions(clause).length) return "NEWS_EVENT";
  if (scorePairsIn(clause).length) return "NEWS_EVENT";
  if (/(مقابل|لمثلهما|دون رد)/.test(clause)) return "NEWS_EVENT";
  const norm = normTemporalAr(clause);
  if (BG_NEWS_EVENT_NOUNS.some((w) => norm.includes(normTemporalAr(w)))) return "NEWS_EVENT";
  if (BG_CONNECTIVES.some((c) => norm.includes(normTemporalAr(c)))) return "BACKGROUND";
  if (bgNounsIn(clause).length) return "BACKGROUND";
  return "NEWS_EVENT";
}
function factDatePhrase(clause, bm) {
  // The exact draft phrase to delete for a bare-month hit, e.g.
  // "في نوفمبر الجاري" (bm.name is the normalised month name, so
  // match it hamza-tolerantly in the original clause). Null when the
  // phrase cannot be located — the caller then refuses to strip.
  const esc = bm.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[أإآا]/g, "[أإآا]").replace(/ى/g, "[ىي]");
  const m = clause.match(new RegExp(`(في\\s+)?${esc}(?:\\s+\\S+){0,4}?\\s+(الماضية|الماضي|الجارية|الجاري|الحالية|الحالي|المقبل|القادم)`));
  return m ? m[0] : null;
}
function factDateMarkersIn(clause, curMonth, prevMonth) {
  // -> [{month, past, phrase}] for every bare-month marker in the
  // clause: bareMonthsIn's marker-carrying months plus "في الشهر
  // الجاري/الماضي" (no month name; month = pub / prev month).
  const out = [];
  const seen = new Set();
  for (const bm of bareMonthsIn(clause)) {
    const key = bm.month + ":" + bm.start;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ month: bm.month, past: bm.past, phrase: factDatePhrase(clause, bm) });
  }
  const m = clause.match(/(?:(?:في|خلال)\s+)?الشهر\s+(الجارية|الجاري|الحالية|الحالي|الماضية|الماضي)/);
  if (m) {
    const past = /الماضي|الماضية/.test(m[1]);
    const month = past ? prevMonth : curMonth;
    if (month) out.push({ month, past, phrase: m[0] });
  }
  // "هذا الشهر" (this month, with في/خلال or bare) is the same
  // current-month marker — but NOT "مثل هذا الشهر" (the same month
  // in another year), which is a different-year claim, not this month.
  const m2 = clause.match(/(?:في|خلال)\s+هذا\s+الشهر|هذا\s+الشهر/);
  if (m2 && curMonth && !/مثل\s*$/.test(clause.slice(0, m2.index))) {
    out.push({ month: curMonth, past: false, phrase: m2[0] });
  }
  return out;
}
const NAME_LINK_STOP = new Set(["جاء", "ذلك", "بعد", "كان", "قد", "والد", "والده", "في", "من", "إلى", "على", "مع", "عن", "أن", "إن", "هو", "هي", "تم", "يتم", "هذا", "هذه", "التي", "الذي", "كما", "بين", "قبل", "عند", "لدى", "دون", "غير", "كل", "أي"]);
function nameSkeletonLinks(clause, sent) {
  // GPT-6.2's name skeleton (reusing arNameSkeleton/latinNameSkeleton
  // + skelTokenMatch): >=2 matching consonant tokens, or one exact
  // skeleton match of length >=5. Recall-only booster: the caller
  // lets it ADD a contradiction, never a licence. Two guards against
  // spurious links: month names are excluded on both sides (the
  // month word itself skeleton-matches, "نوفمبر" == "November", which
  // would link every dated sentence), and skeletons shorter than 3
  // ("tl" for أتل/Atle, "mt", "bd") are dropped — short function
  // words collide across languages ("والده" == "would" == "wld").
  const monthSkels = new Set(
    [...Object.keys(AR_MONTHS).map((k) => arNameSkeleton(k)[0] || ""),
     ...Object.keys(EN_MONTHS).map((k) => latinNameSkeleton(k)[0] || "")].filter(Boolean));
  const arToks = [...String(clause || "").matchAll(/[\u0621-\u064A\u066E-\u06D3]{3,}/gu)].map((x) => x[0])
    .filter((t) => {
      const n = normTemporalAr(t);
      if (NAME_LINK_STOP.has(n)) return false;
      if (BG_FACT_NOUNS.some((e) => e.ar.some((k) => n.includes(normTemporalAr(k)) || normTemporalAr(k).includes(n)))) return false;
      return true;
    });
  const enToks = [...String(sent || "").matchAll(/[A-Za-z]{3,}/g)].map((x) => x[0]);
  if (!arToks.length || !enToks.length) return false;
  const arSkels = arToks.map((t) => (arNameSkeleton(t)[0] || "")).filter((s) => s.length >= 3 && !monthSkels.has(s));
  const enSkels = enToks.map((t) => (latinNameSkeleton(t)[0] || "")).filter((s) => s.length >= 3 && !monthSkels.has(s));
  if (!arSkels.length || !enSkels.length) return false;
  const usedEn = new Set();
  let matches = 0;
  for (const a of arSkels) {
    for (let j = 0; j < enSkels.length; j++) {
      if (usedEn.has(j)) continue;
      if (skelTokenMatch(a, enSkels[j])) {
        if (a.length >= 5) return true;
        matches++;
        usedEn.add(j);
        break;
      }
    }
  }
  return matches >= 2;
}
const FACT_DATE_COUNTERS = { fail: 0, repaired: 0 };
// False-positive tokens for the BG-noun EN stems: a word-boundary
// match alone is not enough for these — "bank" starts with the "ban"
// stem, "borne" with "born", "renewable" with "renew", "courted" /
// "courtyard" with "court".
const BG_EN_FALSE_POSITIVES = new Set([
  "bank", "banks", "banking", "band", "bands", "banner", "banners",
  "banquet", "banquets", "renewable", "renewables", "borne",
  "courted", "courtyard", "courtyards", "courting",
]);
function bgEnWordHit(sLow, w) {
  // Word-boundary start keeps the stems (diagnos/retir/injur/sentenc/
  // ban/renew/born/court/...) matching their inflections, while
  // "urban" / "unsigned" / "unnamed" / "reborn" / "disappointed" never
  // match (no boundary before the stem). A matched token that is a
  // known false positive (bank, renewable, borne, courted, ...) is
  // rejected. Multi-word phrases ("contract extension", "named as")
  // use the same boundary test.
  const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`\\b${esc}`).exec(sLow);
  if (!m) return false;
  let end = m.index + w.length;
  while (end < sLow.length && /[a-z]/.test(sLow[end])) end++;
  return !BG_EN_FALSE_POSITIVES.has(sLow.slice(m.index, end));
}
function checkFactDate(headline, body, item) {
  // -> { ok:true } or { ok:false, why:"fact_month_contradicted" |
  // "fact_month_unsupported", bad:[...], spans:[{part, month, phrase, clause}] }.
  // Fail-fast on the first contradicted marker (hard fail); collects
  // ALL unsupported markers so one strip pass removes them all.
  const src = cleanText(item?.title || "") + "\n" + slotSourceText(item || {});
  const sentences = String(src || "").split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
  const pubMs = Date.parse(item?.pubDate || "");
  const cur = Number.isNaN(pubMs) ? null : new Date(pubMs).getUTCMonth() + 1;
  const prev = cur === null ? null : cur === 1 ? 12 : cur - 1;
  const unsupported = [];
  for (const part of [{ name: "headline", text: headline || "" }, { name: "body", text: body || "" }]) {
    const clauses = String(part.text || "").split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
    for (const cl of clauses) {
      for (const mk of factDateMarkersIn(cl, cur, prev)) {
        if (clauseKindAr(cl) !== "BACKGROUND") continue;
        const nouns = bgNounsIn(cl);
        let licensed = false, contradicted = false;
        for (const s of sentences) {
          const nounLinked = nouns.some((n) => n.en.some((w) => bgEnWordHit(s.toLowerCase(), w)));
          const nameLinked = !nounLinked && nameSkeletonLinks(cl, s);
          if (!nounLinked && !nameLinked) continue;
          const claim = enDateClaim(s, item?.pubDate || "");
          if (claim.contradictsYear) { contradicted = true; continue; }
          if (!claim.months.size) continue;
          if (claim.kind === "date" || claim.kind === "relative") {
            if (claim.months.has(mk.month)) { if (nounLinked) licensed = true; }
            else contradicted = true;
          } else if (claim.kind === "season") {
            if (!claim.months.has(mk.month)) contradicted = true;
            // season containing the month: neither licence nor
            // contradiction — seasons never license, only contradict.
          }
          if (licensed) break;
        }
        if (licensed) continue;
        if (contradicted) {
          FACT_DATE_COUNTERS.fail++;
          return { ok: false, why: "fact_month_contradicted", bad: [`fact_month_contradicted:${mk.month}`], spans: [] };
        }
        unsupported.push({ part: part.name, month: mk.month, phrase: mk.phrase, clause: cl });
      }
    }
  }
  if (unsupported.length) {
    FACT_DATE_COUNTERS.fail++;
    return { ok: false, why: "fact_month_unsupported", bad: [`fact_month_unsupported:${[...new Set(unsupported.map((u) => u.month))].join(",")}`], spans: unsupported };
  }
  return { ok: true };
}
function stripFactDateMarkers(headline, body, spans) {
  // Deletes each span's exact phrase and tidies the leftover space /
  // space-before-punctuation. The phrase is removed inside its own
  // CLAUSE (spans carry it) — a plain first-occurrence replace would
  // strip the wrong one when the same phrase occurs twice, e.g. a
  // November news clause plus a November background clause in one
  // body. Falls back to a first occurrence in the span's part, then
  // the other part. Returns null when any phrase cannot be located —
  // never half-strip.
  let h = headline || "", b = body || "";
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const sp of spans || []) {
    if (!sp.phrase) return null;
    const re = new RegExp(esc(sp.phrase));
    let done = false;
    for (const part of [sp.part, sp.part === "headline" ? "body" : "headline"]) {
      let target = part === "headline" ? h : b;
      if (sp.clause) {
        const ci = target.indexOf(sp.clause);
        if (ci !== -1) {
          const clText = target.slice(ci, ci + sp.clause.length);
          if (re.test(clText)) {
            target = target.slice(0, ci) + clText.replace(re, "") + target.slice(ci + sp.clause.length);
            if (part === "headline") h = target; else b = target;
            done = true;
            break;
          }
        }
      }
      if (re.test(target)) {
        target = target.replace(re, "");
        if (part === "headline") h = target; else b = target;
        done = true;
        break;
      }
    }
    if (!done) return null;
  }
  const tidy = (s) => String(s || "").replace(/ {2,}/g, " ").replace(/\s+([.!؟،؛])/g, "$1").replace(/^\s+|\s+$/g, "");
  return { headline: tidy(h), body: tidy(b) };
}
function stripFactDateUnsupported(headline, body, item) {
  // Deterministic repair for fact_month_unsupported: delete the
  // offending month-marker phrases and re-run the gate; returns the
  // stripped { headline, body } or null when the failure is a
  // contradiction, the phrase cannot be located, or the re-run still
  // fails. The caller logs fact_date_stripped and ships the post.
  const fd = checkFactDate(headline, body, item);
  if (fd.ok || fd.why !== "fact_month_unsupported") return null;
  const stripped = stripFactDateMarkers(headline, body, fd.spans || []);
  if (!stripped) return null;
  if (!checkFactDate(stripped.headline, stripped.body, item).ok) return null;
  FACT_DATE_COUNTERS.repaired++;
  return stripped;
}
// 2026-11-28 (audit F2) — TRANSFER-WINDOW guard. A November article
// about a SUMMER 2027 move ("Arsenal identify Paz as a priority
// target for the 2027 summer transfer window") is summarised as a
// November move ("يسعى أرسنال للتعاقد معه في نوفمبر الجاري") and
// checkBareMonths blesses it — November is the pub month. Refuse a
// draft that attaches a current-month marker to a transfer claim
// when the source states a future window (summer 2027 / next summer
// / finishes the season at Como / no January move). Fail-open when
// the source states no window. Whole-source match: the snippet is
// one story, and a false refuse costs one re-pick, not a bad post.
// Pure — wired into checkWriterMeaning. Grade C (re-pick, never
// repair).
// Bare "ضم" matched inside "تضم"/"يضم" ("the squad list includes"),
// refusing non-transfer drafts. The ضم alternative now requires the
// ض not to be preceded by ت/ي/م, so تضم/يضم/ستضم and مضموم
// ("included in the squad") no longer trigger while انضم (joined)
// and standalone ضم / "يرغب في ضم" still do.
const AR_TRANSFER_RE = /التعاقد|يتعاقد|يسعى للتعاقد|يريد التعاقد|(?<![تيم])ضم|انتقال|ينتقل|صفقة|التوقيع|يرغب في ضم|التعاقد مع/;
const TRANSFER_WINDOW_SRC = [
  { label: "summer-2027", re: /summer\s+(?:of\s+)?2027|2027\s+summer|next summer|صيف\s*2027|الصيف المقبل/i },
  { label: "stays-this-season", re: /finish(?:es|ing)? the season at|going to finish the season|will stay at|staying at|ينهي الموسم|سيبقى حتى نهاية الموسم|البقاء حتى نهاية الموسم/i },
  { label: "no-january", re: /forget about .* for the january (transfer )?window|not.*january (transfer )?window|لن ينتقل في يناير/i },
];
function checkTransferWindow(headline, body, item) {
  const text = (headline || "") + "\n" + (body || "");
  if (!AR_TRANSFER_RE.test(text)) return { ok: true };
  const hasCurrentMonth = bareMonthsIn(text).some((b) => !b.past) || /هذا الشهر|الشهر الجاري|الشهر الحالي/.test(text);
  if (!hasCurrentMonth) return { ok: true };
  const src = cleanText(item?.title || "") + "\n" + slotSourceText(item || {});
  for (const w of TRANSFER_WINDOW_SRC) {
    if (w.re.test(src)) return { ok: false, bad: [`transfer-window:${w.label}`] };
  }
  return { ok: true };
}
// 2026-11-23 (sports audit, item 2): deterministic Arabic-typo guard.
// Two mechanisms produce these corruptions in LLM Arabic output:
//  (a) BPE token-boundary gluing — frequency-driven subword merges ignore
//      morpheme boundaries in Arabic (ACL 2026 "Orthographic Structure
//      Matters", MorphBPE), so the model can emit a token merging the tail
//      of one word with the head of the next ("منافسه" + "ق" -> "منافسهق").
//  (b) Dialectal spelling leak — training data in dialect writes قائد as
//      "قايد" (Egyptian/Gulf), which is not MSA.
// The guard is deliberately narrow (whole-word deny-list + two structural
// patterns with no valid MSA counter-example) so a false positive can only
// cost a re-pick, never a good post. "شاهق" is valid, so the هق rule has a
// length floor of 5 letters; the triple-letter rule also catches emphatic
// elongation ("مبروووك"), which has no place in a news post anyway.
// Written as a char loop (no \u regex escapes — they do not survive the
// edit channel intact for combining marks). Keep in sync with the
// goalbot's hasArabicTypo (same list + rules, same attested words).
const AR_TYPO_DENY = new Set(["منافسهق", "قايد", "العباراة"]); // attested corruptions (audit 23 Nov); "العباراة" as TEXT is a genuine misspelling of "المباراة" (the Le Mans case was an image-OCR false positive, not text)
function checkArabicTypos(text) { // -> [offending words] — deny-list (+ ال/و/ف/ب/ل/ك prefixes stripped) + structural patterns
  const words = [];
  let cur = "";
  for (const ch of String(text || "")) {
    const c = ch.codePointAt(0);
    if (c >= 0x064B && c <= 0x0652) continue; // tashkeel: ignore for matching
    if (c >= 0x0600 && c <= 0x06FF) cur += ch;
    else { if (cur) { words.push(cur); cur = ""; } }
  }
  if (cur) words.push(cur);
  const out = [];
  for (const w of words) {
    let base = w;
    for (;;) {
      if (base.startsWith("ال")) base = base.slice(2);
      else if (base[0] && "وفبلك".includes(base[0])) base = base.slice(1);
      else break;
      if (!base) break;
    }
    if (AR_TYPO_DENY.has(w) || AR_TYPO_DENY.has(base)) { if (!out.includes(w)) out.push(w); continue; }
    if (w.length >= 5 && w.endsWith("هق")) { if (!out.includes(w)) out.push(w); continue; } // glued stray ق after the ه suffix ("منافسهق"); "شاهق" (4 letters, valid) is excluded by the length floor
    let triple = false;
    for (let i = 2; i < w.length; i++) if (w[i] === w[i - 1] && w[i] === w[i - 2]) { triple = true; break; }
    if (triple && !out.includes(w)) out.push(w); // 3+ identical letters in a row — no valid MSA word has them
  }
  return out;
}
function checkSlotFacts(headline, body, item) {
  const out = normDigitsStr((headline || "") + " " + (body || ""));
  const src = normDigitsStr(cleanText(item.title || "") + "\n" + slotSourceText(item));
  const srcNums = allNumsIn(src);
  const srcPairs = new Set(scorePairsIn(src).map((p) => p.a + "-" + p.b));
  const bad = [];
  for (const w of checkArabicTypos(out)) bad.push("typo:" + w); // 2026-11-23 (item 2): a typo is a fact fail — Grade C (re-pick, never repair) on Sports, skip on News/Haya
  const dup = checkDuplicatedWords(headline, body); // 2026-11-27 (audit E6, post [39]): "نادي النادي" — the paraphrase's own slip, source text clean; a duplicated word is a fact fail, same grade as a typo
  if (!dup.ok) bad.push(...dup.bad);
  const pd = checkPointsDeduction(headline, body, item); // 2026-11-25 (post 122114119707518080): "خصم نقطتين" for a 3-point deduction — the dual form escapes the number-word check and numbers <= 2 are exempt
  if (!pd.ok) bad.push(...pd.bad);
  const tt = checkTechnicalTermGrounding(headline, body, item); // 2026-11-25 (post 122114354751518080): "نصف طائرة" for a full volley — narrow grounding check, same pattern as AR_TYPO_DENY
  if (!tt.ok) bad.push(...tt.bad);
  const bp = checkBodyPartGrounding(headline, body, item); // 2026-11-28 (audit F8, post 122114868171518080): "إصابة في الفخذ" — every live source says only "muscle injury in his right leg"; a specific body part the source never names is invented specificity
  if (!bp.ok) bad.push(...bp.bad);
  const mm = checkMatchMinute(headline, body, item); // 2026-11-28 (audit F4, post 122115029925518080): "بعد 15 دقيقة" for a match ended in the 14th minute — the bare number check passed it because the source also contains "Round 15"; a minute claim must be grounded in a MINUTE context, not just any number in the source
  if (!mm.ok) bad.push(...mm.bad);
  const pairs = scorePairsIn(out);
  const dates = dateMentionsIn(out);
  const covered = [...pairs, ...dates].map((x) => [x.start, x.end]);
  const inside = (i) => covered.some(([a, b]) => i >= a && i < b);
  for (const p of pairs) {
    if (!srcPairs.has(p.a + "-" + p.b)) bad.push(`score:${p.a}-${p.b}`);
  }
  for (const m of out.matchAll(/\d+/g)) {
    const n = +m[0];
    if (n <= 2) continue;
    if (n >= 1900 && n <= 2099) continue; // year
    if (inside(m.index)) continue; // inside a checked pair/date
    if (!srcNums.has(n)) bad.push(String(n));
  }
  for (const w of wordNumsIn(out)) {
    if (w.n <= 2) continue;
    if (inside(w.i)) continue; // ordinal inside a checked date mention
    if (!srcNums.has(w.n)) bad.push("word:" + w.n);
  }
  const pub = Date.parse(item.pubDate || "");
  if (!Number.isNaN(pub)) {
    const d0 = new Date(pub), d1 = new Date(pub - 86400000);
    const allowed = [
      { day: d0.getUTCDate(), month: d0.getUTCMonth() + 1 },
      { day: d1.getUTCDate(), month: d1.getUTCMonth() + 1 },
    ];
    for (const dm of dates) {
      const ok = dm.month === null
        ? allowed.some((a) => a.day === dm.day)
        : allowed.some((a) => a.day === dm.day && a.month === dm.month);
      if (!ok) bad.push(`date:${dm.day}${dm.month ? "/" + dm.month : ""}`);
    }
  }
  const bm = checkBareMonths(headline, body, item); // 2026-11-25 (post 122114317233518080): bare "سبتمبر الماضي" — invisible to the day+month check above
  if (!bm.ok) bad.push(...bm.bad);
  return bad.length === 0 ? { ok: true } : { ok: false, bad };
}

// Points-deduction number (fix 2026-11-25, Sports post
// 122114119707518080): Crystal Palace Women were docked THREE
// points; the post said "خصم نقطتين" (two). checkSlotFacts never
// saw it: "نقطتين" is a dual noun, not a number word, and bare
// numbers <= 2 are exempt as too generic. Extract the deduction
// number on both sides — Arabic digit / word / dual on the output,
// English digit / word (or Arabic, for Arabic sources) on the
// source — and fail when both are present and differ. When the
// source itself states the wrong number this check passes: the fault
// is then the source, not the writer (feed curation — documented
// residual; no surviving log of the 15:35 pick records which outlet
// the item came from).
function extractArDeductionNumber(text) {
  const t = normDigitsStr(text || "");
  const m = t.match(/(خصم|حسم|حسمت|خصمت)\s+([^\s]+)\s+(نقطة|نقاط)/);
  if (m) {
    if (/^\d+$/.test(m[2])) return +m[2];
    const w = stripArPrefix(m[2]);
    if (AR_WORD_NUMS[w] !== undefined) return AR_WORD_NUMS[w];
    return null;
  }
  const d = t.match(/(خصم|حسم|حسمت|خصمت)\s+(?:ال)?(نقطتين|نقطة)/);
  if (d) return d[2] === "نقطتين" ? 2 : 1;
  return null;
}
function extractEnDeductionNumber(text) {
  const s = String(text || "").toLowerCase();
  const numOf = (m) => (/^\d+$/.test(m[1]) ? +m[1] : EN_WORD_NUMS[m[1]]);
  // Anchored deduction phrases FIRST: a bare "N points" mention (e.g. a
  // standings gap) must never win over the actual deduction number.
  let m = s.match(/deduction of\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s*points?/);
  if (m) return numOf(m);
  m = s.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+)[ -]points?\s+deduction\b/);
  if (m) return numOf(m);
  m = s.match(/\bdocked\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s*points?\b/);
  if (m) return numOf(m);
  m = s.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s*points?\s+deducted\b/);
  if (m) return numOf(m);
  m = s.match(/\bdeducted\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s*points?\b/);
  if (m) return numOf(m);
  m = s.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten)[ -]points?\b/);
  if (m) return EN_WORD_NUMS[m[1]];
  m = s.match(/\b(\d+)\s*points?\b/);
  if (m) return +m[1];
  return null;
}
function checkPointsDeduction(headline, body, item) {
  const out = extractArDeductionNumber((headline || "") + " " + (body || ""));
  if (out === null) return { ok: true };
  const srcText = cleanText(item?.title || "") + " " + slotSourceText(item || {});
  const src = extractEnDeductionNumber(srcText) ?? extractArDeductionNumber(srcText);
  if (src === null) return { ok: true }; // source states no number — nothing to compare
  return out === src ? { ok: true } : { ok: false, bad: [`points:${out}!=${src}`] };
}

// 2026-11-23 (Sports posts 122113745997518080 + 122113770801518080) —
// two LLM-text defects the Arabic gate and the fact check cannot see,
// because both are about WORDS, not numbers:
//   (1) GENDER: the LLM wrote a masculine headline ("درو سبنس قائد
//       توتنهام يلهم الفريق") about a WOMAN — Tottenham women's
//       captain Drew Spence — while the body correctly used feminine
//       forms ("قائدة ... قادت ... فريقها"). The headline contradicted
//       the body and misgendered her.
//   (2) NAME: the LLM transliterated Lamine Yamal as "لامين جمال"
//       (Jamal — a different person). The project's canonical form is
//       "لامين يامال" (goalbot NICK + TAGS_SEED: "Lamine Yamal").
// Both are fixed post-generation, deterministically, before the text
// is accepted. The LLM is never trusted with either again: names are
// canonicalized by exact rewrite, gender is a gate (Grade C, re-pick
// — the repair prompt preserves wording literally, so it would keep
// a gender error, exactly like an invented number).

// Canonical Arabic names: [wrong form the LLM emits, correct form].
// FULL-NAME match only, with Arabic-letter boundaries on both sides.
// Bare "جمال" is a valid name on its own (Jamal Musiala = "جمال
// موسيالا", Djamel = "جمال") and is NEVER rewritten — only the full
// "لامين جمال" is. Extend this list when a new wrong-name case is
// proven; never add a variant spelling (فيرتز/ويرتز are both fine).
const AR_NAME_FIXES = [
  ["لامين جمال", "لامين يامال"], // PROVEN 2026-11-23, post 122113770801518080
  ["رينيه سليغرز", "رينيه سليغرس"], // PROVEN 2026-11-28 (audit F6), posts 122114996007518080 (15:35Z, "سليغرز") + 122115024633518080 (19:05Z, "سليغرس"): the same person spelled two ways on the same day. Slegers ends in "s", so "سليغرس" (س) is faithful and "سليغرز" (ز) is wrong. Full name first: canonicalizeArNames walks the list in order, so the full-name pair fires before the bare-surname pair below.
  ["سليغرز", "سليغرس"], // bare surname, same defect — a draft may name her by surname only.
  ["محكمة التحقيق الرياضية", "محكمة التحكيم الرياضية"], // PROVEN 2026-11-24, post 122113760433518080 (AFCON 2025 / CAS): the model wrote "التحقيق" (investigation) for the Court of Arbitration for Sport — the court is "التحكيم" (arbitration). Full-phrase match only; bare "التحقيق" elsewhere is untouched.
];

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Near-miss club-name correction (fix 2026-11-25, Sports post
// 122114156865518080): the LLM wrote "بورسيا دورتموند" (missing و)
// twice. A multi-word canonical club name is corrected only when
// EXACTLY ONE of its words is at edit distance 1 from the text's
// word and every other word matches exactly, in order — the exact
// sibling word is the anchor, so a correction can never fire on an
// unrelated real word. It is also skipped when two different
// canonical names match the same window (ambiguous). Single-word
// club names have no anchor and are left alone (documented limit:
// "ليفربول" misspelled with no sibling word is not corrected).
// Attached prefixes (ال، و/ف/ب/ل/ك) are stripped for matching and
// preserved in the replacement. Canonical names come from the
// worker's own MATCH_TEAMS_EN Arabic side (440 base names), the
// same table the match-dedup and scorer checks use. Returns
// {text, fixed} where fixed lists "wrong→right" pairs.
function editDistIsOne(a, b) {
  if (a === b) return false;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    let diff = 0;
    for (let i = 0; i < la; i++) if (a[i] !== b[i] && ++diff > 1) return false;
    return diff === 1;
  }
  const [s, l] = la < lb ? [a, b] : [b, a]; // s shorter by exactly 1
  let i = 0, j = 0, skipped = false;
  while (i < s.length && j < l.length) {
    if (s[i] === l[j]) { i++; j++; }
    else if (!skipped) { skipped = true; j++; }
    else return false;
  }
  return true;
}
// Display spelling for folded table words (w23-F01): MATCH_TEAMS_EN stores
// normArKey-folded forms ("السمالك", "المسري", "النسر") — the fold is for
// MATCHING, but clubNameIndex also uses the table word as REPLACEMENT text,
// so a near-miss correction would publish the non-word. Map the three known
// folded words back to correct spelling here; normArKey folds both spellings
// identically, so matching is unchanged and no other MATCH_TEAMS_EN consumer
// is touched. Only "المسري" fires today: it is the only folded word inside a
// multi-word base ("الاهلي المسري" x8); "السمالك"/"النسر" are single-word
// names (skipped by the length filter) and are kept so a future multi-word
// entry cannot reintroduce the defect.
const AR_DISPLAY_FIXES = { "السمالك": "الزمالك", "المسري": "المصري", "النسر": "النصر" };
let _clubNameIndex = null;
function clubNameIndex() {
  if (_clubNameIndex) return _clubNameIndex;
  const idx = new Map();
  const seen = new Set();
  for (const [, ar] of MATCH_TEAMS_EN) {
    const base = String(ar).split("|")[0].replace(/ للسيدات$/, "").trim();
    if (!base || seen.has(base)) continue;
    seen.add(base);
    const table = base.split(/\s+/).filter(Boolean).map((w) => AR_DISPLAY_FIXES[w] || w);
    if (table.length < 2 || table.length > 4) continue;
    const norm = table.map((w) => normArKey(w));
    table.forEach((w, pos) => {
      const k = norm[pos];
      if (!idx.has(k)) idx.set(k, []);
      idx.get(k).push({ norm, table, pos });
    });
  }
  _clubNameIndex = idx;
  return idx;
}
function correctNearMissTeamNames(text) {
  const src = String(text || "");
  const idx = clubNameIndex();
  // Each raw word carries its plausible cores, full word FIRST:
  // the word itself, then ال-stripped, prefix-stripped (و/ف/ب/ل/ك),
  // prefix+ال-stripped. A position matches a canonical word when ANY
  // core is exactly equal to it, and is a near-miss when any core is
  // at edit distance 1 — so "وبوروسيا" resolves exactly (no change),
  // "وبورسيا" corrects to "وبوروسيا" (prefix preserved), and bare
  // "بورسيا" corrects to "بوروسيا" (the full word is tried before
  // any strip, so its ب is never eaten — the first version stripped
  // blindly and turned "وبوروسيا" into "وببوروسيا").
  const words = [];
  for (const m of src.matchAll(/[\u0600-\u06FF]+/gu)) {
    const raw = m[0];
    const variants = [];
    const seen = new Set();
    const push = (core, off) => {
      if (core.length < 3 || seen.has(core)) return;
      seen.add(core);
      variants.push({ core, start: m.index + off, norm: normArKey(core) });
    };
    push(raw, 0);
    if (raw.startsWith("ال") && raw.length > 3) push(raw.slice(2), 2);
    if (raw.length > 3 && "وفبلك".includes(raw[0])) {
      push(raw.slice(1), 1);
      const rest = raw.slice(1);
      if (rest.startsWith("ال") && rest.length > 3) push(rest.slice(2), 3);
    }
    words.push({ variants });
  }
  if (words.length < 2) return { text: src, fixed: [] };
  const fixed = [];
  let out = src;
  let shift = 0; // replacement length drift vs the original string
  for (let i = 0; i < words.length;) {
    let applied = null;
    for (let len = 2; len <= 4 && i + len <= words.length; len++) {
      const cands = new Map();
      for (let j = 0; j < len; j++) {
        for (const v of words[i + j].variants) {
          for (const e of idx.get(v.norm) || []) {
            if (e.norm.length !== len || e.pos !== j) continue;
            cands.set(e.norm.join(" "), e);
          }
        }
      }
      const corrections = [];
      for (const e of cands.values()) {
        let miss = -1, missVar = null, missOk = true;
        for (let j = 0; j < len; j++) {
          const vs = words[i + j].variants, cw = e.norm[j];
          if (vs.some((v) => v.norm === cw)) continue; // exact, any core
          let near = null;
          for (const v of vs) {
            if (v.core.length < 3 || cw.length < 3) continue;
            if (editDistIsOne(v.norm, cw)) { near = v; break; }
          }
          if (!near) { missOk = false; break; }
          if (miss !== -1) { missOk = false; break; }
          miss = j; missVar = near;
        }
        if (missOk && miss !== -1) corrections.push({ pos: miss, wrong: missVar.core, right: e.table[miss], span: missVar });
      }
      // Unambiguous only: every matching name must agree on the same
      // position and replacement word. An ambiguous window does not
      // apply — but a longer window starting here may still match, so
      // only break out of the length loop on a real application.
      if (corrections.length) {
        const first = corrections[0];
        if (corrections.every((c) => c.pos === first.pos && c.right === first.right)) {
          applied = { ...first, at: i + first.pos };
          break;
        }
      }
    }
    if (applied) {
      const from = applied.span.start + shift;
      out = out.slice(0, from) + applied.right + out.slice(from + applied.span.core.length);
      shift += applied.right.length - applied.span.core.length;
      fixed.push(applied.wrong + "→" + applied.right);
      i = applied.at + 1;
    } else {
      i++;
    }
  }
  return { text: out, fixed };
}

// Deterministic name canonicalization: replace every whole occurrence
// of a known-wrong Arabic name with the canonical form. Returns
// {text, fixed} where fixed lists the wrong forms replaced.
function canonicalizeArNames(text) {
  let out = text || "";
  const fixed = [];
  for (const [bad, good] of AR_NAME_FIXES) {
    const re = new RegExp(`(?<![\\p{L}])${escapeRegExp(bad)}(?![\\p{L}])`, "gu");
    if (re.test(out)) {
      out = out.replace(re, good);
      fixed.push(bad);
    }
  }
  // 2026-11-25 (Sports post 122114156865518080): near-miss club
  // names ("بورسيا دورتموند") are not in AR_NAME_FIXES — correct
  // them against the worker's own name table (anchored + unambiguous
  // only, see correctNearMissTeamNames).
  const nm = correctNearMissTeamNames(out);
  if (nm.fixed.length) { out = nm.text; fixed.push(...nm.fixed); }
  return { text: out, fixed };
}

// Masculine -> feminine person-role pairs (singular). NOUNS only for
// the contrast rules: verbs can take the team ("الفريق", a masculine
// noun) as subject, so "سجل الفريق" is correct masculine and must
// never fail the gate. Verbs are covered only by the name-anchored
// rule below, where the subject is a known female player.
const AR_GENDER_NOUN_PAIRS = [
  ["قائد", "قائدة"],
  ["لاعب", "لاعبة"],
  ["نجم", "نجمة"],
  ["هداف", "هدافة"],
  ["حارس", "حارسة"],
  ["مهاجم", "مهاجمة"],
  ["مدافع", "مدافعة"],
  // Plural forms (w24-F04): the same role in the plural was invisible
  // to R1/R2, so "لاعبو الفريق" in a women's story passed.
  ["لاعبو", "لاعبات"],
  ["لاعبون", "لاعبات"],
  ["قادة", "قائدات"],
  ["قائدون", "قائدات"],
  ["نجوم", "نجمات"],
  ["هدافو", "هدافات"],
  ["هدافون", "هدافات"],
  ["حراس", "حارسات"],
  ["مهاجمون", "مهاجمات"],
  ["مدافعون", "مدافعات"],
];
const AR_GENDER_VERB_PAIRS = [
  ["يلهم", "تلهم"],
  ["قاد", "قادت"],
  ["سجل", "سجلت"],
  ["قدم", "قدمت"],
];
const AR_GENDER_VOCAB = new Set([...AR_GENDER_NOUN_PAIRS, ...AR_GENDER_VERB_PAIRS].flat());

// Known female players (Arabic form as the LLM writes it). SEED ONLY:
// the women's-league rule below is the primary mechanism and does not
// depend on this list; the list only extends coverage to stories whose
// league signal is missing.
const FEMALE_PLAYERS_AR = [
  "درو سبنس", "ماتيلدا فينبرج", "خديجة شو",
  "لورين هيمب", "كلوي كيلي", "أليسيا روسو", "بيث ميد",
  "فيفيان ميديما", "سام كير", "غورو رايتن", "لورين جيمس",
  "مايرا راميريز", "كاتارينا ماكاريو", "ساندي بالتيمور",
  "كاديدياتو دياني", "ماري أنطوانيت كاتوتو", "سكينة كرشاوي",
  "سلمى باشا", "ويندي رينارد", "أيتانا بونماتي", "أليكسيا بوتياس",
  "كارولين غراهام هانسن", "سلمى بارالويلو", "باتري غويخارو",
  "كلاوديا بينا", "إيفا بايور", "بيرنيلي هاردر", "آدا هيغربرغ",
  "ليندسي هوران", "ترينيتي رودمان", "صوفيا سميث", "مالوري سوانسون",
  "ناومي غيرما", "أليسا نايهر",
];

// Base form of one Arabic token: strip one attached prefix (و/ف/ب/ل/ك)
// and/or the definite article — but only when the stripped form is a
// word we actually look up, so "لاعب" never becomes "اعب".
function arBaseWord(w, vocab) {
  if (vocab.has(w)) return w;
  let b = w;
  for (let i = 0; i < 3; i++) {
    let next = null;
    if (b.startsWith("ال")) next = b.slice(2);
    else if (b.length > 3 && "وفبلك".includes(b[0])) next = b.slice(1);
    if (!next) break;
    if (vocab.has(next)) return next;
    b = next;
  }
  return w;
}

// Set of base word forms in a text (for gender-marker lookup).
// w6w21 (w24-F03): strip tashkeel + tatweel BEFORE splitting —
// diacritics are not \p{L}, so "قائِد" split into "قائ"+"د" and
// escaped the gate. Same strip class as normArKey (L459).
function arWordSet(text) {
  const out = new Set();
  for (const w of String(text || "").replace(/[\u064B-\u065F\u0670\u0640]/g, "").split(/[^\p{L}]+/u)) {
    if (!w) continue;
    out.add(arBaseWord(w, AR_GENDER_VOCAB));
  }
  return out;
}

// Ordered base-word tokens of a text (for the name-anchored rule).
// w6w21 (w24-F03): same tashkeel strip as arWordSet.
function arWordTokens(text) {
  return String(text || "").replace(/[\u064B-\u065F\u0670\u0640]/g, "").split(/[^\p{L}]+/u).filter(Boolean).map((w) => arBaseWord(w, AR_GENDER_VOCAB));
}

// A story is a women's competition when the SOURCE says so (English
// feed title/description) or the Arabic text itself says "للسيدات".
function isWomensStory(item, headline, body) {
  const en = ((item?.title || "") + "\n" + slotSourceText(item || {})).toLowerCase();
  if (/\bwomen'?s\b|\bwomen\b|\bladies\b|\bfemenino\b|\bfrauen\b|\bwsl\b|\buwcl\b/.test(en)) return true;
  const ar = (headline || "") + " " + (body || "");
  // w6w21 (w24-F05): bare "سيدات" covers بطولة/منتخب/كرة/دوري/كأس
  // السيدات (and "دوري سيدات" without ال) — the three-form list
  // missed all but دوري/كأس.
  return /سيدات/.test(ar);
}

// Gender-agreement gate for one slot draft. Returns {ok:true} or
// {ok:false, bad:[...]}. Three rules, all deterministic:
//   R1 — pair contrast in a women's story (or around a known female
//        player): the SAME role word appears masculine in one part
//        and feminine in the other (headline vs body). The Spence
//        post: headline "قائد", body "قائدة".
//   R2 — women's story, masculine role noun in the headline OR the
//        body with no feminine form of the SAME pair anywhere.
//        (w6w21: w24-F01 body-only masculine passed; w24-F02 a
//        feminine word from a DIFFERENT pair excused the headline.
//        Fail direction is a Grade C re-pick, never a wrong publish.)
//   R3 — name-anchored verb contrast: a known female player's name
//        in the headline within 4 words of a masculine verb whose
//        feminine form is in the body. (Verbs are never judged without
//        the name: "سجل الفريق" is correct masculine.)
function checkGenderAgreement(headline, body, item) {
  const h = headline || "", b = body || "";
  const hSet = arWordSet(h), bSet = arWordSet(b);
  const both = new Set([...hSet, ...bSet]);
  const womens = isWomensStory(item, h, b);
  const namedFemale = FEMALE_PLAYERS_AR.some((n) => (h + " " + b).includes(n));
  const bad = [];
  if (womens || namedFemale) {
    for (const [m, f] of AR_GENDER_NOUN_PAIRS) {
      if ((hSet.has(m) && bSet.has(f)) || (hSet.has(f) && bSet.has(m))) bad.push(`gender:${m}/${f}`);
    }
  }
  if (womens && bad.length === 0) {
    // w6w21 (w24-F01/F02): per-pair — a masculine role noun in EITHER
    // part fails unless the feminine form of the SAME pair appears.
    for (const [m, f] of AR_GENDER_NOUN_PAIRS) {
      if ((hSet.has(m) || bSet.has(m)) && !both.has(f)) bad.push(`gender:${m}-masculine`);
    }
  }
  if (namedFemale && bad.length === 0) {
    const hWords = arWordTokens(h);
    for (const [m, f] of AR_GENDER_VERB_PAIRS) {
      if (!bSet.has(f)) continue;
      const verbIdx = hWords.map((w, i) => (w === m ? i : -1)).filter((i) => i >= 0);
      if (!verbIdx.length) continue;
      const nameSpans = [];
      for (const name of FEMALE_PLAYERS_AR) {
        const nt = name.split(/\s+/);
        for (let j = 0; j + nt.length <= hWords.length; j++) {
          if (nt.every((t, k) => hWords[j + k] === arBaseWord(t, AR_GENDER_VOCAB))) nameSpans.push([j, j + nt.length - 1]);
        }
      }
      const anchored = verbIdx.some((i) => nameSpans.some(([a, z]) => (i >= a && i <= z) || Math.min(Math.abs(i - a), Math.abs(i - z)) <= 4));
      if (anchored) bad.push(`gender:${m}/${f}`);
    }
  }
  return bad.length === 0 ? { ok: true } : { ok: false, bad };
}

// Post-generation text finalization for one slot draft: canonicalize
// known-wrong names (deterministic rewrite), then run the gender gate.
// Returns {headline, body, fixed, gender}. Callers use the returned
// headline/body from here on — never the raw LLM text.
function finalizeSlotText(headline, body, item) {
  const cH = canonicalizeArNames(headline);
  const cB = canonicalizeArNames(body);
  const fixed = [...new Set([...cH.fixed, ...cB.fixed])];
  const gender = checkGenderAgreement(cH.text, cB.text, item);
  return { headline: cH.text, body: cB.text, fixed, gender };
}

// 2026-11-24 (Sports posts 122114107827518080 + 122114102445518080,
// 24 Nov 15:35 + 15:55 CET): two LLM-text defects the Arabic gate,
// the fact check and the gender gate cannot see, because both are
// about MEANING, not numbers or names:
//   (1) RESTORATION VERB: the model wrote "السنغال تُعيد لقب كأس الأمم
//       الأفريقية 2025" — BACKWARDS. تُعيد (form IV أَعَادَ) means to
//       return/give something back; the truth was the opposite (CAS
//       restored the title TO Senegal). Correct: "تستعيد" (to regain)
//       or the passive "أُعيد اللقب إلى السنغال".
//   (2) MISSING WHY: the body never said why the title was gone —
//       Senegal won the final 1-0 in Jan 2026, CAF stripped the title
//       in March and gave it to Morocco, CAS restored it today. A
//       reader who does not know the saga cannot follow the post.
//   (3) STALE FRAMING (15:55 post): a Moroccan FA complaint written
//       as if the final has not happened yet ("ضمان سير المواجهة
//       النهائية") ten months after the final.
// All three are Grade C (re-pick, never repair): the repair prompt
// preserves wording literally, so a repair would keep a reversed verb
// and cannot add missing context (it may add no new facts) — same
// doctrine as fact-check (23 Nov) and gender-check (23 Nov).
// No deterministic REWRITE for the verb: "أعاد الاتحاد اللقب إلى
// السنغال" is CORRECT usage of أعاد (someone returns something TO
// someone), and "ريال مدريد يعيد لقب الدوري" is correct when the
// team re-won it on the pitch — a blind تُعيد→تستعيد rewrite would
// break both. Gate only, and only in a court/decision restoration
// story, where the active verb implies the team did it.

// Normalized Arabic word tokens of a text: tashkeel stripped, أ/إ/آ→ا،
// ى→ي، ة→ه. Used by the restoration/staleness gates so تُعيد == تعيد
// and إلى == الى. Each token maps to a small SET of candidate stems:
// the token itself plus what remains after stripping one affix, then
// another — because a prefix letter can also be a stem letter
// ("لقب" starts with ل, so a strip loop would eat it into "قب").
// Affixes tried: ال, and one of و/ف/ب/ل/ك. Returns {raw, stems}
// where stems[i] is the candidate set for raw[i].
function stemCandidates(w) {
  const out = new Set([w]);
  const strip1 = (s) => {
    const r = [];
    if (s.startsWith("ال")) r.push(s.slice(2));
    if (s[0] && "وفبكل".includes(s[0])) r.push(s.slice(1));
    return r;
  };
  for (const a of strip1(w)) {
    out.add(a);
    for (const b of strip1(a)) out.add(b);
  }
  return out;
}
function normArTokens(text) {
  const norm = String(text || "")
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");
  const raw = norm.split(/[^\u0600-\u06FF]+/).filter(Boolean);
  return { raw, stems: raw.map(stemCandidates) };
}
// Does any candidate stem of token i belong to the set?
function tokenIn(stems, i, set) {
  for (const c of stems[i]) if (set.has(c)) return true;
  return false;
}
// Union of all candidate stems in the text — for marker membership.
function allStems(stems) {
  const out = new Set();
  for (const s of stems) for (const c of s) out.add(c);
  return out;
}

// Restoration story? Headline/body about a title/cup being regained:
// a regain verb (استعاد family, passive أُعيد, AND the active
// تُعيد/يعيد/أعاد family — the active forms signal the topic even
// though the verb gate judges them) + لقب/بطولة/كأس. Ordinary title
// wins ("فازت السنغال باللقب") do not match — no regain verb.
function isRestorationStory(headline, body) {
  const { stems } = normArTokens((headline || "") + " " + (body || ""));
  const set = allStems(stems);
  // ة→ه makes استعادة == استعاده, so only the ه form is listed.
  const verbs = ["استعاد", "يستعيد", "تستعيد", "استعادت", "استعاده", "اعيد", "اعيدت", "تعيد", "يعيد", "اعاد", "اعادت"];
  const prizes = ["لقب", "بطوله", "كاس"];
  return verbs.some((v) => set.has(v)) && prizes.some((p) => set.has(p));
}

// (1) Restoration-verb gate. Fires only in a court/decision
// restoration story (محكمة/التحكيم/الاستئناف/الطاس in the text): an
// ACTIVE أَعَادَ-family verb (تعيد/يعيد/اعاد/اعادت, incl. س- future)
// with لقب/بطولة/كأس as its object, and NO recipient (إلى X / لـX)
// after the noun, says the regaining side GIVES the title back —
// the live Senegal headline. Correct forms never fire: استعاد family,
// passive أُعيد + إلى, and أعاد WITH a recipient ("أعاد الاتحاد
// اللقب إلى السنغال"). Returns {ok} or {ok:false, bad:["verb:<phrase>"]}.
function checkRestorationVerbs(headline, body) {
  const { raw, stems } = normArTokens((headline || "") + " " + (body || ""));
  const set = allStems(stems);
  const court = ["محكمه", "تحكيم", "استئناف", "طاس"].some((w) => set.has(w));
  if (!court) return { ok: true };
  const verbs = new Set(["تعيد", "يعيد", "اعاد", "اعادت"]);
  const prizes = new Set(["لقب", "بطوله", "كاس"]);
  // ل-words that are never a recipient: لكن (but), لقاء (meeting),
  // لاعب/لاعبه/لاعبين/لاعبو (a player), لعبه (a game), لهذا/لذلك
  // (for this/that reason). Without the exclusion ANY ل-word longer
  // than 2 chars counted as a recipient, so "تعيد اللقب لكن …"
  // excused a reversed verb. "للمرة" is NOT excluded: it reads as
  // winning the title again, a legitimate on-pitch regain.
  const NON_RECIPIENT_L = new Set(["لكن", "لقاء", "لاعب", "لاعبه", "لاعبين", "لاعبو", "لعبه", "لهذا", "لذلك"]);
  const isVerb = (i) => { for (const c of stems[i]) if (verbs.has(c) || verbs.has(c.replace(/^س/, ""))) return true; return false; };
  for (let i = 0; i < stems.length; i++) {
    if (!isVerb(i)) continue;
    for (let j = i + 1; j <= Math.min(i + 4, stems.length - 1); j++) {
      if (!tokenIn(stems, j, prizes)) continue;
      // Recipient after the noun? إلى X, or لـX (للسنغال، للمغرب…).
      // "للمرة" also starts with ل — accepted: it reads as winning
      // the title again, a legitimate on-pitch regain, not a court case.
      let recipient = false;
      for (let k = j + 1; k <= Math.min(j + 3, raw.length - 1); k++) {
        if (raw[k] === "الي" || (raw[k].startsWith("ل") && raw[k].length > 2 && !NON_RECIPIENT_L.has(raw[k]))) { recipient = true; break; }
      }
      if (!recipient) return { ok: false, bad: ["verb:" + raw.slice(i, j + 1).join(" ")] };
      break; // noun found with a recipient — this verb is fine
    }
  }
  return { ok: true };
}

// (2) Restoration-context gate ("why"). On a restoration story the
// body must carry all three: a STRIP marker (the title was taken
// away: سحب/جرّد/نزع/حرم/سلب/حجب/فقد/خسر + forms), a RESTORE marker
// (who gave it back: محكمة/التحكيم/قرر/أعاد/استعاد/نقض/ألغى…), and
// a TIME marker (a month name, اليوم/أمس, or شهر/أسبوع/عام). The
// live post had the time ("بعد عشرة أشهر") and the restore marker
// (محكمة التحكيم) but NO strip marker — a reader cannot follow it.
// "when" is enforced here as a time token; any DATE in the output
// stays honest via checkSlotFacts (it must appear in the source).
function checkRestorationContext(headline, body) {
  const { stems } = normArTokens((headline || "") + " " + (body || ""));
  const set = allStems(stems);
  // Wave 6 W2-P2-2 (continued): tokens keep a trailing ، — U+060C is
  // inside the \u0600-\u06FF token range, so "الماضية،" stems as
  // "الماضيه،", which matches nothing. Strip trailing punctuation from
  // the stems before matching: a marker word followed by a comma is
  // still the marker. (Same miss hit the strip/restore lists too.)
  const clean = new Set([...set].map((s) => s.replace(/[،؛؟.!]+$/u, "")));
  const strip = ["سحب", "سحبت", "سحبها", "سحبه", "سحبوا", "جرد", "جردت", "جردها", "جرده", "نزع", "نزعت", "نزعها", "حرم", "حرمت", "سلب", "سلبت", "سلبها", "حجب", "حجبت", "فقد", "فقدت", "فقدها", "خسر", "خسرت"];
  const restore = ["محكمه", "تحكيم", "قرر", "قررت", "اعاد", "اعادت", "اعيد", "اعيدت", "استعاد", "استعادت", "نقض", "نقضت", "الغي", "الغت"];
  // Wave 6 W2-P2-2 (3 Dec 2026): "الماضيه" is the ة→ه-folded feminine
  // "الماضية" ("في الجولة الماضية") — normArTokens folds ة→ه, so the
  // feminine form never matched the masculine-only "الماضي" entry.
  const time = ["يناير", "فبراير", "مارس", "ابريل", "مايو", "يونيو", "يوليو", "اغسطس", "سبتمبر", "اكتوبر", "نوفمبر", "ديسمبر", "اليوم", "امس", "اشهر", "شهر", "اسبوع", "عام", "سنه", "الماضي", "الماضيه", "الموسم"];
  const missing = [];
  if (!strip.some((w) => clean.has(w))) missing.push("no-strip");
  if (!restore.some((w) => clean.has(w))) missing.push("no-restore");
  if (!time.some((w) => clean.has(w))) missing.push("no-time");
  return missing.length === 0 ? { ok: true } : { ok: false, bad: missing };
}

// (3) Stale-framing gate. Fires only when BOTH hold: the output
// frames the FINAL in the future (ستقام/ستلعب/ستجري… + النهائي، or
// "لضمان سير" + النهائي، or "النهائي المقبل") AND the source itself
// proves the final is over (a score pair in the source, or a
// past-result verb + النهائي). A future-year mention (2027+) means
// the post is about a FUTURE edition — never stale. Known limit: a
// preview source that mentions an old score pair can false-positive —
// the cost is one re-pick, never a bad post.
function checkStaleFraming(headline, body, item) {
  const out = String((headline || "") + " " + (body || "")).replace(/[\u064B-\u0652\u0670\u0640]/g, "");
  if (/(202[7-9]|20[3-9]\d)/.test(normDigitsStr(out))) return { ok: true };
  const futureFinal =
    /(ستقام|ستلعب|ستجري|ستنطلق|ستشهد|سيقام|سيلعب|سينطلق|لضمان سير|ضمان سير)[^\n]{0,40}(النهائي|النهائية)/.test(out) ||
    /(النهائي|النهائية)[^\n]{0,40}(ستقام|ستلعب|ستجري|ستنطلق|ستشهد|سيقام|سيلعب|سينطلق|المقبل|مقبلة)/.test(out) ||
    /(النهائي المقبل|نهائي مقبل)/.test(out);
  if (!futureFinal) return { ok: true };
  const src = cleanText(item?.title || "") + "\n" + slotSourceText(item || {});
  const completed = scorePairsIn(src).length > 0 ||
    (/(فاز|فازت|توج|توجت|انتهت|انتهى|حسم|حسمت)/.test(src) && /(النهائي|نهائي)/.test(src));
  return completed ? { ok: false, bad: ["stale:final"] } : { ok: true };
}

// Decision-based restoration? The text signals the title was restored
// by a decision, not re-won on the pitch: a court/appeal marker
// (محكمة/التحكيم/الاستئناف/الطاس) or a strip verb (سحب/جرّد/نزع…).
// An on-pitch regain ("ريال مدريد يعيد لقب الدوري" after winning the
// final) has neither — the why-context gate does not apply to it.
function isDecisionRestoration(headline, body) {
  const { stems } = normArTokens((headline || "") + " " + (body || ""));
  const set = allStems(stems);
  const court = ["محكمه", "تحكيم", "استئناف", "طاس"].some((w) => set.has(w));
  const stripVerb = ["سحب", "سحبت", "سحبها", "سحبه", "سحبوا", "جرد", "جردت", "جردها", "جرده", "نزع", "نزعت", "نزعها", "حرم", "حرمت", "سلب", "سلبت", "سلبها", "حجب", "حجبت", "فقد", "فقدت", "فقدها", "خسر", "خسرت"].some((w) => set.has(w));
  return court || stripVerb;
}

// National-team country table (fix 2026-11-25, Sports post
// 122114017071518080): [English names, Arabic name, Arabic
// adjective]. Detection runs over the source (EN or AR); the "text
// names it" check accepts the Arabic name or adjective.
const NATIONAL_TEAM_COUNTRIES = [
  { en: ["algeria", "algerian"], ar: "الجزائر", adj: "الجزائري" },
  { en: ["morocco", "moroccan"], ar: "المغرب", adj: "المغربي" },
  { en: ["tunisia", "tunisian"], ar: "تونس", adj: "التونسي" },
  { en: ["egypt", "egyptian"], ar: "مصر", adj: "المصري" },
  { en: ["senegal", "senegalese"], ar: "السنغال", adj: "السنغالي" },
  { en: ["nigeria", "nigerian"], ar: "نيجيريا", adj: "النيجيري" },
  { en: ["ghana", "ghanaian"], ar: "غانا", adj: "الغاني" },
  { en: ["cameroon", "cameroonian"], ar: "الكاميرون", adj: "الكاميروني" },
  { en: ["mali", "malian"], ar: "مالي", adj: "المالي" },
  { en: ["ivory coast", "cote d'ivoire", "côte d'ivoire", "ivorian"], ar: "كوت ديفوار", adj: "الإيفواري" },
  { en: ["dr congo", "democratic republic of congo"], ar: "الكونغو الديمقراطية", adj: "الكونغولي" },
  { en: ["republic of congo", "congo-brazzaville"], ar: "الكونغو", adj: "الكونغولي" },
  { en: ["south africa", "south african"], ar: "جنوب إفريقيا", adj: "الجنوب إفريقي" },
  { en: ["kenya", "kenyan"], ar: "كينيا", adj: "الكيني" },
  { en: ["ethiopia", "ethiopian"], ar: "إثيوبيا", adj: "الإثيوبي" },
  { en: ["libya", "libyan"], ar: "ليبيا", adj: "الليبي" },
  { en: ["guinea", "guinean"], ar: "غينيا", adj: "الغيني" },
  { en: ["burkina faso", "burkinabe"], ar: "بوركينا فاسو", adj: "البوركينابي" },
  { en: ["zambia", "zambian"], ar: "زامبيا", adj: "الزامبي" },
  { en: ["angola", "angolan"], ar: "أنغولا", adj: "الأنغولي" },
  { en: ["gabon", "gabonese"], ar: "الغابون", adj: "الغابوني" },
  { en: ["liberia", "liberian"], ar: "ليبيريا", adj: "الليبيري" },
  { en: ["guinea-bissau", "bissau-guinean"], ar: "غينيا بيساو", adj: "الغيني بيساو" },
  { en: ["south sudan", "south sudanese"], ar: "جنوب السودان", adj: "الجنوب سوداني" },
  { en: ["sudan", "sudanese"], ar: "السودان", adj: "السوداني" },
  { en: ["niger", "nigerien"], ar: "النيجر", adj: "النيجري" },
  { en: ["france", "french"], ar: "فرنسا", adj: "الفرنسي" },
  { en: ["spain", "spanish"], ar: "إسبانيا", adj: "الإسباني" },
  { en: ["england", "english"], ar: "إنجلترا", adj: "الإنجليزي" },
  { en: ["germany", "german"], ar: "ألمانيا", adj: "الألماني" },
  { en: ["italy", "italian"], ar: "إيطاليا", adj: "الإيطالي" },
  { en: ["portugal", "portuguese"], ar: "البرتغال", adj: "البرتغالي" },
  { en: ["netherlands", "dutch"], ar: "هولندا", adj: "الهولندي" },
  { en: ["belgium", "belgian"], ar: "بلجيكا", adj: "البلجيكي" },
  { en: ["brazil", "brazilian"], ar: "البرازيل", adj: "البرازيلي" },
  { en: ["argentina", "argentine", "argentinian"], ar: "الأرجنتين", adj: "الأرجنتيني" },
  { en: ["uruguay", "uruguayan"], ar: "الأوروغواي", adj: "الأوروغوياني" },
  { en: ["croatia", "croatian"], ar: "كرواتيا", adj: "الكرواتي" },
  { en: ["denmark", "danish"], ar: "الدنمارك", adj: "الدنماركي" },
  { en: ["sweden", "swedish"], ar: "السويد", adj: "السويدي" },
  { en: ["norway", "norwegian"], ar: "النرويج", adj: "النرويجي" },
  { en: ["poland", "polish"], ar: "بولندا", adj: "البولندي" },
  { en: ["switzerland", "swiss"], ar: "سويسرا", adj: "السويسري" },
  { en: ["turkey", "turkish", "türkiye"], ar: "تركيا", adj: "التركي" },
  { en: ["saudi arabia", "saudi"], ar: "السعودية", adj: "السعودي" },
  { en: ["qatar", "qatari"], ar: "قطر", adj: "القطري" },
  { en: ["jordan", "jordanian"], ar: "الأردن", adj: "الأردني" },
  { en: ["iraq", "iraqi"], ar: "العراق", adj: "العراقي" },
  { en: ["palestine", "palestinian"], ar: "فلسطين", adj: "الفلسطيني" },
  { en: ["united states", "usa", "american"], ar: "الولايات المتحدة", adj: "الأمريكي" },
  { en: ["mexico", "mexican"], ar: "المكسيك", adj: "المكسيكي" },
  { en: ["japan", "japanese"], ar: "اليابان", adj: "الياباني" },
  { en: ["south korea", "korean"], ar: "كوريا الجنوبية", adj: "الكوري" },
  { en: ["australia", "australian"], ar: "أستراليا", adj: "الأسترالي" },
];
// Plain Arabic normalization for country matching (tashkeel +
// hamza + ة/ى only — no س-family collapse, so "مصر" stays "مصر").
function normCountryAr(s) {
  return String(s || "").replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");
}
// Accepted normalized forms of a country in Arabic text: the name,
// the (masculine) adjective, and the feminine adjective ("السنغالي"
// / "السنغالية" → "السنغاليه" after normalization).
function countryForms(c) {
  const ar = normCountryAr(c.ar), adj = normCountryAr(c.adj);
  return [ar, adj, adj + "ه"];
}
// Arabic country-name match: an optional attached prefix (و/ب/ف/ل/ك),
// an optional definite article, and — after ل only — the article with
// its alif elided ("للسنغال" = ل + السنغال, "للمنتخب"). The stored form
// may itself carry ال ("السنغال") or not ("غينيا", "مصر"), so matching
// runs on the stem (core) with the article optional: bare "غينيا",
// "الغينيا" and "بالغينيا" are all Guinea. A name that itself starts
// with a prefix letter ("ليبيا") is never stripped. Lookarounds are
// Arabic-letter bounds (plain  is wrong for Arabic terms).
function countryArRe(w) {
  const core = String(w || "").replace(/^ال/, "");
  return new RegExp(`(?<![\\u0600-\\u06FF])(?:[وبفك](?:ال)?|ل(?:ال|ل)?|(?:ال)?)${escapeRegExp(core)}(?![\\u0600-\\u06FF])`);
}
// Single-token equality with the same optional attached prefix/article,
// including the article's alif elided after ل ("للمنتخب", "للسنغال").
function tokEqCountry(w, f) {
  if (w === f) return true;
  const core = f.startsWith("ال") ? f.slice(2) : f;
  if (/^[وبفلك]/.test(w)) {
    const rest = w.slice(1);
    if (rest === f || rest === "ال" + core) return true;
    if (w[0] === "ل" && rest === "ل" + core) return true;
  }
  if (w === "ال" + core) return true;
  return false;
}
// Countries named in the source story (title + description, EN or
// AR). Returns a Set of Arabic country names. Two disambiguations:
// "Guinea-Bissau" must not also count as "Guinea", and "South
// Sudan" must not also count as "Sudan".
function detectSourceCountries(item) {
  const raw = (item?.title || "") + " " + slotSourceText(item || {});
  const srcEn = raw.toLowerCase();
  const srcAr = normCountryAr(raw);
  const found = new Set();
  for (const c of NATIONAL_TEAM_COUNTRIES) {
    let hit = false;
    for (const en of c.en) {
      const esc = escapeRegExp(en);
      if (new RegExp(`\\b${esc}(?![-a-z])`).test(srcEn)) { hit = true; break; }
    }
    if (!hit) {
      const forms = countryForms(c);
      if (forms.some((f) => countryArRe(f).test(srcAr))) hit = true;
    }
    if (hit) found.add(c.ar);
  }
  if (found.has("غينيا بيساو")) {
    const enLeft = srcEn.replace(/guinea-bissau/g, "");
    const arLeft = srcAr.replace(/غينيا بيساو/g, "");
    const guineaLeft = /\bguinea(?![-a-z])/.test(enLeft) || countryArRe("غينيا").test(arLeft);
    if (!guineaLeft) found.delete("غينيا");
  }
  if (found.has("جنوب السودان")) {
    const enLeft = srcEn.replace(/south sudan/g, "");
    const arLeft = srcAr.replace(/جنوب السودان/g, "");
    const sudanLeft = /\bsudan(?![-a-z])/.test(enLeft) || countryArRe("السودان").test(arLeft);
    if (!sudanLeft) found.delete("السودان");
  }
  return found;
}
// National-team country gate (fix 2026-11-25, Sports post
// 122114017071518080): the post said the Paralympic Committee
// announced "المنتخب الوطني" (the national team) squad for the Deaf
// AFCON — naming NO country. On an Algerian page readers read it as
// Algeria, but Algeria is not in the tournament and no Algerian
// announcement exists; the real announcement in that window was
// Senegal's. A national-team story must name its country explicitly
// in the text — never a bare "المنتخب الوطني" unless the story is
// verifiably Algeria's (the source names Algeria and no other
// country). A country named anywhere in the text cures the bare
// reference (the reader can resolve it). Grade C (re-pick, never
// repair). Known limit: a source that names the country only by
// nickname ("the Black Stars") detects no country, so a bare
// reference fails — the cost is one re-pick, never a bad post.
function checkNationalTeamCountry(headline, body, item) {
  const text = normCountryAr((headline || "") + " " + (body || ""));
  const words = text.split(/[^\u0600-\u06FF]+/).filter(Boolean);
  let bare = false;
  for (let i = 0; i + 1 < words.length; i++) {
    if (!tokEqCountry(words[i], "المنتخب") || !tokEqCountry(words[i + 1], "الوطني")) continue;
    const after = words.slice(i + 2, i + 5);
    const afterText = after.join(" ");
    const named = NATIONAL_TEAM_COUNTRIES.some((c) => countryForms(c).some((f) => f.includes(" ") ? countryArRe(f).test(afterText) : after.some((t) => tokEqCountry(t, f))));
    if (!named) { bare = true; break; }
  }
  if (!bare) return { ok: true };
  const namedAny = NATIONAL_TEAM_COUNTRIES.some((c) => countryForms(c).some((f) => f.includes(" ") ? countryArRe(f).test(text) : words.some((t) => tokEqCountry(t, f))));
  if (namedAny) return { ok: true };
  const src = detectSourceCountries(item);
  if (src.size === 1 && src.has("الجزائر")) return { ok: true };
  return { ok: false, bad: ["national-team-country"] };
}

// Women's-competition qualifier (fix 2026-11-25, Sports post
// 122114119707518080): Crystal Palace WOMEN were docked points in
// the WSL, but the post never said "للسيدات" — readers took it for
// the men's Premier League team. When the source says the story is a
// women's competition (isWomensStory), the Arabic text must say so
// explicitly. A gender-agreement gate cannot see a missing
// qualifier. Grade C (re-pick, never repair).
function checkWomensQualifier(headline, body, item) {
  if (!isWomensStory(item, headline, body)) return { ok: true };
  const text = (headline || "") + " " + (body || "");
  // Wave 6 W2-P2-1 (3 Dec 2026): bare "سيدات"/"نساء" (no ال) are the most
  // natural phrasing — "دوري سيدات الأهلي", "منتخب نساء" — and isWomensStory
  // already accepts bare "سيدات" (w6w21/w24-F05), so the story was detected
  // as women's via the very word this qualifier then refused to accept.
  if (/للسيدات|السيدات|سيدات|النسائية|النسائي|النساء|نساء/.test(text)) return { ok: true };
  return { ok: false, bad: ["womens-qualifier"] };
}

// Youth-team age label (fix 2026-11-28, Sports post 122115253719518080):
// the breaking writer turned Al Ahly's 2010-born YOUTH girls team
// (فريق الناشئات مواليد 2010) into "فريق السيدات لنسخة عام 2010" —
// a youth-team win posted as a senior women's team win. The source
// carried the label ("مواليد 2010"); the draft dropped it and
// substituted "للسيدات" + "نسخة عام". Two failures, one gate:
// (a) the draft says "نسخة عام" while the source says "مواليد" —
// the edition-for-birth-year substitution seen live; (b) the draft
// keeps no youth label at all while the source names one. Grade C
// (re-pick, never repair): a repair preserves wording literally and
// cannot restore a dropped label. Fail open when the source names
// no youth label.
const YOUTH_LABEL_SRC_RE = /مواليد\s*\d{4}|الناشئين|الناشئات|تحت\s*\d+|U[\s-]?1[5-9]|U[\s-]?2[0-3]|Under[\s-]?1[5-9]|Under[\s-]?2[0-3]/i;
const YOUTH_LABEL_DRAFT_RE = /مواليد\s*\d{4}|الناشئين|الناشئات|الشباب|تحت\s*\d+|U[\s-]?1[5-9]|U[\s-]?2[0-3]|Under[\s-]?1[5-9]|Under[\s-]?2[0-3]/i;
function checkYouthLabel(headline, body, item) {
  const src = (item?.title || "") + "\n" + slotSourceText(item || {});
  if (!YOUTH_LABEL_SRC_RE.test(src)) return { ok: true };
  const text = (headline || "") + " " + (body || "");
  if (/نسخة عام/.test(text) && /مواليد/.test(src)) return { ok: false, bad: ["youth-label:edition-for-birth-year"] };
  if (!YOUTH_LABEL_DRAFT_RE.test(text)) return { ok: false, bad: ["youth-label:dropped"] };
  return { ok: true };
}

// Stale-roundup contradiction (fix 2026-11-25, Sports post
// 122114160069518080): the post reported Deniz Gül's 77' goal for
// Galatasaray AND, in the same post, that a goalless draw
// "dominated" Galatasaray–Villa after 75 minutes — a stale 0-0
// snapshot mixed with the newer goal. There is no separate roundup
// builder: the post is composed by the slot/breaking LLM writer from
// a multi-match feed item, so the fix is a consistency gate on the
// composed text, grounded in the source: a goalless claim about a
// match the source reports a goal for is stale. Pair-scoped (a
// genuinely goalless match in the same roundup still passes), and a
// first-half goalless line ("انتهى الشوط الأول بالتعادل السلبي") is
// exempt — a halftime state is legitimately goalless even when the
// match later had goals. Grade C (re-pick, never repair). Known
// limit: a source that reports the goal in a clause naming no teams
// (a minute-by-minute live blog) fails open — the cost is a missed
// catch, not a false positive.
const GOALLESS_RE = /(التعادل السلبي|تعادل سلبي|تعادل دون أهداف|تعادل بدون أهداف|بدون أهداف|دون أهداف)/;
const GOAL_WORDS_EN = /\b(goal|goals|scored|scores|scoring|header|winner|beat|beats|beaten|won|victory)\b/i;
const GOAL_WORDS_AR = /سجل|سجلت|أحرز|أحرزت/;
function clauseGoalEvidence(clause) {
  if (scorePairsIn(clause).some((p) => p.a + p.b > 0)) return true;
  if (GOAL_WORDS_EN.test(clause) || GOAL_WORDS_AR.test(clause)) return true;
  return false;
}
// Split text into clauses, remembering whether the separator before each
// clause was an Arabic comma. A goalless segment that names no teams
// ("تعادل الفريقان دون أهداف") refers to the pair named in the same
// sentence just before the comma, so the gate scopes it to that pair
// instead of failing open; a segment after a full stop never inherits.
function splitClauses(text) {
  const parts = String(text || "").split(/([.!؟؛،\n]+)/);
  const out = [];
  for (let i = 0; i < parts.length; i += 2) {
    const s = parts[i].trim();
    if (!s) continue;
    out.push({ text: s, commaBefore: i > 0 && parts[i - 1].includes("،") });
  }
  return out;
}
// Pair-scoping for one clause: the pair it names, or — when it names no
// teams and follows an Arabic comma — the pair of the clause just before
// it in the same sentence. Tries each language in order.
function clausePair(c, prev, langs) {
  for (const lang of langs) {
    const p = extractMatchTeams(c.text, lang);
    if (p) return p;
  }
  if (c.commaBefore && prev) {
    for (const lang of langs) {
      const p = extractMatchTeams(prev.text, lang);
      if (p) return p;
    }
  }
  return null;
}
function checkGoallessContradiction(headline, body, item) {
  const text = (headline || "") + "\n" + (body || "");
  const clauses = splitClauses(text);
  const src = (item?.title || "") + "\n" + slotSourceText(item || {});
  const srcClauses = splitClauses(src);
  for (let ci = 0; ci < clauses.length; ci++) {
    const cl = clauses[ci].text;
    if (!GOALLESS_RE.test(cl)) continue;
    if (/الشوط ال[أا]?ول/.test(cl)) continue; // halftime state — exempt
    const pair = clausePair(clauses[ci], clauses[ci - 1], ["ar"]);
    if (!pair) continue; // cannot scope the claim — fail open
    const key = pair[0] + "|" + pair[1];
    // (a) the same clause also reports a goal for the pair, or (b)
    // another clause of the composed text does, or (c) the source does.
    if (clauseGoalEvidence(cl.replace(GOALLESS_RE, ""))) return { ok: false, bad: ["goalless:" + key] };
    for (let oi = 0; oi < clauses.length; oi++) {
      if (oi === ci) continue;
      const op = clausePair(clauses[oi], clauses[oi - 1], ["ar"]);
      if (op && op[0] + "|" + op[1] === key && clauseGoalEvidence(clauses[oi].text)) return { ok: false, bad: ["goalless:" + key] };
    }
    for (let si = 0; si < srcClauses.length; si++) {
      const sp = clausePair(srcClauses[si], srcClauses[si - 1], ["en", "ar"]);
      if (sp && sp[0] + "|" + sp[1] === key && clauseGoalEvidence(srcClauses[si].text)) return { ok: false, bad: ["goalless:" + key] };
    }
  }
  return { ok: true };
}

// Current-scores freshness (fix 2026-11-25, Sports post 122114400597518080):
// "تشير النتائج الحالية إلى تقدم برشلونة على صباح بهدف مقابل لا شيء،
// وتعادل سلافيا براغ مع فياريال بدون أهداف" — STALE. At post time
// (20:05 CET) the live scores were Sabah 0–4 Barcelona (goals 31'/51'/
// 55'/60') and Slavia–Villarreal 0–1; the writer presented HT scores
// as "current". A "current results" claim is only as fresh as its
// source: when the body frames scores as current AND the source item
// is older than 15 minutes at post time, the scores cannot be trusted
// as current. Fires ONLY on "النتائج الحالية"/"النتائج حتى الآن" + at
// least one score (a digit pair, or a worded score phrase — the live
// post's scores were worded, not digitised) + pubDate > 15 min old.
// Missing/unparseable pubDate → FAIL (fail-closed, radical fix
// 2026-11-26 audit A H9: a "current results" claim from an undated
// source is unverifiable). Grade C (re-pick, never repair). nowMs is
// an optional post-time override (tests);
// production callers omit it and the gate uses Date.now().
// w6w24: folded (hamza + ة→ه) forms — checkCurrentScoresFreshness normalises
// the text the same way before testing, so hamza-less / ه-spelled drafts
// ("حتى الان", "دون اهداف") engage the gate like the hamza/ة spellings.
// Extended past 3 goals (4–7) + دون رد / دون مقابل / وحيد / لمثله / نظيفة
// worded scores, which all passed stale before (N4 probes, 1 Dec 2026).
const WORDED_SCORE_RE = /(بهدف مقابل|بهدفين مقابل|بثلاثه اهداف مقابل|بدون اهداف|دون اهداف|تعادل سلبي|التعادل السلبي|بهدف نظيف|بهدفين نظيفين|باربعه اهداف مقابل|بخمسه اهداف مقابل|بسته اهداف مقابل|بسبعه اهداف مقابل|بهدف دون رد|بهدفين دون رد|بثلاثه اهداف دون رد|بهدف وحيد|بهدف لمثله|بهدفين لمثلهما|بثلاثه اهداف نظيفه|بهدف دون مقابل|بهدفين دون مقابل|بثلاثه اهداف دون مقابل)/;
function checkCurrentScoresFreshness(headline, body, item, nowMs) {
  const text = normTemporalAr((headline || "") + " " + (body || "")).replace(/ة/g, "ه");
  if (!/النتائج الحاليه|النتائج حتي الان/.test(text)) return { ok: true };
  if (scorePairsIn(text).length === 0 && !WORDED_SCORE_RE.test(text)) return { ok: true };
  const pub = Date.parse(item?.pubDate || "");
  if (Number.isNaN(pub)) return { ok: false, bad: ["stale:current-scores-undated"] };
  const now = nowMs || Date.now();
  if (now - pub > 15 * 60 * 1000) return { ok: false, bad: ["stale:current-scores"] };
  return { ok: true };
}

// Headline–body current-situation coverage (fix 2026-11-25, Sports post
// 122114395185518080): the headline promised Garnacho's CURRENT
// situation at Aston Villa; the body was history only (Nov 2023, May
// 2024) — the verified current facts (season-long loan from Chelsea,
// frozen out, 95 min in 7 apps, left out of the UCL squad vs
// Galatasaray 24 Nov) were nowhere in it. When the headline promises
// the present ("الحالية", "وضعيته"), the body must carry at least one
// current-status marker. Matching is token-based (whole word, or the
// word starting with the marker, after ال/prefix stripping) so "تأخر"
// does not match "آخر". Known false-positive risk: a body that states
// the present in words outside the marker list fails and costs one
// re-pick — never a bad post. Grade C (re-pick, never repair).
// Wave 6 W2-P2-3 (3 Dec 2026): "اخير"/"اخيره" are the definite superlative
// "الأخير"/"الأخيرة" after ال-strip — the standard "latest developments"
// marker ("في التطورات الأخيرة", "في التطور الأخير"). Only "آخر" matched
// before; the superlative form was refused although the body did carry a
// current-status marker.
const CURRENT_STATUS_WORDS = ["حاليا", "الان", "منذ", "اخر", "اخير", "اخيره", "يلعب", "يجلس", "مستبعد", "مجمد", "يعاني", "يتدرب"];
const CURRENT_STATUS_PHRASES = ["هذا الموسم"];
function checkCurrentSituationCoverage(headline, body) {
  const h = normTemporalAr(headline || "");
  // w6w24: masculine "الحالي" (e.g. "الوضع الحالي") and "وضعه"/"وضعها" are the
  // same present-tense promise as feminine "الحالية"/"وضعيته" — all were
  // missed before, so a history-only body passed under them.
  if (!/الحالي|وضعيته|وضعه|وضعها/.test(h)) return { ok: true };
  const text = normTemporalAr(body || "");
  if (CURRENT_STATUS_PHRASES.some((p) => text.includes(p))) return { ok: true };
  const words = text.split(/[^\u0600-\u06FF]+/).filter(Boolean).map(stripArPrefix);
  const hit = words.some((w) => CURRENT_STATUS_WORDS.some((m) => w === m || w.startsWith(m)));
  return hit ? { ok: true } : { ok: false, bad: ["headline-body-current"] };
}

// Technical-term grounding (fix 2026-11-25, Sports post 122114354751518080):
// Bellingham's 60' goal was a full VOLLEY (FotMob "stunning 60th-minute
// volley", Al Jazeera "flicked it up and then sliced a stunning volley");
// the post wrote "تسديدة نصف طائرة" (half-volley). Narrow check in the
// fact-check path, same pattern as AR_TYPO_DENY: "نصف طائرة" in the
// output must be grounded in the source ("half-volley"/"half volley"
// or Arabic "نصف طائرة"). A genuine half-volley story passes.
// Grade C (re-pick, never repair) via the fact-check path.
function checkTechnicalTermGrounding(headline, body, item) {
  // w6w24: ة→ه fold on both sides — "نصف طائره" (ه) evaded the check and a
  // source spelling it "طائره" failed to ground a correct "طائرة" draft.
  const out = normTemporalAr((headline || "") + " " + (body || "")).replace(/ة/g, "ه");
  if (!out.includes("نصف طائره")) return { ok: true };
  const src = normTemporalAr((item?.title || "") + "\n" + slotSourceText(item || {})).toLowerCase().replace(/ة/g, "ه");
  if (src.includes("half-volley") || src.includes("half volley") || src.includes("halfvolley") || src.includes("نصف طائره")) return { ok: true };
  return { ok: false, bad: ["term:نصف-طائرة"] };
}

// --- Audit F4+F8 (28 Nov 2026, sports morning audit) -----------------
// F8 — the summariser over-specifies: Atlético's club statement says
// only "muscle injury in his right leg", the post wrote "إصابة في
// الفخذ" (thigh). F4 — the summariser reverses causality AND picks
// the minority minute: Karbalaa STARTED with 7 players (financial
// crisis); the injury cut them 7 -> 6; the post wrote "تقلص إلى 7
// لاعبين نتيجة الإصابات" and "بعد 15 دقيقة" for the 14th minute.
// Root cause, proven by reproduction on main ae1237e (both live
// drafts pass checkSlotFacts AND checkWriterMeaning): (a) no gate
// inspects RELATIONS between grounded facts — 7 and 15 both appear
// in the source (7 = "started with seven", 15 = "Round 15"), so the
// bag-of-numbers check passes a reversed causal claim; (b) the prompt
// rule "mention a number/date/name only if literally in the source"
// covers numbers/dates/names, NOT body parts or causal links; (c)
// "الفخذ" is not a number, so no numeric gate can ever see it.
// The three checks below close exactly those holes. All are pure
// functions; the body-part + minute checks run in checkSlotFacts
// (fact-check path: Grade C ladder, skip News/Haya, skip breaking)
// and the causality check runs in checkWriterMeaning (ladder +
// News/Haya + breaking via checkBreakingText).

// Body-part normalisation for this section: hamza + alef folded,
// ة -> ه, ى -> ي, tashkeel stripped (ص stays ص, so stems below are
// written with ص: "اصاب", not "اساب").
const bpNorm = (s) => String(s || "").replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
// Specific body parts the writer may name ONLY when the source names
// them (Arabic surface stem, English equivalents). DELIBERATELY
// EXCLUDED as too ambiguous: الظهر (also "noon"), القدم (also the
// verb "presented"), الرأس ("رأس الحربة" = the striker, not a head
// injury), الساق/الرجل (generic "leg" — a source "right leg" grounds
// them, so they are not over-specification). A term is checked only
// inside an injury clause (same clause carries إصابة/ألم/كسر/تمزق/
// التواء/جراحة/عملية/علاج/تعاف/غياب) — "ركبة" in a non-injury clause
// is fail-open.
const BODY_PARTS = [
  // w6w24: broken-plural stems added (w28-F02 source side + N5 draft side —
  // "الأكتاف"/"المرافق"/"الأرساغ"/"الأذرع"/"الأفخاذ"/"الكواحل"/"العضلات
  // الخلفية" contain no singular stem, so ungrounded plural claims passed
  // unchecked and plural sources failed to ground). Caveat: "مرافق" also
  // means "facilities" ("مرافق النادي") — a re-pick, never a bad post.
  { key: "thigh", ar: ["فخذ", "افخاذ"], en: ["thigh"] },
  { key: "knee", ar: ["ركب"], en: ["knee"] },
  { key: "ankle", ar: ["كاحل", "كواحل"], en: ["ankle"] },
  { key: "shoulder", ar: ["كتف", "اكتاف"], en: ["shoulder"] },
  { key: "hamstring", ar: ["العضله الخلفيه", "عضله خلفيه", "عضلات الخلفيه", "عضلات خلفيه"], en: ["hamstring"] },
  { key: "cruciate", ar: ["صليبي"], en: ["cruciate", "acl"] },
  { key: "wrist", ar: ["رسغ", "ارساغ"], en: ["wrist"] },
  { key: "elbow", ar: ["مرفق", "مرافق"], en: ["elbow"] },
  { key: "arm", ar: ["ذراع", "اذرع"], en: ["arm"] },
];
const INJURY_MARKER_STEMS = ["اصاب", "اصيب", "مصاب", "الم", "كسر", "تمزق", "التواء", "جراح", "عملي", "علاج", "تعاف", "غياب"];
// Token-based, like causeTokenMatches: a 3-letter stem ("الم", "كسر")
// must match a whole token (or its ending — "انكسر", "تألم"), never a
// substring — "المقبلة"/"المباراة"/"المدرب" all contain "الم" and must
// NOT mark a clause as an injury clause.
function clauseHasInjuryMarker(clause) {
  const toks = [...String(clause || "").matchAll(/[\u0600-\u06FF]+/g)].map((m) => bpNorm(stripArPrefix(m[0])));
  // w6w24: also test the bpNorm'd token WITHOUT prefix-stripping. The draft
  // is pre-normalised (bare "ألم" arrives as "الم"), and stripArPrefix then
  // eats the "ال", leaving "م" — so "ألم" never registered as a marker.
  // The raw form only adds matches where stripping destroyed the word.
  const rawToks = [...String(clause || "").matchAll(/[\u0600-\u06FF]+/g)].map((m) => bpNorm(m[0]));
  for (const t of [...toks, ...rawToks]) {
    for (const stem of INJURY_MARKER_STEMS) {
      // w6w24 (w28-F06): "الم" endsWith must be the تألم verb family — the
      // char before "الم" is "ت" ("تألم"/"يتألم"/"متألم"). "سالم"/"العالم"/
      // "ظالم"/"حالم" end in "الم" but are a name / the world / unjust /
      // a dreamer, not pain.
      if (stem === "الم") {
        if (t === stem || (t.endsWith(stem) && t.length > 3 && t[t.length - 4] === "ت")) return true;
      } else if (stem.length <= 3 ? (t === stem || t.endsWith(stem)) : t.startsWith(stem)) return true;
    }
  }
  return false;
}
function checkBodyPartGrounding(headline, body, item) {
  const draft = bpNorm((headline || "") + "\n" + (body || ""));
  // w6w24 (w28-F01): split on sentence terminators only, NOT the Arabic
  // comma — "،" joins clauses of one sentence, so a marker before the comma
  // and the body part after it were never checked together ("تعرض لإصابة
  // قوية، في الركبة" passed with an ungrounded knee). Longer clauses can
  // only add re-picks (Grade C), never publish a bad post.
  const clauses = draft.split(/[.!؟؛\n]+/).map((s) => s.trim()).filter(Boolean);
  if (!clauses.some((c) => clauseHasInjuryMarker(c))) return { ok: true };
  const srcAr = bpNorm((item?.title || "") + "\n" + slotSourceText(item || {}));
  const srcEn = ((item?.title || "") + " " + slotSourceText(item || {})).toLowerCase();
  const srcEnWords = new Set(srcEn.split(/[^a-z]+/).filter(Boolean));
  for (const cl of clauses) {
    if (!clauseHasInjuryMarker(cl)) continue;
    for (const part of BODY_PARTS) {
      if (!part.ar.some((stem) => cl.includes(stem))) continue;
      const groundedAr = part.ar.some((stem) => srcAr.includes(stem));
      // w6w24 (w28-F02 EN side): accept the plural too ("knees",
      // "shoulders", "thighs", "hamstrings" all failed to ground before).
      const groundedEn = part.en.some((e) => srcEnWords.has(e) || srcEnWords.has(e + "s") || srcEnWords.has(e + "es"));
      if (!groundedAr && !groundedEn) return { ok: false, bad: ["bodypart:" + part.key] };
    }
  }
  return { ok: true };
}

// Match-minute grounding. The bare number check in checkSlotFacts
// treats numbers as a bag: "بعد 15 دقيقة" passed because the source
// contains "Round 15". A minute claim ("بعد N دقيقة", "في الدقيقة N")
// must appear in the source IN A MINUTE CONTEXT: English "Nth
// minute" / "after N minutes" / "N minutes" / "N'" / word ordinals,
// Arabic "الدقيقة N" / "بعد N دقيقة" (digits or words, masculine and
// feminine ordinals — "الخامسة عشرة" was invisible to wordNumsIn).
// Fail-closed where the source states no minute at all: a minute the
// source never states is unverified precision. Known limits: a source
// stating the minute only as "Mbule (5)" (bare parenthesis, no ')
// does not ground "الدقيقة 5"; "بعد 15 دقيقة من الشوط الثاني" (15
// into the second half = the 60th minute) is read as minute 15.
const MINUTE_WORD_EXTRA = {
  "الأولى": 1, "الثانية": 2, "الثالثة": 3, "الرابعة": 4, "الخامسة": 5,
  "السادسة": 6, "السابعة": 7, "الثامنة": 8, "التاسعة": 9, "العاشرة": 10,
  "الحادية عشرة": 11, "الثانية عشرة": 12, "الثالثة عشرة": 13,
  "الرابعة عشرة": 14, "الخامسة عشرة": 15, "السادسة عشرة": 16,
  "السابعة عشرة": 17, "الثامنة عشرة": 18, "التاسعة عشرة": 19,
  "خمس عشرة": 15, "أربع عشرة": 14, "ثلاث عشرة": 13, "ست عشرة": 16,
  "سبع عشرة": 17, "ثماني عشرة": 18, "تسع عشرة": 19,
  "إحدى عشرة": 11, "اثنتا عشرة": 12,
  "الأول": 1, "الثاني": 2, "الثالث": 3, "الرابع": 4, "الخامس": 5,
  "السادس": 6, "السابع": 7, "الثامن": 8, "التاسع": 9, "العاشر": 10,
  "الحادي عشر": 11, "الثاني عشر": 12, "الثالث عشر": 13,
  "الرابع عشر": 14, "الخامس عشر": 15, "السادس عشر": 16,
  "السابع عشر": 17, "الثامن عشر": 18, "التاسع عشر": 19,
};
let _minuteWordMap = null;
function minuteWordMap() {
  if (_minuteWordMap) return _minuteWordMap;
  const m = new Map();
  for (const [k, v] of Object.entries(AR_WORD_NUMS)) m.set(normTemporalAr(k), v);
  for (const [k, v] of Object.entries(MINUTE_WORD_EXTRA)) m.set(normTemporalAr(k), v);
  // "الخامسة عشرة" must also match after the regex's optional ال
  // has eaten it: store the ال-less form too.
  for (const [k, v] of [...m.entries()]) if (k.startsWith("ال")) m.set(k.slice(2), v);
  _minuteWordMap = m;
  return m;
}
function minuteWordsAlt() {
  return [...minuteWordMap().keys()].sort((a, b) => b.length - a.length).join("|");
}
function extractDraftMinutes(text) {
  let t = normDigitsStr(normTemporalAr(text || ""));
  // w28-F04 (compound-tens half): fold compound tens ordinals to digits
  // in a minute context ONLY, before re1/re2 — "الخامسة والعشرون" -> 25,
  // "الحادي والعشرون" -> 21. Anchored to الدقيقة / بعد (مرور) so
  // "الجولة الخامسة والعشرون" is untouched. Oblique -ين tens
  // ("والعشرين", the common press form after في) fold the same way.
  // (Normalized spelling: normTemporalAr maps أإآٱ->ا, ى->ي; ة is kept.)
  const compoundUnits = { "اولي": 1, "حادية": 1, "اول": 1, "حادي": 1, "ثانية": 2, "ثاني": 2, "ثالثة": 3, "ثالث": 3, "رابعة": 4, "رابع": 4, "خامسة": 5, "خامس": 5, "سادسة": 6, "سادس": 6, "سابعة": 7, "سابع": 7, "ثامنة": 8, "ثامن": 8, "تاسعة": 9, "تاسع": 9 };
  const compoundTens = { "عشرون": 20, "ثلاثون": 30, "اربعون": 40, "خمسون": 50, "ستون": 60, "سبعون": 70, "ثمانون": 80, "تسعون": 90, "عشرين": 20, "ثلاثين": 30, "اربعين": 40, "خمسين": 50, "ستين": 60, "سبعين": 70, "ثمانين": 80, "تسعين": 90 };
  const compoundUnitAlt = Object.keys(compoundUnits).sort((a, b) => b.length - a.length).join("|");
  const compoundTensAlt = Object.keys(compoundTens).sort((a, b) => b.length - a.length).join("|");
  t = t.replace(new RegExp(`(الدقيق[ةه]\\s+(?:ال)?|بعد\\s+(?:مرور\\s+)?)(?:ال)?(${compoundUnitAlt})\\s+و\\s*(?:ال)?(${compoundTensAlt})`, "g"),
    (_, ctx, u, ten) => `${ctx}${compoundUnits[u] + compoundTens[ten]}`);
  const words = minuteWordsAlt();
  const out = [];
  const num = (tok) => /^\d+$/.test(tok) ? +tok : minuteWordMap().get(tok);
  const re1 = new RegExp(`بعد\\s+(?:مرور\\s+)?(\\d+|${words})\\s+دقيق[ةه]`, "g");
  const re2 = new RegExp(`الدقيق[ةه]\\s+(?:ال)?(\\d+|${words})`, "g");
  let m;
  while ((m = re1.exec(t))) { const n = num(m[1]); if (n !== undefined) out.push(n); }
  while ((m = re2.exec(t))) { const n = num(m[1]); if (n !== undefined) out.push(n); }
  return out;
}
function extractSourceMinutes(text) {
  const s = normDigitsStr(text || "");
  const set = new Set();
  const low = s.toLowerCase();
  let m;
  // NOTE: each regex MUST be stored in a const before the loop — an
  // inline literal in the while condition re-creates the regex on
  // every iteration, exec restarts at index 0 and the loop never ends
  // (caught by the first post-patch run hanging, 28 Nov 2026).
  // Stoppage time FIRST: "90+1" is the 91st minute (press convention),
  // not the 1st and not just the 90th — record the base AND the sum,
  // and blank the span so the passes below do not ground the offset
  // alone (w6w25, w28-F03). The base stays in the set: whether a draft
  // claiming minute 90 for a 90+1 goal should also fail is still an
  // open trio question (w28-F03 secondary note).
  let rest = low;
  const reStop = /(\d+)\s*\+\s*(\d+)'?/g;
  rest = rest.replace(reStop, (_, a, b) => { set.add(+a); set.add(+a + +b); return " "; });
  const reOrd = /(\d+)(?:st|nd|rd|th)\s+minute/g;
  while ((m = reOrd.exec(rest))) set.add(+m[1]);
  const reMin = /(\d+)\s+minutes?\b/g;
  while ((m = reMin.exec(rest))) set.add(+m[1]);
  const reMinAfter = /minutes?\s+(\d+)/g;
  while ((m = reMinAfter.exec(rest))) set.add(+m[1]); // "minute 72" / "Minute 72:" live-blog style (w6w25)
  const reApos = /(\d+)'/g;
  while ((m = reApos.exec(rest))) set.add(+m[1]);
  const enWords = Object.keys(EN_WORD_NUMS).sort((a, b) => b.length - a.length).join("|");
  const reEn = new RegExp(`\\b(${enWords})\\s+minutes?\\b`, "g");
  while ((m = reEn.exec(rest))) set.add(EN_WORD_NUMS[m[1]]);
  for (const n of extractDraftMinutes(s)) set.add(n); // Arabic minute contexts in the source
  return set;
}
function checkMatchMinute(headline, body, item) {
  const draft = extractDraftMinutes((headline || "") + " " + (body || ""));
  if (draft.length === 0) return { ok: true };
  const srcMin = extractSourceMinutes((item?.title || "") + "\n" + slotSourceText(item || {}));
  for (const n of draft) {
    if (!srcMin.has(n)) return { ok: false, bad: ["minute:" + n] };
  }
  return { ok: true };
}

// Appointment-recency (fix 2026-11-26, breaking post
// 122114555685518080): Al-Ahly's official-site STAFF PAGE (a standing
// page, Mosimane era 2020-2022) was surfaced fresh by Google News;
// the breaking scorer gave it +30 "official" for the word "رسمي" in
// the title, and the writer presented the 5-year-old staff as NEW
// ("الجهاز الفني الجديد... استعدادًا للموسم الجديد"). Rule: a draft
// claiming NEWNESS of a staff/appointment must be grounded in an
// ANNOUNCEMENT in the source (أعلن/تعيين/عين...) — a standing page
// carries none. A genuine announcement passes (its source says
// "يعلن/تعيين"); an unannounced leak is skipped (a missed post beats
// a false appointment). Grade C (re-pick, never repair). Pure
// function — runs in the ladder AND in breaking via checkBreakingText.
const APPOINTMENT_NEWNESS_RE = /(الجهاز الفني الجديد|المدير الفني الجديد|الطاقم الفني الجديد|مدرب(?:ًا|ا)? جديد|تعيين جديد|تشكيل الجهاز الفني الجديد)/;
const APPOINTMENT_ROLE_NEW_RE = /(الجهاز الفني|المدير الفني|الطاقم الفني|مدرب|تعيين)/;
// NOTE: matched against normTemporalAr output, so أعلن/عُيّن are
// written اعلن/عين; bare عين is word-bounded (العين must not match).
const APPOINTMENT_ANNOUNCE_RE = /(اعلن|اعلنت|يعلن|تعلن|تعيين|كشف عن|قرر تعيين|(^|[^\u0600-\u06FF])عين([^\u0600-\u06FF]|$))/;
function checkAppointmentRecency(headline, body, item) {
  const out = normTemporalAr((headline || "") + " " + (body || ""));
  const claimsNew = APPOINTMENT_NEWNESS_RE.test(out) ||
    (APPOINTMENT_ROLE_NEW_RE.test(out) && /(^|[^\u0600-\u06FF])(الجديد|الجديدة|جديد)([^\u0600-\u06FF]|$)/.test(out));
  if (!claimsNew) return { ok: true };
  const src = normTemporalAr((item?.title || "") + "\n" + slotSourceText(item || {}));
  if (APPOINTMENT_ANNOUNCE_RE.test(src)) return { ok: true };
  return { ok: false, bad: ["appointment:unverified"] };
}
// --- Audit E5+E6 (27 Nov 2026, sports morning audit) -----------------
// E5 — UCL POTW/TOTW posts named NO players ([18] vague-but-true,
// [10] "لاعبان" undercounts the official three). The summariser
// dropped the names (and the count); the news leg must refuse a
// nameless award post and must verify the named winners + the count
// before posting. E6 — the paraphrase introduced "نادي النادي" and a
// developing story posted a stale reason; the duplicated-word guard
// lives in checkSlotFacts (next to checkArabicTypos) and the
// freshness guard in checkPublishFreshness (below). All three new
// checks are pure functions; checkWriterMeaning / checkSlotFacts /
// checkPublishFreshness wire them into the ladder AND the News/Haya
// single-call path AND breaking (via checkBreakingText).

// Duplicated-word guard (audit E6, post [39]): the post wrote "وفد
// نادي النادي الأفريقي التونسي" — the source text is clean, the
// garble is the paraphrase's own slip. Adjacent identical Arabic
// words are never legitimate news prose, except emphatic reduplication
// of a small adjective/adverb allowlist ("جدا جدا"). Comparison is
// modulo attached prefixes (ال, و/ف/ب/ل/ك, transitively — "نادي",
// "النادي", "والنادي" are one word), but a strip only counts when it
// lands on a form the OTHER token also has: blindly stripping ف from
// "فريق" gives "ريق", which is a different word. The reported form is
// the longest form both tokens share ("فريق", not "ريق"). Tokens
// shorter than 3 letters are skipped ("التي التي", "لا لا").
const DUP_WORD_ALLOW = new Set(["جدا", "كثير", "كبير", "صغير", "سريع", "قوي", "طويل", "قصير", "جميل", "رائع", "مهم", "جيد", "حلو", "سعيد", "حزين", "قليل"]);
function checkDuplicatedWords(headline, body) {
  const text = normTemporalAr((headline || "") + " " + (body || ""));
  // Arabic punctuation (، ؛ ؟) sits inside the \u0600-\u06FF token class,
  // so "نادي،" tokenised as one token and never matched "النادي" (w6w25).
  // Strip leading/trailing punctuation from each token before comparing.
  const toks = [...text.matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0])
    .map((w) => w.replace(/^[\u0600-\u0605\u060C-\u061F\u066B\u066C]+|[\u0600-\u0605\u060C-\u061F\u066B\u066C]+$/g, ""))
    .filter(Boolean);
  const strip1 = (w) => {
    const out = [];
    if (w.startsWith("ال") && w.length > 4) out.push(w.slice(2));
    if ("وفبلك".includes(w[0]) && w.length > 4) out.push(w.slice(1));
    return out;
  };
  const forms = (w) => {
    const out = new Set([w]);
    const q = [w];
    for (let k = 0; k < 2 && q.length; k++) {
      const cur = q.shift();
      for (const s of strip1(cur)) if (!out.has(s)) { out.add(s); q.push(s); }
    }
    return out;
  };
  const dupForm = (a, b) => {
    const fa = forms(a), fb = forms(b);
    let best = null;
    for (const f of fa) if (fb.has(f) && (!best || f.length > best.length)) best = f;
    return best;
  };
  const bad = [];
  for (let i = 1; i < toks.length; i++) {
    const f = dupForm(toks[i - 1], toks[i]);
    if (f && f.length >= 3 && !DUP_WORD_ALLOW.has(f) && !bad.includes("dup:" + f)) bad.push("dup:" + f);
  }
  return bad.length === 0 ? { ok: true } : { ok: false, bad };
}

// Award-name gate (audit E5). A draft about an award (POTW / TOTW /
// Ballon d'Or / best player) must NAME its winner(s):
// (1) nameless — the draft reproduces none of the winners the source
// names (Latin source names are matched with the worker's own
// consonant-skeleton matcher, lenient: ج/غ folded, h dropped, ANY
// token may match, so "جوردون" matches "Gordon" and "أنتوني" matches
// "Anthony"; Arabic sources fall back to verbatim person-name
// windows from the source text, stopwords + team names excluded);
// (2) count — an XI draft claiming N players ("لاعبان", "ثلاثة
// لاعبين") must name exactly N; (3) label — an XI draft must say
// which list it is (اليويفا الرسمية / 365); (4) list-mix — a draft
// attributing the XI to 365 when the source is UEFA (or vice versa)
// mixes the two XIs, which must never happen. When the source itself
// names no winners, the check passes (fail-open: nothing to verify).
// Audit F5 (28 Nov 2026) adds (5) single-source completeness —
// when the source item parses as a full XI (exactly 11 names), the
// draft's XI must match it exactly: no omissions (Bellingham was in
// all five published MD5 XIs yet missing from the post), no additions
// (Güler was in NO published MD5 XI; Hermoso only in UEFA's expert
// XI, not a ratings XI). A blend passes (1)–(4) with a single label
// word ("الرسمية") and a list of 11 names, so only the set comparison
// kills it. Fail-open when the source XI cannot be parsed (snippet,
// roundup, Arabic source) or the draft is not list-shaped (prose
// drafts stay with the count guard). (6) top-rated claim —
// "الأعلى تقييماً: مبابي (9.5)" must name its ratings source and the
// value must match that source, and sole-top must actually be sole
// on that source (Sofascore ties Mbappé with Isak at 9.5;
// Flashscore has 9.7, WhoScored 9.69). Fail-open on the value/tie
// when the source states no ratings; the source-naming requirement
// itself never fails open.
// Grade C everywhere (re-pick, never repair — the repair preserves
// wording literally).
const AWARD_AR_MARKERS = ["لاعب الأسبوع", "لاعب الشهر", "لاعب الموسم", "التشكيلة المثالية", "تشكيلة الأسبوع", "التشكيلة الرسمية", "فريق الأسبوع", "تشكيلة الموسم", "أفضل لاعب", "جائزة أفضل", "الكرة الذهبية"];
const AWARD_XI_MARKERS = ["التشكيلة المثالية", "تشكيلة الأسبوع", "التشكيلة الرسمية", "فريق الأسبوع", "تشكيلة الموسم"];
const AWARD_EN_MARKERS = [/player of the (?:week|month|season)/i, /team of the (?:week|month|round|season)/i, /golden boot/i, /ballon d.?or/i, /named (?:the )?player of/i];
// Marker fragility (audit F5 probe): "التشكيلة الرسمية للأسبوع" does
// not contain the substring "تشكيلة الأسبوع", so on main the E5 award
// gate never even ran on the relabelled F5 draft — isAward was false
// and the blended XI passed every guard by dodging them. An XI marker
// also matches when "التشكيلة" and "الأسبوع"/"الموسم" appear within
// two words of each other ("التشكيلة الرسمية للأسبوع").
// w6w26 fix (w29-F01): the regex arms spelled the word with ه
// ("تشكيله") but normTemporalAr never folds ة→ه, so they were dead
// on ة-spelled text — the list arm was the only live one. The arms
// now match either spelling: تشكيل[ةه]. The tails are ل?اسبوع /
// ل?موسم, not الاسبوع / الموسم: after the preposition ل the article
// alif is elided in writing, so "للأسبوع" normalises to "للاسبوع"
// (ل،ل،ا،س،ب،و،ع), which does NOT contain "الاسبوع" as a substring
// — the old \S*الاسبوع tail could never match the li-form, the most
// common phrasing ("تشكيلة النجوم للموسم", "التشكيلة المميزة
// للأسبوع"). The ل? form still matches "الاسبوع"/"بالاسبوع"/
// "والاسبوع" (via \S*) and the bare "اسبوع".
function hasXiMarker(draftNorm) {
  const d = normTemporalAr(draftNorm); // idempotent: callers pass raw or normalised text
  if (AWARD_XI_MARKERS.some((m) => d.includes(normTemporalAr(m)))) return true;
  return /تشكيل[ةه](?:\s+[\u0600-\u06FF]+){0,2}\s+\S*ل?اسبوع/.test(d)
    || /تشكيل[ةه](?:\s+[\u0600-\u06FF]+){0,2}\s+\S*ل?موسم/.test(d);
}
const AWARD_COUNT_RES = [
  // Number-word counts FIRST: "ثلاثة لاعبين" contains "لاعبين", so
  // the dual pattern below must never run before these (audit E5:
  // "ثلاثة لاعبين" was read as 2).
  // Left edge (w6w26, w29-F02): a number word must start its word —
  // the bare substring matched mid-word, so "ليست لاعبة" claimed 6
  // (the "ست" inside "ليست") and "لست لاعبا" the same. The prefix
  // alternatives keep the genuine prefixed counts claiming:
  // "الثلاثة لاعبين", "الستة لاعبين", "وستة لاعبين" still claim.
  // "اربعة" is spelled without hamza on purpose: the count check
  // runs on normTemporalAr text (draftNums), where أ folds to ا —
  // the hamza spelling never matched, so "أربعة لاعبين" fell through
  // to the dual pattern and claimed 2 (w6w26 probe).
  { n: 3, re: /(?:^|[^\u0600-\u06FF]|ال|وال|و)(ثلاثة|ثلاث) لاعب/ },
  { n: 4, re: /(?:^|[^\u0600-\u06FF]|ال|وال|و)(اربعة|اربع) لاعب/ },
  { n: 5, re: /(?:^|[^\u0600-\u06FF]|ال|وال|و)(خمسة|خمس) لاعب/ },
  { n: 6, re: /(?:^|[^\u0600-\u06FF]|ال|وال|و)(ستة|ست) لاعب/ },
  // Wave 6 W2-P1-2: word counts 7-11 were missing, so "سبعة / أحد عشر
  // لاعبين" fell through to the dual pattern below and claimed 2.
  // 11 MUST precede 10: "عشر" is a suffix of "احد عشر", and the
  // left-edge guard (a space counts as a non-Arabic edge) would let
  // the 10-pattern claim "احد عشر لاعبا" as 10.
  { n: 7, re: /(?:^|[^\u0600-\u06FF]|ال|وال|و)(سبعة|سبع) لاعب/ },
  { n: 8, re: /(?:^|[^\u0600-\u06FF]|ال|وال|و)(ثمانية|ثمان) لاعب/ },
  { n: 9, re: /(?:^|[^\u0600-\u06FF]|ال|وال|و)(تسعة|تسع) لاعب/ },
  { n: 11, re: /(?:^|[^\u0600-\u06FF]|ال|وال|و)(احد عشر) لاعب/ },
  { n: 10, re: /(?:^|[^\u0600-\u06FF]|ال|وال|و)(عشرة|عشر) لاعب/ },
  // Dual (w6w26, w29-F02): "لاعبي الأسبوع/الشهر/الموسم/الجولة/الدوري"
  // is the generic plural ("players of the week"), not a count of
  // two — a period/collective noun right after the dual form vetoes
  // the claim (the nouns are normTemporalAr spellings: الاسبوع).
  // The bare dual ("لاعبان", "لاعبان من الفريق") still claims 2.
  // Residual, trio: "لاعبي هذا الأسبوع", other collective nouns.
  { n: 2, re: /(لاعبان|لاعبين|لاعبا|لاعبي)(?! +(?:الاسبوع|الشهر|الموسم|الجولة|الدوري))(?![\u0600-\u06FF])/ },
];
// w6w26 (w29-F03): "رسمي" must not match under an explicit
// negation — "التشكيلة غير الرسمية" used to satisfy the label gate
// (a draft disclaiming official status named no list). The
// lookbehinds veto غير/ليس/ليست immediately before رسمي, allowing
// the optional ال of "الرسمية" in between ("غير الرسمية" — the ال
// sits between the negation and رسمي, so a bare (?<!غير ) lookbehind
// never fires). Shape matters: the optional ال is grouped with ITS
// trailing space, (?:ال\s*)? — a bare \s*ال?\s* misbehaves in V8
// lookbehind (it stops matching the no-ال case; probe-verified in
// work/wave6/w6w26/dbg2.mjs). A draft that also names a real label
// (يويفا, 365, ...) still passes via that alternative. Draft text
// here is normTemporalAr output.
const AWARD_LABEL_RE = /(يويفا|(?<!غير\s*(?:ال\s*)?)(?<!ليس\s*(?:ال\s*)?)(?<!ليست\s*(?:ال\s*)?)رسمي|365|فوت موب|فوتموب|سوفا سكور|سوفاسكور|لايف سكور|لايفسكور|فلاش سكور|فلاشسكور|هو سكورد|هوسكورد|fotmob|sofascore|livescore|flashscore|whoscored)/;
const AWARD_NAME_STOP = new Set(["the", "champions", "league", "player", "team", "week", "month", "season", "award", "awards", "club", "cup", "football", "soccer", "news", "breaking", "live", "official", "uefa", "fifa", "caf", "golden", "boot", "ballon", "dor", "year", "years", "world", "europa", "conference", "premier", "serie", "bundesliga", "ligue", "la", "liga", "group", "stage", "matchday", "round"]);
let _awardTeamLatin = null;
function awardTeamLatin() {
  if (!_awardTeamLatin) {
    _awardTeamLatin = new Set();
    for (const [en] of MATCH_TEAMS_EN) _awardTeamLatin.add(normLatin(en));
  }
  return _awardTeamLatin;
}
function extractAwardLatinNames(item) {
  // w6w26: the title/description join needs a sentence boundary —
  // with a bare space, a capitalised run spans the join and the
  // trailing title name merges with the description's first words
  // ("Jude Bellingham" + "Real Madrid ..." became the phantom name
  // "Jude Bellingham Real Madrid"), which broke the exact-11
  // extractSourceXi gate. A period can never occur inside a name.
  const src = (item?.title || "") + " . " + slotSourceText(item || {});
  const phrases = src.match(/\p{Lu}\p{Ll}{2,}(?: \p{Lu}\p{Ll}{2,})+/gu) || [];
  const out = [];
  for (const p of phrases) {
    const norm = normLatin(p);
    if (awardTeamLatin().has(norm)) continue;
    const toks = norm.split(/[^a-z0-9]+/).filter(Boolean);
    if (toks.length < 2) continue;
    if (toks.some((t) => AWARD_NAME_STOP.has(t))) continue;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}
function awardSkel(s) { return String(s || "").replace(/j/g, "g").replace(/h/g, ""); }
function awardNameMatches(arWindow, latinName) {
  // Audit F5: also try the no-ال-strip skeletons ("أليسون" reads as
  // "اليسون" after normTemporalAr and loses its L) and fold ز→س /
  // ق→ك (Arabic writes Latin S as ز in "روزاريو"/"إيزاك" and Latin K
  // as ق in "شرقي" for Cherki). Only adds matches — a draft naming
  // nobody still scores named=0.
  const fold = (t) => awardSkel(t).replace(/z/g, "s").replace(/q/g, "k");
  const at = [...arNameSkeleton(arWindow), ...arNameSkeletonKeepAl(arWindow)].map(fold);
  const lt = latinNameSkeleton(latinName).map(fold);
  for (const na of at) {
    if (na.length < 2) continue;
    for (const nl of lt) {
      if (nl.length < 2) continue;
      if (skelTokenMatch(na, nl)) return true;
    }
  }
  return false;
}
// Arabic-source fallback stopwords: function words, football generics
// ("نجم", "مهاجم" — the nameless audit drafts hide behind those),
// common verbs, number words, months. The set is stored in normArKey
// form (أ→ا, ة→ه, ى→ي) and every lookup normalises the same way —
// a raw "الأسبوع" entry would never match the normalised "الاسبوع"
// token, which let the word "week" itself count as a name (audit E5
// probe: the Arabic-source nameless draft passed on "متفوقا" and
// "الاسبوع" before this was fixed).
const AWARD_AR_STOP_RAW = ["في", "من", "إلى", "على", "أن", "إن", "كان", "كانت", "هذا", "هذه", "الذي", "التي", "ما", "لا", "لم", "لن", "قد", "هو", "هي", "هم", "نحن", "مع", "بعد", "قبل", "عند", "بين", "دون", "غير", "كل", "أي", "أو", "ثم", "كما", "لكن", "حيث", "منذ", "حتى", "عن", "لدى", "نحو", "ضد", "خلال", "أمام", "خلف", "فوق", "تحت", "بلا", "سوى", "إذا", "عندما", "بينما", "رغم", "مباراة", "المباراة", "مباريات", "فريق", "الفريق", "نادي", "النادي", "منتخب", "المنتخب", "دوري", "الدوري", "بطولة", "البطولة", "هدف", "الهدف", "أهداف", "جولة", "الجولة", "موسم", "الموسم", "لاعب", "اللاعب", "لاعبين", "لاعبان", "مدرب", "المدرب", "حارس", "دفاع", "هجوم", "وسط", "تشكيلة", "التشكيلة", "جائزة", "الجائزة", "أسبوع", "الأسبوع", "شهر", "الشهر", "كرة", "الكرة", "ذهبية", "الذهبية", "أفضل", "نجم", "النجم", "نجوم", "مهاجم", "المهاجم", "لاعبة", "اللاعبة", "نجمة", "النجمة", "قائد", "القائد", "قائدة", "كابتن", "مرمى", "شباك", "ملعب", "الملعب", "جماهير", "الجماهير", "نتيجة", "النتيجة", "فوز", "الفوز", "خسارة", "الخسارة", "تعادل", "التعادل", "صدارة", "الصدارة", "ترتيب", "الترتيب", "نقاط", "النقاط", "تصفيات", "نهائي", "النهائي", "نصف", "ربع", "أوروبا", "أبطال", "سجل", "سجلت", "فاز", "فازت", "خسر", "خسرت", "قاد", "قادت", "أعلن", "أعلنت", "أكد", "قال", "قالت", "أضاف", "حقق", "حققت", "تألق", "شارك", "شاركت", "لعب", "لعبت", "غاب", "غابت", "عاد", "عادت", "انتقل", "وقع", "وقعت", "جدد", "توج", "توجت", "نال", "نالت", "حصد", "حصل", "حصلت", "قدم", "قدمت", "ساهم", "اختير", "تم", "يتم", "جرت", "أقيمت", "واحد", "واحدة", "اثنان", "اثنين", "ثلاثة", "ثلاث", "أربعة", "أربع", "خمسة", "خمس", "ستة", "ست", "سبعة", "سبع", "ثمانية", "ثمان", "تسعة", "تسع", "عشرة", "عشر", "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر", "متفوق", "متفوقا", "متفوقة", "تفوق", "الماضي", "الماضية", "الجاري", "المقبل", "المقبلة", "الحالي", "الحالية", "السابق", "السابقة", "الأخير", "الأخيرة", "القادم", "القادمة", "تألقه", "ثنائيته", "ثنائية", "ثلاثية", "رباعية", "خماسية"];
const AWARD_AR_STOP = new Set(AWARD_AR_STOP_RAW.map((w) => normArKey(w)));
let _awardTeamAr = null;
function awardTeamAr() {
  if (!_awardTeamAr) {
    _awardTeamAr = new Set();
    for (const [phrase] of MATCH_TEAMS_AR) {
      for (const part of String(phrase).split("|")) _awardTeamAr.add(normArKey(part.trim()));
    }
    for (const org of STORY_ORGS_AR) for (const a of org.aliases) _awardTeamAr.add(normArKey(a));
  }
  return _awardTeamAr;
}
let _awardTeamArToks = null;
function awardTeamArToks() {
  if (!_awardTeamArToks) {
    _awardTeamArToks = new Set();
    for (const w of awardTeamAr()) for (const t of w.split(/\s+/).filter(Boolean)) _awardTeamArToks.add(t);
  }
  return _awardTeamArToks;
}
function extractAwardArWindows(text) {
  // w6w26: window within one sentence/list segment, never across
  // sentence or list punctuation. The old whole-text token stream
  // joined the last token of one sentence to the first token of the
  // next, forging phantom person windows: "…إلى محمد. صلاح كان…"
  // produced the window "محمد صلاح", and "محمد صلاح – أحمد علي"
  // produced "صلاح أحمد" — either one counts as a reproduced name
  // in the Arabic-source nameless check. A real person name never
  // spans . ! … , ; : – —, so segmenting cannot lose a real window.
  // Deliberately NOT split on ، ؛ ؟ (U+060C/U+061B/U+061F): they sit
  // inside the [\u0600-\u06FF] token range, so they glue to their
  // token and can never forge a clean-name window (probe-verified);
  // and NOT on newlines, where a real name could wrap mid-name.
  const out = new Set();
  for (const seg of normTemporalAr(text).split(/[.!…,:;–—]+/)) {
    const toks = [...seg.matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
    for (let i = 0; i + 1 < toks.length; i++) {
      if (AWARD_AR_STOP.has(normArKey(toks[i])) || AWARD_AR_STOP.has(normArKey(toks[i + 1]))) continue;
      const w = toks[i] + " " + toks[i + 1];
      if (awardTeamAr().has(normArKey(w))) continue;
      out.add(normArKey(w));
    }
  }
  return out;
}
// Shared person-name matching (audit F7, 28 Nov 2026): how many of the
// persons the source names does the Arabic draft reproduce? Returns
// { named, sourceCount } where sourceCount is how many persons the
// source names at all (0 = the source names nobody). Latin sources:
// capitalised multi-word phrases (team names + generics excluded),
// matched with the worker's own lenient skeleton matcher (any token
// may match) or as a Latin draft phrase. Arabic sources: verbatim
// person-name windows from the source text (stopwords + team names
// excluded), falling back to a distinctive single token. This is
// verbatim the E5 checkAwardNames §(1) logic, factored out so the
// renewal/appointment guard (checkNamedPersonRequired, below) shares
// it instead of duplicating it — checkAwardNames behaviour is
// unchanged (its §(1) now calls this; the E5 suite pins it).
function countNamedSourcePersons(headline, body, item) {
  const draft = normTemporalAr((headline || "") + " " + (body || ""));
  const srcEn = (item?.title || "") + " " + slotSourceText(item || {});
  const latinNames = extractAwardLatinNames(item);
  // Surname-only source names (audit F5 probe): ratings lists print
  // "Bellingham 8.9", so extractAwardLatinNames (2+ tokens) sees
  // only "Logan Costa" in a Sofascore XI and a draft sharing 5
  // players with it scores named=0 — refused as nameless for the
  // wrong reason. The "Name rating" pairs supply the missing names;
  // the XI-set check below is the one that must judge the draft.
  for (const [norm, r] of extractSourceRatings(srcEn)) {
    if (!latinNames.some((n) => normLatin(n) === norm)) latinNames.push(r.name);
  }
  let named = 0;
  if (latinNames.length > 0) {
    const draftLatin = ((headline || "") + " " + (body || "")).match(/\p{Lu}\p{Ll}{2,}(?: \p{Lu}\p{Ll}{2,})+/gu) || [];
    const draftArToks = [...draft.matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
    const windows = [];
    for (let i = 0; i < draftArToks.length; i++) {
      windows.push(draftArToks[i]);
      if (i + 1 < draftArToks.length) windows.push(draftArToks[i] + " " + draftArToks[i + 1]);
    }
    for (const ln of latinNames) {
      let hit = windows.some((w) => awardNameMatches(w, ln));
      if (!hit) hit = draftLatin.some((dl) => {
        const a = normLatin(dl), b = normLatin(ln);
        return a === b || a.includes(b) || b.includes(a);
      });
      if (hit) named++;
    }
    return { named, sourceCount: latinNames.length };
  }
  // Arabic-source fallback: the draft must reproduce a person-name
  // window (or a distinctive single token, >= 5 letters, not a
  // stopword or team token) from the source text.
  const srcWins = extractAwardArWindows(srcEn);
  const draftWins = extractAwardArWindows(draft);
  for (const w of draftWins) if (srcWins.has(w)) named++;
  let sourceCount = srcWins.size;
  if (named === 0) {
    const srcSingles = new Set([...normTemporalAr(srcEn).matchAll(/[\u0600-\u06FF]{5,}/g)].map((m) => normArKey(m[0])).filter((t) => !AWARD_AR_STOP.has(t) && !awardTeamArToks().has(t)));
    sourceCount = Math.max(sourceCount, srcSingles.size);
    for (const t of [...draft.matchAll(/[\u0600-\u06FF]{5,}/g)].map((m) => normArKey(m[0]))) {
      if (srcSingles.has(t)) { named++; break; }
    }
  }
  return { named, sourceCount };
}
// ---- Audit F5 (28 Nov 2026): single-source TOTW completeness + top-rated claim ----
// The five ratings providers the worker recognises as a ratings
// source. Arabic forms are the transliterations the Arabic-only
// draft can carry ("فوت موب", "سوفا سكور", ...); Latin forms cover a
// draft that kept the provider name in Latin.
const AWARD_RATING_SOURCES = [
  { key: "fotmob", latin: /fotmob/i, ar: ["فوت موب", "فوتموب"] },
  { key: "sofascore", latin: /sofascore/i, ar: ["سوفا سكور", "سوفاسكور"] },
  { key: "livescore", latin: /livescore/i, ar: ["لايف سكور", "لايفسكور"] },
  { key: "flashscore", latin: /flashscore/i, ar: ["فلاش سكور", "فلاشسكور"] },
  { key: "whoscored", latin: /whoscored/i, ar: ["هو سكورد", "هوسكورد"] },
];
// "Name 9.5" pairs in a source text (TOTW articles list a rating per
// player; match reports list ratings the same way). A name may carry
// an optional parenthetical club — "Mbuyamba (LASK) 8.4". Team names
// and generic words are filtered out the same way as in
// extractAwardLatinNames. Returns Map normLatin(name) -> {name, rating}
// (first occurrence wins). Pure function.
function extractSourceRatings(text) {
  const out = new Map();
  const re = /(\p{Lu}\p{Ll}{2,}(?: \p{Lu}\p{Ll}{2,})?)(?: \([^)]*\))?\s+(\d{1,2}\.\d{1,2})/gu; // Wave 6 W2-P1-3: two decimals — WhoScored-style ratings carry them (9.69 vs 9.60); one decimal collapsed both to 9.6, a false tie.
  for (const m of String(text || "").matchAll(re)) {
    const name = m[1];
    const norm = normLatin(name);
    if (awardTeamLatin().has(norm)) continue;
    const toks = norm.split(/[^a-z0-9]+/).filter(Boolean);
    if (toks.length === 0) continue;
    if (toks.some((t) => AWARD_NAME_STOP.has(t))) continue;
    if (!out.has(norm)) out.set(norm, { name, rating: parseFloat(m[2]) });
  }
  return out;
}
// Parse the source item's XI, or null when it cannot be parsed
// (fail-open). Parseable = the item is a TOTW article (English "Team
// of the Week/Month/Round/Season" in title/description, or "تشكيلة"
// in an Arabic source) AND the union of its full Latin names and its
// "Name rating" pairs is exactly 11 distinct players. The rating
// pairs matter because ratings lists print surnames only ("Alisson
// 8.6", "Nusa 9.0", "Buchanan 8.4") — the full-name extractor alone
// sees only "Logan Costa" there. A snippet, a roundup, or an article
// that names extra players in prose yields != 11 and fails open.
const AWARD_TOTW_SRC_RE = /team of the (?:week|month|round|season)/i;
function extractSourceXi(item) {
  const src = (item?.title || "") + " " + slotSourceText(item || {});
  const isTotwSrc = AWARD_TOTW_SRC_RE.test(src) || /تشكيل[ةه]/.test(normTemporalAr(src));
  if (!isTotwSrc) return null;
  const byNorm = new Map();
  for (const n of extractAwardLatinNames(item)) byNorm.set(normLatin(n), n);
  const ratings = extractSourceRatings(src);
  for (const [norm, r] of ratings) if (!byNorm.has(norm)) byNorm.set(norm, r.name);
  if (byNorm.size !== 11) return null;
  return { names: [...byNorm.values()], ratings };
}
// Skeleton-subsequence helper for the XI matcher (audit F5): the
// shorter skeleton (>= 3 chars) must appear in order inside the
// longer one — "bkn" inside "bshn" is false, but inside the "sh"->"k"
// variant "bkn" it is true (exact equality, handled by the caller).
function _skelSubseq(short, long) {
  if (!short || !long || short.length < 3) return false;
  let j = 0;
  for (let i = 0; i < long.length && j < short.length; i++) if (long[i] === short[j]) j++;
  return j === short.length;
}
// Surname-primary XI matching (audit F5 probes): the E5 lenient
// ANY-token rule conflates first names ("أنتوني" matches both
// "Anthony" and "Nathan" — both skeletonize to "ntn", so Gordon
// stood in for Ngoy) and near-identical surnames ("فيرنانديز" vs
// "هيرنانديز" differ by one consonant). A draft player matches a
// source player iff their SURNAMES match (last token). When the
// source name is a single token ("Alisson", "Nusa", "Isak" —
// ratings lists print surnames only), the draft's first OR last
// token may match it. Folds, XI-check only — the scorer matcher is
// untouched: (i) no leading-ال strip — "أليسون" reads as "اليسون"
// after normTemporalAr and arNameSkeleton strips its L ("lsn" ->
// "ysn"); (ii) ز for Latin S — "روزاريو" (rzr) vs "Rosario" (rsr),
// "إيزاك" (zk) vs "Isak" (sk); (iii) Latin "ch"->"sh" swallows the
// K Arabic writes — "بوكانان" (bkn) vs "Buchanan" (bshn), so a
// "sh"->"k" Latin variant is tried too. "≈" is exact equality or
// subsequence (either way); 2-letter skeletons must be exactly
// equal — a 2-letter subsequence would match anything.
function arNameSkeletonKeepAl(name) {
  const toks = String(name || "").replace(/[^\u0621-\u064A\u066E-\u06D3\s]/g, " ").split(/\s+/).filter(Boolean);
  return toks.map((t) => {
    let out = "";
    [...t].forEach((ch, i) => {
      if (i > 0 && (ch === "ي" || ch === "و")) return; // vocalic, dropped
      const m = AR_SKEL_MAP[ch];
      if (m) out += m;
    });
    return dedupeConsonants(out);
  }).filter(Boolean);
}
function _skelEqOrSubseq(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 3) return false;
  return _skelSubseq(a, b) || _skelSubseq(b, a);
}
function xiNameMatches(arName, latinName) {
  // NOTE: the E5 lenient ANY-token rule is deliberately NOT used
  // here — it conflates first names (Anthony/Nathan) and
  // near-identical surnames (Fernandes/Hernandez). Only the surname
  // rule below decides.
  // Fold (XI-check only): j→g, ز→s, ق→k — but 'h' is KEPT, unlike
  // awardSkel: awardSkel strips 'h', so Latin "ch"->"sh" becomes
  // "s" and the "sh"->"k" variant below can never be built
  // ("Buchanan" skeletons to "bsn", never "bkn").
  const fold = (s) => s.replace(/j/g, "g").replace(/z/g, "s").replace(/q/g, "k");
  const arToks = arNameSkeleton(arName).map(fold);
  const arToksKeepAl = arNameSkeletonKeepAl(arName).map(fold);
  const latRaw = latinNameSkeleton(latinName);
  const latToks = latRaw.map(fold);
  if (arToks.length === 0 || latToks.length === 0) return false;
  const arLast = new Set([...arToks.slice(-1), ...arToksKeepAl.slice(-1)]);
  const arFirst = new Set([...arToks.slice(0, 1), ...arToksKeepAl.slice(0, 1)]);
  const latLast = new Set();
  for (const t of latToks) { latLast.add(t); latLast.add(t.replace(/sh/g, "k")); }
  if (latToks.length === 1) {
    // Surname-only source ("Alisson", "Nusa"): the draft's first or
    // last token may match it.
    for (const a of [...arLast, ...arFirst]) for (const l of latLast) if (_skelEqOrSubseq(a, l)) return true;
    return false;
  }
  for (const a of arLast) for (const l of latLast) if (_skelEqOrSubseq(a, l)) return true;
  return false;
}
// Draft-side XI extraction: the list-shaped player names in the
// draft ("أليسون بيكر (ليفربول)" lines, comma/newline separated).
// Parenthetical clubs are stripped first; the headline segment
// ("تشكيلة الأسبوع ... حسب التقييمات"), the top-rated line and
// position headers are skipped; leading position words ("الدفاع:",
// "حارس المرمى") are stripped before taking the first two tokens.
// A one-token segment is kept only when it skeleton-matches a source
// XI name (surname-only listings: "جادو", "بوكانان") — a stray word
// cannot smuggle itself in that way. Returns null when fewer than 5
// players parse (prose draft, not list-shaped — fail open).
const AWARD_XI_SEG_SKIP = ["تشكيل", "الاسبوع", "الجولة", "الاعلي", "تقييم", "حسب", "دوري", "ابطال", "اوروبا"];
const AWARD_XI_POS_LEAD = ["حارس", "حراسه", "مرمي", "دفاع", "وسط", "هجوم", "خط"];
function extractDraftXiPlayers(headline, body, sourceNames = []) {
  const text = normTemporalAr((headline || "") + "\n" + (body || ""));
  const clean = text.replace(/\([^)]*\)/g, " ");
  const out = [];
  const stopish = (t) => {
    const k = normArKey(t).replace(/^ال/, "");
    return AWARD_AR_STOP.has(k) || awardTeamArToks().has(k) || AWARD_AR_STOP.has(normArKey(t)) || awardTeamArToks().has(normArKey(t));
  };
  for (const seg of clean.split(/[\n،,;؛:.\-]/)) {
    const toks = [...seg.matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
    if (toks.length === 0) continue;
    if (AWARD_XI_SEG_SKIP.some((w) => toks.join(" ").includes(w))) continue;
    let i = 0;
    while (i < toks.length && AWARD_XI_POS_LEAD.some((p) => normArKey(toks[i]) === normArKey(p) || normArKey(toks[i]) === normArKey("ال" + p))) i++;
    const rest = toks.slice(i);
    if (rest.length === 0) continue;
    if (rest.length === 1) {
      if (stopish(rest[0])) continue;
      // Surname-only: keep only on a source-XI match.
      if (sourceNames.some((ln) => xiNameMatches(rest[0], ln))) {
        if (!out.includes(rest[0])) out.push(rest[0]);
      }
      continue;
    }
    const name = rest.slice(0, 2);
    if (name.some((t) => stopish(t))) continue;
    const n = name.join(" ");
    if (!out.includes(n)) out.push(n);
  }
  return out.length >= 5 ? out : null;
}
// Top-rated claim check (audit F5). A draft saying "الأعلى تقييماً:
// <player> (<rating>)" must (a) name its ratings source in the draft
// (FotMob/Sofascore/LiveScore/Flashscore/WhoScored, Arabic or Latin —
// the F5 post named none, so the claim was unverifiable as written),
// (b) not contradict the source item's provider when the item names
// one (tolerant: only fires when the item names provider(s) and none
// of them is the draft's), and (c) when the source states ratings,
// the value must match that source for the player and the player
// must actually be sole-top on it (a tie refuses unless the draft
// says joint: "مناصفة"/"بالتساوي"/"مشترك"). (c) fails open when the
// source states no rating for the player. Returns {ok:true} or
// {ok:false, bad:[...]}. Pure function.
const AWARD_TOPRATED_RE = /الاعلي تقييما/;
const AWARD_JOINT_RE = /مناصفة|بالتساوي|مشترك|بالاشتراك/;
function draftRatingSource(draftNorm, draftRaw) {
  for (const s of AWARD_RATING_SOURCES) {
    if (s.latin.test(draftRaw)) return s.key;
    for (const a of s.ar) if (draftNorm.includes(normTemporalAr(a))) return s.key;
  }
  return null;
}
function checkTopRatedClaim(headline, body, item) {
  const draftNorm = normTemporalAr((headline || "") + " " + (body || ""));
  if (!AWARD_TOPRATED_RE.test(draftNorm)) return { ok: true };
  const draftRaw = (headline || "") + " " + (body || "");
  // The claim's source is the provider named in the top-rated line
  // itself ("الأعلى تقييماً حسب فلاش سكور: ..."); when the line
  // names none, the post's own label is the source (a post headed
  // "حسب تقييمات فلاش سكور" attributes its top rating to Flashscore
  // too). The line is searched first so a draft naming two providers
  // does not pick whichever happens to come first in list order.
  const tpAt = draftNorm.search(AWARD_TOPRATED_RE);
  const tpLine = tpAt >= 0 ? draftNorm.slice(tpAt) : draftNorm;
  const srcKey = draftRatingSource(tpLine, tpLine) || draftRatingSource(draftNorm, draftRaw);
  if (!srcKey) return { ok: false, bad: ["award:toprated-no-source"] };
  const srcEn = (item?.title || "") + " " + slotSourceText(item || {});
  const itemKeys = AWARD_RATING_SOURCES.filter((s) => s.latin.test(srcEn) || s.ar.some((a) => normTemporalAr(srcEn).includes(normTemporalAr(a)))).map((s) => s.key);
  if (itemKeys.length > 0 && !itemKeys.includes(srcKey)) return { ok: false, bad: ["award:toprated-source-mismatch"] };
  // Value: the first "Name (rating)" after the top-rated phrase — the
  // phrase may carry a source clause first ("الأعلى تقييماً حسب فلاش
  // سكور: كيليان مبابي (9.7)"), so the name is the 1–2 Arabic tokens
  // immediately before the parenthesised rating, not the words right
  // after the phrase.
  const tp = draftNorm.match(AWARD_TOPRATED_RE);
  const after = tp ? draftNorm.slice(tp.index + tp[0].length) : "";
  const m = after.match(/([\u0600-\u06FF]+(?: [\u0600-\u06FF]+)?)\s*\((\d{1,2}\.\d{1,2})\)/); // Wave 6 W2-P1-3: two decimals (see extractSourceRatings) — a draft claiming (9.69) must actually be value-checked, not silently passed.
  if (!m) return { ok: true }; // no numeric value claimed: source naming is all we can check
  const claimedName = m[1].trim();
  const claimed = parseFloat(m[2]);
  const ratings = extractSourceRatings(srcEn);
  let claimedNorm = null, claimedEntry = null;
  for (const [norm, r] of ratings) {
    if (awardNameMatches(claimedName, r.name)) { claimedNorm = norm; claimedEntry = r; break; }
  }
  if (!claimedEntry) return { ok: true }; // source does not rate the player: fail open
  if (Math.abs(claimedEntry.rating - claimed) > 0.001) return { ok: false, bad: ["award:toprated-value"] };
  const joint = AWARD_JOINT_RE.test(draftNorm);
  for (const [norm, r] of ratings) {
    if (norm === claimedNorm) continue;
    if (r.rating > claimed) return { ok: false, bad: ["award:toprated-not-top"] };
    if (r.rating === claimed && !joint) return { ok: false, bad: ["award:toprated-tie"] };
  }
  return { ok: true };
}
function checkAwardNames(headline, body, item) {
  const draft = normTemporalAr((headline || "") + " " + (body || ""));
  const draftNums = normDigitsStr(draft);
  const srcEn = (item?.title || "") + " " + slotSourceText(item || {});
  const isAwardDraft = AWARD_AR_MARKERS.some((m) => draft.includes(normTemporalAr(m))) || hasXiMarker(draft);
  const srcAwardEn = AWARD_EN_MARKERS.some((re) => re.test(srcEn));
  const isAward = isAwardDraft || (srcAwardEn && /(جائزه|الافضل|توج)/.test(normArKey(draft)));
  // A bare top-rated line with no award marker still gets the claim
  // check (audit F5 §6) — it must not dodge it by omitting the XI.
  const tr = checkTopRatedClaim(headline, body, item);
  if (!isAward) return tr.ok ? { ok: true } : { ok: false, reason: "award-toprated", bad: tr.bad };
  const isXi = hasXiMarker(draft) || /team of the (?:week|month|round|season)/i.test(srcEn);
  // (1) Named winners: distinct source names the draft reproduces.
  const { named } = countNamedSourcePersons(headline, body, item);
  if (named === 0) return { ok: false, reason: "award-nameless", bad: ["award:nameless"] };
  if (isXi) {
    // (2) Count: a claimed player count must equal the named players.
    let claimed = null;
    for (const c of AWARD_COUNT_RES) {
      // W2-P1-1: a bare dual right after digits ("5 لاعبين") is a DIGIT
      // claim, not a word count of two — the digit-claim logic below
      // (w32-F02) owns that occurrence. The old code let the dual claim
      // it as 2, so deleting the digit fallback alone moved the
      // scene-setting 5 from claimed-5 to claimed-2. Only a dual with
      // no digit directly before it claims 2.
      if (c.n === 2) {
        const dualRe = new RegExp(c.re.source, "g");
        let found = false;
        for (const dm of draftNums.matchAll(dualRe)) {
          if (!/\d\s*$/.test(draftNums.slice(0, dm.index))) { found = true; break; }
        }
        if (found) { claimed = 2; break; }
        continue;
      }
      if (c.re.test(draftNums)) { claimed = c.n; break; }
    }
    // w32-F02: the FIRST digits+لاعب in the draft is not necessarily the
    // count claim — a scene-setting sentence ("شارك 5 لاعبين …") can
    // precede the XI statement ("وتضم التشكيلة … 3 لاعبين"). Prefer the
    // first digits+لاعب at or after the first تشكيل mention in the BODY
    // (the headline can name the XI too, so it must not anchor the
    // search); fall back to the first match when the body never names
    // the XI (old behaviour).
    // Wave 6 W2-P1-1: the old `|| digitMatches[0]` fallback undid that
    // rule — when the body DOES name the XI but the only digits+لاعب
    // is the pre-XI scene-setting number, find returns undefined and
    // the fallback handed back that number as the claimed count. No
    // fallback: with an XI named, a digits+لاعب before it is NOT a
    // count claim (claimed stays at the word-count value, or null).
    const digitMatches = [...draftNums.matchAll(/(\d+)\s*لاعب/g)];
    const headLen = normDigitsStr(normTemporalAr(headline || "")).length;
    const bodyXiAt = draftNums.indexOf("تشكيل", headLen + 1);
    const xiAt = bodyXiAt === -1 ? -1 : bodyXiAt;
    const digitClaim = digitMatches.find((m) => xiAt === -1 || (m.index ?? 0) >= xiAt);
    if (digitClaim) claimed = +digitClaim[1];
    if (claimed !== null && claimed !== named) return { ok: false, reason: "award-count", bad: ["award:count-claimed-" + claimed + "-named-" + named] };
    // (3) Label: an XI post must say which list it is.
    if (!AWARD_LABEL_RE.test(draft)) return { ok: false, reason: "award-unlabelled", bad: ["award:unlabelled-xi"] };
    // (4) List-mix: the draft must not attribute the XI to the other list.
    const srcLow = srcEn.toLowerCase();
    const srcHas365 = srcLow.includes("365");
    // w32-F01: "official" is a substring of "unofficial", and "رسمي" of
    // "غير رسمي" — a negated official is not official. The EN arm uses a
    // word boundary so "unofficial" never counts; the AR arm is guarded
    // by the غير/ليس/ليست negation (same guard as the AWARD_LABEL_RE fix
    // in open PR #142).
    const srcUnofficial = /(غير|ليس|ليست)\s+(?:ال)?رسمي/.test(normTemporalAr(srcEn));
    const srcOfficial = !srcUnofficial && (/uefa|\bofficial/.test(srcLow) || /يويفا|رسمي/.test(normTemporalAr(srcEn)));
    const draftHas365 = draft.includes("365");
    const draftOfficial = /(يويفا|رسمي)/.test(draft) && !/(غير|ليس|ليست)\s+(?:ال)?رسمي/.test(draft);
    const itemRatingKeys = AWARD_RATING_SOURCES.filter((s) => s.latin.test(srcEn) || s.ar.some((a) => normTemporalAr(srcEn).includes(normTemporalAr(a)))).map((s) => s.key);
    if ((draftHas365 && !srcHas365) || (draftOfficial && srcHas365 && !srcOfficial) || (draftOfficial && !srcOfficial && itemRatingKeys.length > 0)) return { ok: false, reason: "award-list-mix", bad: ["award:list-mix"] };
    // (4b) Ratings-label mix (audit F5): a draft labelled with one
    // ratings provider while the source item names another provider
    // (or is UEFA's official, expert-picked list — "حسب تقييمات فوت
    // موب" on a UEFA source attributes an expert XI to a ratings
    // provider). The XI-set check below is the backstop when the
    // item names no provider at all. The key is read from the draft
    // BEFORE the top-rated line: the XI label and the top-rated
    // source are independent claims (an XI by Flashscore can carry a
    // FotMob top rating), so the top-rated line's provider must not
    // be mistaken for the XI's.
    const xiLabelNorm = draft.split(AWARD_TOPRATED_RE)[0];
    const draftKey = draftRatingSource(xiLabelNorm, xiLabelNorm);
    if (draftKey) {
      if ((itemRatingKeys.length > 0 && !itemRatingKeys.includes(draftKey)) || srcOfficial) return { ok: false, reason: "award-list-mix", bad: ["award:list-mix-ratings"] };
    }
    // (5) Single-source completeness (audit F5): when the source item
    // parses as a full XI, the draft's XI must be that XI exactly.
    const xi = extractSourceXi(item);
    if (xi) {
      const draftXi = extractDraftXiPlayers(headline, body, xi.names);
      if (draftXi) {
        const missing = xi.names.filter((ln) => !draftXi.some((dp) => xiNameMatches(dp, ln)));
        const extra = draftXi.filter((dp) => !xi.names.some((ln) => xiNameMatches(dp, ln)));
        if (missing.length || extra.length) return { ok: false, reason: "award-xi-mismatch", bad: ["award:xi-mismatch:missing-" + missing.length + ":extra-" + extra.length] };
      }
    }
  }
  // (6) Top-rated claim (audit F5): value + sole-top on the named source.
  if (!tr.ok) return { ok: false, reason: "award-toprated", bad: tr.bad };
  return { ok: true };
}

// Named-person guard (audit F7, 28 Nov 2026): the E5 award-nameless
// guard never fired on a nameless RENEWAL because it only fires on
// award markers — the 19:41Z Real Madrid renewal post
// (122115030741518080, "مدّد نادي ريال مدريد عقداً جديداً لأحد أبرز
// نجومه رسمياً") contains no award marker and its source
// (realmadrid.com: "Brahim Díaz ... extend the contract ... until
// June 30, 2031") matches no AWARD_EN_MARKER, so checkAwardNames
// returned {ok:true} without ever looking at names — proven by
// reproduction (checkAwardNames + checkWriterMeaning both {ok:true}
// on the verbatim post). The story class is NOT the gap:
// storyClasses(source) already yields ["contract"]
// (STORY_EVENT_CLASSES "contract" + STORY_PERSON_CLASSES) — the
// class exists but no nameless guard ever consults it. This guard
// does: a renewal or appointment post whose source names a specific
// person must name that person in the draft. Renewal detection is
// tanwin-safe ("عقداً جديداً" normalises to "عقدا جديدا", so both
// forms are markers) and mirrors the award pattern (draft markers,
// or an English renewal source + a contract word in the draft).
// Appointment detection reuses checkAppointmentRecency's own
// newness test (APPOINTMENT_NEWNESS_RE / APPOINTMENT_ROLE_NEW_RE),
// which checks recency but never required a name. Fail-CLOSED when
// the source names a person (the draft must reproduce one — shared
// countNamedSourcePersons matcher); fail-OPEN only when the source
// itself names nobody (sourceCount === 0 — nothing to verify, e.g.
// a single-name-only source the extractor cannot see). Grade C
// (re-pick, never repair — the repair preserves wording literally).
// KNOWN LIMIT: the Arabic-source fallback counts ANY shared name
// window as "named" (the E5 looseness) — a generic shared phrase
// such as "عقد جديد" can pass a nameless Arabic-source draft. Latin
// sources (the usual news-leg case) are exact.
const RENEWAL_AR_MARKERS = ["تجديد العقد", "تمديد العقد", "تجديد عقده", "تمديد عقده", "جدد عقده", "مدد عقده", "يجدد عقده", "يمدد عقده", "عقدا جديدا", "عقد جديد", "وقع عقدا جديدا", "وقع عقد جديد"];
// w6w29: the marker list is contiguous phrases only, so the most natural
// renewal phrasings miss it ("جدد النادي عقده", "مدد النادي عقد لاعبه" —
// club/agent words sit between verb and عقد). Regex fallback: renewal
// verb + عقد within 0-3 words. No \b (wrong for Arabic terms); \s/\S
// only. Runs on the normTemporalAr draft, so forms are already normalised.
const RENEWAL_AR_RE = /(جدد|مدد|يجدد|يمدد|تجديد|تمديد|وقع)\s+(?:\S+\s+){0,3}عقد/;
const RENEWAL_EN_MARKERS = [/contract extension/i, /extend(?:s|ed)? (?:his |her |their |the )?contract/i, /renew(?:s|ed)? (?:his |her |their )?contract/i, /\brenewal\b/i, /new contract/i, /sign(?:s|ed)? (?:a )?new deal/i, /agreed (?:a )?new (?:deal|contract)/i];
function checkNamedPersonRequired(headline, body, item) {
  const draft = normTemporalAr((headline || "") + " " + (body || ""));
  const srcEn = (item?.title || "") + " " + slotSourceText(item || {});
  const isRenewalDraft = RENEWAL_AR_MARKERS.some((m) => draft.includes(normTemporalAr(m))) || RENEWAL_AR_RE.test(draft);
  const srcRenewalEn = RENEWAL_EN_MARKERS.some((re) => re.test(srcEn));
  const isRenewal = isRenewalDraft || (srcRenewalEn && /(عقد|تجديد|تمديد|مدد|جدد)/.test(normArKey(draft)));
  const claimsNewAppt = APPOINTMENT_NEWNESS_RE.test(draft) ||
    (APPOINTMENT_ROLE_NEW_RE.test(draft) && /(الجديد|الجديدة|جديد)/.test(draft));
  const srcAppt = APPOINTMENT_ANNOUNCE_RE.test(normTemporalAr(srcEn));
  const isAppointment = claimsNewAppt || (srcAppt && /(مدرب|تعيين|الجهاز الفني|المدير الفني|الطاقم الفني)/.test(normArKey(draft)));
  if (!isRenewal && !isAppointment) return { ok: true };
  const { named, sourceCount } = countNamedSourcePersons(headline, body, item);
  if (sourceCount === 0) return { ok: true }; // fail-open: the source itself names nobody
  if (named === 0) {
    const reason = isRenewal ? "renewal-nameless" : "appointment-nameless";
    return { ok: false, reason, bad: [reason] };
  }
  return { ok: true };
}

// Name-spelling guard (audit F6, 28 Nov 2026): the two Slegers posts
// spelled the surname two ways because AR_NAME_FIXES had no Slegers
// entry, so each LLM call transliterated freely — and NO check could
// have caught it, because normArKey folds س/ص/ز/ظ/ذ/ث all to س:
// normArKey("سليغرز") === normArKey("سليغرس"), so every skeleton
// matcher in the worker (awardNameMatches, scorerNamesMatch, the
// Arabic-source fallback) is BLIND to exactly this defect — proven
// by reproduction (the wrong spelling passes checkAwardNames even as
// an award winner). The deterministic fix is the AR_NAME_FIXES entry
// (finalizeSlotText canonicalizes before the gates on every path, so
// the listed wrong form never reaches a post). This guard is the
// second layer: it refuses any draft containing an UNLISTED spelling
// variant of a canonical name — a token window whose normArKey
// skeleton equals the canonical name's skeleton but whose raw text
// (tashkeel-stripped, ز/س-sensitive) differs from it. It runs on the
// post-finalize text in checkWriterMeaning, so listed forms are
// already fixed and it only fires on variants canonicalize missed.
// Prefixes (ال, و/ف/ب/ل/ك) are stripped for both comparisons, so
// "ورينيه سليغرز" is caught and "ورينيه سليغرس" passes.
// KNOWN LIMIT: variants differing outside the folded families
// (ج/غ, other consonants, dropped letters — e.g. "لامين يمال") have
// a different skeleton and are NOT caught; only the AR_NAME_FIXES
// entry covers those. FEMALE_PLAYERS_AR names are not covered —
// that list holds correct spellings only and has no wrong→right
// pairs to guard against.
function checkNameSpelling(headline, body) {
  const text = normTemporalAr((headline || "") + " " + (body || ""));
  const toks = [...text.matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
  for (const [, good] of AR_NAME_FIXES) {
    const goodToks = [...normTemporalAr(good).matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
    if (!goodToks.length) continue;
    const goodSkel = goodToks.map((t) => normArKey(stripArPrefix(t))).join(" ");
    const goodRaw = goodToks.map((t) => stripArPrefix(t)).join(" ");
    for (let i = 0; i + goodToks.length <= toks.length; i++) {
      const win = toks.slice(i, i + goodToks.length);
      const winSkel = win.map((t) => normArKey(stripArPrefix(t))).join(" ");
      if (winSkel !== goodSkel) continue;
      const winRaw = win.map((t) => stripArPrefix(t)).join(" ");
      if (winRaw !== goodRaw) {
        return { ok: false, reason: "name-spelling", bad: ["name:spelling:" + winRaw + "!=" + goodRaw] };
      }
    }
  }
  return { ok: true };
}

// Developing-story freshness (audit E6, post [40]): the slot posted
// the earlier "request" story at 17:01 CET while the CAF approval +
// victims' identity had published at 16:56 CET. The picked item's
// own age was legal, so checkPublishFreshness passed it — the leg
// must prefer the latest update on the same story when one is in the
// candidate pool. Same story = same story identity, title overlap
// >= 0.7, or same entity + >= 2 shared distinctive title tokens
// (entity tokens excluded from the count, so "CAF fines Zamalek" is
// not the same story as "CAF approves Zamalek"). A newer update
// counts only when it is >= 5 min newer (same-wire re-posts share a
// timestamp), not future-dated, and itself within the slot age limit.
const DEV_STORY_EN_STOP = new Set(["the", "a", "an", "and", "or", "of", "to", "in", "on", "at", "for", "with", "after", "before", "over", "from", "into", "ahead", "amid", "says", "say", "said", "new", "latest", "breaking", "live", "report", "reports", "confirms", "confirmed", "announces", "announced", "caf", "uefa", "fifa", "premier", "league", "cup", "champions", "الدوري"]);
// w6w29: competition/organisation tokens are not distinctive story tokens —
// "CAF Champions League: Zamalek appeal accepted" vs "...sign new striker"
// shared caf/champions/league (3 >= 2) and was refused as a newer update.
// الدوري is the Arabic equivalent of "league" (same false match in Arabic
// titles). League qualifiers (spanish/الإسباني/liga/serie/...) still count:
// a competition-name table would be needed to stop those (known residual).
function sameDevelopingStory(a, b) {
  const ida = extractStoryIdentity(a.title, a.description);
  const idb = extractStoryIdentity(b.title, b.description);
  if (ida && idb && ida === idb) return true;
  if (tokenOverlap(a.title || "", b.title || "") >= 0.7) return true;
  const entA = storyEntity((a.title || "") + " " + (a.description || ""), a.title || "");
  const entB = storyEntity((b.title || "") + " " + (b.description || ""), b.title || "");
  if (!entA || entA !== entB) return false;
  const entToks = new Set(String(entA).toLowerCase().split(/[^a-z0-9\u0600-\u06FF]+/).filter(Boolean));
  // Wave 6 W4-F2 follow-on (w33-F03 1b): the entity id is Latin
  // ("laliga") but the title's org words are Arabic ("الإسباني") — the
  // exclusion above never covered them, so two different LaLiga stories
  // shared {الإسباني, برشلونة} = 2 tokens and matched as the same
  // developing story. Add the matched org's own alias tokens (raw and
  // normArKey-folded spellings) to the exclusion set, so the competition
  // words never count as distinctive — exactly as the Latin entity
  // tokens already don't. (Non-org entities match no table entry, so
  // nothing is added for them.)
  for (const org of [...STORY_ORGS_AR, ...STORY_ORGS_EN]) {
    if (org.id !== entA) continue;
    for (const alias of org.aliases) {
      for (const w of alias.toLowerCase().split(/[^a-z0-9\u0600-\u06FF]+/).filter(Boolean)) {
        entToks.add(w);
        entToks.add(normArKey(w));
      }
    }
  }
  const toks = (t) => new Set(normTokens(t).filter((w) => !DEV_STORY_EN_STOP.has(w) && !entToks.has(w) && !entToks.has(normArKey(w))));
  const ta = toks(a.title || ""), tb = toks(b.title || "");
  let shared = 0;
  for (const w of ta) if (tb.has(w)) shared++;
  return shared >= 2;
}
function checkDevelopingStoryFreshness(picked, candidates, nowMs, maxAgeMin = 240) {
  const pub = Date.parse(picked?.pubDate || "");
  if (Number.isNaN(pub)) return { ok: true }; // undated pick: the age check owns it
  const now = nowMs === undefined ? Date.now() : nowMs;
  // w49-F03 (1 Dec 2026): the pool holds the pick's ORIGINAL while
  // `picked` is a spread copy, so `c === picked` never fires for the
  // pick's own cross-leg twin. Same normalised dedup key = same
  // article: a twin (later crawl time, same story) is not a newer
  // update. Round-9 RV-018: the skip used to require a `u:` URL key,
  // so a title-only pick (`t:` key from dedupKeyFor — no guid/link)
  // was blocked by its own twin. Any equal key skips now; a dedup
  // false-positive here only drops a candidate from this re-check,
  // never a publish — and dedupCandidatePool already dedups
  // title-only twins the same way.
  const pickKey = dedupKeyFor(picked);
  for (const c of candidates || []) {
    if (c === picked) continue;
    if (pickKey && dedupKeyFor(c) === pickKey) continue;
    const cp = Date.parse(c?.pubDate || "");
    if (Number.isNaN(cp)) continue;
    if (cp <= pub + 5 * 60000) continue; // not newer (5-min grace for same-wire re-posts)
    if (cp > now) continue; // future-dated update is unverifiable
    if (now - cp > maxAgeMin * 60000) continue; // the update itself is stale
    if (sameDevelopingStory(picked, c)) return { ok: false, bad: ["publish-stale:newer-update"], newer: { title: c.title || "", pubDate: c.pubDate || "" } };
  }
  return { ok: true };
}
// Causality guard (audit F4, post 122115029925518080): the draft wrote
// "تقلص إلى 7 لاعبين فقط نتيجة الإصابات" — but Karbalaa STARTED with
// 7 players (financial crisis); the injury cut them 7 -> 6. The
// bag-of-numbers check cannot see this: 7 and "injuries" both appear
// in the source, only the DIRECTION of the causal link is wrong.
// (a) Reversed-count causality: a draft clause claiming a team was
// "reduced to N players" under a causal marker (بسبب/نتيجة/أدى إلى/...)
// while the source states the team STARTED with N players is a
// reversal — the team never had more than N to be reduced from.
// The marker must sit in the same clause or the next one, so a
// roundup sentence about another match cannot trip it. (b) Unsupported
// concrete cause: a causal claim naming a CONCRETE cause (injury, red
// card, financial crisis, rain, suspension, illness, absence, crowd
// trouble, referee decision, weather, technical fault) must have that
// cause grounded in the source (Arabic stem or English equivalent).
// Vague causes ("بسبب تألقه", "بسبب الأداء") carry no lexicon concept
// and are fail-open — they cannot be verified deterministically and a
// refusal would cost good posts. Grade C (re-pick, never repair).
const CAUSAL_MARKER_RE = /(بسبب|نتيجة|ادي الي|ادت الي|مما ادي|تسبب|جراء|اثر|عقب|بفعل)/;
// w6w29: added اثر/عقب/بفعل (Q-003 F4 guard was blind to them, both arms).
// Written in NORMALISED form: checkCausalClaims tests the normTemporalAr
// draft, so إثر arrives as اثر. عقب is temporal as well as causal, but
// arm (b) only fires when a lexicon concept follows the marker within 8
// tokens, i.e. exactly when a concrete cause is asserted — a purely
// temporal "عقب نهاية المباراة" names no concept and still passes.
const CAUSE_LEXICON = [
  { key: "injury", ar: ["اصاب", "اصيب", "مصاب"], en: ["injur"] },
  { key: "financial-crisis", ar: ["ازمه", "ماليه"], en: ["financial", "crisis"] },
  { key: "red-card", ar: ["طرد"], en: ["red", "sent", "dismiss"] },
  { key: "rain", ar: ["امطار"], en: ["rain"] },
  // w33-F02: the common English forms were missing — "banned" never
  // matched 3-letter stem "ban" (exact-only), "suspended" never matched
  // "suspens" (s/d diverge at the 7th letter), "illness" never matched
  // 3-letter "ill". Explicit forms added (a blanket prefix rule for
  // short stems would false-positive: "bank" for ban, "illegal" for ill).
  { key: "suspension", ar: ["ايقاف"], en: ["suspens", "suspend", "ban", "banned"] },
  { key: "illness", ar: ["مرض"], en: ["ill", "illness", "sick"] },
  { key: "absence", ar: ["غياب"], en: ["absen", "missing", "unavailable"] },
  { key: "crowd-trouble", ar: ["شغب"], en: ["violence", "trouble", "clash"] },
  { key: "referee-decision", ar: ["قرار", "حكم"], en: ["decision", "referee"] },
  { key: "weather", ar: ["طقس"], en: ["weather"] },
  { key: "technical-fault", ar: ["عطل"], en: ["fault", "failure"] },
];
function causeTokenMatches(tok, stems) {
  const t = bpNorm(stripArPrefix(tok));
  for (const stem of stems) {
    if (stem.length <= 3 ? t.includes(stem) : t.startsWith(stem)) return true;
  }
  return false;
}
function causeEnMatches(word, stems) {
  const w = String(word || "").toLowerCase();
  for (const stem of stems) {
    if (stem.length >= 4 ? w.startsWith(stem) : w === stem) return true;
  }
  return false;
}
// w33-F01 (2nd half): AR_WORD_NUMS keys keep hamza ("أربعة", "أول",
  // "أحد عشر") but parseNumToken looks the NORMALISED token up in it, so
  // أ-keys never resolve. The table itself must keep its أ-keys — other
  // callers (wordNumsIn, extractArDeductionNumber) look raw tokens up in
  // it — so the normalised-key map is built here, once, for this lookup.
  let _arWordNumsNorm = null;
  function arWordNumsNorm() {
    if (!_arWordNumsNorm) {
      _arWordNumsNorm = new Map();
      for (const [k, v] of Object.entries(AR_WORD_NUMS)) _arWordNumsNorm.set(normTemporalAr(k), v);
    }
    return _arWordNumsNorm;
  }
  function parseNumToken(tok) {
    if (/^\d+$/.test(tok)) return +tok;
    const a = arWordNumsNorm().get(normTemporalAr(tok));
  if (a !== undefined) return a;
  const e = EN_WORD_NUMS[String(tok).toLowerCase()];
  return e !== undefined ? e : null;
}
function extractStartedWithPlayers(srcText) {
  const s = String(srcText || "");
  const low = s.toLowerCase();
  const enAlt = Object.keys(EN_WORD_NUMS).sort((a, b) => b.length - a.length).join("|");
  const enRes = [
    new RegExp(`start(?:ed|s|ing)?\\s+(?:the\\s+)?(?:game|match)?\\s*with\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
    new RegExp(`took to the field with\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
    new RegExp(`began\\s+(?:the\\s+)?(?:game|match)?\\s*with\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
    new RegExp(`fielded\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
    new RegExp(`lined up with\\s+(?:only\\s+|just\\s+)?(\\d+|${enAlt})\\s+players?`),
  ];
  for (const re of enRes) {
    const m = low.match(re);
    if (m) { const n = parseNumToken(m[1]); if (n !== null) return n; }
  }
  const t = normTemporalAr(s);
  const arAlt = [...minuteWordMap().keys()].sort((a, b) => b.length - a.length).join("|");
  const arRes = [
    // w33-F01 (1st half): real Arabic attaches the preposition — "بسبعة",
    // "بـ7" (tatweel is stripped by normTemporalAr) — so the ب may not
    // be followed by whitespace. ب\s* keeps the free-standing "ب 7" form.
    new RegExp(`بدا(?:ت|وا)?\\s+(?:\\S+\\s+){0,3}ب\\s*(?:فقط\\s+)?(\\d+|${arAlt})\\s+لاعب`),
    new RegExp(`دخل(?:ت)?\\s+(?:\\S+\\s+){0,3}ب\\s*(?:فقط\\s+)?(\\d+|${arAlt})\\s+لاعب`),
  ];
  for (const re of arRes) {
    const m = t.match(re);
    if (m) { const n = parseNumToken(m[1]); if (n !== null) return n; }
  }
  return null;
}
function checkCausalClaims(headline, body, item) {
  const draft = normTemporalAr((headline || "") + " " + (body || ""));
  const clauses = draft.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  const srcText = (item?.title || "") + "\n" + slotSourceText(item || {});
  // (a) Reversed-count causality.
  const started = extractStartedWithPlayers(srcText);
  if (started !== null) {
    const arAlt = [...minuteWordMap().keys()].sort((a, b) => b.length - a.length).join("|");
    // w33-F06: the number had to follow the reduction verb directly
    // (only optional إلى / فقط could intervene), but natural Arabic puts
    // the subject between them ("تقلص الفريق إلى 7 لاعبين", "تقلص عدد
    // لاعبي الفريق إلى 7 لاعبين"). Allow up to 3 intervening words before
    // the optional إلى — the number must still sit directly before لاعب,
    // so the window cannot swallow an unrelated count.
    const reducedRe = new RegExp(`(تقلص|انخفض|تراجع|نقص|هبط|بقي|تبقي|اصبح)\\s+(?:\\S+\\s+){0,3}(?:الي\\s+)?(?:فقط\\s+)?(\\d+|${arAlt})\\s+لاعب`);
    for (let i = 0; i < clauses.length; i++) {
      const m = clauses[i].match(reducedRe);
      if (!m) continue;
      const n = parseNumToken(m[2]);
      if (n === null || n !== started) continue;
      const window = clauses[i] + " " + (clauses[i + 1] || "");
      if (CAUSAL_MARKER_RE.test(window)) return { ok: false, reason: "causal-reversed", bad: ["causal:reversed-to-" + n] };
    }
  }
  // (b) Unsupported concrete cause.
  const srcArToks = [...bpNorm(srcText).matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
  const srcEnToks = srcText.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  for (const cl of clauses) {
    const mi = cl.search(CAUSAL_MARKER_RE);
    if (mi === -1) continue;
    const causeToks = cl.slice(mi).toLowerCase().split(/[^\u0600-\u06FFa-z]+/).filter(Boolean).slice(0, 8);
    for (const concept of CAUSE_LEXICON) {
      // Round 9 RV-019: the gate tested Arabic stems only, so an English
      // cause word ("بسبب injury", "عقب red card") never matched any
      // concept and passed unchecked even when the source never mentions
      // that cause. Test the English stems too — the source grounding
      // below already did. Lowercasing first: the draft is not
      // lowercased, so capital "Injury" would split into "njury" at
      // the tokeniser above.
      if (!causeToks.some((t) => causeTokenMatches(t, concept.ar) || causeEnMatches(t, concept.en))) continue;
      const groundedAr = srcArToks.some((t) => causeTokenMatches(t, concept.ar));
      const groundedEn = srcEnToks.some((w) => causeEnMatches(w, concept.en));
      if (!groundedAr && !groundedEn) return { ok: false, reason: "causal-unsupported", bad: ["causal:unsupported-" + concept.key] };
    }
  }
  return { ok: true };
}

// One call for the ladder: restoration verb, then (on a DECISION-based
// restoration story) the why-context, then national-team country,
// women's qualifier, goalless contradiction, appointment recency,
// then staleness, then current-scores freshness, then headline–body
// current-situation coverage, then the award-name gate (E5). Returns
// {ok:true} or {ok:false, reason, bad} with reason in restoration-verb
// | restoration-context | national-team-country | womens-qualifier |
// goalless-contradiction | appointment-unverified | award-nameless |
// award-count | award-unlabelled | award-list-mix | award-xi-mismatch |
// award-toprated | renewal-nameless | appointment-nameless | name-spelling | causal-reversed |
// causal-unsupported | stale-framing |
// stale-current-scores | headline-body-current. Pure function — the
// ladder logs.
function checkWriterMeaning(headline, body, item, nowMs) {
  const rv = checkRestorationVerbs(headline, body);
  if (!rv.ok) return { ok: false, reason: "restoration-verb", bad: rv.bad };
  if (isRestorationStory(headline, body) && isDecisionRestoration(headline, body)) {
    const rc = checkRestorationContext(headline, body);
    if (!rc.ok) return { ok: false, reason: "restoration-context", bad: rc.bad };
  }
  // 2026-11-25 (Sports posts 122114017071518080 + 122114119707518080
  // + 122114160069518080): three more meaning gates — national-team
  // country, women's qualifier, goalless contradiction. Grade C
  // (re-pick, never repair), same doctrine as the restoration gates.
  const nt = checkNationalTeamCountry(headline, body, item);
  if (!nt.ok) return { ok: false, reason: "national-team-country", bad: nt.bad };
  const wq = checkWomensQualifier(headline, body, item);
  if (!wq.ok) return { ok: false, reason: "womens-qualifier", bad: wq.bad };
  // 2026-11-28 (Sports post 122115253719518080, Al Ahly youth girls):
  // a youth-team age label the draft dropped or turned into an
  // edition ("نسخة عام 2010" for "مواليد 2010"). Grade C (re-pick,
  // never repair) like the other meaning gates.
  const yl = checkYouthLabel(headline, body, item);
  if (!yl.ok) return { ok: false, reason: "youth-label", bad: yl.bad };
  const gc = checkGoallessContradiction(headline, body, item);
  if (!gc.ok) return { ok: false, reason: "goalless-contradiction", bad: gc.bad };
  const ap = checkAppointmentRecency(headline, body, item);
  if (!ap.ok) return { ok: false, reason: "appointment-unverified", bad: ap.bad };
  // 2026-11-27 (audit E5): an award post naming nobody, miscounting
  // its XI, posting an XI with no list label, or attributing the XI
  // to the wrong list. Grade C (re-pick, never repair) like the other
  // meaning gates — the repair preserves wording literally.
  const aw = checkAwardNames(headline, body, item);
  if (!aw.ok) return { ok: false, reason: aw.reason, bad: aw.bad };
  // 2026-11-28 (audit F6+F7): a draft misspelling a canonical name
  // ("رينيه سليغرز" for Slegers), and a renewal/appointment post
  // naming nobody (F7: Real Madrid renewal with no player named).
  // Grade C (re-pick, never repair) like the other meaning gates.
  const ns = checkNameSpelling(headline, body);
  if (!ns.ok) return { ok: false, reason: ns.reason, bad: ns.bad };
  const np = checkNamedPersonRequired(headline, body, item);
  if (!np.ok) return { ok: false, reason: np.reason, bad: np.bad };
  // 2026-11-28 (audit F4): a causal claim whose direction the source
  // contradicts ("reduced to 7 due to injuries" for a team that
  // STARTED with 7), or a concrete cause the source never states.
  // Grade C (re-pick, never repair) like the other meaning gates.
  const ca = checkCausalClaims(headline, body, item);
  if (!ca.ok) return { ok: false, reason: ca.reason, bad: ca.bad };
  // 2026-11-28 (audit F1+F2+F3): scoreline direction (an inverted
  // 3-0), event dates (an October match dated November), transfer
  // windows (a summer-2027 move dated November). Grade C (re-pick,
  // never repair) like the other meaning gates.
  const rd = checkResultDirection(headline, body, item);
  if (!rd.ok) return { ok: false, reason: "result-direction", bad: rd.bad };
  const ed = checkEventDate(headline, body, item);
  if (!ed.ok) return { ok: false, reason: "event-date", bad: ed.bad };
  // 2026-11-29 (audit Pass C, N1): background-fact dates (a spring
  // diagnosis dated November). Contradicted = hard fail, Grade C
  // (re-pick, never repair); unsupported = the ladder / single-call /
  // breaking path strips the marker deterministically and ships the
  // post (stripFactDateUnsupported + fact_date_stripped log).
  const fd = checkFactDate(headline, body, item);
  if (!fd.ok) {
    if (fd.why === "fact_month_unsupported") return { ok: false, reason: "fact-date-unsupported", bad: fd.bad };
    return { ok: false, reason: "fact-date", bad: fd.bad };
  }
  const tw = checkTransferWindow(headline, body, item);
  if (!tw.ok) return { ok: false, reason: "transfer-window", bad: tw.bad };
  const sf = checkStaleFraming(headline, body, item);
  if (!sf.ok) return { ok: false, reason: "stale-framing", bad: sf.bad };
  const cs = checkCurrentScoresFreshness(headline, body, item, nowMs);
  if (!cs.ok) return { ok: false, reason: "stale-current-scores", bad: cs.bad };
  const cc = checkCurrentSituationCoverage(headline, body);
  if (!cc.ok) return { ok: false, reason: "headline-body-current", bad: cc.bad };
  return { ok: true };
}

// Breaking-path writer gate (fix 2026-11-25): the breaking writer
// had NO gates at all — only name canonicalization + the scorer
// crosscheck — so three live breaking posts shipped errors the slot
// ladder would have caught (bare "المنتخب الوطني" with no country,
// a stale 0-0 line contradicting the goal in the same post, future
// framing of a finished final). A breaking post runs the same
// meaning gates as the ladder, plus script purity and the
// points-deduction check; a fail skips the post (a missed post
// beats a bad post), exactly like the scorer crosscheck. No gender
// gate here: breaking stays urgent and exempt from slot gates, as
// before (the 24 Nov comment on the breaking branch).
function checkBreakingText(body, item) {
  const sp = checkScriptPurity("", body);
  if (!sp.ok) return { ok: false, reason: "script-purity", bad: sp.bad };
  let text = body;
  const wm = checkWriterMeaning("", text, item);
  if (!wm.ok) {
    // 2026-11-29 (audit Pass C N1): unsupported background month on
    // the breaking path — strip the marker and ship the stripped text
    // (returned as .body so the caller posts the stripped version);
    // a contradiction still skips the post, like every other gate.
    if (wm.reason !== "fact-date-unsupported") return wm;
    const stripped = stripFactDateUnsupported("", text, item);
    if (!stripped) return wm;
    log("fact_date_stripped", { bad: (wm.bad || []).join(",").slice(0, 120), breaking: true });
    text = stripped.body;
    const re = checkWriterMeaning("", text, item);
    if (!re.ok) return re;
  }
  const pd = checkPointsDeduction("", text, item);
  if (!pd.ok) return { ok: false, reason: "fact-check", bad: pd.bad };
  const tt = checkTechnicalTermGrounding("", text, item);
  if (!tt.ok) return { ok: false, reason: "fact-check", bad: tt.bad };
  return text === body ? { ok: true } : { ok: true, body: text };
}

// F2 repair prompt: rewrite the failed draft in pure simple Arabic,
// keep all names/numbers/results literally; line 1 short Arabic
// headline, blank line, 2-sentence body; no English.
const LLM_REPAIR_PROMPT =
  "أنت محرر أخبار عربي. أعد كتابة المسودة التالية في عربية فصحى مبسطة خالصة، " +
  "مع الحفاظ حرفياً على كل الأسماء والأرقام والنتائج والتواريخ كما هي، دون إضافة حقائق جديدة. " +
  "اكتب عنواناً عربياً قصيراً في السطر الأول، ثم سطراً فارغاً، ثم خلاصة في جملتين قصيرتين. " +
  "لا تكتب أي كلمة إنجليزية أو لاتينية في العنوان أو الخلاصة. الإجمالي أقل من 600 حرف. " +
  "المسودة في حقل النص أدناه." +
  // 2026-11-23: keep the gender/name rules through a repair — the
  // repair preserves names literally, so a gender error would survive
  // it unless the prompt restates the rule.
  " إذا كان الخبر عن منافسة نسائية (للسيدات)، حافظ على صيغ المؤنث للاعبات (قائدة، قادت، سجلت). واسم «لامين يامال» يبقى «لامين يامال»." +
  // 2026-11-24 (Senegal/CAS): keep the restoration rules through a
  // repair — the repair preserves wording literally, so a reversed
  // verb would survive it unless the prompt restates the rule.
  " وإذا كان الخبر عن استعادة لقب، حافظ على «تستعيد» أو «أُعيد اللقب إلى» — ولا تكتب «تُعيد» أو «يعيد» أو «أعاد» عن الطرف الذي استعاد اللقب. ولا تكتب عن مباراة انتهت بصيغة المستقبل." +
  // 2026-11-25: keep the new rules through a repair too.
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
async function repairSlotLlm(env, picked, draftText, deadlineMs) {
  // Round-9 RV-020: an omitted deadline used to mean "walk unbounded".
  // The sole production caller (slotLadder, main 6411) always passes
  // one (deadline = Date.now() + SLOT_LADDER_DEADLINE_MS), so the
  // unbounded path was reachable only from a future/test caller — but
  // repairSlotLlm is exported, so default explicitly to the whole-slot
  // budget measured from call start instead of leaving the walk
  // open-ended. An explicit deadline (including 0) is honoured as-is.
  const effectiveDeadlineMs = deadlineMs ?? Date.now() + SLOT_LADDER_DEADLINE_MS;
  const overrides = await loadModelOverrides(env);
  const breakers = await loadBreakers(env);
  const legs = repairLegs(env, overrides);
  const item = { title: picked.title, description: draftText, sourceName: picked.sourceName };
  for (const leg of legs) {
    // 2026-12-01 (wave 6 w6w31, w35-F01): honour the whole-slot LLM
    // deadline (SLOT_LADDER_DEADLINE_MS) — stop between legs once it
    // is past, so a repair started inside the budget cannot overrun
    // it by whole extra leg calls. (A single leg call can still run
    // past the deadline — each leg has its own 8 s cap, except
    // workers-ai, which PR #117 bounds — the walk itself is bounded.)
    if (Date.now() >= effectiveDeadlineMs) { log("llm_repair_skip", { leg: leg.id, reason: "slot deadline passed" }); return null; }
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
// {ok:false, reason:<last failure reason>, grade, bestRatio, leg, story} where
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
  // Wave 6 W3-F06 (3 Dec 2026): a missing/non-numeric count fell through
  // to `n + " " + many` and rendered literally ("undefined انتصارات").
  // A missing field is omitted, never guessed — so arCount returns null
  // and the caller drops that part.
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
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
    // Wave 6 W3-F06: a missing field rendered literally ("فاز null على …",
    // "بنتيجة undefined-undefined"). Nothing is invented: a missing
    // field is omitted — no winner is named when the winner is unknown,
    // no scoreline is stated when either score is unknown, and a fact
    // with no teams at all renders nothing.
    if (!facts.team || !facts.opponent) return "";
    const win = facts.winner;
    const scoresOk = Number.isFinite(facts.score_for) && Number.isFinite(facts.score_against);
    const dateTxt = facts.fixture_date ? " في " + arDateStr(new Date(facts.fixture_date + "T12:00:00Z").getTime()) : "";
    if (win === "draw") {
      const line = "تعادل " + facts.team + " و" + facts.opponent +
        (scoresOk ? " بنتيجة " + facts.score_for + "-" + facts.score_against : "") + dateTxt;
      return "الحقائق المؤكدة من " + src + ": " + line + ". " + tail;
    }
    if (typeof win !== "string" || !win) {
      const line = facts.team + " و" + facts.opponent +
        (scoresOk ? " بنتيجة " + facts.score_for + "-" + facts.score_against : "") + dateTxt;
      return "الحقائق المؤكدة من " + src + ": " + line + ". " + tail;
    }
    const lose = win === facts.team ? facts.opponent : facts.team;
    const wg = win === facts.team ? facts.score_for : facts.score_against;
    const lg = win === facts.team ? facts.score_against : facts.score_for;
    const line = "فاز " + win + " على " + lose +
      (scoresOk ? " بنتيجة " + wg + "-" + lg : "") + dateTxt;
    return "الحقائق المؤكدة من " + src + ": " + line + ". " + tail;
  }
  if (facts.kind === "form") {
    // Wave 6 W3-F06: missing counts are omitted (arCount returns null),
    // as is a missing window; a form fact with neither renders nothing.
    if (!facts.team) return "";
    const parts = [
      arCount(facts.wins, "انتصار واحد", "انتصاران", "انتصارات"),
      arCount(facts.draws, "تعادل واحد", "تعادلان", "تعادلات"),
      arCount(facts.losses, "هزيمة واحدة", "هزيمتان", "هزائم"),
    ].filter((p) => p !== null);
    const windowTxt = Number.isFinite(facts.window) ? " في آخر " + facts.window + " مباريات" : "";
    const countsTxt = parts.length ? ": " + parts.join("، ") : "";
    if (!windowTxt && !countsTxt) return "";
    return "الحقائق المؤكدة من " + src + ": " + facts.team + windowTxt + countsTxt + ". " + tail;
  }
  if (facts.kind === "manager") {
    // Wave 6 W3-F06: same literal-rendering class — a missing name
    // renders nothing instead of "undefined هو مدرب …".
    if (!facts.manager || !facts.team || !facts.claimed_team) return "";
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
      // post ships stripped unless the re-run fails a later check.
      const stripped = stripFactDateUnsupported(diag.headline, diag.body, cur);
      if (stripped) {
        log("fact_date_stripped", { ...base, pick: pickNo, bad: (wm.bad || []).join(",").slice(0, 120), ...tag });
        diag = { ...diag, headline: stripped.headline, body: stripped.body };
        // w36-F01 (round-3 w06): re-run the FULL writer gate on the
        // stripped text. checkWriterMeaning short-circuits on the first
        // failing sub-check, and checkFactDate sits before the four
        // later checks (transfer-window, stale-framing,
        // stale-current-scores, headline-body-current), so a draft
        // carrying both an unsupported month AND a second, later defect
        // would otherwise ship stripped with no gate left to catch it.
        // Same strip-and-rerun shape as the result-claims path below
        // (wm2) and the breaking path (checkBreakingText). The News/Haya
        // single-call path has the identical strip-without-rerun shape
        // and is NOT touched here (out of this brief's range).
        const wm2 = checkWriterMeaning(diag.headline, diag.body, cur);
        if (!wm2.ok) {
          log(wm2.reason === "stale-framing" || wm2.reason === "stale-current-scores" ? "slot_stale_fail" : wm2.reason === "headline-body-current" ? "slot_current_fail" : wm2.reason === "fact-date" ? "slot_fact_date_fail" : "slot_restoration_fail", { ...base, pick: pickNo, bad: (wm2.bad || []).join(",").slice(0, 120), ...tag });
          diag = { ...diag, ok: false, reason: wm2.reason };
          failedAt = "writer";
        }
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
  if (diag.ok) return { ok: true, headline: diag.headline, body: diag.body, matchKey: acceptedMatchKey, headlineRatio: diag.headlineRatio, bodyRatio: diag.bodyRatio };
  return { ok: false, reason: diag.reason, rc, failedAt, matchDup, liveReason, factBad, headline: diag.headline, body: diag.body, headlineRatio: diag.headlineRatio, bodyRatio: diag.bodyRatio };
}

// Maps a failed runSlotPickChain result onto the repair leg's
// bookkeeping (rFactFailed/rMatchDup/rLiveFailed/rLiveReason) and
// emits the slot_fact_fail log the chain deliberately withholds
// (the main leg logs it inline instead — see runSlotPickChain).
function repairFailState(g, base, pickNo) {
  const st = { rdiag: { ok: false, reason: g.reason, headline: g.headline, body: g.body, headlineRatio: g.headlineRatio, bodyRatio: g.bodyRatio }, rFactFailed: false, rMatchDup: false, rLiveFailed: false, rLiveReason: "" };
  if (g.failedAt === "facts") {
    log("slot_fact_fail", { ...base, pick: pickNo, bad: (g.factBad || []).join(",").slice(0, 120), repaired: true });
    st.rFactFailed = true;
  } else if (g.failedAt === "live") {
    st.rLiveFailed = true; st.rLiveReason = g.liveReason; st.rFactFailed = true;
  } else if (g.failedAt === "match-dup") {
    st.rMatchDup = true; st.rFactFailed = true;
  }
  return st;
}

async function slotLadder(env, page, date, picked, seen, base, attempt, extraMatches = new Set(), newerItems = []) {
  const deadline = Date.now() + SLOT_LADDER_DEADLINE_MS;
  let cur = picked, curSeen = seen;
  const excluded = new Set();
  let repairs = 0;
  // Man City gate v2 (TQ2): ONE retry per slot in total, shared by
  // all picks and both legs.
  let resultRetryUsed = false;
  let best = null;
  // w37-F03 (round-3 w06): the real last failure reason, carried to the
  // tail return instead of the hardcoded "arabic gate". tailReason
  // covers the two loop-break exits (deadline, no further candidate);
  // lastReason tracks the last graded pick (main or repair leg).
  let lastReason = null;
  let tailReason = null;
  // MATCH-DEDUP (2026-11-23): the registry of team pairs posted in
  // the last 72 h, plus pairs posted by THIS burst call (in-memory),
  // plus pairs rejected earlier in THIS slot run (a rejected pick
  // never posts, so it is not in the registry yet, but a re-pick of
  // the same match in the same slot must still be blocked). A
  // match-dup is Grade C (re-pick, never repair: the repair prompt
  // preserves the match).
  const matches = await loadPostedMatches(env, page);
  const matchKeySet = new Set(matches.map((e) => e.m));
  for (const k of extraMatches) matchKeySet.add(k);
  const rejectedMatchKeys = new Set();
  // Audit E6 (27 Nov 2026): the developing-story pool rides along —
  // the initial pick's pool arrives in newerItems, each re-pick
  // refreshes it from its own pickFreshItem call, so the publish-time
  // freshness re-check in postPickedItem sees the freshest pool.
  let ladNewer = newerItems || [];
  for (let p = 0; p < SLOT_LADDER_MAX_PICKS; p++) {
    if (Date.now() > deadline) { log("slot_failed", { ...base, reason: "slot deadline (60s), ladder stopped", picks: p, repairs }); tailReason = "deadline"; break; }
    // returnBest: the ladder grades the best failed draft itself (Grade B
    // -> repair, Grade C -> re-pick) instead of receiving a bare null.
    let llmText = await callLLM(env, cur, { systemPrompt: LLM_SLOT_PROMPT, arabicOnly: true, returnBest: true });
    let g = await runSlotPickChain(env, cur, base, p + 1, llmText, false, { matchKeySet, rejectedMatchKeys });
    if (g.ok) {
      return { ok: true, picked: cur, seen: curSeen, message: buildMessage("sports", g.headline, g.body, cur.sourceName), llmText, matchKey: g.matchKey || cur.matchKey || null, newerItems: ladNewer };
    }
    if (g.failedAt === "facts") log("slot_fact_fail", { ...base, pick: p + 1, bad: (g.factBad || []).join(",").slice(0, 120) });
    let diag = { ok: false, reason: g.reason, headline: g.headline, body: g.body, headlineRatio: g.headlineRatio, bodyRatio: g.bodyRatio };
    let retryFailedThisPick = false;
    // 2026-11-29 (Man City gate v2, trio TQ2/TQ4): ONE retry per
    // slot, shared by all picks and both legs. Fires only on an
    // RC fail with facts (strip left nothing or the re-run still
    // failed) while the 60 s deadline still holds. The retry draft
    // runs the FULL chain as a fresh pick; if it fails any gate
    // the pick is done (Grade C -> re-pick), never a second retry
    // and never a repair of the retry draft.
    if (g.failedAt === "rc" && resultRetryEligible(g.rc) && !resultRetryUsed && Date.now() < deadline) {
      resultRetryUsed = true;
      log("slot_result_retry", { ...base, pick: p + 1, reason: g.rc.reason, source: g.rc.facts.source, leg: "main" });
      const retryText = await callLLM(env, cur, { systemPrompt: LLM_SLOT_PROMPT + "\n\n" + resultFactsBlock(g.rc.facts), arabicOnly: true, returnBest: true });
      if (retryText) {
        llmText = retryText;
        const g2 = await runSlotPickChain(env, cur, base, p + 1, retryText, false, { matchKeySet, rejectedMatchKeys });
        if (g2.ok) {
          return { ok: true, picked: cur, seen: curSeen, message: buildMessage("sports", g2.headline, g2.body, cur.sourceName), llmText: retryText, matchKey: g2.matchKey || cur.matchKey || null, newerItems: ladNewer };
        }
        if (g2.failedAt === "facts") log("slot_fact_fail", { ...base, pick: p + 1, bad: (g2.factBad || []).join(",").slice(0, 120) });
        diag = { ok: false, reason: g2.reason, headline: g2.headline, body: g2.body, headlineRatio: g2.headlineRatio, bodyRatio: g2.bodyRatio };
        retryFailedThisPick = true;
        log("slot_result_retry_fail", { ...base, pick: p + 1, reason: g2.reason, source: g.rc.facts.source, leg: "main" });
      } else {
        retryFailedThisPick = true;
        log("slot_result_retry_fail", { ...base, pick: p + 1, reason: g.rc.reason, source: g.rc.facts.source, leg: "main" });
      }
    }
    const grade = gradeSlotDiag(diag);
    const ratio = Math.max(diag.headlineRatio || 0, diag.bodyRatio || 0);
    if (!best || ratio > best.ratio) best = { grade, ratio, leg: "main", reason: diag.reason };
    lastReason = diag.reason;
    log("slot_grade", { ...base, pick: p + 1, grade, reason: diag.reason, ratio: +ratio.toFixed(2) });
    if (grade === "B" && llmText && repairs < SLOT_LADDER_MAX_REPAIRS && Date.now() < deadline && !retryFailedThisPick) {
      repairs++;
      const rep = await repairSlotLlm(env, cur, llmText, deadline);
      if (rep && rep.text) {
        // Man City gate v2 (TQ4/TQ5): the repaired draft runs the
        // same full chain as a fresh pick (repaired log tag), and
        // the retry fires on this leg too under the shared
        // one-per-slot budget.
        let rg = await runSlotPickChain(env, cur, base, p + 1, rep.text, true, { matchKeySet, rejectedMatchKeys });
        if (rg.ok) {
          return { ok: true, picked: cur, seen: curSeen, message: buildMessage("sports", rg.headline, rg.body, cur.sourceName), llmText: rep.text, matchKey: rg.matchKey || cur.matchKey || null, newerItems: ladNewer };
        }
        let rfs = repairFailState(rg, base, p + 1);
        let rdiag = rfs.rdiag;
        let rFactFailed = rfs.rFactFailed;
        let rMatchDup = rfs.rMatchDup;
        let rLiveFailed = rfs.rLiveFailed;
        let rLiveReason = rfs.rLiveReason;
        let rRetryFailed = false;
        if (rg.failedAt === "rc" && resultRetryEligible(rg.rc) && !resultRetryUsed && Date.now() < deadline) {
          resultRetryUsed = true;
          log("slot_result_retry", { ...base, pick: p + 1, reason: rg.rc.reason, source: rg.rc.facts.source, leg: "repair" });
          const retryText2 = await callLLM(env, cur, { systemPrompt: LLM_SLOT_PROMPT + "\n\n" + resultFactsBlock(rg.rc.facts), arabicOnly: true, returnBest: true });
          if (retryText2) {
            const rg2 = await runSlotPickChain(env, cur, base, p + 1, retryText2, true, { matchKeySet, rejectedMatchKeys });
            if (rg2.ok) {
              return { ok: true, picked: cur, seen: curSeen, message: buildMessage("sports", rg2.headline, rg2.body, cur.sourceName), llmText: retryText2, matchKey: rg2.matchKey || cur.matchKey || null, newerItems: ladNewer };
            }
            rfs = repairFailState(rg2, base, p + 1);
            rdiag = rfs.rdiag; rFactFailed = rfs.rFactFailed; rMatchDup = rfs.rMatchDup; rLiveFailed = rfs.rLiveFailed; rLiveReason = rfs.rLiveReason;
            rRetryFailed = true;
            log("slot_result_retry_fail", { ...base, pick: p + 1, reason: rg2.reason, source: rg.rc.facts.source, leg: "repair" });
          } else {
            rRetryFailed = true;
            log("slot_result_retry_fail", { ...base, pick: p + 1, reason: rg.rc.reason, source: rg.rc.facts.source, leg: "repair" });
          }
        }
        const rgrade = (rFactFailed || rRetryFailed) ? "C" : gradeSlotDiag(rdiag);
        const rreason = rMatchDup ? "match-dup" : rLiveFailed ? rLiveReason : rFactFailed ? "fact-check" : rdiag.reason;
        const rratio = Math.max(rdiag.headlineRatio || 0, rdiag.bodyRatio || 0);
        if (!best || rratio > best.ratio) best = { grade: rgrade, ratio: rratio, leg: rep.leg, reason: rreason };
        lastReason = rreason;
        log("slot_grade", { ...base, pick: p + 1, grade: rgrade, reason: rreason, ratio: +rratio.toFixed(2), repaired: true });
      }
    }
    if (p === SLOT_LADDER_MAX_PICKS - 1) break;
    excluded.add(cur.hash);
    const r2 = await pickFreshItem(env, page, date, excluded, new Set([...rejectedMatchKeys, ...extraMatches]));
    if (!r2.picked) { log("slot_failed", { ...base, reason: "re-pick found no further candidate", picks: p + 1 }); tailReason = "no-further-candidate"; break; }
    cur = r2.picked; curSeen = r2.seen;
    if (r2.allCandidates && r2.allCandidates.length) ladNewer = r2.allCandidates;
  }
  return { ok: false, reason: tailReason || lastReason || "deadline", grade: best ? best.grade : "C", bestRatio: best ? +best.ratio.toFixed(2) : 0, leg: best ? best.leg : "main", story: cur };
}

// Minimal text check for chat replies. Deliberately NOT validLlmText():
// a brain JSON reply is thousands of chars and would fail the 600-char
// cap. Content validation stays with the brain's _ask check().
function validChatText(t) {
  return typeof t === "string" && t.trim().length >= 10;
}

// Template fallback — pure feed data, no LLM. This is what saves
// the slot when the LLM is down, slow, rate-limited or key-dead.
function templateText(item) {
  const body = firstSentence(item.description, 220) || item.title;
  if (!body || arabicRatio(body) < 0.7) return "";
  return body;
}

// Scheduled slot posts carry NO source-credit line either (owner rule,
// 19 Nov 2026): the news is a public fact, not one outlet's property.
// A "المصدر:" line is reserved for exclusive posts only; there is no
// exclusive path yet, so no post carries one today. sourceName stays in
// the signature for that future exclusive path.
function buildMessage(category, headline, body, sourceName) {
  const meta = CATEGORY_META[category];
  // w37-F02 (round-3 w06): safe truncation — cut at the last whitespace,
  // never inside a scoreline (\d+[-–]\d+), never splitting a surrogate
  // pair; the result is at most maxLen chars and ends with "…" when cut.
  const cutSafe = (s, maxLen) => {
    if (s.length <= maxLen) return s;
    let end = Math.max(0, maxLen - 1); // reserve one char for "…"
    // Never split a surrogate pair: cutting after a high surrogate
    // would leave a lone half behind.
    if (end > 0 && end < s.length) {
      const c = s.charCodeAt(end - 1);
      if (c >= 0xd800 && c <= 0xdbff) end -= 1;
    }
    // Never cut inside a scoreline: back off to before the score so a
    // published post never reads "3…" instead of "3-1".
    for (const m of s.matchAll(/\d+[-–]\d+/g)) {
      if (m.index < end && end < m.index + m[0].length) { end = m.index; break; }
    }
    // Cut at the last whitespace at or before the cut point.
    let ws = -1;
    for (let i = end - 1; i >= 0; i--) { if (/\s/.test(s[i])) { ws = i; break; } }
    if (ws > 0) end = ws;
    return s.slice(0, end).trimEnd() + "…";
  };
  let cutBody = body;
  let cutHead = headline;
  let msg = `${meta.emoji} ${headline}\n\n${body}\n\n${meta.hashtag}`;
  if (msg.length > MAX_POST_CHARS) {
    // Trim the body first; headline stays intact when it fits.
    const over = msg.length - MAX_POST_CHARS;
    cutBody = cutSafe(body, Math.max(1, body.length - over - 1));
    msg = `${meta.emoji} ${headline}\n\n${cutBody}\n\n${meta.hashtag}`;
  }
  if (msg.length > MAX_POST_CHARS) {
    // The headline alone is over the cap: trim it the same safe way
    // (the old code never trimmed the headline, so a 590-char headline
    // posted at 607 chars).
    const fixed = meta.emoji.length + 1 + 2 + cutBody.length + 2 + meta.hashtag.length;
    cutHead = cutSafe(headline, Math.max(1, MAX_POST_CHARS - fixed));
    msg = `${meta.emoji} ${cutHead}\n\n${cutBody}\n\n${meta.hashtag}`;
  }
  return msg;
}

// ------------------------------------------------------------------
// Facebook Graph API — POST /{page-id}/feed (immediate publish).
// The Worker posts IMMEDIATELY (published: true): it fires 30 min
// after the slot start, so the slot time has already passed and
// scheduling would only add delay. The scheduled-post buffer role
// belongs to the CircleCI primary leg. (Shape verified 2026-11-07:
// Graph API v26.0; scheduled_publish_time window 10 min–30 days
// per the Posts guide, 75 days per the API reference — plan on 30.)
// Error 368 (spam block) -> set the 48 h KV block flag, HANDOVER §3.
// ------------------------------------------------------------------

async function postToFacebook(env, category, message, link) {
  const meta = CATEGORY_META[category];
  const pageId = env[meta.pageIdVar];
  const token = env[meta.tokenVar];
  if (!pageId || !token) return { ok: false, code: "missing_page_binding", detail: meta.pageIdVar + "/" + meta.tokenVar };
  const version = env.FB_API_VERSION || "v26.0";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    // `link` is optional (slot/burst posts pass none). Desk posts
    // pass the primary official source URL: Facebook attaches it as
    // the link preview (P12-followup 2026-11-18, POST /desk-post).
    const params = new URLSearchParams({ message, access_token: token });
    if (link) params.set("link", link);
    const res = await fetch(`https://graph.facebook.com/${version}/${pageId}/feed`, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.id) {
      const err = j?.error || {};
      return { ok: false, code: String(err.code || res.status), detail: String(err.message || "facebook error").slice(0, 200), isBlock: err.code === 368 };
    }
    return { ok: true, postId: j.id };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------------
// SCHEDULER legs — the publishing/scheduling chain (REVISED
// 2026-11-08, Buffer-alternative research:
// ~/workspace/research_notes/buffer-alternative-free-replacement-20261107-2316/report.md).
// Ordered BEST → WEAKEST, automatic failover, same shape as the LLM
// legs (llmLegs): a leg is skipped when its test-first flag is off,
// it has no key/endpoint/webhook configured, or its breaker is OPEN.
// Rank 0 is the Graph API direct post (postToFacebook above — the
// Worker already posts this way; scheduled posts live on Facebook's
// own servers, so the buffer IS the first failover). Ranks 1–14 are
// the scheduler tools that hold/queue a post for a future time.
// Ranks 15–16 are manual-only LAST-RESORT legs (no call shape — no
// API on Free, so they cannot be automated; a human queues while
// the Graph API buffer covers the outage). They are used ONLY if
// all automated legs fail (owner decision 2026-11-08: if the manual
// legs cannot be made automatic, keep them manual).
// (720/mo): Activepieces + Make together = 2,000/mo (~3× need);
// the three micro-emergency legs combined (Status200 30 + Ampli 30
// + Zapier 100) = 160 posts ≈ 6.7 days. The Graph API buffer is
// kept ≥24 h deep at all times (GLUE.md §6). Already-queued posts
// are NEVER moved between legs (double-post risk): a leg's queue is
// that leg's responsibility; the sweep (GET /sweep) checks the Page
// feed by story_hash and only re-creates posts that actually missed.
// Do NOT change this order without re-reading the research report
// (its RANKED LIST is authoritative: Buffer → WoopSocial → Voholabs
// → Activepieces → Make → Status 200 → Ampli → Zapier → Metricool).
// WoopSocial (rank 2, added 2026-11-09) is the Buffer replacement:
// free, unlimited Facebook posts, 2 social accounts on Free — only
// the pages connected in WoopSocial are covered (currently Kahwa
// sports only; connect a 2nd page in the WoopSocial dashboard to
// cover it). Buffer's key expires 2027-12-03; WoopSocial takes over
// as the effective rank-1 scheduler leg when Buffer is skipped.
// ------------------------------------------------------------------

// Webhook URLs for the scheduler legs — stored as ONE secret
// SCHED_WEBHOOKS (a JSON object) instead of one variable per leg.
// Reason (2026-11-09): the Worker already has 61 variables and the
// Free plan caps at 64 per Worker — 7 separate webhook secrets
// would make 68 and Cloudflare refuses the deploy. One JSON secret
// holds all 5 and costs a single slot (62/64). The JSON keys are:
// latenode, albato_news, albato_sports, albato_haya, ifttt.
// FastHook is deliberately NOT in the JSON (its
// Page token is a placeholder and its workflow is a Draft — its leg
// stays unwired until a real token exists). A malformed JSON or a non-object JSON value degrades to {}
// (all 5 legs skipped, logged) — the other legs still work.
// Individual env vars (e.g. OTTOKIT_WEBHOOK_URL) are still honoured
// as a fallback if present.
function schedWebhooks(env) {
  // Q-003 P2-5 (wave 6 w6w34): a valid non-object JSON value (null, 42, or
  // a bare string) used to return null/non-object and crash schedulerLegs on
  // the first wh.* read, losing EVERY leg with no log. Degrade to {} and log
  // the shape only — NEVER the value: SCHED_WEBHOOKS holds webhook URLs.
  // Arrays pass through (benign: wh.* reads on an array are undefined).
  try {
    const v = JSON.parse(env.SCHED_WEBHOOKS || "{}");
    if (v && typeof v === "object") return v;
    log("sched_webhooks_bad", { got: v === null ? "null" : typeof v });
    return {};
  } catch {
    log("sched_webhooks_bad", { reason: "parse" });
    return {};
  }
}

// Ordered scheduler leg table — BEST → WEAKEST. Statuses:
// "proven" (verified free tier), "test-first" (unproven,
// flag-gated — skipped until a live test passes), "manual" (no call
// shape, human only — last-resort). Legs with no key (or no
// endpoint/webhook) configured are skipped with a log — an
// unconfigured leg costs nothing and breaks nothing.
// BrightBean Studio API base + User-Agent (verified live 2 Dec 2026).
// The base is api-platform.brightbean.xyz — NOT studio.brightbean.xyz
// (a separate product with no account on it). A custom User-Agent is
// sent on every BrightBean call: Cloudflare fronts the API and 403s
// default library UAs (error 1010, proven 2 Dec 2026 against the
// Python-stdlib UA; the worker string below is new and the first live
// call confirms it — if it ever 403s, switch to the proven
// "kahwa-test/1.0").
const BRIGHTBEAN_API_BASE = "https://api-platform.brightbean.xyz/api/v1";
const BB_USER_AGENT = "kahwa-worker/1.0";

function schedulerLegs(env) {
  const wh = schedWebhooks(env);
  return [
    // Rank 0 — PRIMARY: Facebook Graph API direct (postToFacebook).
    // Scheduled posts live on Facebook's own servers; the buffer IS
    // the first failover. No published daily cap (Business Use Case
    // rate limit 4,800 × engaged users/24 h is the known unquantified
    // risk on this leg — a new page with ~0 engaged users formulas
    // to ~0; see the 100/day research).
    { id: "graph-api", rank: 0, status: "proven", kind: "graph" },
    // Rank 1 — Buffer Free (stays rank 1 until its key expires
    // 2027-12-03 or it fails; key regeneration is a human step,
    // then it auto-returns). 3 channels, 10 scheduled per channel
    // at a time (refillable queue — posts publish, slots free up;
    // NOT a monthly cap). API on Free via GraphQL since 27 May 2026
    // (single endpoint https://api.buffer.com, always POST, Bearer
    // personal API key). Limits (official dev docs, crawled
    // 2026-11-07): 150 req/15 min, 600/24 h, 1,000 per channel up
    // to 3,000/30 days. The 27 Nov 2026 expiry matches a 30-day key
    // — at regeneration (24–26 Nov, human step) choose 1 YEAR.
    // Media: NO file-upload endpoint — images/video must be hosted
    // at a public, stable HTTPS URL.
    { id: "buffer", rank: 1, status: "proven", kind: "buffer",
      endpoint: "https://api.buffer.com", key: env.BUFFER_API_KEY },
    // Rank 2 — WoopSocial — TEST-FIRST ONLY, never the default until
    // a live API test passes. Free, unlimited Facebook posts, API +
    // MCP on Free, 2 social accounts (only the pages connected in
    // WoopSocial are covered — currently Kahwa sports only; connect
    // a 2nd page in the dashboard to cover it). Secret
    // WOOPSOCIAL_API_KEY, flag WOOP_TEST_ENABLED="true" REQUIRED —
    // same pattern as VOHO_TEST_ENABLED. Per-page social account IDs
    // are vars WOOPSOCIAL_ACCOUNT_ID_<PAGE> (sports:
    // 193159089465851904, the WoopSocial social account ID for Kahwa
    // sports). The Buffer replacement: when Buffer's key expires
    // 2027-12-03, this leg becomes the effective rank-1 scheduler.
    // Do NOT flip the flag until a live API test passes (a DRAFT post
    // via the API, verified in the WoopSocial dashboard, then
    // deleted — see callWoopSocial). API docs:
    // https://docs.woopsocial.com/api-reference/posts/create-post
    { id: "woopsocial", rank: 2, status: "test-first", kind: "woopsocial", testFlag: "WOOP_TEST_ENABLED",
      endpoint: "https://api.woopsocial.com/v1", key: env.WOOPSOCIAL_API_KEY },
    // Rank 3 — Voholabs Studio — TEST-FIRST ONLY, never the default
    // until a live test passes. Free, unlimited channels + unlimited
    // scheduled posts + public API + MCP + 30 webhooks, no card, no
    // trial — THE single best replacement ON PAPER, but the claim is
    // vendor-only (voholabs.com, Nov 2026; no independent
    // verification, no uptime promise, free plan weeks old). Secret
    // VOHO_API_KEY, flag VOHO_TEST_ENABLED="true" REQUIRED — same
    // pattern as the Z.ai ZAI_TEST_ENABLED gate. Do NOT flip it
    // until the live test (§7 checklist in the research report)
    // passes: signup with no card/phone, a Page connects, a post is
    // scheduled via the public API, it publishes, the queue lists
    // via API, no cap, no fast-expiring credential. The API base
    // URL + exact call shape were RECORDED BY THE LIVE TEST on
    // 2026-11-11 (see callVoholabs): auth has NO Bearer prefix, the
    // channel ID comes from VOHO_CHANNEL_ID_<PAGE>. An empty base
    // means the leg is skipped. Re-check Voholabs pricing in early
    // Dec 2026 (the free plan is the most likely to change).
    { id: "voholabs", rank: 3, status: "test-first", kind: "voholabs", testFlag: "VOHO_TEST_ENABLED",
      endpoint: (env.VOHO_API_BASE || "").replace(/\/$/, ""), key: env.VOHO_API_KEY },
    // Rank 4 — Activepieces, the LIVE fallback (1,000 runs/mo free,
    // no card; Facebook Pages piece verified, Nov 2026: Create Page
    // Post/Photo/Video, OAuth). Wired as 1 flow + router covering
    // all 3 Pages, so it works under either the "unlimited flows"
    // or the "2 active flows" reading (sources conflict). The flow
    // runs at call time and publishes immediately — there is no
    // queue inside this leg, so failover is just "call the next
    // leg's webhook instead". Covers 139% of the 720/mo need.
    // Payload: legacy {page, message, story_hash} (the flow was
    // built against the Worker's original webhook shape).
    { id: "activepieces", rank: 4, status: "proven", kind: "webhook", payload: "legacy",
      webhookUrl: env.ACTIVEPIECES_WEBHOOK_URL || "" },
    // REMOVED 2026-11-14 (dormant-legs package, approved by Momo): rank 5 OttoKit — Free is 250 tasks/mo, account never opened. Ranks are not renumbered.
    // Rank 5 — ShapelessAI (added 2026-11-14, owner order: the leg
    // must serve ALL THREE pages). Free: 10 posts per UTC day + 125
    // credits/month, SHARED across all pages (the budget is enforced
    // in code — see callShapeless — never per page). All 3 Pages are
    // connected in the tffh account (verified 2026-11-14): the
    // connection IDs are vars SHAPELESS_CONN_<PAGE>, with the verified
    // IDs as the hardcoded fallback in SHAPELESS_CONN_BY_PAGE.
    // TEST-FIRST: flag SHAPELESS_TEST_ENABLED="true" REQUIRED. Do NOT
    // flip it until the dry-run proof passes (far-future 2027 post
    // created + read back + deleted — see shapelessDryRunProbe).
    // Rank 5 reuses the vacated OttoKit rank (the number is free;
    // ranks are not renumbered elsewhere). Placed after Activepieces
    // on purpose: a scarce shared budget must be FAILOVER capacity,
    // not the primary path — it fires only when Buffer / WoopSocial /
    // Voholabs / Activepieces all fail, so the 10/day is not burned
    // on posts Activepieces could have carried.
    { id: "shapeless", rank: 5, status: "test-first", kind: "shapeless", testFlag: "SHAPELESS_TEST_ENABLED",
      key: env.SHAPELESS_KEY },
    // Rank 6 — Latenode (added 2026-11-09): Free, 10,000 CPU-sec/mo.
    // Webhook trigger → Facebook Pages "Create Post". KEY: Page
    // DYNAMIC from payload ({{1.body.page_id}}) — ONE scenario
    // covers all 3 pages. Sal opted in to ALL current + future
    // Pages/Businesses. Payload: kahwa {text, page_id}. No fixed
    // fallback — a payload without page_id fails (the Worker always
    // sends one). Webhook (prod):
    // https://webhook.latenode.com/121736/prod/ca86cd01-3b7f-4803-a25c-d3744a253dbf
    // (stored as secret LATENODE_WEBHOOK_URL).
    { id: "latenode", rank: 6, status: "proven", kind: "webhook", payload: "kahwa",
      webhookUrl: wh.latenode || env.LATENODE_WEBHOOK_URL || "" },
    // Rank 7 — FastHook (added 2026-11-09): Free, 5,000 credits/mo,
    // 3 active workflows, webhook trigger on Free (0 credits).
    // NO native Facebook Pages — the workflow calls the Graph API
    // directly (POST /{page_id}/feed, message from payload text).
    // Page DYNAMIC from payload page_id. Payload: kahwa
    // {text, page_id}. Webhook stored as secret FASTHOOK_WEBHOOK_URL.
    { id: "fasthook", rank: 7, status: "proven", kind: "webhook", payload: "kahwa",
      webhookUrl: env.FASTHOOK_WEBHOOK_URL || "" },
    // Rank 8 — Albato (added 2026-11-09): Free, 100 transactions/mo,
    // 5 active automations, 2 steps/automation. Webhook trigger →
    // Facebook Pages "Create publication". LIMIT: the action does
    // NOT support a dynamic page — ONE automation per page (3
    // automations, within the 5-automation Free limit). So the
    // webhook URL is PER PAGE: ALBATO_WEBHOOK_URL_NEWS/SPORTS/HAYA.
    // Payload: kahwa {text, page_id} (page_id is declared but the
    // action ignores it — the page is fixed per automation).
    // Trial auto-applied at signup, ends 2026-11-16 → reverts to Free.
    { id: "albato", rank: 8, status: "proven", kind: "webhook", payload: "kahwa",
      webhookUrlByPage: {
        news: wh.albato_news || env.ALBATO_WEBHOOK_URL_NEWS || "",
        sports: wh.albato_sports || env.ALBATO_WEBHOOK_URL_SPORTS || "",
        haya: wh.albato_haya || env.ALBATO_WEBHOOK_URL_HAYA || "",
      } },
    // REMOVED 2026-11-14 (dormant-legs package, approved by Momo): rank 9 Pipedream — Workflows shut down 2027-03-31, no workflow ever created. Ranks are not renumbered.
    // Rank 9 — Hermoso (added 2026-11-14, owner order: the leg must
    // serve ALL THREE pages). Free: 5 posts per calendar month,
    // SHARED across all pages (enforced in code — see callHermoso).
    // All 3 Pages are ticked in the tffh account's Meta connector
    // (verified 2026-11-14); the leg addresses the page by its
    // Facebook Page ID (FB_PAGE_ID_<PAGE> var, with the verified IDs
    // as the hardcoded fallback in HERMOSO_PAGE_BY_PAGE — no
    // FB_PAGE_ID_* vars exist live at all, verified 3 Dec 2026 via
    // the Cloudflare API). TEST-FIRST: flag
    // HERMOSO_TEST_ENABLED="true" REQUIRED. Do NOT flip it until the
    // dry-run proof passes (far-future 2027 DRAFT created + read back
    // + deleted — see hermosoDryRunProbe). Rank 9 reuses the vacated
    // Pipedream rank. VALUE WARNING (stated plainly, as ordered):
    // 5 posts/month TOTAL is ~1 post per page every 18 days — this
    // leg is a near-emergency spare, not volume. It is built because
    // the owner ordered parity across all three pages, and it costs
    // nothing while idle. Placed at rank 9 on purpose: it fires only
    // when ranks 0–8 all fail, so the 5/month is not burned on the
    // first 5 posts of the month.
    { id: "hermoso", rank: 9, status: "test-first", kind: "hermoso", testFlag: "HERMOSO_TEST_ENABLED",
      key: env.HERMOSO_KEY },
    // Rank 10 — IFTTT (added 2026-11-09): Free, 1,000 credits/mo.
    // Webhooks event "kahwa_publish" → Facebook Pages "Create a
    // status message". Filter code parses JSON → post text = the
    // "text" field. LIMITS: (1) Page FIXED to Kahwa News (dynamic
    // page NOT supported) — only the news page has a URL, so this
    // leg is skipped for sports/haya. (2) COST: 90 credits/run
    // (trigger 20 + filter 30 + action 40) = ~11 posts/month —
    // EMERGENCY leg only, very low volume. Payload: kahwa
    // {text, page_id}. Webhook stored as secret IFTTT_WEBHOOK_URL.
    { id: "ifttt", rank: 10, status: "proven", kind: "webhook", payload: "kahwa",
      webhookUrlByPage: { news: wh.ifttt || env.IFTTT_WEBHOOK_URL || "" } },
    // Rank 11 — Make (1,000 credits/mo free, no card; Facebook Pages
    // module exists; native scheduling UNVERIFIED — the schedule
    // trigger publishes at slot time instead). 2 active scenarios,
    // 15-min minimum interval. Covers 139% of the 720/mo need.
    // LAST RESORT by owner decision (2026-11-09): Make is the last
    // option — every other leg is tried first. Payload: legacy
    // {page, message, story_hash}.
    { id: "make", rank: 11, status: "proven", kind: "webhook", payload: "legacy",
      webhookUrl: env.MAKE_WEBHOOK_URL || "" },
    // Rank 12 — Status 200 Uploads (NEW, Oct 2026; emergency only):
    // free forever, no card, REST API on Free with unlimited keys
    // and NO monthly request cap, 30 successful posts/mo (all
    // networks combined; failed posts don't count). Scheduling via
    // API up to 365 days, dryRun mode, Idempotency-Key. 31st post
    // in a calendar month (UTC) → 429 monthly_limit_reached with
    // error.resets_at = 1st of next month. 1 profile per network on
    // Free = 1 Facebook Page only (Kahwa news — see the News-only
    // guard in publishViaScheduler). Endpoint is a var
    // (STATUS200_ENDPOINT). Shape verified 2026-11-10 from the
    // OpenAPI spec (status200uploads.com/openapi.yaml): POST
    // /api/v2/posts, Bearer <rl_key>, body {post:{accountId:
    // "@salsalo", platform:"facebook", content:{text}, scheduledFor?}}.
    { id: "status200", rank: 12, status: "proven", kind: "status200",
      endpoint: env.STATUS200_ENDPOINT || "", key: env.STATUS200_API_KEY },
    // Rank 13 — Ampli (emergency only): free $0, 3 channels, 30
    // published posts/mo, MCP + public API on every plan (1 API key
    // on Free). All 3 Pages (news 1986, sports 1987, Haya 2125 —
    // connected 2026-11-22, 3/3 channels).
    // Endpoint is a var (AMPLI_ENDPOINT). Shape verified 2026-11-10
    // from useampli.com/docs: POST /api/v1/posts, Bearer <vf_key>,
    // body {socialAccountIds:[id], caption, publishNow:true}.
    { id: "ampli", rank: 13, status: "proven", kind: "ampli",
      endpoint: env.AMPLI_ENDPOINT || "", key: env.AMPLI_API_KEY },
    // Rank 14 — Zapier (100 tasks/mo free, no card; Facebook Pages
    // is a standard app). Micro-emergency only (~4 days at 24/day).
    // NOTE: Webhooks by Zapier is a Premium app — the Zap runs on
    // the 14-day Pro trial that came free with sign-up (ends ~24 Nov
    // 2026); after the trial it may stop on the Free plan unless
    // upgraded. Payload "zapier" {page_id, message} matches the Zap.
    { id: "zapier", rank: 14, status: "proven", kind: "webhook", payload: "zapier",
      webhookUrl: env.ZAPIER_WEBHOOK_URL || "" },
    // Rank 15 — Metricool (manual-only): free, no card, 1 brand,
    // 20 posts/mo — but NO API on Free (API on Advanced/Custom
    // only). Dashboard only, so it cannot be automated. No call
    // shape — the dispatcher logs and skips it. LAST-RESORT ONLY:
    // used only if all automated legs fail.
    { id: "metricool", rank: 15, status: "manual", kind: "none" },
    // Rank 16 — Manual floor (Business Suite / Publer dashboard).
    // No call shape — the dispatcher logs and skips it. The Graph
    // API buffer (≥24 h deep) covers the outage while a human
    // queues. LAST-RESORT ONLY: used only if all automated legs fail.
    { id: "manual", rank: 16, status: "manual", kind: "none" },
    // Rank 17 — BrightBean Studio — TEST-FIRST ONLY, never the default
    // until a live test passes. Free, no card (verified live 2 Dec
    // 2026: no post cap in the UI, no posting-channel cap stated,
    // Facebook OAuth managed, API media upload proven, Haya channel
    // connected 2 Dec 2026). The Voholabs replacement: Voholabs
    // Studio goes paid 1 Jan 2027 (£9/mo or £59/yr), so this leg is
    // the failover that keeps Haya publishing free. Secret
    // BRIGHTBEAN_API_KEY (Infisical, key "kahwa-worker-3", never
    // expires), flag BRIGHTBEAN_ENABLED="true" REQUIRED — same
    // pattern as VOHO_TEST_ENABLED. Channel: single var
    // BRIGHTBEAN_CHANNEL_ID — the Haya channel uuid (public ID, not
    // a secret). Only Haya is served. API base is a const
    // (BRIGHTBEAN_API_BASE, verified live). Do NOT flip the flag
    // until the Worker-leg live proof passes (a scheduled post via
    // the API, verified in BrightBean, then deleted — see
    // callBrightBean). Placed LAST on purpose: it fires only when
    // every leg ranked ahead of it fails or skips, so while
    // Voholabs works nothing changes. Append-only: the existing
    // order above is untouched (ranks are not renumbered).
    { id: "brightbean", rank: 17, status: "test-first", kind: "brightbean", testFlag: "BRIGHTBEAN_ENABLED",
      endpoint: "https://api-platform.brightbean.xyz/api/v1", key: env.BRIGHTBEAN_API_KEY },
  ];
}

// Scheduler circuit-breaker state (KV, one key for all legs):
//   kahwa:sched-breakers = { "<legId>": { failures, openUntil } }
// Same shape as the LLM breakers: loaded once per publishViaScheduler
// invocation (one KV read); written back ONLY when a leg's state
// changed — the common case (the first leg works) costs no extra
// write, so the 1,000/day KV write budget is untouched. A passed
// openUntil is a half-open probe: exactly the one call that follows
// decides whether the leg is healthy again (a probe success CLOSES
// the leg automatically — no human step to re-enable).
const SCHED_BREAKERS_KEY = "kahwa:sched-breakers";
const SCHED_CHAIN_BUDGET_MS = 20000; // stop walking after this long
const SCHED_BREAKER_OPEN_MS = 15 * 60 * 1000; // 3×5xx/timeout → OPEN 15 min
const SCHED_AUTH_OPEN_MS = 60 * 60 * 1000; // 401/403 (key expired) → probe hourly

async function loadSchedBreakers(env) {
  if (!env.KAHWA_STATE) return {};
  try {
    const raw = await env.KAHWA_STATE.get(SCHED_BREAKERS_KEY).catch(() => null);
    const parsed = raw ? JSON.parse(raw) : {};
    // Guard (w39-F01): a hand-written KV value may parse to null, a
    // scalar, or an array — none of those is a breaker map, and the
    // dispatcher both indexes into the map (throws on null) and
    // assigns into it (throws on scalars in strict mode). Only a
    // plain object is a usable map; anything else is an empty map.
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

async function saveSchedBreakers(env, map) {
  if (!env.KAHWA_STATE) return;
  try { await env.KAHWA_STATE.put(SCHED_BREAKERS_KEY, JSON.stringify(map)); } catch { /* breaker state is best-effort; the chain works without it */ }
}

// Walk the ordered scheduler legs top→bottom and return the first
// successful publish, or { ok: false }. Rules (research report §5.2):
// - 401/403 → key expired/revoked: OPEN immediately (probe hourly),
//   alert "key expired — human step needed". NEVER retry. Do NOT
//   delete/re-queue that leg's already-queued posts.
// - 429 with a named window → OPEN until the stated reset (Buffer
//   Retry-After; Status200 resets_at). Never retry into a monthly
//   window.
// - Buffer LimitReachedError (queue full) → skip this leg for THIS
//   post only (do not OPEN the leg — it drains as posts publish).
// - 3 consecutive 5xx/timeouts → OPEN 15 min, then half-open probe.
// - Error 368 (Facebook spam block) → global pause of ALL legs:
//   return immediately with isBlock, try NO other leg.
// - A leg is skipped when: its test-first flag is off, it has no
//   key/endpoint/webhook configured, or its breaker is OPEN.
// Scheduled legs (Buffer/Voholabs/Status200/Ampli) get dueAt = now +
// 5 min: the post is due now, so it is scheduled as soon as the
// leg allows (Buffer needs a future dueAt).
async function publishViaScheduler(env, page, category, message, storyHash, mediaUrl) {
  // mediaUrl: a photo URL for this post, threaded through to legs
  // that can carry a photo (Voholabs, Shapeless, Hermoso). When a
  // photo is present the photo legs ranked ahead of the best non-photo
  // leg are tried FIRST (w40-F02) — the old order
  // let the text-only Graph leg win and "succeed" before any photo
  // leg was tried, so a photo post could never happen. Callers pass
  // undefined for posts that are allowed text-only: breaking posts,
  // and — while TEXT_ONLY is on — every slot too (postPickedItem
  // drops the photo there; slots refuse text-only before reaching
  // here unless TEXT_ONLY bypasses that gate).
  const legs = schedulerLegs(env);
  const PHOTO_LEGS = new Set(["voholabs", "shapeless", "hermoso", "brightbean"]);
  // BrightBean is a photo leg (media upload proven) but rank 17 is never
  // hoisted: only photo legs ranked ahead of Activepieces (rank 4) move up.
  // w40-F02 (round-3 w06): rank order inside the photo group. The old
  // code hoisted ALL photo legs ahead of every non-photo leg, so
  // Hermoso (rank 9, 5 posts/month TOTAL, "a near-emergency spare,
  // not volume") was tried on EVERY photo post, and Shapeless (rank 5,
  // "placed after Activepieces on purpose") jumped ahead of
  // Activepieces. Opus's minimal fix (Q-004 pass 1): hoist only the
  // photo legs ranked ahead of the best non-photo leg — read here as
  // the best non-photo leg ranked after the first photo leg
  // (Activepieces, rank 4, the LIVE fallback; the direct graph leg is
  // the one the photo-first reorder exists to beat, and Buffer is
  // skipped live with no channel var). In this table that is Voholabs
  // (rank 3) alone: it still beats the text-only graph leg, so a photo
  // post can happen, while Shapeless keeps its rank-5 place after
  // Activepieces and Hermoso fires only after the legs ranked ahead
  // of it fail or skip. LATENT today (TEXT_ONLY is on, so mediaUrl is
  // undefined on the slot path) — one flag flip away from burning
  // the scarce legs.
  const orderedLegs = mediaUrl
    ? (() => {
        const firstPhotoRank = Math.min(...legs.filter((l) => PHOTO_LEGS.has(l.id)).map((l) => l.rank));
        const bestNonPhotoAfter = Math.min(...legs.filter((l) => !PHOTO_LEGS.has(l.id) && l.rank > firstPhotoRank).map((l) => l.rank));
        const hoisted = legs.filter((l) => PHOTO_LEGS.has(l.id) && l.rank < bestNonPhotoAfter);
        const rest = legs.filter((l) => !hoisted.includes(l));
        return [...hoisted, ...rest];
      })()
    : legs;
  const breakers = await loadSchedBreakers(env);
  const t0 = Date.now();
  const dueAtMs = Date.now() + 5 * 60 * 1000;
  let dirty = false;
  let attempted = 0; // legs that actually ran (past the missing-binding skip) — w40-F03

  for (const leg of orderedLegs) {
    if (Date.now() - t0 > SCHED_CHAIN_BUDGET_MS) {
      log("sched_budget", { reason: "chain budget exceeded" });
      break;
    }
    if (leg.testFlag && (env[leg.testFlag] || "false") !== "true") {
      log("sched_skip", { leg: leg.id, reason: "test-first flag off" });
      continue;
    }
    if (leg.kind === "none") {
      log("sched_skip", { leg: leg.id, reason: "manual leg — human only, last resort" });
      continue;
    }
    // Per-kind configuration check (an unconfigured leg costs nothing).
    if (leg.kind === "buffer" && (!leg.key || !env["BUFFER_CHANNEL_ID_" + page.toUpperCase()])) {
      log("sched_skip", { leg: leg.id, reason: "no key/channel configured" });
      continue;
    }
    if (leg.kind === "voholabs" && (!leg.key || !leg.endpoint)) {
      log("sched_skip", { leg: leg.id, reason: "no key/endpoint configured" });
      continue;
    }
    if (leg.kind === "brightbean" && (!leg.key || !leg.endpoint)) {
      log("sched_skip", { leg: leg.id, reason: "no key/endpoint configured" });
      continue;
    }
    if (leg.kind === "woopsocial" && (!leg.key || !env["WOOPSOCIAL_ACCOUNT_ID_" + page.toUpperCase()])) {
      log("sched_skip", { leg: leg.id, reason: "no key/account configured" });
      continue;
    }
    // Shapeless/Hermoso (ranks 5/9, added 2026-11-14): per-page
    // connection (Shapeless) / Page ID (Hermoso) — both legs cover
    // all 3 pages, so there is NO page-coverage guard here (unlike
    // Status200/Ampli below); a page with no mapping is a config
    // skip, never a leg failure.
    if (leg.kind === "shapeless" && (!leg.key || !shapelessConnFor(env, page))) {
      log("sched_skip", { leg: leg.id, reason: "no key/connection configured" });
      continue;
    }
    if (leg.kind === "hermoso" && (!leg.key || !hermosoPageIdFor(env, page))) {
      log("sched_skip", { leg: leg.id, reason: "no key/page configured" });
      continue;
    }
    // Webhook legs: resolve the URL. A leg may carry a single
    // webhookUrl (dynamic-page legs: OttoKit, Latenode, FastHook,
    // Pipedream, Activepieces, Make, Zapier) or a per-page map
    // webhookUrlByPage (fixed-page legs: Albato has one automation
    // per page; IFTTT is News-only). No URL for this page = skip.
    let webhookUrl = "";
    if (leg.kind === "webhook") {
      webhookUrl = leg.webhookUrlByPage ? (leg.webhookUrlByPage[page] || "") : (leg.webhookUrl || "");
      if (!webhookUrl) {
        log("sched_skip", { leg: leg.id, reason: "no webhook URL configured for page " + page });
        continue;
      }
    }
    if ((leg.kind === "status200" || leg.kind === "ampli") && (!leg.key || !leg.endpoint)) {
      log("sched_skip", { leg: leg.id, reason: "no key/endpoint configured" });
      continue;
    }
    // Page coverage (verified 2026-11-10): Status 200 Free = 1 profile,
    // so it can only post to Kahwa news. Ampli Free = 3 accounts
    // (news 1986, sports 1987, Haya 2125 — connected 2026-11-22). A leg
    // that cannot serve this page is SKIPPED, never a failure — the
    // breaker must not open for a page the leg never served.
    if (leg.kind === "status200" && page !== "news") {
      log("sched_skip", { leg: leg.id, reason: "Status200 is News-only on Free (1 profile)" });
      continue;
    }
    if (leg.kind === "ampli" && !AMPLI_ACCOUNT_BY_PAGE[page]) {
      log("sched_skip", { leg: leg.id, reason: "no Ampli account for page " + page });
      continue;
    }
    const br = breakers[leg.id];
    if (br && br.openUntil > Date.now()) {
      log("sched_skip", { leg: leg.id, reason: "breaker OPEN", openUntil: br.openUntil });
      continue;
    }

    let res = null;
    try {
      if (leg.kind === "graph") res = await postToFacebook(env, category, message);
      else if (leg.kind === "buffer") res = await callBuffer(env, page, message, dueAtMs);
      else if (leg.kind === "voholabs") res = await callVoholabs(env, page, message, dueAtMs, mediaUrl);
      else if (leg.kind === "brightbean") res = await callBrightBean(env, page, message, dueAtMs, mediaUrl);

      else if (leg.kind === "woopsocial") res = await callWoopSocial(env, page, message, dueAtMs);
      else if (leg.kind === "shapeless") res = await callShapeless(env, page, message, dueAtMs, mediaUrl);
      else if (leg.kind === "hermoso") res = await callHermoso(env, page, message, dueAtMs, mediaUrl);
      else if (leg.kind === "webhook") res = await callSchedulerWebhook(env, webhookUrl, page, category, message, storyHash, leg.payload || "legacy");
      else if (leg.kind === "status200") res = await callStatus200(env, page, message, storyHash, dueAtMs);
      else if (leg.kind === "ampli") res = await callAmpli(env, page, message, storyHash, dueAtMs);
    } catch (e) {
      res = { ok: false, status: 0 };
      log("sched_error", { leg: leg.id, reason: String(e?.name || e).slice(0, 80) });
    }
    // w40-F01: a leg kind with no dispatch arm leaves res null — log
    // and skip it instead of throwing on `res.ok` outside the try,
    // which used to abort the whole chain with no leg tried. (No leg
    // kind schedulerLegs() emits today is unhandled; this is defence
    // for a future leg added to the table without a dispatcher arm.)
    if (!res) {
      log("sched_skip", { leg: leg.id, reason: "unhandled kind " + leg.kind });
      continue;
    }
    if (res.ok) {
      if (breakers[leg.id]) { delete breakers[leg.id]; dirty = true; }
      if (dirty) await saveSchedBreakers(env, breakers);
      // Wave 6 W3-F01: name a delayed/uncertain acceptance in the log —
      // a Status200 "queued_for_next_day" / "still_publishing" used to
      // log a bare sched_ok, indistinguishable from an on-time success.
      log("sched_ok", { leg: leg.id, ...(res.code ? { code: res.code } : {}), ...(res.scheduledAt ? { scheduledAt: res.scheduledAt } : {}) });
      return { ok: true, postId: res.postId || null, leg: leg.id };
    }
    // Error 368: global pause — try NO other leg.
    // Q-004 P2-8: save accumulated breaker state first — the old
    // one-line return discarded failures recorded earlier in this
    // chain (the next tick then retried legs that had just failed).
    if (res.isBlock) {
      if (dirty) await saveSchedBreakers(env, breakers);
      return { ok: false, isBlock: true, code: res.code, detail: res.detail };
    }
    if (res.code === "missing_page_binding") {
      log("sched_skip", { leg: leg.id, reason: "missing page binding" });
      continue;
    }
    // Past this point the leg genuinely ran (a missing page binding is
    // a post-dispatch skip, not an attempt — w40-F03).
    attempted++;
    // Queue full: skip this leg for THIS post only — do not OPEN
    // the breaker, do not count a failure (it drains as posts publish).
    if (res.queueFull) {
      log("sched_queue_full", { leg: leg.id, reason: "queue full — this post only" });
      continue;
    }
    // Failure: record it, open the breaker per the rule, move on.
    const prev = breakers[leg.id] || { failures: 0, openUntil: 0 };
    const failures = prev.failures + 1;
    let openUntil = 0;
    if (res.authFailed) {
      // 401/403: key expired/revoked — human step needed; probe hourly.
      openUntil = Date.now() + SCHED_AUTH_OPEN_MS;
      log("sched_auth_expired", { leg: leg.id, reason: "key expired — human step needed" });
    } else if (res.dailyExhausted) {
      openUntil = res.resetAt || Date.now() + SCHED_BREAKER_OPEN_MS;
    } else if (failures >= 3) {
      const waitMs = res.retryAfter ? res.retryAfter * 1000 : 0;
      openUntil = Date.now() + Math.max(SCHED_BREAKER_OPEN_MS, waitMs);
    }
    breakers[leg.id] = { failures, openUntil };
    dirty = true;
    log("sched_fail", { leg: leg.id, status: res.status || 0, failures, openUntil });
  }
  if (dirty) await saveSchedBreakers(env, breakers);
  // w40-F03: tell "nothing was configured / every leg skipped" apart
  // from "every attempted leg failed" — the old single reason made a
  // misconfiguration indistinguishable from a total outage.
  return { ok: false, reason: attempted === 0 ? "all scheduler legs skipped (config)" : "all scheduler legs failed" };
}

// Buffer Free (rank 1): GraphQL, single endpoint, always POST,
// Bearer personal API key. createPost with dueAt +
// schedulingType "scheduled". Errors arrive inside HTTP 200 as an
// errors array AND as typed mutation errors (LimitReachedError =
// queue full, 10/channel) — handle both shapes. A 429 carries
// Retry-After + a named window (RATE_LIMIT_EXCEEDED, window
// "15m"/"1day"/"30days"); a 429 does NOT consume quota. Buffer's
// own retry guidance: MAX_ATTEMPTS 3, MAX_WAIT 900 s (a 30d
// Retry-After can be weeks away — honour it, never retry into a
// monthly window). VERIFY the exact mutation shape against
// developers.buffer.com at deploy (the shape below follows the
// documented createPost + dueAt + schedulingType fields).
async function callBuffer(env, page, message, dueAtMs) {
  const key = env.BUFFER_API_KEY;
  const channelId = env["BUFFER_CHANNEL_ID_" + page.toUpperCase()];
  if (!key || !channelId) return { ok: false, code: "not_configured" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch("https://api.buffer.com", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        query: "mutation($input: CreatePostInput!) { createPost(input: $input) { id } }",
        variables: { input: { channelId, text: message, dueAt: new Date(dueAtMs).toISOString(), schedulingType: "scheduled" } },
      }),
    });
    const j = await res.json().catch(() => null);
    const errText = JSON.stringify(j?.errors || j?.error || "");
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 429) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: /30days|1day/.test(errText), resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      return { ok: false, status: res.status };
    }
    if (j?.errors?.length) {
      if (/LimitReachedError/.test(errText)) return { ok: false, code: "queue_full", queueFull: true };
      if (/RATE_LIMIT_EXCEEDED/.test(errText)) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: /30days|1day/.test(errText), resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      return { ok: false, status: 200, detail: String(j.errors[0]?.message || "buffer error").slice(0, 200) };
    }
    const id = j?.data?.createPost?.id;
    if (!id) return { ok: false, status: 200, detail: "buffer: no post id returned" };
    return { ok: true, postId: String(id) };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// Voholabs Studio (rank 3, TEST-FIRST — gated by
// VOHO_TEST_ENABLED="false" by default; see schedulerLegs).
// Call shape VERIFIED 2026-11-11 from the live public API docs
// (voholabs.com/docs/api) + the Studio live test (a [TEST — Kahwa]
// post scheduled +5 min published on the Haya Tech page 01:37 CET):
// auth is `Authorization: <key>` with NO Bearer prefix; POST
// {base}/posts with {"type":"schedule","date": ISO-8601 UTC,
// "shortLink": false, "tags": [], "posts": [{"integration": {"id":
// CHANNEL_ID from GET /integrations}, "settings": {post_type:
// "post", url: "", title: "", text_format_preset_id: ""}, "value":
// [{"content": "<p dir=\"auto\">MESSAGE</p>", "image": []}]}]}.
// Channel IDs are plain-text vars VOHO_CHANNEL_ID_<PAGE> (public
// IDs, not secrets). Only Haya has a channel so far — News/Sports
// return missing_page_binding and the scheduler tries the next leg.
// Do NOT flip the flag until the Worker-leg live proof passes.
// Upload one image URL to the Voholabs media library
// (POST {base}/upload-from-url). Returns { ok: true, id, path } on 2xx
// with a usable body, else { ok: false, status, code, authFailed?,
// retryAfter? }. The media is only attached when the response carries
// a string id + path AND (when the API reports one) status "ready" —
// an unready media object cannot be posted yet, so that fails closed
// too. Auth header is the bare key (NO Bearer prefix) — same as /posts.
// Proven live 2026-11-14 ~00:15 CET (9-step test): 201 { id, path,
// status: "ready" } for the verified test image.
async function vohoUploadImage(base, key, url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(base + "/upload-from-url", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: key },
      body: JSON.stringify({ url }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 429) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter };
      }
      return { ok: false, status: res.status };
    }
    const id = j?.id;
    const path = j?.path;
    if (typeof id !== "string" || !id || typeof path !== "string" || !path) return { ok: false, status: 200, code: "bad_upload_shape" };
    if (j?.status && j.status !== "ready") return { ok: false, status: 200, code: "media_not_ready" };
    return { ok: true, id, path };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// Voholabs Studio (rank 3, TEST-FIRST — gated by VOHO_TEST_ENABLED).
// PHOTO PATH (added 2026-11-14, branch fix/voholabs-photo): when the
// caller supplies a media URL, the image is uploaded FIRST via
// vohoUploadImage and the returned media is attached as value[].image[]
// on POST /posts. The photo body is the exact shape proven live by the
// 9-step API test on 2026-11-14 ~00:15 CET (upload → 201 {id, path,
// status:"ready"}; post with settings {"__type":"facebook"} and
// plain-text content → 201, queued; a Facebook post costs 0 credits).
// The TEXT-ONLY path is byte-for-byte the pre-photo code (settings
// {post_type:"post", ...}, <p dir="auto"> wrapper, image: []) — its
// settings shape is still unproven live; if a dry-run slot ever shows
// it failing, switch it to the proven {"__type":"facebook"} settings
// (one-line change; see VOHO-PHOTO-BUILD.md §3).
// FAIL-CLOSED on upload failure: a caller that supplies a media URL
// asked for a PHOTO post. Silently downgrading to text would mark the
// slot "done" with the photo missing. So an upload failure returns
// failure (NO text post attempted) and the scheduler tries the next
// leg (Buffer / Make / ...) which may handle the photo; the slot
// retries on the next attempt. Auth/429 from the upload propagate
// with the same semantics as a /posts failure so the breaker treats
// them identically. The media URL is never logged (it may carry
// signed query params). Worst-case wall time for a photo call is
// ~2 × FETCH_TIMEOUT_MS (upload + post); the chain budget
// (SCHED_CHAIN_BUDGET_MS) is checked between legs, so a slow photo
// leg can only consume the remainder of the chain, never overrun it.
// Delete a scheduled Voholabs post by id (DELETE {base}/posts/<id>).
// Proven live 2026-11-14 (9-step API test): 200 {"id", "group"}.
async function vohoDeletePost(base, key, postId) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(base + "/posts/" + encodeURIComponent(postId), {
      method: "DELETE",
      signal: ctrl.signal,
      headers: { Authorization: key },
    });
    return { ok: res.ok, status: res.status };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// Dry-run photo probe: exercise the real Voholabs leg (upload + schedule)
// once, on a far-future date, then delete the scheduled post immediately.
// Proves the worker's callVoholabs end-to-end without publishing anything.
// Runs at most once per 7 days (KV marker kahwa:voho_probe_done).
// Fail-closed: any failure is logged and the marker is NOT set, so the
// next photo slot retries. The uploaded media object is left in the
// Voholabs library (one orphaned test image; the scheduled post — the
// part that matters — is deleted). The image URL is never logged.
const VOHO_PROBE_MARKER = "kahwa:voho_probe_done";
const VOHO_PROBE_ORPHAN_KEY = "kahwa:voho_probe_orphan";
// w41-F02 (round-3 w06): the probe date is computed, not hardcoded —
// a fixed 2027-06-01 becomes a past date after that day, so the probe
// would schedule its "[TEST — Kahwa]" post for a past time. 180 days
// out keeps the "far-future date, then delete immediately" premise
// indefinitely. (The same hardcoded-date pattern at LEG_PROBE_DATE_ISO
// is a different leg's probe and is NOT touched here.)
const VOHO_PROBE_DAYS_OUT = 180;
function vohoProbeDateMs(nowMs = Date.now()) {
  return nowMs + VOHO_PROBE_DAYS_OUT * 24 * 3600 * 1000;
}
// Round-9 RV-025: the orphan key must OUTLIVE the probe's 180-day due
// horizon (vohoProbeDateMs) — the old 180-day TTL had zero margin, so
// any delay or clock skew could let the key expire before the due date.
// 200 days gives 20 days of margin and stays well under the KV 365-day
// max TTL (31,536,000 s). The orphan only needs to survive until a later
// probe run retries the delete (the done marker stays unset, so the
// probe is retried on the next run), so 200 days is ample.
const VOHO_PROBE_ORPHAN_TTL_DAYS = 200;
async function vohoDryRunPhotoProbe(env, page, imageUrl) {
  let done = null;
  try {
    done = await env.KAHWA_STATE.get(VOHO_PROBE_MARKER);
  } catch {
    // KV read failed: probe anyway (the marker is set only on success).
  }
  if (done) return;
  const base = (env.VOHO_API_BASE || "").replace(/\/$/, "");
  // w41-F01 (round-3 w06): retry a previously orphaned probe post
  // BEFORE scheduling another one. A failed delete used to leave the
  // "[TEST — Kahwa]" post scheduled with its id persisted nowhere, and
  // the unset marker made the next probe schedule a second post. The
  // orphan id is persisted in KV (below) when a delete fails, so a
  // later run can delete it; a successful retry proves the probe and
  // sets the done marker without scheduling anything new.
  let orphanId = null;
  try {
    const orphanRaw = await env.KAHWA_STATE.get(VOHO_PROBE_ORPHAN_KEY);
    if (orphanRaw) {
      try { orphanId = JSON.parse(orphanRaw).postId || null; } catch { orphanId = String(orphanRaw) || null; }
    }
  } catch {
    // KV read failed: proceed with the normal probe (the orphan, if
    // any, is retried on a later run).
  }
  if (orphanId && base && env.VOHO_API_KEY) {
    const redel = await vohoDeletePost(base, env.VOHO_API_KEY, orphanId);
    if (redel.ok) {
      try { await env.KAHWA_STATE.delete(VOHO_PROBE_ORPHAN_KEY); } catch {}
      log("voho_photo_probe_orphan_deleted", { leg: "voholabs", postId: orphanId });
      await env.KAHWA_STATE.put(VOHO_PROBE_MARKER, "1", { expirationTtl: 7 * 24 * 3600 }).catch(() => {});
      return;
    }
    log("voho_photo_probe_orphan_still_live", { leg: "voholabs", postId: orphanId, deleteStatus: redel.status || 0 });
    return;
  }
  const channelId = env["VOHO_CHANNEL_ID_" + page.toUpperCase()] || "";
  if (!channelId) {
    log("voho_photo_probe_skip", { leg: "voholabs", reason: "no channel for page" });
    return;
  }
  // Round-9 RV-028: the probe message used to be one fixed string. A
  // real post could in principle carry the exact same text, so append a
  // per-run token (epoch ms) — no real post carries
  // "[TEST — Kahwa] photo probe (dry-run, to be deleted) #<epoch-ms>".
  const probeMessage = "[TEST — Kahwa] photo probe (dry-run, to be deleted) #" + Date.now();
  const res = await callVoholabs(env, page, probeMessage, vohoProbeDateMs(), imageUrl);
  if (!res.ok) {
    log("voho_photo_probe_failed", { leg: "voholabs", status: res.status || 0, code: res.code || "" });
    return;
  }
  if (!res.postId) {
    log("voho_photo_probe_failed", { leg: "voholabs", status: 200, code: "no_post_id" });
    return;
  }
  const del = await vohoDeletePost(base, env.VOHO_API_KEY, res.postId);
  log("voho_photo_probe", { leg: "voholabs", postId: res.postId, deleted: !!del.ok, deleteStatus: del.status || 0 });
  if (del.ok) {
    await env.KAHWA_STATE.put(VOHO_PROBE_MARKER, "1", { expirationTtl: 7 * 24 * 3600 }).catch(() => {});
  } else {
    // w41-F01: persist the orphaned post id so a later probe run can
    // delete it instead of scheduling a second test post. The done
    // marker stays unset (as before) so the probe is retried. The
    // 200-day TTL covers the probe's due date with margin (see
    // VOHO_PROBE_ORPHAN_TTL_DAYS).
    log("voho_probe_orphan", { leg: "voholabs", postId: res.postId, deleteStatus: del.status || 0 });
    await env.KAHWA_STATE.put(VOHO_PROBE_ORPHAN_KEY, JSON.stringify({ postId: res.postId }), { expirationTtl: VOHO_PROBE_ORPHAN_TTL_DAYS * 24 * 3600 }).catch(() => {});
  }
}

async function callVoholabs(env, page, message, dueAtMs, mediaUrl) {
  const base = (env.VOHO_API_BASE || "").replace(/\/$/, "");
  const key = env.VOHO_API_KEY;
  if (!base || !key) return { ok: false, code: "not_configured" };
  const channelId = env["VOHO_CHANNEL_ID_" + page.toUpperCase()] || "";
  if (!channelId) return { ok: false, code: "missing_page_binding" };
  const media = typeof mediaUrl === "string" ? mediaUrl.trim() : "";
  let images = [];
  if (media) {
    if (!/^https:\/\/[^/\s]+/i.test(media) || media.length > 2048) {
      log("voho_photo_invalid_url", { leg: "voholabs" });
      return { ok: false, code: "invalid_media_url" };
    }
    const up = await vohoUploadImage(base, key, media);
    if (!up.ok) {
      log("voho_photo_upload_failed", { leg: "voholabs", status: up.status || 0, code: up.code || "" });
      if (up.authFailed) return { ok: false, status: up.status, authFailed: true };
      if (up.status === 429) {
        return { ok: false, status: 429, retryAfter: up.retryAfter, dailyExhausted: false, resetAt: up.retryAfter ? Date.now() + up.retryAfter * 1000 : 0 };
      }
      return { ok: false, status: up.status || 0, code: up.code || "photo_upload_failed" };
    }
    images = [{ id: up.id, path: up.path }];
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const safe = (message || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    // Photo posts use the live-proven body verbatim (settings
    // {"__type":"facebook"}, plain-text content). Text posts keep the
    // pre-photo body byte-for-byte (see the header comment above).
    const settings = images.length ? { __type: "facebook" } : { post_type: "post", url: "", title: "", text_format_preset_id: "" };
    const content = images.length ? message || "" : `<p dir="auto">${safe}</p>`;
    const res = await fetch(base + "/posts", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: key },
      body: JSON.stringify({
        type: "schedule",
        date: new Date(dueAtMs).toISOString(),
        shortLink: false,
        tags: [],
        posts: [
          {
            integration: { id: channelId },
            settings,
            value: [{ content, image: images }],
          },
        ],
      }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 429) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: false, resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      return { ok: false, status: res.status };
    }
    // POST /posts returns an ARRAY [{postId, integration}] live (9-step
    // test 2026-11-14 ~00:15 CET, step 5: 201 [{"postId":"..."}]); the
    // object shapes ({id}, {data:{id}}, {postId}) stay as fallbacks.
    // Without the array case postId came back null, so the dry-run
    // probe never deleted its test post and never set its marker.
    const id = j?.id || j?.data?.id || j?.postId || (Array.isArray(j) && j[0] ? j[0].postId || j[0].id : null) || null;
    // A 2xx with no post id is a failure, not a success (w42-F03): the
    // sibling legs (WoopSocial, Shapeless, Hermoso) all fail closed
    // here, and a null-id "success" logs sched_ok with nothing for the
    // sweep to verify — and leaves the dry-run probe's test post
    // undeleted. The array case above is already handled, so a null id
    // now means a genuine no-id response. code: "no_post_id" keeps the
    // probe's failure taxonomy (vohoDryRunPhotoProbe logs res.code, and
    // the file already uses "no_post_id" for this condition).
    if (!id) return { ok: false, status: 200, code: "no_post_id", detail: "voholabs: no post id returned" };
    return { ok: true, postId: String(id) };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// BrightBean Studio (rank 17, TEST-FIRST — gated by
// BRIGHTBEAN_ENABLED="false" by default; see schedulerLegs).
// Call shape VERIFIED 2026-12-02 from the live platform API spec
// (GET /api/v1/openapi.json on api-platform.brightbean.xyz, 32 paths)
// + the live API test the same day (GET /me 200, GET /accounts 200,
// media upload 201 → PUT → complete 200, UI draft create/delete):
// auth is `Authorization: Bearer <key>`; POST {base}/posts/ with
// {"accounts": [CHANNEL_ID], "caption": "<plain text>",
// "delivery": {"mode": "at", "at": "<ISO-8601 UTC>"},
// "mediaAssetIds": ["<uuid>", ...]}. 201 returns
// {"post": {"id": "<uuid>", "status": "scheduled", ...}}.
// The API base is a const (NOT studio.brightbean.xyz — a separate
// product with no account on it; the account + key live on
// platform.brightbean.xyz). The key is the Infisical
// BRIGHTBEAN_API_KEY ("kahwa-worker-3", never expires). The channel
// ID is the plain var BRIGHTBEAN_CHANNEL_ID (the Haya channel uuid —
// public ID, not a secret). Only Haya is served: any other page
// returns missing_page_binding, so News/Sports content can never
// land on the Haya page. Do NOT flip the flag until the Haya channel
// is connected and the Worker-leg live proof passes.
// A custom User-Agent is sent on every call: Cloudflare fronts the
// API and 403s default library UAs (error 1010 — proven 2 Dec 2026
// against the Python-stdlib UA; the worker string below is new and
// the first live call confirms it — if it ever 403s, switch to the
// proven "kahwa-test/1.0").
// Upload one image URL to the BrightBean media library
// (POST {base}/media/uploads → PUT bytes to the presigned URL →
// POST {base}/media/uploads/{id}/complete). Returns
// { ok: true, id } on a completed asset, else
// { ok: false, status, code, authFailed?, retryAfter? }. The media
// is only attached when the complete call returns a string id —
// an unready/failed upload fails closed. The media URL is never
// logged (it may carry signed query params). Worst-case wall time
// for a photo call is NOT ~5 × FETCH_TIMEOUT_MS: the part loop below
// runs partCount sequential PUTs (plus part-signing POSTs when the
// initiate call returns only the first few URLs), each with its own
// FETCH_TIMEOUT_MS budget — a 10-part upload is ~13 timeouts, and the
// chain budget (SCHED_CHAIN_BUDGET_MS) is checked only between legs, so
// this leg can overrun it several times over. The 10 MB media cap
// bounds the bytes, not the part count.
async function bbUploadImage(base, key, url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  let bytes;
  let contentType = "application/octet-stream";
  try {
    const img = await fetch(url, { signal: ctrl.signal });
    if (!img.ok) return { ok: false, status: img.status };
    const ct = img.headers.get("content-type");
    if (ct) contentType = ct.split(";")[0].trim() || contentType;
    // Wave 6 W3-F03 (3 Dec 2026): the content-type was trusted blindly —
    // a 200 carrying an HTML error page (hotlink protection, signed-URL
    // expiry page) was uploaded as an "image" and the leg proceeded to
    // post with a broken asset. A declared non-image type fails here.
    // (No header at all is still accepted: some origins omit it for a
    // real image, and the type alone cannot prove the bytes are bad.)
    const mediaType = ct ? ct.split(";")[0].trim().toLowerCase() : "";
    if (mediaType && !mediaType.startsWith("image/")) return { ok: false, status: 200, code: "bad_media_type" };
    bytes = new Uint8Array(await img.arrayBuffer());
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
  if (!bytes || bytes.byteLength === 0) return { ok: false, status: 200, code: "empty_media" };
  // Wave 6 W3-F03: the whole image was buffered into Worker memory with
  // no cap, unlike the sibling callShapeless media block which refuses
  // buf.byteLength > 10e6 ("media_too_big"). A very large file (or a
  // hostile/misconfigured origin) could exhaust Worker memory mid-upload
  // — after some part PUTs may already have succeeded, leaving orphaned
  // BrightBean media objects. Same 10 MB cap as the sibling.
  if (bytes.byteLength > 10e6) return { ok: false, status: 200, code: "media_too_big" };
  const ctrl2 = new AbortController();
  const timer2 = setTimeout(() => ctrl2.abort(), FETCH_TIMEOUT_MS);
  let up;
  try {
    const res = await fetch(base + "/media/uploads", {
      method: "POST",
      signal: ctrl2.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "User-Agent": BB_USER_AGENT },
      body: JSON.stringify({ mediaType: "image", sizeBytes: bytes.byteLength }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 429) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter };
      }
      return { ok: false, status: res.status };
    }
    up = j;
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer2);
  }
  const uploadId = up?.mediaAssetId;
  const partSize = up?.partSize;
  const partCount = up?.partCount;
  const urls = Array.isArray(up?.urls) ? up.urls : [];
  if (typeof uploadId !== "string" || !uploadId || !Number.isInteger(partSize) || partSize <= 0 || !Number.isInteger(partCount) || partCount <= 0 || urls.length === 0) {
    return { ok: false, status: 200, code: "bad_upload_shape" };
  }
  // PUT every part; sign more URLs via /parts when the initiate call
  // only returned the first few (it returns up to 8).
  const parts = [];
  const urlByPart = new Map(urls.map((u) => [u.partNumber, u.url]));
  for (let partNumber = 1; partNumber <= partCount; partNumber++) {
    let putUrl = urlByPart.get(partNumber);
    if (!putUrl) {
      const ctrl3 = new AbortController();
      const timer3 = setTimeout(() => ctrl3.abort(), FETCH_TIMEOUT_MS);
      try {
        const res = await fetch(base + "/media/uploads/" + encodeURIComponent(uploadId) + "/parts", {
          method: "POST",
          signal: ctrl3.signal,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "User-Agent": BB_USER_AGENT },
          body: JSON.stringify({ fromPart: partNumber, count: Math.min(16, partCount - partNumber + 1) }),
        });
        const j = await res.json().catch(() => null);
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
          if (res.status === 429) {
            const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
            return { ok: false, status: 429, retryAfter };
          }
          return { ok: false, status: res.status };
        }
        for (const u of Array.isArray(j?.urls) ? j.urls : []) urlByPart.set(u.partNumber, u.url);
        putUrl = urlByPart.get(partNumber);
      } catch (e) {
        return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
      } finally {
        clearTimeout(timer3);
      }
      if (!putUrl) return { ok: false, status: 200, code: "bad_upload_shape" };
    }
    const start = (partNumber - 1) * partSize;
    const chunk = bytes.slice(start, Math.min(start + partSize, bytes.byteLength));
    const ctrl4 = new AbortController();
    const timer4 = setTimeout(() => ctrl4.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(putUrl, {
        method: "PUT",
        signal: ctrl4.signal,
        headers: { "Content-Type": contentType },
        body: chunk,
      });
      if (!res.ok) return { ok: false, status: res.status };
      const etag = res.headers.get("etag");
      if (!etag) return { ok: false, status: 200, code: "bad_upload_shape" };
      parts.push({ partNumber, etag });
    } catch (e) {
      return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
    } finally {
      clearTimeout(timer4);
    }
  }
  const ctrl5 = new AbortController();
  const timer5 = setTimeout(() => ctrl5.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(base + "/media/uploads/" + encodeURIComponent(uploadId) + "/complete", {
      method: "POST",
      signal: ctrl5.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "User-Agent": BB_USER_AGENT },
      body: JSON.stringify({ parts }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 429) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter };
      }
      return { ok: false, status: res.status };
    }
    const id = j?.id;
    if (typeof id !== "string" || !id) return { ok: false, status: 200, code: "bad_upload_shape" };
    return { ok: true, id };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer5);
  }
}

// BrightBean Studio (rank 17, TEST-FIRST — gated by BRIGHTBEAN_ENABLED).
// PHOTO PATH: when the caller supplies a media URL, the image is
// uploaded FIRST via bbUploadImage and the returned asset id is
// attached as mediaAssetIds on POST /posts/. FAIL-CLOSED on upload
// failure: a caller that supplies a media URL asked for a PHOTO
// post. Silently downgrading to text would mark the slot "done"
// with the photo missing. So an upload failure returns failure (NO
// text post attempted) and the scheduler tries the next leg; the
// slot retries on the next attempt. Auth/429 from the upload
// propagate with the same semantics as a /posts failure so the
// breaker treats them identically. The media URL is never logged.
// TEXT posts send the caption as-is (plain text, no HTML wrapper —
// BrightBean takes a plain caption, unlike Voholabs' <p> wrapper).
// No idempotencyKey is sent: no stable post id reaches this leg, so
// a retry after a 5xx could re-create the post — the sweep's
// story_hash dedupe on the Page feed is the backstop, same as the
// other legs (Buffer/Voholabs send none either).
async function callBrightBean(env, page, message, dueAtMs, mediaUrl) {
  const key = env.BRIGHTBEAN_API_KEY;
  if (!key) return { ok: false, code: "not_configured" };
  // Single channel var = the Haya channel uuid. Any other page has
  // no channel here — skip, never post another page's content to Haya.
  if (page !== "haya") return { ok: false, code: "missing_page_binding" };
  const channelId = (env.BRIGHTBEAN_CHANNEL_ID || "").trim();
  if (!channelId) return { ok: false, code: "missing_page_binding" };
  const media = typeof mediaUrl === "string" ? mediaUrl.trim() : "";
  let mediaAssetIds = [];
  if (media) {
    if (!/^https:\/\/[^/\s]+/i.test(media) || media.length > 2048) {
      log("bb_photo_invalid_url", { leg: "brightbean" });
      return { ok: false, code: "invalid_media_url" };
    }
    const up = await bbUploadImage(BRIGHTBEAN_API_BASE, key, media);
    if (!up.ok) {
      log("bb_photo_upload_failed", { leg: "brightbean", status: up.status || 0, code: up.code || "" });
      if (up.authFailed) return { ok: false, status: up.status, authFailed: true };
      if (up.status === 429) {
        return { ok: false, status: 429, retryAfter: up.retryAfter, dailyExhausted: false, resetAt: up.retryAfter ? Date.now() + up.retryAfter * 1000 : 0 };
      }
      return { ok: false, status: up.status || 0, code: up.code || "photo_upload_failed" };
    }
    mediaAssetIds = [up.id];
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(BRIGHTBEAN_API_BASE + "/posts/", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "User-Agent": BB_USER_AGENT },
      body: JSON.stringify({
        accounts: [channelId],
        caption: message || "",
        ...(mediaAssetIds.length ? { mediaAssetIds } : {}),
        delivery: { mode: "at", at: new Date(dueAtMs).toISOString() },
      }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 402) {
        log("bb_paid_gate", { leg: "brightbean", error: typeof j?.error === "string" ? j.error.slice(0, 80) : "" });
        return { ok: false, status: 402, code: "paid_gate" };
      }
      if (res.status === 429) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: false, resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      return { ok: false, status: res.status };
    }
    // POST /posts/ returns 201 {"post": {"id", "status", ...}} live
    // (spec + 2 Dec 2026 test); {id} stays as a fallback shape.
    const id = j?.post?.id || j?.id || null;
    if (!id) return { ok: false, status: 200, code: "no_post_id", detail: "brightbean: no post id returned" };
    return { ok: true, postId: String(id) };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// WoopSocial (rank 2, TEST-FIRST — gated by WOOP_TEST_ENABLED="false"
// by default; see schedulerLegs). Free, unlimited Facebook posts,
// 2 social accounts on Free. API: POST
// https://api.woopsocial.com/v1/posts, Bearer WOOPSOCIAL_API_KEY.
// Text-only Facebook post: content [{text}], schedule
// SCHEDULE_FOR_LATER + scheduledFor (ISO 8601 UTC, must be in the
// future), socialAccounts [{platform: "FACEBOOK", socialAccountId,
// postType: "TEXT_ONLY"}]. Per-page account IDs are vars
// WOOPSOCIAL_ACCOUNT_ID_<PAGE> (sports: 193159089465851904).
// Response: the created post object; its id is the parent post id.
// Do NOT flip the flag until a live API test passes (a DRAFT post
// via the API, verified in the WoopSocial dashboard, then deleted).
async function callWoopSocial(env, page, message, dueAtMs) {
  const key = env.WOOPSOCIAL_API_KEY;
  const accountId = env["WOOPSOCIAL_ACCOUNT_ID_" + page.toUpperCase()];
  if (!key || !accountId) return { ok: false, code: "not_configured" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch("https://api.woopsocial.com/v1/posts", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        content: [{ text: message }],
        schedule: { type: "SCHEDULE_FOR_LATER", scheduledFor: new Date(dueAtMs).toISOString() },
        socialAccounts: [{ platform: "FACEBOOK", socialAccountId: accountId, postType: "TEXT_ONLY" }],
      }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 429) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: false, resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      return { ok: false, status: res.status };
    }
    const id = j?.id || null;
    if (!id) return { ok: false, status: 200, detail: "woopsocial: no post id returned" };
    return { ok: true, postId: String(id) };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// Flow legs (Activepieces rank 4, Make rank 11, Zapier rank 14):
// one generic webhook POST. The flow runs at call time and
// publishes immediately — there is no queue inside these legs.
// Payload carries the story_hash so the flow (or the Worker sweep)
// can dedup. A 2xx means the flow accepted the post (the flow's
// own publish result is not visible here — the sweep verifies the
// Page feed by story_hash).
// Generic webhook leg (Activepieces, Make, Zapier, OttoKit,
// Latenode, FastHook, Albato, Pipedream, IFTTT). Three payload
// shapes: "legacy" {page, message, story_hash} (the Worker's
// original shape — Activepieces, Make were built against it),
// "kahwa" {text, page_id} (the standard shape the new 2026-11-09
// legs were built against — OttoKit, Latenode, FastHook, Albato,
// Pipedream, IFTTT), and "zapier" {page_id, message, story_hash}
// (the Zapier Zap built 2026-11-10 maps Page <- page_id and
// Message <- message — it needs both). For "kahwa" and "zapier"
// the Page ID comes from CATEGORY_META[category] (env
// FB_PAGE_ID_NEWS/SPORTS/TECH).
async function callSchedulerWebhook(env, url, page, category, message, storyHash, payload = "legacy") {
  if (!url) return { ok: false, code: "not_configured" };
  let body;
  if (payload === "kahwa") {
    const meta = CATEGORY_META[category];
    const pageId = meta ? env[meta.pageIdVar] : "";
    if (!pageId) return { ok: false, code: "missing_page_binding", detail: meta ? meta.pageIdVar : "no category meta" };
    body = JSON.stringify({ text: message, page_id: pageId });
  } else if (payload === "zapier") {
    // The Zap (built 2026-11-10) maps Page <- page_id (numeric) and
    // Message <- message. It needs BOTH: "legacy" has message but no
    // page_id, "kahwa" has page_id but calls the text "text".
    const meta = CATEGORY_META[category];
    const pageId = meta ? env[meta.pageIdVar] : "";
    if (!pageId) return { ok: false, code: "missing_page_binding", detail: meta ? meta.pageIdVar : "no category meta" };
    body = JSON.stringify({ page_id: pageId, message, story_hash: storyHash });
  } else if (payload === "legacy") {
    body = JSON.stringify({ page, message, story_hash: storyHash });
  } else {
    // Unknown payload shape: fail closed BEFORE any fetch. The old
    // catch-all else silently sent the legacy body for any typo'd
    // shape (e.g. "kahwa-typo"), so a mis-keyed leg published
    // nothing (or to the wrong page) while the dispatcher recorded
    // sched_ok. Only "legacy" / "kahwa" / "zapier" exist in
    // schedulerLegs, so no live leg takes this branch.
    return { ok: false, code: "unknown_payload", detail: String(payload).slice(0, 40) };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 429) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: false, resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      return { ok: false, status: res.status };
    }
    const j = await res.json().catch(() => null);
    // w42-F01 (round-3 w06): a 2xx carrying a parseable error body is
    // a soft failure so the dispatcher tries the next leg — a
    // paused/failed flow (e.g. Latenode returning 200 with
    // {"message":"scenario inactive"}) used to consume the post as
    // sched_ok, with no lower-ranked leg tried and the breaker never
    // opening. A bare 2xx / empty body / no id stays success BY DESIGN
    // (header comment above): the flow contract implies no id, and the
    // sweep verifies the Page feed by story_hash. This deliberately
    // does NOT mirror the sibling API legs' no-id fail-closed shape
    // (WoopSocial, Ampli w43-F01, Voholabs w42-F03) — those contracts
    // imply an id; a webhook flow's 200 means "accepted".
    if (j && typeof j === "object" && !Array.isArray(j)) {
      const st = typeof j.status === "string" ? j.status.toLowerCase() : "";
      const msg = typeof j.message === "string" ? j.message : "";
      const errBody = j.ok === false || j.success === false ||
        st === "error" || st === "failed" || st === "failure" ||
        (j.error !== undefined && j.error !== null && j.error !== false) ||
        /scenario inactive|scenario (is )?(paused|inactive|disabled)/i.test(msg);
      if (errBody) {
        const detailPart = (typeof j.error === "string" && j.error) || msg || (typeof j.status === "string" && j.status) || "flow error";
        return { ok: false, status: 200, detail: ("scheduler: " + detailPart).slice(0, 120) };
      }
    }
    const id = j?.id || j?.post_id || null;
    return { ok: true, postId: id ? String(id) : null };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// Status 200 Uploads (rank 12, emergency): REST API on Free, 30
// successful posts/mo. Idempotency-Key = the story_hash (a retry
// of the same post is a no-op server-side). 429 monthly_limit_reached
// carries error.resets_at = 1st of next month — honour it.
// Endpoint is a var (STATUS200_ENDPOINT, empty = skipped) — verify
// the exact path at deploy.
async function callStatus200(env, page, message, storyHash, dueAtMs) {
  const endpoint = env.STATUS200_ENDPOINT || "";
  const key = env.STATUS200_API_KEY;
  if (!endpoint || !key) return { ok: false, code: "not_configured" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "Idempotency-Key": storyHash },
      // Real API shape (verified 2026-11-10 from the OpenAPI spec
      // status200uploads.com/openapi.yaml): POST /api/v2/posts with
      // body {post:{accountId, platform, content:{text}, scheduledFor?}}.
      // accountId "@salsalo" is the profile handle (Free = 1 profile =
      // Kahwa news only). Media is not required for a Facebook text
      // post. scheduledFor = dueAt (now+5m) schedules it for 5 min out.
      body: JSON.stringify({ post: { accountId: "@salsalo", platform: "facebook", content: { text: message }, scheduledFor: new Date(dueAtMs).toISOString() } }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 429) {
        const resetsAt = j?.error?.resets_at ? Date.parse(j.error.resets_at) : 0;
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        // Only a monthly-limit 429 exhausts the leg until the 1st of next
        // month (w42-F02): the error must be monthly_limit_reached with
        // a valid resets_at. A plain rate-limit 429 behaves like the
        // sibling legs — dailyExhausted:false with retryAfter honoured —
        // so one transient throttle no longer takes the leg out for weeks.
        const errCode = j?.error?.code || j?.error?.type || j?.code || "";
        const monthly = errCode === "monthly_limit_reached" && Number.isFinite(resetsAt) && resetsAt > 0;
        return { ok: false, status: 429, retryAfter, dailyExhausted: monthly, resetAt: monthly ? resetsAt : (retryAfter ? Date.now() + retryAfter * 1000 : 0) };
      }
      return { ok: false, status: res.status };
    }
    // Wave 6 W3-F01 (3 Dec 2026, verified against the live spec
    // status200uploads.com/openapi.yaml, spec version 2026-10-06): the
    // old code read only j.id / j.data.id, but this leg ALWAYS schedules
    // (scheduledFor = dueAt, now+5m), and a scheduled answer is 202 with
    // code "scheduled" whose identifier is scheduled_post_id (top-level,
    // data, or status200) — so postId was ALWAYS null. Switch on the
    // spec's code instead:
    // - scheduled / queued_for_next_day: the post IS accepted (re-sending
    //   would double-post — a 202 is "never a failure: do not send the
    //   request again"), so ok:true with the scheduled_post_id; the code
    //   + scheduledAt name the outcome honestly (queued means it lands
    //   next UTC day, not in 5 min) instead of a bare on-time success.
    // - still_publishing / schedule_unconfirmed: outcome unknown, the
    //   post may already be live — again NOT a failure (a failure would
    //   make the dispatcher try the next leg and double-post). The
    //   status200 post id is returned when present; the code names the
    //   uncertainty and the sweep's story_hash feed check stays the
    //   backstop.
    // - processing (no code): background upload, id in data/status200.
    // - a 2xx with NO id anywhere is a failure, not a success (Ampli
    //   w43-F01 pattern) — the dispatcher must try the next leg rather
    //   than log sched_ok with nothing to audit against.
    const code = j?.code || "";
    const scheduledId = j?.scheduled_post_id || j?.data?.scheduled_post_id || j?.status200?.scheduled_post_id || null;
    const postedId = j?.id || j?.data?.id || j?.post_id || j?.status200?.post_id || null;
    const scheduledAt = j?.scheduled_at || j?.data?.scheduled_at || null;
    if (code === "scheduled" || code === "queued_for_next_day") {
      return { ok: true, postId: scheduledId ? String(scheduledId) : null, code, scheduledAt: scheduledAt || null };
    }
    if (code === "still_publishing" || code === "schedule_unconfirmed") {
      return { ok: true, postId: postedId ? String(postedId) : null, code };
    }
    const id = postedId || scheduledId;
    if (!id) return { ok: false, status: 200, detail: "status200: no post id returned" };
    return { ok: true, postId: String(id) };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// Ampli (rank 13, emergency): free $0, 3 channels, 30 published
// posts/mo, public API on every plan (1 API key on Free). All 3 Pages.
// Endpoint is a var (AMPLI_ENDPOINT, empty = skipped)
// — verify the exact path at deploy.
// Ampli social account ids (GET /api/v1/accounts, 2026-11-10; Haya connected
// 2026-11-22, id 2125 — Free plan allows 3 channels, verified live in the
// Ampli dashboard: 3/3 channels, 30 posts/month):
// Kahwa news = 1986, Kahwa sports = 1987, Haya tech = 2125. A page with
// no id here is skipped by the dispatcher (see the ampli guard
// in publishViaScheduler) — it is never a leg failure.
const AMPLI_ACCOUNT_BY_PAGE = { news: "1986", sports: "1987", haya: "2125" };
async function callAmpli(env, page, message, storyHash, dueAtMs) {
  const endpoint = env.AMPLI_ENDPOINT || "";
  const key = env.AMPLI_API_KEY;
  if (!endpoint || !key) return { ok: false, code: "not_configured" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      signal: ctrl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      // Real API shape (verified 2026-11-10 from useampli.com/docs):
      // POST /api/v1/posts with body {socialAccountIds:[id], caption,
      // publishNow:true}. socialAccountIds are Ampli's own ids (GET
      // /accounts), NOT the Facebook Page id. publishNow posts at once.
      body: JSON.stringify({ socialAccountIds: [AMPLI_ACCOUNT_BY_PAGE[page]], caption: message, publishNow: true, timezone: "Africa/Algiers" }),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, authFailed: true };
      if (res.status === 429) {
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: false, resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      return { ok: false, status: res.status };
    }
    const id = j?.id || j?.data?.id || null;
    // A 2xx with no post id is a failure, not a success (w43-F01):
    // the dispatcher would otherwise log sched_ok and clear the leg's
    // breaker with no provider post id to audit or verify against —
    // the same fail-closed shape WoopSocial / Shapeless / Hermoso
    // already use ("<leg>: no post id returned").
    if (!id) return { ok: false, status: 200, detail: "ampli: no post id returned" };
    return { ok: true, postId: String(id) };
  } catch (e) {
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// ==================================================================
// ShapelessAI + Hermoso scheduler legs (added 2026-11-14, owner
// order: both legs serve ALL THREE pages — parity, not Sports-only).
// API shapes are copied from the goalbot's proven publishers
// (kahwa-goalbot worker.js: shapelessPost / hermosoPost, live since
// Oct 2026; the goalbot's ?sstat=1 / ?hstat=1 show both legs keyed
// and healthy). The worker adapts them to the scheduler result shape
// ({ok, postId, status, authFailed, queueFull, dailyExhausted,
// resetAt, retryAfter, isBlock, code, detail}) so the breaker and
// the chain-budget rules apply unchanged.
// BOTH legs publish IMMEDIATELY (no scheduledAt): that is the shape
// the goalbot proves live (Ampli, rank 13, does the same with
// publishNow:true). The worker's other scheduled legs post at dueAt
// (now+5 min); a slot runs at its slot time, so immediate publish is
// on-time publish, and the sweep still verifies the Page feed by
// story_hash. dueAtMs is accepted for the dispatcher signature and
// ignored — documented, not accidental.
// SHARED BUDGETS (one counter per leg for ALL pages, in KAHWA_STATE):
// Shapeless 10 posts/UTC day + 125 credits/month (1 credit per post
// attempt — the credit/post relation is UNVERIFIED; the provider's
// 402 free_daily_cap is the hard backstop); Hermoso 5 posts/calendar
// month. A claim is made AFTER the media upload and BEFORE the
// create call, and refunded (best-effort) on 402/429/auth/
// no-id AND on 5xx/408 — a 5xx/408 is a DEFINITIVE error response
// (round 9 RV-022: the provider answered and no post id came back,
// so nothing is known to have published; refunding keeps a provider
// outage from burning the scarce caps). Only failures with NO
// response at all keep the claim — exactly the goalbot's rule ("a
// failed post keeps its slot": other failures keep the claim),
// because there the post may have landed. Timeout (AbortError) IS
// refunded, in the catch blocks below (w44-F02). KV read-modify-write can
// race by ±1 under concurrent slots; the provider cap is the
// backstop, and the volume (36 slots/day) makes a race harmless.
// ==================================================================

// Shapeless connection IDs (GET /api/connections, verified
// 2026-11-14, browser task): public IDs, not secrets. Vars
// SHAPELESS_CONN_<PAGE> override; the map is the verified fallback.
// The IDs are NOT in wrangler.toml on purpose: the worker is at the
// Workers Free limit of 64 variables exactly (38 plain + 26 secret,
// verified 3 Dec 2026 via the Cloudflare API) — adding vars is
// refused (400 code 10055) until slots are freed.
// Round-9 RV-030: the fallback is LOAD-BEARING today — no
// SHAPELESS_CONN_<PAGE> vars exist live at all — so every fallback use
// is logged (shapeless_conn_fallback, page only) to make staleness
// countable. Wiring via env is BLOCKED 3 Dec 2026: the worker is at
// the Workers Free limit of 64 variables (38 plain + 26 secret); an
// add returns 400 code 10055. To wire these 3, 3 variable slots must
// be freed first (no var is provably dead — every live var name occurs
// in worker.js, incl. dynamic PREFIX_<PAGE> lookups) or upgrade to
// Workers Paid. Values to set when slots exist:
// SHAPELESS_CONN_NEWS=c27c9864-3383-4e89-8ee1-0d964eb0660f,
// SHAPELESS_CONN_SPORTS=156f60a5-0199-483a-9dba-3d399b14c51d,
// SHAPELESS_CONN_HAYA=be80bab3-0559-450e-aa4f-15f5006e9bbf
// (values = the map below; public IDs, verified 2026-11-14).
const SHAPELESS_CONN_BY_PAGE = {
  news: "c27c9864-3383-4e89-8ee1-0d964eb0660f",
  sports: "156f60a5-0199-483a-9dba-3d399b14c51d",
  haya: "be80bab3-0559-450e-aa4f-15f5006e9bbf",
};
// Hermoso page IDs (Facebook Page IDs, public): the leg addresses
// the page directly. FB_PAGE_ID_<PAGE> vars override; the map is the
// verified fallback — load-bearing: no FB_PAGE_ID_* vars exist live
// at all (verified 3 Dec 2026 via the Cloudflare API — the live-sync
// settings snapshot showing REPLACE_WITH_* placeholders is stale).
// Round-9 RV-030: every fallback use is logged (hermoso_page_fallback,
// page only) to make staleness countable. The leg looks up
// FB_PAGE_ID_<page> with page in news/sports/haya. Wiring via env is
// BLOCKED 3 Dec 2026 by the Workers Free 64-variable limit (see the
// Shapeless comment above — an add returns 400 code 10055); 3 slots
// must be freed first or upgrade to Paid. Values to set when slots
// exist: FB_PAGE_ID_NEWS=1421674611030655,
// FB_PAGE_ID_SPORTS=1376897938841799,
// FB_PAGE_ID_HAYA=1319960804543916 (new var)
// (values = the map below; public Page IDs, verified 2026-11-14).
const HERMOSO_PAGE_BY_PAGE = {
  news: "1421674611030655",
  sports: "1376897938841799",
  haya: "1319960804543916",
};

const SHAPELESS_DAY_CAP = 10;    // Free: 10 posts per UTC day, all pages
// Round-9 RV-027: the UTC day/month keys below MATCH the provider
// reset for Shapeless — VERIFIED 3 Dec 2026 against the vendor docs
// (shapelessai.com/docs + /free: "10 posts a day, 60 a month, counted
// on the UTC day and month each post goes out in"; a 402
// free_daily_cap / free_monthly_cap carries resetsAt, honoured by the
// 402 arm in callShapeless). No TZ fix was needed here; this comment
// is the verification record.
const SHAPELESS_MONTH_CAP = 125; // Free: 125 credits/month, all pages
const HERMOSO_MONTH_CAP = 5;     // Free: 5 posts per calendar month, all pages
// Round-9 RV-027: the Hermoso month TZ is UNVERIFIED — no monthly
// reset is stated in the current vendor docs (Free is stated as 10
// posts total on 3 channels, with no reset); the UTC-month key is kept
// as the conservative per-month approximation and the provider's
// 402/refusal is the backstop (the 402 arm below fails closed until
// next UTC month start). Owed live check: confirm the reset against
// the live Hermoso account (usage endpoint / a 402 resetsAt
// observation). NOTE: the vendor's current "10 posts total" Free
// allowance is stricter over time than this 5/month local cap — the
// local counter is a per-month guard only, not the provider limit.

function shapelessConnFor(env, page) {
  const v = env["SHAPELESS_CONN_" + String(page || "").toUpperCase()] || "";
  if (v && !v.startsWith("REPLACE_WITH_")) return v;
  const fb = SHAPELESS_CONN_BY_PAGE[page] || "";
  if (fb) log("shapeless_conn_fallback", { leg: "shapeless", page: String(page || "") });
  return fb;
}
function hermosoPageIdFor(env, page) {
  const v = env["FB_PAGE_ID_" + String(page || "").toUpperCase()] || "";
  if (v && !v.startsWith("REPLACE_WITH_")) return v;
  const fb = HERMOSO_PAGE_BY_PAGE[page] || "";
  if (fb) log("hermoso_page_fallback", { leg: "hermoso", page: String(page || "") });
  return fb;
}

// Shared-budget counters (KAHWA_STATE). Keys:
//   kahwa:shapeless-day:<YYYY-MM-DD UTC>   (TTL 48 h)
//   kahwa:shapeless-month:<YYYY-MM UTC>     (TTL 40 d)
//   kahwa:hermoso-month:<YYYY-MM UTC>       (TTL 40 d)
// Round-9 RV-026: a corrupt/unreadable counter used to read as 0,
// silently — a non-numeric KV value (NaN) or a KV error reset the
// counter and allowed over-posting up to the cap again. Corruption now
// surfaces: budgetRead returns -1 (distinct from any valid count) and
// logs budget_read_corrupt {key, reason} (never the value). All cap
// gates treat a negative read as exhausted (fail-closed); claim/refund
// refuse to write over a corrupt counter (budget_claim_blocked /
// budget_refund_blocked) instead of laundering it back to a fresh 1/0.
async function budgetRead(env, key) {
  if (!env.KAHWA_STATE) return 0;
  let raw;
  try {
    raw = await env.KAHWA_STATE.get(key);
  } catch (e) {
    log("budget_read_corrupt", { key, reason: "kv_error", detail: String(e?.name || e).slice(0, 80) });
    return -1;
  }
  if (raw == null || raw === "") return 0;
  const n = parseInt(String(raw), 10);
  if (!Number.isFinite(n) || n < 0) {
    log("budget_read_corrupt", { key, reason: "corrupt_value" });
    return -1;
  }
  return n;
}
async function budgetClaim(env, key, ttlS) {
  if (!env.KAHWA_STATE) return 1;
  const cur = await budgetRead(env, key);
  if (cur < 0) { log("budget_claim_blocked", { key, reason: "corrupt_counter" }); return -1; }
  const n = cur + 1;
  try { await env.KAHWA_STATE.put(key, String(n), { expirationTtl: budgetTtlFor(key, ttlS) }); } catch (e) { log("budget_write_failed", { key, op: "claim", detail: String(e?.name || e).slice(0, 80) }); }
  return n;
}
async function budgetRefund(env, key, ttlS) {
  if (!env.KAHWA_STATE) return;
  const cur = await budgetRead(env, key);
  if (cur < 0) { log("budget_refund_blocked", { key, reason: "corrupt_counter" }); return; }
  const n = Math.max(0, cur - 1);
  try { await env.KAHWA_STATE.put(key, String(n), { expirationTtl: budgetTtlFor(key, ttlS) }); } catch (e) { log("budget_write_failed", { key, op: "refund", detail: String(e?.name || e).slice(0, 80) }); }
}
// Round-9 RV-021: budgetClaim/budgetRefund took a caller-supplied TTL
// that was never derived from the window the key guards — a TTL
// shorter than the window would reset the counter mid-window and
// allow over-posting past the cap. No live caller does this today
// (day keys 48 h, month keys 40 d), so this is hardening against a
// future caller mistake: the TTL is clamped UP to the minimum for the
// key's window (day 48 h, month 40 d). Unknown keys keep the caller's
// TTL. A clamp is logged (budget_ttl_clamped) so a caller mistake is
// visible instead of silent.
function budgetMinTtlS(key) {
  if (/-day:/.test(String(key || ""))) return 48 * 3600;
  if (/-month:/.test(String(key || ""))) return 40 * 24 * 3600;
  return 0;
}
function budgetTtlFor(key, ttlS) {
  const min = budgetMinTtlS(key);
  const ttl = Math.max(Number(ttlS) || 0, min);
  if (ttl !== ttlS) log("budget_ttl_clamped", { key, ttlS: Number(ttlS) || 0, ttl });
  return ttl;
}
function utcDayKey() { return new Date().toISOString().slice(0, 10); }
function utcMonthKey() { return new Date().toISOString().slice(0, 7); }
function nextUtcMidnightMs(nowMs) {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0);
}
function nextMonthStartMs(nowMs) {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0);
}
// One fetch with the worker's standard timeout (used by the probes).
async function fetchWithTimeout(url, init = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try { return await fetch(url, { ...init, signal: ctrl.signal }); }
  finally { clearTimeout(timer); }
}

// ShapelessAI (rank 5, TEST-FIRST — gated by SHAPELESS_TEST_ENABLED).
// Shape copied from the goalbot's shapelessPost (live): media upload
// PUT {base}/studio/attachments/<name> returns
// {attachment:{mediaKey}}; create POST {base}/posts with
// {connectionId, postText, mediaKeys?} returns {id, status}.
// Publish is IMMEDIATE (no scheduledAt — see the section header).
// 402 free_daily_cap / trial_exhausted → dailyExhausted until the
// UTC reset (resetsAt honoured when parseable); 429 → retryAfter;
// 401/403 → authFailed (probe hourly). Media upload failure FAILS
// CLOSED (no text downgrade — a photo slot marked done without its
// photo would be a silent loss, same rule as the Voholabs photo
// path). A failed create keeps the budget claim (goalbot rule),
// except 402/429/auth/no-id and 5xx/408 (round 9 RV-022: a definitive
// error response — no post id — refunds it), which refund it.
async function callShapeless(env, page, message, dueAtMs, mediaUrl) {
  const key = env.SHAPELESS_KEY;
  const conn = shapelessConnFor(env, page);
  if (!key || !conn) return { ok: false, code: !key ? "not_configured" : "missing_page_binding" };
  const dayKey = "kahwa:shapeless-day:" + utcDayKey();
  const monthKey = "kahwa:shapeless-month:" + utcMonthKey();
  const dayN = await budgetRead(env, dayKey);
  if (dayN < 0 || dayN >= SHAPELESS_DAY_CAP) {
    // Round-9 RV-026: a negative read means the counter is corrupt /
    // unreadable — fail CLOSED (block the post) instead of treating it
    // as 0 and over-posting.
    return { ok: false, status: 402, dailyExhausted: true, resetAt: nextUtcMidnightMs(Date.now()), detail: dayN < 0 ? "shapeless: daily budget unreadable" : "shapeless: daily cap reached" };
  }
  const monthN = await budgetRead(env, monthKey);
  if (monthN < 0 || monthN >= SHAPELESS_MONTH_CAP) {
    return { ok: false, status: 402, dailyExhausted: true, resetAt: nextMonthStartMs(Date.now()), detail: monthN < 0 ? "shapeless: monthly budget unreadable" : "shapeless: monthly credit cap reached" };
  }
  const base = "https://shapelessai.com/api";
  const A = { authorization: "Bearer " + String(key).trim(), "user-agent": "kahwa-worker" };
  const media = typeof mediaUrl === "string" ? mediaUrl.trim() : "";
  let mediaKeys = [];
  if (media) {
    // Image only — the worker passes picked.image (a single image
    // URL). Upload first (goalbot shape); any failure fails closed.
    const mCtrl = new AbortController();
    const mTimer = setTimeout(() => mCtrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const m = await fetch(media, { signal: mCtrl.signal });
      if (!m.ok) return { ok: false, status: m.status, code: "media_fetch_failed" };
      const buf = await m.arrayBuffer();
      if (buf.byteLength > 10e6) return { ok: false, code: "media_too_big" };
      const ext = /png/i.test(m.headers.get("content-type") || "") ? "png" : "jpg";
      const fn = `kahwa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
      // The upload gets its own FETCH_TIMEOUT_MS budget (fetchWithTimeout):
      // sharing the download's timer starved the PUT whenever the origin
      // was slow — a legal download + upload could exceed one 8 s window
      // although each step was inside it (the goalbot gives the fetch 30 s
      // and the PUT 60 s; the Hermoso leg below uses fetchWithTimeout per
      // step — this media block was the only shared-timer step).
      const u = await fetchWithTimeout(`${base}/studio/attachments/${fn}`, {
        method: "PUT",
        headers: { ...A, "content-type": m.headers.get("content-type") || "image/jpeg" },
        body: buf,
      });
      const uj = await u.json().catch(() => ({}));
      if (u.status === 401 || u.status === 403) return { ok: false, status: u.status, authFailed: true };
      const mediaKey = uj?.attachment?.mediaKey;
      if (!mediaKey) return { ok: false, status: u.status, code: "media_upload_failed" };
      mediaKeys = [mediaKey];
    } catch (e) {
      return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
    } finally {
      clearTimeout(mTimer);
    }
  }
  await budgetClaim(env, dayKey, 48 * 3600);
  await budgetClaim(env, monthKey, 40 * 24 * 3600);
  const refund = async () => {
    await budgetRefund(env, dayKey, 48 * 3600);
    await budgetRefund(env, monthKey, 40 * 24 * 3600);
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const body = { connectionId: conn, postText: message };
    if (mediaKeys.length) body.mediaKeys = mediaKeys;
    const res = await fetch(`${base}/posts`, {
      method: "POST", signal: ctrl.signal,
      headers: { ...A, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) { await refund(); return { ok: false, status: res.status, authFailed: true }; }
      if (res.status === 429) {
        await refund();
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: false, resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      if (res.status === 402) {
        await refund();
        const resetsAt = j?.resetsAt ? Date.parse(j.resetsAt) : 0;
        return { ok: false, status: 402, dailyExhausted: true, resetAt: Number.isFinite(resetsAt) && resetsAt > 0 ? resetsAt : nextUtcMidnightMs(Date.now()) };
      }
      // Round 9 RV-022: 5xx/408 is a definitive error response — the
      // provider answered, no post id came back — so the claim is
      // refunded like 402/429/auth/no-id. (Residual risk, same class
      // already accepted for those arms: a provider that created the
      // post and then failed would leave a duplicate on retry; the
      // 402 arm is the backstop if the post actually landed.)
      if (res.status === 408 || res.status >= 500) { await refund(); return { ok: false, status: res.status }; }
      return { ok: false, status: res.status };
    }
    const id = j?.id || null;
    if (!id) { await refund(); return { ok: false, status: 200, detail: "shapeless: no post id returned" }; }
    return { ok: true, postId: String(id) };
  } catch (e) {
    // A claim for a post that never completed must not silently burn
    // quota (w44-F02): the timer abort refunds the claim (the provider
    // 402 arm is the backstop if the post actually landed), and every
    // stranded claim is logged so the counter/provider disagreement is
    // countable. Other network errors keep the claim (goalbot rule for
    // unknown outcomes) but are still logged.
    if (e?.name === "AbortError") await refund();
    log("budget_claim_stranded", { leg: "shapeless", reason: String(e?.name || e).slice(0, 80) });
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  } finally {
    clearTimeout(timer);
  }
}

// Hermoso (rank 9, TEST-FIRST — gated by HERMOSO_TEST_ENABLED).
// Shape copied from the goalbot's hermosoPost (live): media must be
// Hermoso-hosted first (POST {base}/media?url=, idempotency-key,
// returns {url}); create POST {base}/posts with
// {channels:["facebook"], caption, targets:{pageId}, media?}.
// Publish is IMMEDIATE (no scheduled_at — see the section header).
// 402 / insufficient_credits → dailyExhausted until the 1st of next
// month; 429 → retryAfter; 401 / connector_error /
// authentication_error → authFailed. Media hosting failure FAILS
// CLOSED (no text downgrade). Budget: 5 posts/calendar month,
// SHARED across pages — the claim is made before the create call
// and refunded on 402/429/auth/no-id and 5xx/408 (round 9 RV-022;
// goalbot rule for the no-response failures that keep it).
async function callHermoso(env, page, message, dueAtMs, mediaUrl) {
  const key = env.HERMOSO_KEY;
  const pageId = hermosoPageIdFor(env, page);
  if (!key || !pageId) return { ok: false, code: !key ? "not_configured" : "missing_page_binding" };
  const monthKey = "kahwa:hermoso-month:" + utcMonthKey();
  const monthN = await budgetRead(env, monthKey);
  if (monthN < 0 || monthN >= HERMOSO_MONTH_CAP) {
    // Round-9 RV-026: a negative read means the counter is corrupt /
    // unreadable — fail CLOSED (block the post) instead of treating it
    // as 0 and over-posting.
    return { ok: false, status: 402, dailyExhausted: true, resetAt: nextMonthStartMs(Date.now()), detail: monthN < 0 ? "hermoso: monthly budget unreadable" : "hermoso: monthly cap reached" };
  }
  const base = "https://app.hermoso.ai/v1";
  const A = { authorization: "Bearer " + String(key).trim(), "user-agent": "kahwa-worker" };
  const media = typeof mediaUrl === "string" ? mediaUrl.trim() : "";
  let mediaArr = [];
  if (media) {
    // Single image (worker passes picked.image). Hermoso hosts it
    // first; any failure fails closed (no text downgrade).
    try {
      const u = await fetchWithTimeout(`${base}/media?url=${encodeURIComponent(media)}`, {
        method: "POST",
        headers: { ...A, "idempotency-key": crypto.randomUUID() },
      });
      const uj = await u.json().catch(() => ({}));
      if (u.status === 401 || u.status === 403) return { ok: false, status: u.status, authFailed: true };
      if (u.status === 429) {
        const retryAfter = parseRetryAfter(u.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: false, resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      // 402 / insufficient_credits on the media step is the same exhausted
      // account as on the create step (the goalbot hermosoPost errOf pauses
      // the leg for any 402, media included): pause until the 1st of next
      // month instead of a plain media_upload_failed the dispatcher
      // retries after 3 failures / 15 min. No claim exists yet (the claim
      // is made after the media step), so there is nothing to refund.
      if (u.status === 402 || uj?.error?.type === "insufficient_credits") {
        return { ok: false, status: 402, dailyExhausted: true, resetAt: nextMonthStartMs(Date.now()) };
      }
      if (!uj?.url) return { ok: false, status: u.status, code: "media_upload_failed" };
      mediaArr = [{ url: uj.url, type: "image" }];
    } catch (e) {
      return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
    }
  }
  await budgetClaim(env, monthKey, 40 * 24 * 3600);
  const refund = async () => { await budgetRefund(env, monthKey, 40 * 24 * 3600); };
  try {
    const body = { channels: ["facebook"], caption: message, targets: { pageId } };
    if (mediaArr.length) body.media = mediaArr;
    const res = await fetchWithTimeout(`${base}/posts`, {
      method: "POST",
      headers: { ...A, "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => null);
    const errType = j?.error?.type || "";
    const errCode = j?.error?.code || "";
    if (!res.ok || !j?.id) {
      if (res.status === 401 || res.status === 403 || errType === "connector_error" || errType === "authentication_error") {
        await refund();
        return { ok: false, status: res.status, authFailed: true };
      }
      if (res.status === 429) {
        await refund();
        const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
        return { ok: false, status: 429, retryAfter, dailyExhausted: false, resetAt: retryAfter ? Date.now() + retryAfter * 1000 : 0 };
      }
      if (res.status === 402 || errType === "insufficient_credits") {
        await refund();
        return { ok: false, status: 402, dailyExhausted: true, resetAt: nextMonthStartMs(Date.now()) };
      }
      // Round 9 RV-022: same 5xx/408 refund as callShapeless above —
      // a definitive error response (no post id) refunds the claim;
      // only no-response failures keep it (goalbot rule).
      if (res.status === 408 || res.status >= 500) { await refund(); return { ok: false, status: res.status, detail: errCode ? String(errCode).slice(0, 80) : undefined }; }
      if (res.ok && !j?.id) { await refund(); return { ok: false, status: 200, detail: "hermoso: no post id returned" }; }
      return { ok: false, status: res.status, detail: errCode ? String(errCode).slice(0, 80) : undefined };
    }
    return { ok: true, postId: String(j.id) };
  } catch (e) {
    // Same stranded-claim shape as callShapeless above (w44-F02).
    if (e?.name === "AbortError") await refund();
    log("budget_claim_stranded", { leg: "hermoso", reason: String(e?.name || e).slice(0, 80) });
    return { ok: false, code: "network", detail: String(e?.name || e).slice(0, 80) };
  }
}

// Dry-run probes (mirror the goalbot's ?ptest=sched shapes, which are
// live-proven): a far-future 2027 post/draft is created, read back,
// then deleted — nothing public. Each page runs at most once per marker
// TTL (7 days Shapeless, 30 days Hermoso — the Hermoso proof costs
// 1 of the 5 monthly posts IF the provider counts drafts, so it is
// monthly at most). Never blocks the slot. The probes do NOT touch
// the shared-budget counters (a probe is not a published post).
// Probe markers are PER PAGE (w44-F03): the connection/page binding
// a probe proves is per page (SHAPELESS_CONN_<PAGE>, hermosoPageIdFor),
// but the old marker was one global key, so whichever page ran first
// set it and the other two pages never probed their connections for
// the whole TTL window. (The old global keys are left to expire; they
// are never read again.)
const shapelessProbeMarker = (page) => "kahwa:shapeless_probe_done:" + page;
const hermosoProbeMarker = (page) => "kahwa:hermoso_probe_done:" + page;
// Wave 6 W3-F02 (3 Dec 2026): the probe date was a hardcoded
// 2027-06-01 — after that day both probes would schedule their test
// post in the past (provider 400 / past-dated draft). Same fix as
// w41-F02 for the Voholabs probe: compute the date 180 days out, so the
// "far-future date, then delete immediately" premise holds indefinitely.
const LEG_PROBE_DAYS_OUT = 180;
function legProbeDateISO(nowMs = Date.now()) {
  return new Date(nowMs + LEG_PROBE_DAYS_OUT * 24 * 3600 * 1000).toISOString();
}

async function shapelessDryRunProbe(env, page) {
  let done = null;
  try { done = await env.KAHWA_STATE.get(shapelessProbeMarker(page)); } catch { /* marker read failed: probe anyway */ }
  if (done) return;
  const key = env.SHAPELESS_KEY;
  const conn = shapelessConnFor(env, page);
  if (!key || !conn) {
    log("shapeless_probe_skip", { leg: "shapeless", reason: "no key/connection for page" });
    return;
  }
  const A = { authorization: "Bearer " + String(key).trim(), "user-agent": "kahwa-worker", "content-type": "application/json" };
  const AH = { authorization: A.authorization, "user-agent": A["user-agent"] };
  try {
    const r = await fetchWithTimeout("https://shapelessai.com/api/posts", {
      method: "POST", headers: A,
      body: JSON.stringify({ connectionId: conn, postText: "[TEST — Kahwa] dry-run probe (far-future draft, deleted immediately)", scheduledAt: legProbeDateISO(), visibility: "draft" }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d?.id) {
      log("shapeless_probe_failed", { leg: "shapeless", status: r.status, code: "no_post_id" });
      return;
    }
    // Marker on create, not on delete (w44-F01): a failed DELETE used
    // to leave the orphan AND guarantee a re-probe (the marker was
    // written only on x.ok), so orphans accumulated one per slot. The
    // orphan is now logged with its id instead; the marker stops the
    // re-probe loop.
    await env.KAHWA_STATE.put(shapelessProbeMarker(page), "1", { expirationTtl: 7 * 24 * 3600 }).catch(() => {});
    const g = await fetchWithTimeout("https://shapelessai.com/api/posts/" + encodeURIComponent(d.id), { headers: AH });
    const gd = await g.json().catch(() => ({}));
    const x = await fetchWithTimeout("https://shapelessai.com/api/posts/" + encodeURIComponent(d.id), { method: "DELETE", headers: AH });
    log("shapeless_probe", { leg: "shapeless", postId: String(d.id), readBack: g.status, readStatus: (gd?.post?.status || gd?.status || ""), deleted: x.ok, deleteStatus: x.status });
    if (!x.ok) log("shapeless_probe_orphan", { leg: "shapeless", postId: String(d.id), deleteStatus: x.status });
  } catch (e) {
    log("shapeless_probe_failed", { leg: "shapeless", code: "network", detail: String(e?.name || e).slice(0, 80) });
  }
}

async function hermosoDryRunProbe(env, page) {
  let done = null;
  try { done = await env.KAHWA_STATE.get(hermosoProbeMarker(page)); } catch { /* marker read failed: probe anyway */ }
  if (done) return;
  const key = env.HERMOSO_KEY;
  const pageId = hermosoPageIdFor(env, page);
  if (!key || !pageId) {
    log("hermoso_probe_skip", { leg: "hermoso", reason: "no key/page for page" });
    return;
  }
  const A = { authorization: "Bearer " + String(key).trim(), "user-agent": "kahwa-worker", "content-type": "application/json" };
  const AH = { authorization: A.authorization, "user-agent": A["user-agent"] };
  try {
    const r = await fetchWithTimeout("https://app.hermoso.ai/v1/posts", {
      method: "POST", headers: A,
      body: JSON.stringify({ channels: ["facebook"], caption: "[TEST — Kahwa] dry-run probe (far-future draft, deleted immediately)", scheduled_at: legProbeDateISO(), visibility: "draft", targets: { pageId } }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d?.id) {
      log("hermoso_probe_failed", { leg: "hermoso", status: r.status, code: "no_post_id" });
      return;
    }
    // Marker on create, not on delete (w44-F01) — same orphan-loop
    // shape as the Shapeless probe above.
    await env.KAHWA_STATE.put(hermosoProbeMarker(page), "1", { expirationTtl: 30 * 24 * 3600 }).catch(() => {});
    const g = await fetchWithTimeout("https://app.hermoso.ai/v1/posts/" + encodeURIComponent(d.id), { headers: AH });
    const gd = await g.json().catch(() => ({}));
    const x = await fetchWithTimeout("https://app.hermoso.ai/v1/posts/" + encodeURIComponent(d.id), { method: "DELETE", headers: AH });
    log("hermoso_probe", { leg: "hermoso", postId: String(d.id), readBack: g.status, readStatus: (gd?.status || ""), deleted: x.ok, deleteStatus: x.status });
    if (!x.ok) log("hermoso_probe_orphan", { leg: "hermoso", postId: String(d.id), deleteStatus: x.status });
  } catch (e) {
    log("hermoso_probe_failed", { leg: "hermoso", code: "network", detail: String(e?.name || e).slice(0, 80) });
  }
}

// Check whether a story is already on the Page's feed — the sweep's
// story_hash check (research report §5.3 rule 4). The KV record
// holds the story_hash + story_title; the Page feed holds the post
// messages (the title is embedded in every Worker-built message).
// A match means the post DID publish (via a scheduler leg that never
// marked KV) — the sweep must NOT re-create it. A feed-fetch
// failure FAILS OPEN (recovery proceeds; the Worker's claim/seen
// dedup still protects against a Worker double-post). The needle is
// the first 80 characters of the title (distinctive, robust to
// message truncation).
// Tri-state (w56-F01): true = confirmed on the Page, false =
// confirmed missing, null = could not verify (no token, short
// needle, Graph error, network/timeout, unparsable JSON). Callers
// must NEVER treat null as a miss — a failed check authorises
// nothing (a Graph blip used to downgrade a live post and re-fire it).
async function pageFeedHasStory(env, category, storyTitle) {
  const meta = CATEGORY_META[category];
  const pageId = env[meta.pageIdVar];
  const token = env[meta.tokenVar];
  if (!pageId || !token || !storyTitle) return null;
  const needle = String(storyTitle).slice(0, 80);
  if (needle.length < 10) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(`https://graph.facebook.com/${env.FB_API_VERSION || "v26.0"}/${pageId}/posts?fields=message&limit=25&access_token=${encodeURIComponent(token)}`, { signal: ctrl.signal });
      if (!res.ok) return null;
      const j = await res.json().catch(() => null);
      if (!j) return null;
      const posts = j?.data || [];
      return posts.some((p) => typeof p.message === "string" && p.message.includes(needle));
    } finally {
      clearTimeout(timer);
    }
  } catch { return null; }
}

// F3 (2026-11-21): confirm a Graph-API post id really exists on
// Facebook. GET /{post-id}?fields=id with the page token. Any failure
// (404, 400, network, no token) is false — fail closed, never assume.
// Only the Graph leg returns a real Facebook object id; every scheduler
// leg returns a queue id, so this check applies to graph-api only.
async function verifyFbPostId(env, category, postId) {
  const meta = CATEGORY_META[category];
  const pageId = env[meta.pageIdVar];
  const token = env[meta.tokenVar];
  if (!pageId || !token || !postId) return false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(`https://graph.facebook.com/${env.FB_API_VERSION || "v26.0"}/${encodeURIComponent(String(postId))}?fields=id&access_token=${token}`, { signal: ctrl.signal });
      if (!res.ok) return false;
      const j = await res.json().catch(() => null);
      return !!j?.id;
    } finally { clearTimeout(timer); }
  } catch { return false; }
}

// F3 test surface (2026-11-21): named exports for the node test harness
// (test-f3-false-done.mjs) only; no runtime behaviour. (postPickedItem /
// runSlot are exercised through the default export's /slot-check and
// /sweep endpoints, so this patch does not re-export them — the F2 patch
// already exports them and a duplicate export would be a SyntaxError.)
// checkKillSwitches is exported for test-w6w40-kill-switches-fail-closed.mjs
// (same test-surface precedent, no runtime behaviour).
export { verifyFbPostId, pageFeedHasStory, sweepRecover, checkKillSwitches };

// ------------------------------------------------------------------
// Shared publish core — used by BOTH the slot path (runSlot) and the
// capacity path (runBurst, POST /burst). One implementation, two
// callers: a fix here fixes both legs.
// ------------------------------------------------------------------

// Kill switches shared by every publishing path: KV binding, the
// WORKER_ENABLED var, the operator off flag, the Facebook 368 block.
// Returns {ok:true} or {ok:false, reason}. NEVER posts when false.
// (runSlot keeps its own inline steps 0–2 verbatim so its verified
// behavior does not change; runBurst uses this helper.)
// Fail CLOSED on KV read failure (fix 2026-12-01, w6w40): a rejected
// read used to swallow into null and behave as "no flag set", so a KV
// blip defeated the operator kill flag and the Facebook-block guard on
// the runBurst/runDeskPost paths. An unreadable kill switch must block.
async function checkKillSwitches(env) {
  const now = Date.now();
  if (!env.KAHWA_STATE) return { ok: false, reason: "no KV binding" };
  if ((env.WORKER_ENABLED || "true") !== "true") return { ok: false, reason: "worker disabled" };
  let off;
  try { off = await env.KAHWA_STATE.get("kahwa:off"); } catch { return { ok: false, reason: "kill switch read failed" }; }
  if (off === "1") return { ok: false, reason: "operator off flag" };
  let fbBlock;
  try { fbBlock = await env.KAHWA_STATE.get("kahwa:fb_block", "json"); } catch { return { ok: false, reason: "kill switch read failed" }; }
  // Wave 6 W3-F05 (3 Dec 2026): the w6w40 fix made a KV READ FAILURE
  // fail closed, but a malformed VALUE still failed open. KV "json"
  // parses any valid JSON, so "1", 123, true, or {"until": "<string>"}
  // made fbBlock.until undefined/NaN and the guard silently passed.
  // A kill switch must treat "record present but uninterpretable" the
  // same as "record unreadable": fail closed. (Absent = null = no block.)
  if (fbBlock !== null && fbBlock !== undefined) {
    if (typeof fbBlock !== "object" || Array.isArray(fbBlock) || typeof fbBlock.until !== "number" || !Number.isFinite(fbBlock.until)) {
      return { ok: false, reason: "facebook block unreadable" };
    }
    if (fbBlock.until > now) return { ok: false, reason: "facebook blocked" };
  }
  return { ok: true };
}

// Pick the next fresh, clean story for a page: fetch both feeds,
// corroborate, skip seen/banned items. Returns {picked, seen,
// feedsChecked} or {picked: null, reason, seen, feedsChecked}.
// `seen` is the day's seen-hash set (shared across slot and burst
// posts for the page — a story is posted at most once per day,
// whichever leg posts it). `extraSeen` holds hashes posted by the
// current invocation but not yet written to KV (burst batching —
// see runBurst); they are skipped exactly like seen ones.
// ------------------------------------------------------------------
// Slot news-worthiness (fix 2026-11-20, slot-quality): the slot path
// used to take the FIRST passing item in feed order — BBC's top 5 are
// all soft features, so the pick was systematically a feature, not
// news (the 12:30 ghost post: a 5h22m-old feature, no facts, 240 px
// photo). Score title+description; the pick is the highest scorer,
// and a slot needs >= SLOT_MIN_SCORE to post at all. Slots are hourly,
// so an item older than SLOT_MAX_AGE_MIN is not news any more.
// ------------------------------------------------------------------
const SLOT_MIN_SCORE = 25;
// Slot age window (fix 2026-11-21, slot-empty): 120 min starved Haya —
// Ars Technica publishes ~5/day, so its freshest item is usually
// >120 min old and every Haya slot went empty. 240 min keeps an item
// "news" for one slot cycle + the T+90 sweep retry while still
// excluding yesterday's stories (the F1 age tests now use 300 min
// for "stale"). Slots are hourly; breaking keeps its own 30-min gate.
const SLOT_MAX_AGE_MIN = 240;
const SLOT_SCORE_RE = /(?<![\d-])\d{1,3}\s*-\s*\d{1,3}(?![\d-])/; // "2-1" — bounded so ISO dates / year ranges (2026-11-30, 2024-2026) do not score as results (w6w41, w45-F02 partial; month-led ranges excluded by hasScoreline below, fix-everything w07)
// Month names (Arabic + English): a "10-12 ديسمبر" date range is not a
// scoreline (w45-F02 residual). A scoreline is never immediately
// followed by a month name, so hasScoreline() rejects a match whose
// next word is a month. Hamza variants included: the scorer text is
// tashkeel-stripped but not hamza-folded. NOTE: plain \b cannot end an
// Arabic month name (Arabic letters are not \w), so Arabic months use a
// negative Arabic-letter lookahead instead, Latin months use \b.
const SLOT_MONTH_RE = /^(?:(?:يناير|فبراير|مارس|أبريل|إبريل|ابريل|مايو|يونيو|يوليو|أغسطس|اغسطس|سبتمبر|أكتوبر|اكتوبر|نوفمبر|ديسمبر)(?![\u0600-\u06FF])|(?:january|february|march|april|may|june|july|august|september|october|november|december)\b)/;
function hasScoreline(text) {
  const m = SLOT_SCORE_RE.exec(text);
  if (!m) return false;
  const rest = text.slice(m.index + m[0].length).trimStart();
  return !SLOT_MONTH_RE.test(rest);
}
const SLOT_DIGIT_RE = /[\d\u0660-\u0669\u06F0-\u06F9]/; // Latin + Arabic-Indic digits
const SLOT_RESULT_VERBS = ["beat", "beats", "beaten", "win", "wins", "won", "drew", "drawn", "lost", "lose", "loses", "return", "returns", "returned", "scores", "scored", "nets", "netted", "sink", "sinks", "thrash", "thrashes", "thrashed", "demolish", "demolishes", "stun", "stuns", "stunned", "seal", "seals", "sealed", "فاز", "فازت", "يفوز", "خسر", "خسرت", "يخسر", "تعادل", "يتعادل", "عاد", "يعود", "يسجل", "سجل", "يهزم", "يتغلب", "يحسم", "حسم"];
// Scoring verbs (fix 2026-11-21, slot-empty): a result told as
// "X scores twice" earned nothing — "scores" was no signal. Bare
// "net"/"edge" are deliberately NOT here: substrings of
// "internet"/"network" and "knowledge"/"pledges".
// (fix 2026-12-01, w6w41, w45-F01): "يوقع" dropped — it double-counted with TRANSFER
// "يوقع عقد" (+15 announce +20 transfer on one phrase); "وقّع" dropped — dead entry
// (text is tashkeel-stripped, the shadda'd term can never match). Bare "وقع" is NOT
// added: it also means "happened" ("وقع زلزال") and sits inside TRANSFER "وقع عقد".
// (fix 2026-12-01, fix-everything w07, w45-F01 residual): past-tense signing
// "وقّع/وقع مع X" still scored 0, so TRANSFER gains the precise phrase "وقع مع "
// (trailing space: "وقع معه حادث" must NOT fire). Present-tense "يوقع مع X"
// contains it as a substring, so both tenses earn one +20 transfer signal.
const SLOT_ANNOUNCE_VERBS = ["announce", "announces", "announced", "confirm", "confirms", "confirmed", "join", "joins", "joined", "agree", "agrees", "agreed", "admits", "admit", "ruled out", "out for", "يعلن", "اعلن", "اعلنت", "تعلن", "ينضم", "انضم", "سيغيب", "يغيب", "يغيب عن", "سيفوت"];
// Transfer (fix 2026-11-20, scorer-gaps): a signing used to earn only the
// +15 announce-verb point ("التعاقد"/"تعاقد" sat in SLOT_ANNOUNCE_VERBS),
// so "ريال مدريد يتعاقد مع مبابي" scored 15 + 5 club = 20 and the slot
// skipped a real transfer story. Transfers are hard news: their own
// +20 signal, so a transfer + a named club/team reaches the 25 threshold
// on its own. "signed"/"signing"/"وقع عقد" moved here from the announce
// list (same words, one home — no double count). Bare "sign" was dropped
// from the announce list: it is a substring of "signing"/"signed", so one
// word earned both +15 and +20. "signs" lives here instead. Note "يتعاقد" matches
// "تعاقد" as a substring, and "انتقل إلى" needs the full phrase so a
// bare "انتقل" (moved on, as in a match report) does not fire.
const SLOT_TRANSFER_VERBS = ["التعاقد", "تعاقد", "يتعاقد", "وقع عقد", "يوقع عقد", "وقع مع ", "انتقال", "ينتقل", "انتقل الي", "signs", "signing", "signed", "transfer", "transfers", "transferred"];
// Accusation (fix 2026-11-20, scorer-gaps): the Shevchenko/Mudryk story
// ("Shevchenko accuses Mudryk camp of 'baseless slander'") scored 0 —
// "accuses" matched no signal list. A named-person accusation is hard
// news: +20 for the accusation verb, +10 more when a named person is
// present (hasNamedPerson, below). A bare accusation with no named person
// (e.g. "club accuses referee") scores 20 and still needs a club/digit
// to reach 25 — deliberately, so rumour-ish claims do not pass alone.
// (fix 2026-12-01, w6w41, w46-F04): bare "accuse" added — plural subjects
// ("Arsenal accuse…") scored 0; "accuses"/"accused" already matched.
const SLOT_ACCUSE_VERBS = ["accuse", "accuses", "accused", "accusation", "اتهام", "يتهم", "اتهم", "اتهمت"];
// Reporting verbs / event nouns / news entities / tech launches
// (fix 2026-11-21, slot-empty): the F1 scorer was English-sports-
// centric — a plain fresh Arabic hard-news headline scored 0, so
// every News slot on 21 Nov went empty (e.g. "إيران تقول إنّ
// محادثات الوساطة مع قطر مستمرة…" = 0). A reporting verb is +15,
// an event noun +10, a named country/institution +5, a tech-launch
// verb +20. Deliberately NOT in these lists: "اتفاق" and "قمة"
// (they would re-pin the F1 test fixtures' exact scores), company
// names (Apple/آبل would re-pin F1 scenario 11), "الاتحاد
// الأوروبي" (would re-pin scenario 7), and English "injury" (the
// ghost feature would gain a fact). Banned names are never
// entities — banned items are skipped before scoring.
const SLOT_REPORT_VERBS = ["يقول", "تقول", "قال", "اكد", "كشف", "حذر", "اشار", "نفي", "ادان", "دعا", "اصدر", "قرر", "وافق", "رفض", "اضاف", "says", "said", "reveals", "warns", "urges", "declares"];
// Tech-event nouns (radical fix 2026-11-21, Haya starved): a hack /
// breach / outage IS a news event, but the slot scorer had no signal
// for it — fresh TechCrunch headlines ("Trump says reported FBI
// database hack is 'not good'", 21 Nov) scored 15 and never reached
// the 25 threshold. "data leak" (not bare "leak") — bare "leak" would
// match "leaked" in a feature title and inflate it. Single line: the
// test-slot harness extracts this const by its first line.
const SLOT_EVENT_NOUNS = ["محادثات", "مفاوضات", "هجوم", "انفجار", "اصابة", "قتلي", "اشتباكات", "قصف", "غارة", "زلزال", "مؤتمر", "انتخابات", "حكم", "عقوبات", "صواريخ", "attack", "explosion", "blast", "injured", "killed", "clashes", "strikes", "airstrike", "earthquake", "summit", "conference", "election", "verdict", "sanctions", "missiles", "talks", "negotiations", "hack", "hacked", "hacking", "hacker", "breach", "breached", "cyberattack", "cyber attack", "ransomware", "malware", "vulnerability", "data leak", "outage", "اختراق", "اخترق", "مخترق", "قرصنة", "تسريب", "تسرب", "ثغرة", "ثغرات", "هجوم سيبراني", "هجوم الكتروني", "برمجية خبيثة", "انقطاع"];
const SLOT_NEWS_ENTITIES = ["ايران", "سوريا", "لبنان", "اليمن", "السودان", "ليبيا", "العراق", "فلسطين", "اوكرانيا", "روسيا", "الامم المتحدة", "الناتو", "البنك المركزي", "Iran", "Syria", "Lebanon", "Yemen", "Sudan", "Libya", "Iraq", "Palestine", "Ukraine", "Russia", "United Nations", "NATO", "central bank"];
const SLOT_TECH_VERBS = ["يطلق", "تطلق", "يطرح", "launches", "unveils", "releases", "rolls out", "debuts", "ships"];
// Stopwords for hasNamedPerson: capitalized words that are competitions,
// outlets, places or generic title words, not person names. (fix 2026-12-01,
// w6w41, w46-F03: continents/countries/institutions counted as people, so a bare
// accusation against a place reached 25 on its own.)
const SLOT_NAME_STOPWORDS = new Set(["the", "a", "an", "in", "on", "at", "for", "of", "and", "to", "from", "with", "premier", "league", "cup", "world", "champions", "nations", "europa", "football", "live", "breaking", "uefa", "fifa", "caf", "europe", "asia", "africa", "america", "australia", "antarctica", "oceania", "iran", "syria", "lebanon", "yemen", "sudan", "libya", "iraq", "palestine", "ukraine", "russia", "nato", "united", "club"]);
const SLOT_OFFICIAL_MARKERS = ["official", "officially", "رسمي", "رسميا"];
const SLOT_KNOCKOUT_MARKERS = ["ربع النهائي", "ربع نهائي", "نصف النهائي", "نصف نهائي", "quarter-final", "semi-final", "knockout"];
const SLOT_TOP_COMPETITIONS = ["دوري الامم", "nations league", "كاس الامم", "afcon", "كاس العالم", "world cup", "دوري ابطال اوروبا", "champions league", "ucl"];
const SLOT_DRAW_MARKERS = ["قرعة", "draw"];
const SLOT_EXPLAINER_MARKERS = ["why", "how", "what", "inside", "rise of", "predictions", "analysis", "10 things", "look out for", "لماذا", "كيف", "داخل", "توقعات", "تحليل"];

// Named-person heuristic (fix 2026-11-20, scorer-gaps): Latin-script
// titles only — Arabic has no capitalisation, so an Arabic accusation
// earns the +20 accusation point and reaches 25 only with a club/digit
// (known limitation, documented in scorer-gaps-VERIFY.md). Counts
// capitalised words that are not competitions/outlets/generic title
// words; two or more means a person is named. The bonus only ever fires
// together with an accuse verb, so a feature title that merely names two
// clubs ("Arsenal 'have ingredients' but Europe's elite...") is unaffected.
function hasNamedPerson(title) {
  const t = String(title || "").trim();
  if (!t) return false;
  const words = t.replace(/[^A-Za-zÀ-ÿ'’-]/g, " ").split(/\s+/).filter(Boolean);
  let names = 0;
  for (const w of words) {
    const clean = w.replace(/^['"‘’]+|['"’]+$/g, "").replace(/['’]s$/i, ""); // possessive: "Europe's" must stop like "Europe" (w6w41, w46-F03)
    if (clean.length < 2) continue;
    if (clean[0] === clean[0].toLowerCase()) continue;
    if (SLOT_NAME_STOPWORDS.has(clean.toLowerCase())) continue;
    names++;
  }
  return names >= 2;
}

// Arabic diacritics (tashkeel) break substring matching: "حذّر" does
// not contain "حذر" because the shadda sits between ذ and ر, so a
// shadda'd reporting verb earned nothing (the live COP31 item scored
// 20 instead of 35). Strip tashkeel before scoring so a diacritised
// verb still fires its signal. Pure function, no behaviour change
// for undiacritised text (the F1 fixtures are unaffected).
// Fold Arabic hamza seats to bare alif, alef maksura to yeh, and drop
// tatweel (w46-F02): wires that drop the hamza seat ("اعلنت", "اكد",
// "اصابة") must earn the same signals as hamza'd spellings. The signal
// lists below are stored in the same folded form. Same fold as the
// file's own normTemporalAr / normArKey.
function stripDiacritics(s) { return String(s || "").replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي"); }

// Word-boundary term match for the slot scorer (w46-F01): Latin signal
// words must match as whole words — substring matching let "win" fire
// inside "window", "ships" inside "championships", "how" inside "show"
// (explainer penalty), and "NATO" inside "senator"/"Renato"/"Donato".
// Arabic terms keep substring matching: affixation (the الـ prefix,
// verb conjugations) requires it, and \\b is meaningless on Arabic script.
function slotTermMatches(text, term) {
  const w = term.toLowerCase();
  if (!/[a-z]/.test(w)) return text.includes(w);
  const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("\\b" + esc + "\\b").test(text);
}

// "draw" is deliberately NOT a result verb: a live-blog title such as
// "Nations League draw; Premier League news" would otherwise score
// like a result. It only earns the small draw-event +10 below.
function scoreSlotItem(it) {
  const text = stripDiacritics(((it.title || "") + " " + (it.description || "")).toLowerCase());
  const title = (it.title || "").toLowerCase().trim();
  const desc = (it.description || "").toLowerCase().trim();
  const has = (...terms) => terms.some((w) => slotTermMatches(text, w));
  let score = 0; const reasons = [];
  const add = (n, why) => { score += n; reasons.push(why); };
  if (hasScoreline(text)) add(30, "score");
  if (has(...SLOT_RESULT_VERBS)) add(15, "result-verb");
  if (has(...SLOT_ANNOUNCE_VERBS)) add(15, "announce-verb");
  if (has(...SLOT_TRANSFER_VERBS)) add(20, "transfer");
  if (has(...SLOT_ACCUSE_VERBS)) { add(20, "accusation"); if (hasNamedPerson(it.title || "")) add(10, "named-person"); }
  if (has(...SLOT_REPORT_VERBS)) add(15, "report-verb");
  if (has(...SLOT_EVENT_NOUNS)) add(10, "event-noun");
  if (has(...SLOT_NEWS_ENTITIES)) add(5, "news-entity");
  if (has(...SLOT_TECH_VERBS)) add(20, "tech-launch");
  if (has(...SLOT_OFFICIAL_MARKERS)) add(15, "official");
  if (SLOT_DIGIT_RE.test(text)) add(10, "digit");
  if (has(...SLOT_KNOCKOUT_MARKERS)) add(15, "knockout");
  if (has(...SLOT_TOP_COMPETITIONS)) add(10, "top-competition");
  if (has(...SLOT_DRAW_MARKERS)) add(10, "draw");
  // Same "inter"-in-"winter" trap as the breaking scorer (w61-F03): the
  // big-club half uses whole-word matching; national teams stay substring.
  if (BREAKING_BIG_CLUBS.some((c) => slotTermMatches(text, c)) ||
      BREAKING_NATIONAL_TEAMS.some((c) => text.includes(c.toLowerCase()))) add(5, "club-team");
  if (it.corroborated) add(10, "corroborated");
  // Feature penalties: quote-led / first-person titles, explainer
  // markers, and question titles/descriptions are not news.
  if (title.startsWith("'") || title.startsWith('"') || title.startsWith("‘") ||
      text.includes("i felt") || text.includes("i was") || text.includes("i'm ")) add(-20, "quote-led");
  if (has(...SLOT_EXPLAINER_MARKERS)) add(-20, "explainer");
  if (title.endsWith("?") || desc.endsWith("?") || text.includes("what's it like")) add(-15, "question");
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

// Source-facts gate: does the picked item contain at least one
// concrete news fact (a digit, a score, a news verb, or a named
// knockout stage + top competition)? The ghost teaser fails every
// branch — the LLM must never be asked to invent facts from it.
function hasConcreteFact(it) {
  const text = stripDiacritics(((it.title || "") + " " + (it.description || "")).toLowerCase());
  if (SLOT_DIGIT_RE.test(text)) return true;
  if (hasScoreline(text)) return true;
  const has = (...terms) => terms.some((w) => slotTermMatches(text, w));
  if (has(...SLOT_RESULT_VERBS) || has(...SLOT_ANNOUNCE_VERBS) || has(...SLOT_TRANSFER_VERBS) || has(...SLOT_ACCUSE_VERBS) || has(...SLOT_REPORT_VERBS) || has(...SLOT_EVENT_NOUNS) || has(...SLOT_NEWS_ENTITIES) || has(...SLOT_TECH_VERBS)) return true;
  if (has(...SLOT_KNOCKOUT_MARKERS) && has(...SLOT_TOP_COMPETITIONS)) return true;
  return false;
}
// ------------------------------------------------------------------
// Keenable search fallback (2026-11-22, item 40 replacement).
// No Tavily call site exists in this worker (Tavily is VM-side agent
// tooling only); Keenable is the worker's search leg, tried AFTER the
// RSS feeds yield no pick, through the SAME scorer/age/facts gates
// (see pickFreshItem below). Free tier: 100,000 requests/month,
// resets Dec 21, 2026; key KEENABLE_API_KEY (secret). A 402 means
// the allowance is exhausted: log and STOP — never top up, never
// retry, never fall back to the keyless /v1/search/public endpoint
// (its per-IP quota is shared). At most one call per empty slot.
// ------------------------------------------------------------------
const KEENABLE_SEARCH_URL = "https://api.keenable.ai/v1/search";
const KEENABLE_QUERIES = {
  news: "آخر الأخبار العاجلة",
  sports: "آخر أخبار كرة القدم",
  tech: "آخر أخبار التكنولوجيا",
};
async function searchKeenable(env, page) {
  const key = env.KEENABLE_API_KEY || "";
  if (!key) { log("search_keen_skip", { page, reason: "no key" }); return []; }
  const category = pageToCategory(page);
  const query = KEENABLE_QUERIES[category] || KEENABLE_QUERIES.news;
  try {
    const res = await fetch(KEENABLE_SEARCH_URL, { method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", "User-Agent": "kahwa-worker/1.0" },
      body: JSON.stringify({ query, mode: "realtime", max_results: 5 }),
      signal: AbortSignal.timeout(10000) });
    if (res.status === 402) { log("search_keen_402", { page, reason: "allowance exhausted, leg stopped" }); return []; }
    if (!res.ok) { log("search_keen_fail", { page, status: res.status }); return []; }
    const body = await res.json();
    const results = Array.isArray(body.results) ? body.results : [];
    // 2026-11-26 (radical freshness fix, audit A H2): the raw
    // published_at values were never logged, so a systematic
    // fabrication (e.g. fetch/index time stamped as publish time)
    // would be invisible. Log the first 3, truncated, so a bad
    // date is observable in the tail. Log-only change.
    log("search_keen_used", { page, query, count: results.length,
      published_at: results.slice(0, 3).map((r) => String(r?.published_at || "").slice(0, 40)) });
    return results
      .filter((r) => r && r.url && r.title)
      .map((r) => ({ title: String(r.title), link: String(r.url), guid: String(r.url),
        description: String(r.snippet || r.description || ""), pubDate: String(r.published_at || ""),
        sourceName: "Keenable بحث" }));
  } catch (e) {
    log("search_keen_fail", { page, reason: String((e && e.message) || e).slice(0, 120) });
    return [];
  }
}

// ------------------------------------------------------------------
// Serper search fallback (2026-11-22, third leg after Keenable).
// Failover order: RSS feeds -> Keenable -> Serper, tried ONLY when
// feeds AND Keenable yield no pick, through the SAME scorer/age/
// facts gates (see pickFreshItem below). Free tier: 2,500 credits
// at signup, 1 credit per call, expires after 6 months of inactivity;
// key SERPER_API_KEY (secret). A 402/403 means the allowance is
// exhausted (or the key revoked): log and STOP — never top up, never
// retry. At most one call per empty slot.
// ENDPOINT NOTE (verified live 2026-11-22): the /search endpoint was
// specified first, but its `organic` results carry NO date field at
// all (fields: displayedLink/link/position/snippet/title only), so
// every item would fail the slot's age gate (undated = skipped) and
// the leg could never pick. The /news endpoint (same auth, same
// {q, hl, num} body) returns `news[]` with a `date` per item, so the
// leg uses /news. Dates arrive as relative ("5 hours ago", "قبل 3
// أيام") or DD/MM/YYYY with RTL marks — parseSerperDate normalizes
// both to an ISO string; anything unparseable stays undated and is
// skipped by the gate, exactly like an undated feed item. A
// day-precision date parses to midnight UTC and therefore almost
// always fails the 240-min gate — honest: a bare date cannot prove
// freshness inside 4 hours.
// 2026-11-26 (radical freshness fix, audit A H3): relative labels are
// TRUNCATED — "4 hours ago" means a true age of 4h00–4h59, so parsing
// to exactly N units let ~5-h-old items pass the 240-min gate.
// WORST-CASE rule: "N units ago" parses to now − (N+1) units + 1 s
// ("4 hours ago" → age 4h59m59s → FAILS the gate; "3 hours ago" →
// 3h59m59s → passes). Same rule for "an/a hour/day/minute ago" and the
// Arabic "قبل … واحدة/واحد" forms and the dual "قبل ساعتين/دقيقتين/يومين".
// ------------------------------------------------------------------
const SERPER_NEWS_URL = "https://google.serper.dev/news";
// w47-F02 (1 Dec 2026): a 402/403 means the allowance is exhausted or the
// key revoked — a persistent state, not a transient failure. The KV
// dead-marker below stops empty slots burning calls against a dead leg.
const SERPER_DEAD_KEY = "kahwa:serper-dead";
const SERPER_DEAD_TTL_S = 24 * 3600;
function parseSerperDate(raw) {
  if (!raw) return "";
  const s = String(raw).replace(/[\u200e\u200f\u202a-\u202e]/g, "").trim();
  let m = s.match(/^(\d+)\s*(minute|minutes|hour|hours|day|days)\s*ago$/i);
  if (m) {
    const n = parseInt(m[1], 10);
    const unit = m[2].toLowerCase();
    const unitMs = unit.startsWith("minute") ? 60000 : unit.startsWith("hour") ? 3600000 : 86400000;
    // Worst-case age: the label truncates, so the item may be almost
    // one full unit older than N (see header comment).
    return new Date(Date.now() - ((n + 1) * unitMs - 1000)).toISOString();
  }
  if (/^an?\s+hour\s+ago$/i.test(s)) return new Date(Date.now() - (2 * 3600000 - 1000)).toISOString();
  if (/^an?\s+minute\s+ago$/i.test(s)) return new Date(Date.now() - (2 * 60000 - 1000)).toISOString();
  if (/^an?\s+day\s+ago$/i.test(s)) return new Date(Date.now() - (2 * 86400000 - 1000)).toISOString();
  m = s.match(/^قبل\s+(\d+)\s*(دقيقة|دقائق|ساعة|ساعات|يوم|أيام)$/);
  if (m) {
    const n = parseInt(m[1], 10);
    const unit = m[2];
    const unitMs = (unit === "دقيقة" || unit === "دقائق") ? 60000 : (unit === "ساعة" || unit === "ساعات") ? 3600000 : 86400000;
    return new Date(Date.now() - ((n + 1) * unitMs - 1000)).toISOString();
  }
  if (/^قبل\s+ساعة\s+واحدة$/.test(s)) return new Date(Date.now() - (2 * 3600000 - 1000)).toISOString();
  if (/^قبل\s+دقيقة\s+واحدة$/.test(s)) return new Date(Date.now() - (2 * 60000 - 1000)).toISOString();
  if (/^قبل\s+يوم(\s+واحد)?$/.test(s)) return new Date(Date.now() - (2 * 86400000 - 1000)).toISOString();
  // Dual forms ("exactly 2", e.g. قبل ساعتين = 2 hours ago): worst-case
  // age is just under 3 units, so now - (3 units - 1 s), same rule as above.
  if (/^قبل\s+ساعتين$/.test(s)) return new Date(Date.now() - (3 * 3600000 - 1000)).toISOString();
  if (/^قبل\s+دقيقتين$/.test(s)) return new Date(Date.now() - (3 * 60000 - 1000)).toISOString();
  if (/^قبل\s+يومين$/.test(s)) return new Date(Date.now() - (3 * 86400000 - 1000)).toISOString();
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    // w47-F04 (1 Dec 2026): DD/MM/YYYY per the header contract — validate
    // the fields instead of letting Date.UTC roll them forward (month 30
    // silently became ~19 months ahead; day 32 rolls into next month).
    // A month > 12 (MM/DD input) or an impossible day returns "" (undated).
    const dd = parseInt(m[1], 10), mm = parseInt(m[2], 10), yyyy = parseInt(m[3], 10);
    const d = new Date(Date.UTC(yyyy, mm - 1, dd));
    if (Number.isNaN(d.getTime()) || d.getUTCFullYear() !== yyyy || d.getUTCMonth() !== mm - 1 || d.getUTCDate() !== dd) return "";
    return d.toISOString();
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? "" : new Date(t).toISOString();
}
async function searchSerper(env, page) {
  const key = env.SERPER_API_KEY || "";
  if (!key) { log("search_serper_skip", { page, reason: "no key" }); return []; }
  // w47-F02: skip while the dead-marker is set (24 h TTL). Best-effort
  // read: a KV error proceeds to the fetch, as before.
  if (env.KAHWA_STATE) {
    try {
      if (await env.KAHWA_STATE.get(SERPER_DEAD_KEY)) { log("search_serper_dead_skip", { page }); return []; }
    } catch { /* best-effort; proceed */ }
  }
  const category = pageToCategory(page);
  const query = KEENABLE_QUERIES[category] || KEENABLE_QUERIES.news;
  try {
    const res = await fetch(SERPER_NEWS_URL, { method: "POST",
      headers: { "X-API-KEY": key, "Content-Type": "application/json", "User-Agent": "kahwa-worker/1.0" },
      body: JSON.stringify({ q: query, hl: "ar", num: 5 }),
      signal: AbortSignal.timeout(10000) });
    if (res.status === 402 || res.status === 403) {
      // w47-F02: mark the leg dead (24 h TTL) so later empty slots skip it.
      try { if (env.KAHWA_STATE) await env.KAHWA_STATE.put(SERPER_DEAD_KEY, String(Date.now()), { expirationTtl: SERPER_DEAD_TTL_S }); } catch { /* best-effort */ }
      log("search_serper_402", { page, status: res.status, reason: "allowance exhausted or key revoked, leg stopped" }); return [];
    }
    if (!res.ok) { log("search_serper_fail", { page, status: res.status }); return []; }
    const body = await res.json();
    const results = Array.isArray(body.news) ? body.news : [];
    log("search_serper_used", { page, query, count: results.length });
    return results
      .filter((r) => r && r.link && r.title)
      .slice(0, 5)
      .map((r) => ({ title: String(r.title), link: String(r.link), guid: String(r.link),
        description: String(r.snippet || ""), pubDate: parseSerperDate(r.date),
        sourceName: "Serper بحث" }));
  } catch (e) {
    log("search_serper_fail", { page, reason: String((e && e.message) || e).slice(0, 120) });
    return [];
  }
}

// ------------------------------------------------------------------
// you.com search fallback (2026-11-23, fourth leg after Serper).
// Failover order: RSS feeds -> Keenable -> Serper -> you.com, tried
// ONLY when feeds AND Keenable AND Serper yield no pick, through the
// SAME scorer/age/facts gates (see pickFreshItem below). Keyless:
// the public MCP endpoint https://api.you.com/mcp/free needs NO
// account, NO key, NO card (verified live 2026-11-23: initialize
// returns You.com v4.2.0; a live Arabic search returned 5 current
// results). It is a single stateless tools/call POST per slot — no
// initialize handshake needed (proven live: a bare tools/call POST
// with no session id returns results). Daily cap 50 (well under the
// announced 100/day) tracked in KAHWA_STATE via the shared budget
// counters; at the cap the leg returns [] and the slot stays empty,
// exactly as before this leg existed. A failure (timeout, non-200,
// bad SSE/JSON) returns [] and never fails the slot. At most one
// call per empty slot. NO new secret, NO new var (the endpoint URL
// and the cap are code constants — the worker is at the 64-var
// Free ceiling).
// MCP responses are SSE: `event: message` + `data: {...}` lines;
// the tools/call result arrives as content[0].text holding a JSON
// string with results.web[] / results.news[]. Dates come as
// page_age (ISO, precise to the second); undated items stay undated
// and are skipped by the gate, exactly like an undated feed item.
// ------------------------------------------------------------------
const YOUCOM_MCP_URL = "https://api.you.com/mcp/free";
const YOUCOM_DAILY_CAP = 50;
const YOUCOM_DAY_KEY = "kahwa:youcom-day:";
const YOUCOM_DAY_TTL_S = 48 * 3600;
function parseYoucomSSE(text) {
  if (!text) return null;
  const s = String(text).trim();
  if (!s) return null;
  // Non-SSE JSON response (defensive): accept a bare JSON object.
  if (s.startsWith("{")) {
    try { return JSON.parse(s); } catch { return null; }
  }
  // SSE: collect `data:` payloads per event; a data payload may span
  // several consecutive `data:` lines (joined with "\n" per SSE).
  const events = [];
  let dataLines = [];
  const flush = () => {
    if (dataLines.length === 0) return;
    try { events.push(JSON.parse(dataLines.join("\n"))); } catch { /* malformed event: skip */ }
    dataLines = [];
  };
  for (const line of s.split(/\r?\n/)) {
    if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
    else if (line === "") flush();
    // any other line (event:, id:, comments) is ignored
  }
  flush();
  // Skip progress notifications; take the tools/call result event.
  for (const ev of events) {
    if (ev && ev.result && Array.isArray(ev.result.content)) return ev.result;
  }
  return null;
}
function mapYoucomResults(result) {
  if (!result || !Array.isArray(result.content)) return [];
  let payload = null;
  for (const c of result.content) {
    if (c && c.type === "text" && typeof c.text === "string") {
      try { payload = JSON.parse(c.text); break; } catch { /* try the next part */ }
    }
  }
  if (!payload || typeof payload !== "object") return [];
  const res = payload.results || {};
  const web = Array.isArray(res.web) ? res.web : [];
  const news = Array.isArray(res.news) ? res.news : [];
  // 2026-11-26 (radical freshness fix, audit A H4): page_age on a
  // web[] result is a page-MODIFICATION date, not a publish date —
  // an evergreen page about yesterday's event would pass as fresh.
  // web[] items use `date` ONLY (no date → undated → skipped at
  // pick); news[] items keep `page_age || date`. Order unchanged.
  // Web and news are sliced separately (w47-F01): the old web-first
  // concat + slice(0, 5) dropped news[] entirely whenever web[] had
  // 5+ items — even when the web items were undated (skipped later by
  // the pick's age gate) and the news items were dated and fresh, so
  // the slot stayed empty although fresh dated news existed. News is
  // the only source with a precise page_age, so it keeps a reserved
  // share: up to 3 web + up to 2 news, then leftovers fill to 5.
  // Order stays web-first and the total cap stays 5.
  const valid = (rs) => rs.filter((r) => r && r.url && r.title);
  const webItems = valid(web).map((r) => ({ ...r, _youcomKind: "web" }));
  const newsItems = valid(news).map((r) => ({ ...r, _youcomKind: "news" }));
  const all = [...webItems.slice(0, 3), ...newsItems.slice(0, 2)];
  for (const r of [...webItems.slice(3), ...newsItems.slice(2)]) { if (all.length >= 5) break; all.push(r); }
  return all
    .map((r) => ({ title: String(r.title), link: String(r.url), guid: String(r.url),
      description: String(((r.contents && Array.isArray(r.contents.highlights) ? r.contents.highlights.join(" ") : "") || r.description || "")),
      pubDate: String(r._youcomKind === "web" ? (r.date || "") : (r.page_age || r.date || "")),
      sourceName: "You.com بحث" }));
}
async function searchYoucom(env, page) {
  const category = pageToCategory(page);
  const query = KEENABLE_QUERIES[category] || KEENABLE_QUERIES.news;
  const key = YOUCOM_DAY_KEY + utcDayKey();
  try {
    const youN = await budgetRead(env, key);
    // Round-9 RV-026: a negative read means the counter is corrupt /
    // unreadable — fail CLOSED (no search) instead of treating it as 0
    // and burning provider quota past the cap.
    if (youN < 0 || youN >= YOUCOM_DAILY_CAP) {
      log("search_youcom_cap", { page, cap: YOUCOM_DAILY_CAP, reason: youN < 0 ? "corrupt_counter" : "cap" });
      return [];
    }
  } catch { /* cap read is best-effort; proceed */ }
  // w48-F02 (1 Dec 2026): claim the attempt UP FRONT — a 429/5xx/timeout
  // consumes a you.com request, so the local daily cap must count the
  // attempt, not only successes. (Was: claim after res.ok only.)
  await budgetClaim(env, key, YOUCOM_DAY_TTL_S);
  try {
    const res = await fetch(YOUCOM_MCP_URL, { method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json, text/event-stream", "User-Agent": "kahwa-worker/1.0" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
        params: { name: "you-search", arguments: { query, count: 5, freshness: "day" } } }),
      signal: AbortSignal.timeout(10000) });
    if (!res.ok) { log("search_youcom_fail", { page, status: res.status }); return []; }
    const result = parseYoucomSSE(await res.text());
    const items = mapYoucomResults(result);
    log("search_youcom_used", { page, query, count: items.length });
    return items;
  } catch (e) {
    log("search_youcom_fail", { page, reason: String((e && e.message) || e).slice(0, 120) });
    return [];
  }
}

// Freshness-first pick ordering (radical fix 2026-11-26, audit A H8):
// the pick was highest-scorer, not freshest — a 239-min item beat a
// 5-min item. Among items within 5 score points of the max, move the
// freshest to the front; the rest keep score order. Unparseable /
// missing age = Infinity, sorts last. Pure function.
function reorderFreshestTop(ordered, nowMs) {
  if (!Array.isArray(ordered) || ordered.length <= 1) return ordered;
  const maxScore = Math.max(...ordered.map((it) => it.slotScore || 0));
  const ageOf = (it) => {
    const ms = Date.parse(it?.pubDate || "");
    return Number.isNaN(ms) ? Infinity : (nowMs - ms);
  };
  let bestIdx = 0;
  for (let i = 1; i < ordered.length; i++) {
    if ((ordered[i].slotScore || 0) < maxScore - 5) break;
    if (ageOf(ordered[i]) < ageOf(ordered[bestIdx])) bestIdx = i;
  }
  if (bestIdx === 0) return ordered;
  const out = [...ordered];
  const [freshest] = out.splice(bestIdx, 1);
  out.unshift(freshest);
  return out;
}

// Candidate-pool dedup (audit E6, 27 Nov 2026): the developing-story
// pool unions feeds + search legs, so the same article can appear
// twice (feed 1 + a search leg). Dedup by guid/link/title, keeping
// first-seen order.
// w48-F03 (1 Dec 2026): cross-leg dedup key — the same article arrives
// from a feed and a search leg with different byte strings (casing,
// tracking params, trailing slash, feed guid vs search URL), so the
// raw guid||link||title key never matched. Normalise: URL identity
// (lowercased host/path, no scheme/www/trailing slash, tracking
// params dropped, remaining query sorted) wins when a guid/link
// exists; otherwise a normalised title (lowercased, diacritics and
// punctuation folded, whitespace collapsed).
function normDedupUrl(raw) {
  const u = String(raw || "").trim();
  if (!u) return "";
  try {
    const p = new URL(/^https?:\/\//i.test(u) ? u : "https://" + u);
    const host = p.hostname.toLowerCase().replace(/^www\./, "");
    // Path is case-folded too: feed and search legs report the same
    // article with different path casing (paths are case-sensitive
    // per RFC, but a dedup false-positive here only drops a pool
    // twin from the freshness re-check, never a publish).
    const path = (p.pathname.toLowerCase().replace(/\/+$/, "") || "/");
    const keep = [...p.searchParams.entries()]
      .filter(([k]) => !/^(utm_[a-z_]*|fbclid|gclid|mc_cid|mc_eid|igshid|vero_id|vero_conv|_ga|_gl)$/i.test(k))
      .map(([k, v]) => k + "=" + v).sort();
    return host + path + (keep.length ? "?" + keep.join("&") : "");
  } catch { return u.toLowerCase(); }
}
function normDedupTitle(t) {
  return String(t || "").toLowerCase().replace(/[\u064B-\u0652\u0670]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();
}
function dedupKeyFor(it) {
  const url = normDedupUrl(it?.guid || it?.link || "");
  if (url) return "u:" + url;
  const title = normDedupTitle(it?.title || "");
  return title ? "t:" + title : "";
}
function dedupCandidatePool(list) {
  const seenK = new Set();
  const out = [];
  for (const it of list || []) {
    const k = dedupKeyFor(it);
    if (!k || seenK.has(k)) continue;
    seenK.add(k);
    out.push(it);
  }
  return out;
}
async function pickFreshItem(env, page, date, extraSeen = new Set(), extraMatches = new Set()) {
  const category = pageToCategory(page);
  const feeds = FEEDS[category] || [];
  let candidates = [];
  // Feed-2 fallback pool (radical fix 2026-11-21, Haya starved): items
  // from the later feeds, tried ONLY when feed 1 yields no pick.
  let fallbackCandidates = [];
  // Developing-story pool (audit E6, 27 Nov 2026): every item the
  // picker saw — feeds + search legs — so the publish-time freshness
  // re-check can refuse a pick when a newer update on the same story
  // is in the pool. Returned as allCandidates (deduped) on the two
  // success returns; the pick itself is in the pool too (its own
  // pubDate never counts as newer than itself).
  let searchPool = [];
  for (let fi = 0; fi < feeds.length; fi++) {
    const items = await fetchFeed(feeds[fi]);
    if (items.length === 0) continue;
    if (fi === 0) {
      candidates = items.map((it) => ({ ...it, sourceName: feeds[fi].name }));
    } else {
      // Second feed: prefer a story that matches a first-feed story.
      for (const it of items) {
        const match = candidates.find((c) => tokenOverlap(c.title, it.title) >= 0.6);
        if (match) { match.corroborated = true; it.corroborated = true; }
      }
      if (candidates.length === 0) candidates = items.map((it) => ({ ...it, sourceName: feeds[fi].name }));
      else fallbackCandidates.push(...items.map((it) => ({ ...it, sourceName: feeds[fi].name })));
    }
    if (candidates.length > 0 && fi === 0) {
      // Feed 1 gave candidates; still fetch the later feeds once to corroborate.
      continue;
    }
    // Fetch every feed for corroboration (fix 2026-11-20: the old break
    // after feed 2 meant a 3rd feed was never fetched when feed 1 had
    // items). With 2 feeds this is identical behaviour.
    if (candidates.length > 0 && fi === feeds.length - 1) break;
  }
  // F-WAVE F-7 (27 Nov 2026): the seen read must fail CLOSED. The old
  // `.catch(() => null)` swallowed a transient KV error, left `seen`
  // empty, and the same top article was picked and posted again. A
  // missing key is still a fresh day (get resolves null, no throw);
  // only a REJECTION holds the pick — the T+90 sweep retries.
  let seenRaw;
  try {
    seenRaw = await env.KAHWA_STATE.get(seenKey(date));
  } catch {
    return { picked: null, reason: "seen-kv-unavailable", seen: new Set(), feedsChecked: feeds.length };
  }
  // F-WAVE F-7 (27 Nov 2026) + w48-F01 fix (wave 6 w6w43): the parse
  // must fail CLOSED too. A corrupt day-key parsed as an empty set
  // would re-post the day's top article — the exact hazard F-7 closed
  // for KV rejections — and a non-array JSON value would silently
  // become a nonsense set (a JSON string becomes its chars). Same
  // shape as the rejection arm above; the T+90 sweep retries.
  let seen;
  try {
    const parsed = seenRaw ? JSON.parse(seenRaw) : [];
    if (!Array.isArray(parsed)) throw new TypeError("seen payload is not an array");
    seen = new Set(parsed);
  } catch {
    return { picked: null, reason: "seen-corrupt", seen: new Set(), feedsChecked: feeds.length };
  }
  const nowMs = Date.now();
  // MATCH-DEDUP registry (2026-11-23): team pairs posted in the last
  // 72 h (KV), plus pairs posted by THIS burst call (in-memory —
  // burst batches its KV writes, so the registry read above is stale
  // within the call). selectFrom skips a candidate whose pair is in
  // either set; the winning item's key is stashed on it for the
  // registry write on publish.
  const postedMatches = await loadPostedMatches(env, page);
  const postedMatchKeys = new Set(postedMatches.map((e) => e.m));
  for (const k of extraMatches) postedMatchKeys.add(k);
  // SHARED STORY-EVENT DEDUPE (fix 2026-11-26, FIFA 26 Nov): the
  // per-page event set (today + yesterday) the breaking path writes
  // — a story breaking posted this morning must never be re-picked
  // by a slot tonight in another outlet's wording. FAIL CLOSED: a
  // KV get rejection throws out of the strict reader, and the slot
  // holds (no pick) instead of posting blindly — the T+90 sweep
  // retries with a fresh pick. A missing key is a fresh day, not
  // an error (the strict reader returns [] for it).
  let storyEvents;
  try {
    storyEvents = await readStoryEventsForPick(env, page, date, nowMs);
  } catch {
    return { picked: null, reason: "story-events-unavailable", seen, feedsChecked: feeds.length };
  }
  // Guardian option (e) (Momo's approval 2026-11-22 19:31 CET):
  // upgrade Guardian items whose feed photo is under the 800 px gate
  // from their own article page (og:image, original >= 800 wide —
  // 800 is sufficient, 1920 nice-to-have only; never upscaled, never
  // below 800). Runs only when photos are on: under TEXT_ONLY the
  // slot posts text and no article fetch is spent. The pass runs
  // before selection so an upgraded item can win the pick on its
  // merits; the 800x450 gates below are unchanged and still decide.
  if (!isTextOnly(env)) {
    await upgradeGuardianPhotos(candidates, fallbackCandidates);
  }
  // Slot-quality (fix 2026-11-20) + F1 (fix 2026-11-21, Momo's order
  // 11:50 CET — apply the #42 scorer gate to News+Haya too): the
  // scorer/age/facts/photo gates now apply to ALL pages (parity).
  // History: the gates lived in this SHARED picker and silenced News
  // + Haya slots too (14:30 CET both recorded "empty"), so the
  // 2026-11-20 fix scoped them to Sports only and News/Haya reverted
  // to the pre-#42 pick (first passing item, no age/score/facts/
  // photo-size gates). F1 removes that carve-out: every slot is
  // scored, the pick is the highest scorer, and a slot needs
  // >= SLOT_MIN_SCORE to post at all. The presence-only photo gate
  // in postPickedItem (PR #40) still applies to every page.
  // The soccer-only feed filter below stays Sports-only — it is a
  // page-content rule, not a quality gate.
  // Selection pass (shared by the feed-1 list and the fallback list):
  // highest scorer first, then the age / score / facts / photo gates.
  const selectFrom = (list) => {
    const ordered = reorderFreshestTop([...list]
      .map((it) => ({ ...it, slotScore: scoreSlotItem(it).score }))
      .sort((a, b) => (b.slotScore - a.slotScore) || ((b.corroborated ? 1 : 0) - (a.corroborated ? 1 : 0))), nowMs);
    for (const it of ordered) {
      const hash = fnv1a((it.guid || it.link || it.title).trim());
      if (seen.has(hash) || extraSeen.has(hash)) continue;    // already posted today
      if (containsBanned(it.title + " " + it.description)) continue; // HANDOVER §3
      // Tech roundup filter (re-anchor 2026-11-22, option A): the GN
      // mirror returns multi-story digests ("العالم هذا الصباح.. story
      // .. story .. story") — one item, three stories, no single story
      // to write from. Two or more ".." separators = a roundup, never
      // a single-story headline (AIT: 0/10, GN: 2/100). Skip it so a
      // digest can never post on Haya; the search legs rescue the slot.
      if (category === "tech" && (it.title || "").split("..").length > 2) continue;
      if (category === "sports" && isNonSoccerSports(it.title + " " + it.description)) continue; // soccer-only (fix 2026-11-20)
      const ageMs = nowMs - Date.parse(it.pubDate || "");
      if (!it.pubDate || Number.isNaN(ageMs) || ageMs < 0 || ageMs > SLOT_MAX_AGE_MIN * 60000) continue; // stale or undated
      if (it.slotScore < SLOT_MIN_SCORE) continue; // not news, not fresh enough
      if (!hasConcreteFact(it)) continue; // no fact to write from
      // MATCH-DEDUP pick-time (2026-11-23): a different article about
      // a match already posted in the last 72 h is a duplicate even
      // though its hash is new (Leeds–Chelsea, 21 Nov). Only match
      // stories yield a key (result markers); transfer/presser items
      // return null and pass through untouched. The key is stashed
      // on the item for the registry write on publish.
      // MATCH-DEDUP pick-time (2026-11-23, w49-F01 fix wave 6 w6w43):
      // judge BOTH alias tables, like the post-time check does (AR key
      // + knownMk at L8114, AR||EN registry write at L8056). An
      // Arabic-only pair used to slip the pick and kill the slot at
      // post time with match-dup and no re-pick.
      const mkEn = extractMatchKey(it.title + " " + (it.description || ""), "en");
      const mkAr = extractMatchKey(it.title + " " + (it.description || ""), "ar");
      const mk = mkEn || mkAr;
      if (mk) {
        it.matchKey = mk;
        const dupKey = (mkEn && postedMatchKeys.has(mkEn)) ? mkEn : (mkAr && postedMatchKeys.has(mkAr)) ? mkAr : null;
        if (dupKey) { log("slot_skip_match_dup", { page, date, key: dupKey, title: (it.title || "").slice(0, 80) }); continue; }
      }
      // SHARED STORY-EVENT DEDUPE (fix 2026-11-26, FIFA 26 Nov): a
      // story already posted on THIS page — by a slot, a breaking
      // post, or a burst — is skipped even when the outlet/wording
      // differs. Same identity (entity + event class) OR title
      // similarity >= 0.7. MATCH STORIES ARE EXEMPT: a candidate
      // yielding a team-pair key is governed ONLY by the 72 h match
      // registry above (an FT post must never be blocked by a
      // similar-titled preview — a short "Liverpool 2-1 Chelsea"
      // title is fully contained in any earlier title naming both
      // teams). The winning item's identity is stashed for the
      // publish-time record.
      // (w49-F01: mk is null exactly when both tables missed, so the
      // old second extractMatchKey("ar") call in this condition was
      // redundant — the exemption is unchanged.)
      if (!mk) {
        const sid = extractStoryIdentity(it.title, it.description);
        if (sid) it.storyIdentity = sid;
        if (storyEventMatches(sid, it.title, storyEvents, nowMs)) { log("slot_skip_story_dup", { page, date, identity: sid || null, title: (it.title || "").slice(0, 80) }); continue; }
      }
      // Photo filter (fix 2026-11-20, slot-quality, revision before PR):
      // the size gate must ALSO run here, not only in postPickedItem —
      // otherwise a top-scoring small-photo item (Guardian 700 px max,
      // an imageless UEFA-mirror item) wins the pick and then fails the
      // gate, blocking the whole slot even when a BBC runner-up would
      // post. postPickedItem keeps the same gates as belt-and-braces.
      // TEXT_ONLY (owner 2026-11-20): when on, the filter is skipped —
      // an imageless item may win the pick and posts as text.
      if (!isTextOnly(env)) {
        if (!it.image) continue; // slot needs a photo (postPickedItem refuses text-only)
        if (!(it.imageWidth >= 800 && it.imageHeight >= 450)) continue; // photo too small
      }
      return { ...it, hash, corroborated: !!it.corroborated };
    }
    return null;
  };
  // Feed-2 fallback (radical fix 2026-11-21, Haya starved): when feed 1
  // yields no pick — its items are all stale / below the score gate
  // (Ars Technica publishes ~5/day; its freshest item was 411 min old
  // at 19:52 CET 21 Nov vs the 240-min gate) — the later feeds' items
  // become candidates through the SAME gates. Feed 2 never overrides
  // a feed-1 pick; it only rescues an otherwise empty slot. The
  // UEFA-mirror feed (Sports feed 3) is in the same pool: under
  // TEXT_ONLY its imageless items may post as text, and when photos
  // return the photo gate above blocks them again automatically.
  const picked = selectFrom(candidates) || (fallbackCandidates.length > 0 ? selectFrom(fallbackCandidates) : null);
  if (picked) return { picked, seen, feedsChecked: feeds.length, allCandidates: dedupCandidatePool([...candidates, ...fallbackCandidates, ...searchPool]) };
  // Search fallback (Keenable, 2026-11-22): the feeds yielded no pick —
  // one realtime search, same gates, never overrides a feed pick. A
  // search failure (or a 402) returns [] and the slot stays empty,
  // exactly as before this leg existed.
  let searchPicked = null;
  let viaSerper = false;
  try {
    const searchItems = await searchKeenable(env, page);
    if (searchItems.length > 0) { searchPool.push(...searchItems); searchPicked = selectFrom(searchItems); }
  } catch { /* the search leg never fails the slot */ }
  // Search fallback 2 (Serper, 2026-11-22): only when the feeds AND
  // Keenable yielded no pick — one Serper news search, same gates,
  // never overrides a feed or Keenable pick. A search failure (or a
  // 402/403) returns [] and the slot stays empty, exactly as before.
  if (!searchPicked) {
    try {
      const serperItems = await searchSerper(env, page);
      if (serperItems.length > 0) {
        searchPool.push(...serperItems);
        searchPicked = selectFrom(serperItems);
        viaSerper = !!searchPicked;
      }
    } catch { /* the search leg never fails the slot */ }
  }
  // Search fallback 3 (you.com, 2026-11-23): only when the feeds AND
  // Keenable AND Serper yielded no pick — one keyless MCP search,
  // same gates, never overrides any earlier pick. A search failure
  // (or the daily cap) returns [] and the slot stays empty, exactly
  // as before this leg existed.
  let viaYoucom = false;
  if (!searchPicked) {
    try {
      const youcomItems = await searchYoucom(env, page);
      if (youcomItems.length > 0) {
        searchPool.push(...youcomItems);
        searchPicked = selectFrom(youcomItems);
        viaYoucom = !!searchPicked;
      }
    } catch { /* the search leg never fails the slot */ }
  }
  if (searchPicked) return { picked: searchPicked, seen, feedsChecked: feeds.length, viaSearch: true, viaSerper, viaYoucom, allCandidates: dedupCandidatePool([...candidates, ...fallbackCandidates, ...searchPool]) };
  return { picked: null, reason: "no fresh news item", seen, feedsChecked: feeds.length };
}

// --- Haya HC pinger (Hermes T2, radical-2 2026-11-19) ---
// Ping key for haya-0800 (not a secret): 2f5c74cde011967010ad4824ea575c808ce69bf4
// Prefer env.HAYA_HC_CHECK_UUID (plain var in wrangler.toml); fall back to the literal.
// Best-effort: a ping failure never fails the slot.
async function hcPingHaya(env, ok, detail) {
  const uuid = env.HAYA_HC_CHECK_UUID || "2f5c74cde011967010ad4824ea575c808ce69bf4";
  const url = ok ? `https://hc-ping.com/${uuid}` : `https://hc-ping.com/${uuid}/fail`;
  try {
    await fetch(url, { method: "POST", body: ok ? undefined : String(detail || "slot failed").slice(0, 200),
      headers: { "User-Agent": "kahwa-worker/1.0" }, signal: AbortSignal.timeout(8000) });
  } catch { /* ping is best-effort; never fail the slot on a ping error */ }
}
// Build the text for a picked item and publish it (or dry-run it),
// recording the outcome under recordKey (a slot key or a burst key).
// Claim-before-post + fail-closed on claim failure, exactly like
// runSlot always did. Returns {ok, reason, postId?, message?, llm?}.
// `opts.batchSeen` (burst path only): skip the seen-list KV write
// here — the caller writes it once at the end of the call (KV write
// budget: 1,000/day — per-post writes would break it at 300/day).
// The hash is still added to `seen` in memory.
// Publish-time freshness re-check (radical fix 2026-11-26, audit
// A H7 / C H1): age was checked at pick time only, so a legal 239-min
// pick went live at ~246 min (LLM + 5-min scheduler dueAt). Re-check
// at publish time: slot limit 240 min, breaking limit 30 min.
// Missing/unparseable pubDate fails (unverifiable). Pure function —
// the caller logs slot_publish_stale and returns WITHOUT writing a
// KV claim, so the T+90 sweep retries with a fresh pick.
function checkPublishFreshness(picked, isBreaking, nowMs, newerItems = []) {
  const pub = Date.parse(picked?.pubDate || "");
  if (Number.isNaN(pub)) return { ok: false, reason: "publish-stale", bad: ["publish-stale:undated"] };
  const now = nowMs === undefined ? Date.now() : nowMs;
  const ageMin = (now - pub) / 60000;
  // w49-F02 (1 Dec 2026): single source of truth — was literals 30/240.
  const limitMin = isBreaking ? BREAKING_MAX_AGE_MIN : SLOT_MAX_AGE_MIN;
  if (ageMin < 0 || ageMin > limitMin) return { ok: false, reason: "publish-stale", bad: ["publish-stale:" + Math.round(ageMin) + "min>limit" + limitMin], ageMin };
  // 2026-11-27 (audit E6): a legal-age pick can still be stale when a
  // newer update on the same story is in the candidate pool — prefer
  // the latest update; the T+90 sweep retries with a fresh pick.
  const dev = checkDevelopingStoryFreshness(picked, newerItems, now, limitMin);
  if (!dev.ok) return { ok: false, reason: "publish-stale", bad: dev.bad, ageMin, newer: dev.newer };
  return { ok: true, ageMin };
}

async function postPickedItem(env, page, date, picked, seen, recordKey, base, attempt, opts = {}) {
  const now = Date.now();
  // KV REDUCTION (2026-11-26, R1): burst records are write-only —
  // no `get(burstKey(...))` exists anywhere in this file, so nothing
  // dedups on them; burst dedup is the daily counter (countKey) +
  // the seen list, both kept. Skip every record put below when the
  // key is a burst: key. Slot (slot:) and breaking (brk:) keys keep
  // all their writes, including the claim (concurrency block).
  const isBurstRecord = recordKey.startsWith("burst:");
  const category = pageToCategory(page);
  const meta = CATEGORY_META[category];
  // w49-F04 (1 Dec 2026): removed dead `const live = isLive(env)` —
  // never read before the L8685 shadow `const live = await
  // checkLiveMatchFacts(...)` (a different, block-scoped value).
  // MATCH-DEDUP (2026-11-23): the team pair of the story being
  // posted, recorded in the 72 h registry after a successful
  // publish (see the record block next to the seen write below).
  // Sports ladder path sets it from the ladder return; News/Haya
  // single-call path sets it from its own parsed text; breaking
  // sets it write-only (no check) when the breaking text is itself
  // a match result.
  let matchKey = null;
  // Audit E6 (27 Nov 2026): the developing-story pool for the
  // publish-time freshness re-check — runSlot / burst pass the pick
  // pool in opts.newerItems; the Sports ladder may refresh it on a
  // re-pick (lad.newerItems).
  let newerItems = opts.newerItems || null;

  // Source-facts gate (fix 2026-11-20, slot-quality; F1 fix
  // 2026-11-21 — now all slots, Momo's order 11:50 CET): never ask
  // the LLM to write from a source with no concrete fact — the ghost
  // teaser had zero facts and the model invented generic filler. A
  // missed slot is better than a bad post; the T+90 sweep retries the
  // next slot. Breaking is exempt (urgency outweighs it).
  if (!opts.breakingRewrite && !hasConcreteFact(picked)) {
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
      if (!isBurstRecord) await env.KAHWA_STATE.put(recordKey, JSON.stringify({ page, status: "failed", reason: lad.reason, attempts: attempt, grade: lad.grade, bestRatio: lad.bestRatio, leg: lad.leg, story_hash: lad.story.hash, story_title: lad.story.title, updated_utc: now }), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});
      log("slot_failed", { ...base, reason: lad.reason + ": no usable Arabic headline+body, skipped", grade: lad.grade, bestRatio: lad.bestRatio, leg: lad.leg });
      return { ok: false, reason: lad.reason };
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
    // draft is created + read back + deleted — nothing public. Each page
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
    log("slot_publish_stale", { ...base, ageMin: pf.ageMin === undefined ? null : Math.round(pf.ageMin * 10) / 10, limitMin: opts.breakingRewrite ? BREAKING_MAX_AGE_MIN : SLOT_MAX_AGE_MIN });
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
    if (!isBurstRecord) await env.KAHWA_STATE.put(recordKey, JSON.stringify({ page, status: "failed", leg: "worker", attempts: attempt, story_hash: picked.hash, story_title: picked.title, updated_utc: now }), { expirationTtl: KV_TTL_SLOT_S }).catch(() => { log("slot_failed_record_fail", { ...base, reason: "facebook error", attempts: attempt }); });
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
      if (!isBurstRecord) await env.KAHWA_STATE.put(recordKey, JSON.stringify({ page, status: "failed", reason: "unverified", leg: "worker", sched_leg: fb.leg, post_id: fb.postId, story_hash: picked.hash, story_title: picked.title, headline, attempts: attempt, updated_utc: now }), { expirationTtl: KV_TTL_SLOT_S }).catch(() => { log("slot_failed_record_fail", { ...base, reason: "unverified", postId: fb.postId, attempts: attempt }); });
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

// Wave 6 W5-F3 (w76-F01 pattern): the fail-CLOSED count read for
// the POST /burst plan. getDailyTextCount above is fail-open (a KV
// rejection / corrupt value reads as 0), so a burst request during a
// KV outage planned as if nothing had posted all day — 200
// burst-started with posted_today:0 and planned:2. The endpoint must
// refuse to plan when the count is unreadable, instead of planning
// blind.
async function getDailyTextCountStrict(env, page, date) {
  const raw = await env.KAHWA_STATE.get(countKey(page, date));
  const n = parseInt(raw || "0", 10);
  if (!Number.isFinite(n) || n < 0) throw new Error("invalid daily count");
  return n;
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
  // Sports stop (owner order 30 Nov 2026 00:46 CET) — mirrors the News
  // gate above. SPORTS_POST_ENABLED "false" = the Worker never posts
  // for Sports via /burst. Default "false" (FAIL-CLOSED, goalbot B1
  // strictness): an unset var stops Sports too. Flip back to "true"
  // only on the owner's order.
  if (page === "sports" && (env.SPORTS_POST_ENABLED || "false") !== "true") {
    log("burst_skip", { ...base, reason: "sports-no-publish" });
    return { posted: 0, reason: "sports-no-publish" };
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
    // Guarded parse (w53-F02): a corrupt/non-array seen value must not
    // throw away the end-writes for posts that already published —
    // treat it as empty, same as a missing key (cf. L582 pattern).
    let merged = new Set();
    try { const arr = cur ? JSON.parse(cur) : []; if (Array.isArray(arr)) merged = new Set(arr); } catch { /* corrupt seen value: start empty */ }
    for (const h of postedHashes) merged.add(h);
    await env.KAHWA_STATE.put(seenKey(date), JSON.stringify([...merged]), { expirationTtl: KV_TTL_SEEN_S }).catch(() => {});
    // MATCH-DEDUP batched end-write (2026-11-23): union this call's
    // posted match pairs with whatever KV has now (one write, next
    // to the seen list — same merge-with-concurrent-updates rule).
    if (postedMatchKeys.size > 0) {
      const curM = await loadPostedMatches(env, page);
      let added = 0;
      for (const k of postedMatchKeys) if (!curM.some((e) => e.m === k)) { curM.push({ m: k, ts: Date.now() }); added++; }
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
    await env.KAHWA_STATE.put(recordKey, JSON.stringify(record("failed")), { expirationTtl: KV_TTL_SLOT_S }).catch(() => { log("desk_failed_record_fail", { ...base, code: fb.code || fb.reason }); });
    log("desk_failed", { ...base, code: fb.code || fb.reason, detail: fb.detail });
    return { http: 502, body: { page, date, status: "failed", code: fb.code || fb.reason, detail: fb.detail, idempotency_key: idemKey } };
  }
  // w53-F03 (1 Dec 2026): the done write must not fail silently — the
  // post is already on Facebook, so a lost done record + a 502 would
  // make the desks caller retry into a DUPLICATE post. Log loudly and
  // still return posted (with the post_id) so the caller never retries.
  // The record stays "claimed"; a same-key retry is held by the route's
  // fresh-claimed guard (open PR #162, w77-F01) while the claim is fresh.
  try {
    await env.KAHWA_STATE.put(recordKey, JSON.stringify(record("done", { post_id: fb.postId })), { expirationTtl: KV_TTL_SLOT_S });
  } catch {
    log("desk_done_record_fail", { ...base, postId: fb.postId });
  }
  const fresh = await getDeskCount(env, page, date);
  await env.KAHWA_STATE.put(deskCountKey(page, date), String(Math.max(fresh, count + 1)), { expirationTtl: KV_TTL_SLOT_S }).catch(() => {});
  log("desk_posted", { ...base, postId: fb.postId });
  return { http: 200, body: { page, date, status: "posted", post_id: fb.postId, idempotency_key: idemKey } };
}

// ------------------------------------------------------------------
// One slot — the whole pipeline. Idempotent: safe to run twice
// (cron :30 + sweep T+90 + manual), KV decides what happens.
// ------------------------------------------------------------------

async function runSlot(env, page, slot, attempt, dateOverride) {
  // page is the GLUE page name (news|sports|haya); category is the
  // Worker's internal name for feeds/Facebook bindings ("tech" for
  // Haya). The KV key and the KV value's page field use the GLUE
  // name, so CircleCI and this Worker agree on the key.
  const now = Date.now();
  const date = dateOverride || algiersDate(new Date(now));
  const category = pageToCategory(page);
  const base = { slot, date, page, category, attempt };
  const live = isLive(env);

  // 0. Worker itself must exist and be enabled.
  if (!env.KAHWA_STATE) { log("slot_abort", { ...base, reason: "no KV binding" }); return { ok: false, reason: "no KV binding" }; }
  if ((env.WORKER_ENABLED || "true") !== "true") { log("slot_skip", { ...base, reason: "WORKER_ENABLED=false" }); return { ok: false, reason: "worker disabled" }; }

  // 1. Operator kill flag (KV, no redeploy needed).
  // Fail CLOSED on a KV read error (w54-F02): a rejected read must
  // never be mistaken for "no flag set" — that would defeat the
  // operator stop.
  let off;
  try {
    off = await env.KAHWA_STATE.get("kahwa:off");
  } catch {
    log("slot_abort", { ...base, reason: "kahwa:off KV read failed, failing closed" });
    return { ok: false, reason: "kahwa:off KV read failed" };
  }
  if (off === "1") { log("slot_skip", { ...base, reason: "kahwa:off flag set" }); return { ok: false, reason: "operator off flag" }; }

  // 2. Facebook-block flag (set on error 368, 48 h).
  // Fail CLOSED on a KV read error (w54-F02): a rejected read must
  // never be mistaken for "no block set" — posting into an active
  // 368 block risks account-level consequences.
  let fbBlock;
  try {
    fbBlock = await env.KAHWA_STATE.get("kahwa:fb_block", "json");
  } catch {
    log("slot_abort", { ...base, reason: "fb_block KV read failed, failing closed" });
    return { ok: false, reason: "fb_block KV read failed" };
  }
  if (fbBlock && fbBlock.until > now) { log("slot_skip", { ...base, reason: "fb_block active", until: fbBlock.until }); return { ok: false, reason: "facebook blocked" }; }

  // 3. Dedup: has this slot been handled already?
  // Fail CLOSED on a KV read error (w54-F01): a rejected read must
  // never be mistaken for "no record" — that would defeat the
  // done / fresh-claimed / failed-twice dedupe and could double-post
  // a slot already done or already claimed by another leg.
  let slotState;
  try {
    slotState = await env.KAHWA_STATE.get(slotKey(page, date, slot), "json");
  } catch {
    log("slot_abort", { ...base, reason: "slot-state KV read failed, failing closed" });
    return { ok: false, reason: "slot-state KV read failed" };
  }
  if (slotState?.status === "done") { log("slot_skip", { ...base, reason: "already done", leg: slotState.leg, postId: slotState.post_id }); return { ok: true, reason: "already done" }; }
  // A "dry-run-done" record blocks only while publishing is OFF.
  // Once publishing is on, a slot that was only dry-run may still post.
  if (slotState?.status === "dry-run-done" && !live) { log("slot_skip", { ...base, reason: "dry-run-done, publishing off" }); return { ok: true, reason: "dry-run-done" }; }
  if (slotState?.status === "claimed" && now - (slotState.updated_utc || 0) < CLAIM_STALE_MS) {
    log("slot_skip", { ...base, reason: "fresh claim by " + (slotState.leg || "?") });
    return { ok: true, reason: "claimed by other leg" };
  }
  if (slotState?.status === "failed" && (slotState.attempts || 0) >= 2) {
    log("slot_skip", { ...base, reason: "failed twice, giving up for this slot" });
    return { ok: false, reason: "failed twice" };
  }
  const attempts = (slotState?.attempts || 0) + 1;

  // 3b. Haya (tech) gate — the SINGLE gate for Haya posting
  // (GLUE.md §1.2). HAYA_POST_ENABLED "false" = CHECK-ONLY: the
  // Worker never posts for Haya (no verified Haya publish step).
  // "true" = the Worker may post/dry-run Haya like any page. The
  // recovery paths (/slot-check, sweepRecover) no longer duplicate
  // this skip — they call runSlot and this check decides. Flip the
  // flag back to "false" (wrangler.toml [vars]) to re-disable Haya
  // posting everywhere at once.
  if (page === "haya" && (env.HAYA_POST_ENABLED || "false") !== "true") {
    log("slot_skip", { ...base, reason: "haya-no-publish (check-only)" });
    return { ok: false, reason: "haya-no-publish" };
  }

  // 3c. News stop (owner order 21 Nov 2026 19:37 CET) — mirrors the
  // Haya gate above. NEWS_POST_ENABLED "false" = the Worker never
  // posts for News (slots, /slot-check, sweep, /run, manual).
  // Default "true" so a missing var never blocks News by accident.
  // Flip back to "true" only on the owner's order.
  if (page === "news" && (env.NEWS_POST_ENABLED || "true") !== "true") {
    log("slot_skip", { ...base, reason: "news-no-publish" });
    return { ok: false, reason: "news-no-publish" };
  }

  // 3d. Sports stop (owner order 30 Nov 2026 00:46 CET) — mirrors the
  // News gate above. SPORTS_POST_ENABLED "false" = the Worker never
  // posts for Sports (slots, /slot-check, sweep, /run, manual).
  // Default "false" (FAIL-CLOSED, goalbot B1 strictness): an unset
  // var stops Sports too. Flip back to "true" only on the owner's
  // order.
  if (page === "sports" && (env.SPORTS_POST_ENABLED || "false") !== "true") {
    log("slot_skip", { ...base, reason: "sports-no-publish" });
    return { ok: false, reason: "sports-no-publish" };
  }

  // 4+5. Pick the next fresh, clean story (shared core — see
  // pickFreshItem above; the burst leg uses the same function).
  const { picked, seen, feedsChecked, allCandidates } = await pickFreshItem(env, page, date);
  if (!picked) {
    // KV REDUCTION (2026-11-26, R2): no `empty` record write.
    // status "empty" is in no skip list (runSlot dedups only on
    // done / fresh claimed / failed>=2 / dry-run-done-while-off),
    // /health treats missing the same as empty, the sweep recovers
    // missing slots the same as empty ones, and the `attempts`
    // increment was unused (the failed-twice cap needs "failed").
    // The log stays — the empty slot is still visible in logs.
    log("slot_empty", { ...base, attempts, feedsChecked });
    return { ok: false, reason: "no fresh clean item" };
  }

  // 6–8. Build the text and publish it (or dry-run it) — shared core.
  // Audit E6 (27 Nov 2026): the pick pool rides along so the
  // publish-time freshness re-check can refuse a pick superseded by
  // a newer update on the same story.
  const r = await postPickedItem(env, page, date, picked, seen, slotKey(page, date, slot), base, attempts, { newerItems: allCandidates || [] });
  return { ...r, slot, category };
}

// ------------------------------------------------------------------
// Daily token-health check (05:30 UTC trigger). Log-only: verifies
// each Page token still works and the LLM model is still served.
// Never posts. A failure here is the early warning that the day's
// slots will fail — check the logs every morning until the
// Cloudflare watchdog / alerting exists.
// ------------------------------------------------------------------

async function healthCheck(env) {
  const results = {};
  for (const category of Object.keys(CATEGORY_META)) {
    const meta = CATEGORY_META[category];
    const pageId = env[meta.pageIdVar];
    const token = env[meta.tokenVar];
    if (!pageId || !token) { results[category] = "missing binding"; continue; }
    try {
      const res = await fetch(`https://graph.facebook.com/${env.FB_API_VERSION || "v26.0"}/${pageId}?fields=id,name&access_token=${encodeURIComponent(token)}`);
      results[category] = res.ok ? "ok" : `http ${res.status}`;
    } catch {
      results[category] = "network error";
    }
  }
  // LLM health: the FIRST CONFIGURED leg in the ordered chain
  // (best→weakest — the leg that would actually run first), plus
  // how many legs are configured at all. A leg counts as configured
  // when its key secret is set (and, for test-first legs, its flag
  // is on; for Workers AI, the AI binding exists). Known-dead legs
  // count too: they are wired, they just fail fast when tried.
  // Gemini Flash-Lite 3.5 is the production primary (rank 0); Groq
  // (ranks 7–9) is the aspirational #1, skipped while its signup
  // is blocked. Z.ai is paper #1 / prototype-only and counts only behind
  // ZAI_TEST_ENABLED="true". Mistral and the other old legs are
  // restored last-resort legs — they count when configured.
  let llm = "skipped (0 legs configured)";
  const overrides = await loadModelOverrides(env);
  if (Object.keys(overrides).length) log("llm_model_override", { overrides });
  const legs = llmLegs(env, overrides);
  const configured = legs.filter((l) => {
    if (l.kind === "none") return false;
    if (l.testFlag && (env[l.testFlag] || "false") !== "true") return false;
    if (l.evalOnly && env.NIM_EVAL_ONLY !== "true") return false;
    if (l.kind === "workers-ai") return !!env.AI;
    if (!l.key && !l.noKey) return false;
    if (l.kind === "openai" && (!l.endpoint || !l.model)) return false;
    if (l.kind === "gemini" && !l.model) return false;
    return true;
  });
  const first = configured[0];
  if (first) {
    // Model-list probe, OpenAI-compatible legs only. Gemini and
    // Workers AI have no equivalent cheap probe — report "key set".
    if (first.kind === "openai") {
      const modelsUrl = first.endpoint.replace(/\/chat\/completions\/?$/, "/models");
      try {
        const res = await fetch(modelsUrl, { headers: { Authorization: `Bearer ${first.key}` } });
        if (res.ok) {
          const j = await res.json().catch(() => null);
          const ids = (j?.data || []).map((m) => m.id);
          llm = ids.includes(first.model)
            ? `${first.id}: ok, model served (${configured.length} legs configured)`
            : `${first.id}: key ok, MODEL NOT SERVED: ${first.model} (${configured.length} legs configured)`;
        } else llm = `${first.id}: http ${res.status} (${configured.length} legs configured)`;
      } catch { llm = `${first.id}: network error (${configured.length} legs configured)`; }
    } else {
      llm = `${first.id}: key set (${configured.length} legs configured)`;
    }
  }
  try {
    await env.KAHWA_STATE.put("kahwa:health:ping", String(Date.now()), { expirationTtl: 3600 });
    await env.KAHWA_STATE.get("kahwa:health:ping");
    results.kv = "ok";
  } catch { results.kv = "error"; }
  log("health_check", { pages: results, llm });
  return { pages: results, llm };
}

// ------------------------------------------------------------------
// Entry points.
// scheduled(): routes ONLY on scheduledTime (UTC), minute 30:
//   05:30          = daily token-health check (log-only)
//   hour 7..22     = BOTH the T+30 check for the slot starting this
//                    hour (if any) AND the T+90 sweep for the slot
//                    whose 90-min mark falls this hour (if any), for
//                    EVERY page. Slots 1-8 start on odd hours
//                    (CircleCI slots; the T+30 is the Worker backup
//                    if CircleCI missed); slots 9-12 start on even
//                    hours 8/12/16/20 (Worker-only extras; the T+30
//                    is the Worker post itself). The old odd/even
//                    parity router took only one branch per hour, so
//                    it cannot express this: every hour is now both
//                    a fresh hour and a sweep hour.
// Routing on the clock, not on the cron string, so the wrangler.toml
// patterns can change without touching this code. One cron invocation
// covers all pages for its slot time (see the fan-out note in
// scheduled() — typical cost is ~0.1 ms per page, dedup short-circuit).
// fetch(): the GLUE.md §3.1 contract — all endpoints require the
//   KAHWA_GLUE_TRIGGER_KEY Bearer secret, EXCEPT POST /run (which
//   uses WORKER_ADMIN_KEY) and GET /breaking-check (which uses
//   WORKER_ADMIN_KEY via ?t=, the goalbot ?t=BULLETIN_TOKEN pattern):
//   GET  /health     — watchdog heartbeat (GLUE shape + diagnostics)
//   GET  /slot-check — T+30 backup check (cron-job.org or self-cron)
//   GET  /breaking-check — HTTP trigger for the breaking robot
//                          (cron-job.org every 5 min; the account is
//                          at the 5/5 Free cron-trigger cap, so the
//                          */5 trigger cannot land)
//   POST /mark-done  — CircleCI reports a finished slot (KV write)
//   GET  /slot-state — read-only KV lookup (CircleCI slot gate)
//   GET  /sweep      — retry + reconciliation pass
//   POST /burst      — capacity leg: post up to BURST_MAX_PER_CALL
//                      fresh text posts for one page, under the daily
//                      cap DAILY_TEXT_CAP_PER_PAGE (see "Capacity" below)
//   POST /desk-post  — desks leg: post ONE staged desk story
//                      (Arabic message + official source link) to
//                      the News page, under the daily cap
//                      DESK_MAX_PER_DAY, deduped by idempotency_key
//   POST /run        — manual slot run (deploy test / recovery)
// Every endpoint answers within 5 s; slow work (LLM, Facebook,
// CircleCI re-fire) runs after the response via ctx.waitUntil().
// ------------------------------------------------------------------
//
// CAPACITY vs SCHEDULE (read this before changing any number):
//   SCHEDULE (what actually runs every day): 12 slots/day per page
//   — 8 via CircleCI (24 full posts/day total, text + cards +
//   reels) + 4 Worker-only text extras (36 posts/day total).
//   That is the credit-bound ceiling for FULL posts — more would
//   need paid compute; no free way exists. The +4 are TEXT-ONLY:
//   cards and reels still stop at 8/page/day.
//   Activepieces 1,000/mo is the shared leg budget: 12/page/day
//   = 36/day = 1,080/mo IF Activepieces carries every post (it
//   runs out ~day 28); the chain is first-success-wins with
//   WoopSocial ranked above it, so the rate holds if WoopSocial
//   carries its share. 11/page/day (990/mo) is the Activepieces-only
//   sustained floor. 16/page/day needs a leg that lifts the
//   Activepieces bind (see the slot config comment above).
//   CAPACITY (what the system is ABLE to do): the Worker text leg
//   can post far more than 100 text posts/page/day (see POST /burst
//   and the DAILY_TEXT_CAP_PER_PAGE var). Capacity is NOT the
//   schedule: the cap defaults to the scheduled rate (12/page)
//   and is raised only by the owner, deliberately, with measurement.
//   Walls that bound real capacity (not code): the free LLM quota
//   for 300 generations/day (UNVERIFIED — measure after deploy;
//   template fallback needs no LLM at all), Facebook's tolerance
//   for high-frequency posting (a restricted Page posts ZERO), and
//   the supply of fresh distinct stories in the feeds.
// ------------------------------------------------------------------

// CircleCI API v2 trigger (used by the sweep to re-fire a missed
// slot). Repo slug per page — the `gh/` form is the GitHub OAuth
// integration form. D5 RESOLVED 2026-11-07: the org uses GitHub
// OAuth (verified in the CircleCI UI), so the `gh/` slugs below
// are correct; if the org ever moves to the GitHub App the slug
// becomes `circleci/<org-uuid>/<project-uuid>` and re-fires 404.
const CIRCLECI_PROJECT_SLUG = {
  news: "gh/kahouanews/kahwa-news-publisher",
  sports: "gh/kahouanews/kahwa-bulletin",
  haya: "gh/kahouanews/haya-tech-agent",
};
const CIRCLECI_API = "https://circleci.com/api/v2/project";

function glueAuth(request, env) {
  // All glue endpoints share one trigger key (GLUE.md §3.1), stored
  // as a Workers Secret named KAHWA_GLUE_TRIGGER_KEY. No key
  // configured = the endpoint is not usable yet (503, diagnosable,
  // not confused with a wrong key).
  if (!env.KAHWA_GLUE_TRIGGER_KEY) return { ok: false, status: 503, error: "glue key not configured" };
  const auth = request.headers.get("Authorization") || "";
  if (auth !== `Bearer ${env.KAHWA_GLUE_TRIGGER_KEY}`) return { ok: false, status: 401, error: "unauthorized" };
  return { ok: true };
}

// Strict integer params (w77-F02, 1 Dec 2026): Number() coerces JSON
// booleans/arrays (true -> 1, [5] -> 5), so a caller bug silently runs
// the wrong slot/count. Only real numbers and numeric strings pass;
// anything else is NaN and fails the caller's integer check (400).
function strictIntegerParam(value) {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return NaN;
}

function parseSlotParams(url, nowMs = Date.now()) {
  // date = Algiers date of the slot (GLUE.md §1.2), slot 1..SLOT_COUNT,
  // page is REQUIRED and is the GLUE page name (news|sports|haya).
  // Slots are per-page now: any page may use any slot number — there
  // is no fixed page-per-slot table to validate against. The returned
  // page is the GLUE name (callers that need the Worker's internal
  // category use pageToCategory()).
  //
  // Date resolution (cron-job.org offers NO date variable — only
  // %cjo:unixtime% and %cjo:uuid4% — so the 24 check jobs cannot pass
  // a hardcoded date; GLUE.md §3.3):
  //   1. explicit `date=YYYY-MM-DD` wins when present and valid;
  //   2. else `ts=<unix timestamp>` — seconds, as %cjo:unixtime%
  //      emits (milliseconds accepted too) — converted to the
  //      ALGIERS date of that instant;
  //   3. else today's Algiers date (check jobs fire at slot time
  //      +30 min, always for today's slot).
  // A bad explicit date or a bad ts is still a 400 — a wrong date
  // must fail loudly, never silently resolve to the wrong slot.
  const rawDate = url.searchParams.get("date") || "";
  const rawTs = url.searchParams.get("ts");
  let date = rawDate;
  if (!date && rawTs !== null && rawTs !== "") {
    const ts = Number(rawTs);
    if (!Number.isFinite(ts) || ts <= 0) return { ok: false, error: "ts must be a unix timestamp" };
    // %cjo:unixtime% is seconds; accept milliseconds too (>= 1e12
    // cannot be seconds before year 33658, so it must be ms).
    const ms = ts >= 1e12 ? ts : ts * 1000;
    // w55-F02: no upper bound — a ts beyond the Date range makes
    // `new Date(ms)` Invalid Date and algiersDate throws (RangeError),
    // escaping as a 500 instead of the promised 400. The +1 h Algiers
    // shift counts too: a ts whose Algiers instant overflows the Date
    // range (e.g. exactly 8.64e15 ms) must also be a 400.
    if (!Number.isFinite(ms) || Number.isNaN(new Date(ms).getTime()) || Number.isNaN(new Date(ms + 60 * 60 * 1000).getTime())) return { ok: false, error: "ts must be a unix timestamp" };
    date = algiersDate(new Date(ms));
  }
  if (!date) date = algiersDate(new Date(nowMs));
  const slot = Number(url.searchParams.get("slot"));
  const page = (url.searchParams.get("page") || "").toLowerCase();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: "date must be YYYY-MM-DD" };
  // w55-F01: the shape regex accepts dates that do not exist
  // (2026-02-30, 2026-13-01) and Date.UTC silently rolls them over
  // (slotStartUtcMs maps 2026-02-30 to 2 Mar) — a wrong date must
  // fail loudly, never silently resolve to the wrong slot.
  const [calY, calM, calD] = date.split("-").map(Number);
  const calCheck = new Date(Date.UTC(calY, calM - 1, calD));
  if (calCheck.getUTCFullYear() !== calY || calCheck.getUTCMonth() !== calM - 1 || calCheck.getUTCDate() !== calD) return { ok: false, error: "date must be YYYY-MM-DD" };
  if (!Number.isInteger(slot) || slot < 1 || slot > SLOT_COUNT) return { ok: false, error: "slot must be 1.." + SLOT_COUNT };
  if (!PAGES.includes(page)) return { ok: false, error: "page must be news|sports|haya" };
  return { ok: true, date, slot, page };
}

function slotStartUtcMs(date, slot) {
  // Slots 1-8 start at 07:00 + (N-1)*2 UTC; Worker-only extras
  // 9-12 start at their WORKER_EXTRA_SLOT_HOUR, on the given
  // (Algiers) date.
  const [y, m, d] = date.split("-").map(Number);
  const hour = slot <= CIRCLECI_SLOT_COUNT
    ? SLOT_START_HOUR + (slot - 1) * SLOT_INTERVAL_HOURS
    : WORKER_EXTRA_SLOT_HOUR[slot];
  return Date.UTC(y, m - 1, d, hour, 0, 0);
}

async function readSlotState(env, page, date, slot) {
  return env.KAHWA_STATE.get(slotKey(page, date, slot), "json").catch(() => null);
}

// Fail-CLOSED variant (w76-F01, 1 Dec 2026): a rejected KV read THROWS
// instead of masquerading as "no record". The glue endpoints must never
// treat a KV blip as an untouched slot — that defeats the dedupe and can
// double-post (slot-check backup, slot-state gate, sweep mass recovery)
// or blind the mark-done guard. Callers below fail closed (503 / skip).
async function readSlotStateStrict(env, page, date, slot) {
  return env.KAHWA_STATE.get(slotKey(page, date, slot), "json");
}

async function reFireCircleCI(env, date, slot, page) {
  // One CircleCI pipeline re-fire (sweep only). Returns true on 2xx.
  // No token configured = cannot re-fire (caller falls back to the
  // Worker backup). The token is never logged or returned.
  const token = env.CIRCLECI_PERSONAL_TOKEN;
  if (!token) { log("sweep_no_token", { date, slot, page }); return false; }
  const slug = CIRCLECI_PROJECT_SLUG[page];
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(`${CIRCLECI_API}/${slug}/pipeline`, {
        method: "POST",
        signal: ctrl.signal,
        headers: { "Circle-Token": token, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          branch: "main",
          parameters: { slot, page, run_date: date, trigger_source: "api" },
        }),
      });
      log("sweep_refire", { date, slot, page, status: res.status });
      return res.status >= 200 && res.status < 300;
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    log("sweep_refire_error", { date, slot, page, reason: String(e?.name || e).slice(0, 80) });
    return false;
  }
}

async function sweepRecover(env, date, jobs) {
  // Runs AFTER the /sweep response (ctx.waitUntil): CircleCI re-fire
  // first, Worker text backup only if the re-fire fails. Never both
  // for the same slot. Haya slots fall through to the same Worker
  // backup as any page — runSlot step 3b (HAYA_POST_ENABLED) is the
  // SINGLE gate for Haya posting: "false" = check-only, no backup;
  // "true" = backup runs. (Before this fix the sweep hardcoded a
  // Haya skip here, so a missed Haya slot was unrecoverable even
  // after the flag flipped to "true" — Haya 1-2, 2026-11-14.)
  // jobs are {page, slot} pairs (page = GLUE name).
  for (const { page, slot } of jobs) {
    // Story-hash check FIRST: if the post is already on the Page
    // (published by a scheduler leg that never marked KV), mark the
    // slot done and re-create NOTHING — already-queued or
    // already-published posts are NEVER moved (double-post risk).
    // Wave 6 W4-F6 (3 Dec 2026): the lenient reader turned a KV blip
    // into "no record", so the sweep re-fired CircleCI for a slot that
    // may already be done/claimed. readSlotStateStrict is the fail-closed
    // variant this function is named for in its comment (w76-F01) — a
    // rejected read holds this job (no feed check, no downgrade, no
    // re-fire), and the loop moves on to the next job.
    let state;
    try {
      state = await readSlotStateStrict(env, page, date, slot);
    } catch {
      log("sweep_slot_state_unknown", { date, slot, page });
      continue;
    }
    // F3 (2026-11-21): match the stored Arabic HEADLINE (the message's
    // first line), not the English source title — an Arabic post never
    // contains the English title, so the old check always missed and the
    // sweep re-posted. Legacy records without a headline fall back to
    // the title (same behaviour as before for those).
    if (state?.story_hash && (state?.headline || state?.story_title)) {
      const category = pageToCategory(page);
      const feedCheck = await pageFeedHasStory(env, category, state.headline || state.story_title);
      if (feedCheck === null) {
        // w56-F01: the feed check could not verify — hold the slot
        // (no downgrade, no re-fire). Treating an unverifiable check
        // as "confirmed missing" re-posts a story that is already live.
        log("sweep_feed_check_unknown", { date, slot, page });
        continue;
      }
      if (feedCheck) {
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
      // Wave 6 W4-F1: the old code advanced `attempts` here so the
      // "failed twice" guard in runSlot would "budget the sweep's own
      // decision" (w56-F02) — but advancing 1 -> 2 consumed the ENTIRE
      // budget, so the guard refused the very backup the downgrade
      // exists to enable and the slot's story was lost for the day.
      // The downgrade is not a posting attempt, so it must not consume
      // the attempt budget: attempts stay as recorded (a failed backup
      // then consumes the budget via runSlot's own +1). Log a failed
      // downgrade write instead of swallowing it (a lost write leaves
      // the record "done", runSlot refuses it, and the slot is
      // silently abandoned with no trace).
      await env.KAHWA_STATE.put(slotKey(page, date, slot), JSON.stringify({ ...state, status: "failed", reason: "unverified", attempts: (state?.attempts || 0), updated_utc: Date.now() }), { expirationTtl: KV_TTL_SLOT_S }).catch((e) => log("sweep_downgrade_write_fail", { date, slot, page, error: String((e && e.message) || e || "unknown").slice(0, 120) }));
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
  { name: "بي إن سبورتس (أخبار جوجل)", url: "https://news.google.com/rss/search?q=when:24h+site:beinsports.com&hl=ar&gl=EG&ceid=EG:ar", type: "rss" },
  { name: "كووورة (أخبار جوجل)", url: "https://news.google.com/rss/search?q=when:24h+site:kooora.com&hl=ar&gl=EG&ceid=EG:ar", type: "rss" },
];
// Slot C — FotMob league news timelines (JSON, 1 league/tick, each 30 min).
// Measured 19 Nov: all 6 leagues return 20 items, newest ~9 min (PL).
// FotMob ToS prohibits automated retrieval — the goalbot already uses
// FotMob match endpoints, so this is the same class of use; it is a
// rotating slot, never the backbone, and the robot works without it.
const BREAKING_FOTMOB_LEAGUES = [
  { name: "FotMob PL", id: 47 }, { name: "FotMob LaLiga", id: 87 },
  { name: "FotMob Serie A", id: 55 }, { name: "FotMob Bundesliga", id: 54 },
  { name: "FotMob Ligue 1", id: 53 }, { name: "FotMob UCL", id: 42 },
];
const BREAKING_MAX_AGE_MIN = 30;
const BREAKING_MAX_PER_DAY = 10; // owner 19 Nov 2026 (was 5)
// Items parsed per breaking feed (radical fix 2026-11-21): Google News
// sorts by RELEVANCE, not recency — the fresh items sit below the
// top-5 cut (21 Nov, live: GN-ar freshest at position 12, Kooora
// fresh at 22/25, beIN Doué injury at 35, Reuters fresh at 46).
// The slot feeds stay at MAX_ITEMS_PER_FEED=5 (recency-sorted, the
// top 5 is the freshest 5). 40 catches every fresh item that scored
// above 0 in the 21 Nov pool; the Reuters NFL item at 46 scored 0.
const BREAKING_MAX_ITEMS_PER_FEED = 40;
// No day window (owner 19 Nov 2026): the robot runs around the
// clock — the old BREAKING_DAY_START_UTC / BREAKING_DAY_END_UTC
// constants are removed, not just unused.
// Budget (cap-exhaustion fix, owner 19 Nov 2026): the day is split
// into four 6-hour UTC blocks with WEIGHTED ordinary slots (owner
// 19 Nov 2026 — most breaking news happens in the day, the night
// is quiet): B0 deep night (00-06 UTC) 1, B1 morning (06-12) 3,
// B2 afternoon (12-18) 3, B3 evening (18-24) 2 — 9 block slots +
// BREAKING_FLEX_BASE (1) shared flex slot = 10 ordinary/day,
// unchanged. BREAKING_FLEX_BASE shared flex slots grow with the
// unspent slots of earlier blocks (rollover, capped by the daily
// total). A MAJOR story (score >= BREAKING_MAJOR_MIN_SCORE)
// bypasses block/flex/daily and has its own small daily cap.
// Counts live in the existing KAHWA_STATE KV namespace — no new
// var, no new secret, no wrangler.toml change.
const BREAKING_BLOCK_HOURS = 6;
const BREAKING_BLOCK_SLOTS = [1, 3, 3, 2];
const BREAKING_FLEX_BASE = 1;
const BREAKING_MAJOR_MIN_SCORE = 75;
const BREAKING_MAJOR_MAX_PER_DAY = 3;
const BREAKING_BLOCK_COUNT_KEY = (date, block) => `brk:count:sports:${date}:b${block}`;
const BREAKING_FLEX_COUNT_KEY = (date) => `brk:flex:sports:${date}`;
const BREAKING_MAJOR_COUNT_KEY = (date) => `brk:major:sports:${date}`;
const BREAKING_RECORD_KEY = (date, hash) => `brk:sports:${date}:${hash}`;
// ------------------------------------------------------------------
// Per-event dedupe (fix 2026-11-20): title-similarity over the stored
// titles of today's breaking posts, NOT a teams/competition key —
// extracting teams from free text needs a roster that rots, and the
// same tokenOverlap threshold already proved itself in pickFreshItem
// corroboration (0.6) — but dedupe uses 0.7, not 0.6: at 0.6 a same-day
// draw-vs-result pair for the same two teams overlaps 0.625 and would
// wrongly dedupe (verified by direct test, test-dedupe.mjs). At 0.7
// every same-event wording pair in the corpus still matches (>= 0.8)
// and that distinct pair does not. Same-day only (the key carries the
// date; TTL 7 d, like seen). Capped at 50 entries (breaking posts at
// most 13/day: 10 ordinary + 3 major). False-positive note: two
// different same-day stories about the same two teams can still
// overlap >= 0.7 in principle — the cost is one skipped breaking post,
// and the slot path still covers the story. Preview/dry-run never
// records (no post happened).
// ------------------------------------------------------------------
const BREAKING_EVENT_SIM_THRESHOLD = 0.7;
const BREAKING_EVENTS_MAX = 50;
// Claim TTL (D13): covers the LLM + post window (~15 s) with margin;
// expires well inside the 30-min freshness window so a failed post's
// story is retryable on a later tick.
const BREAKING_EVENT_CLAIM_TTL_MS = 5 * 60 * 1000;
const breakingEventsKey = (date) => `brk:events:sports:${date}`;
// Previous Algiers date (date is YYYY-MM-DD Algiers; noon UTC avoids
// any DST edge — Algiers has no DST, this is belt-and-braces).
function prevAlgiersDate(date) {
  const ms = Date.parse(date + "T12:00:00Z");
  if (!Number.isFinite(ms)) return date;
  return new Date(ms - 86400000).toISOString().slice(0, 10);
}
// Expired claims are invisible: a claim is a 5-min hold, not a post.
function isLiveBreakingEvent(ev, nowMs) {
  if (!ev || !ev.title) return false;
  if (ev.claimed && typeof ev.until === "number" && nowMs > ev.until) return false;
  return true;
}
async function readBreakingEvents(env, date, nowMs = Date.now()) {
  const raw = await env.KAHWA_STATE.get(breakingEventsKey(date)).catch(() => null);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    // SHARED STORY-EVENT DEDUPE (fix 2026-11-26): legacy records
    // carry no identity (they predate it) — compute it from the
    // stored title on read, so a legacy breaking event still matches
    // a cross-outlet rewording by identity, not just by title.
    return (Array.isArray(arr) ? arr : [])
      .filter((ev) => isLiveBreakingEvent(ev, nowMs))
      .map((ev) => (ev && !ev.identity && ev.title ? { ...ev, identity: extractStoryIdentity(ev.title, "") } : ev));
  } catch { return []; }
}
// Strict read for the breaking pick: a rejected KV get or corrupt payload
// throws so the caller can fail closed. A missing key still returns [].
async function readBreakingEventsStrict(env, date, nowMs = Date.now()) {
  const raw = await env.KAHWA_STATE.get(breakingEventsKey(date));
  if (raw == null) return [];
  const arr = JSON.parse(raw);
  if (!Array.isArray(arr)) throw new TypeError("invalid breaking events payload");
  return arr
    .filter((ev) => isLiveBreakingEvent(ev, nowMs))
    .map((ev) => (ev && !ev.identity && ev.title ? { ...ev, identity: extractStoryIdentity(ev.title, "") } : ev));
}
// Today + yesterday (D13): closes the midnight rollover — an event
// posted late at night is still the same event on the next date key.
// SHARED STORY-EVENT DEDUPE (fix 2026-11-26): the window unions the
// legacy breaking key with the per-page shared set, so a breaking
// candidate is also blocked by a story a SLOT (or burst) posted —
// and vice versa. The shared read is lenient (a failed get is an
// empty set here); the pick-time fail-closed read lives in
// pickFreshItem / postPickedItem, which use the strict variant.
async function readBreakingEventsWindow(env, date, nowMs = Date.now()) {
  const [legacy, shared] = await Promise.all([
    (async () => {
      const [today, yesterday] = await Promise.all([
        readBreakingEvents(env, date, nowMs),
        readBreakingEvents(env, prevAlgiersDate(date), nowMs),
      ]);
      return [...today, ...yesterday];
    })(),
    readStoryEventsWindow(env, "sports", date, nowMs),
  ]);
  return [...legacy, ...shared];
}
// Pick-only strict window: a rejected read from either legacy breaking key
// or the shared sports-event window must fail the breaking pick closed.
async function readBreakingEventsWindowStrict(env, date, nowMs = Date.now()) {
  const [legacy, shared] = await Promise.all([
    (async () => {
      const [today, yesterday] = await Promise.all([
        readBreakingEventsStrict(env, date, nowMs),
        readBreakingEventsStrict(env, prevAlgiersDate(date), nowMs),
      ]);
      return [...today, ...yesterday];
    })(),
    readStoryEventsWindowStrict(env, "sports", date, nowMs),
  ]);
  return [...legacy, ...shared];
}
function eventMatchesTitle(title, events, nowMs = Date.now()) {
  const t = String(title || "").trim();
  if (!t || !events.length) return false;
  return events.some((ev) => isLiveBreakingEvent(ev, nowMs) && tokenOverlap(t, ev.title) >= BREAKING_EVENT_SIM_THRESHOLD);
}
// Claim the event before the LLM/post window (D13). Returns true when
// the event is claimed or was already claimed/recorded, false only
// when the KV write itself failed (caller logs; the post still records
// the event afterwards, so a duplicate needs two ticks in one window
// AND a failed claim write). Claims live in the events list: no new
// key, no new binding, no wrangler.toml change.
// SHARED STORY-EVENT DEDUPE (fix 2026-11-26): the same claim is
// mirrored into the per-page shared set, so a slot running inside
// the 5-min window sees the breaking post coming and never picks the
// same story. identityText is the title + description (the identity
// needs the description when the title alone names no entity); it
// defaults to the title alone.
async function claimBreakingEvent(env, date, title, hash, nowMs = Date.now(), identityText) {
  const clean = String(title || "").trim();
  if (!clean) return true;
  // Wave 6 W4-F3 (w60-F02/F03 mirror): the lenient reader returns []
  // on a KV rejection / corrupt payload, and the put below then
  // overwrote the day's whole legacy history with this one claim.
  // Read strictly and return false WITHOUT putting when the read
  // cannot be trusted.
  let events;
  try {
    events = await readBreakingEventsStrict(env, date, nowMs);
  } catch {
    return false; // unreadable set — never overwrite it with one entry
  }
  const identity = extractStoryIdentity(identityText || clean, "");
  if (eventMatchesTitle(clean, events, nowMs)) {
    // Already claimed/recorded in the legacy set: still mirror it
    // into the shared set (best-effort) so the slot path sees it.
    await claimStoryEvent(env, "sports", date, clean, hash, identity, nowMs);
    return true;
  }
  events.push({ title: clean, hash: hash || null, claimed: true, until: nowMs + BREAKING_EVENT_CLAIM_TTL_MS, at: new Date(nowMs).toISOString() });
  let ok = true;
  try {
    await env.KAHWA_STATE.put(breakingEventsKey(date), JSON.stringify(events.slice(-BREAKING_EVENTS_MAX)), { expirationTtl: KV_TTL_SEEN_S });
  } catch { ok = false; }
  const sharedOk = await claimStoryEvent(env, "sports", date, clean, hash, identity, nowMs);
  return ok && sharedOk;
}
async function recordBreakingEvent(env, date, title, hash, identityText) {
  const clean = String(title || "").trim();
  if (!clean) return true;
  const nowMs = Date.now();
  // Wave 6 W4-F3 (w60-F02/F03 mirror): see claimBreakingEvent — the
  // lenient read turned a KV rejection / corrupt payload into an
  // empty list that this writer then overwrote the day's history
  // with. Read strictly; return false WITHOUT putting on failure.
  let events;
  try {
    events = await readBreakingEventsStrict(env, date, nowMs);
  } catch {
    return false; // unreadable set — never overwrite it with one entry
  }
  const now = new Date(nowMs).toISOString();
  const record = { title: clean, hash: hash || null, at: now };
  // A same-hash claim (written by claimBreakingEvent for this post)
  // is REPLACED by the real record; a real record already present
  // means a rewording was already recorded — no duplicate entry.
  // w57-F02: claim replacement requires a hash match when both sides
  // carry a hash; title overlap alone must not overwrite a different
  // story's claim (it drops the claim's `claimed` flag and `until`
  // hold while the first post may still be in flight). The overlap
  // fallback applies only when the hash is genuinely absent on BOTH
  // sides — on the live paths `picked.hash` is always fnv1a(...), so
  // the fallback is dormant there (verified live: single caller
  // runBreaking, hash set by pickBreakingItem).
  const claimHash = hash || null;
  const claimIdx = events.findIndex((ev) => ev && ev.claimed && ((ev.hash != null && claimHash != null && ev.hash === claimHash) || (ev.hash == null && claimHash == null && tokenOverlap(clean, ev.title || "") >= BREAKING_EVENT_SIM_THRESHOLD)));
  if (claimIdx >= 0) { events[claimIdx] = record; }
  else if (eventMatchesTitle(clean, events, nowMs)) {
    // Already recorded under another wording: still mirror it into
    // the shared set (best-effort) so the slot path sees it.
    await recordStoryEvent(env, "sports", date, { title: clean, hash: hash || null, identity: extractStoryIdentity(identityText || clean, ""), firstPostedMs: nowMs });
    return true;
  }
  else events.push(record);
  let ok = true;
  try {
    await env.KAHWA_STATE.put(breakingEventsKey(date), JSON.stringify(events.slice(-BREAKING_EVENTS_MAX)), { expirationTtl: KV_TTL_SEEN_S });
  } catch { ok = false; }
  // SHARED STORY-EVENT DEDUPE (fix 2026-11-26): mirror the record
  // into the per-page shared set so a later slot never re-posts the
  // same story in another outlet's wording. recordStoryEvent dedupes
  // on identity/hash, so when postPickedItem already recorded this
  // post the mirror is a no-op (no extra put).
  const sharedOk = await recordStoryEvent(env, "sports", date, { title: clean, hash: hash || null, identity: extractStoryIdentity(identityText || clean, ""), firstPostedMs: nowMs });
  // w58-F01: log WHICH half failed — the collapsed boolean cannot say
  // whether the legacy set or the shared set lost the record, and the
  // caller logs a single undifferentiated breaking_event_record_fail.
  // The return value is unchanged (no dedupe hole: both readers union
  // both keys; only a double put failure loses the record).
  if (!ok || !sharedOk) log("breaking_event_record_partial", { legacy: ok, shared: sharedOk, title: clean.slice(0, 80) });
  return ok && sharedOk;
}

// ------------------------------------------------------------------
// SHARED STORY-EVENT DEDUPE (fix 2026-11-26 — FIFA cyberattack
// posted twice on 26 Nov: breaking 11:45Z + slot 7 19:35Z, different
// outlets, different hashes, different wordings).
//
// ROOT CAUSE (see ~/workspace/kahwa-project/sports-news-leak-
// 2026-11-26/work/root-cause.md): slot dedupe is a per-article hash
// (fnv1a(guid‖link‖title)) — a second outlet's article is a new hash
// — and the breaking path's per-event dedupe (title similarity ≥ 0.7
// over brk:events) is breaking-only; the slot path never reads it.
// Both freshness gates measure ARTICLE age, never EVENT age, and the
// story kept generating fresh articles all day, so each pick was
// individually "fresh". There was no story-identity dedupe for slots.
//
// DESIGN — one shared event set per page, read by BOTH paths:
//   key: story:events:<page>:<YYYY-MM-DD> (KV, JSON array, TTL 7 d)
//   record: { title, hash, identity, at, firstPostedMs, claimed?, until? }
//   * identity = entity + "|" + event-class(es) (+ "|" + subject for
//     person-centric classes), e.g. "fifa|cyberattack" —
//     extractStoryIdentity() below. Two outlets' wordings of one
//     story share the identity even when their titles share almost no
//     tokens (Reuters vs AP on the FIFA story overlap ~0.15, far below
//     the 0.7 title threshold — title similarity alone does NOT fix
//     this incident, which is why the identity layer exists).
//   * title similarity ≥ 0.7 over today's + yesterday's sets is kept
//     as the backstop (the breaking path's existing mechanism).
//   * EVENT AGE: a recorded event blocks re-posts for 72 h from its
//     firstPostedMs (same window as the 72 h match registry). The
//     read window is today + yesterday, so effective coverage is
//     ~24–48 h; the 72 h cutoff is belt-and-braces for entries already
//     in the window. firstPostedMs NEVER moves on a re-record: the
//     event-age anchor is the first post, not the latest article.
//   * NEW DEVELOPMENT (conservative, fail closed): a candidate is a
//     new development ONLY when its identity differs from the recorded
//     event's identity in the EVENT CLASS (same entity, new class —
//     e.g. FIFA cyberattack -> FIFA arrests: "fifa|arrest+cyberattack"
//     != "fifa|cyberattack") AND its title does not overlap the
//     recorded title by >= 0.7. Same identity = same story = blocked
//     for 72 h, no exception — a fresh article, a new detail ("limited
//     set"), or a condemnation quote is a detail of the same story,
//     not a new development. When identity cannot be extracted for
//     either side, only the title layer decides; a grey-zone title
//     (< 0.7) is allowed, because over-blocking kills legitimate news
//     — the store-error rule below is the fail-closed half.
//   * SCOPE: per page (a story on Sports never blocks Haya — parity:
//     each page posts its own copy). Match posts (goals/HT/FT) are
//     EXEMPT: the 72 h team-pair registry governs them, untouched.
//     The slot pick skips the story check for match-keyed candidates,
//     postPickedItem skips both the check and the record when the
//     posted text is a match result, and pure result/goal/HT/FT posts
//     yield no identity (no event class) so the identity layer can
//     never block them. The breaking pick keeps its existing title
//     layer for every candidate, exactly as today.
//   * FAIL CLOSED on dedupe-store errors: the strict readers throw
//     when a KV get rejects, and both callers hold (pickFreshItem
//     returns no pick; postPickedItem returns story-events-
//     unavailable) — a dead dedupe store must never silently become
//     "no duplicates". A missing key (null) is normal (fresh day),
//     not an error. A failed RECORD write after a successful post is
//     logged only — the post already happened; failing the slot then
//     would make the sweep re-post it, which is worse.
//   * KV cost: +1 read (today+yesterday, 2 gets batched) per pick
//     run, +1 read per post (post-time re-check), +1 put per posted
//     non-match story, +1 put per breaking claim/record mirror.
//     Breaking posts stay ≤ 13/day, slots ≤ 12/day/page — ~50 extra
//     KV ops/day worst case, inside the 1,000/day write budget.
//   * The legacy breaking key brk:events:sports:<date> is KEPT: the
//     breaking claim/record write BOTH keys, and the breaking window
//     read unions both, so events recorded before this deploy stay
//     visible to breaking while the shared set populates.
// ------------------------------------------------------------------
const STORY_EVENTS_MAX = 50;
const STORY_EVENT_MAX_AGE_MS = 72 * 3600 * 1000;
const storyEventsKey = (page, date) => `story:events:${page}:${date}`;

// Event classes: the WHAT of a story. English patterns are regexes
// (word-boundaried where a bare word would misfire — "breach" alone
// matches "breach of contract", so only "data/security breach");
// Arabic patterns are phrases matched on the normArKey view (no word
// boundaries — attached prefixes glue onto words). A story may match
// several classes (arrest + cyberattack); the identity carries the
// whole sorted set, so adding a genuinely new class IS the new
// development signal. Classes were chosen for same-day re-post risk,
// not coverage: result/goal/score stories deliberately have NO class.
const STORY_EVENT_CLASSES = [
  { id: "cyberattack", en: [/cyber[\s-]?attack/i, /\bhack(?:s|ed|ing|ers?)?\b/i, /data breach/i, /security breach/i, /ransomware/i, /cyber[\s-]?crime/i, /unauthori[sz]ed access/i, /data (?:stolen|theft)/i, /stolen data/i], ar: ["هجوم إلكتروني", "هجوم سيبراني", "اختراق سيبراني", "اختراق إلكتروني", "تسريب بيانات", "سرقة بيانات", "قرصنة", "قراصنة"] },
  { id: "injury", en: [/\binjur(?:y|ies|ed)\b/i, /\bsidelined\b/i, /\bruled out\b/i, /\bout for\b/i, /\bset to miss\b/i, /\bwill miss\b/i], ar: ["إصابة", "إصابات", "أصيب", "يغيب", "غياب", "سيغيب"] },
  { id: "transfer", en: [/\bsigns? (?:for|with)\b/i, /\bsigning\b/i, /\bjoins?\b/i, /\btransfer(?:s|red)?\b/i, /completes? (?:a )?move/i, /completes? (?:\w+ ){1,3}move/i, /seals? (?:a |his |her |their )?move/i, /agrees? (?:a |his |her )?move/i, /move to\b/i, /deal (?:agreed|done|completed)/i, /announce (?:the )?signing/i], ar: ["انتقال", "ينتقل", "انتقل إلى", "انضم", "انضمام", "وقع مع", "تعاقد", "صفقة"] },
  { id: "contract", en: [/new contract/i, /signs? new deal/i, /extends? (?:his |her |their )?contract/i, /contract extension/i, /\brenews?\b/i, /renewal/i, /pen to paper/i, /commits? (?:his |her )?future/i], ar: ["عقد جديد", "جدد عقده", "تجديد العقد", "تمديد عقده", "يمدد عقده"] },
  { id: "sacking", en: [/\bsacked\b/i, /\bdismissed\b/i, /\bfired\b/i, /\baxed\b/i, /parts? ways\b/i, /relieved of (?:his |her )?duties/i], ar: ["إقالة", "أقال", "اقيل", "يقيل"] },
  { id: "resignation", en: [/\bresigns?\b/i, /resignation/i, /steps? down/i, /\bquits?\b/i], ar: ["استقال", "استقالة", "يستقيل"] },
  { id: "arrest", en: [/\barrested\b/i, /\barrest\b/i, /\bcharged\b/i, /\bdetained\b/i, /\bcustody\b/i], ar: ["اعتقال", "اعتقل", "اتهام", "اتهم", "القبض"] },
  { id: "retirement", en: [/\bretires?\b/i, /retirement/i, /hangs? up (?:his |her )?boots/i, /calls? time on/i], ar: ["اعتزال", "اعتزل", "يعتزل"] },
  { id: "award", en: [/player of the (?:week|month|season)/i, /wins? (?:an |the )?award/i, /named player/i, /golden boot/i, /ballon d.?or/i], ar: ["أفضل لاعب", "لاعب الأسبوع", "لاعب الشهر", "جائزة", "جوائز", "الكرة الذهبية"] },
  { id: "ban", en: [/\bbanned\b/i, /\bban\b/i, /\bsuspended\b/i, /suspension/i, /points deduction/i, /\bdeducted\b/i, /\bfined\b/i], ar: ["إيقاف", "عقوبة", "عقوبات", "غرامة", "غرامات", "خصم نقاط"] },
  { id: "death", en: [/\bdies\b/i, /\bdeath\b/i, /passes? away/i, /passed away/i, /dead at\b/i], ar: ["وفاة", "وفيات", "توفي", "توفيت"] },
];
// Person-centric classes: the story is about a NAMED person, so the
// identity carries the person's name — two signings by one club on
// one day (deadline day) are two stories, not one. The subject is
// taken from the English title only (Arabic has no capitalisation);
// an Arabic-titled second signing by the same club is over-blocked
// once, which is the documented fail-closed cost of no subject.
// w58-F03: ban/arrest/award are person-centric too — two bans for
// one club in a week (two red cards in a matchweek) are two stories,
// not one. Caveat (as for the other classes): only English-titled
// stories gain a subject; Arabic-titled stories keep the current
// behaviour, the documented fail-closed cost of no subject.
const STORY_PERSON_CLASSES = new Set(["transfer", "contract", "injury", "retirement", "sacking", "resignation", "ban", "arrest", "award"]);

// Organisations / competitions that generate non-match news, with
// English + Arabic aliases. Bare "afc" is deliberately NOT an
// English alias (AFC Bournemouth / AFC Wimbledon are clubs, and the
// team scan below must win for them). The entity is the FIRST org
// named in the title — an incidental later mention ("files related
// to World Cup selloff") must not win over the story's subject.
const STORY_ORGS_EN = [
  { id: "worldcup", aliases: ["world cup"] },
  { id: "championsleague", aliases: ["champions league"] },
  { id: "europaleague", aliases: ["europa league"] },
  { id: "premierleague", aliases: ["premier league"] },
  { id: "seriea", aliases: ["serie a"] },
  { id: "bundesliga", aliases: ["bundesliga"] },
  { id: "ligue1", aliases: ["ligue 1"] },
  { id: "laliga", aliases: ["la liga", "laliga"] },
  { id: "fifa", aliases: ["fifa"] },
  { id: "uefa", aliases: ["uefa"] },
  { id: "caf", aliases: ["caf"] },
  { id: "cas", aliases: ["court of arbitration for sport", "court of arbitration"] },
  { id: "wada", aliases: ["wada"] },
  { id: "ioc", aliases: ["ioc"] },
  { id: "fifpro", aliases: ["fifpro"] },
  { id: "fa", aliases: ["the fa", "football association"] },
];
const STORY_ORGS_AR = [
  { id: "worldcup", aliases: ["كأس العالم"] },
  { id: "championsleague", aliases: ["دوري أبطال أوروبا"] },
  { id: "europaleague", aliases: ["الدوري الأوروبي"] },
  { id: "premierleague", aliases: ["الدوري الإنجليزي"] },
  { id: "seriea", aliases: ["الدوري الإيطالي"] },
  { id: "bundesliga", aliases: ["الدوري الألماني"] },
  { id: "ligue1", aliases: ["الدوري الفرنسي"] },
  { id: "laliga", aliases: ["الدوري الإسباني"] },
  { id: "fifa", aliases: ["الاتحاد الدولي لكرة القدم", "الاتحاد الدولي", "فيفا"] },
  { id: "uefa", aliases: ["الاتحاد الأوروبي لكرة القدم", "الاتحاد الأوروبي", "يويفا"] },
  { id: "caf", aliases: ["الاتحاد الأفريقي", "الكاف"] },
  { id: "afc", aliases: ["الاتحاد الآسيوي"] },
  { id: "cas", aliases: ["محكمة التحكيم الرياضية"] },
  { id: "ioc", aliases: ["اللجنة الأولمبية"] },
];
// All org ids (both tables), for the identity team-preference in
// extractStoryIdentity (Wave 6 W4-F2 follow-on).
const STORY_ORG_IDS = new Set([...STORY_ORGS_AR, ...STORY_ORGS_EN].map((o) => o.id));

// Subject stopwords: capitalised words that are not person names
// (months, weekdays, countries, cities, generic football nouns).
const STORY_SUBJECT_STOP = new Set(["the", "a", "an", "in", "on", "at", "for", "of", "and", "to", "from", "with", "club", "team", "star", "player", "deal", "move", "signing", "official", "confirmed", "breaking", "news", "report", "reports", "sources", "source", "window", "summer", "winter", "season", "league", "cup", "final", "match", "game", "football", "soccer", "years", "year", "old", "former", "new", "world", "champions", "premier", "europa", "transfer", "contract", "injury", "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "france", "england", "spain", "italy", "germany", "brazil", "argentina", "portugal", "netherlands", "belgium", "scotland", "wales", "london", "madrid", "paris", "munich", "milan", "turin", "barcelona", "manchester", "liverpool", "doha", "cairo", "rome", "amsterdam", "seville", "naples"]);

// All event classes whose patterns match the text (sorted).
function storyClasses(text) {
  const t = String(text || "");
  if (!t.trim()) return [];
  const arView = normArKey(t);
  const found = [];
  for (const cls of STORY_EVENT_CLASSES) {
    let hit = false;
    for (const re of cls.en) if (re.test(t)) { hit = true; break; }
    if (!hit) for (const pat of cls.ar) if (arView.includes(normArKey(pat))) { hit = true; break; }
    if (hit) found.push(cls.id);
  }
  return found.sort();
}

// Earliest org alias in a normalised view (Latin views are space
// padded so "caf" never matches inside another word; Arabic views
// are matched bare because attached prefixes glue onto words).
function firstOrgId(view, padded, orgs) {
  let best = null;
  for (const org of orgs) {
    for (const alias of org.aliases) {
      if (!padded) {
        // Wave 6 W4-F2: the Arabic view is normArKey-folded (أ/إ/آ→ا،
        // ة→ه، ى→ي، ز/ذ/ث/ص/ظ→س) but the STORY_ORGS_AR aliases were
        // compared RAW, so any alias containing one of those letters
        // could never occur in the view (14 of 19 aliases dead) and
        // Arabic org-level stories got entity=null. Normalise the
        // alias the same way — the same fix storyClasses already
        // applies to its patterns (arView.includes(normArKey(pat))).
        const idx = view.indexOf(normArKey(alias));
        if (idx >= 0 && (best === null || idx < best.idx)) best = { id: org.id, idx };
        continue;
      }
      // w59-F02: a padded alias followed by punctuation (",", ":")
      // is a match — the old needle (" " + alias + " ") required a
      // literal trailing space, so "CAF," / "CAF:" never resolved.
      // Accept when the char after the alias is non-alphanumeric
      // (punctuation, space, or end of view); keep the earliest hit.
      const needle = " " + alias;
      let from = 0;
      for (;;) {
        const idx = view.indexOf(needle, from);
        if (idx < 0) break;
        const after = view[idx + needle.length];
        if (after === undefined || !/[A-Za-z0-9]/.test(after)) {
          if (best === null || idx < best.idx) best = { id: org.id, idx };
          break;
        }
        from = idx + 1;
      }
    }
  }
  return best ? best.id : null;
}

// Every team id named in the text (either script), via the same
// longest-phrase scan as extractMatchTeams — but any count, not
// exactly two. 0 or 3+ teams = no single entity (roundup).
function extractStoryTeams(text) {
  const found = new Map();
  for (const lang of ["en", "ar"]) {
    let toks = lang === "ar" ? toksAr(text) : toksLatin(text);
    if (lang === "ar") { const tt = arTeamTokens(); toks = toks.map((t) => stripArTeamPrefix(t, tt)); }
    if (toks.length < 2) continue;
    const idx = matchIndex(lang);
    const used = new Array(toks.length).fill(false);
    for (let i = 0; i < toks.length; i++) {
      if (used[i]) continue;
      const cands = idx.get(toks[i]);
      if (!cands) continue;
      for (const [pt, id] of cands) {
        if (i + pt.length > toks.length) continue;
        if (used.slice(i, i + pt.length).some(Boolean)) continue;
        let ok = true;
        for (let j = 0; j < pt.length; j++) if (toks[i + j] !== pt[j]) { ok = false; break; }
        if (!ok) continue;
        for (let j = 0; j < pt.length; j++) used[i + j] = true;
        if (!found.has(id)) found.set(id, true);
        break;
      }
    }
  }
  return [...found.keys()].sort();
}

// Fallback entity: a multi-word capitalised phrase or an acronym in
// the English title ("Kylian Mbappe", "FIFA"). Single capitalised
// words are never entities — a sentence-initial word is capitalised
// by position, not by being a name.
function capitalizedEntity(title) {
  const t = String(title || "");
  const phrases = t.match(/\b[A-Z][a-z]{2,}(?: [A-Z][a-z]{2,})+\b/g) || [];
  const acronyms = t.match(/\b[A-Z]{3,}\b/g) || [];
  const STOP = new Set(["the", "breaking", "live", "world", "champions", "premier", "league", "cup", "europa", "nations", "football"]);
  for (const p of phrases) {
    const low = p.toLowerCase();
    if (STOP.has(low.split(" ")[0])) continue;
    return low;
  }
  for (const a of acronyms) {
    const low = a.toLowerCase();
    if (STOP.has(low)) continue;
    return low;
  }
  return null;
}

// The WHO of a story: first org named in the title, else first org
// in the whole text, else the team(s) named, else a capitalised
// proper-noun phrase. Title-first so an incidental mention in the
// title ("files related to World Cup selloff") never wins.
function storyEntity(text, title) {
  const t = String(text || "");
  const titleStr = String(title || "");
  const hasAr = /[\u0600-\u06FF]/.test(titleStr) || /[\u0600-\u06FF]/.test(t);
  if (hasAr) {
    const id = firstOrgId(normArKey(titleStr), false, STORY_ORGS_AR);
    if (id) return id;
  }
  const idEn = firstOrgId(" " + normLatin(titleStr) + " ", true, STORY_ORGS_EN);
  if (idEn) return idEn;
  if (hasAr) {
    const id = firstOrgId(normArKey(t), false, STORY_ORGS_AR);
    if (id) return id;
  }
  const idEn2 = firstOrgId(" " + normLatin(t) + " ", true, STORY_ORGS_EN);
  if (idEn2) return idEn2;
  const teams = extractStoryTeams(t);
  if (teams.length === 1) return teams[0];
  if (teams.length === 2) return teams[0] + "|" + teams[1];
  return capitalizedEntity(titleStr);
}

// Subject for person-centric classes: the LAST capitalised token in
// the English title that is neither part of the entity nor a generic
// word. Last, not first: "Real Madrid sign France star Mbappe"
// names Mbappe last, and "Mbappe completes Real Madrid move" names
// him first — both yield "mbappe". Team-name tokens are excluded
// via the Latin team table (the entity id itself is the ARABIC team
// name, so "real"/"madrid" would otherwise survive as "subjects").
let _latinTeamTokens = null;
function latinTeamTokens() {
  if (!_latinTeamTokens) {
    _latinTeamTokens = new Set();
    for (const [phrase] of MATCH_TEAMS_EN) for (const t of phrase.split(" ")) _latinTeamTokens.add(t);
  }
  return _latinTeamTokens;
}
function storySubject(title, entity) {
  const entityToks = new Set(String(entity || "").toLowerCase().split(/[^a-z0-9\u0600-\u06FF]+/).filter(Boolean));
  const teamToks = latinTeamTokens();
  const toks = String(title || "").match(/\b[A-Z][a-z]{2,}\b/g) || [];
  const cands = toks.map((w) => w.toLowerCase()).filter((w) => !entityToks.has(w) && !teamToks.has(w) && !STORY_SUBJECT_STOP.has(w));
  return cands.length ? cands[cands.length - 1] : null;
}

// Story identity: "entity|class+class" (+ "|subject" for
// person-centric classes). Null when the story has no event class
// (match results, goals, previews — the match registry governs
// those) or no identifiable entity.
function extractStoryIdentity(title, description) {
  const text = [title, description].filter(Boolean).join(" ");
  if (!text.trim()) return null;
  const classes = storyClasses(text);
  if (!classes.length) return null;
  let entity = storyEntity(text, title);
  if (!entity) return null;
  // Wave 6 W4-F2 follow-on (h1-5c): an org mention must not hijack the
  // identity of a team story — "ريال مدريد يعلن التعاقد مع مبابي قبل
  // كأس العالم" is a Real Madrid transfer, not a World Cup story; the
  // incidental "كأس العالم" made the identity "worldcup|transfer" and
  // the legacy "ريال مدريد|transfer" record stopped blocking its
  // rewording. When teams are named, they are the entity; the org is
  // the identity only for org-level stories (no team named) — which is
  // exactly the blind case W4-F2 fixes.
  if (STORY_ORG_IDS.has(entity)) {
    // A team token that sits INSIDE a longer org alias occurring in
    // this text is the org's own word, not a team mention — "الاتحاد"
    // in "الاتحاد الدولي لكرة القدم" is FIFA, not Al-Ittihad club
    // (the FIFA cyberattack texts use bare "الاتحاد" for the
    // federation throughout). Such tokens must not flip the identity
    // from the org to the team. A genuine club mention ("الاتحاد يفوز
    // على الهلال", no org alias in the text) is unaffected: the filter
    // only excludes a team when an org alias containing it occurs here.
    const folded = normArKey(text).toLowerCase();
    const orgAliasesInText = [...STORY_ORGS_AR, ...STORY_ORGS_EN]
      .flatMap((o) => o.aliases)
      .filter((a) => folded.includes(normArKey(a).toLowerCase()));
    const teams = extractStoryTeams(text).filter((team) => {
      const ft = normArKey(team).toLowerCase();
      return !orgAliasesInText.some((a) => normArKey(a).toLowerCase().includes(ft));
    });
    if (teams.length === 1) entity = teams[0];
    else if (teams.length >= 2) entity = teams[0] + "|" + teams[1];
  }
  let id = entity + "|" + classes.join("+");
  if (classes.some((c) => STORY_PERSON_CLASSES.has(c))) {
    const subj = storySubject(title, entity);
    if (subj) id += "|" + subj;
  }
  return id;
}

// Event age: ms since the event was FIRST POSTED (not since the
// latest article about it). An undated legacy record counts as fresh
// (fail closed — it is inside the today+yesterday window anyway).
function storyEventAgeMs(ev, nowMs) {
  if (ev && typeof ev.firstPostedMs === "number") return nowMs - ev.firstPostedMs;
  if (ev && ev.at) { const t = Date.parse(ev.at); if (Number.isFinite(t)) return nowMs - t; }
  return 0;
}
function isLiveStoryEvent(ev, nowMs) {
  if (!ev || !ev.title) return false;
  if (ev.claimed && typeof ev.until === "number" && nowMs > ev.until) return false;
  if (storyEventAgeMs(ev, nowMs) > STORY_EVENT_MAX_AGE_MS) return false;
  return true;
}

// The shared matcher: same identity (entity + event class set, +
// subject) OR title similarity >= 0.7 (the breaking path's existing
// threshold, kept as the backstop). ownHash exempts the caller's own
// claim/record (post-time check: this post's 5-min hold must not
// block this post); pick-time callers pass null so a live claim for
// the same item blocks a second pick of it.
function storyEventMatches(identity, title, events, nowMs = Date.now(), ownHash = null) {
  const t = String(title || "").trim();
  if (!t && !identity) return false;
  return (events || []).some((ev) => {
    if (!isLiveStoryEvent(ev, nowMs)) return false;
    // Wave 6 W4-F4 (3 Dec 2026): the ownHash exemption exists for the
    // breaking path's own 5-min claim (claimBreakingEvent ->
    // claimStoryEvent, then postPickedItem with the same hash — claims
    // carry claimed:true). A COMPLETED record is never the caller's own
    // hold (the slot path never writes a claim), so exempt claims only:
    // otherwise a breaking post that landed inside the slot's LLM window
    // exempts itself from the slot's post-time backstop and the duplicate
    // ships. (recordStoryEvent converts a claim into a completed record
    // by replacing it, dropping claimed/until — so the post-landing
    // moment is exactly when the old exemption misfired.)
    if (ownHash && ev.claimed && ev.hash && ev.hash === ownHash) return false;
    if (identity && ev.identity && identity === ev.identity) return true;
    if (t && ev.title && tokenOverlap(t, ev.title) >= BREAKING_EVENT_SIM_THRESHOLD) return true;
    return false;
  });
}

// Lenient read (a missing key is an empty set; a corrupt value is an
// empty set). Used by record/claim and by the breaking window union.
async function readStoryEvents(env, page, date, nowMs = Date.now()) {
  let raw = null;
  try { raw = await env.KAHWA_STATE.get(storyEventsKey(page, date)); } catch { return []; }
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return (Array.isArray(arr) ? arr : []).filter((ev) => isLiveStoryEvent(ev, nowMs));
  } catch { return []; }
}
// Strict read: a KV get rejection or corrupt payload THROWS so the
// caller can fail closed (hold, do not post blindly). A missing key
// still returns []. (w60-F03: the old catch { return []; } made a
// corrupt payload indistinguishable from "nothing posted yet", so the
// pick proceeded blindly and a posted story could post again.)
async function readStoryEventsStrict(env, page, date, nowMs = Date.now()) {
  const raw = await env.KAHWA_STATE.get(storyEventsKey(page, date));
  if (!raw) return [];
  const arr = JSON.parse(raw);
  if (!Array.isArray(arr)) throw new TypeError("invalid story events payload");
  return arr.filter((ev) => isLiveStoryEvent(ev, nowMs));
}
// Strict-for-write read: like readStoryEventsStrict (a KV get rejection
// OR a corrupt/non-array value THROWS; a missing key still returns []).
// Kept as a separate reader so the write path's fail-closed contract
// does not depend on the pick-time reader's evolution (w60-F02). A
// write path must never turn a read it could not trust into a
// destructive overwrite: on a KV get rejection OR a corrupt/non-array
// value the caller returns false WITHOUT putting, so the stored set
// survives. (w60-F03 already made readStoryEventsStrict throw on
// corrupt too; this reader pins the write contract explicitly instead
// of borrowing the pick-time reader.)
async function readStoryEventsForWrite(env, page, date, nowMs = Date.now()) {
  const raw = await env.KAHWA_STATE.get(storyEventsKey(page, date));
  if (!raw) return [];
  const arr = JSON.parse(raw);
  if (!Array.isArray(arr)) throw new Error("story events corrupt: not an array");
  return arr.filter((ev) => isLiveStoryEvent(ev, nowMs));
}
// Pick/post-time read: the strict shared window, plus — for sports
// only — the legacy breaking window (lenient: a failed legacy get
// is an empty set; the shared set is authoritative and its failure
// still fails closed). The legacy union closes the migration gap
// for breaking events recorded before this deploy, and stays as
// belt-and-braces afterwards (breaking keeps writing both keys).
async function readStoryEventsForPick(env, page, date, nowMs = Date.now()) {
  const shared = await readStoryEventsWindowStrict(env, page, date, nowMs);
  if (page !== "sports") return shared;
  const legacy = await readBreakingEventsWindow(env, date, nowMs);
  return [...shared, ...legacy];
}
// Today + yesterday (midnight rollover, same as the breaking D13
// window): a story posted at 23:5x is still the same story after
// midnight. Lenient and strict variants; the strict one is the
// fail-closed read for pick/post time.
async function readStoryEventsWindow(env, page, date, nowMs = Date.now()) {
  const [today, yesterday] = await Promise.all([
    readStoryEvents(env, page, date, nowMs),
    readStoryEvents(env, page, prevAlgiersDate(date), nowMs),
  ]);
  return [...today, ...yesterday];
}
async function readStoryEventsWindowStrict(env, page, date, nowMs = Date.now()) {
  const [today, yesterday] = await Promise.all([
    readStoryEventsStrict(env, page, date, nowMs),
    readStoryEventsStrict(env, page, prevAlgiersDate(date), nowMs),
  ]);
  return [...today, ...yesterday];
}

// Record a posted story in the shared set. A same-hash claim is
// REPLACED by the real record (the claim's firstSeen is kept); a
// live record with the same identity already present means the
// story was already recorded — return true WITHOUT writing, so the
// firstPostedMs anchor never moves. Returns false only when the KV
// put itself failed, or when the stored set could not be read (KV get
// failure or corrupt value — nothing is overwritten then, the stored
// set survives for the next tick's strict pick-time read to hold on)
// (caller logs; the post already happened, so a
// failed record never fails the post — that would make the sweep
// re-post it, which is worse).
async function recordStoryEvent(env, page, date, rec) {
  const title = String(rec?.title || "").trim();
  if (!title) return true;
  const nowMs = rec?.nowMs || Date.now();
  const firstPostedMs = typeof rec?.firstPostedMs === "number" ? rec.firstPostedMs : nowMs;
  let events;
  try {
    events = await readStoryEventsForWrite(env, page, date, nowMs);
  } catch {
    return false; // unreadable set — never overwrite it with one entry
  }
  const record = { title, hash: rec?.hash || null, identity: rec?.identity || null, at: new Date(firstPostedMs).toISOString(), firstPostedMs };
  const claimIdx = events.findIndex((ev) => ev && ev.claimed && record.hash && ev.hash === record.hash);
  if (claimIdx >= 0) {
    const firstSeenMs = typeof events[claimIdx].firstSeenMs === "number" ? events[claimIdx].firstSeenMs : Date.parse(events[claimIdx].at || "") || firstPostedMs;
    events[claimIdx] = { ...record, firstSeenMs };
  } else if (events.some((ev) => ev && !ev.claimed && ((record.identity && ev.identity === record.identity) || (record.hash && ev.hash === record.hash)))) {
    return true; // already recorded live — do not refresh the anchor
  } else {
    events.push(record);
  }
  try {
    await env.KAHWA_STATE.put(storyEventsKey(page, date), JSON.stringify(events.slice(-STORY_EVENTS_MAX)), { expirationTtl: KV_TTL_SEEN_S });
    return true;
  } catch { return false; }
}

// Claim the event for 5 min before the LLM/post window (same shape
// as claimBreakingEvent, per page). Returns true when the event is
// claimed or was already claimed/recorded, false when the stored set
// could not be read (KV get failure or corrupt value — nothing is
// overwritten then) or when the KV write itself failed.
async function claimStoryEvent(env, page, date, title, hash, identity, nowMs = Date.now()) {
  const clean = String(title || "").trim();
  if (!clean) return true;
  let events;
  try {
    events = await readStoryEventsForWrite(env, page, date, nowMs);
  } catch {
    return false; // unreadable set — never overwrite it with one entry
  }
  if (storyEventMatches(identity, clean, events, nowMs)) return true; // already claimed/recorded
  events.push({ title: clean, hash: hash || null, identity: identity || null, claimed: true, until: nowMs + BREAKING_EVENT_CLAIM_TTL_MS, at: new Date(nowMs).toISOString() });
  try {
    await env.KAHWA_STATE.put(storyEventsKey(page, date), JSON.stringify(events.slice(-STORY_EVENTS_MAX)), { expirationTtl: KV_TTL_SEEN_S });
    return true;
  } catch { return false; }
}
// UTC hour -> 6-hour block (0: 00-06, 1: 06-12, 2: 12-18, 3: 18-24).
function breakingBlockOf(hourUtc) { return Math.floor(hourUtc / BREAKING_BLOCK_HOURS); }

// Sports content rule (goalbot rule): only Israel + UAE banned.
const SPORTS_BANNED_NAMES = ["uae", "الإمارات", "الامارات", "israel", "إسرائيل", "اسرائيل"];
const SPORTS_BANNED_CURRENCIES = ["ILS", "AED"];
const SPORTS_BANNED = [...SPORTS_BANNED_NAMES, ...SPORTS_BANNED_CURRENCIES, ...GORE_WORDS];
// w60-F01 (round-3 w11, 2 Dec 2026): the old check was a raw substring
// test, so "ILS" fired inside "fails"/"details"/"trails" and "AED" inside
// "Maeda", silently dropping legitimate English breaking stories. Match
// on whole TOKENS instead: a term must start a token (a longer token
// starting with a term still bans — "Israeli", "الإماراتي", "الإسرائيلي"
// are genuine mentions). Arabic clitic prefixes are stripped first so
// no existing true positive is lost: و/ف/ب/ل/ك + term ("وإسرائيل",
// "للإمارات", "بالإمارات") and the definite article ("الذبح" for the
// gore word "ذبح"; the article's alif is elided after ل, so "للإمارات"
// is recovered by re-attaching "ال" to stripped forms, see below).
// so \bالإمارات\b does NOT match " الإمارات " and DOES match inside
// "xالإمارات" (Q-004 APPLY2). Tokenising on [^\p{L}\p{N}] with the u
// flag is the Unicode-aware boundary.
const SPORTS_BANNED_SINGLE = SPORTS_BANNED.filter((w) => !w.includes(" ")).map((w) => w.toLowerCase());
const SPORTS_BANNED_MULTI = SPORTS_BANNED.filter((w) => w.includes(" ")).map((w) => w.toLowerCase().split(" "));
const SPORTS_BANNED_CLITICS = new Set(["و", "ف", "ب", "ل", "ك"]);
function bannedTokenForms(token) {
  const forms = [token];
  let cur = token;
  for (;;) {
    if (cur.length > 2 && cur.startsWith("ال")) { cur = cur.slice(2); forms.push(cur); continue; }
    if (cur.length > 1 && SPORTS_BANNED_CLITICS.has(cur[0])) { cur = cur.slice(1); forms.push(cur); continue; }
    break;
  }
  // The article's alif is elided after ل ("للإمارات" = ل + الإمارات
  // written with two lams): stripping leaves "إمارات", so also try
  // each form with "ال" re-attached — that recovers the term.
  for (const f of [...forms]) forms.push("ال" + f);
  return forms;
}
function containsBannedSports(text) {
  const tokens = String(text || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const forms = tokens.map(bannedTokenForms);
  if (SPORTS_BANNED_SINGLE.some((w) => forms.some((fs) => fs.some((f) => f.startsWith(w))))) return true;
  return SPORTS_BANNED_MULTI.some((words) => {
    for (let i = 0; i + words.length <= tokens.length; i++) {
      if (words.every((w, j) => forms[i + j].some((f) => f.startsWith(w)))) return true;
    }
    return false;
  });
}
// Kahwa sports voice (v2): the robot does NOT summarize the source —
// it REWRITES the story in Kahwa's own words with its own angle and
// added context. Facebook "Limited Originality of Content" (owner
// 19 Nov, FATEFUL): a post that copies the source's wording risks
// the page's monetization. The prompt enforces transformation, not
// rephrasing; the worker enforces it again at runtime (isTransformed).
const LLM_SYSTEM_PROMPT_SPORTS =
  "أنت محرر رياضي في قناة «قهوة سبور». أعد كتابة الخبر التالي بأسلوب القناة الخاص، لا بأسلوب المصدر. " +
  "القواعد: (1) نفس الحقائق والأرقام والأسماء، لكن بكلماتك أنت تماماً — لا تنسخ أي جملة أو عبارة من العنوان أو الوصف، ولا حتى ترتيب الجمل. " +
  "(2) أضف جملة سياق واحدة: ماذا يعني الخبر (للصدارة، للفريق، للاعب) أو ما الخطوة التالية (المباراة المقبلة، الموعد، القرار المنتظر). " +
  "(3) ابدأ بالخبر نفسه (من + ماذا)، لغة عربية فصحى بسيطة ومباشرة، بلا رأي وبلا مبالغة وبلا أسئلة وبلا دعوات وبلا روابط. " +
  "(4) «رسمي» فقط إذا كان الخبر مؤكداً رسمياً. (5) من جملتين إلى ثلاث جمل قصيرة، 120–450 حرفاً. " +
  "(6) التاريخ: تاريخ المباراة هو التاريخ المذكور في نص الخبر نفسه — وليس تاريخ نشر الخبر. إذا لم يذكر النص تاريخ المباراة صراحةً، فلا تذكر أي تاريخ. " +
  "(7) الأهداف: لا تنسب للاعب أكثر من هدف إلا إذا ذكر النص صراحةً عدد أهدافه — الهدف الواحد مع تمريرة حاسمة ليس هدفين، والثنائية تعني هدفين للاعب نفسه. " +
  "(8) الاستعادة: إذا كان الخبر عن لقب أو بطولة استُعيدت، اكتب «تستعيد» أو «أُعيد اللقب إلى» — ولا تكتب أبداً «تُعيد» أو «يعيد» أو «أعاد» أو «أعادت» عن الطرف الذي استعاد اللقب. واذكر من سحب اللقب ومتى ومن أعاده ومتى، فقط إن ذكرها النص حرفياً. " +
  "(9) الزمن: لا تكتب عن مباراة أو نهائي بصيغة المستقبل (ستقام، المقبلة، قبل المباراة، لضمان سير) إذا كان النص نفسه يذكر أن المباراة انتهت أو يذكر نتيجتها. " +
  // 2026-11-25 (morning audit): (10) المنتخب الوطني والمنافسة
  // النسائية، (11) التعادل السلبي، (12) توقيت الواقعة — the
  // breaking path now gates these (checkBreakingText); the prompt is
  // the first-try help.
  "(10) المنتخب الوطني: إذا كان الخبر عن منتخب وطني فاذكر اسم بلده صراحةً (مثل «المنتخب السنغالي»)، ولا تكتب «المنتخب الوطني» وحده إلا إذا كان الخبر عن المنتخب الجزائري. وإذا كان الخبر عن منافسة نسائية فاذكر «للسيدات» صراحةً. " +
  "(11) التعادل السلبي: لا تخلط لقطة قديمة من مباراة (مثل التعادل السلبي بعد 75 دقيقة) مع هدف أحدث في نفس المباراة — إذا ذُكر هدف في المباراة فلا تكتب أن التعادل السلبي سيطر عليها. " +
  "(12) توقيت الواقعة: لا تنسب واقعة إلى ما قبل المباراة النهائية إلا إذا ذكر النص صراحةً أنها وقعت قبلها؛ وإذا ذكر النص تاريخ الواقعة فاذكره كما هو. " +
  // 2026-11-25 (Sports posts 122114317233518080 + 122114354751518080):
  // (13) bare month + technical terms — the breaking path gates the
  // term (checkBreakingText); the prompt is the first-try help.
  "(13) الزمن والمصطلحات: إذا ذكرت شهراً بلا يوم فليكن شهر النشر الحالي أو الشهر الذي قبله فقط؛ ولا تكتب «نصف طائرة» إلا إذا ذكر النص صراحةً أنها نصف طائرة (half-volley) — والتسديدة الطائرة الكاملة هي «تسديدة طائرة». " +
  // 2026-11-28 (Sports post 122115253719518080, Al Ahly youth girls):
  // (14) youth-team age label — the breaking path gates it
  // (checkBreakingText); the prompt is the first-try help.
  "(14) فريق الشباب/الناشئين: إذا ذكر النص «مواليد YYYY» أو «الناشئين/الناشئات» أو «تحت N سنة» فاحفظ العبارة حرفياً (مثل «فريق الناشئات مواليد 2010») ولا تستبدلها بـ«للسيدات» أو بـ«نسخة عام YYYY»؛ فريق الشباب ليس الفريق الأول ولا فريق السيدات. " +
  "لا عنوان ولا مقدمة ولا روابط. اكتب نص المنشور كاملاً — سيُنشر كما كتبته، دون عنوان المصدر. " +
  "لا تذكر إسرائيل أو الإمارات، ولا أي عملة من هذه: ILS AED.";

// Google News RSS titles append " - <source>"; strip a trailing suffix
// that matches the source name (the title feeds scoring + the LLM prompt,
// never the post — breaking posts carry no source-credit line).
// that matches the source name. Only strips an exact match.
function cleanBreakingTitle(title, sourceName) {
  const t = String(title || "").trim();
  const s = String(sourceName || "").trim();
  if (!t || !s) return t;
  const suffix = " - " + s;
  if (t.toLowerCase().endsWith(suffix.toLowerCase())) return t.slice(0, t.length - suffix.length).trim();
  return t;
}

function breakingAgeMin(item, nowMs) {
  const raw = String(item.pubDate || "").trim();
  if (!raw) return Infinity;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return Infinity;
  // 2026-11-26 (radical freshness fix, audit A H6): a future-dated
  // item (feed clock skew / bad date) had a NEGATIVE age, passed the
  // `age > 30` filter, and sorted FIRST — winning the breaking pick
  // over every real item. Future dates are unverifiable: Infinity.
  if (ms > nowMs) return Infinity;
  return (nowMs - ms) / 60000;
}

// ------------------------------------------------------------------
// IMPORTANCE (owner 19 Nov: NOT any news — only IMPORTANT news).
// Mirrors the wire services' urgency ladder: FLASH (rare, utmost) >
// URGENT (breaking, significant) > ALERT (front-page worthy) > routine.
// Score 0-100; an item reaches the LLM only at BREAKING_MIN_SCORE (50).
// Dimensions: official confirmation, competition tier, stakes, event
// type, names (big clubs / national teams), federation announcements,
// rumour / friendly / FPL / opinion penalties. Reasons are logged.
// ------------------------------------------------------------------
const BREAKING_MIN_SCORE = 50;
const BREAKING_BIG_CLUBS = ["ريال مدريد", "برشلونة", "ليفربول", "مانشستر سيتي", "مانشستر يونايتد", "أرسنال", "تشيلسي", "بايرن", "باريس سان جيرمان", "يوفنتوس", "إنتر", "ميلان", "الأهلي", "الزمالك", "real madrid", "barcelona", "liverpool", "manchester city", "manchester united", "arsenal", "chelsea", "bayern", "psg", "juventus", "inter", "milan"];
// 2026-11-20: added the 4 missing Nations League QF teams — a
// Germany-Belgium or Netherlands-Norway title earned no national-team
// points before this (the 20 Nov draw finalists were half uncovered).
const BREAKING_NATIONAL_TEAMS = ["المغرب", "الجزائر", "مصر", "تونس", "السنغال", "نيجيريا", "إسبانيا", "فرنسا", "إنجلترا", "البرازيل", "الأرجنتين", "البرتغال", "هولندا", "بلجيكا", "ألمانيا", "النرويج", "morocco", "algeria", "egypt", "spain", "france", "england", "brazil", "argentina", "portugal", "netherlands", "belgium", "germany", "norway"];
function scoreBreakingItem(it) {
  // Two texts: the TITLE is what the story IS — competition, stakes
  // and names are scored on the title only. A description that merely
  // mentions the World Cup in passing must not inflate the score
  // (Guardian live Q&A false positive, 19 Nov: "Will Pochettino fix
  // Manchester United?" scored 55 on world-cup + ucl from its
  // description). The DESCRIPTION carries the event facts (official,
  // transfer, injury...). A title that is a QUESTION is a Q&A or a
  // preview, never breaking news.
  const title = (it.title || "")
    // Google News appends " - <outlet>" to titles; an outlet named after
    // a country ("France 24") would false-match the national-team list
    // (FIFA candidacies, 19 Nov: +10 from "France 24"). Strip a trailing
    // Latin outlet name before scoring. Arabic " - " segments are kept.
    .replace(/\s+-\s+[A-Za-z0-9][A-Za-z0-9 .&']{0,30}$/, "").toLowerCase();
  const t = title + " " + (it.description || "").toLowerCase();
  const hasTitle = (...terms) => terms.some((w) => title.includes(w.toLowerCase()));
  const has = (...terms) => terms.some((w) => t.includes(w.toLowerCase()));
  let score = 0; const reasons = [];
  const add = (n, why) => { score += n; reasons.push(why); };
  // Arabic verb forms matter: يعلن (announces) ≠ أعلن (announced) as a
  // substring — both forms (and the present tense of the other verbs)
  // must be listed, or real announcements score 0 on "official".
  // "official" is a WHOLE WORD here: the substring matched "officials"
  // (match referees) — a Leeds 4-1 Chelsea match report scored +30
  // on it (official+big-club=40, 21 Nov) and a BBC handball-opinion
  // piece did too. "officially" still counts. "يكشف" (reveals) is NOT
  // an official confirmation — a Laporta interview scored 30 on it
  // (21 Nov) — removed from this list.
  const officialWord = /\bofficial(ly)?\b/i.test(t);
  // w61-F02 (round-3 w11, 2 Dec 2026): negated "official" earned +30.
  // "لم يعلن" contains "أعلن" and "غير رسمي" contains "رسمي" as plain
  // substrings, so a story whose whole point is that nothing was
  // announced scored as officially confirmed ("النادي لم يعلن بعد عن
  // قراره" scored 30; "مصدر غير رسمي" scored 30 before the leak
  // penalty). Blank the negation phrases out of the scored text
  // before testing the official terms, so a genuine confirmation
  // elsewhere in the same item still counts. Only the +30 rule uses
  // the blanked text; the rumour guard below still reads the raw
  // text (pre-existing behaviour, untouched). "ما أعلن" is deliberately
  // NOT in the list: "ما أعلنه النادي" ("what the club announced") is
  // a genuine confirmation, not a negation.
  const NEGATED_OFFICIAL = ["غير الرسمية", "غير الرسمي", "غير رسمياً", "غير رسميا", "غير رسمية", "غير رسمي", "لم يعلن", "لم تعلن", "لن يعلن", "لن تعلن", "لا يعلن", "لا تعلن"];
  let tOfficial = t;
  for (const neg of NEGATED_OFFICIAL) tOfficial = tOfficial.split(neg).join(" ");
  const officialConfirmed = /\bofficial(ly)?\b/i.test(tOfficial) || ["رسمي", "رسمياً", "رسميا", "confirms", "announces", "أعلن", "يعلن", "تعلن", "أعلنت"].some((w) => tOfficial.includes(w.toLowerCase()));
  if (officialConfirmed) add(30, "official");
  if (hasTitle("كأس أمم إفريقيا", "afcon", "أمم إفريقيا")) add(25, "afcon");
  if (hasTitle("كأس العالم", "world cup")) add(25, "world-cup");
  if (hasTitle("دوري أبطال أوروبا", "champions league", "ucl")) add(20, "ucl");
  if (hasTitle("دوري أبطال إفريقيا")) add(15, "caf-cl");
  if (hasTitle("الدوري الإنجليزي", "الدوري الإسباني", "الدوري الإيطالي", "الدوري الألماني", "الدوري الفرنسي", "الدوري السعودي", "premier league", "la liga", "serie a", "bundesliga", "ligue 1")) add(10, "top-league");
  if (hasTitle("الدوري الأوروبي", "europa league")) add(10, "uel");
  if (hasTitle("كأس الملك", "كأس إسبانيا", "كأس إنجلترا", "fa cup", "كأس فرنسا")) add(5, "cup");
  // "نهائي" is a substring of "ربع النهائي"/"نصف النهائي" and "final"
  // of "quarter-final"/"semi-final" — the knockout rule covers those;
  // the final rule must not double-count them (Egypt amputee QF, 19 Nov).
  // Both article forms count: "ربع النهائي" and "ربع نهائي".
  if ((hasTitle("نهائي") && !hasTitle("ربع النهائي", "ربع نهائي", "نصف النهائي", "نصف نهائي")) || (hasTitle("final") && !hasTitle("quarter-final", "semi-final"))) add(15, "final");
  if (hasTitle("نصف النهائي", "نصف نهائي", "ربع النهائي", "ربع نهائي", "semi-final", "quarter-final")) add(10, "knockout");
  if (hasTitle("حسم اللقب", "الصدارة", "title race", "لقب الدوري")) add(10, "title-race");
  // w61-F01 (round-3 w11, 2 Dec 2026): "draw" as a plain substring also
  // matches "withdraw(s)/withdrawal/withdrawn", so a withdrawal headline
  // earned phantom +10 "draw" and +40 "major-draw" (+50 alone crosses
  // BREAKING_MIN_SCORE). "draw" is Latin, so an ASCII word boundary is
  // sound here (unlike the Arabic terms, where \b is ASCII-only and
  // wrong — see w60-F01): \bdraw(s|n)?\b matches draw/draws/drawn but
  // not withdraw*. "drawn" KEEPS its points — "Teams drawn for Champions
  // League quarter-final" IS a genuine draw story (Opus step-4 ruling).
  // The Arabic "قرعة" stays a substring match ("القرعة" is the same
  // word with the article). Values (+10/+40) and the threshold are
  // untouched. Known edge: "redraw" no longer counts as a draw word.
  const hasDrawWord = () => hasTitle("قرعة") || /\bdraw(s|n)?\b/.test(title);
  if (hasDrawWord()) add(10, "draw");
  // Major-draw rule (fix 2026-11-20, Nations League QF draw missed):
  // a draw-results item scores ~10-20 without it (beIN's real results
  // item scored 10 — "knockout" only; a team-named draw title scores 20),
  // so no draw ever reaches the 50 threshold. A major draw is a draw /
  // knockout-stage item for a top competition, NOT a preview: preview
  // markers exclude it, and the question penalty already kills Q&As.
  // Live blogs are the same class: a rolling "live updates" page is not
  // a results item (the Guardian live blog scored 50 on the first draft
  // of this rule — verified by direct re-run, 20 Nov — so
  // live markers are excluded here too).
  if ((hasDrawWord() || hasTitle("ربع النهائي", "ربع نهائي", "نصف النهائي", "نصف نهائي", "quarter-final", "semi-final"))
    && hasTitle("دوري الأمم", "nations league", "كأس الأمم", "afcon", "كأس العالم", "world cup", "دوري أبطال أوروبا", "champions league", "ucl")
    && !hasTitle("موعد", "القنوات الناقلة", "قبل القرعة", "محتمل", "متوقع", "تعرف على", "كل ما تريد", "when is", "how to watch", "preview", "live", "live blog", "blog", "update", "updates", "مباشر", "تغطية مباشرة", "لحظة بلحظة", "مدونة", "لايف")) add(40, "major-draw");
  if (hasTitle("الكلاسيكو", "ديربي", "el clasico", "derby")) add(10, "clasico-derby");
  if (hasTitle("الهبوط", "الصعود", "relegation")) add(5, "relegation");
  // Bare "وقع" is a trap: it is a substring of "التوقعات" (expectations)
  // and of the idiom "وقع الاختيار" (the choice fell on...) — neither is
  // a signing. Use only the unambiguous signing forms: "وقّع" (signed),
  // "وقع عقد" (signed a contract), "وقع رسمياً" (signed officially).
  if (has("انتقل", "ينتقل", "انضم", "ينضم", "يوقع", "وقّع", "وقع عقد", "وقع رسمياً", "joins", "signs", "completes move")) add(20, "transfer-done");
  if (has("مدرب جديد", "أقال", "يقيل", "تعيين مدرب", "appointed", "sacked")) add(20, "manager");
  if (has("إصابة خطيرة", "إصابة قوية", "يغيب حتى نهاية الموسم", "season-ending", "strong injury", "جراحة", "surgery", "يغيب لأسابيع")) add(15, "serious-injury");
  if (has("إصابة", "أصيب", "injured", "يغيب عن")) add(5, "injury");
  if (has("عودة", "عاد", "returns", "يعود")) add(5, "return");
  // w62-F3 (round-4 w12, 2 Dec 2026): "record" as a plain substring also
  // matches "recorded", so a routine match report ("Real Madrid officially
  // recorded a win over Barcelona") earned phantom +15 "record" and cleared
  // 50 with official + big-club (live probe on main 88f3a654: 55). Latin
  // "record" must match as a whole word — \brecord(s)?\b keeps
  // record/records (and "record-breaking": the hyphen is a word boundary)
  // but not recorded/recording. Arabic "رقم قياسي" stays a substring match
  // (affixation requires it; \b is meaningless on Arabic script — same
  // split as the w61-F01 draw rule and the w46-F01 slotTermMatches rule).
  // Value (+15) and threshold untouched. The "inter" half of this brief is
  // NOT touched here: merged PR #315 (w61-F03, 34f1712e) already owns the
  // big-club line.
  const hasRecordWord = () => has("رقم قياسي") || /\brecord(s)?\b/.test(t);
  if (hasRecordWord()) add(15, "record");
  if (has("اعتزال", "retires")) add(15, "retirement");
  if (has("الكرة الذهبية", "ballon d'or", "جائزة")) add(15, "award");
  if (has("تصفيات", "qualifier")) add(10, "qualifiers");
  if (has("يستدعي", "استدعاء", "قائمة المنتخب")) add(10, "call-up");
  if (hasTitle("الكاف", "الاتحاد الإفريقي", "الفيفا", "fifa", "uefa", "caf")) add(10, "federation");
  if (hasTitle("انتخابات", "election", "رئاسة")) add(10, "election");
  if (hasTitle("شعار", "logo")) add(15, "identity-reveal");
  // Bare "inter" is a substring trap (w61-F03): it fired inside "winter" /
  // "international" / "interview". Latin club names match as whole words
  // via slotTermMatches (same rule as the slot scorer, w46-F01); Arabic
  // names keep substring matching (affixation requires it).
  if (BREAKING_BIG_CLUBS.some((c) => slotTermMatches(title, c))) add(10, "big-club");
  if (BREAKING_NATIONAL_TEAMS.some((c) => title.includes(c))) add(10, "national-team");
  // Penalties: rumour (unless officially confirmed), friendly, FPL, opinion.
  if (!officialWord && !has("رسمي", "رسمياً", "رسميا") && has("تقارير", "يقال", "مهتم", "reports", "interested", "monitoring", "يفكر", "قد يرحل", "could leave", "rumour", "شائعة")) { score -= 15; reasons.push("rumour"); }
  if (has("ودية", "friendly")) { score -= 10; reasons.push("friendly"); }
  if (has("فانتازي", "fpl", "fantasy")) { score -= 30; reasons.push("fpl"); }
  if (has("رأي", "تحليل", "opinion", "analysis")) { score -= 15; reasons.push("opinion"); }
  // A leak is the opposite of an official confirmation: "تسريب يكشف"
  // must not earn the official boost (Asian award leak, 19 Nov).
  if (has("تسريب", "leak")) { score -= 20; reasons.push("leak"); }
  // A question title is a Q&A / preview / interactive, never breaking news.
  // w62-F1 (round-3 w11, 2 Dec 2026): the Arabic question mark ؟ (U+061F)
  // is the question mark of the feed's primary language — the ASCII-only
  // check let Arabic question titles through (60, crosses the 50
  // threshold) while the identical ASCII-? title scored 30. One extra
  // includes() on the title; values (-30) and the threshold untouched.
  if (title.includes("?") || title.includes("؟") || title.includes("answering your questions") || title.includes("your questions") || title.includes("أسئلة") || title.includes("سؤال")) { score -= 30; reasons.push("qna"); }
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

// ------------------------------------------------------------------
// ORIGINALITY (owner 19 Nov, FATEFUL — Facebook "Limited Originality
// of Content"): a breaking post must be a MEANINGFUL TRANSFORMATION
// of the source — Kahwa's own words, own angle, added context —
// never near-verbatim. isTransformed rejects a draft that shares
// too much wording with the source (Jaccard >= 0.45 on content
// words, or any identical 8-word run). Cheap (a few dozen words);
// the harness proves it with a copied draft (test 10).
// ------------------------------------------------------------------
function normWords(s) {
  return String(s || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length >= 3);
}
function longestWordRun(a, b) {
  // Longest common contiguous word run, via the classic longest-common-
  // substring DP over word arrays (w62-F4). The old loop rebuilt every
  // b-window with a join(" ") for every k from min(n,m) down (cubic-ish:
  // 100v100 no-overlap ~75-190 ms of Worker CPU on the breaking path,
  // exactly when draft and source share nothing, i.e. the common passing
  // case). Same result for every input — a run of k words is common iff
  // the DP reaches k — at O(n*m) cheap word comparisons (150v150: tens
  // of thousands, sub-ms) and O(m) space. Words come from normWords, so
  // no word contains whitespace and element equality is exactly the old
  // joined-window equality.
  let best = 0;
  let prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) best = cur[j];
      }
    }
    prev = cur;
  }
  return best;
}
function isTransformed(draft, sourceText) {
  const d = normWords(draft), s = normWords(sourceText);
  const dSet = new Set(d), sSet = new Set(s);
  let inter = 0;
  for (const w of dSet) if (sSet.has(w)) inter++;
  const union = new Set([...dSet, ...sSet]).size;
  const jaccard = union ? inter / union : 0;
  const maxRun = longestWordRun(d, s);
  return { ok: jaccard < 0.45 && maxRun < 8, jaccard: Math.round(jaccard * 1000) / 1000, maxRun };
}

// Breaking posts carry NO source title as a headline and NO source-credit
// line: the LLM rewrite IS the whole post (originality rule — a fact
// belongs to no outlet). A "المصدر:" line is reserved for exclusive posts
// only (owner rule, 19 Nov 2026); the robot has no exclusive path yet, so
// no breaking post carries one today. sourceName stays in the signature
// for that future exclusive path.
function buildBreakingMessage(category, body, sourceName) {
  const meta = CATEGORY_META[category];
  let msg = `${meta.emoji} ${body}\n\n${meta.hashtag}`;
  if (msg.length > MAX_POST_CHARS) {
    const over = msg.length - MAX_POST_CHARS;
    const cutBody = body.slice(0, Math.max(0, body.length - over - 1)).trimEnd() + "…";
    msg = `${meta.emoji} ${cutBody}\n\n${meta.hashtag}`;
  }
  return msg;
}

// FotMob league news timeline (JSON, no key). Item shape mapped to the
// RSS item shape pickBreakingItem expects. link = the FotMob news page.
async function fetchFotMobNews(league) {
  const url = `https://www.fotmob.com/api/data/tlnews?id=${league.id}&type=league&startIndex=0`;
  // FotMob API: same x-mas-signed fetch as fmFetchJson (via fotmobFetch),
  // keeping this caller's own User-Agent / Accept (not FMUA).
  let text = null;
  try {
    const res = await fotmobFetch(url, { headers: { "User-Agent": "KahwaWorker/1.0 (text-only backup)", Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, application/json;q=0.9" } }, fetchWithTimeout);
    if (res && res.ok && res.body) text = await readCappedText(res, MAX_FEED_BYTES);
  } catch { text = null; }
  if (!text) return [];
  try {
    const j = JSON.parse(text);
    return (j.data || []).slice(0, MAX_ITEMS_PER_FEED).map((n) => {
      const item = {
        title: cleanText(n.title || ""),
        link: "https://www.fotmob.com" + ((n.page && n.page.url) || ""),
        guid: n.id || n.title || "",
        description: cleanText(n.lead || ""),
        pubDate: n.gmtTime || "",
        sourceName: "FotMob",
      };
      if (n.imageUrl) item.image = n.imageUrl;
      return item;
    }).filter((it) => it.title);
  } catch {
    return [];
  }
}

// ------------------------------------------------------------------
// FotMob scorer cross-check (2026-11-24, morning-audit follow-up).
// The live Vinberg case (post 122113745997518080, 23 Nov 2026):
// "ماتيلدا فينبرج سجلت هدفين" — she scored ONCE (74') and assisted
// Jess Naz (79'); the other Spurs goal was Tandberg (40'). The SOURCE
// itself said "scored twice", so no prompt rule could catch it. This
// check verifies scorer-count claims in a breaking draft against
// FotMob match data BEFORE the post goes out.
// Rules: (1) runs ONLY on the breaking path and ONLY when the draft
// carries a scorer-count claim (N>=2) — non-scorer posts cost zero
// fetches; (2) finished matches only — a live match is confirm-only
// (fail-open); (3) a claim FotMob contradicts is corrected from
// FotMob data when a safe count replacement exists, else the sentence
// is dropped — NEVER invent, NEVER post an unverified count; (4) a
// FotMob FETCH failure fails open to the old prompt-rule behaviour
// (post as-is, guard-log line) — publishing never stops on it;
// (5) FotMob reachable but NO match for the teams -> the claims are
// dropped (unverifiable), the rest of the post goes out.
// Cost: at most 2 day-bundle fetches (parallel, per-invocation
// cached) + 1 matchDetails fetch, only when a claim exists.
// ------------------------------------------------------------------
const FMUA = { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", "accept": "application/json" } };

// ------------------------------------------------------------------
// FotMob x-mas header (2026-12-03, FotMob 401 fix).
// FotMob /api/data/* returns 401 (x-mas-rejected: missing, 0 bytes) to
// any request without an `x-mas` header. The header is computed per
// request — a static header object CANNOT carry it (code = now):
//   body = {"url": <RELATIVE path+query>, "code": <epoch ms>,
//           "foo": <client version>, "buildTime": <build ms, string>}
//   signature = UPPERCASE_HEX(MD5(JSON.stringify(body) + SALT))
//   x-mas = base64(UTF-8(JSON.stringify({"body": body, "signature": signature})))
// JSON with no spaces, keys in order url, code, foo, buildTime (body),
// body, signature (outer). The server binds the signature to the URL
// (a body naming another date gets 401 url-mismatch), so the wrapper
// always signs the exact relative path+query being requested.
// Recovered from FotMob's own shipped _app chunk (module 45535);
// proven live 3 Dec 2026 (day feed + matchDetails return 200 with it).
// WebCrypto has NO MD5, so a compact pure-JS MD5 is shipped inline;
// `btoa` is available in Workers.
// The three constants are PUBLIC values from FotMob's shipped JS —
// they ROT on FotMob's next redeploy. On 401 build-too-old /
// bad-signature the wrapper re-derives them from the live _app chunk
// (homepage -> _app-*.js -> regex) and retries once, mirroring the
// site's own page-reload behaviour. On 401 code-expired it retries
// once with the clock skew from the response Date header, adopted
// only when the drift vs the current skew exceeds 1 h (also mirroring
// the site's own client). Any other 401 gets no retry.
// ------------------------------------------------------------------
const FOTMOB_XMAS_FOO_DEFAULT = "production:2e6209295465638759b4e7bdbf103653b78d919c";
const FOTMOB_XMAS_BUILD_TIME_DEFAULT = "1796219728594";
const FOTMOB_XMAS_SALT_DEFAULT = "7904890c1fc8d1be61e1f96b5de3c1c1516c8195448754e907086f5d4b5e10f4";
let fotmobXmasConsts = { foo: FOTMOB_XMAS_FOO_DEFAULT, buildTime: FOTMOB_XMAS_BUILD_TIME_DEFAULT, salt: FOTMOB_XMAS_SALT_DEFAULT };
let fotmobXmasSkewMs = 0; // server-client clock-skew offset (ms), normally 0
function fotmobXmasConstsNow() { return { ...fotmobXmasConsts }; }
// Test-only reset: restore the shipped constants and zero skew.
function fotmobResetXmasState() {
  fotmobXmasConsts = { foo: FOTMOB_XMAS_FOO_DEFAULT, buildTime: FOTMOB_XMAS_BUILD_TIME_DEFAULT, salt: FOTMOB_XMAS_SALT_DEFAULT };
  fotmobXmasSkewMs = 0;
}
// Pure-JS MD5 (RFC 1321), lowercase hex. Input is UTF-8 encoded, so
// non-ASCII URLs hash exactly like the site's TextEncoder-based code.
function fotmobMd5Hex(input) {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, bitLen >>> 0, true);
  dv.setUint32(padded.length - 4, Math.floor(bitLen / 0x100000000), true);
  const K = [
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
  ];
  const S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const rotl = (x, c) => (x << c) | (x >>> (32 - c));
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let off = 0; off < padded.length; off += 64) {
    const M = new Array(16);
    for (let i = 0; i < 16; i++) M[i] = dv.getUint32(off + i * 4, true);
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f, g;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const tmp = d; d = c; c = b;
      b = (b + rotl((a + f + K[i] + M[g]) | 0, S[i])) | 0;
      a = tmp;
    }
    a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
  }
  const wordHex = (n) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]
    .map((x) => x.toString(16).padStart(2, "0")).join("");
  return wordHex(a0) + wordHex(b0) + wordHex(c0) + wordHex(d0);
}
// Relative path+query of a FotMob URL — the exact string the signature
// is bound to. Absolute fotmob.com URLs are reduced to path+query;
// already-relative strings pass through unchanged.
function fotmobRelUrl(url) {
  try {
    const u = new URL(url);
    if (u.hostname === "www.fotmob.com") return u.pathname + u.search;
    return url;
  } catch {
    return url;
  }
}
// Build one x-mas header value for a relative URL. nowMs is injectable
// for tests (defaults to Date.now()); the live clock-skew offset applies.
function fotmobXmas(relUrl, nowMs = Date.now()) {
  const body = { url: relUrl, code: nowMs + fotmobXmasSkewMs, foo: fotmobXmasConsts.foo, buildTime: fotmobXmasConsts.buildTime };
  const sig = fotmobMd5Hex(JSON.stringify(body) + fotmobXmasConsts.salt).toUpperCase();
  const payload = JSON.stringify({ body, signature: sig });
  return btoa(Array.from(new TextEncoder().encode(payload), (c) => String.fromCharCode(c)).join(""));
}
// Re-derive foo / buildTime / SALT from the live _app chunk:
// homepage -> _app-*.js URL -> fetch it -> regex the three constants
// (each occurs exactly once in the bundle; verified against the
// 3 Dec 2026 saved bundle). Returns the new constants, or null when
// any step fails (callers then keep the old constants, no retry).
async function fotmobRederiveConstants(fetchFn = fetch) {
  try {
    const home = await fetchFn("https://www.fotmob.com/", { headers: { "user-agent": FMUA.headers["user-agent"], "accept": "text/html" } });
    if (!home || !home.ok) return null;
    const html = await home.text();
    const m = html.match(/src="(https:[^"]*_app-[0-9a-f]+\.js)"/) || html.match(/(https:\/\/static\.fotmob\.com\/[^"'\s]*_app-[0-9a-f]+\.js)/);
    if (!m) return null;
    const appRes = await fetchFn(m[1], { headers: { "user-agent": FMUA.headers["user-agent"] } });
    if (!appRes || !appRes.ok) return null;
    const js = await appRes.text();
    const foo = js.match(/foo:"(production:[0-9a-f]+)"/)?.[1];
    const buildTime = js.match(/buildTime:"([0-9]+)"/)?.[1];
    const salt = js.match(/\$\{JSON\.stringify\(n\)\}([0-9a-f]{64})/)?.[1];
    if (!foo || !buildTime || !salt) return null;
    fotmobXmasConsts = { foo, buildTime, salt };
    return { ...fotmobXmasConsts };
  } catch {
    return null;
  }
}
// FotMob fetch wrapper — EVERY FotMob /api/data/* fetch goes through
// here. Adds a freshly computed x-mas header per request (code = now)
// on top of the caller's headers (UA / Accept untouched), then retries
// ONCE on the two recoverable 401s, mirroring FotMob's own client:
//  - code-expired: adopt the response Date-header skew only when the
//    drift vs the current skew exceeds 1 h, then retry once. (When the
//    drift is <= 1 h the client does NOT retry — the retry would carry
//    the same header — so neither do we.)
//  - build-too-old / bad-signature: re-derive the constants from the
//    live _app chunk, then retry once (only when re-derivation worked).
// Any other 401 (missing / malformed / url-mismatch) gets no retry.
// fetchFn defaults to global fetch; callers pass fetchWithTimeout for
// the standard 8 s timeout. Transport errors propagate to the caller.
async function fotmobFetch(url, init = {}, fetchFn = fetch) {
  const rel = fotmobRelUrl(url);
  const headersFor = () => ({ ...(init.headers || {}), "x-mas": fotmobXmas(rel) });
  let res = await fetchFn(url, { ...init, headers: headersFor() });
  if (res && res.status === 401) {
    const reason = res.headers?.get?.("x-mas-rejected");
    if (reason === "code-expired") {
      const serverMs = Date.parse(res.headers?.get?.("date") || "");
      const skew = Number.isNaN(serverMs) ? null : serverMs - Date.now();
      if (skew !== null && Math.abs(skew - fotmobXmasSkewMs) > 3600000) {
        fotmobXmasSkewMs = skew;
        res = await fetchFn(url, { ...init, headers: headersFor() });
      }
    } else if (reason === "build-too-old" || reason === "bad-signature") {
      if (await fotmobRederiveConstants(fetchFn)) {
        res = await fetchFn(url, { ...init, headers: headersFor() });
      }
    }
  }
  return res;
}

// --- FotMob fetch layer (per-invocation cache; never from this VM) ---
async function fmFetchJson(url) {
  try {
    const r = await fotmobFetch(url, FMUA, fetchWithTimeout);
    if (!r || !r.ok) return null;
    return await r.json();
  } catch { return null; }
}
async function fmDayBundle(env, ymd) {
  if (!env) return null;
  if (!env.__fmBundle) env.__fmBundle = new Map();
  if (env.__fmBundle.has(ymd)) return env.__fmBundle.get(ymd);
  const j = await fmFetchJson(`https://www.fotmob.com/api/data/matches?date=${ymd}`);
  env.__fmBundle.set(ymd, j);
  return j;
}
async function fmDetails(env, mid) {
  if (!env) return null;
  if (!env.__fmDetails) env.__fmDetails = new Map();
  if (env.__fmDetails.has(mid)) return env.__fmDetails.get(mid);
  const j = await fmFetchJson(`https://www.fotmob.com/api/data/matchDetails?matchId=${mid}`);
  env.__fmDetails.set(mid, j);
  return j;
}
function fmDateStr(d) { return d.toISOString().slice(0, 10).replace(/-/g, ""); }
function fmSearchDates(nowMs = Date.now()) {
  return [fmDateStr(new Date(nowMs)), fmDateStr(new Date(nowMs - 86400000))];
}

// --- FotMob team key (port of the goalbot's teamKey, simplified) ---
const FM_NM_DROP = new Set(["fc", "cf", "afc", "sfc", "sc", "ac", "as", "ssc", "cd", "ud", "club", "de", "del", "calcio", "football", "futbol", "foot", "the", "and", "fk", "sk", "bk", "ec", "se", "cr", "1907", "estac", "losc", "olympique"]); // 2026-11-26: "losc lille" / "olympique lyon" never prefix-match FotMob's "Lille" / "Lyon" — same class as fc/club
const FM_NM_W = new Set(["women", "woman", "w", "wfc", "femenino", "feminin", "feminine", "femminile", "frauen", "ladies", "fem"]);
const fmNmBase = (s) => String(s || "").replace(/ø/g, "o").replace(/Ø/g, "O").replace(/æ/g, "ae").replace(/Æ/g, "Ae").replace(/ß/g, "ss").replace(/[łŁ]/g, "l").replace(/[đĐ]/g, "d").replace(/ı/g, "i").replace(/œ/g, "oe").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function fmTeamKey(s) {
  const toks = fmNmBase(s).replace(/[-.]/g, " ").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean)
    .map((t) => (t === "st" || t === "ste" ? "saint" : t));
  const women = toks.some((t) => FM_NM_W.has(t));
  const body = toks.filter((t) => !FM_NM_DROP.has(t) && !FM_NM_W.has(t) && !/^u1[789]$|^u2[0123]$/.test(t)).join(" ");
  return { k: body.replace(/^1\.?\s+/, ""), women };
}
async function fmFindMatchEntry(env, homeLatin, awayLatin, dates) {
  // Same lookup as fmFindMatch, but returns the whole day-bundle
  // entry ({id, home:{name, score}, away:{name, score}, status})
  // so a caller can read the live/final score without a second fetch.
  // 2026-11-25: split out of fmFindMatch for the live-score gates.
  const hk = fmTeamKey(homeLatin), ak = fmTeamKey(awayLatin);
  if (!hk.k || !ak.k) return { entry: null, fetchFailed: false, entryDate: null };
  let fetchFailed = false;
  const bundles = await Promise.all(dates.map(async (d) => {
    const j = await fmDayBundle(env, d);
    if (!j) fetchFailed = true;
    return { d, j };
  }));
  const pref = (a, b) => a && b && (a === b || a.startsWith(b + " ") || b.startsWith(a + " "));
  const pool = [];
  for (const { d, j } of bundles) {
    if (!j) continue;
    for (const lg of (j.leagues || [])) for (const m of (lg.matches || [])) {
      const mh = fmTeamKey(m.home?.name || ""), ma = fmTeamKey(m.away?.name || "");
      if (mh.women !== hk.women || ma.women !== ak.women) continue;
      if ((mh.k === hk.k && ma.k === ak.k) || (mh.k === ak.k && ma.k === hk.k)) return { entry: m, fetchFailed: false, entryDate: d };
      if (mh.k && ma.k) pool.push({ id: m.id, mh, ma, entry: m, date: d });
    }
  }
  // Unique short-name prefix pass (goalbot pattern): the found match
  // must be the ONLY one whose team keys prefix-match both sides.
  const cands = pool.filter(({ mh, ma }) =>
    (pref(mh.k, hk.k) && pref(ma.k, ak.k)) || (pref(mh.k, ak.k) && pref(ma.k, hk.k)));
  if (cands.length === 1) return { entry: cands[0].entry, fetchFailed: false, entryDate: cands[0].date };
  return { entry: null, fetchFailed: cands.length === 0 ? fetchFailed : false, entryDate: null };
}
async function fmFindMatch(env, homeLatin, awayLatin, dates) {
  const r = await fmFindMatchEntry(env, homeLatin, awayLatin, dates);
  return { mid: r.entry ? r.entry.id : null, fetchFailed: r.fetchFailed };
}
// Half-time score from a matchDetails payload: goals with minute <= 45
// (a 45+2' goal carries time 45 + overloadTime, so it still counts as
// first half; second-half goals carry time >= 46). Returns null when
// the payload has no event list at all.
function fmHalfTimeScore(det) {
  const evs = det?.content?.matchFacts?.events?.events;
  if (!Array.isArray(evs)) return null;
  let home = 0, away = 0;
  for (const e of evs) {
    if (!e || e.type !== "Goal") continue;
    if (typeof e.time === "number" && e.time <= 45) { if (e.isHome) home++; else away++; }
  }
  return { home, away };
}
function fmScorerCounts(det) {
  const evs = (det?.content?.matchFacts?.events?.events || []).filter((x) => x && x.type === "Goal");
  const counts = new Map();
  const teamGoals = { home: 0, away: 0 };
  for (const e of evs) {
    teamGoals[e.isHome ? "home" : "away"]++;
    if (e.ownGoal === true || e.suffix === "OG") continue; // OG: credited to the TEAM, not the player's tally
    const nm = (e.player && e.player.name) || "";
    if (!nm) continue;
    counts.set(nm, (counts.get(nm) || 0) + 1);
  }
  return { counts, teamGoals };
}

// --- Arabic <-> Latin name skeleton matcher (conservative) ---
// Arabic: consonants only (ا أ إ آ ة ى ع ء dropped; word-initial ي/و kept);
// Latin: vowels dropped, ph->v, gh->g, th->t, dh->d, sh->sh, kh->kh,
// ch->sh, p/b->b, f/v->v, c->s before e/i/y else k, x->ks; g stays g
// (Egyptian ج for /g/ is the exception, not the rule — "Erling" must
// stay "rlng" like Arabic "إرلينغ"); y/w are vocalic except
// word-initially ("Harry" -> "hr" like "هاري", "Yamal" -> "yml").
// Both sides dedupe consecutive duplicate letters ("Mohammed"->"mhmd",
// "Messi"->"ms" like Arabic "ميسي"). A claim links only when EVERY
// Arabic token matches a Latin token in order; a failed link drops
// the claim, never confirms a wrong player.
const AR_SKEL_MAP = { "ب": "b", "ت": "t", "ث": "t", "ج": "j", "ح": "h", "خ": "kh", "د": "d", "ذ": "d", "ر": "r", "ز": "z", "س": "s", "ش": "sh", "ص": "s", "ض": "d", "ط": "t", "ظ": "z", "غ": "g", "ف": "v", "ق": "q", "ك": "k", "ل": "l", "م": "m", "ن": "n", "ه": "h", "و": "w", "ي": "y", "ؤ": "w", "ئ": "y" };
function dedupeConsonants(s) { return s.replace(/(.)\1+/g, "$1"); }
function arNameSkeleton(name) {
  const toks = String(name || "").replace(/[^\u0621-\u064A\u066E-\u06D3\s]/g, " ").split(/\s+/).filter(Boolean)
    .map((t) => (t.length > 3 && t.startsWith("ال") ? t.slice(2) : t));
  return toks.map((t) => {
    let out = "";
    [...t].forEach((ch, i) => {
      if (i > 0 && (ch === "ي" || ch === "و")) return; // vocalic, dropped
      const m = AR_SKEL_MAP[ch];
      if (m) out += m;
    });
    return dedupeConsonants(out);
  }).filter(Boolean);
}
function latinNameSkeleton(name) {
  // Fold the three ligatures/dotless-i normLatin leaves unfolded (NFKD has
  // no decomposition for them; fmNmBase already folds them the same way):
  // æ -> ae, œ -> oe, ı -> i. Without this the split below cuts the name
  // at those letters ("Lægreid" -> ["l","grd"]) and scorerNamesMatch fails.
  // normLatin already lowercases, so only the lowercase forms can occur.
  const toks = normLatin(name).replace(/æ/g, "ae").replace(/œ/g, "oe").replace(/ı/g, "i").split(/[^a-z0-9]+/).filter(Boolean)
    .filter((t) => t !== "al" && t !== "el");
  return toks.map((t) => {
    let out = "", i = 0;
    while (i < t.length) {
      const two = t.slice(i, i + 2);
      if (two === "ph") { out += "v"; i += 2; continue; }
      if (two === "gh") { out += "g"; i += 2; continue; }
      if (two === "th") { out += "t"; i += 2; continue; }
      if (two === "dh") { out += "d"; i += 2; continue; }
      if (two === "sh") { out += "sh"; i += 2; continue; }
      if (two === "kh") { out += "kh"; i += 2; continue; }
      if (two === "ch") { out += "sh"; i += 2; continue; }
      const ch = t[i];
      if ("aeiou".includes(ch)) { i++; continue; }
      // y/w are vocalic except word-initially (mirrors the Arabic
      // rule: "Harry" -> "hr" like "هاري", "Yamal" -> "yml").
      if ((ch === "y" || ch === "w") && i > 0) { i++; continue; }
      if (ch === "c") { out += (t[i + 1] === "e" || t[i + 1] === "i" || t[i + 1] === "y") ? "s" : "k"; i++; continue; }
      if (ch === "p" || ch === "b") { out += "b"; i++; continue; }
      if (ch === "f" || ch === "v") { out += "v"; i++; continue; }
      if (ch === "x") { out += "ks"; i++; continue; }
      out += ch; i++;
    }
    return dedupeConsonants(out);
  }).filter(Boolean);
}
function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
function skelTokenMatch(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  if (Math.min(a.length, b.length) >= 5 && levenshtein(a, b) <= 1) return true;
  if (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
  return false;
}
function scorerNamesMatch(arName, latinName) {
  const at = arNameSkeleton(arName), lt = latinNameSkeleton(latinName);
  if (!at.length || !lt.length) return false;
  let li = 0;
  for (const a of at) {
    let ok = false;
    while (li < lt.length) {
      if (skelTokenMatch(a, lt[li])) { ok = true; li++; break; }
      li++;
    }
    if (!ok) return false;
  }
  return true;
}

// --- Scorer-claim extraction (pure) ---
// Claim = a scorer-count assertion of N>=2 in one sentence: verb kind
// ("سجلت ماتيلدا فينبرج هدفين", "ماتيلدا سجلت هدفين") or noun kind
// ("ثنائية ماتيلدا فينبرج", "قادت فينبرج توتنهام بثنائية").
// N=1 ("سجل هدفا") is not a claim — nothing to overstate. Team names
// and generic words are NOT players: a team-level "brace" becomes a
// nameless claim, verified against the TEAM's goal total.
const AR_DIAC = "\\u064B-\\u0652\\u0670\\u0640";
function arLetterRe(ch) {
  if ("اأإآ".includes(ch)) return "[اأإآ]";
  if ("يى".includes(ch)) return "[يى]";
  if ("ةه".includes(ch)) return "[ةه]";
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function arWordRe(word) {
  return [...word].map((ch) => arLetterRe(ch) + `[${AR_DIAC}]*`).join("");
}
function countWordRe(word) {
  const parts = word.split(/\s+/).map((p) => `(?:ال)?${arWordRe(p)}`);
  return parts.join("\\s+");
}
const SCORER_VERBS = ["سجل", "سجلت", "أحرز", "أحرزت"];
const VERB_ALT = SCORER_VERBS.map(arWordRe).join("|");
const VERB_COUNTS = [
  { n: 2, re: countWordRe("هدفين") }, { n: 2, re: countWordRe("هدفان") },
  { n: 3, re: countWordRe("ثلاثة أهداف") }, { n: 4, re: countWordRe("أربعة أهداف") },
  { n: 5, re: countWordRe("خمسة أهداف") },
];
const NOUN_COUNTS = [
  { n: 2, re: `ب?${countWordRe("ثنائية")}` },
  { n: 3, re: `ب?${countWordRe("ثلاثية")}` }, { n: 3, re: `ب?${countWordRe("هاتريك")}` },
  { n: 4, re: `ب?${countWordRe("رباعية")}` }, { n: 4, re: `ب?${countWordRe("سوبر هاتريك")}` },
  { n: 5, re: `ب?${countWordRe("خماسية")}` },
];
const VERB_COUNT_WORD = { 1: "هدفًا", 2: "هدفين", 3: "ثلاثة أهداف", 4: "أربعة أهداف", 5: "خمسة أهداف" };
const NOUN_COUNT_WORD = { 1: "هدف", 2: "ثنائية", 3: "ثلاثية", 4: "رباعية", 5: "خماسية" };
// Verb patterns (A/B) accept EITHER count kind: "سجل هالاند هدفين"
// and "سجل هالاند هاتريك" are both natural Arabic.
const ALL_COUNTS = [
  ...VERB_COUNTS.map((c) => ({ ...c, kind: "verb" })),
  ...NOUN_COUNTS.map((c) => ({ ...c, kind: "noun" })),
];
const AR_LETTER = "[\\u0621-\\u064A\\u066E-\\u06D3]";
const AR_TOKEN_RE = AR_LETTER + "+";
const NAME_G = `(${AR_TOKEN_RE}(?:\\s+${AR_TOKEN_RE}){0,2})`;
// A name never starts with a leading verb ("قادت ماتيلدا…"): the
// negative lookahead forces patterns B/D to start the name at the
// player, not at the verb. The inner lookahead is a whole-word
// boundary, so a surname like "قادري" is NOT blocked.
const LEAD_VERBS = ["قاد", "قادت", "يقود", "تقود", "سجل", "سجلت", "أحرز", "أحرزت"];
const LEAD_NOT = `(?!${LEAD_VERBS.map(arWordRe).join("|")}(?!${AR_LETTER}))`;
// A match must start at a word boundary: without this the engine
// slides one character into "قادت" and captures "ادت ماتيلدا…".
const WORD_START = `(?<!${AR_LETTER})`;
const CLAIM_GENERIC_TITLES = ["النجم", "النجمة", "النجمه", "اللاعب", "اللاعبة", "اللاعبه", "القائد", "القائدة", "القائده", "الهداف", "الهدافة", "الهدافه", "المهاجم", "المهاجمة", "المهاجمه", "نجم", "نجمة", "نجمه"];
// cleanClaimName cuts a name at the first NAME_STOP token. "فاز"/"فازت"
// (w64-F1, round-3 w11, 2 Dec 2026, Pattern D guard only): pattern D
// used to take the verb "won" as a player name — "فاز ريال مدريد
// بثنائية نظيفة" became a scorer claim for a player literally named
// "فاز", and the dedup "prefer a claim WITH a player" upgraded the
// nameless team-brace claim to it, so crosscheckBreakingScorers dropped
// the true breaking draft (skip). With "فاز"/"فازت" stopped, the name
// cuts to empty (null) and the claim stays a nameless team brace. The
// dedup rule itself is NOT touched here (Opus step-4 split: bank only
// the dedup part if the true draft still gets discarded afterwards).
const NAME_STOP = new Set(["في", "على", "إلى", "الى", "من", "مع", "و", "بعد", "قبل", "خلال", "أمام", "امام", "ضد", "بين", "حين", "عند", "لدى", "فى", "الفوز", "فاز", "فازت", "المباراة", "اللقاء", "المواجهة", "الدوري", "الجولة", "البطولة", "الكأس", "الهدف", "هدف", "هدفا", "هدفين", "أهداف", "اهداف", "الشباك", "المرمى", "الدقيقة", "الموسم", "اليوم", "أمس", "غدا", "الليلة", "الليله", "نظيفة", "نظيفه", "نظيف", "رائعة", "رائعه", "رائع", "مذهلة", "مذهله", "مذهل", "جميلة", "جميله", "جميل", "كبيرة", "كبيره", "كبير", "تاريخية", "تاريخيه", "تاريخي", "مثالية", "مثاليه", "مثالي", "خارقة", "ساحقة", "مبهرة", "مبهره", "مبهر", "قاتلة", "قاتله", "قاتل", "يقود", "تقود", "قاد", "قادت", "يمنح", "تمنح", "يحسم", "تحسم", "يهدي", "تهدي", "يحقق", "تحقق", "يصنع", "تصنع", "يهز", "تهز", "يخطف", "تخطف", "يؤهل", "تؤهل", "يضع", "تضع", "يساهم", "تساهم"]);
function normArLoose(s) {
  return String(s || "").replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, " ").trim();
}
let _teamPhrasesAr = null;
function teamPhrasesAr() {
  if (!_teamPhrasesAr) {
    _teamPhrasesAr = new Set();
    for (const [phrase] of MATCH_TEAMS_AR) _teamPhrasesAr.add(normArLoose(phrase));
    for (const [, ar] of MATCH_TEAMS_EN) _teamPhrasesAr.add(normArLoose(ar));
  }
  return _teamPhrasesAr;
}
function isTeamPhrase(name) { return teamPhrasesAr().has(normArLoose(name)); }
function cleanClaimName(raw) {
  if (!raw) return null;
  let toks = String(raw).trim().split(/\s+/).filter(Boolean);
  const cut = [];
  for (const t of toks) { if (NAME_STOP.has(normArLoose(t))) break; cut.push(t); }
  toks = cut;
  while (toks.length > 1 && CLAIM_GENERIC_TITLES.includes(normArLoose(toks[0]))) toks.shift();
  while (toks.length > 2 && isTeamPhrase(toks.slice(0, 2).join(" "))) toks.splice(0, 2);
  while (toks.length > 1 && isTeamPhrase(toks[0])) toks.shift();
  while (toks.length > 2 && isTeamPhrase(toks.slice(-2).join(" "))) toks.splice(-2, 2);
  while (toks.length > 1 && isTeamPhrase(toks[toks.length - 1])) toks.pop();
  const name = toks.join(" ").trim();
  if (!name) return null;
  if (isTeamPhrase(name)) return null;
  return name;
}
function splitSentences(text) {
  const parts = String(text || "").match(/[^.!؟\n]+[.!؟\n]*/g) || [];
  return parts.map((p) => p.trim()).filter(Boolean);
}
function extractScorerClaims(text) {
  const sentences = splitSentences(text);
  const claims = [];
  const seenSpans = new Map();
  const add = (sentence, si, playerRaw, count, kind, m) => {
    const span = m.indices.groups.count;
    const key = `${si}:${span[0]}:${span[1]}`;
    const countWord = sentence.slice(span[0], span[1]);
    const player = cleanClaimName(playerRaw);
    const prev = seenSpans.get(key);
    if (prev !== undefined) {
      // Same count word matched by two patterns (e.g. noun-after
      // "بثنائية نظيفة" + noun-before "… بثنائية"): keep the claim
      // WITH a player name over a nameless one.
      if (claims[prev].player === null && player !== null) {
        claims[prev] = { ...claims[prev], player, kind, countWord, prefix: kind === "noun" && countWord.startsWith("ب") ? "ب" : "" };
      }
      return;
    }
    seenSpans.set(key, claims.length);
    claims.push({
      sentenceIdx: si,
      player,
      count, kind,
      countStart: span[0], countEnd: span[1],
      countWord,
      prefix: kind === "noun" && countWord.startsWith("ب") ? "ب" : "",
    });
  };
  sentences.forEach((sentence, si) => {
    // A: verb name count — "سجلت ماتيلدا فينبرج هدفين" / "سجل هالاند هاتريك"
    for (const c of ALL_COUNTS) {
      const re = new RegExp(`${WORD_START}(?:${VERB_ALT})\\s+${NAME_G}\\s+(?<count>${c.re})`, "gdu");
      for (const m of sentence.matchAll(re)) add(sentence, si, m[1], c.n, c.kind, m);
    }
    // B: name verb count — "ماتيلدا فينبرج سجلت هدفين" / "هالاند سجل هاتريك"
    for (const c of ALL_COUNTS) {
      const re = new RegExp(`${WORD_START}${LEAD_NOT}${NAME_G}\\s+(?:${VERB_ALT})\\s+(?<count>${c.re})`, "gdu");
      for (const m of sentence.matchAll(re)) add(sentence, si, m[1], c.n, c.kind, m);
    }
    // C: count name — "ثنائية ماتيلدا فينبرج" / "بثنائية فينبرج"
    for (const c of NOUN_COUNTS) {
      const re = new RegExp(`${WORD_START}(?<count>${c.re})\\s+${NAME_G}`, "gdu");
      for (const m of sentence.matchAll(re)) add(sentence, si, m[2], c.n, "noun", m);
    }
    // D: name ... count — "قادت فينبرج توتنهام بثنائية"
    for (const c of NOUN_COUNTS) {
      const re = new RegExp(`${WORD_START}${LEAD_NOT}${NAME_G}\\s+(?:${AR_TOKEN_RE}\\s+){0,2}(?<count>${c.re})`, "gdu");
      for (const m of sentence.matchAll(re)) add(sentence, si, m[1], c.n, "noun", m);
    }
  });
  return { sentences, claims };
}
function applyClaimVerdicts(ext, verdicts) {
  const dropSentences = new Set();
  const replacements = [];
  for (const v of verdicts) {
    if (v.action === "drop") { dropSentences.add(v.claim.sentenceIdx); continue; }
    if (v.action === "correct") {
      const c = v.claim;
      const rep = c.kind === "verb" ? VERB_COUNT_WORD[v.newCount] : (c.prefix || "") + NOUN_COUNT_WORD[v.newCount];
      if (!rep) { dropSentences.add(c.sentenceIdx); continue; }
      replacements.push({ sentenceIdx: c.sentenceIdx, start: c.countStart, end: c.countEnd, text: rep });
    }
  }
  const out = [];
  ext.sentences.forEach((s, si) => {
    if (dropSentences.has(si)) return;
    let t = s;
    const reps = replacements.filter((r) => r.sentenceIdx === si).sort((a, b) => b.start - a.start);
    for (const r of reps) t = t.slice(0, r.start) + r.text + t.slice(r.end);
    out.push(t);
  });
  const text = out.join(" ").replace(/\s+/g, " ").trim();
  return { text, dropped: dropSentences.size, corrected: replacements.filter((r) => !dropSentences.has(r.sentenceIdx)).length };
}

// --- Team pair for the FotMob lookup (Arabic id -> longest Latin) ---
let _arToLatinTeam = null;
// 2026-11-26 (Lille post): two map defects, fixed surgically.
// (a) "losc lille" keyed to "losc lille", which never matches
// FotMob's "Lille" — "losc" is now in FM_NM_DROP (below), so the
// key is "lille" and the match is exact. (b) longest-wins picked
// "bayern munchen" (German spelling) over "bayern munich" (FotMob's
// spelling) — forced by LATIN_FORCE below. Longest-wins itself is
// CORRECT and must stay: a fewest-words rule demotes the EXACT
// "tottenham hotspur women" to prefix-only "tottenham women", which
// goes ambiguous when the same match sits in two day bundles (broke
// the Vinberg + team-brace e2e tests).
const LATIN_FORCE = new Map([["بايرن ميونخ", "bayern munich"]]);
function arToLatinTeamMap() {
  if (!_arToLatinTeam) {
    _arToLatinTeam = new Map();
    for (const [latin, ar] of MATCH_TEAMS_EN) {
      const cur = _arToLatinTeam.get(ar);
      if (!cur || latin.length > cur.length) _arToLatinTeam.set(ar, latin);
    }
    for (const [ar, latin] of LATIN_FORCE) _arToLatinTeam.set(ar, latin);
  }
  return _arToLatinTeam;
}
function breakingLatinTeams(picked, body) {
  const src = ((picked?.title || "") + " " + (picked?.description || "")).trim();
  const ids = extractMatchTeams(src, "en") || extractMatchTeams(src, "ar")
    || extractMatchTeams(body, "ar") || extractMatchTeams(body, "en");
  if (!ids) return null;
  const m = arToLatinTeamMap();
  const latins = ids.map((id) => m.get(id)).filter(Boolean);
  return latins.length === 2 ? latins : null;
}

// --- Orchestrator: verify a breaking draft's scorer claims ---
// Returns { text, action }: "no-claim" (nothing to check), "kept",
// "corrected", "dropped" (claims removed, rest posts), "failopen"
// (FotMob fetch failed — post as-is, old prompt-rule behaviour),
// "live-match" (match not finished — confirm-only, post as-is),
// "skip" (text null — nothing postable remains after dropping).
async function crosscheckBreakingScorers(env, body, picked, base) {
  const ext = extractScorerClaims(body);
  if (!ext.claims.length) return { text: body, action: "no-claim" };
  const teamPair = breakingLatinTeams(picked, body);
  if (!teamPair) {
    const r = applyClaimVerdicts(ext, ext.claims.map((c) => ({ claim: c, action: "drop" })));
    log("breaking_fotmob_check", { ...base, action: "no-teams", claims: ext.claims.length, droppedSentences: r.dropped });
    return r.text.length >= 20 ? { text: r.text, action: "dropped" } : { text: null, action: "skip" };
  }
  const dates = fmSearchDates();
  let found;
  try { found = await fmFindMatch(env, teamPair[0], teamPair[1], dates); }
  catch { found = { mid: null, fetchFailed: true }; }
  if (found.fetchFailed) {
    log("breaking_fotmob_check", { ...base, action: "failopen", reason: "fotmob-fetch-failed" });
    return { text: body, action: "failopen" };
  }
  if (!found.mid) {
    const r = applyClaimVerdicts(ext, ext.claims.map((c) => ({ claim: c, action: "drop" })));
    log("breaking_fotmob_check", { ...base, action: "no-match", claims: ext.claims.length, droppedSentences: r.dropped });
    return r.text.length >= 20 ? { text: r.text, action: "dropped" } : { text: null, action: "skip" };
  }
  let det = null;
  try { det = await fmDetails(env, found.mid); } catch { det = null; }
  if (!det) {
    log("breaking_fotmob_check", { ...base, action: "failopen", reason: "fotmob-details-failed" });
    return { text: body, action: "failopen" };
  }
  if (det?.header?.status?.finished !== true) {
    log("breaking_fotmob_check", { ...base, action: "live-match", matchId: found.mid });
    return { text: body, action: "live-match" };
  }
  const { counts, teamGoals } = fmScorerCounts(det);
  const verdicts = ext.claims.map((c) => {
    if (c.player) {
      let linked = null;
      for (const [nm, g] of counts) if (scorerNamesMatch(c.player, nm)) { linked = { nm, g }; break; }
      if (!linked) return { claim: c, action: "drop" };
      if (linked.g === c.count) return { claim: c, action: "keep" };
      if (linked.g >= 1 && linked.g <= 5) return { claim: c, action: "correct", newCount: linked.g };
      return { claim: c, action: "drop" };
    }
    // Nameless (team) claim: keep only if some team scored exactly N.
    return (teamGoals.home === c.count || teamGoals.away === c.count)
      ? { claim: c, action: "keep" }
      : { claim: c, action: "drop" };
  });
  const r = applyClaimVerdicts(ext, verdicts);
  const kept = verdicts.filter((v) => v.action === "keep").length;
  const corrected = verdicts.filter((v) => v.action === "correct").length;
  const dropped = verdicts.filter((v) => v.action === "drop").length;
  log("breaking_fotmob_check", { ...base, action: "checked", matchId: found.mid, kept, corrected, dropped });
  if (r.text.length < 20) return { text: null, action: "skip" };
  return { text: r.text, action: corrected ? "corrected" : (dropped ? "dropped" : "kept") };
}

// --- LIVE-SCORE / RESULT-FINALITY gates (2026-11-25, Gordon incident) ---
// Post 122114400597518080 (25 Nov 2026 20:05 CET) claimed "النتائج
// الحالية: برشلونة على صباح 1-0" and "تعادل سلافيا براغ مع فياريال
// بدون أهداف". Reality at post time: Sabah 0-4 Barcelona (63',
// Gordon 31' + 51', Adeyemi 55', Jesus 60'; final 1-4, Mickels 63')
// and Slavia-Villarreal live 0-0 in the 62nd minute (final 0-1,
// Buchanan 62'). PR #74's freshness gate checks source AGE only
// (<= 15 min) and never looks at a live score; checkSlotFacts cannot
// see worded scores (no digits). So the verbatim post passed every
// pure gate with a fresh source. These gates close that gap by
// verifying score/fixture claims against FotMob live data, reusing
// the PR #71 breaking machinery (fmDayBundle / fmDetails /
// fmFindMatchEntry / arToLatinTeamMap). No new endpoints, no new
// secrets. ESPN helpers DO exist in this file now (espnFetchJson /
// espnSchedule / espnTeamSchedules, Man City gate) — ESPN first there,
// FotMob fallback; this gate itself stays FotMob-only.
// Doctrine (same as breaking): fetch failure -> FAIL OPEN (never block
// publishing on a dead fetch); live data reachable but the pairing is
// absent or the score is contradicted -> Grade C fail (re-pick / skip,
// NEVER repair). Difference from breaking: a LIVE match is NOT
// confirm-only here — the Gordon error IS a live match (claimed HT
// 1-0 vs live 63' 0-4), so a live scoreline is compared against the
// live score, and a final-framed claim ("تعادل"/"فاز"/"انتهت") on an
// unfinished match fails even when the live score happens to match —
// a pairing-existence check alone would NOT have caught the Slavia
// error (the pairing existed; the error was presenting an unfinished
// match as a finished draw). Budget: <= 2 day bundles (parallel,
// per-invocation cached) + 1 matchDetails, only when the draft
// actually asserts a score/fixture; most slots cost zero fetches.

// Goal-count nouns that are ordinals, not counts ("الهدف الثاني" is
// the second goal, not two goals) — excluded from liveGoalsCount.
const LIVE_ORDINAL_WORDS = new Set(["أول", "ثاني", "ثالث", "رابع", "خامس", "سادس", "سابع", "ثامن", "تاسع", "عاشر", "حادي عشر", "ثاني عشر", "ثالث عشر", "رابع عشر", "خامس عشر"]);
// Number of goals in a short Arabic phrase ("بهدف" -> 1, "بهدفين" ->
// 2, "بثلاثة أهداف" -> 3, "لا شيء" -> 0). Tokens are prefix-stripped
// the same way the fact gate does it (stripArPrefix), so "بأربعة"
// reads as "أربعة". Returns null when the phrase carries no goal count.
function liveGoalsCount(ph) {
  if (!ph) return null;
  const toks = [...normDigitsStr(ph).matchAll(/[\p{L}0-9]+/gu)].map((m) => stripArPrefix(m[0]));
  const s = " " + toks.join(" ") + " ";
  const dm = s.match(/ (\d+) /);
  if (dm) return +dm[1];
  const words = Object.keys(AR_WORD_NUMS).filter((w) => !LIVE_ORDINAL_WORDS.has(w)).sort((a, b) => b.length - a.length);
  for (const w of words) if (s.includes(" " + w + " ")) return AR_WORD_NUMS[w];
  if (/ هدفين /.test(s) || / ثنائية /.test(s)) return 2;
  if (/ هدف /.test(s) || / هدفا /.test(s)) return 1;
  if (/ لا شيء | دون رد | دون مقابل | صفر | بدون /.test(s)) return 0;
  return null;
}
// Worded scoreline in one clause, in FIRST-NAMED-team order:
// "بهدف مقابل لا شيء" -> {a:1,b:0}, "بهدفين مقابل هدف" -> {a:2,b:1},
// "تعادل بدون أهداف" -> {a:0,b:0}, "بهدف لمثله" -> {a:1,b:1},
// "بهدفين نظيفين" -> {a:2,b:0}. Returns null when the clause states
// no scoreline (a bare "يتقدم X على Y" with no score is a pairing
// claim, not a score claim — the pairing check still applies).
function wordedScoreIn(cl) {
  const s = normDigitsStr(cl || "");
  if (!s) return null;
  if (/تعادل/.test(s) && /(بدون أهداف|دون أهداف|سلبي)/.test(s)) return { a: 0, b: 0 };
  let m = s.match(/ب(هدفين|هدف)\s+لمثل(?:ه|ها|هما)/);
  if (m) { const n = m[1] === "هدفين" ? 2 : 1; return { a: n, b: n }; }
  m = s.match(/ب(\S+)\s+أهداف\s+لمثل(?:ه|ها|هما)/);
  if (m) { const n = liveGoalsCount(m[1]); if (n !== null) return { a: n, b: n }; }
  // "ب<N> مقابل <M>": the left side is at most the 3 tokens before
  // مقابل, the right side at most the 3 tokens after it — so a team
  // name earlier in the clause can never leak its own number in.
  const mi = s.indexOf("مقابل");
  if (mi >= 0) {
    const left = s.slice(0, mi).trim().split(/\s+/).slice(-3).join(" ");
    const right = s.slice(mi + "مقابل".length).trim().split(/[،,؛.!؟\n]/)[0].trim().split(/\s+/).slice(0, 3).join(" ");
    const a = liveGoalsCount(left), b = liveGoalsCount(right);
    if (a !== null && b !== null) return { a, b };
  }
  // "بهدفين لهدف" -> 2-1.
  m = s.match(/ب(\S+(?:\s+\S+)?)\s+لهدف(ين)?(?:[،,؛.!؟\n\s]|$)/);
  if (m) { const a = liveGoalsCount(m[1]); if (a !== null) return { a, b: m[2] ? 2 : 1 }; }
  // "بهدفين نظيفين" / "بهدف دون رد" / "بهدف وحيد" -> N-0. (Note: \w
  // is ASCII-only in JS, so the نظيف suffix is spelled out.)
  m = s.match(/ب(\S+(?:\s+\S+)?)\s+(نظيف(?:ة|ين|ان)?|وحيد|وحيدة|دون رد|دون مقابل)(?:[،,؛.!؟\n\s]|$)/);
  if (m) { const a = liveGoalsCount(m[1]); if (a !== null) return { a, b: 0 }; }
  // "-ية نظيفة": "بثنائية نظيفة" -> 2-0.
  m = s.match(/(ثنائية|ثلاثية|رباعية|خماسية|سداسية|سباعية)\s+نظيف/);
  if (m) return { a: AR_WORD_NUMS[m[1]], b: 0 };
  return null;
}
// How a clause frames its score: "half" (الشوط الأول — a fact about
// the first half, verified against the HT score), "current" (النتائج
// الحالية / حتى الآن / يتقدم — verified against the live score),
// "final" (تعادل / فاز / انتهت / حسم … — requires the match finished
// AND the scoreline to match). Half is checked first: "يحسم الشوط
// الأول" is a half-time frame, not a final result.
function scoreFraming(cl) {
  if (/الشوط الأول/.test(cl)) return "half";
  if (/النتائج الحالية|النتائج حتى الآن|حتى الآن|يتقدم|تتقدم|يتفوق|النتيجة الحالية/.test(cl)) return "current";
  if (/تعادل|فاز|فازت|انتهت|انتهى|حسم|حسمت|خسر|خسرت|تغلب|اكتسح|سحق|انتصار|فازا|تعادلا|تعادلت|فازوا|تعادلوا|هزم|يهزم|هزمت|هزموا|يهزمون|انتصر|ينتصر|يفوز/.test(cl)) return "final";
  return null;
}
// Team ids in a clause in FIRST-NAMED order — same phrase scan as
// extractMatchTeams, but recording each phrase's token position, so a
// claimed scoreline can be mapped to the right side (the pair itself
// comes back sorted, which loses the order the draft named them in).
function arTeamPositions(text) {
  const tt = arTeamTokens();
  const toks = toksAr(text).map((t) => stripArTeamPrefix(t, tt));
  const idx = matchIndex("ar");
  const found = [];
  const used = new Array(toks.length).fill(false);
  for (let i = 0; i < toks.length; i++) {
    if (used[i]) continue;
    const cands = idx.get(toks[i]);
    if (!cands) continue;
    for (const [pt, id] of cands) {
      if (i + pt.length > toks.length) continue;
      if (used.slice(i, i + pt.length).some(Boolean)) continue;
      let ok = true;
      for (let j = 0; j < pt.length; j++) if (toks[i + j] !== pt[j]) { ok = false; break; }
      if (!ok) continue;
      for (let j = 0; j < pt.length; j++) used[i + j] = true;
      if (!found.some((f) => f.id === id)) found.push({ id, pos: i });
      break;
    }
  }
  return found;
}
// Bare goal-count claim in one clause: "بهدفين سجلهما X Y",
// "بثلاثة أهداف سجلها X", "بهدف سجله X". The count is the TOTAL
// goals of ONE team — not a scoreline (no مقابل / نظيفين / لمثله),
// so wordedScoreIn returns null and the PR #75 gate skipped it.
// 2026-11-26 (Sports post 122114436717518080, 23:35 CET 25 Nov):
// "فاز فريق ليفربول على نادي كلوب بروج بهدفين سجلهما ألكسندر
// إيزاك فلوريان فيرتز" — real FT 0-3 (Isak 13', Wirtz 79', Isak
// 82'). The headline "ثنائية إيزاك" was right; the body's bare
// "بهدفين" understated the 3-0 win. Only the count + scoring-verb
// shape counts: a bare "فاز بهدفين" with no verb is a margin, not
// a total, and is left alone. Returns the claimed total or null.
// Tashkeel stripped before matching (سجّل == سجل). Which team the
// count belongs to is decided by the caller (winner-first verb ->
// first-named team; خسر -> second-named team, the winner).
function goalCountClaimIn(cl) {
  const s = normDigitsStr(cl || "").replace(/[\u064B-\u0652\u0670]/g, "");
  if (!s) return null;
  // The count phrase must START with a number (digit, dual, or a
  // number word) — a bare "ب" anchor would also match the first
  // letter of any word ("بروج", "برشلونة") and mis-scope the count.
  const NUM = "(?:\\d+|هدفين|هدف|واحد|واحدة|اثنان|اثنين|ثلاثة|أربعة|خمسة|ستة|سبعة|ثمانية|تسعة|عشرة|أحد عشر|اثنا عشر)";
  const m = s.match(new RegExp("(?:^|[\\s،؛])ب(" + NUM + "(?:\\s+(?:أهداف|هدفا))?(?:\\s+(?:نظيف(?:ة|ين|ان)?|وحيد|وحيدة))?)\\s+(?:سجل(?:ها|هما|ه|ت|وا)?|أحرز(?:ها|هما|ه|ت|وا)?)(?:[\\s،؛.!؟\\n]|$)"));
  if (!m) return null;
  return liveGoalsCount(m[1]);
}
// Score/fixture claims in a draft, one per clause (split on ، too —
// extractMatchKey splits sentences only, so a two-match sentence
// like the Gordon post yields no pair there; the clause split is
// what scopes each claim to its own pair). Each claim:
// {clause, framing, pair, firstId, score|null, teamGoals|null,
// goalsId|null} with the score in first-named-team order. A claim
// with no score still counts for the pairing check when framed
// current/final ("تعادل X مع Y" asserts a fixture even without a
// scoreline); a half-time mention without a score has nothing to
// verify and is skipped. teamGoals/goalsId (2026-11-26) is a bare
// goal-count claim ("بهدفين سجلهما X Y") — one team's total goals,
// verified against FotMob even though there is no scoreline.
// Win/defeat verbs for result-direction reasoning (2026-11-28,
// audit F1): who won is read off the VERB, never off digit order —
// Arabic writers use both "خسر 3-0" (winner-first) and "خسر 0-3"
// (subject-first) for the same defeat, so a digit pair alone cannot
// say who won. "فوز/انتصار" nouns count as win verbs ("في فوز
// فريقه" = the subject won); "هزيمة/خسارة" nouns count as defeat.
const AR_WIN_VERB_RE = /فاز|فازت|انتصر|انتصرت|تغلب|تغلبت|اكتسح|اكتسحت|سحق|سحقت|حسم|حسمت|فوز|انتصار/;
const AR_LOSE_VERB_RE = /خسر|خسرت|هزيمة|الهزيمة|خسارة|الخسارة|سقط|سقطت|تلقى[^،.!؟\n]{0,24}هزيمة|تلقت[^،.!؟\n]{0,24}هزيمة/;
function extractScoreClaims(headline, body) {
  const text = (headline || "") + "\n" + (body || "");
  const clauses = text.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  const out = [];
  const unpaired = [];
  for (const cl of clauses) {
    const pair = extractMatchTeams(cl, "ar");
    let framing = scoreFraming(cl);
    let score = null;
    const digits = scorePairsIn(cl);
    let worded = false;
    if (digits.length) score = { a: digits[0].a, b: digits[0].b };
    else { score = wordedScoreIn(cl); worded = score !== null; }
    if (!pair) {
      // 2026-11-28 (audit F1): a score-bearing clause that names only
      // ONE team is remembered for the cross-clause pass below — the
      // old code dropped it here, so the FotMob gate never saw the
      // claim at all (City in the headline, Liverpool alone in the
      // score clause -> claims [] -> live gate blind).
      if (score) unpaired.push({ cl, framing, score, worded, pos: arTeamPositions(cl) });
      continue;
    }
    if (!framing && score) framing = "score";
    if (!framing) continue;
    if (framing === "half" && !score) continue;
    const pos = arTeamPositions(cl);
    const firstId = pos.length ? pos[0].id : pair[0];
    // 2026-11-26 (Isak post): a bare goal-count claim in a
    // finished/current claim — "بهدفين سجلهما X Y" — carries no
    // scoreline for wordedScoreIn, so it needs its own field:
    // {teamGoals, goalsId} = the claimed total of ONE team, checked
    // against FotMob in checkLiveMatchFacts. Winner-first verbs
    // (فاز/تغلب/تعادل/يتقدم/…) attach the count to the first-named
    // team; خسر attaches it to the second-named team (the winner).
    // A bare "فاز بهدفين" with no scoring verb is a margin, not a
    // total — goalCountClaimIn returns null and nothing is claimed.
    let teamGoals = null, goalsId = null;
    if (!score && (framing === "final" || framing === "current")) {
      const n = goalCountClaimIn(cl);
      if (n !== null) {
        if (/خسر|خسرت/.test(cl)) { teamGoals = n; goalsId = pos.length > 1 ? pos[1].id : pair[1]; }
        else if (/فاز|فازت|تغلب|انتصر|اكتسح|سحق|حسم|تعادل|يتقدم|يتفوق|تتقدم|تتفوق/.test(cl)) { teamGoals = n; goalsId = firstId; }
      }
    }
    out.push({ clause: cl, framing, pair, firstId, score, teamGoals, goalsId, oriented: false });
  }
  // 2026-11-28 (audit F1) — CROSS-CLAUSE pair resolution: a worded
  // score in a clause that names one team, when the whole draft
  // names exactly TWO teams (so the pair is unambiguous). The other
  // team is the draft's subject (headline / other clause). Worded
  // scores are winner-first ("بثلاثة أهداف دون رد" = the winner's
  // three), so firstId is the WINNER: a win verb means the subject
  // (the team NOT in the clause) won; a defeat verb means the named
  // team won. A clause with both verbs, or neither, is ambiguous
  // and stays unresolved (fail open, as before). DIGIT pairs are
  // NOT resolved here: "خسر 3-0" vs "خسر 0-3" are both live
  // conventions and the order cannot be disambiguated from the
  // clause alone — the pure direction guard (checkResultDirection)
  // covers digit pairs verb-first instead, with no digit-order
  // assumption. A roundup (4+ teams) never resolves: the pair would
  // be a guess.
  if (unpaired.length) {
    const draftTeams = arTeamPositions(text);
    const draftIds = [...new Set(draftTeams.map((t) => t.id))];
    if (draftIds.length === 2) {
      for (const u of unpaired) {
        if (!u.score || !u.worded) continue;
        if (u.pos.length !== 1) continue;
        const named = u.pos[0].id;
        const other = draftIds.find((id) => id !== named);
        if (!other) continue;
        const win = AR_WIN_VERB_RE.test(u.cl);
        const lose = AR_LOSE_VERB_RE.test(u.cl);
        if (win === lose) continue;
        let framing = u.framing;
        if (!framing && u.score) framing = "score";
        if (!framing || framing === "half") continue;
        out.push({ clause: u.cl, framing, pair: [named, other].sort(), firstId: win ? other : named, score: u.score, teamGoals: null, goalsId: null, oriented: true });
      }
    }
  }
  return out;
}
// Pairs whose result claims carry NO score anywhere in the draft —
// the scoreless-result shape ("بنتيجة غير معروفة"). Per-PAIR, not
// per-claim: a headline ("ليفربول يفوز على أرسنال") routinely omits
// the score the body carries, so a pair fails only when NONE of its
// claims (headline + body) has a score or a goal count. A preview
// ("يواجه/يستضيف") has no final/current framing, so it never
// triggers. Pure — shared by the FotMob-backed gate below (draft
// level, before any fetch) and the breaking path's pure check.
function scorelessResultPairs(headline, body) {
  const claims = extractScoreClaims(headline, body);
  const scored = new Set(), all = new Set();
  for (const c of claims) {
    if (c.framing !== "final" && c.framing !== "current") continue;
    const k = [...c.pair].sort().join("|");
    all.add(k);
    if (c.score || (c.teamGoals !== null && c.teamGoals !== undefined)) scored.add(k);
  }
  return [...all].filter((k) => !scored.has(k));
}
// Pure no-score check for paths without a FotMob lookup (breaking):
// a result post must carry a score, even when the match cannot be
// looked up. Returns {ok:true} or {ok:false, bad}.
function checkResultHasScore(headline, body) {
  const bad = scorelessResultPairs(headline, body);
  return bad.length ? { ok: false, bad: ["result-no-score:" + bad[0]] } : { ok: true };
}
// 2026-11-28 (audit F1) — SCORELINE-DIRECTION guard. The FotMob
// gate can only check a claim it extracts, and checkSlotFacts only
// checks that numbers appear SOMEWHERE in the source — neither ever
// checks WHO won. The live F1 post ("تلقى هزيمة بثلاثة أهداف دون رد
// أمام ليفربول") inverted a real 3-0 WIN into a defeat and every
// gate passed it. This guard compares the draft's winner — derived
// from the RESULT VERB, never from digit order (Arabic writers use
// both "خسر 3-0" and "خسر 0-3" for the same defeat) — against the
// winner stated in the SOURCE text (scoreline listing "Liverpool
// 0-3 Man City", "3-0 win over Liverpool", "City beat Liverpool
// 3-0", Arabic equivalents). It refuses ONLY when both winners are
// known and disagree; any unparseable side fails OPEN (the FotMob
// gate is the backstop for in-window matches). Pure — wired into
// checkWriterMeaning, so the ladder, the News/Haya path and breaking
// all get it. Grade C (re-pick, never repair).
function teamNameTokens(id) {
  const latin = arToLatinTeamMap().get(id) || "";
  return { lat: toksLatin(latin), ar: toksAr(id) };
}
function tokensContainSeq(hay, needle) {
  if (!needle.length) return false;
  for (let i = 0; i + needle.length <= hay.length; i++) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) { ok = false; break; }
    if (ok) return true;
  }
  return false;
}
function sentenceMentionsTeam(sentence, id, otherId) {
  const t = teamNameTokens(id);
  if (t.lat.length && tokensContainSeq(toksLatin(sentence), t.lat)) return true;
  if (t.ar.length && tokensContainSeq(toksAr(sentence), t.ar)) return true;
  // Distinctive single-token fallback ("City" for Manchester City,
  // "Como" for Como 1907): a token of this team that the OTHER team
  // does not share, so "United" can never stand for both Man Utd
  // and Newcastle United in the same pair.
  const other = teamNameTokens(otherId || "");
  const otherToks = new Set([...other.lat, ...other.ar]);
  const singles = [...new Set([...t.lat, ...t.ar])].filter((x) => x.length >= 4 && !otherToks.has(x));
  const hayLat = toksLatin(sentence), hayAr = toksAr(sentence);
  for (const x of singles) if (hayLat.includes(x) || hayAr.includes(x)) return true;
  return false;
}
function teamAltPatterns(id, otherId) {
  // Regex alternations matching the team in a source sentence:
  // {lat} for Latin text ("manchester city", "City"), {ar} for
  // Arabic text. BOTH sides are norm-folded the same way the text
  // they match is folded (toksLatin / normArKey), so a team with a
  // folded letter ("الزمالك" -> "السمالك") still matches. The Arabic
  // phrase is also tried without a leading ال (sources write
  // "لمانشستر سيتي" with the ل prefix attached).
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const t = teamNameTokens(id);
  const other = teamNameTokens(otherId || "");
  const otherToks = new Set([...other.lat, ...other.ar]);
  const latParts = [], arParts = [];
  if (t.lat.length > 1) latParts.push(t.lat.map(esc).join("\\s+"));
  else if (t.lat.length === 1) latParts.push(esc(t.lat[0]));
  if (t.ar.length > 1) arParts.push(t.ar.map(esc).join("\\s+"));
  else if (t.ar.length === 1) arParts.push(esc(t.ar[0]));
  if (t.ar.length > 1) {
    const noAl = [...t.ar];
    if (noAl[0].startsWith("ال")) noAl[0] = noAl[0].slice(2);
    if (noAl[0] !== t.ar[0]) arParts.push(noAl.map(esc).join("\\s+"));
  }
  for (const x of [...new Set([...t.lat])]) if (x.length >= 4 && !otherToks.has(x)) latParts.push(esc(x));
  for (const x of [...new Set([...t.ar])]) if (x.length >= 4 && !otherToks.has(x)) arParts.push(esc(x));
  return {
    lat: latParts.length ? "(?:" + latParts.join("|") + ")" : null,
    ar: arParts.length ? "(?:" + arParts.join("|") + ")" : null,
  };
}
function sourceWinnerForScore(src, pair, score) {
  // Winner of the given scoreline as stated in the source text, or
  // null when the source does not state it unambiguously. The
  // sentence must contain the same score pair (either orientation);
  // votes from every pattern must agree, else null (fail open).
  // Latin patterns run on the raw sentence, Arabic patterns on the
  // normArKey-folded sentence (verbs AND team names folded the same
  // way — "فاز" is "فاس" after folding, "الزمالك" is "السمالك").
  if (!score || score.a === score.b) return null;
  const [t1, t2] = pair;
  const a1 = teamAltPatterns(t1, t2), a2 = teamAltPatterns(t2, t1);
  const p1 = a1.lat, p2 = a2.lat, q1 = a1.ar, q2 = a2.ar;
  if ((!p1 || !p2) && (!q1 || !q2)) return null;
  const AR_WIN = normArKey("فاز|فازت|تغلب|تغلبت|انتصر|انتصرت|اكتسح|اكتسحت");
  const AR_LOSE = normArKey("خسر|خسرت|سقط|سقطت");
  const AR_TOOK_DEFEAT = normArKey("تلقى");
  const AR_DEFEAT = normArKey("هزيمة");
  const AR_ON = normArKey("على|علي");
  const AR_AGAINST = normArKey("أمام|امام|من");
  const votes = new Set();
  const sentences = String(src || "").split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const raw of sentences) {
    const s = normDigitsStr(raw);
    const sn = normArKey(s);
    // The sentence must state the same scoreline — as digits
    // ("Liverpool 0-3 Man City") or in words (Arabic "بثلاثة أهداف
    // دون رد"). A worded source score has no digits to list, but the
    // verb patterns below still read the winner off it.
    const sWorded = wordedScoreIn(s);
    const hasScore = scorePairsIn(s).some((p) => (p.a === score.a && p.b === score.b) || (p.a === score.b && p.b === score.a))
      || (sWorded !== null && ((sWorded.a === score.a && sWorded.b === score.b) || (sWorded.a === score.b && sWorded.b === score.a)));
    if (!hasScore) continue;
    let m;
    // Listing: "Liverpool 0-3 Man City" / "Man City 3-0 Liverpool" (either script).
    if (p1 && p2) {
      m = s.match(new RegExp(p1 + "\\W{0,16}(\\d+)\\s*[-–:]\\s*(\\d+)\\W{0,16}" + p2, "iu"));
      if (m) votes.add(+m[1] > +m[2] ? t1 : +m[2] > +m[1] ? t2 : null);
      m = s.match(new RegExp(p2 + "\\W{0,16}(\\d+)\\s*[-–:]\\s*(\\d+)\\W{0,16}" + p1, "iu"));
      if (m) votes.add(+m[1] > +m[2] ? t2 : +m[2] > +m[1] ? t1 : null);
    }
    if (q1 && q2) {
      // Arabic listing gap is punctuation/space only. \W counts Arabic
      // letters as NON-word chars, so the gap could swallow the
      // losing team's whole name AND the preposition ("على"/"أمام") —
      // "خسر ليفربول 3-0 أمام مانشستر سيتي" then listed as Liverpool
      // 3, City 0 and voted the loser. Use an explicit letter/number
      // class instead (Latin listings keep \W, which is correct
      // there: Latin letters are word chars).
      m = sn.match(new RegExp(q1 + "[^\\p{L}\\p{N}]{0,16}(\\d+)\\s*[-–:]\\s*(\\d+)[^\\p{L}\\p{N}]{0,16}" + q2, "u"));
      if (m) votes.add(+m[1] > +m[2] ? t1 : +m[2] > +m[1] ? t2 : null);
      m = sn.match(new RegExp(q2 + "[^\\p{L}\\p{N}]{0,16}(\\d+)\\s*[-–:]\\s*(\\d+)[^\\p{L}\\p{N}]{0,16}" + q1, "u"));
      if (m) votes.add(+m[1] > +m[2] ? t2 : +m[2] > +m[1] ? t1 : null);
    }
    if (p1 && p2) {
      // "3-0 win over Liverpool" — the named team LOST.
      m = s.match(new RegExp("(\\d+)\\s*[-–:]\\s*(\\d+)\\s+(?:win|victory|triumph)\\s+(?:over|against|versus|vs\\.?)\\s+" + p1, "iu"));
      if (m) votes.add(t2);
      m = s.match(new RegExp("(\\d+)\\s*[-–:]\\s*(\\d+)\\s+(?:win|victory|triumph)\\s+(?:over|against|versus|vs\\.?)\\s+" + p2, "iu"));
      if (m) votes.add(t1);
      // "Man City beat Liverpool 3-0" (score elsewhere in the sentence).
      m = s.match(new RegExp(p1 + "\\s+(?:beat|beats|defeated|thrashed|edged|downed|overcame)\\s+" + p2, "iu"));
      if (m) votes.add(t1);
      m = s.match(new RegExp(p2 + "\\s+(?:beat|beats|defeated|thrashed|edged|downed|overcame)\\s+" + p1, "iu"));
      if (m) votes.add(t2);
      // "Liverpool lost 3-0 to Man City" — the named team LOST.
      m = s.match(new RegExp(p1 + "\\s+(?:lost|fell)\\s+(?:\\d+\\s*[-–:]\\s*\\d+\\s+)?to\\s+" + p2, "iu"));
      if (m) votes.add(t2);
      m = s.match(new RegExp(p2 + "\\s+(?:lost|fell)\\s+(?:\\d+\\s*[-–:]\\s*\\d+\\s+)?to\\s+" + p1, "iu"));
      if (m) votes.add(t1);
    }
    if (q1 && q2) {
      // Arabic is verb-first: "فاز مانشستر سيتي على ليفربول" /
      // "خسر ليفربول أمام مانشستر سيتي". The score may sit between
      // the subject team and the preposition ("فاز مانشستر سيتي 3-0
      // على ليفربول", "خسر ليفربول 3-0 أمام مانشستر سيتي"), so the
      // verb patterns carry an optional score slot there — mirroring
      // the Latin "lost 3-0 to" slot. Without it the verb patterns
      // missed the sentence and the listing pattern misread it.
      m = sn.match(new RegExp(`(?:${AR_WIN})\\s+${q1}(?:\\s+\\d+\\s*[-–:]\\s*\\d+)?\\s+(?:${AR_ON})\\s+${q2}`, "u"));
      if (m) votes.add(t1);
      m = sn.match(new RegExp(`(?:${AR_WIN})\\s+${q2}(?:\\s+\\d+\\s*[-–:]\\s*\\d+)?\\s+(?:${AR_ON})\\s+${q1}`, "u"));
      if (m) votes.add(t2);
      m = sn.match(new RegExp(`(?:${AR_LOSE})\\s+${q1}(?:\\s+\\d+\\s*[-–:]\\s*\\d+)?\\s+(?:${AR_AGAINST})\\s+${q2}`, "u"));
      if (m) votes.add(t2);
      m = sn.match(new RegExp(`(?:${AR_LOSE})\\s+${q2}(?:\\s+\\d+\\s*[-–:]\\s*\\d+)?\\s+(?:${AR_AGAINST})\\s+${q1}`, "u"));
      if (m) votes.add(t1);
      // "تلقى ليفربول هزيمة 3-0 أمام مانشستر سيتي" — the defeat noun
      // sits after the subject team, score optional after it.
      m = sn.match(new RegExp(`(?:${AR_TOOK_DEFEAT})\\s+${q1}\\s+(?:${AR_DEFEAT})(?:\\s+\\d+\\s*[-–:]\\s*\\d+)?\\s+(?:${AR_AGAINST})\\s+${q2}`, "u"));
      if (m) votes.add(t2);
      m = sn.match(new RegExp(`(?:${AR_TOOK_DEFEAT})\\s+${q2}\\s+(?:${AR_DEFEAT})(?:\\s+\\d+\\s*[-–:]\\s*\\d+)?\\s+(?:${AR_AGAINST})\\s+${q1}`, "u"));
      if (m) votes.add(t1);
    }
  }
  votes.delete(null);
  if (votes.size !== 1) return null;
  return [...votes][0];
}
function draftWinnerForClaim(claim) {
  // Winner implied by the DRAFT claim, or null when it cannot be
  // determined. Worded scores are winner-first ("بهدفين نظيفين" =
  // the winner's two): a win verb means the first-named/subject team
  // won, a defeat verb means the OTHER team won. Digit pairs are
  // written in first-named-team order (existing convention), so the
  // winner is simply the side with more goals. Cross-clause claims
  // (oriented: true) already carry firstId = winner.
  const { score, pair, firstId, clause } = claim;
  if (!score || score.a === score.b) return null;
  const other = pair.find((id) => id !== firstId) || null;
  if (!other) return null;
  if (claim.oriented) return score.a > score.b ? firstId : other;
  if (scorePairsIn(clause).length) return score.a > score.b ? firstId : other;
  const win = AR_WIN_VERB_RE.test(clause);
  const lose = AR_LOSE_VERB_RE.test(clause);
  if (win && !lose) return firstId;
  if (lose && !win) return other;
  return null;
}
function checkResultDirection(headline, body, item) {
  const claims = extractScoreClaims(headline, body);
  const src = cleanText(item?.title || "") + "\n" + slotSourceText(item || {});
  for (const c of claims) {
    const dw = draftWinnerForClaim(c);
    if (!dw) continue;
    const sw = sourceWinnerForScore(src, c.pair, c.score);
    if (!sw) continue;
    if (sw !== dw) return { ok: false, bad: [`direction:${c.pair.join("|")} draft-winner=${dw} source-winner=${sw}`] };
  }
  // Digit cross-clause claims: extractScoreClaims deliberately does
  // NOT resolve digit pairs across clauses (ambiguous conventions),
  // so they are scanned here — the winner comes from the VERB alone,
  // never from the digit order, and the source winner from the
  // source listing/verb patterns. Same refusal shape as above.
  for (const dc of draftDigitCrossClaims(headline, body)) {
    const sw = sourceWinnerForScore(src, dc.pair, dc.score);
    if (!sw) continue;
    if (sw !== dc.winner) return { ok: false, bad: [`direction:${dc.pair.join("|")} draft-winner=${dc.winner} source-winner=${sw}`] };
  }
  return { ok: true };
}
// Digit score in a clause naming one team, draft naming exactly two:
// {pair, score, winner}. The winner is read off the verb + the named
// team's role: subject ("فاز ليفربول 3-0") vs opponent ("فاز 3-0 على
// ليفربول" / "تلقى هزيمة 3-0 أمام ليفربول"). Unknown role -> skipped
// (fail open). The digit order itself is never trusted.
function digitCrossWinner(clause, namedId, otherId, isWin) {
  const phrase = toksAr(namedId).join(" ");
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const ph = phrase.split(" ").map(esc).join("\\s+");
  const norm = normArKey(clause);
  // Verbs AND prepositions are normArKey-folded before matching
  // ("فاز" is "فاس" after folding — testing the raw verb against
  // folded text never matches).
  const verbs = normArKey("فاز|فازت|خسر|خسرت|انتصر|انتصرت|تغلب|تغلبت|اكتسح|اكتسحت|سحق|سحقت|حسم|حسمت|سقط|سقطت|تلقى|تلقت");
  const preps = normArKey("أمام|امام|على|علي|ضد|من");
  const subj = new RegExp(`(?:${verbs})\\s+(?:ال)?${ph}`).test(norm);
  const opp = new RegExp(`(?:${preps})\\s+(?:ال)?${ph}`).test(norm);
  if (subj && !opp) return isWin ? namedId : otherId;
  if (opp && !subj) return isWin ? otherId : namedId;
  return null;
}
function draftDigitCrossClaims(headline, body) {
  const text = (headline || "") + "\n" + (body || "");
  const clauses = text.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  const draftTeams = arTeamPositions(text);
  const draftIds = [...new Set(draftTeams.map((t) => t.id))];
  if (draftIds.length !== 2) return [];
  const out = [];
  for (const cl of clauses) {
    const digits = scorePairsIn(cl);
    if (!digits.length) continue;
    if (extractMatchTeams(cl, "ar")) continue; // paired already — covered by extractScoreClaims above
    const pos = arTeamPositions(cl);
    if (pos.length !== 1) continue;
    const named = pos[0].id;
    const other = draftIds.find((id) => id !== named);
    if (!other) continue;
    const win = AR_WIN_VERB_RE.test(cl);
    const lose = AR_LOSE_VERB_RE.test(cl);
    if (win === lose) continue;
    const winner = digitCrossWinner(cl, named, other, win);
    if (!winner) continue;
    out.push({ pair: [named, other].sort(), score: digits[0], winner });
  }
  return out;
}
// Roundup framing: the draft says it is reporting PAST results
// ("نتائج الأمس"), so a yesterday-bundle match is legitimate there.
// NOTE: matched against normTemporalAr output (أ->ا, ى->ي, tashkeel
// stripped), so the patterns use ا/ي forms, never أ/ى.
const ROUNDUP_MARKER_RE = /(نتائج (الامس|الليلة|امس)|حصيلة|مباريات الامس)/;
function isRoundupDraft(headline, body) {
  const t = normTemporalAr((headline || "") + " " + (body || ""));
  if (ROUNDUP_MARKER_RE.test(t)) return true;
  return /(^|[^\u0600-\u06FF])امس([^\u0600-\u06FF]|$)/.test(t);
}
// Async live gate: verify every score/fixture claim in the draft
// against FotMob. Returns {ok:true, checked} or {ok:false, reason,
// bad} with reason in live-score | result-finality | fixture-pairing
// | goal-count | result-no-score | result-stale-event
// | goal-count (all Grade C — see gradeSlotDiag). Never throws; a
// fetch failure fails OPEN ({ok:true, checked:false, failopen:true}
// + a slot_live_failopen log from the caller-side log below).
// 2026-11-26 (radical freshness fix, audit B H5): EXCEPT a FotMob
// bundle-fetch failure, which now fails CLOSED as
// {ok:false, reason:"live-unverifiable"} — see verifyDown below.
async function checkLiveMatchFacts(env, headline, body, item, nowMs, base = {}) {
  const claims = extractScoreClaims(headline, body);
  if (!claims.length) return { ok: true, checked: false };
  // 2026-11-26 (Lille post 122114555499518080): a result framed with
  // NO score at all ("بنتيجة غير معروفة") — a result post MUST carry
  // a verified score. Applied per claim INSIDE the loop (after the
  // result-finality + stale-event blocks), so the reason stays
  // precise: live -> result-finality, stale -> result-stale-event,
  // finished + fresh -> result-no-score. Roundup drafts are exempt
  // (a scoreless draw line is a legitimate roundup line), same as
  // the stale rule. Grade C (re-pick, never repair).
  const roundup = isRoundupDraft(headline, body);
  // scorelessResultPairs returns sorted-joined key strings
  // ("بايرن ميونخ|ليل"); pairKey must produce the same shape.
  const pairKey = (pr) => [...pr].sort().join("|");
  const scoreless = new Set(scorelessResultPairs(headline, body));
  const dates = fmSearchDates(nowMs === undefined ? Date.now() : nowMs);
  const todayStr = fmDateStr(new Date(nowMs === undefined ? Date.now() : nowMs));
  const latin = arToLatinTeamMap();
  let anyFailopen = false;
  // 2026-11-26 (radical freshness fix, audit B H5): verifyDown is set
  // ONLY when the FotMob bundle fetch itself fails (service down).
  // Unmapped teams / missing details stay fail-open (data gap, not
  // outage) — see the slot_live_failopen log below.
  let verifyDown = false;
  for (const c of claims) {
    const lats = c.pair.map((id) => latin.get(id)).filter(Boolean);
    if (lats.length !== 2) { anyFailopen = true; continue; }
    const firstLatin = latin.get(c.firstId);
    const { entry, fetchFailed, entryDate } = await fmFindMatchEntry(env, lats[0], lats[1], dates);
    if (fetchFailed && !entry) { verifyDown = true; anyFailopen = true; continue; }
    if (!entry) {
      return { ok: false, reason: "fixture-pairing", bad: ["fixture:" + c.pair.join("|")] };
    }
    // Live/final score from the day-bundle entry; matchDetails only
    // when the bundle carries no scores (unstarted match, thin feed).
    let finished = entry.status?.finished;
    let homeScore = typeof entry.home?.score === "number" ? entry.home.score : null;
    let awayScore = typeof entry.away?.score === "number" ? entry.away.score : null;
    let det = null;
    if (homeScore === null || awayScore === null) {
      det = await fmDetails(env, entry.id);
      if (det) {
        const t = det.header?.teams || [];
        if (typeof t[0]?.score === "number") homeScore = t[0].score;
        if (typeof t[1]?.score === "number") awayScore = t[1].score;
        if (typeof det.header?.status?.finished === "boolean") finished = det.header.status.finished;
      }
    }
    // Which side is the first-named team? (FotMob home/away order is
    // the fixture's, not the draft's.)
    const firstKey = firstLatin ? fmTeamKey(firstLatin).k : "";
    const homeKey = fmTeamKey(entry.home?.name || "").k;
    const awayKey = fmTeamKey(entry.away?.name || "").k;
    let firstIsHome = null;
    if (firstKey && firstKey === homeKey) firstIsHome = true;
    else if (firstKey && firstKey === awayKey) firstIsHome = false;
    if (c.framing === "final" && finished !== true) {
      // Unfinished match presented as a finished result — fails even
      // when the live score happens to match (Gordon/Slavia: live
      // 0-0 at post time, final 0-1). No score needed for this verdict.
      return { ok: false, reason: "result-finality", bad: ["unfinished:" + c.pair.join("|")] };
    }
    if (finished === true && entryDate && entryDate < todayStr && !isRoundupDraft(headline, body)) {
      // 2026-11-26 (Lille post): the match finished 25 Nov ~22:00Z
      // and the post went out 26 Nov 09:36Z as fresh news — the slot
      // age gate only keys on the ARTICLE's pubDate, never the event.
      // A finished match from an earlier FotMob bundle is stale as a
      // standalone result post; a roundup ("نتائج الأمس") is exempt.
      // Grade C (re-pick, never repair).
      return { ok: false, reason: "result-stale-event", bad: ["stale-event:" + c.pair.join("|") + " " + entryDate] };
    }
    if (!roundup && scoreless.has(pairKey(c.pair))) {
      // 2026-11-26 (Lille post): a result post must carry a verified
      // score. Fires here, after finality + stale, so a live match
      // still reports result-finality and a stale match still
      // reports result-stale-event. Roundups exempt.
      const bad = ["no-score:" + pairKey(c.pair)];
      log("slot_live_score_fail", { reason: "result-no-score", bad });
      return { ok: false, reason: "result-no-score", bad };
    }
    if (!c.score) {
      // Bare goal-count claim (2026-11-26, Isak post): the named
      // team's total goals, verified against the live/final score
      // already fetched — same data, no extra call. A mismatch is
      // Grade C (re-pick, never repair), same as live-score.
      if (c.teamGoals !== null && c.teamGoals !== undefined) {
        if (homeScore === null || awayScore === null) { anyFailopen = true; continue; }
        const gLatin = c.goalsId ? latin.get(c.goalsId) : null;
        const gKey = gLatin ? fmTeamKey(gLatin).k : firstKey;
        let gIsHome = null;
        if (gKey && gKey === homeKey) gIsHome = true;
        else if (gKey && gKey === awayKey) gIsHome = false;
        if (gIsHome === null) { anyFailopen = true; continue; }
        const gGoals = gIsHome ? homeScore : awayScore;
        if (gGoals !== c.teamGoals) {
          return { ok: false, reason: "goal-count", bad: ["goals:" + c.pair.join("|") + " claimed " + c.teamGoals + " live " + gGoals + (finished ? " FT" : " live")] };
        }
      }
      continue; // pairing verified, no scoreline to check
    }
    if (c.framing === "half") {
      if (!det) det = await fmDetails(env, entry.id);
      const ht = fmHalfTimeScore(det);
      if (!ht) { anyFailopen = true; continue; }
      const firstHt = firstIsHome === null ? null : (firstIsHome ? ht.home : ht.away);
      const secondHt = firstIsHome === null ? null : (firstIsHome ? ht.away : ht.home);
      if (firstHt === null || firstHt !== c.score.a || secondHt !== c.score.b) {
        return { ok: false, reason: "live-score", bad: ["ht:" + c.pair.join("|") + " claimed " + c.score.a + "-" + c.score.b + " ht " + firstHt + "-" + secondHt] };
      }
      continue;
    }
    if (homeScore === null || awayScore === null || firstIsHome === null) { anyFailopen = true; continue; }
    const firstScore = firstIsHome ? homeScore : awayScore;
    const secondScore = firstIsHome ? awayScore : homeScore;
    if (firstScore !== c.score.a || secondScore !== c.score.b) {
      return { ok: false, reason: "live-score", bad: ["score:" + c.pair.join("|") + " claimed " + c.score.a + "-" + c.score.b + " live " + firstScore + "-" + secondScore + (finished ? " FT" : " live")] };
    }
  }
  // Fail CLOSED on outage: a score claim that cannot be verified
  // because FotMob is unreachable must not post as-is (a missed post
  // beats a wrong score). Data-gap fail-open below is unchanged.
  if (verifyDown) return { ok: false, reason: "live-unverifiable", bad: ["fotmob-unreachable"] };
  if (anyFailopen) log("slot_live_failopen", { ...base, reason: "fotmob fetch/details unavailable for a claim, posted as-is" });
  return { ok: true, checked: true, failopen: anyFailopen };
}

// ---------- Man City result-claims gate (2026-11-29) ----------
// Trio design (mancity-comparison.md §5-§7 + §9 addendum): a finished
// result claim in a slot draft (scoreline + direction, month, form
// counts, manager+club) is verified against the live SCHEDULE —
// ESPN first, FotMob fallback — before the slot is accepted. The
// Man City post (27 Nov 2026, post 122115038163518080) inverted a
// result (Liverpool 0-3 City, 11 Oct 2026, posted as a 3-0 City
// defeat in November) and no gate saw it: checkFactDate (PR #91,
// not live on 27 Nov) is BG-scoped and passes this caption ([verify]
// 29 Nov: the real checkFactDate on the caption -> {ok:true}); the
// live gate only checks scores framed current/final against
// today/yesterday's FotMob bundles, and a 47-day-old fixture is
// outside its window. This gate closes that hole.
// Placement: slotLadder, right after the checkWriterMeaning block,
// before checkSlotFacts — checkFactDate has since landed on main
// (PR #91, merged; defined L3297), and checkWriterMeaning is sync so the async
// gate cannot live inside it. Fail is Grade C (re-pick, never
// repair), like every other invented-fact gate in this file.
// Scope limits (v1, documented in the PR body): the FotMob fallback
// is date-bounded (exact day, or today/yesterday — the day-bundle
// route has no team schedule, so a 90-day bundle scan would eat the
// subrequest budget); ESPN is the workhorse. Teams with no Latin
// name in MATCH_TEAMS_EN cannot be resolved by either leg — a
// result claim naming one fails closed (result_unresolved, Opus-2
// (e)); extending MATCH_TEAMS_EN for bra.1/por.1/tur.1/sco.1/arg.1
// clubs is the follow-up that shrinks that rate. R5 manager checks
// cover verified pairs only (Maresca+City); no live manager source
// exists (ESPN teams/382 returns coaches:null, FotMob /api/teams
// 404s). A shootout tally and the shootout winner are NOT verifiable
// (no shootout detail in the schedule payload) — the gate verifies
// the FT-draw premise + the month instead, and logs
// shootout_tally_unverified on a pass. Fable's retry-with-facts is NOT
// implemented in v1 (it needs a prompt change): when stripping
// leaves nothing, the ladder advances instead — the convergent
// effect (no bad post publishes) is the same. (v2, PR #93:
// retry-with-facts IS implemented — resultRetryEligible L5829 — the
// ladder now retries with facts instead of advancing.) Opus's hold timings
// (15 min x2; Opus-2: 10 min x1) were considered and NOT adopted:
// the §6 pick is Fable/GPT-6.2 drop-and-advance.
// ESPN team ids, seeded 29 Nov 2026 from live site.api.espn.com
// league team lists, matched against the worker's LONGEST Latin
// name per Arabic id (arToLatinTeamMap returns the longest —
// only its espnTeamKey is ever queried at runtime).
// Key = espnTeamKey(longest Latin). Only CONFIDENT exact matches
// are embedded; ambiguous or unmatched teams stay unmapped and
// fall back to FotMob in checkResultClaims (fail-closed).
// Egypt (egy.1) and Algeria (alg.1) have NO ESPN league on
// site.api — those teams are unmapped by design.
// Refresh yearly: promotion/relegation rots this table.
const ESPN_TEAM_IDS = {
  "abha": ["ksa.1", "21833"], // Abha <- abha (ابها)
  "ajax": ["ned.1", "139"], // Ajax Amsterdam <- ajax (اياكس)
  "al ahli jeddah": ["ksa.1", "8346"], // Al Ahli <- al ahli jeddah (الاهلي)
  "al ettifaq": ["ksa.1", "8363"], // Al Ettifaq <- al ettifaq (الاتفاق)
  "al faisaly": ["ksa.1", "21446"], // Al Faisaly <- al faisaly (الفيسلي)
  "al fateh": ["ksa.1", "13033"], // Al Fateh <- al fateh fc (الفتح)
  "al fayha": ["ksa.1", "21827"], // Al Fayha <- al fayha (الفيحاء)
  "al hazem": ["ksa.1", "21964"], // Al Hazem <- al hazem (الحسم)
  "al hilal saudi": ["ksa.1", "929"], // Al Hilal <- al hilal saudi fc (الهلال)
  "al ittihad": ["ksa.1", "2276"], // Al Ittihad <- al ittihad fc (الاتحاد)
  "al khaleej": ["ksa.1", "21829"], // Al Khaleej <- al khaleej (الخليج)
  "al kholood": ["ksa.1", "22028"], // Al Kholood <- al kholood (الخلود)
  "al nassr": ["ksa.1", "817"], // Al Nassr <- al nassr fc (النسر)
  "al qadisiyah": ["ksa.1", "22022"], // Al Qadsiah <- al qadisiyah (القادسيه)
  "al riyadh": ["ksa.1", "21965"], // Al Riyadh <- al riyadh (الرياض)
  "al shabab": ["ksa.1", "793"], // Al Shabab <- al shabab (الشباب)
  "al taawoun": ["ksa.1", "18459"], // Al Taawoun <- al taawoun (التعاون)
  "angers": ["fra.1", "7868"], // Angers <- angers (انجيه)
  "arsenal": ["eng.1", "359"], // Arsenal <- arsenal (ارسنال)
  "aston villa": ["eng.1", "362"], // Aston Villa <- aston villa (استون فيلا)
  "atalanta bc": ["ita.1", "105"], // Atalanta <- atalanta bc (اتالانتا)
  "athletic bilbao": ["esp.1", "93"], // Athletic Club <- athletic bilbao (اتلتيك بلباو)
  "atletico boca juniors": ["arg.1", "5"], // Boca Juniors <- club atletico boca juniors (بوكا جونيورس)
  "atletico independiente": ["arg.1", "11"], // Independiente <- club atletico independiente (انديبندينتي)
  "atletico madrid": ["esp.1", "1068"], // Atlético Madrid <- atletico de madrid (اتلتيكو مدريد)
  "atletico river plate": ["arg.1", "16"], // River Plate <- club atletico river plate (ريفر بليت)
  "augsburg": ["ger.1", "3841"], // FC Augsburg <- fc augsburg (اوغسبورغ)
  "auxerre": ["fra.1", "172"], // AJ Auxerre <- auxerre (اوكسير)
  "az alkmaar": ["ned.1", "140"], // AZ Alkmaar <- az alkmaar (الكمار)
  "barcelona": ["esp.1", "83"], // Barcelona <- fc barcelona (برشلونه)
  "bayer leverkusen": ["ger.1", "131"], // Bayer Leverkusen <- bayer leverkusen (باير ليفركوسن)
  "bayern munich": ["ger.1", "132"], // Bayern Munich <- bayern munich (بايرن ميونخ)
  "besiktas": ["tur.1", "1895"], // Besiktas <- besiktas (بشكتاش)
  "betis": ["esp.1", "244"], // Real Betis <- real betis (ريال بيتيس)
  "bologna": ["ita.1", "107"], // Bologna <- bologna (بولونيا)
  "borussia dortmund": ["ger.1", "124"], // Borussia Dortmund <- borussia dortmund (بوروسيا دورتموند)
  "borussia monchengladbach": ["ger.1", "268"], // Borussia Mönchengladbach <- borussia monchengladbach (بوروسيا مونشنغلادباخ)
  "bournemouth": ["eng.1", "349"], // AFC Bournemouth <- bournemouth (بورنموس)
  "brentford": ["eng.1", "337"], // Brentford <- brentford (برينتفورد)
  "brighton hove albion": ["eng.1", "331"], // Brighton & Hove Albion <- brighton and hove albion (برايتون)
  "cagliari": ["ita.1", "2925"], // Cagliari <- cagliari (كالياري)
  "celta vigo": ["esp.1", "85"], // Celta Vigo <- celta de vigo (سيلتا فيغو)
  "celtic": ["sco.1", "256"], // Celtic <- celtic (سلتيك)
  "chelsea": ["eng.1", "363"], // Chelsea <- chelsea (تشيلسي)
  "cologne": ["ger.1", "122"], // FC Cologne <- fc cologne (كولن)
  "como 1907": ["ita.1", "2572"], // Como <- como 1907 (كومو)
  "corinthians": ["bra.1", "874"], // Corinthians <- corinthians (كورينسيانس)
  "coventry city": ["eng.1", "388"], // Coventry City <- coventry city (كوفنتري سيتي)
  "crystal palace": ["eng.1", "384"], // Crystal Palace <- crystal palace (كريستال بالاس)
  "deportivo alaves": ["esp.1", "96"], // Alavés <- deportivo alaves (الافيس)
  "diriyah": ["ksa.1", "131746"], // Al Diriyah <- diriyah club (الدرعيه)
  "eintracht frankfurt": ["ger.1", "125"], // Eintracht Frankfurt <- eintracht frankfurt (اينتراخت فرانكفورت)
  "elche": ["esp.1", "3751"], // Elche <- elche (التشي)
  "espanyol": ["esp.1", "88"], // Espanyol <- espanyol (اسبانيول)
  "estudiantes": ["arg.1", "19685"], // Estudiantes de Río Cuarto <- estudiantes rc (استوديانتس ريو كوارتو)
  "estudiantes la plata": ["arg.1", "8"], // Estudiantes de La Plata <- estudiantes de la plata (استوديانتس)
  "everton": ["eng.1", "368"], // Everton <- everton (ايفرتون)
  "fenerbahce": ["tur.1", "436"], // Fenerbahce <- fenerbahce sk (فنربخشه)
  "feyenoord rotterdam": ["ned.1", "142"], // Feyenoord Rotterdam <- feyenoord rotterdam (فاينورد)
  "fiorentina": ["ita.1", "109"], // Fiorentina <- fiorentina (فيورنتينا)
  "freiburg": ["ger.1", "126"], // SC Freiburg <- freiburg (فرايبورغ)
  "frosinone": ["ita.1", "4057"], // Frosinone <- frosinone (فروسينوني)
  "fsv mainz 05": ["ger.1", "2950"], // Mainz <- fsv mainz 05 (ماينس)
  "fulham": ["eng.1", "370"], // Fulham <- fulham (فولهام)
  "galatasaray": ["tur.1", "432"], // Galatasaray <- galatasaray sk (غلطه سراي)
  "genoa": ["ita.1", "3263"], // Genoa <- genoa (جنوي)
  "getafe": ["esp.1", "2922"], // Getafe <- getafe (خيتافي)
  "gremio": ["bra.1", "6273"], // Grêmio <- gremio (غريميو)
  "hamburger sv": ["ger.1", "127"], // Hamburg SV <- hamburger sv (هامبورغ)
  "hoffenheim": ["ger.1", "7911"], // TSG Hoffenheim <- hoffenheim (هوفنهايم)
  "hull city": ["eng.1", "306"], // Hull City <- hull city (هال سيتي)
  "independiente rivadavia": ["arg.1", "9744"], // Independiente Rivadavia <- independiente rivadavia (انديبندينتي ريفادافيا)
  "internazionale milano": ["ita.1", "110"], // Internazionale <- fc internazionale milano (انتر ميلان)
  "ipswich town": ["eng.1", "373"], // Ipswich Town <- ipswich town (ايبسويتش تاون)
  "juventus": ["ita.1", "111"], // Juventus <- juventus fc (يوفنتوس)
  "lazio": ["ita.1", "112"], // Lazio <- lazio (لاتسيو)
  "le havre": ["fra.1", "3236"], // Le Havre AC <- le havre (لوهافر)
  "lecce": ["ita.1", "113"], // Lecce <- us lecce (ليتشي)
  "leeds united": ["eng.1", "357"], // Leeds United <- leeds united (ليدس يونايتد)
  "lens": ["fra.1", "175"], // Lens <- rc lens (لانس)
  "levante": ["esp.1", "1538"], // Levante <- levante (ليفانتي)
  "lille": ["fra.1", "166"], // Lille <- losc lille (ليل)
  "liverpool": ["eng.1", "364"], // Liverpool <- liverpool (ليفربول)
  "lorient": ["fra.1", "273"], // Lorient <- lorient (لوريان)
  "madrid": ["esp.1", "86"], // Real Madrid <- real madrid cf (ريال مدريد)
  "manchester city": ["eng.1", "382"], // Manchester City <- manchester city (مانشستر سيتي)
  "manchester united": ["eng.1", "360"], // Manchester United <- manchester united (مانشستر يونايتد)
  "milan": ["ita.1", "103"], // AC Milan <- ac milan (ميلان)
  "monaco": ["fra.1", "174"], // AS Monaco <- monaco (موناكو)
  "monza": ["ita.1", "4007"], // Monza <- monza (مونسا)
  "napoli": ["ita.1", "114"], // Napoli <- ssc napoli (نابولي)
  "neom": ["ksa.1", "130899"], // Neom SC <- neom sc (نيوم)
  "newcastle united": ["eng.1", "361"], // Newcastle United <- newcastle united (نيوكاسل يونايتد)
  "nottingham forest": ["eng.1", "393"], // Nottingham Forest <- nottingham forest (نوتنغهام فورست)
  "ogc nice": ["fra.1", "2502"], // Nice <- ogc nice (نيس)
  "olympique lyonnais": ["fra.1", "167"], // Lyon <- olympique lyonnais (ليون)
  "olympique marseille": ["fra.1", "176"], // Marseille <- olympique de marseille (مارسيليا)
  "osasuna": ["esp.1", "97"], // Osasuna <- osasuna (اوساسونا)
  "paris": ["fra.1", "6851"], // Paris FC <- paris fc (باريس اف سي)
  "paris saint germain": ["fra.1", "160"], // Paris Saint-Germain <- paris saint germain f c (باريس سان جيرمان)
  "parma": ["ita.1", "115"], // Parma <- parma (بارما)
  "porto": ["por.1", "437"], // FC Porto <- fc porto (بورتو)
  "psv eindhoven": ["ned.1", "148"], // PSV Eindhoven <- psv eindhoven (بي اس في ايندهوفن)
  "racing avellaneda": ["arg.1", "15"], // Racing Club <- racing club de avellaneda (راسينغ كلوب)
  "racing santander": ["esp.1", "87"], // Racing Santander <- racing santander (راسينغ سانتاندير)
  "rayo vallecano": ["esp.1", "101"], // Rayo Vallecano <- rayo vallecano (رايو فاليكانو)
  "rb leipzig": ["ger.1", "11420"], // RB Leipzig <- rb leipzig (لايبسيغ)
  "roma": ["ita.1", "104"], // AS Roma <- as roma (روما)
  "san lorenzo almagro": ["arg.1", "18"], // San Lorenzo <- san lorenzo de almagro (سان لورينسو)
  "santos": ["bra.1", "2674"], // Santos <- santos (سانتوس)
  "sao paulo": ["bra.1", "2026"], // São Paulo <- sao paulo (ساو باولو)
  "sassuolo": ["ita.1", "3997"], // Sassuolo <- sassuolo (ساسولو)
  "sevilla": ["esp.1", "243"], // Sevilla <- sevilla (اشبيليه)
  "sl benfica": ["por.1", "1929"], // Benfica <- sl benfica (بنفيكا)
  "sociedad": ["esp.1", "89"], // Real Sociedad <- real sociedad (ريال سوسيداد)
  "sporting lisbon": ["por.1", "2250"], // Sporting CP <- sporting lisbon (سبورتينغ لشبونه)
  "stade rennais": ["fra.1", "169"], // Stade Rennais <- stade rennais (رين)
  "strasbourg": ["fra.1", "180"], // Strasbourg <- rc strasbourg (ستراسبورغ)
  "sunderland": ["eng.1", "366"], // Sunderland <- sunderland (سندرلاند)
  "torino": ["ita.1", "239"], // Torino <- torino (تورينو)
  "tottenham hotspur": ["eng.1", "367"], // Tottenham Hotspur <- tottenham hotspur (توتنهام)
  "toulouse": ["fra.1", "179"], // Toulouse <- toulouse (تولوس)
  "udinese": ["ita.1", "118"], // Udinese <- udinese (اودينيسي)
  "union berlin": ["ger.1", "598"], // 1. FC Union Berlin <- 1 fc union berlin (يونيون برلين)
  "valencia": ["esp.1", "94"], // Valencia <- valencia (فالنسيا)
  "vasco da gama": ["bra.1", "3454"], // Vasco da Gama <- vasco da gama (فاسكو دا غاما)
  "venezia": ["ita.1", "17530"], // Venezia <- venezia (فينيسيا)
  "vfb stuttgart": ["ger.1", "134"], // VfB Stuttgart <- vfb stuttgart (شتوتغارت)
  "villarreal": ["esp.1", "102"], // Villarreal <- villarreal (فياريال)
  "werder bremen": ["ger.1", "137"], // Werder Bremen <- werder bremen (فيردر بريمن)
  // ESPN displayName aliases (w70-F01): ESPN's
  // competitors[].team.displayName does not always key to the canonical
  // table key (built from MATCH_TEAMS_EN Latin forms), so espnFixturesVs
  // skipped fixtures between two such teams. Each alias maps to the same
  // [league, id] as its canonical key; the subject side is unchanged (no
  // Arabic id's longest Latin form keys to an alias).
  "tsg hoffenheim": ["ger.1", "7911"], // TSG Hoffenheim (alias of hoffenheim)
  "hamburg sv": ["ger.1", "127"], // Hamburg SV (alias of hamburger sv)
  "mainz": ["ger.1", "2950"], // Mainz (alias of fsv mainz 05)
  "internazionale": ["ita.1", "110"], // Internazionale (alias of internazionale milano)
  "lyon": ["fra.1", "167"], // Lyon (alias of olympique lyonnais)
  "marseille": ["fra.1", "176"], // Marseille (alias of olympique marseille)
  "nice": ["fra.1", "2502"], // Nice (alias of ogc nice)
  "racing": ["arg.1", "15"], // Racing Club (alias of racing avellaneda)
  "san lorenzo": ["arg.1", "18"], // San Lorenzo (alias of san lorenzo almagro)
  "sporting cp": ["por.1", "2250"], // Sporting CP (alias of sporting lisbon)
  "benfica": ["por.1", "1929"], // Benfica (alias of sl benfica)
};

// Key for ESPN_TEAM_IDS: lowercase, accents stripped, punctuation
// dropped, filler tokens (fc, club, ...) removed, "st" -> "saint".
// Mirrors build-espn-table.py's norm() — the test file round-trips
// every table key through this function.
const ESPN_NM_DROP = new Set(["fc", "cf", "afc", "sc", "ac", "as", "ssc", "cd", "ud", "club", "de", "del", "calcio", "football", "futbol", "the", "and", "fk", "sk", "bk", "ec", "cr", "se", "ss", "us", "rc", "real", "losc"]);
function espnTeamKey(s) {
  const base = String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/&/g, " and ").replace(/ø/g, "o").replace(/æ/g, "ae")
    .replace(/ß/g, "ss").replace(/ł/g, "l").replace(/đ/g, "d")
    .replace(/[-.']/g, " ").replace(/[^a-z0-9 ]/g, " ");
  let toks = base.split(/\s+/).filter(Boolean).map((t) => (t === "st" || t === "ste" ? "saint" : t));
  toks = toks.filter((t) => !ESPN_NM_DROP.has(t));
  toks = toks.filter((t) => t.length > 1); // "f.c." / "a.c." fragments
  if (toks.length > 1 && /^1/.test(toks[0])) toks = toks.slice(1);
  return toks.join(" ");
}

const ESPN_UA = { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", "accept": "application/json" } };
async function espnFetchJson(url) {
  try {
    const r = await fetchWithTimeout(url, ESPN_UA);
    if (!r || !r.ok) return null;
    return await r.json();
  } catch { return null; }
}
// One league schedule for one team, cached per tick in env (same
// pattern as fmDayBundle). Returns the events array or null.
async function espnSchedule(env, league, teamId) {
  if (!env) return null;
  if (!env.__espnSched) env.__espnSched = new Map();
  const k = league + ":" + teamId;
  if (env.__espnSched.has(k)) return env.__espnSched.get(k);
  const j = await espnFetchJson(`https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/teams/${teamId}/schedule`);
  const evs = Array.isArray(j?.events) ? j.events : null;
  env.__espnSched.set(k, evs);
  return evs;
}
// Parse one ESPN schedule event into {id, dateMs, homeId, awayId,
// homeGoals, awayGoals, homeName, awayName, finished} or null when
// the shape is unusable. Scores are floats in the payload (1.0);
// team ids are strings.
function espnParseEvent(e) {
  if (!e || !e.date) return null;
  const comp = (e.competitions || [])[0];
  if (!comp) return null;
  const status = comp.status?.type?.name || "";
  const finished = status === "STATUS_FULL_TIME";
  let home = null, away = null;
  for (const c of (comp.competitors || [])) {
    const id = String(c?.team?.id || "");
    const sc = c?.score?.value;
    if (!id || typeof sc !== "number") continue;
    const side = { id, goals: sc, name: c.team?.displayName || "" };
    if (c.homeAway === "home") home = side; else if (c.homeAway === "away") away = side;
  }
  if (!home || !away) return null;
  return { id: String(e.id || ""), dateMs: Date.parse(e.date), homeId: home.id, awayId: away.id, homeGoals: home.goals, awayGoals: away.goals, homeName: home.name, awayName: away.name, finished };
}
// European domestic leagues whose clubs also play UCL/UEL. Non-Euro
// leagues (ksa.1/arg.1/bra.1) fetch domestic only — their continental
// competitions have no site.api schedule under the domestic team id.
const ESPN_EURO_LEAGUES = new Set(["eng.1", "esp.1", "ita.1", "ger.1", "fra.1", "ned.1", "por.1", "sco.1", "tur.1"]);
// -> {mapped, id, events, domesticEvents, down}: events merged
// across the domestic league + UCL + UEL (deduped by event id),
// newest first; domesticEvents is the domestic league alone.
// mapped=false when the Latin name has no ESPN entry (unmapped team);
// down=true when every schedule fetch failed.
async function espnTeamSchedules(env, latin) {
  const ent = ESPN_TEAM_IDS[espnTeamKey(latin)];
  if (!ent) return { mapped: false, id: null, events: [], domesticEvents: [], down: false };
  const [league, id] = ent;
  const leagues = [league];
  if (ESPN_EURO_LEAGUES.has(league)) leagues.push("uefa.champions", "uefa.europa");
  const seen = new Set(), events = [], domesticEvents = [];
  let down = true;
  for (const lg of leagues) {
    const evs = await espnSchedule(env, lg, id);
    if (!evs) continue;
    down = false;
    for (const e of evs) {
      const p = espnParseEvent(e);
      if (!p || seen.has(p.id)) continue;
      seen.add(p.id); events.push(p);
      if (lg === league) domesticEvents.push(p);
    }
  }
  events.sort((a, b) => b.dateMs - a.dateMs);
  domesticEvents.sort((a, b) => b.dateMs - a.dateMs);
  return { mapped: true, id: String(id), events, domesticEvents, down: down && events.length === 0 };
}
// All FT fixtures vs the opponent within 90 days before pubTs,
// newest first. The opponent is matched by normalized display name
// (espnTeamKey) — it may be unmapped in ESPN_TEAM_IDS. Each entry:
// {dateMs, subjGoals, oppGoals, id, venue} from the SUBJECT team's
// perspective — id is the ESPN event id, venue is "home"/"away" for
// the subject. (2026-11-29, Man City gate v2: id + venue ride along
// so verifyScoreClaim can build the structured facts object.)
function espnFixturesVs(events, subjectId, oppKey, pubTs) {
  const out = [];
  const floor = pubTs - 90 * 86400000;
  // w70-F01: match the opponent by ESPN team id when the opponent key
  // resolves in ESPN_TEAM_IDS. ESPN's displayName ("Nice") and the
  // table's canonical key ("ogc nice") are different strings for the
  // same team, so the raw key comparison below skipped fixtures
  // between two such teams (Lyon–Nice resolved in neither direction).
  // Falls back to the raw key comparison when the opponent is
  // unmapped (old behaviour, unchanged).
  const oppEnt = ESPN_TEAM_IDS[oppKey];
  const oppId = oppEnt ? String(oppEnt[1]) : null;
  for (const e of events) {
    if (!e.finished || e.dateMs > pubTs || e.dateMs < floor) continue;
    const subjHome = e.homeId === subjectId;
    const subjAway = e.awayId === subjectId;
    if (!subjHome && !subjAway) continue;
    const oppName = subjHome ? e.awayName : e.homeName;
    if (oppId !== null) {
      if (String(subjHome ? e.awayId : e.homeId) !== oppId) continue;
    } else if (espnTeamKey(oppName) !== oppKey) continue;
    out.push({ dateMs: e.dateMs, subjGoals: subjHome ? e.homeGoals : e.awayGoals, oppGoals: subjHome ? e.awayGoals : e.homeGoals, id: e.id || null, venue: subjHome ? "home" : "away" });
  }
  return out;
}
// Last N FT matches before pubTs (most recent first). Returns null
// when fewer than N exist (incomplete window — GPT-6.2's test).
function espnLastN(events, pubTs, n) {
  const out = [];
  for (const e of events) {
    if (!e.finished || e.dateMs > pubTs) continue;
    out.push(e);
    if (out.length >= n) break;
  }
  return out.length >= n ? out : null;
}
function espnFormOf(matches, teamId) {
  let w = 0, d = 0, l = 0;
  for (const e of matches) {
    const g = e.homeId === teamId ? e.homeGoals : e.awayGoals;
    const o = e.homeId === teamId ? e.awayGoals : e.homeGoals;
    if (g > o) w++; else if (g === o) d++; else l++;
  }
  return { wins: w, draws: d, losses: l, played: matches.length };
}
// FotMob fallback for ONE fixture: the day-bundle route has no team
// schedule, so the fixture is findable only when the draft gives an
// exact day (dateMentionsIn) or it is within today/yesterday
// (fmSearchDates). Returns {found, fetchFailed, dateMs, firstGoals,
// otherGoals} — goals from the FIRST team's perspective.
async function fmFixtureFor(env, firstLatin, otherLatin, pubTs, claimDay, claimMonth) {
  let dates;
  if (claimDay && claimMonth) {
    let y = new Date(pubTs).getUTCFullYear();
    let d = new Date(Date.UTC(y, claimMonth - 1, claimDay));
    if (d.getTime() > pubTs + 86400000) d = new Date(Date.UTC(y - 1, claimMonth - 1, claimDay));
    dates = [fmDateStr(d), fmDateStr(new Date(d.getTime() - 86400000)), fmDateStr(new Date(d.getTime() + 86400000))];
  } else {
    dates = fmSearchDates(pubTs);
  }
  const r = await fmFindMatchEntry(env, firstLatin, otherLatin, dates);
  if (!r.entry) return { found: false, fetchFailed: r.fetchFailed };
  const e = r.entry;
  if (e.status?.finished !== true) return { found: false, fetchFailed: false };
  const hs = e.home?.score, as = e.away?.score;
  if (typeof hs !== "number" || typeof as !== "number") return { found: false, fetchFailed: false };
  const fk = fmTeamKey(firstLatin).k, ok = fmTeamKey(otherLatin).k;
  const eh = fmTeamKey(e.home?.name || "").k, ea = fmTeamKey(e.away?.name || "").k;
  const pref = (a, b) => a && b && (a === b || a.startsWith(b + " ") || b.startsWith(a + " "));
  let firstGoals, otherGoals;
  if (pref(eh, fk) && pref(ea, ok)) { firstGoals = hs; otherGoals = as; }
  else if (pref(eh, ok) && pref(ea, fk)) { firstGoals = as; otherGoals = hs; }
  else return { found: false, fetchFailed: false };
  const ds = String(r.entryDate || "");
  const dm = ds.length === 8 ? Date.UTC(+ds.slice(0, 4), +ds.slice(4, 6) - 1, +ds.slice(6, 8), 12) : pubTs;
  return { found: true, fetchFailed: false, dateMs: dm, firstGoals, otherGoals };
}
// The month (and day, when given) a claim asserts, from a bare
// marker-carrying month or a day+month mention. -> {month, day} | null.
function claimMonthIn(clause) {
  const dm = dateMentionsIn(clause || "");
  for (const d of dm) if (d.month) return { month: d.month, day: d.day };
  const bm = bareMonthsIn(clause || "");
  if (bm.length) return { month: bm[0].month, day: null };
  return null;
}
function monthMatches(dateMs, claimMonth) {
  const d = new Date(dateMs);
  if (d.getUTCMonth() + 1 !== claimMonth.month) return false;
  if (claimMonth.day && d.getUTCDate() !== claimMonth.day) return false;
  return true;
}
// The winner a claim asserts: Arabic id, null for a claimed draw,
// undefined when the claim asserts no winner (no verb, no score
// orientation). Oriented cross-clause claims carry firstId = winner.
function claimWinner(c) {
  const cl = c.clause || "";
  if (c.oriented) return c.firstId;
  const win = AR_WIN_VERB_RE.test(cl), lose = AR_LOSE_VERB_RE.test(cl);
  const other = c.pair.find((id) => id !== c.firstId);
  if (win && !lose) return c.firstId;
  if (lose && !win) return other;
  if (/تعادل/.test(cl)) return null;
  if (c.score) {
    if (c.score.a > c.score.b) return c.firstId;
    if (c.score.b > c.score.a) return other;
    return null;
  }
  return undefined;
}
// Man City gate v2 (2026-11-29, trio TQ1): the structured score
// facts for ONE fixture, from the claim's first-team perspective.
// ref is an oriented fixture {dateMs, firstGoals, otherGoals, id,
// venue} — id/venue may be null on the FotMob leg (no event id,
// no venue in the day-bundle route); a missing field is null, never
// invented. winner is the first team's Arabic id, the opponent's id,
// or the literal "draw".
function scoreFactsFor(c, ref, source) {
  if (!ref) return null;
  const other = c.pair.find((id) => id !== c.firstId) || c.pair[0];
  const winner = ref.firstGoals > ref.otherGoals ? c.firstId : ref.otherGoals > ref.firstGoals ? other : "draw";
  return {
    kind: "score", team: c.firstId, opponent: other,
    fixture_date: new Date(ref.dateMs).toISOString().slice(0, 10),
    venue: ref.venue || null,
    score_for: ref.firstGoals, score_against: ref.otherGoals,
    winner, claimed_raw: c.clause || "",
    source, source_event_id: ref.id || null,
    fetched_at: new Date().toISOString(),
  };
}
// Pure verification of a claim against candidate fixtures (newest
// first, each {dateMs, firstGoals, otherGoals} from the firstId
// team's perspective). Direction first, then score multiset, then
// month — the month is checked against a SCORE-MATCHING fixture when
// one exists (Opus #6), not blindly against the newest. Returns
// {ok:true, facts, shootout?} on pass or {reason, bad, facts} on
// fail (2026-11-29, Man City gate v2: facts ride on BOTH paths so
// the ladder's retry can use them; source is the leg that resolved
// the fixture, "espn" or "fotmob").
function checkClaimVsFixtures(c, fixtures, claimMonth, shootout, source) {
  if (!fixtures || !fixtures.length) return { reason: "result_unresolved", bad: ["no-fixture:" + c.pair.join("|")], facts: null };
  if (shootout) {
    // The shootout TALLY is not an FT score and the shootout winner
    // is not decidable from the schedule (no shootout detail in the
    // payload): verify the premise instead — the match must have been
    // level at FT for penalties to happen — plus the month when given.
    // The tally and the shootout winner are unverified in v1 (the
    // caller logs shootout_tally_unverified).
    // w71-F02: use a draw in the claimed month when one is given (else
    // any draw), mirroring the matching.some(...) month logic — the newest
    // fixture can be a league meeting, not the cup tie the claim is about.
    // Falls back to fixtures[0] when no draw exists, preserving the old
    // failure shape.
    const ref = (claimMonth
      ? fixtures.find((f) => f.firstGoals === f.otherGoals && monthMatches(f.dateMs, claimMonth))
        || fixtures.find((f) => f.firstGoals === f.otherGoals)
      : fixtures.find((f) => f.firstGoals === f.otherGoals))
      || fixtures[0];
    if (ref.firstGoals !== ref.otherGoals) {
      return { reason: "result_score_mismatch", bad: ["shootout:" + c.pair.join("|") + " ft " + ref.firstGoals + "-" + ref.otherGoals + " not a draw"], facts: scoreFactsFor(c, ref, source) };
    }
    if (claimMonth && !monthMatches(ref.dateMs, claimMonth)) {
      return { reason: "result_month_mismatch", bad: ["month:" + c.pair.join("|") + " claimed " + claimMonth.month + (claimMonth.day ? "/" + claimMonth.day : "") + " fixture " + new Date(ref.dateMs).toISOString().slice(0, 10)], facts: scoreFactsFor(c, ref, source) };
    }
    return { ok: true, facts: scoreFactsFor(c, ref, source), shootout: true };
  }
  const scoreMatch = (f) => {
    if (c.score) {
      const a = [c.score.a, c.score.b].sort((x, y) => x - y);
      const b = [f.firstGoals, f.otherGoals].sort((x, y) => x - y);
      return a[0] === b[0] && a[1] === b[1];
    }
    if (c.teamGoals !== null && c.teamGoals !== undefined) {
      const g = c.goalsId === c.firstId ? f.firstGoals : f.otherGoals;
      return g === c.teamGoals;
    }
    return false;
  };
  const matching = fixtures.filter(scoreMatch);
  const hasScore = !!(c.score || (c.teamGoals !== null && c.teamGoals !== undefined));
  if (hasScore && !matching.length) {
    const latest = fixtures[0];
    return { reason: "result_score_mismatch", bad: ["score:" + c.pair.join("|") + " claimed " + (c.score ? c.score.a + "-" + c.score.b : c.teamGoals + " goals") + " latest " + latest.firstGoals + "-" + latest.otherGoals], facts: scoreFactsFor(c, latest, source) };
  }
  // w71-F01: prefer the score-matching fixture whose month matches the
  // claimed month (same Opus #6 principle as the month check below) — the
  // newest score-matching fixture can be the WRONG meeting when two
  // same-scoreline fixtures vs the same opponent have opposite winners.
  // Falls back to the newest when none matches; no-month behaviour is
  // unchanged.
  const ref = (claimMonth && matching.length
    ? matching.find((f) => monthMatches(f.dateMs, claimMonth)) || matching[0]
    : matching.length ? matching[0] : fixtures[0]);
  const claimedWinner = claimWinner(c);
  if (claimedWinner !== undefined) {
    const other = c.pair.find((id) => id !== c.firstId);
    const realWinner = ref.firstGoals > ref.otherGoals ? c.firstId : ref.otherGoals > ref.firstGoals ? other : null;
    if (claimedWinner !== realWinner) {
      return { reason: "result_inverted", bad: ["winner:" + c.pair.join("|") + " claimed " + (claimedWinner || "draw") + " real " + (realWinner || "draw")], facts: scoreFactsFor(c, ref, source) };
    }
  }
  if (claimMonth) {
    const okMonth = matching.length
      ? matching.some((f) => monthMatches(f.dateMs, claimMonth))
      : monthMatches(ref.dateMs, claimMonth);
    if (!okMonth) {
      return { reason: "result_month_mismatch", bad: ["month:" + c.pair.join("|") + " claimed " + claimMonth.month + (claimMonth.day ? "/" + claimMonth.day : "") + " fixture " + new Date(ref.dateMs).toISOString().slice(0, 10)], facts: scoreFactsFor(c, ref, source) };
    }
  }
  return { ok: true, facts: scoreFactsFor(c, ref, source) };
}
// Verify ONE pair-2 scoreline claim. Returns {ok:true, source,
// shootout, facts} on pass, {reason, bad, source, facts} on fail,
// or {reason:"result_nodata"/"result_unresolved", facts:null} when
// no fixture can be resolved. Fixture search: ESPN schedules for the
// firstId team (or the other team when the first is unmapped),
// latest FT vs the opponent within 90 days; FotMob fallback when
// ESPN cannot resolve. facts is null exactly when no fixture was
// resolved (2026-11-29, Man City gate v2, trio TQ1).
async function verifyScoreClaim(env, c, pubTs) {
  const firstId = c.firstId, otherId = c.pair.find((id) => id !== firstId) || c.pair[0];
  const latFirst = arToLatinTeamMap().get(firstId), latOther = arToLatinTeamMap().get(otherId);
  if (!latFirst || !latOther) return { reason: "result_unresolved", bad: ["unmapped-team:" + (latFirst ? otherId : firstId)], facts: null };
  const claimMonth = claimMonthIn(c.clause);
  const shootout = /ركلات الترجيح|ركلات الجزاء|بركلات/.test(c.clause);
  let espnMapped = false, espnDown = false;
  for (const [subjId, subjLatin, oppLatin] of [[firstId, latFirst, latOther], [otherId, latOther, latFirst]]) {
    const sched = await espnTeamSchedules(env, subjLatin);
    if (!sched.mapped) continue;
    espnMapped = true;
    if (sched.down) { espnDown = true; continue; }
    const fixtures = espnFixturesVs(sched.events, sched.id, espnTeamKey(oppLatin), pubTs);
    if (!fixtures.length) continue;
    const oriented = fixtures.map((f) => {
      const subjIsFirst = subjId === firstId;
      return { dateMs: f.dateMs, firstGoals: subjIsFirst ? f.subjGoals : f.oppGoals, otherGoals: subjIsFirst ? f.oppGoals : f.subjGoals, id: f.id || null, venue: subjIsFirst ? (f.venue || null) : (f.venue === "home" ? "away" : f.venue === "away" ? "home" : null) };
    });
    const r = checkClaimVsFixtures(c, oriented, claimMonth, shootout, "espn");
    if (r.ok) return { ok: true, source: "espn", shootout: !!r.shootout, facts: r.facts };
    return { ...r, source: "espn" };
  }
  const fm = await fmFixtureFor(env, latFirst, latOther, pubTs, claimMonth?.day || null, claimMonth?.month || null);
  if (fm.found) {
    const r = checkClaimVsFixtures(c, [{ dateMs: fm.dateMs, firstGoals: fm.firstGoals, otherGoals: fm.otherGoals, id: null, venue: null }], claimMonth, shootout, "fotmob");
    if (r.ok) return { ok: true, source: "fotmob", shootout: !!r.shootout, facts: r.facts };
    return { ...r, source: "fotmob" };
  }
  if (fm.fetchFailed || espnDown) return { reason: "result_nodata", bad: ["both-down"], facts: null };
  return { reason: "result_unresolved", bad: ["no-fixture:" + c.pair.join("|")], facts: null };
}
// A number token near a result verb that no parser resolved
// (Opus-2 (a)): digits or number words, excluding form windows
// ("N مباريات") and date mentions. Returns the token or null.
function unparsedNumberIn(clause) {
  let s = normDigitsStr(clause || "");
  s = s.replace(/في\s+(?:آخر|أخر)\s+\S+\s+مبار(?:يات|اة)|(?:آخر|أخر)\s+\S+\s+مبار(?:يات|اة)/g, " ");
  s = s.replace(/\d{1,2}\s+(?:من\s+)?(?:يناير|فبراير|مارس|أبريل|إبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر|نوفمبر|ديسمبر)/g, " ");
  const toks = [...s.matchAll(/[\p{L}0-9]+/gu)].map((m) => m[0]);
  for (const t of toks) if (/^\d+$/.test(t)) return t;
  const words = Object.keys(AR_WORD_NUMS).filter((w) => !LIVE_ORDINAL_WORDS.has(w));
  // Number words arrive with the ب prefix ("بثلاثة") and the و
  // conjunction ("وربع") — strip both before the lookup, exactly as
  // the scorer does. A fraction word ("ربع"/"نصف"/"ثلث") after a goal
  // count is unparseable as a scoreline by definition.
  const bare = (t) => t.replace(/^[وب]+/, "");
  for (const t of toks) if (words.includes(bare(t))) return t;
  // w72-F01: a fraction word followed by النهائي/نهائي is a knockout-round
  // name (ربع النهائي / نصف النهائي), not a number — skip it. A fraction
  // after a goal count ("بثلاثة أهداف وربع") is still caught (the
  // number-word branch above catches "بثلاثة" first in any case).
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (!["ربع", "نصف", "ثلث"].includes(bare(t))) continue;
    const next = toks[i + 1];
    if (next && ["النهائي", "نهائي"].includes(bare(next))) continue;
    return t;
  }
  return null;
}
// Form/streak claims (R3/R4): "فوزاً واحداً فقط في سبع مباريات",
// "ثلاثة انتصارات في آخر سبع مباريات", "دون فوز في آخر N مباريات",
// "بلا هزيمة في N مباريات متتالية", "فاز في N مباريات متتالية".
// Returns [{clause, teamId, outcome, count, window, location}].
// outcome: "wins" | "losses" | "draws"; count null = unparseable
// (the gate fails it closed). A window + scoring words but no
// outcome noun ("سجل في آخر سبع مباريات") is NOT a form claim.
const FORM_OUTCOME_NOUNS = [
  { re: /فوزين|انتصارين|فوز|انتصار/, outcome: "wins" },
  // w72-F02: broken plurals هزائم/خسائر added — هزيمة/خسارة are not
  // substrings of them (unlike the wins/draws plurals), so a stated
  // losses count was invisible to the loop below.
  { re: /هزيمتين|خسارتين|هزائم|خسائر|هزيمة|خسارة/, outcome: "losses" },
  { re: /تعادلين|تعادل/, outcome: "draws" },
];
function extractFormClaims(headline, body) {
  const out = [];
  const text = (headline || "") + "\n" + (body || "");
  const draftFirst = (arTeamPositions(text)[0] || {}).id || null;
  const parts = [{ name: "headline", text: headline || "" }, { name: "body", text: body || "" }];
  for (const { name, text: partText } of parts) {
    const clauses = String(partText).split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
    for (const cl of clauses) {
      const wm = cl.match(/(?:آخر|أخر)\s+(مباراتين)|(?:آخر|أخر)\s+(مباراة)|في\s+(?:آخر|أخر)\s+(\S+)\s+مبار(?:يات|اة)|(?:آخر|أخر)\s+(\S+)\s+مبار(?:يات|اة)|في\s+(\S+)\s+مبار(?:يات|اة)\s+الأخيرة|في\s+(\S+)\s+مبار(?:يات|اة)\s+متتالية|في\s+(?!آخر|أخر)(\S+)\s+مبار(?:يات|اة)/);
      if (!wm) continue;
      // w72-F03: number-less dual مباراتين (window 2, wm[1]) and singular
      // مباراة (window 1, wm[2]) — the word itself is the group. The
      // bare `في (\S+) مباراة` alternative carries a (?!آخر|أخر) guard so it
      // cannot misfire on them (it would read "آخر" as the number).
      const window = wm[1] ? 2 : wm[2] ? 1 : liveGoalsCount(wm[3] || wm[4] || wm[5] || wm[6] || wm[7]);
      if (window === null || window <= 0) continue;
      const noWindow = cl.replace(wm[0], " ");
      const teams = arTeamPositions(cl);
      const teamId = teams.length ? teams[0].id : draftFirst;
      if (/متتالية/.test(cl)) {
        if (/فاز|فازت|انتصر|انتصرت/.test(noWindow)) { out.push({ clause: cl, teamId, outcome: "wins", count: window, window, location: name }); continue; }
        if (/لم\s+يخسر|لم\s+تخسر|لم\s+يخسروا/.test(noWindow)) { out.push({ clause: cl, teamId, outcome: "losses", count: 0, window, location: name }); continue; }
      }
      // w72-F03: a number-less window (آخر مباراتين / آخر مباراة) with a
      // win verb alone asserts the streak (wins 2/2 or 1/1), mirroring
      // the متتالية branch above — without it the clause yields no
      // claim at all. The \s+ before مباراة keeps "آخر المباراة"
      // (late in the match, not a window) out.
      if ((wm[1] || wm[2]) && /فاز|فازت|انتصر|انتصرت/.test(noWindow)) { out.push({ clause: cl, teamId, outcome: "wins", count: window, window, location: name }); continue; }
      const zm = noWindow.match(/(?:دون|بلا|بدون|من دون)\s+(فوز|انتصار|هزيمة|خسارة|تعادل)/) || noWindow.match(/لم\s+يحقق\s+(?:\S+\s+){0,3}أي\s+(فوز|انتصار)/);
      if (zm) {
        const outcome = /فوز|انتصار/.test(zm[1]) ? "wins" : /هزيمة|خسارة/.test(zm[1]) ? "losses" : "draws";
        out.push({ clause: cl, teamId, outcome, count: 0, window, location: name });
        continue;
      }
      // w72-F02: collect every outcome noun first, then bound each
      // outcome's count windows by its neighbouring outcome nouns and by
      // the و conjunction joining them — a count cannot leak across
      // outcomes in a mixed clause (the old whole-clause fallbacks
      // attributed "تعادلين" to losses, and the old after-window stole
      // "ثلاث" from the next outcome). Unparseable counts stay null,
      // and verifyFormClaim fails them closed.
      // before: only the tail after the last و can hold this outcome's
      // count — anything before it belongs to an earlier phrase.
      // after: cut at the first و that introduces the next outcome's
      // count phrase (a parseable number) — but never at a و that is
      // the first letter of a count word itself ("واحداً").
      const cutAfterWaw = (s) => {
        const re = / و(\S+)/g;
        let m;
        while ((m = re.exec(s)) !== null) {
          if (liveGoalsCount(stripArPrefix(m[1])) !== null) return s.slice(0, m.index);
        }
        return s;
      };
      const found = [];
      for (const { re, outcome } of FORM_OUTCOME_NOUNS) {
        const m = noWindow.match(re);
        if (!m) continue;
        found.push({ outcome, text: m[0], idx: noWindow.indexOf(m[0]) });
      }
      found.sort((a, b) => a.idx - b.idx);
      for (let fi = 0; fi < found.length; fi++) {
        const { outcome, text, idx } = found[fi];
        const prevEnd = fi > 0 ? found[fi - 1].idx + found[fi - 1].text.length : 0;
        const nextStart = fi + 1 < found.length ? found[fi + 1].idx : noWindow.length;
        const beforeRaw = noWindow.slice(Math.max(prevEnd, idx - 24), idx);
        const wBefore = beforeRaw.lastIndexOf(" و");
        const before = wBefore === -1 ? beforeRaw : beforeRaw.slice(wBefore + 2);
        const afterRaw = noWindow.slice(idx + text.length, Math.min(nextStart, idx + text.length + 24));
        const after = cutAfterWaw(afterRaw);
        let count = liveGoalsCount(before);
        if (count === null) count = liveGoalsCount(after);
        if (count === null) {
          // liveGoalsCount cannot parse "one": stripArPrefix eats the
          // leading و of "واحد/واحداً" (conjunction rule), and duals
          // are not number words — handle both shapes here. Same for
          // the count words مرتين/مرة ("twice"/"once"), which appear
          // after the noun instead of inside it ("تعادل مرتين").
          // All fallbacks test only this outcome's bounded segment
          // (before + noun + after), never the whole clause.
          const seg = before + text + after;
          if (/(فوزين|انتصارين|هزيمتين|خسارتين|تعادلين)/.test(seg)) count = 2;
          else if (/(?:^|\s)مرتين(?:\s|[،.!؟\n]|$)/.test(after) || /(?:^|\s)مرتين(?:\s|[،.!؟\n]|$)/.test(before)) count = 2;
          else if (/(?:^|\s)مرة(?:\s|[،.!؟\n]|$)/.test(after) || /(?:^|\s)مرة(?:\s|[،.!؟\n]|$)/.test(before)) count = 1;
          else if (/(?:^|\s)(واحداً|واحدا|واحد|واحدة|وحيداً|وحيدا|وحيد|وحيدة)(?:\s|[،.!؟\n]|$)/.test(after) || /(?:^|\s)(واحداً|واحدا|واحد|واحدة|وحيداً|وحيدا|وحيد|وحيدة)(?:\s|[،.!؟\n]|$)/.test(before)) count = 1;
        }
        out.push({ clause: cl, teamId, outcome, count, window, location: name });
      }
    }
  }
  return out;
}
// Man City gate v2 (2026-11-29, trio TQ1): the structured form
// facts for ONE window — the TRUE counts from the same matches
// array espnFormOf counted, most recent first. sequence is e.g.
// "WWDLW" (W/D/L per fixture, most recent first); as_of is the ISO
// date of the latest fixture counted.
function formFactsFor(f, matches, espnTeamId, got) {
  if (!matches || !matches.length) return null;
  const seq = matches.map((e) => {
    const g = e.homeId === espnTeamId ? e.homeGoals : e.awayGoals;
    const o = e.homeId === espnTeamId ? e.awayGoals : e.homeGoals;
    return g > o ? "W" : g === o ? "D" : "L";
  }).join("");
  return {
    kind: "form", team: f.teamId, window: f.window,
    wins: got.wins, draws: got.draws, losses: got.losses,
    sequence: seq, as_of: new Date(matches[0].dateMs).toISOString().slice(0, 10),
    claimed_raw: f.clause || "", source: "espn",
    fetched_at: new Date().toISOString(),
  };
}
// Verify ONE form claim against the ESPN schedules (FotMob has no
// schedule endpoint, so an unmapped team's form is unverifiable).
// Pass when EITHER the all-competitions window OR the league-only
// window matches exactly (Opus's either/or). Returns null (pass) or
// {reason, bad, source, facts} — facts is the TRUE form (TQ1) on a
// count mismatch, null when nothing was resolved.
async function verifyFormClaim(env, f, pubTs) {
  if (f.count === null || f.count === undefined) return { reason: "result_unresolved", bad: ["unparsed-form:" + f.outcome + "/" + f.window], facts: null };
  if (!f.teamId) return { reason: "result_unresolved", bad: ["form-no-team"], facts: null };
  const latin = arToLatinTeamMap().get(f.teamId);
  if (!latin) return { reason: "result_unresolved", bad: ["unmapped-team:" + f.teamId], facts: null };
  const sched = await espnTeamSchedules(env, latin);
  if (!sched.mapped) return { reason: "result_unresolved", bad: ["form-unmapped:" + f.teamId], facts: null };
  if (sched.down) return { reason: "result_nodata", bad: ["both-down"], facts: null };
  const allComp = espnLastN(sched.events, pubTs, f.window);
  const leagueOnly = espnLastN(sched.domesticEvents, pubTs, f.window);
  if (!allComp && !leagueOnly) return { reason: "result_unresolved", bad: ["incomplete-window:" + f.window], facts: null };
  const match = (matches) => matches && espnFormOf(matches, sched.id)[f.outcome] === f.count;
  if (match(allComp) || match(leagueOnly)) return { ok: true, source: "espn" };
  const used = allComp || leagueOnly;
  const got = espnFormOf(used, sched.id);
  return { reason: "form_count_mismatch", bad: ["form:" + f.teamId + " " + f.outcome + "=" + f.count + "/" + f.window + " got " + JSON.stringify(got)], facts: formFactsFor(f, used, sched.id, got) };
}
// R5 manager+club pairs (v1): only managers VERIFIED live are
// checkable. Enzo Maresca = Manchester City manager since 29 Jun
// 2026 (Jenny, live: Al Jazeera + Reuters + Premier League official,
// 29 Nov 2026). No live manager source exists in the worker: ESPN
// teams/382 returns coaches:null, FotMob /api/teams 404s — so R5 is
// a verified-pairs table, not a lookup. Any other manager is out of
// scope (pass, logged manager_unmapped); a verified manager paired
// with a DIFFERENT club fails closed.
const MANAGER_CLUB_VERIFIED = { "إنزو ماريسكا": "مانشستر سيتي" };
const MANAGER_SHORT = { "ماريسكا": "إنزو ماريسكا" };
function extractManagerClaims(headline, body) {
  const out = [];
  const norm = (s) => String(s || "").replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي");
  const text = (headline || "") + "\n" + (body || "");
  const clauses = String(text).split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  const seen = new Set();
  for (const cl of clauses) {
    const teams = arTeamPositions(cl);
    if (teams.length !== 1) continue; // ambiguous pairing — out of scope
    for (const [full, teamId] of Object.entries(MANAGER_CLUB_VERIFIED)) {
      const names = [full, ...Object.keys(MANAGER_SHORT).filter((k) => MANAGER_SHORT[k] === full)];
      if (!names.some((nm) => norm(cl).includes(norm(nm)))) continue;
      const k = cl + "|" + full;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ clause: cl, manager: full, teamId: teams[0].id, verifiedTeamId: teamId, location: norm(headline || "").includes(norm(cl)) ? "headline" : "body" });
    }
  }
  return out;
}
// Remove the failing clauses from headline/body (Opus strip-and-
// rerun). Returns {headline, body} or null when stripping would
// empty the headline or the body.
function stripResultClaims(headline, body, clauses) {
  // Compare clauses punctuation-insensitively: callers may pass a
  // clause with its trailing period, the split parts never carry one.
  const norm = (s) => String(s).trim().replace(/[.!؟،\n]+$/g, "");
  const drop = new Set((clauses || []).map((c) => norm(c)));
  if (!drop.size) return null;
  // Wave 6 W5-F5 (3 Dec 2026): dropping one failing clause used to
  // re-join EVERY surviving clause with "، ", flattening all periods /
  // ! / ؟ into commas — in the body AND the headline, even though the
  // headline lost no clause. Each surviving clause now keeps its own
  // terminator (and spacing): the text is split into segments that carry
  // their terminator, the failing clauses are dropped, and the survivors
  // are concatenated unchanged.
  const strip = (text) => {
    const segs = String(text || "").match(/[^.!؟؛،\n]+[.!؟؛،\n]*\s*/g) || [];
    return segs.filter((s) => {
      const core = s.replace(/[.!؟؛،\n\s]+$/g, "").trim();
      return core && !drop.has(norm(core));
    }).join("").trim();
  };
  const h = strip(headline), b = strip(body);
  const headlineWas = String(headline || "").trim(), bodyWas = String(body || "").trim();
  if (!h && !b) return null; // nothing left at all
  if (headlineWas && !h) return null; // headline claim stripped -> reject slot (trio rule)
  if (bodyWas && !b) return null; // body emptied -> nothing left to post
  if (h === headlineWas && b === bodyWas) return null; // nothing removed
  return { headline: h, body: b };
}
// Remove a "مع/بقيادة <manager>" attachment (Opus #12: the name is
// stripped from the headline, the rest of the headline survives).
// Returns {headline, body} or null when the name is not detachable.
function stripManagerName(headline, body, manager) {
  const short = Object.keys(MANAGER_SHORT).find((k) => MANAGER_SHORT[k] === manager);
  const names = [manager, short].filter(Boolean).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pat = new RegExp("(?:مع|بقيادة)\\s+(?:" + names.join("|") + ")");
  const stripOne = (text) => {
    if (!pat.test(text || "")) return null;
    const out = String(text).replace(pat, "").replace(/\s{2,}/g, " ").replace(/\s+،/g, "،").trim();
    return out || null;
  };
  const h = stripOne(headline || "");
  if (h !== null) return { headline: h, body: body || "" };
  const b = stripOne(body || "");
  if (b !== null) return { headline: headline || "", body: b };
  return null;
}
function claimLocation(headline, clause) {
  const hClauses = String(headline || "").split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  return hClauses.includes(String(clause || "").trim()) ? "headline" : "body";
}
// The gate. -> {ok:true, checked, claims, source} or
// {ok:false, reason, bad, stripped, facts}. facts is the structured
// truth (TQ1) on a mismatch — null when nothing was resolved
// (unresolved/nodata), which is the single retry-eligibility check.
// checked=false means zero result/form/manager claims (fail-open
// only when there is nothing to verify — Fable's rule). Every verdict
// is logged to the guard log with the slot id (base) — Opus's trace
// requirement.
async function checkResultClaims(env, headline, body, item, pubTs, base = {}) {
  const text = (headline || "") + "\n" + (body || "");
  const draftTeams = arTeamPositions(text);
  const draftIds = [...new Set(draftTeams.map((t) => t.id))];
  const claims = extractScoreClaims(headline, body);
  const formClaims = extractFormClaims(headline, body);
  const mgrClaims = extractManagerClaims(headline, body);
  const sources = new Set();
  let checked = 0;
  let shootoutUnverified = false;
  const fail = (reason, bad, clause, manager, facts) => {
    const location = claimLocation(headline, clause);
    let stripped = null;
    if (location === "body" && clause) stripped = stripResultClaims(headline, body, [clause]);
    else if (manager) stripped = stripManagerName(headline, body, manager);
    log("slot_result_claims", { ...base, ok: false, reason, bad: (bad || []).join(",").slice(0, 200), checked, source: [...sources].join("+") || "none" });
    return { ok: false, reason, bad, stripped, facts: facts || null };
  };
  for (const m of mgrClaims) {
    checked++;
    if (m.teamId !== m.verifiedTeamId) {
      return fail("manager_unverified", ["manager:" + m.manager + " with " + m.teamId + " verified:" + m.verifiedTeamId], m.clause, m.manager, { kind: "manager", manager: m.manager, team: m.verifiedTeamId, claimed_team: m.teamId, source: "verified-table", fetched_at: new Date().toISOString() });
    }
  }
  for (const c of claims) {
    if (c.framing === "half") continue;
    if (c.framing !== "final" && c.framing !== "current" && c.framing !== "score") continue;
    if (!c.pair || c.pair.length < 2) continue;
    if ((c.score === null || c.score === undefined) && (c.teamGoals === null || c.teamGoals === undefined)) {
      if (AR_WIN_VERB_RE.test(c.clause) || AR_LOSE_VERB_RE.test(c.clause)) {
        const num = unparsedNumberIn(c.clause);
        if (num) {
          // 2026-11-29 (Man City gate v2, trio TQ3): the fixture IS
          // known here, only the wording failed to parse — resolve
          // it so the ladder can retry with the true facts. facts
          // null (unresolvable) means no retry, same as unresolved.
          const vr = await verifyScoreClaim(env, c, pubTs);
          if (vr.source) sources.add(vr.source);
          return fail("unparsed_result_claim", ["unparsed:" + num + " in " + c.clause.slice(0, 60)], c.clause, undefined, vr.facts || null);
        }
        // Scoreless result claim ("فاز سيتي على ليفربول", no score):
        // direction is still verifiable below; the missing score is
        // checkResultHasScore's territory, not this gate's.
      }
    }
    const r = await verifyScoreClaim(env, c, pubTs);
    if (r.source) sources.add(r.source);
    if (r.ok) { checked++; if (r.shootout) shootoutUnverified = true; continue; }
    return fail(r.reason, r.bad, c.clause, undefined, r.facts || null);
  }
  const covered = new Set(claims.map((c) => c.clause));
  const allClauses = text.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const cl of allClauses) {
    if (covered.has(cl)) continue;
    const pos = arTeamPositions(cl);
    if (pos.length !== 1) continue;
    if (!AR_WIN_VERB_RE.test(cl) && !AR_LOSE_VERB_RE.test(cl)) continue;
    const digits = scorePairsIn(cl);
    const worded = wordedScoreIn(cl);
    if (!digits.length && !worded) continue;
    // Wave 6 W5-F1: the old code verified this clause ONLY when the
    // draft named exactly 2 teams, so a 3+ team roundup failed the
    // whole gate WITHOUT any verification attempt. Try every other
    // named team as the opponent — verification, not guessing,
    // decides: the first pairing verifyScoreClaim confirms wins, and
    // if none confirms the clause still fails closed. A draft naming
    // only ONE team keeps the old fail-closed result_unresolved: the
    // single-team fail-open question is a trio design decision (the
    // finding flags it), and test-result-claims §9 (e) pins
    // fail-closed for it — so this fix does not touch that case.
    const others = draftIds.filter((id) => id !== pos[0].id);
    if (others.length > 0) {
      const score = digits.length ? { a: digits[0].a, b: digits[0].b } : worded;
      let verified = false;
      let lastFail = null;
      for (const other of others) {
        const c1 = { clause: cl, framing: "score", pair: [pos[0].id, other].sort(), firstId: pos[0].id, score, teamGoals: null, goalsId: null, oriented: false };
        const r = await verifyScoreClaim(env, c1, pubTs);
        if (r.source) sources.add(r.source);
        if (r.ok) { checked++; if (r.shootout) shootoutUnverified = true; verified = true; break; }
        lastFail = r;
      }
      if (!verified) return fail(lastFail.reason, lastFail.bad, cl, undefined, lastFail.facts || null);
      continue;
    }
    return fail("result_unresolved", ["unknown-team:" + pos[0].id], cl);
  }
  for (const f of formClaims) {
    const r = await verifyFormClaim(env, f, pubTs);
    if (r.source) sources.add(r.source);
    if (r.ok) { checked++; continue; }
    return fail(r.reason, r.bad, f.clause, undefined, r.facts || null);
  }
  if (checked === 0) {
    log("slot_result_claims", { ...base, ok: true, checked: false, claims: 0, source: "no-claims" });
    return { ok: true, checked: false, claims: 0, source: "no-claims" };
  }
  log("slot_result_claims", { ...base, ok: true, checked: true, claims: checked, source: [...sources].join("+") || "none", ...(shootoutUnverified ? { shootout_tally_unverified: true } : {}) });
  return { ok: true, checked: true, claims: checked, source: [...sources].join("+") || "none", ...(shootoutUnverified ? { shootout_tally_unverified: true } : {}) };
}

// Pick the HIGHEST-SCORING fresh breaking item: published within
// BREAKING_MAX_AGE_MIN, unseen today, sports-clean, score >=
// BREAKING_MIN_SCORE, and not the same EVENT as a breaking post already
// made today (per-event dedupe — two outlets' wordings of one event
// post once). Ties -> freshest. Returns {picked, seen, unimportant,
// eventDupes, matchDupes} (unimportant = fresh clean items below the
// threshold, eventDupes = fresh important items skipped as same-event
// by title, matchDupes = fresh important items skipped because their
// team pair is already in the 72 h match registry).
async function pickBreakingItem(env, date, nowMs) {
  const tick = Math.floor(nowMs / 300000);
  const feeds = [BREAKING_FEEDS_GN, BREAKING_FEEDS_GN_UEFA,
    BREAKING_FEEDS_A[tick % BREAKING_FEEDS_A.length],
    BREAKING_FEEDS_B[tick % BREAKING_FEEDS_B.length]];
  const league = BREAKING_FOTMOB_LEAGUES[tick % BREAKING_FOTMOB_LEAGUES.length];
  // Parallel: one slow feed must not eat the tick (the LLM still needs ~7 s).
  const settled = await Promise.allSettled([
    ...feeds.map((f) => fetchFeed(f, BREAKING_MAX_ITEMS_PER_FEED).then((items) => items.map((it) => ({ ...it, sourceName: f.name })))),
    fetchFotMobNews(league).then((items) => items.map((it) => ({ ...it, sourceName: "FotMob — " + league.name }))),
  ]);
  let candidates = [];
  for (const r of settled) if (r.status === "fulfilled") candidates.push(...r.value);
  // Newest first (breaking = freshest, not first-unseen).
  candidates.sort((a, b) => breakingAgeMin(a, nowMs) - breakingAgeMin(b, nowMs));
  // F-WAVE F-7 (27 Nov 2026): fail CLOSED on a seen-read error — the
  // same duplicate-post shape as pickFreshItem above (a swallowed KV
  // error left `seen` empty and the top breaking item re-posted).
  let seenRaw;
  try {
    seenRaw = await env.KAHWA_STATE.get(seenKey(date));
  } catch {
    return { picked: null, reason: "seen-kv-unavailable", seen: new Set(), unimportant: 0, eventDupes: 0, matchDupes: 0 };
  }
  // w74-F04: the parse is inside the fail-closed boundary — a corrupt
  // seen payload returns seen-kv-unavailable like a rejected get,
  // instead of throwing out of the pick (dead tick / unhandled 500).
  // A non-array JSON value is corrupt too (same Array.isArray guard
  // wave-6 w48-F01 added at the pickFreshItem site, which returns
  // seen-corrupt there).
  let seen;
  try {
    const parsed = seenRaw ? JSON.parse(seenRaw) : [];
    if (!Array.isArray(parsed)) throw new TypeError("seen payload is not an array");
    seen = new Set(parsed);
  } catch {
    return { picked: null, reason: "seen-kv-unavailable", seen: new Set(), unimportant: 0, eventDupes: 0, matchDupes: 0 };
  }
  // D13: today + yesterday's events (midnight rollover) + the 72 h
  // match registry the slot pick reads (breaking never read it).
  let events;
  try {
    events = await readBreakingEventsWindowStrict(env, date, nowMs);
  } catch {
    return { picked: null, reason: "breaking-events-kv-unavailable", seen, unimportant: 0, eventDupes: 0, matchDupes: 0 };
  }
  const postedMatches = await loadPostedMatches(env, "sports");
  const postedMatchKeys = new Set(postedMatches.map((e) => e.m));
  let best = null, bestScore = -1, unimportant = 0, eventDupes = 0, matchDupes = 0;
  for (const it of candidates) {
    const age = breakingAgeMin(it, nowMs);
    if (age > BREAKING_MAX_AGE_MIN) continue;
    const hash = fnv1a((it.guid || it.link || it.title).trim());
    if (seen.has(hash)) continue;
    if (containsBannedSports(it.title + " " + it.description)) continue;
    const { score, reasons } = scoreBreakingItem(it);
    if (score < BREAKING_MIN_SCORE) { unimportant++; continue; }
    // Per-event dedupe, title layer: compare the CLEANED title (GN
    // " - outlet" suffix stripped, same as the stored titles) against
    // today's + yesterday's posted events. A second wording of a
    // posted event is skipped even though its item hash is new.
    // SHARED STORY-EVENT DEDUPE (fix 2026-11-26): the check is now
    // the shared matcher — same identity (entity + event class, e.g.
    // "fifa|cyberattack") OR title overlap >= 0.7 — over the union
    // window (legacy breaking events + the shared per-page set), so
    // a story a SLOT posted is also blocked here (breaking-after-
    // slot). Pure match posts yield no identity, so the identity
    // layer can never block a goal/HT/FT post; the title layer
    // applies to every candidate exactly as it did before.
    const cleanTitle = cleanBreakingTitle(it.title, it.sourceName);
    const candIdentity = extractStoryIdentity(cleanTitle, it.description);
    if (storyEventMatches(candIdentity, cleanTitle, events, nowMs)) { eventDupes++; continue; }
    // Per-event dedupe, match layer (D13): a result story whose team
    // pair is already in the 72 h registry is the same match even
    // when the wording shares no tokens with the posted title (AR vs
    // EN titles overlap 0). Non-match stories yield null and pass
    // through untouched — same semantics as the slot pick.
    const mk = extractMatchKey(cleanTitle + " " + (it.description || ""), "ar")
      || extractMatchKey(cleanTitle + " " + (it.description || ""), "en");
    if (mk && postedMatchKeys.has(mk)) { matchDupes++; continue; }
    if (score > bestScore || (score === bestScore && (!best || age < best.ageMin))) {
      best = it; bestScore = score;
      best.hash = hash; best.score = score; best.scoreReasons = reasons; best.ageMin = age;
    }
  }
  if (!best) return { picked: null, reason: "no fresh important breaking item", seen, unimportant, eventDupes, matchDupes };
  const title = cleanBreakingTitle(best.title, best.sourceName);
  return { picked: { ...best, title }, seen, unimportant, eventDupes, matchDupes };
}

// Breaking budget: which lane, if any, may post this item?
// Reads the four block counts + flex + major counts for today in
// one parallel batch. Deterministic: same counts + same score +
// same hour -> same lane. Rollover: unspent slots of EARLIER
// blocks become flex capacity, so a quiet morning's slots are not
// wasted — but a burst can never spend a LATER block's slots.
async function breakingBudget(env, date, block) {
  const keys = [0, 1, 2, 3].map((b) => BREAKING_BLOCK_COUNT_KEY(date, b));
  keys.push(BREAKING_FLEX_COUNT_KEY(date), BREAKING_MAJOR_COUNT_KEY(date));
  // w74-F01: fail CLOSED on a KV read failure — a rejected read must
  // not become count 0 (the caps would silently switch off, and the
  // post-increment would then reset the day count to 1). Missing keys
  // still resolve null (fresh day).
  const settled = await Promise.allSettled(keys.map((k) => env.KAHWA_STATE.get(k)));
  for (const r of settled) if (r.status === "rejected") throw new Error("breaking-budget-kv-unavailable");
  const raws = settled.map((r) => r.value);
  const blocks = raws.slice(0, 4).map((r) => Number(r || 0));
  const flex = Number(raws[4] || 0);
  const major = Number(raws[5] || 0);
  const ordinaryTotal = blocks.reduce((a, b) => a + b, 0) + flex;
  const unspentPast = blocks.slice(0, block).reduce((a, c, i) => a + Math.max(0, BREAKING_BLOCK_SLOTS[i] - c), 0);
  const flexCap = BREAKING_FLEX_BASE + unspentPast;
  return { blocks, flex, major, ordinaryTotal, flexCap, block };
}

// Lane for a picked item (score >= BREAKING_MIN_SCORE, fresh).
// MAJOR first (score >= 75, own cap 3/day, bypasses everything);
// then the current block's slots; then flex (shared, rollover,
// daily total backstop). Returns "block" | "flex" | "major" | null.
function breakingLaneFor(score, budget) {
  if (score >= BREAKING_MAJOR_MIN_SCORE && budget.major < BREAKING_MAJOR_MAX_PER_DAY) return "major";
  if (budget.blocks[budget.block] < BREAKING_BLOCK_SLOTS[budget.block]) return "block";
  if (budget.flex < budget.flexCap && budget.ordinaryTotal < BREAKING_MAX_PER_DAY) return "flex";
  return null;
}

async function runBreaking(env, opts = {}) {
  const nowMs = Date.now();
  const now = new Date(nowMs);
  const date = algiersDate(now);
  // Preview mode (GET /breaking-check while BREAKING_ENABLED is
  // off): poll + score + draft and report what WOULD post, without
  // posting. The caller forces the dry-run env (see the endpoint);
  // preview only bypasses the BREAKING_ENABLED gate here.
  const preview = opts.preview === true;
  const base = { breaking: true, at_utc: now.toISOString(), ...(preview ? { preview: true } : {}) };
  if (!preview && (env.BREAKING_ENABLED || "false") !== "true") {
    log("breaking_skip", { ...base, reason: "BREAKING_ENABLED off" });
    return { ok: false, reason: "breaking disabled" };
  }
  // Sports stop (owner order 30 Nov 2026 00:46 CET): breaking posts to
  // the Sports page too, so the same fail-closed gate applies here.
  // Preview mode does not post, so it bypasses this gate exactly like
  // BREAKING_ENABLED above. Flip back to "true" only on the owner's
  // order.
  if (!preview && (env.SPORTS_POST_ENABLED || "false") !== "true") {
    log("breaking_skip", { ...base, reason: "sports-no-publish" });
    return { ok: false, reason: "sports-no-publish" };
  }
  // Budget (cap-exhaustion fix): the cap check happens AFTER the
  // pick, not before — a MAJOR story must be found even on a tick
  // where the ordinary budget is exhausted, so the tick always
  // polls. The LLM is only called when a lane exists (a post will
  // actually happen); a capped ordinary item costs one poll, no LLM.
  const block = breakingBlockOf(now.getUTCHours());
  const { picked, seen, unimportant, eventDupes, matchDupes } = await pickBreakingItem(env, date, nowMs);
  if (!picked) {
    log("breaking_none", { ...base, unimportant: unimportant || 0, event_dupes: eventDupes || 0, match_dupes: matchDupes || 0 });
    return { ok: false, reason: "no fresh breaking item" };
  }
  // w74-F01: an unreadable budget holds the pick (fail closed) — no
  // lane, no post, no counter write.
  let budget;
  try {
    budget = await breakingBudget(env, date, block);
  } catch {
    log("breaking_budget_unavailable", { ...base });
    return { ok: false, reason: "breaking budget unavailable" };
  }
  const lane = breakingLaneFor(picked.score, budget);
  log("breaking_pick", { ...base, score: picked.score, reasons: (picked.scoreReasons || []).join(","), source: picked.sourceName, age_min: Math.round(picked.ageMin * 10) / 10, lane: lane || "none", block, ordinary_total: budget.ordinaryTotal, major: budget.major });
  if (!lane) {
    log("breaking_skip", { ...base, reason: "daily cap reached", block, ordinary_total: budget.ordinaryTotal, major: budget.major });
    return { ok: false, reason: "daily cap reached" };
  }
  // D13: claim the event BEFORE the LLM/post window so a second tick
  // inside it cannot pick the same event. A failed claim put only
  // logs — the post still records the event afterwards.
  // SHARED STORY-EVENT DEDUPE (fix 2026-11-26): the claim carries
  // the title + description so the identity is computed from the
  // full item, not the title alone.
  const claimed = await claimBreakingEvent(env, date, picked.title, picked.hash, nowMs, picked.title + " " + (picked.description || ""));
  if (!claimed) log("breaking_claim_fail", { ...base, title: (picked.title || "").slice(0, 80) });
  const recordKey = BREAKING_RECORD_KEY(date, picked.hash);
  const res = await postPickedItem(env, "sports", date, picked, seen, recordKey,
    { ...base, story_hash: picked.hash }, 1,
    { systemPrompt: LLM_SYSTEM_PROMPT_SPORTS, bannedCheck: containsBannedSports, breakingRewrite: true });
  if (res.ok && res.reason !== "dry-run") {
    // Real post only: increment the lane's own counter (a dry-run /
    // preview never consumes budget). Same read-increment pattern as
    // the old single counter; the 5-min cadence makes concurrent
    // ticks unlikely.
    const laneKey = lane === "major" ? BREAKING_MAJOR_COUNT_KEY(date)
      : lane === "flex" ? BREAKING_FLEX_COUNT_KEY(date)
      : BREAKING_BLOCK_COUNT_KEY(date, block);
    const laneCount = lane === "major" ? budget.major
      : lane === "flex" ? budget.flex
      : budget.blocks[block];
    // w75-F01: a failed lane-count put is logged (mirroring
    // breaking_event_record_fail below) instead of failing silently —
    // the counter is the enforcement mechanism for the daily caps, and
    // Hermes must see the gap. The post itself already happened; the
    // log line is the observability, not a retry.
    await env.KAHWA_STATE.put(laneKey, String(laneCount + 1), { expirationTtl: KV_TTL_SEEN_S }).catch(() => { log("breaking_lane_count_fail", { ...base, lane, lane_key: laneKey }); });
    // Per-event dedupe: record the posted event (cleaned title) so a
    // second outlet's wording of the same event is skipped on later
    // ticks. Real posts only — dry-run / preview record nothing.
    // A failed record put is logged (the claim above already expired
    // or will; Hermes sees the gap instead of it failing silently).
    // SHARED STORY-EVENT DEDUPE (fix 2026-11-26): the record carries
    // the title + description so the identity is computed from the
    // full item; recordBreakingEvent mirrors it into the shared set.
    const recorded = await recordBreakingEvent(env, date, picked.title, picked.hash, picked.title + " " + (picked.description || ""));
    if (!recorded) log("breaking_event_record_fail", { ...base, title: (picked.title || "").slice(0, 80) });
  }
  return res;
}

export default {
  async scheduled(controller, env, ctx) {
    const t = new Date(controller.scheduledTime);
    const hour = t.getUTCHours();
    const minute = t.getUTCMinutes();
    try {
      // BREAKING (sports robot): the 5-minute cron runs the breaking
      // sweep only; the hourly cron keeps the slot routing below.
      // controller.cron is the trigger expression — the :30 firing of
      // the 5-min cron is a DIFFERENT invocation from the hourly cron,
      // so they never collide.
      if (controller.cron === "*/5 * * * *") {
        await runBreaking(env);
        return;
      }
      if (minute === 30 && hour === 5) {
        await healthCheck(env);
      } else if (minute === 30 && hour >= 7 && hour <= 22) {
        // T+30 check for the slot starting this hour (if any) AND
        // T+90 sweep for the slot whose 90-min mark falls this hour
        // (if any), for EVERY page (each page has its own slots —
        // one cron invocation covers all pages for the slot time).
        // NOTE: one invocation now runs up to 6 runSlots
        // sequentially (3 pages x fresh + 3 pages x sweep); the
        // typical case is cheap (KV dedup short-circuit per page,
        // ~0.1 ms each) — only pages CircleCI actually missed do
        // the expensive feed+LLM+post path, and those are also
        // covered individually by cron-job.org's per-page
        // /slot-check jobs (each its own invocation/budget).
        // CPU RISK (2026-11-14, measure after deploy): if all 3
        // pages miss BOTH the fresh and the sweep slot in one hour,
        // 6 full feed+LLM+post paths run in one invocation — the
        // 10 ms CPU cap (1102) may trip. The pre-existing worst
        // case (3 missed pages, one slot) already flirted with it;
        // watch the tail for 1102s in the first dry-run days and
        // split the sweep into its own cron trigger if they appear.
        const fresh = slotForHour(hour);
        if (fresh !== null) for (const page of PAGES) await runSlot(env, page, fresh, "cron");
        const sweep = slotForSweepHour(hour);
        if (sweep !== null && sweep !== fresh) for (const page of PAGES) await runSlot(env, page, sweep, "sweep");
      } else {
        log("scheduled_ignored", { cron: controller.cron, at: t.toISOString() });
      }
    } catch (e) {
      // A cron invocation must never throw silently: log the error so
      // the failure is visible in Workers Logs. The slot is simply
      // retried by the T+90 sweep (idempotent via KV).
      log("scheduled_error", { at: t.toISOString(), error: String(e?.message || e).slice(0, 200) });
    }
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // --- GET /ping: public liveness probe (no auth, no data) ---
    // UptimeRobot free tier treats any non-2xx status as DOWN before
    // keyword matching, so the worker needs one unauthenticated 200
    // endpoint for external monitoring. Returns nothing but {"ok":true}.
    if (request.method === "GET" && url.pathname === "/ping") {
      return Response.json({ ok: true }, { status: 200 });
    }

    // --- GET /search-probe: admin-gated search-leg probe (no post) ---
    // Proves a search leg fires: one search for the page, normalized
    // exactly like the slot fallback, read-only. Never posts.
    // ?leg=keenable (default) or ?leg=serper or ?leg=youcom — same endpoint, no duplicate.
    if (request.method === "GET" && url.pathname === "/search-probe") {
      if (!env.WORKER_ADMIN_KEY || url.searchParams.get("t") !== env.WORKER_ADMIN_KEY) {
        return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      }
      const page = (url.searchParams.get("page") || "news").toLowerCase();
      const leg = (url.searchParams.get("leg") || "keenable").toLowerCase();
      const items = leg === "serper" ? await searchSerper(env, page) : leg === "youcom" ? await searchYoucom(env, page) : await searchKeenable(env, page);
      return Response.json({ ok: true, leg: leg === "serper" ? "serper" : leg === "youcom" ? "youcom" : "keenable", page, count: items.length,
        top: items.slice(0, 3).map((it) => ({ title: it.title, url: it.link, pubDate: it.pubDate })) });
    }

    // --- GET /health: watchdog heartbeat (GLUE.md §3.1) ---
    if (request.method === "GET" && url.pathname === "/health") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      if (!env.KAHWA_STATE) return Response.json({ ok: false, error: "no KV binding" }, { status: 503 });
      const now = Date.now();
      const date = algiersDate(new Date(now));
      const fbBlock = await env.KAHWA_STATE.get("kahwa:fb_block", "json").catch(() => null);
      // Read today's slot keys in one batch: one per (page, slot) —
      // PAGES.length * SLOT_COUNT keys. Counts are parameterized,
      // not hardcoded. Entries are ordered by slot time, then page.
      const entries = [];
      for (let slot = 1; slot <= SLOT_COUNT; slot++) {
        for (const page of PAGES) entries.push({ page, slot });
      }
      const states = await Promise.all(
        entries.map(({ page, slot }) => readSlotState(env, page, date, slot)),
      );
      // A slot is "expected" once its start + 30 min has passed.
      const expected = entries.map(({ slot }) => now > slotStartUtcMs(date, slot) + 30 * 60 * 1000);
      const done = states.map((s) => s?.status === "done" || s?.status === "dry-run-done");
      const todayDone = done.filter(Boolean).length;
      const missedSlots = entries
        .filter((_, i) => expected[i] && !done[i] && states[i]?.status !== "claimed")
        .map(({ page, slot }) => ({ page, slot }));
      const lastDoneIdx = done.lastIndexOf(true);
      const lastSlot = lastDoneIdx >= 0
        ? { date, slot: entries[lastDoneIdx].slot, page: entries[lastDoneIdx].page, leg: states[lastDoneIdx]?.leg || null, at_utc: states[lastDoneIdx]?.updated_utc ? new Date(states[lastDoneIdx].updated_utc).toISOString() : null }
        : null;
      // ok=false only inside the day window (07:00–22:00 UTC): the
      // 10-hour overnight gap (22:00 -> 08:00 CET) is expected, and
      // must not page the owner every night (GLUE.md §5.1). Inside
      // the window, more than 2 slot-times with no success means
      // the stream is dead — with one entry per page per slot time,
      // that is PAGES.length * 2 expected entries since the last
      // success. (Slot-times are now 1 h apart on the interleaved
      // grid, so 2 slot-times is ~2 h of silence, not ~4 h as
      // before — the watchdog alerts sooner, deliberately.)
      const hourUtc = new Date(now).getUTCHours();
      const inDayWindow = hourUtc >= 7 && hourUtc < 22;
      const latestExpectedIdx = expected.lastIndexOf(true);
      const gap = latestExpectedIdx >= 0 && lastDoneIdx >= 0 ? latestExpectedIdx - lastDoneIdx : (latestExpectedIdx >= 0 ? latestExpectedIdx + 1 : 0);
      const ok = !inDayWindow || gap <= PAGES.length * 2;
      return Response.json({
        ok,
        now_utc: new Date(now).toISOString(),
        last_slot: lastSlot,
        today_done: todayDone,
        today_missed: missedSlots.length,
        missed_slots: missedSlots,
        worker: "up",
        publishingEnabled: (env.PUBLISHING_ENABLED || "false") === "true",
        dryRun: (env.DRY_RUN || "true") === "true",
        fbBlocked: !!(fbBlock && fbBlock.until > now),
      });
    }

    // --- GET /slot-check: T+30 backup check (GLUE.md §3.1) ---
    if (request.method === "GET" && url.pathname === "/slot-check") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      const p = parseSlotParams(url);
      if (!p.ok) return Response.json({ ok: false, error: p.error }, { status: 400 });
      let state;
      try {
        state = await readSlotStateStrict(env, p.page, p.date, p.slot);
      } catch {
        // Fail CLOSED (w76-F01): a KV blip must not look like an untouched
        // slot — scheduling a backup run here could double-post.
        return Response.json({ ok: false, error: "slot-state KV read failed" }, { status: 503 });
      }
      const live = isLive(env);
      if (state?.status === "done" || (state?.status === "dry-run-done" && !live)) {
        return Response.json({ slot: p.slot, date: p.date, page: p.page, status: "already-done", leg: state.leg || null, post_id: state.post_id || null });
      }
      if (state?.status === "claimed" && Date.now() - (state.updated_utc || 0) < CLAIM_STALE_MS) {
        // CircleCI is mid-run: the slot is being handled, do not post.
        return Response.json({ slot: p.slot, date: p.date, page: p.page, status: "already-done", leg: state.leg || null, post_id: null });
      }
      // No per-page skip here: runSlot step 3b (HAYA_POST_ENABLED)
      // is the single gate for Haya — "false" returns haya-no-publish
      // with no record, "true" runs the backup like any page.
      // (Before this fix /slot-check hardcoded a Haya refusal, so the
      // cron-job.org check jobs could never recover a missed Haya
      // slot even after the flag flipped to "true".)
      // Slow work after the response (5-second rule): runSlot does
      // the feeds + LLM + Facebook post in waitUntil.
      ctx.waitUntil(runSlot(env, p.page, p.slot, "slot-check", p.date));
      const status = live ? "backup-started" : "backup-dry-run-started";
      return Response.json({ slot: p.slot, date: p.date, page: p.page, status, leg: "workers", post_id: null });
    }

    // --- GET /breaking-check: HTTP trigger for the breaking robot
    // (cron-job.org every 5 min). The Workers Free account is at the
    // 5/5 cron-trigger cap (code 10072), so the */5 trigger cannot
    // land — this endpoint IS the trigger. Auth: ?t=<WORKER_ADMIN_KEY>
    // (same secret as POST /run; goalbot ?t=BULLETIN_TOKEN pattern).
    // Unauthenticated calls do NOTHING (401, no fetch, no LLM, no
    // KV). While BREAKING_ENABLED is off the sweep runs in PREVIEW
    // mode: it polls + scores + drafts and reports what WOULD post,
    // without posting (the env override forces the dry-run path in
    // postPickedItem, exactly like POST /run's dryRun override).
    // When the flags are live, the real sweep runs and may post.
    // Synchronous like POST /run and /chat — the caller needs the
    // result back (feeds ~1-8 s + one LLM call ~2-10 s, inside
    // cron-job.org's 30 s request timeout).
    if (request.method === "GET" && url.pathname === "/breaking-check") {
      if (!env.WORKER_ADMIN_KEY || url.searchParams.get("t") !== env.WORKER_ADMIN_KEY) {
        return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      }
      const preview = (env.BREAKING_ENABLED || "false") !== "true";
      const runEnv = preview ? { ...env, DRY_RUN: "true", PUBLISHING_ENABLED: "false" } : env;
      const res = await runBreaking(runEnv, preview ? { preview: true } : {});
      const ran = res.reason !== "daily cap reached";
      return Response.json({
        ok: res.ok,
        ran,
        posted: res.reason === "posted",
        preview,
        reason: res.reason,
        ...(res.postId ? { post_id: res.postId } : {}),
        ...(res.message ? { message: res.message } : {}),
      });
    }

    // --- POST /mark-done: CircleCI reports a finished slot ---
    if (request.method === "POST" && url.pathname === "/mark-done") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") return Response.json({ ok: false, error: "invalid JSON body" }, { status: 400 });
      const date = typeof body.date === "string" ? body.date : "";
      const slot = strictIntegerParam(body.slot);
      const page = typeof body.page === "string" ? body.page.toLowerCase() : "";
      const status = typeof body.status === "string" ? body.status : "";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ ok: false, error: "date must be YYYY-MM-DD" }, { status: 400 });
      if (!Number.isInteger(slot) || slot < 1 || slot > SLOT_COUNT) return Response.json({ ok: false, error: "slot must be 1.." + SLOT_COUNT }, { status: 400 });
      if (!PAGES.includes(page)) return Response.json({ ok: false, error: "page must be news|sports|haya" }, { status: 400 });
      if (!["done", "dry-run-done", "failed", "claimed"].includes(status)) return Response.json({ ok: false, error: "status must be done|dry-run-done|failed|claimed" }, { status: 400 });
      const key = slotKey(page, date, slot);
      // Never let a late "claimed" or "failed" overwrite a finished slot,
      // and never let a late "dry-run-done" regress a posted ("done") slot.
      let existing;
      try {
        existing = await readSlotStateStrict(env, page, date, slot);
      } catch {
        // Fail CLOSED (w76-F01): a KV blip must not blind this guard —
        // writing over a possibly-finished slot could regress it.
        return Response.json({ ok: false, error: "slot-state KV read failed" }, { status: 503 });
      }
      const finished = existing?.status === "done" || existing?.status === "dry-run-done";
      if (finished && (status === "claimed" || status === "failed" || (status === "dry-run-done" && existing?.status === "done"))) {
        return Response.json({ recorded: false, key, reason: "slot already done" });
      }
      const value = {
        page, status,
        leg: typeof body.leg === "string" ? body.leg : "circleci",
        post_id: typeof body.post_id === "string" ? body.post_id : null,
        story_hash: typeof body.story_hash === "string" ? body.story_hash : null,
        story_title: typeof body.story_title === "string" ? body.story_title : null,
        pipeline_id: typeof body.pipeline_id === "string" ? body.pipeline_id : null,
        updated_utc: Date.now(),
        // A late "done" over a verified "done" must not strip the
        // verification (w76-F03): keep the fb-id proof and the attempt
        // count of the record it refreshes.
        ...(existing?.status === "done" && status === "done" && existing?.verified ? { verified: existing.verified } : {}),
        ...(existing?.status === "done" && status === "done" && existing?.attempts !== undefined ? { attempts: existing.attempts } : {}),
      };
      // Wave 6 W5-F4 (3 Dec 2026): this was the only KV write in the glue
      // endpoints with no try/catch (its own read two lines above IS
      // fail-closed per w76-F01). A write failure threw out of the handler
      // — unhandled 500, slot unrecorded — while the post may already be
      // on Facebook, and the T+90 sweep later re-ran the slot for a
      // second post in the same window. Answer 503 like the read failure
      // so CircleCI can retry.
      try {
        await env.KAHWA_STATE.put(key, JSON.stringify(value), { expirationTtl: KV_TTL_SLOT_S });
      } catch {
        return Response.json({ ok: false, error: "slot-state KV write failed" }, { status: 503 });
      }
      return Response.json({ recorded: true, key });
    }

    // --- GET /slot-state: read-only KV lookup (CircleCI slot gate) ---
    if (request.method === "GET" && url.pathname === "/slot-state") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      const p = parseSlotParams(url);
      if (!p.ok) return Response.json({ ok: false, error: p.error }, { status: 400 });
      let state;
      try {
        state = await readSlotStateStrict(env, p.page, p.date, p.slot);
      } catch {
        // Fail CLOSED (w76-F01): a KV blip must not answer "missing" —
        // the CircleCI gate would proceed on a done/claimed slot.
        return Response.json({ ok: false, error: "slot-state KV read failed" }, { status: 503 });
      }
      if (!state) return Response.json({ slot: p.slot, date: p.date, page: p.page, status: "missing", leg: null, post_id: null, story_hash: null });
      return Response.json({ slot: p.slot, date: p.date, page: p.page, status: state.status, leg: state.leg || null, post_id: state.post_id || null, story_hash: state.story_hash || null, updated_utc: state.updated_utc || null });
    }

    // --- GET /sweep: retry + reconciliation pass (GLUE.md §3.1) ---
    if (request.method === "GET" && url.pathname === "/sweep") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      const date = url.searchParams.get("date") || algiersDate(new Date());
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ ok: false, error: "date must be YYYY-MM-DD" }, { status: 400 });
      const now = Date.now();
      const live = isLive(env);
      const states = await Promise.all(
        PAGES.flatMap((page) =>
          Array.from({ length: SLOT_COUNT }, (_, i) => readSlotStateStrict(env, page, date, i + 1)
            .then((s) => ({ page, slot: i + 1, s }))
            // Fail CLOSED (w76-F01): an unreadable slot is excluded from
            // recovery, never treated as missed — a KV blip must not mass
            // re-fire every past-T+90 slot.
            .catch(() => ({ page, slot: i + 1, s: null, readError: true }))),
        ),
      );
      const readErrors = states.filter((e) => e.readError).map(({ page, slot }) => ({ page, slot }));
      const toRecover = states
        .filter(({ s, slot, readError }) => {
          if (readError) return false;
          // F3 (2026-11-21): a "done" slot is trusted only when the post
          // was VERIFIED on Facebook (verified:"fb-id"). A queued /
          // legacy "done" (scheduler-leg acceptance, never confirmed)
          // is re-checked past T+90 like any missed slot — the 13:30
          // slot (Voholabs id recorded as done, no post on the page)
          // was invisible to the sweep because every "done" was skipped.
          // A "dry-run-done" record blocks only while publishing is OFF
          // (w76-F02): the slot contract and both sibling sites (runSlot,
          // /slot-check) are live-aware — in live mode a dry-run slot never
          // posted, so past T+90 the sweep must select it for recovery
          // instead of dropping it forever.
          if (s?.status === "dry-run-done" && !live) return false;
          if (s?.status === "done" && s?.verified === "fb-id") return false;
          if (s?.status === "claimed" && now - (s.updated_utc || 0) < CLAIM_STALE_MS) return false;
          // Only slots more than 90 minutes past their start.
          return now > slotStartUtcMs(date, slot) + 90 * 60 * 1000;
        })
        .map(({ page, slot }) => ({ page, slot }));
      // Recovery runs after the response (5-second rule); outcomes
      // land in KV and are visible via /health. "still_missed" here
      // = slots still missed at response time.
      if (toRecover.length > 0) ctx.waitUntil(sweepRecover(env, date, toRecover));
      return Response.json({ date, checked: PAGES.length * SLOT_COUNT, recovery_started: toRecover.length, still_missed: toRecover, read_errors: readErrors });
    }

    // --- POST /burst: capacity leg (GLUE.md §3.1) ---
    // Posts up to BURST_MAX_PER_CALL fresh text posts for one page,
    // under the daily cap DAILY_TEXT_CAP_PER_PAGE. This is the
    // HEADROOM above the scheduled 12 slots/day per page: the cap
    // defaults to 12 (the scheduled rate) and is raised only by
    // the owner, deliberately, with measurement. Scale comes from
    // FREQUENCY (cron-job.org firing this endpoint often), not from
    // bigger calls (CPU: ~2–4 ms per post of a 10 ms cap).
    // Answers fast; the posts run after the response via waitUntil.
    // Outcomes land in KV (kahwa:seen: + kahwa:count: — burst:
    // record keys are no longer written, KV reduction 2026-11-26)
    // and are visible via /health. Backoff: runBurst stops at the first
    // failure, the first empty pick, or the cap — it never hammers
    // a failing leg.
    if (request.method === "POST" && url.pathname === "/burst") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") return Response.json({ ok: false, error: "invalid JSON body" }, { status: 400 });
      const page = typeof body.page === "string" ? body.page.toLowerCase() : "";
      const date = typeof body.date === "string" ? body.date : algiersDate(new Date());
      const wanted = strictIntegerParam(body.count);
      if (!PAGES.includes(page)) return Response.json({ ok: false, error: "page must be news|sports|haya" }, { status: 400 });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ ok: false, error: "date must be YYYY-MM-DD" }, { status: 400 });
      if (!Number.isInteger(wanted) || wanted < 1) return Response.json({ ok: false, error: "count must be a positive integer" }, { status: 400 });
      const cap = dailyTextCap(env);
      // Wave 6 W5-F3: plan from the fail-closed count read. A KV
      // rejection / corrupt value is a 503 — the endpoint refuses to
      // plan blind instead of answering burst-started with
      // posted_today:0 during an outage. runBurst's internal re-reads
      // stay on the lenient reader: they are bounded by the
      // already-computed planned count and cannot overshoot it.
      let count;
      try {
        count = await getDailyTextCountStrict(env, page, date);
      } catch (e) {
        return Response.json({ ok: false, error: "daily count unavailable", detail: String(e?.message || e) }, { status: 503 });
      }
      const remaining = Math.max(0, cap - count);
      const planned = Math.min(wanted, burstMaxPerCall(env), remaining);
      if (planned <= 0) {
        return Response.json({ page, date, status: "cap-reached", cap, posted_today: count, requested: wanted, planned: 0 });
      }
      ctx.waitUntil(runBurst(env, page, date, planned));
      return Response.json({ page, date, status: "burst-started", cap, posted_today: count, requested: wanted, planned });
    }

    // --- POST /desk-post: desks leg (GLUE.md §3.1; P12-followup 2026-11-18) ---
    // Posts ONE staged desk story to the News page as a link post:
    // {page:"news", message, link, idempotency_key, desk?, date?,
    //  edition_date?, story_id?}. The caller is the desks workflow
    // (newsroom desk_publish.py stages the drafts); the worker is
    // the only path from a draft to Facebook. Guards, in order:
    // glueAuth -> field validation (400) -> already-posted short-
    // circuit (same idempotency_key never posts twice) -> kill
    // switches + daily desk cap (runDeskPost) -> dry-run record
    // while publishing is OFF -> claim-before-post, fail closed.
    // The message must be Arabic-only (URLs stripped first — the
    // desk format embeds the source URL in the message; a Latin
    // word outside a URL is rejected) and the link must be an
    // official .gov / .gov.cn host. Synchronous: the caller needs
    // the post_id back (like POST /run and /chat, unlike /burst).
    if (request.method === "POST" && url.pathname === "/desk-post") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") return Response.json({ ok: false, error: "invalid JSON body" }, { status: 400 });
      const page = typeof body.page === "string" ? body.page.toLowerCase() : "";
      const date = typeof body.date === "string" ? body.date : algiersDate(new Date());
      const desk = typeof body.desk === "string" ? body.desk.toLowerCase() : "";
      const message = typeof body.message === "string" ? body.message : "";
      const link = typeof body.link === "string" ? body.link : "";
      const idemKey = typeof body.idempotency_key === "string" ? body.idempotency_key : "";
      const editionDate = typeof body.edition_date === "string" ? body.edition_date : "";
      const storyId = typeof body.story_id === "string" ? body.story_id : "";
      if (page !== "news") return Response.json({ ok: false, error: "page must be news (desks are a News programme)" }, { status: 400 });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ ok: false, error: "date must be YYYY-MM-DD" }, { status: 400 });
      if (desk !== "" && desk !== "us" && desk !== "cn") return Response.json({ ok: false, error: "desk must be us|cn" }, { status: 400 });
      if (editionDate !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(editionDate)) return Response.json({ ok: false, error: "edition_date must be YYYY-MM-DD" }, { status: 400 });
      if (!message.trim() || message.length > 4000) return Response.json({ ok: false, error: "message must be a non-empty string of at most 4000 characters" }, { status: 400 });
      const msgOk = deskMessageOk(message);
      if (!msgOk.ok) return Response.json({ ok: false, error: msgOk.error }, { status: 400 });
      if (!link.startsWith("https://") || link.length > 2048 || !deskLinkHostOk(link)) return Response.json({ ok: false, error: "link must be an https URL on an official .gov / .gov.cn host" }, { status: 400 });
      if (!/^desk-[0-9a-f]{20}$/.test(idemKey)) return Response.json({ ok: false, error: "idempotency_key must match desk-<20 hex> (desk_publish.idempotency_key)" }, { status: 400 });
      if (storyId.length > 128) return Response.json({ ok: false, error: "story_id must be at most 128 characters" }, { status: 400 });
      // Already posted? A retry with the same key returns the
      // original post_id and posts nothing — even while live.
      let existing;
      try {
        existing = await env.KAHWA_STATE.get(deskKey(idemKey), "json");
      } catch {
        // Fail CLOSED (w77-F01): a KV read error must not disable the
        // dedup — proceeding would risk a second post of the same story.
        return Response.json({ ok: false, error: "idempotency KV read failed" }, { status: 503 });
      }
      if (existing && existing.status === "done") {
        return Response.json({ page, date, status: "already-posted", post_id: existing.post_id || null, idempotency_key: idemKey });
      }
      // A fresh "claimed" means a concurrent caller is mid-post (w77-F01):
      // do not post a second copy. A stale claim (older than
      // CLAIM_STALE_MS) is a crashed attempt — let runDeskPost re-claim
      // and proceed instead of wedging the key for its 48 h TTL.
      if (existing && existing.status === "claimed" && Date.now() - (existing.updated_utc || 0) < CLAIM_STALE_MS) {
        return Response.json({ page, date, status: "already-claimed", post_id: null, idempotency_key: idemKey });
      }
      const r = await runDeskPost(env, page, date, desk || null, message, link, idemKey, editionDate || null, storyId || null);
      return Response.json(r.body, { status: r.http });
    }

    if (request.method === "POST" && url.pathname === "/run") {
      // Manual run (deploy test / recovery). Protected by a secret
      // that is never in code: wrangler secret put WORKER_ADMIN_KEY.
      const auth = request.headers.get("Authorization") || "";
      if (!env.WORKER_ADMIN_KEY || auth !== `Bearer ${env.WORKER_ADMIN_KEY}`) {
        return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      }
      const body = await request.json().catch(() => ({}));
      const slot = strictIntegerParam(body.slot);
      const page = typeof body.page === "string" ? body.page.toLowerCase() : "news";
      if (!Number.isInteger(slot) || slot < 1 || slot > SLOT_COUNT) {
        return Response.json({ ok: false, error: "slot must be 1.." + SLOT_COUNT }, { status: 400 });
      }
      if (!PAGES.includes(page)) return Response.json({ ok: false, error: "page must be news|sports|haya" }, { status: 400 });
      const dryRun = body.dryRun === true ? true : undefined;
      if (dryRun !== undefined) {
        // One-off override for this call only (does not change env).
        const env2 = { ...env, DRY_RUN: "true" };
        const r = await runSlot(env2, page, slot, "manual");
        return Response.json({ ok: r.ok, ...r });
      }
      const r = await runSlot(env, page, slot, "manual");
      return Response.json({ ok: r.ok, ...r });
    }

    // --- POST /chat: generic LLM chat over the full leg chain (see the
    // header comment above the LLM_CHAT_* constants). Synchronous like
    // POST /run — the caller needs the text back. Auth: glueAuth.
    if (request.method === "POST" && url.pathname === "/chat") {
      const auth = glueAuth(request, env);
      if (!auth.ok) return Response.json({ ok: false, error: auth.error }, { status: auth.status });
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") return Response.json({ ok: false, error: "invalid JSON body" }, { status: 400 });
      const messages = body.messages;
      if (!Array.isArray(messages) || messages.length === 0) return Response.json({ ok: false, error: "messages must be a non-empty array" }, { status: 400 });
      for (const m of messages) {
        if (!m || typeof m !== "object" || typeof m.content !== "string" || !m.content.trim()) return Response.json({ ok: false, error: "each message needs a non-empty string content" }, { status: 400 });
        if (m.role !== undefined && !["system", "user", "assistant", "model"].includes(m.role)) return Response.json({ ok: false, error: "message role must be system|user|assistant|model" }, { status: 400 });
      }
      // Normalize to OpenAI shape for the leg callers ("model" -> "assistant").
      const norm = messages.map((m) => ({ role: m.role === "model" ? "assistant" : (m.role || "user"), content: m.content }));
      let maxTokens = LLM_CHAT_MAX_TOKENS_DEFAULT;
      const maxTokensRaw = strictIntegerParam(body.maxTokens);
      if (Number.isFinite(maxTokensRaw) && maxTokensRaw > 0) maxTokens = Math.min(LLM_CHAT_MAX_TOKENS_MAX, Math.floor(maxTokensRaw));
      let temperature = 0.4;
      if (typeof body.temperature === "number" && Number.isFinite(body.temperature)) temperature = Math.min(1, Math.max(0, body.temperature));
      // Eval-only leg probe (2026-11-22): POST /chat with {"evalLeg":"nim"}
      // runs ONE eval-only leg directly, bypassing the ladder's evalOnly
      // gate for this admin-authenticated request only. No var, no
      // live-traffic effect: the ladder gates (callLLM / callLLMChat /
      // health) are untouched, and only legs with evalOnly:true can be
      // probed. This is the live-firing proof for the NIM chain
      // (nim_model_used in the tail) — the 64-var ceiling leaves no
      // slot for an NIM_EVAL_ONLY var, and /chat has no per-leg switch.
      if (typeof body.evalLeg === "string" && body.evalLeg.trim()) {
        const evalId = body.evalLeg.trim().toLowerCase();
        const evalLegs = llmLegs(env, await loadModelOverrides(env));
        const evalLeg = evalLegs.find((l) => l.id === evalId);
        if (!evalLeg) return Response.json({ ok: false, error: "unknown eval leg", leg: evalId }, { status: 400 });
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
// w74-F01: test-only export for the breaking-budget regression test
// (test-fwave-f7-f18-2026-11-27.mjs). No runtime behaviour.
export { breakingBudget, breakingLaneFor };

// Audit E5+E6 (2026-11-27): news-leg guards — same separate-statement
// convention as the radical fix above, so the existing export list
// stays untouched for rebase.
export { checkAwardNames, checkDuplicatedWords, checkDevelopingStoryFreshness, sameDevelopingStory, checkNamedPersonRequired, checkNameSpelling, checkTopRatedClaim, extractSourceXi, extractDraftXiPlayers, extractSourceRatings, xiNameMatches, hasXiMarker, checkCausalClaims, checkBodyPartGrounding, checkMatchMinute };

// F2 test surface (2026-11-21): named exports for the node test harness
// (test-f2-arabic-ladder.mjs) only. The Worker entrypoint is the default
// export above; these add no runtime behaviour.
export { diagnoseSlotLlm, gradeSlotDiag, parseSlotLlm, validArabicText, arabicRatio, repairLegs, repairSlotLlm, slotLadder, postPickedItem, runSlot, runBurst, runBreaking, pickFreshItem, searchKeenable, searchSerper, parseSerperDate, searchYoucom, parseYoucomSSE, mapYoucomResults, callLLM, llmLegs, loadBreakers, LLM_SLOT_PROMPT, LLM_SLOT_PROMPT_HAYA, LLM_REPAIR_PROMPT, LLM_SYSTEM_PROMPT_SPORTS, SLOT_LADDER_DEADLINE_MS, scoreSlotItem, hasConcreteFact, fnv1a, guardianArticlePhotoFromHtml, fetchGuardianArticlePhoto, upgradeGuardianPhotos, isGuardianItem, checkSlotFacts, checkRestorationVerbs, checkRestorationContext, checkStaleFraming, checkWriterMeaning, isRestorationStory, isDecisionRestoration, normArTokens, slotSourceText, checkArabicTypos, extractMatchKey, extractMatchTeams, isMatchStory, loadPostedMatches, savePostedMatches, normArKey, normLatin, stripArTeamPrefix, arTeamTokens, canonicalizeArNames, checkGenderAgreement, finalizeSlotText, isWomensStory, AR_NAME_FIXES, extractScorerClaims, applyClaimVerdicts, crosscheckBreakingScorers, tokenOverlap, eventMatchesTitle, readBreakingEvents, readBreakingEventsWindow, recordBreakingEvent, claimBreakingEvent, prevAlgiersDate, breakingLatinTeams, fmFindMatch, fmScorerCounts, fmTeamKey, arNameSkeleton, latinNameSkeleton, scorerNamesMatch, foreignScriptLetters, checkScriptPurity, correctNearMissTeamNames, editDistIsOne, checkNationalTeamCountry, detectSourceCountries, checkWomensQualifier, checkYouthLabel, checkGoallessContradiction, checkPointsDeduction, checkBreakingText, checkLiveMatchFacts, extractScoreClaims, wordedScoreIn, liveGoalsCount, goalCountClaimIn, fmFindMatchEntry, fmHalfTimeScore, checkBareMonths, wordNumsIn, allNumsIn, scorePairsIn, dateMentionsIn, bareMonthsIn, checkResultDirection, checkEventDate, checkTransferWindow, checkCurrentScoresFreshness, checkCurrentSituationCoverage, checkTechnicalTermGrounding, checkResultHasScore, checkAppointmentRecency, scoreFraming, writerUserMessage, arToLatinTeamMap, isRoundupDraft, extractStoryIdentity, storyClasses, storyEntity, extractStoryTeams, storySubject, latinTeamTokens, storyEventMatches, isLiveStoryEvent, storyEventAgeMs, readStoryEvents, readStoryEventsStrict, readStoryEventsWindow, readStoryEventsWindowStrict, readStoryEventsForPick, readStoryEventsForWrite, recordStoryEvent, claimStoryEvent, storyEventsKey, STORY_EVENT_MAX_AGE_MS, STORY_EVENTS_MAX };

// N1 fact-date gate (PR #91)
export {
  checkFactDate, stripFactDateMarkers, stripFactDateUnsupported,
  clauseKindAr, enDateClaim, enSeasonsIn, bgNounsIn, factDateMarkersIn,
  nameSkeletonLinks, BG_FACT_NOUNS, FACT_DATE_COUNTERS, bgEnWordHit,
};

// Man City result-claims gate (2026-11-29): test-only named exports
// for test-result-claims-2026-11-29.mjs. No runtime behaviour.
export { checkResultClaims, extractFormClaims, extractManagerClaims, stripResultClaims, stripManagerName, espnTeamKey, espnParseEvent, espnFixturesVs, espnLastN, espnFormOf, checkClaimVsFixtures, claimWinner, claimMonthIn, unparsedNumberIn, ESPN_TEAM_IDS, MANAGER_CLUB_VERIFIED, resultFactsBlock, resultRetryEligible };

// Wave 6 w6w34 (2026-12-01): test-only exports for the template/scheduler
// regression test (test-w6w34-template-sched-2026-12-01.mjs). No runtime behaviour.
export { templateText, schedWebhooks, schedulerLegs };

// Wave 6 w6w02 (1 Dec 2026): test-only export for the isNonSoccerSports
// whole-word regression test (test-isnonsoccer-whole-word-2026-12-01.mjs).
// No runtime behaviour.
export { isNonSoccerSports, NON_SOCCER_SPORTS };

// Round-3 w08 (1 Dec 2026): test-only exports for the w48-F03/w49-F03
// dedup regression test. No runtime behaviour.
export { dedupCandidatePool, dedupKeyFor, normDedupUrl, normDedupTitle };

// Round-3 w08 (1 Dec 2026): test-only export for the w53-F03 desk-post
// regression test. No runtime behaviour.
export { runDeskPost };

// FotMob x-mas header (2026-12-03): test-only named exports for
// test-fotmob-xmas-2026-12-03.mjs. No runtime behaviour.
export { fotmobMd5Hex, fotmobXmas, fotmobRelUrl, fotmobFetch, fotmobRederiveConstants, fotmobXmasConstsNow, fotmobResetXmasState, fmFetchJson, fetchFotMobNews, readCappedText, fetchCappedText };
