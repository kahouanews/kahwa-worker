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
  { id: "award", en: [/player of the (?:week|month|season)/i, /wins? (?:an |the )?award/i, /named player/i, /golden boot/i, /ballon d.?or/i], ar: ["أفضل لاعب", "لاعب الأسبوع", "لاعب الشهر", "جائزة", "الكرة الذهبية"] },
  { id: "ban", en: [/\bbanned\b/i, /\bban\b/i, /\bsuspended\b/i, /suspension/i, /points deduction/i, /\bdeducted\b/i, /\bfined\b/i], ar: ["إيقاف", "عقوبة", "عقوبات", "غرامة", "خصم نقاط"] },
  { id: "death", en: [/\bdies\b/i, /\bdeath\b/i, /passes? away/i, /passed away/i, /dead at\b/i], ar: ["وفاة", "توفي", "توفيت"] },
];
// Person-centric classes: the story is about a NAMED person, so the
// identity carries the person's name — two signings by one club on
// one day (deadline day) are two stories, not one. The subject is
// taken from the English title only (Arabic has no capitalisation);
// an Arabic-titled second signing by the same club is over-blocked
// once, which is the documented fail-closed cost of no subject.
const STORY_PERSON_CLASSES = new Set(["transfer", "contract", "injury", "retirement", "sacking", "resignation"]);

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