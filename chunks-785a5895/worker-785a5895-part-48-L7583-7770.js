  const query = KEENABLE_QUERIES[category] || KEENABLE_QUERIES.news;
  const key = YOUCOM_DAY_KEY + utcDayKey();
  try {
    if ((await budgetRead(env, key)) >= YOUCOM_DAILY_CAP) {
      log("search_youcom_cap", { page, cap: YOUCOM_DAILY_CAP });
      return [];
    }
  } catch { /* cap read is best-effort; proceed */ }
  try {
    const res = await fetch(YOUCOM_MCP_URL, { method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json, text/event-stream", "User-Agent": "kahwa-worker/1.0" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
        params: { name: "you-search", arguments: { query, count: 5, freshness: "day" } } }),
      signal: AbortSignal.timeout(10000) });
    if (!res.ok) { log("search_youcom_fail", { page, status: res.status }); return []; }
    await budgetClaim(env, key, YOUCOM_DAY_TTL_S);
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
function dedupCandidatePool(list) {
  const seenK = new Set();
  const out = [];
  for (const it of list || []) {
    const k = String(it?.guid || it?.link || it?.title || "").trim();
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
  const seen = new Set(seenRaw ? JSON.parse(seenRaw) : []);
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