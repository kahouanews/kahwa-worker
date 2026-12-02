// Regression tests: w60-F03 — readStoryEventsStrict swallows corrupt
// payloads (fix-everything round-3 w11, 2 Dec 2026). The strict reader —
// documented as "the fail-closed read for pick/post time" — threw only
// on a KV get rejection; a present-but-corrupt (or non-array) value
// under story:events:<page>:<date> returned [] via `catch { return []; }`,
// indistinguishable from "nothing posted yet", so the pick proceeded
// blindly and a story already posted could post again.
// It now mirrors the H-1 strict breaking reader (readBreakingEventsStrict,
// live on main): JSON.parse unwrapped (corrupt -> SyntaxError) and
// non-array -> TypeError("invalid story events payload"). A missing key
// still returns []. All three callers of the strict window already
// try/catch and hold (pickFreshItem "story-events-unavailable",
// postPickedItem "story-events-unavailable", breaking pick
// "breaking-events-kv-unavailable"), so the throw reaches a hold —
// no caller change needed. The lenient reader is untouched (w60-F02
// owns that family).
// Run: node tests/test-perfile-fix-w11-r3-w60-F03.mjs  (from repo root)
import {
  readStoryEvents, readStoryEventsStrict, readStoryEventsWindowStrict,
  readStoryEventsForPick, recordStoryEvent, pickFreshItem, postPickedItem,
  fnv1a,
} from "../worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const throws = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };

const NOW = Date.now();
const DATE = "2026-12-02";
const YESTERDAY = "2026-12-01";
const PAGE = "sports";
const KEY = `story:events:${PAGE}:${DATE}`;
const KEY_Y = `story:events:${PAGE}:${YESTERDAY}`;

function fakeKV(store) {
  return {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
  };
}
function envWith(pairs) {
  const store = new Map(pairs);
  return { store, KAHWA_STATE: fakeKV(store) };
}
const liveEvent = { title: "FIFA hit by cyberattack", hash: "h1", at: new Date(NOW).toISOString(), firstPostedMs: NOW };
const staleEvent = { title: "Old story", hash: "h0", at: new Date(NOW - 100 * 3600 * 1000).toISOString(), firstPostedMs: NOW - 100 * 3600 * 1000 };

// ---------- (1) strict reader: corrupt payload now THROWS ----------
{
  const env = envWith([[KEY, "{not json"]]);
  const e = await throws(() => readStoryEventsStrict(env, PAGE, DATE, NOW));
  check("corrupt JSON throws (was: silent [])", e !== null, e === null ? "no throw" : "");
  check("corrupt JSON throws SyntaxError (JSON.parse unwrapped)", e instanceof SyntaxError, e ? e.constructor.name : "no throw");
}
{
  const env = envWith([[KEY, JSON.stringify({ title: "stray object" })]]);
  const e = await throws(() => readStoryEventsStrict(env, PAGE, DATE, NOW));
  check("non-array object throws (was: silent [])", e !== null, e === null ? "no throw" : "");
  check("non-array object throws TypeError", e instanceof TypeError, e ? e.constructor.name : "no throw");
  check("non-array TypeError names the payload", e instanceof TypeError && e.message === "invalid story events payload", e ? e.message : "no throw");
}
{
  const env = envWith([[KEY, JSON.stringify("just a string")]]);
  const e = await throws(() => readStoryEventsStrict(env, PAGE, DATE, NOW));
  check("non-array string throws", e instanceof TypeError, e ? e.constructor.name + ": " + e.message : "no throw");
}
{
  const env = envWith([[KEY, "42"]]);
  const e = await throws(() => readStoryEventsStrict(env, PAGE, DATE, NOW));
  check("non-array number throws", e instanceof TypeError, e ? e.constructor.name + ": " + e.message : "no throw");
}
{
  const env = envWith([[KEY, "null"]]);
  const e = await throws(() => readStoryEventsStrict(env, PAGE, DATE, NOW));
  check("JSON null (non-array) throws", e instanceof TypeError, e ? e.constructor.name + ": " + e.message : "no throw");
}

