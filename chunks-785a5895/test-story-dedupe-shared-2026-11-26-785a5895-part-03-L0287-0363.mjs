  check("match FT still picked after a similar-titled preview (match exemption)", r.picked !== null && r.picked.title.includes("Liverpool 2-1 Chelsea"),
    JSON.stringify(r.picked ? r.picked.title : r));
}
{
  // (9b) control: a NON-match item with a similar title is dropped.
  // (No scoreline or result verb in title or description, so the
  // candidate yields no team-pair key and the story check applies.)
  const env = pickEnv();
  await recordStoryEvent(env, "sports", DATE, { title: "Liverpool 2-1 Chelsea: late Salah winner seals Anfield victory", hash: "h1", identity: null, firstPostedMs: Date.now() - 3600 * 1000 });
  feedItems = [{ id: "ft2", t: "Liverpool against Chelsea: Salah late winner at Anfield", d: "Mohamed Salah scored a late winner as Liverpool sealed the points against Chelsea at Anfield, and the club confirmed the result in the Premier League." }];
  const r = await pickFreshItem(env, "sports", DATE);
  check("non-match rewording of a recorded title is dropped (title backstop)", r.picked === null, JSON.stringify(r.picked ? r.picked.title : r));
}
{
  // (10) THE FIFA SCENARIO end-to-end through pickFreshItem:
  // morning breaking record seeded, night feed item fresh + scoring.
  const env = pickEnv();
  const morningHash = fnv1a(AP_TITLE);
  await claimBreakingEvent(env, DATE, AP_TITLE, morningHash, NOW_MORNING, AP_TITLE + " " + AP_DESC);
  await recordBreakingEvent(env, DATE, AP_TITLE, morningHash, AP_TITLE + " " + AP_DESC);
  feedItems = [{ id: "fifa-night", t: NIGHT_ITEM.title, d: NIGHT_ITEM.description, }];
  const r = await pickFreshItem(env, "sports", DATE);
  check("FIFA night slot pick DROPPED after the morning breaking record (end-to-end pick)", r.picked === null && r.reason === "no fresh news item",
    JSON.stringify({ picked: r.picked ? r.picked.title : null, reason: r.reason }));
  check("no Graph post was attempted for the dropped pick", graphPosts.length === 0, String(graphPosts.length));
}
{
  // (10b) control: same night item, no morning record -> picked.
  const env = pickEnv();
  feedItems = [{ id: "fifa-night", t: NIGHT_ITEM.title, d: NIGHT_ITEM.description, }];
  const r = await pickFreshItem(env, "sports", DATE);
  check("FIFA night item picked when nothing was posted before (control)", r.picked !== null && r.picked.storyIdentity === "fifa|cyberattack",
    JSON.stringify(r.picked ? { title: r.picked.title, storyIdentity: r.picked.storyIdentity } : r));
}
{
  // (11) FAIL CLOSED: a dead dedupe store holds the slot.
  // F-WAVE F-7 (27 Nov 2026): the `seen` read now fails closed FIRST
  // ("seen-kv-unavailable") — before the story-events read — so the
  // pinned reason changed; the hold itself is unchanged.
  const env = failingEnv();
  env.PUBLISHING_ENABLED = "true"; env.DRY_RUN = "false"; env.TEXT_ONLY = "true";
  feedItems = [];
  const r = await pickFreshItem(env, "sports", DATE);
  check("KV down -> pickFreshItem holds with seen-kv-unavailable (fail closed)",
    r.picked === null && r.reason === "seen-kv-unavailable", JSON.stringify(r));
}
{
  // (12) POST-TIME BACKSTOP through postPickedItem (Haya single-call
  // path — same check code as the Sports ladder path, which runs it
  // after the ladder): seeded event -> story-dup, no publish.
  const env = pickEnv();
  await recordStoryEvent(env, "haya", DATE, { title: AP_TITLE, hash: fnv1a(AP_TITLE), identity: "fifa|cyberattack", firstPostedMs: Date.now() - 3600 * 1000 });
  graphPosts = [];
  const picked = { hash: fnv1a(NIGHT_ITEM.title), title: NIGHT_ITEM.title, description: NIGHT_ITEM.description, sourceName: "test", pubDate: NIGHT_ITEM.pubDate };
  const r = await postPickedItem(env, "haya", DATE, picked, new Set(), "slot:haya:2026-11-26:9",
    { page: "haya", date: DATE, slot: 9 }, 1, {});
  check("post-time backstop drops the dup (story-dup, no publish)", r.ok === false && r.reason === "story-dup", JSON.stringify(r));
  check("no Graph post was attempted for the post-time dup", graphPosts.length === 0, String(graphPosts.length));
  check("no slot record was written for the dup", ![...env.store.keys()].some((k) => k === "slot:haya:2026-11-26:9"), JSON.stringify([...env.store.keys()]));
}
{
  // (12b) control: same post, no seeded event -> posts AND records.
  const env = pickEnv();
  graphPosts = [];
  const picked = { hash: fnv1a(NIGHT_ITEM.title), title: NIGHT_ITEM.title, description: NIGHT_ITEM.description, sourceName: "test", pubDate: NIGHT_ITEM.pubDate };
  const r = await postPickedItem(env, "haya", DATE, picked, new Set(), "slot:haya:2026-11-26:9",
    { page: "haya", date: DATE, slot: 9 }, 1, {});
  check("control post publishes", r.ok === true && r.reason === "posted", JSON.stringify(r));
  const stored = JSON.parse(env.store.get("story:events:haya:2026-11-26") || "[]");
  check("control post records the story event", stored.some((e) => e.identity === "fifa|cyberattack" && typeof e.firstPostedMs === "number"),
    JSON.stringify(stored));
}
globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
