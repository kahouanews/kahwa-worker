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