// ---------- (2) strict reader: the behaviours that must NOT change ----------
{
  const env = envWith([]);
  const e = await throws(() => readStoryEventsStrict(env, PAGE, DATE, NOW));
  let val = null;
  try { val = await readStoryEventsStrict(env, PAGE, DATE, NOW); } catch { /* already recorded */ }
  check("missing key still returns [] (no throw)", e === null && Array.isArray(val) && val.length === 0, JSON.stringify(val));
}
{
  const env = envWith([[KEY, ""]]);
  let val = null, e = null;
  try { val = await readStoryEventsStrict(env, PAGE, DATE, NOW); } catch (err) { e = err; }
  check("empty-string value still returns [] (no throw)", e === null && Array.isArray(val) && val.length === 0, e ? e.message : JSON.stringify(val));
}
{
  const env = { KAHWA_STATE: { get: async () => { throw new Error("kv down"); }, put: async () => {} } };
  const e = await throws(() => readStoryEventsStrict(env, PAGE, DATE, NOW));
  check("KV rejection still throws (unchanged)", e !== null && e.message === "kv down", e ? e.message : "no throw");
}
{
  const env = envWith([[KEY, JSON.stringify([liveEvent, staleEvent])]]);
  const val = await readStoryEventsStrict(env, PAGE, DATE, NOW);
  check("valid array still returns live events only (stale filtered)", Array.isArray(val) && val.length === 1 && val[0].hash === "h1", JSON.stringify(val));
}

// ---------- (3) lenient reader untouched (scope control) ----------
{
  const env = envWith([[KEY, "{not json"]]);
  const val = await readStoryEvents(env, PAGE, DATE, NOW);
  check("lenient reader still returns [] on corrupt (out of scope, unchanged)", Array.isArray(val) && val.length === 0, JSON.stringify(val));
}

// ---------- (4) the throw propagates through the window + pick reads ----------
{
  const env = envWith([[KEY, "{not json"]]);
  const e = await throws(() => readStoryEventsWindowStrict(env, PAGE, DATE, NOW));
  check("corrupt TODAY key throws out of the strict window", e instanceof SyntaxError, e ? e.constructor.name : "no throw");
}
{
  const env = envWith([[KEY_Y, JSON.stringify({ nope: true })]]);
  const e = await throws(() => readStoryEventsWindowStrict(env, PAGE, DATE, NOW));
  check("corrupt YESTERDAY key throws out of the strict window", e instanceof TypeError, e ? e.constructor.name : "no throw");
}
{
  const env = envWith([[KEY, "{not json"]]);
  const e = await throws(() => readStoryEventsForPick(env, PAGE, DATE, NOW));
  check("corrupt shared key throws out of readStoryEventsForPick", e instanceof SyntaxError, e ? e.constructor.name : "no throw");
}
{
  // Control: a good shared set still reads through the pick path.
  // Haya has no legacy union, so exactly one event; sports unions
  // the shared window twice (strict + lenient legacy arm — pre-existing
  // union shape, storyEventMatches is a .some() so dupes are harmless).
  const env = envWith([[`story:events:haya:${DATE}`, JSON.stringify([liveEvent])]]);
  const val = await readStoryEventsForPick(env, "haya", DATE, NOW);
  check("valid shared set still reads via readStoryEventsForPick (haya)", Array.isArray(val) && val.length === 1 && val[0].hash === "h1", JSON.stringify(val));
  const envS = envWith([[KEY, JSON.stringify([liveEvent])]]);
  const valS = await readStoryEventsForPick(envS, PAGE, DATE, NOW);
  check("valid shared set still reads via readStoryEventsForPick (sports, union)", Array.isArray(valS) && valS.some((e) => e.hash === "h1"), JSON.stringify(valS));
}

