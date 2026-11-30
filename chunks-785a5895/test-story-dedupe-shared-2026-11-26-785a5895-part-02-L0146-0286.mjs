    JSON.stringify(events.map((e) => e.title)));
}

// ---------- (4) different story same day passes ----------
{
  const env = fakeEnv();
  await recordStoryEvent(env, "sports", DATE, { title: AP_TITLE, hash: fnv1a(AP_TITLE), identity: "fifa|cyberattack", firstPostedMs: NOW_MORNING });
  const events = await readStoryEventsWindow(env, "sports", DATE, NOW_NIGHT);
  const cases = [
    ["transfer, same day", "Real Madrid announce signing of Mbappe until 2029", "Real Madrid have announced the signing of Kylian Mbappe until 2029.", false],
    ["different FIFA story, ban class", "FIFA bans club official for 12 months", "FIFA has banned a club official for 12 months over financial breaches.", false],
    ["different FIFA story, no class (draw)", "FIFA announces 2030 World Cup final venue", "FIFA has announced the venue for the 2030 World Cup final.", false],
    ["same story, same identity", REUTERS_TITLE, REUTERS_DESC, true],
  ];
  for (const [name, title, desc, want] of cases) {
    const got = storyEventMatches(extractStoryIdentity(title, desc), title, events, NOW_NIGHT);
    check(`different story passes / same story blocked: ${name}`, got === want, JSON.stringify({ id: extractStoryIdentity(title, desc), got, want }));
  }
}

// ---------- (5) a genuinely new development passes (fail-closed definition) ----------
{
  const env = fakeEnv();
  await recordStoryEvent(env, "sports", DATE, { title: AP_TITLE, hash: fnv1a(AP_TITLE), identity: "fifa|cyberattack", firstPostedMs: NOW_MORNING });
  const events = await readStoryEventsWindow(env, "sports", DATE, NOW_NIGHT);
  // Arrests: same entity, NEW event class (arrest+cyberattack !=
  // cyberattack) and a title that does not overlap >= 0.7.
  const arrestTitle = "Two arrested over FIFA cyberattack";
  const arrestDesc = "Police have arrested two people in connection with the FIFA cyberattack investigation.";
  const arrestId = extractStoryIdentity(arrestTitle, arrestDesc);
  check("arrests are a new development (identity differs in class)", arrestId === "fifa|arrest+cyberattack", JSON.stringify(arrestId));
  check("arrests pass the title layer too", tokenOverlap(arrestTitle, AP_TITLE) < 0.7, String(tokenOverlap(arrestTitle, AP_TITLE)));
  check("arrests pass the shared matcher (allowed)", storyEventMatches(arrestId, arrestTitle, events, NOW_NIGHT) === false);
  // But the SAME story with a new detail ("limited set", condemnation)
  // is NOT a new development: same identity, blocked.
  check("new detail of the same story is still blocked",
    storyEventMatches(extractStoryIdentity(NIGHT_AR_TITLE, NIGHT_AR_BODY), NIGHT_AR_TITLE, events, NOW_NIGHT) === true);
}

// ---------- (6) yesterday rollover + per-page isolation ----------
{
  const env = fakeEnv();
  await recordStoryEvent(env, "sports", YESTERDAY, { title: AP_TITLE, hash: fnv1a(AP_TITLE), identity: "fifa|cyberattack", firstPostedMs: Date.parse("2026-11-25T23:55:00Z") });
  const events = await readStoryEventsWindow(env, "sports", DATE, Date.parse("2026-11-26T00:20:00Z"));
  check("story posted at 23:55 still blocks after midnight (yesterday window)",
    storyEventMatches(extractStoryIdentity(REUTERS_TITLE, REUTERS_DESC), REUTERS_TITLE, events, Date.parse("2026-11-26T00:20:00Z")) === true);
}
{
  const env = fakeEnv();
  await recordStoryEvent(env, "sports", DATE, { title: AP_TITLE, hash: fnv1a(AP_TITLE), identity: "fifa|cyberattack", firstPostedMs: NOW_MORNING });
  const hayaEvents = await readStoryEventsWindow(env, "haya", DATE, NOW_NIGHT);
  const newsEvents = await readStoryEventsWindow(env, "news", DATE, NOW_NIGHT);
  check("a Sports story does not block Haya (per-page isolation)", hayaEvents.length === 0
    && storyEventMatches(extractStoryIdentity(REUTERS_TITLE, REUTERS_DESC), REUTERS_TITLE, hayaEvents, NOW_NIGHT) === false);
  check("a Sports story does not block News (per-page isolation)", newsEvents.length === 0
    && storyEventMatches(extractStoryIdentity(REUTERS_TITLE, REUTERS_DESC), REUTERS_TITLE, newsEvents, NOW_NIGHT) === false);
}

// ---------- (7) event age: 72 h window, anchor never moves ----------
{
  const env = fakeEnv();
  const firstPosted = NOW_NIGHT - 80 * 3600 * 1000; // 80 h ago, in today's key
  await recordStoryEvent(env, "sports", DATE, { title: AP_TITLE, hash: fnv1a(AP_TITLE), identity: "fifa|cyberattack", firstPostedMs: firstPosted });
  const events = await readStoryEventsWindow(env, "sports", DATE, NOW_NIGHT);
  check("an event first posted 80 h ago no longer blocks (72 h window)",
    storyEventMatches(extractStoryIdentity(REUTERS_TITLE, REUTERS_DESC), REUTERS_TITLE, events, NOW_NIGHT) === false,
    JSON.stringify(events));
  const env2 = fakeEnv();
  await recordStoryEvent(env2, "sports", DATE, { title: AP_TITLE, hash: fnv1a(AP_TITLE), identity: "fifa|cyberattack", firstPostedMs: NOW_NIGHT - 3600 * 1000 });
  const events2 = await readStoryEventsWindow(env2, "sports", DATE, NOW_NIGHT);
  check("an event first posted 1 h ago still blocks",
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