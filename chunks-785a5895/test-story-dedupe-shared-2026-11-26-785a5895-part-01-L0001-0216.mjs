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
  recordBreakingEvent, claimBreakingEvent, fnv1a, pickFreshItem, postPickedItem,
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
const NOW_MORNING = Date.parse("2026-11-26T11:45:10Z");
const NOW_NIGHT = Date.parse("2026-11-26T19:30:00Z");
const DATE = "2026-11-26";
const YESTERDAY = "2026-11-25";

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
    && JSON.parse(env.store.get("story:events:sports:2026-11-26") || "[]").some((e) => e.identity === "fifa|cyberattack"),
    String(env.store.get("story:events:sports:2026-11-26")));
  // Night: the slot candidate is a DIFFERENT article (new hash — the
  // per-article seen list misses it) with a fresh pubDate.
  const nightHash = fnv1a(REUTERS_TITLE);
  check("night article hash differs from the morning hash (old dedupe misses)", nightHash !== morningHash);
  const events = await readStoryEventsWindowStrict(env, "sports", DATE, NOW_NIGHT);
  const nightId = extractStoryIdentity(REUTERS_TITLE, REUTERS_DESC);
  check("night slot candidate matches the shared set (dropped at pick time)", storyEventMatches(nightId, REUTERS_TITLE, events, NOW_NIGHT),
    JSON.stringify({ nightId, events }));
  check("night candidate is fresh by ARTICLE age (the old gate passes it)", (NOW_NIGHT - Date.parse("2026-11-26T16:21:00Z")) / 60000 <= 240);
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
  env.store.set("brk:events:sports:2026-11-26", JSON.stringify([{ title: AP_TITLE, hash: fnv1a(AP_TITLE), at: new Date(NOW_MORNING).toISOString() }]));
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