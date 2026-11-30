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
  const events = await readBreakingEvents(env, date, nowMs);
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
  const events = await readBreakingEvents(env, date, nowMs);
  const now = new Date(nowMs).toISOString();
  const record = { title: clean, hash: hash || null, at: now };
  // A same-hash claim (written by claimBreakingEvent for this post)
  // is REPLACED by the real record; a real record already present
  // means a rewording was already recorded — no duplicate entry.
  const claimIdx = events.findIndex((ev) => ev && ev.claimed && (ev.hash === (hash || null) || tokenOverlap(clean, ev.title || "") >= BREAKING_EVENT_SIM_THRESHOLD));
  if (claimIdx >= 0) { events[claimIdx] = record; }
  else if (eventMatchesTitle(clean, events, nowMs)) {
    // Already recorded under another wording: still mirror it into
    // the shared set (best-effort) so the slot path sees it.
    await recordStoryEvent(env, "sports", date, { title: clean, hash: hash || null, identity: extractStoryIdentity(identityText || clean, ""), firstPostedMs: nowMs });
    return true;
  }