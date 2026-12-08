// test-story-dedupe-shared-2026-11-26.mjs — shared story-event dedupe
// (fix 2026-11-26, FIFA cyberattack posted twice on 26 Nov).
//
// THE INCIDENT: Kahwa Sports posted the FIFA cyberattack story twice
// on 26 Nov 2026 — breaking 11:45:10Z (post 122114592843518080) and
// slot 7 19:35:51Z (post 122114715795518080). Two different outlets,
// two different hashes, two different wordings, ~8 h apart. Slot
// dedupe is a per-article hash (a second outlet's article is a new
// hash); the breaking path's per-event dedupe (title similarity
// >= 0.7 over brk:events) is breaking-only; the slot path never read
// it. Both freshness gates measure ARTICLE age, never EVENT age.
//
// THE FIX: one shared event set per page (story:events:<page>:<date>)
// read by BOTH paths — story identity (entity + event class, e.g.
// "fifa|cyberattack") OR title similarity >= 0.7 over today's +
// yesterday's sets, with a 72 h event-age window from first post.
// Per page. Match posts exempt (72 h team-pair registry governs
// them). Fail closed on dedupe-store errors.
//
// This file proves, with the REAL incident fixtures:
//   (1) the identity layer catches the FIFA pair that the title
//       layer misses (Reuters vs AP titles overlap 0.10 < 0.7);
//   (2) the FIFA scenario end-to-end through pickFreshItem (morning
//       breaking record -> night slot pick dropped) and through
//       postPickedItem (post-time backstop, no publish);
//   (3) breaking-after-slot and slot-after-breaking (shared set);
//   (4) different story same day passes; a genuinely new development
//       (arrests) passes; yesterday rollover; per-page isolation;
//   (5) event age (72 h) + the first-posted anchor never moves;
//   (6) match posts untouched (FT posts after a similar-titled
//       preview); (7) fail-closed on a dead dedupe store.
// No worker execution that posts: pure helpers + a fake in-memory KV
// env + a stubbed global fetch (canned RSS / Gemini / Graph). The
// worker itself is never run against live services.
// Run: node test-story-dedupe-shared-2026-11-26.mjs
import {
  extractStoryIdentity, tokenOverlap, extractMatchKey,
  storyEventMatches, readStoryEventsWindow, readStoryEventsWindowStrict,
  readStoryEventsForPick, readBreakingEventsWindow, recordStoryEvent,
  recordBreakingEvent, claimBreakingEvent, prevAlgiersDate, fnv1a, pickFreshItem, postPickedItem,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function fakeEnv() {
  const store = new Map();
  return {
    store,
    KAHWA_STATE: {
      get: async (k) => (store.has(k) ? store.get(k) : null),
      put: async (k, v) => { store.set(k, v); },
    },
  };
}
function failingEnv() {
  return {
    KAHWA_STATE: {
      get: async () => { throw new Error("kv down"); },
      put: async () => { throw new Error("kv down"); },
    },
  };
}
// Relative clock: the incident scenario is anchored to the REAL clock,
// not to 26 Nov 2026 — the 72 h event-age window
// (STORY_EVENT_MAX_AGE_MS) and the publish-freshness check both
// measure against real now, so frozen November timestamps expired on
// 29 Nov (the anchor check re-records over an "expired" entry, and
// the §12 picks go publish-stale). Night pick 1 h ago, morning
// breaking 7 h 45 min earlier (the real 26 Nov gap); DATE is the
// Algiers date of the night pick.
const NOW_NIGHT = Date.now() - 60 * 60000;
const NOW_MORNING = NOW_NIGHT - (7 * 3600 + 45 * 60) * 1000;
const algiersDate = (ms) => new Date(ms + 3600 * 1000).toISOString().slice(0, 10);
const DATE = algiersDate(NOW_NIGHT);
const YESTERDAY = prevAlgiersDate(DATE);

// ---------- fixtures: the LIVE duplicate shape ----------
// Morning breaking pick (AP wire, 11:52Z) and night slot pick
// (Reuters, afternoon) — the two real 26 Nov headlines from the
// root-cause report §6. Different outlets, different wordings.
const AP_TITLE = "FIFA hit by cyberattack as hackers gain access to personal and business data";
const AP_DESC = "FIFA says hackers accessed a limited set of personal and business information. FIFA confirmed it was the victim of a criminal cyberattack.";
const REUTERS_TITLE = "FIFA victim of cyber attack, files related to World Cup stake selloff unaffected";
const REUTERS_DESC = "FIFA confirmed on Thursday it was the victim of a criminal cyberattack resulting in unauthorised access to a limited set of personal and business information.";
// The two ACTUAL posted Arabic texts (morning-post.md).
const MORNING_AR = "أكد الاتحاد الدولي لكرة القدم تعرضه لهجوم إلكتروني أسفر عن سرقة بيانات شخصية وتجارية خاصة به. تأتي هذه الواقعة لتعيد تسليط الضوء على أمن المعلومات وحماية البيانات داخل المؤسسات الرياضية الكبرى.";
const NIGHT_AR_TITLE = "اختراق سيبراني يطال بيانات الاتحاد الدولي";
const NIGHT_AR_BODY = "أكد الاتحاد الدولي لكرة القدم في نوفمبر الجاري تعرضه لاختراق سيبراني أسفر عن وصول قراصنة إلى مجموعة محدودة من البيانات الشخصية والتجارية. وأدان الاتحاد في بيان رسمي هذا السلوك غير القانوني واعتبره انتهاكاً خطيراً للخصوصية.";
// Night slot candidate as a feed item (Arabic, scores 50: report-verb
// + event-noun + official + digit — verified by probe, >= 25 min).
const NIGHT_ITEM = {
  title: "فيفا يؤكد تعرضه لهجوم سيبراني وسرقة بياناته الشخصية",
  description: "أكد الاتحاد الدولي لكرة القدم (فيفا) تعرضه لهجوم سيبراني أسفر عن وصول قراصنة إلى مجموعة محدودة من البيانات الشخصية والتجارية، وأدان الاتحاد في بيان رسمي هذا السلوك غير القانوني. وتبلغ كمية البيانات المسربة أكثر من 12 غيغابايت حسب مزاعم القراصنة.",
  link: "https://example.test/fifa-night", guid: "guid-fifa-night",
  pubDate: new Date(NOW_NIGHT - 60 * 60000).toUTCString(),
};

// ---------- (1) the identity layer catches what the title layer misses ----------
{
  const reutersId = extractStoryIdentity(REUTERS_TITLE, REUTERS_DESC);
  const apId = extractStoryIdentity(AP_TITLE, AP_DESC);
  check("Reuters + AP wordings of the FIFA story yield the same identity", reutersId !== null && reutersId === apId, JSON.stringify([reutersId, apId]));
  check("identity is fifa|cyberattack", reutersId === "fifa|cyberattack", JSON.stringify(reutersId));
  check("title overlap Reuters vs AP is 0.10, far below 0.7 (old dedupe missed this dup)", tokenOverlap(REUTERS_TITLE, AP_TITLE) < 0.7, String(tokenOverlap(REUTERS_TITLE, AP_TITLE)));
  check("morning + night Arabic post texts yield the same identity", extractStoryIdentity("", MORNING_AR) === "fifa|cyberattack" && extractStoryIdentity(NIGHT_AR_TITLE, NIGHT_AR_BODY) === "fifa|cyberattack",
    JSON.stringify([extractStoryIdentity("", MORNING_AR), extractStoryIdentity(NIGHT_AR_TITLE, NIGHT_AR_BODY)]));
  check("FIFA story is not a match story (no team-pair key)", extractMatchKey(REUTERS_TITLE, "en") === null && extractMatchKey(AP_TITLE, "en") === null);
}

// ---------- (2) THE FIFA SCENARIO: morning breaking -> night slot dropped ----------
{
  const env = fakeEnv();
  // Morning: runBreaking recorded the AP pick (claim + record) at 11:45Z.
  const morningHash = fnv1a(AP_TITLE);
  await claimBreakingEvent(env, DATE, AP_TITLE, morningHash, NOW_MORNING, AP_TITLE + " " + AP_DESC);
  const recOk = await recordBreakingEvent(env, DATE, AP_TITLE, morningHash, AP_TITLE + " " + AP_DESC);
  check("morning breaking record mirrored into the shared set", recOk === true
    && JSON.parse(env.store.get(`story:events:sports:${DATE}`) || "[]").some((e) => e.identity === "fifa|cyberattack"),
    String(env.store.get(`story:events:sports:${DATE}`)));
  // Night: the slot candidate is a DIFFERENT article (new hash — the
  // per-article seen list misses it) with a fresh pubDate.
  const nightHash = fnv1a(REUTERS_TITLE);
  check("night article hash differs from the morning hash (old dedupe misses)", nightHash !== morningHash);
  const events = await readStoryEventsWindowStrict(env, "sports", DATE, NOW_NIGHT);
  const nightId = extractStoryIdentity(REUTERS_TITLE, REUTERS_DESC);
  check("night slot candidate matches the shared set (dropped at pick time)", storyEventMatches(nightId, REUTERS_TITLE, events, NOW_NIGHT),
    JSON.stringify({ nightId, events }));
  check("night candidate is fresh by ARTICLE age (the old gate passes it)", (NOW_NIGHT - Date.parse(NIGHT_ITEM.pubDate)) / 60000 <= 240);
  // Post-time backstop: the same check, as postPickedItem runs it
  // (ownHash = the candidate's own hash — the morning record has a
  // different hash, so it is NOT exempted).
  check("night candidate matches at post time too (backstop)", storyEventMatches(nightId, REUTERS_TITLE, events, NOW_NIGHT, nightHash));
}

// ---------- (3) cross-path: breaking-after-slot + slot-after-breaking ----------
{
  // Slot posts first (recordStoryEvent, as postPickedItem does).
  const env = fakeEnv();
  await recordStoryEvent(env, "sports", DATE, { title: REUTERS_TITLE, hash: fnv1a(REUTERS_TITLE), identity: "fifa|cyberattack", firstPostedMs: NOW_MORNING });
  const brkEvents = await readBreakingEventsWindow(env, DATE, NOW_NIGHT);
  check("breaking window sees a slot-posted story (breaking-after-slot blocked)",
    storyEventMatches(extractStoryIdentity(AP_TITLE, AP_DESC), AP_TITLE, brkEvents, NOW_NIGHT),
    JSON.stringify(brkEvents.map((e) => e.identity)));
}
{
  // Breaking posts first, via the legacy key only (pre-deploy shape):
  // the slot read unions the legacy breaking window, so the story is
  // still seen even before any shared-set write.
  const env = fakeEnv();
  env.store.set(`brk:events:sports:${DATE}`, JSON.stringify([{ title: AP_TITLE, hash: fnv1a(AP_TITLE), at: new Date(NOW_MORNING).toISOString() }]));
  const events = await readStoryEventsForPick(env, "sports", DATE, NOW_NIGHT);
  check("slot pick read unions the legacy breaking key (migration gap closed)",
    storyEventMatches(extractStoryIdentity(REUTERS_TITLE, REUTERS_DESC), REUTERS_TITLE, events, NOW_NIGHT),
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
  // w58-F03: "arrest" is person-centric now, so the identity carries
  // the subject ("two", the sentence-initial number word — a known
  // storySubject limitation, not a name). The intent is unchanged:
  // the identity still differs in class from "fifa|cyberattack".
  check("arrests are a new development (identity differs in class)", arrestId === "fifa|arrest+cyberattack|two", JSON.stringify(arrestId));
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
  await recordStoryEvent(env, "sports", YESTERDAY, { title: AP_TITLE, hash: fnv1a(AP_TITLE), identity: "fifa|cyberattack", firstPostedMs: Date.parse(DATE + "T00:00:00Z") - 3600e3 - 5 * 60000 }); // 23:55 Algiers, yesterday
  const events = await readStoryEventsWindow(env, "sports", DATE, Date.parse(DATE + "T00:00:00Z") - 3600e3 + 20 * 60000); // 00:20 Algiers, today
  check("story posted at 23:55 still blocks after midnight (yesterday window)",
    storyEventMatches(extractStoryIdentity(REUTERS_TITLE, REUTERS_DESC), REUTERS_TITLE, events, Date.parse(DATE + "T00:00:00Z") - 3600e3 + 20 * 60000) === true);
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
  const stored = JSON.parse(env2.store.get(`story:events:sports:${DATE}`) || "[]");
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
  const r = await postPickedItem(env, "haya", DATE, picked, new Set(), `slot:haya:${DATE}:9`,
    { page: "haya", date: DATE, slot: 9 }, 1, {});
  check("post-time backstop drops the dup (story-dup, no publish)", r.ok === false && r.reason === "story-dup", JSON.stringify(r));
  check("no Graph post was attempted for the post-time dup", graphPosts.length === 0, String(graphPosts.length));
  check("no slot record was written for the dup", ![...env.store.keys()].some((k) => k === `slot:haya:${DATE}:9`), JSON.stringify([...env.store.keys()]));
}
{
  // (12b) control: same post, no seeded event -> posts AND records.
  const env = pickEnv();
  graphPosts = [];
  const picked = { hash: fnv1a(NIGHT_ITEM.title), title: NIGHT_ITEM.title, description: NIGHT_ITEM.description, sourceName: "test", pubDate: NIGHT_ITEM.pubDate };
  const r = await postPickedItem(env, "haya", DATE, picked, new Set(), `slot:haya:${DATE}:9`,
    { page: "haya", date: DATE, slot: 9 }, 1, {});
  check("control post publishes", r.ok === true && r.reason === "posted", JSON.stringify(r));
  const stored = JSON.parse(env.store.get(`story:events:haya:${DATE}`) || "[]");
  check("control post records the story event", stored.some((e) => e.identity === "fifa|cyberattack" && typeof e.firstPostedMs === "number"),
    JSON.stringify(stored));
}
globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
