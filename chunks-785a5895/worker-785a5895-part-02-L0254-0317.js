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