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
      const mk = extractMatchKey(it.title + " " + (it.description || ""), "en");
      if (mk) {
        it.matchKey = mk;
        if (postedMatchKeys.has(mk)) { log("slot_skip_match_dup", { page, date, key: mk, title: (it.title || "").slice(0, 80) }); continue; }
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
      if (!mk && !extractMatchKey(it.title + " " + (it.description || ""), "ar")) {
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
  const limitMin = isBreaking ? 30 : 240;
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
  const live = isLive(env);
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