// ---------- (5) end-to-end: the callers HOLD on the throw ----------
// Feed stub + pick env, mirroring test-story-dedupe-shared-2026-11-26.mjs.
const realFetch = globalThis.fetch;
const pubDate = () => new Date(Date.now() - 10 * 60000).toUTCString();
const rss = (items) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>t</title>${items.map((it) => `<item><title>${it.t}</title><link>https://example.test/${it.id}</link><guid>guid-${it.id}</guid><description>${it.d}</description><pubDate>${pubDate()}</pubDate></item>`).join("")}</channel></rss>`;
let feedItems = [];
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes("generativelanguage.googleapis.com")) {
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: FIFA_LLM_TEXT }] } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (u.includes("graph.facebook.com")) {
    return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (u.includes("fotmob")) throw new Error("stub: fotmob unreachable");
  if (u.includes("feeds.bbci.co.uk") || u.includes("theguardian.com") || u.includes("news.google.com") || u.includes("aitnews.com")) {
    return new Response(rss(feedItems), { status: 200, headers: { "Content-Type": "application/rss+xml" } });
  }
  return new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } });
};
function pickEnv(pairs) {
  const env = envWith(pairs);
  env.PUBLISHING_ENABLED = "true"; env.DRY_RUN = "false"; env.TEXT_ONLY = "true";
  env.HAYA_POST_ENABLED = "true"; env.NEWS_POST_ENABLED = "true";
  env.BREAKING_ENABLED = "true"; env.GEMINI_API_KEY = "test-key";
  env.FB_PAGE_ID_TECH = "1001"; env.FB_PAGE_TOKEN_TECH = "tok-tech";
  env.FB_PAGE_ID_SPORTS = "1002"; env.FB_PAGE_TOKEN_SPORTS = "tok-sports";
  return env;
}
const NIGHT_ITEM = {
  title: "فيفا يؤكد تعرضه لهجوم سيبراني وسرقة بياناته الشخصية",
  description: "أكد الاتحاد الدولي لكرة القدم (فيفا) تعرضه لهجوم سيبراني أسفر عن وصول قراصنة إلى مجموعة محدودة من البيانات الشخصية والتجارية، وأدان الاتحاد في بيان رسمي هذا السلوك غير القانوني. وتبلغ كمية البيانات المسربة أكثر من 12 غيغابايت حسب مزاعم القراصنة.",
  link: "https://example.test/fifa-night", guid: "guid-fifa-night",
  pubDate: new Date(Date.now() - 60 * 60000).toUTCString(),
};
// Valid Arabic draft for the Haya single-call path (same shape as the
// FIFA fixture in test-story-dedupe-shared-2026-11-26.mjs).
const FIFA_LLM_TEXT = "الاتحاد الدولي يؤكد تعرضه لهجوم سيبراني\n\nأكد الاتحاد الدولي لكرة القدم تعرضه لهجوم سيبراني أسفر عن وصول قراصنة إلى مجموعة محدودة من البيانات الشخصية والتجارية، وأدان الاتحاد في بيان رسمي هذا السلوك غير القانوني واعتبره انتهاكاً خطيراً للخصوصية.";
{
  // (5a) pick-time: corrupt story-events key -> slot holds, no pick.
  const env = pickEnv([[KEY, "{not json"]]);
  feedItems = [{ id: "fifa-night", t: NIGHT_ITEM.title, d: NIGHT_ITEM.description }];
  const r = await pickFreshItem(env, "sports", DATE);
  check("pickFreshItem holds on corrupt story-events key (story-events-unavailable)", r.picked === null && r.reason === "story-events-unavailable", JSON.stringify(r));
}
{
  // (5b) pick-time control: same item, clean store -> picked.
  const env = pickEnv([]);
  feedItems = [{ id: "fifa-night", t: NIGHT_ITEM.title, d: NIGHT_ITEM.description }];
  const r = await pickFreshItem(env, "sports", DATE);
  check("pickFreshItem control picks the item with a clean store", r.picked !== null, JSON.stringify(r.picked ? r.picked.title : r));
}
{
  // (5c) post-time: corrupt story-events key -> post aborts, no publish.
  const env = pickEnv([[`story:events:haya:${DATE}`, "{not json"]]);
  const picked = { hash: fnv1a(NIGHT_ITEM.title), title: NIGHT_ITEM.title, description: NIGHT_ITEM.description, sourceName: "test", pubDate: NIGHT_ITEM.pubDate };
  const r = await postPickedItem(env, "haya", DATE, picked, new Set(), `slot:haya:${DATE}:9`,
    { page: "haya", date: DATE, slot: 9 }, 1, {});
  check("postPickedItem aborts on corrupt story-events key (story-events-unavailable)", r.ok === false && r.reason === "story-events-unavailable", JSON.stringify(r));
  check("no slot record was written for the aborted post", ![...env.store.keys()].some((k) => k === `slot:haya:${DATE}:9`), JSON.stringify([...env.store.keys()]));
}
globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
