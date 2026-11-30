    storyEventMatches(extractStoryIdentity(REUTERS_TITLE, REUTERS_DESC), REUTERS_TITLE, events2, NOW_NIGHT) === true);
  // Re-recording the same story must NOT move the anchor.
  await recordStoryEvent(env2, "sports", DATE, { title: REUTERS_TITLE, hash: fnv1a(REUTERS_TITLE), identity: "fifa|cyberattack", firstPostedMs: NOW_NIGHT });
  const stored = JSON.parse(env2.store.get("story:events:sports:2026-11-26") || "[]");
  check("re-recording keeps the ORIGINAL firstPostedMs (anchor never moves)",
    stored.length === 1 && stored[0].firstPostedMs === NOW_NIGHT - 3600 * 1000,
    JSON.stringify(stored));
}

// ---------- (8) title-similarity backstop (no identity) ----------
{
  const env = fakeEnv();
  await recordStoryEvent(env, "sports", DATE, { title: "Liverpool 2-1 Chelsea: late Salah winner seals Anfield victory", hash: "h1", identity: null, firstPostedMs: NOW_MORNING });
  const events = await readStoryEventsWindow(env, "sports", DATE, NOW_NIGHT);
  check("near-identical titles with no identity still block (>= 0.7 backstop)",
    storyEventMatches(null, "Liverpool 2-1 Chelsea: Salah late winner seals victory at Anfield", events, NOW_NIGHT) === true);
  check("a clearly different title with no identity passes",
    storyEventMatches(null, "Arsenal 3-0 Tottenham: Gunners cruise in the derby", events, NOW_NIGHT) === false);
}

// ---------- (9) match posts untouched (exemption lives in the pick) ----------
// A match-keyed candidate is governed ONLY by the 72 h team-pair
// registry — never by the story set. Proved through pickFreshItem
// with stubbed feeds (section 10 harness): an FT post must still be
// picked even when a similar-titled preview is recorded.
const realFetch = globalThis.fetch;
const pubDate = () => new Date(Date.now() - 10 * 60000).toUTCString();
const rss = (items) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>t</title>${
  items.map((it) => `<item><title>${it.t}</title><link>https://example.test/${it.id}</link><guid>guid-${it.id}</guid><description>${it.d}</description><pubDate>${pubDate()}</pubDate></item>`).join("")
}</channel></rss>`;
let feedItems = [];
let graphPosts = [];
function installStub() {
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com")) {
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: FIFA_LLM_TEXT }] } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("graph.facebook.com")) {
      if ((opts.method || "GET") === "POST") { graphPosts.push(u); return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } }); }
      return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("fotmob")) throw new Error("stub: fotmob unreachable");
    if (u.includes("feeds.bbci.co.uk") || u.includes("theguardian.com") || u.includes("news.google.com") || u.includes("aitnews.com")) {
      return new Response(rss(feedItems), { status: 200, headers: { "Content-Type": "application/rss+xml" } });
    }
    return new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } });
  };
}
function pickEnv() {
  const env = fakeEnv();
  env.PUBLISHING_ENABLED = "true"; env.DRY_RUN = "false"; env.TEXT_ONLY = "true";
  env.HAYA_POST_ENABLED = "true"; env.NEWS_POST_ENABLED = "true";
  env.BREAKING_ENABLED = "true"; env.GEMINI_API_KEY = "test-key";
  env.FB_PAGE_ID_TECH = "1001"; env.FB_PAGE_TOKEN_TECH = "tok-tech";
  env.FB_PAGE_ID_SPORTS = "1002"; env.FB_PAGE_TOKEN_SPORTS = "tok-sports";
  return env;
}
// FIFA draft for the Haya single-call path: headline + body, no
// numbers/dates the source does not carry, body >= 40 chars.
// "الاتحاد الدولي" (masculine) is the subject throughout, so the
// gender gate passes; "فيفا" never appears in the draft.
const FIFA_LLM_TEXT = "الاتحاد الدولي يؤكد تعرضه لهجوم سيبراني\n\nأكد الاتحاد الدولي لكرة القدم تعرضه لهجوم سيبراني أسفر عن وصول قراصنة إلى مجموعة محدودة من البيانات الشخصية والتجارية، وأدان الاتحاد في بيان رسمي هذا السلوك غير القانوني واعتبره انتهاكاً خطيراً للخصوصية.";
installStub();
{
  // (9a) FT post after a similar-titled preview: still picked.
  const env = pickEnv();
  await recordStoryEvent(env, "sports", DATE, { title: "Liverpool vs Chelsea: team news and predicted lineups", hash: "preview-hash", identity: null, firstPostedMs: Date.now() - 3600 * 1000 });
  feedItems = [{ id: "ft1", t: "Liverpool 2-1 Chelsea: full-time report", d: "Mohamed Salah scored a late winner as Liverpool beat Chelsea 2-1 at Anfield in the Premier League." }];
  const r = await pickFreshItem(env, "sports", DATE);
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
