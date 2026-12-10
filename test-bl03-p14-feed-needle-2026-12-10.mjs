// test-bl03-p14-feed-needle-2026-12-10.mjs — BL-03 P1-4a + P1-4b:
// (a) checkFeedForStory: a needle with no Arabic script cannot match
// an Arabic post, so it must return "unknown" (hold) instead of a
// coverage-proven "confirmed missing" that would downgrade the record
// and re-fire the slot.
// (b) sweepRecover gate: the check needs only a needle (headline, else
// title) — a hash-less record with a title was previously downgraded
// blind and re-fired; now it is checked like any other record.
//   node test-bl03-p14-feed-needle-2026-12-10.mjs   (exit 0 = all pass)
import { checkFeedForStory, sweepRecover } from "./worker.js";

const NOW = Date.now();
const H = 3600e3;
const GLUE_KEY = "test-glue-key";
const slotKey = (page, date, slot) => `slot:${page}:${date}:${slot}`;
const EN_TITLE = "Real Madrid wins the Champions League final";
const AR_TITLE = "ريال مدريد يفوز في نهائي دوري أبطال أوروبا";
const AR_MISS = "عنوان عربي لا يطابق أي منشور في هذه الخلاصة";
const MIXED_TITLE = "Real Madrid ريال مدريد wins the final tonight";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

function algiersDateStr(offsetDays) {
  return new Date(Date.now() + 3600e3 + offsetDays * 86400e3).toISOString().slice(0, 10);
}
function isoAgo(ageMs) { return new Date(NOW - ageMs).toISOString(); }

function mockEnv() {
  const store = new Map();
  const puts = [];
  return {
    store, puts,
    KAHWA_GLUE_TRIGGER_KEY: GLUE_KEY,
    WORKER_ENABLED: "false", // runSlot (if ever reached) aborts before any write/fetch
    FB_PAGE_ID_SPORTS: "111",
    FB_PAGE_TOKEN_SPORTS: "tok",
    KAHWA_STATE: {
      async get(key, type) {
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) { store.set(key, String(value)); puts.push(key); },
      async delete(key) { store.delete(key); },
    },
  };
}

const realFetch = globalThis.fetch;
function restoreFetch() { globalThis.fetch = realFetch; }

// Mocked Graph: flat newest-first feed, sliced by limit=/offset=
// (copied from test-fix-w3-f07-feed-coverage-2026-12-03.mjs).
function stubGraph({ feed, failAtPage = 0 } = {}) {
  let feedGets = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/posts?")) {
      feedGets++;
      const q = new URL(u);
      const limit = Number(q.searchParams.get("limit") || 100);
      const offset = Number(q.searchParams.get("offset") || 0);
      const pageNo = Math.floor(offset / limit) + 1;
      if (failAtPage && pageNo === failAtPage) return new Response("boom", { status: 500 });
      const data = feed.slice(offset, offset + limit);
      const body = { data };
      const nextOffset = offset + limit;
      if (nextOffset < feed.length) {
        body.paging = { next: `https://graph.facebook.com/mock/posts?offset=${nextOffset}&limit=${limit}` };
      }
      return new Response(JSON.stringify(body), { status: 200 });
    }
    throw new Error("unexpected fetch: " + u);
  };
  return { get feedGets() { return feedGets; } };
}
function post(i, ageMs, message) {
  return { id: `p${i}`, created_time: isoAgo(ageMs), message: message ?? `regular story number ${i} from the feed` };
}
// Coverage-proven empty feed: 30 posts, cursors run out (w3-f07 §3).
function coveredFeed() {
  const feed = [];
  for (let i = 0; i < 30; i++) feed.push(post(i, (i + 1) * 100 * 60e3));
  return feed;
}

const realLog = console.log;
let captured = [];
function captureLogs() {
  captured = [];
  console.log = (...a) => { captured.push(a.join(" ")); };
}
function releaseLogs() { console.log = realLog; }
function logged(name) { return captured.some((l) => l.includes(name)); }

// ---------- P1-4a: non-Arabic needle ----------
{
  // English-only needle with a coverage-proven feed -> null, NOT false.
  const env = mockEnv();
  const g = stubGraph({ feed: coveredFeed() });
  const r = await checkFeedForStory(env, "sports", EN_TITLE, { slotStartMs: NOW - 47 * H });
  check("P1-4a English needle + coverage proven -> null unknown_non_arabic_needle, 0 GETs",
    r.result === null && r.reason === "unknown_non_arabic_needle" && g.feedGets === 0,
    JSON.stringify({ result: r.result, reason: r.reason, gets: g.feedGets }));
  restoreFetch();
}
{
  // Arabic needle, coverage proven, no match -> false (unchanged).
  const env = mockEnv();
  const g = stubGraph({ feed: coveredFeed() });
  const r = await checkFeedForStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 47 * H });
  check("P1-4a Arabic needle + coverage proven, no match -> false feed_miss_exhausted",
    r.result === false && r.reason === "feed_miss_exhausted" && r.coverageProven === true,
    JSON.stringify({ result: r.result, reason: r.reason }));
  restoreFetch();
}
{
  // Arabic needle with a match -> true (unchanged).
  const env = mockEnv();
  const feed = [post(0, 1 * H), post(1, 2 * H), post(2, 3 * H, `roundup: ${AR_TITLE}`)];
  const g = stubGraph({ feed });
  const r = await checkFeedForStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 10 * H });
  check("P1-4a Arabic needle with a match -> true feed_hit",
    r.result === true && r.reason === "feed_hit" && g.feedGets === 1,
    JSON.stringify({ result: r.result, reason: r.reason, gets: g.feedGets }));
  restoreFetch();
}
{
  // Mixed-script needle containing any Arabic letter -> proceeds to scan (unchanged).
  const env = mockEnv();
  const g = stubGraph({ feed: coveredFeed() });
  const r = await checkFeedForStory(env, "sports", MIXED_TITLE, { slotStartMs: NOW - 47 * H });
  check("P1-4a mixed-script needle -> proceeds, coverage proven -> false",
    r.result === false && r.reason === "feed_miss_exhausted" && g.feedGets === 1,
    JSON.stringify({ result: r.result, reason: r.reason, gets: g.feedGets }));
  restoreFetch();
}
{
  // Control: Arabic needle, no token at all -> graph_feed_disabled_no_token (unchanged).
  const env = mockEnv();
  delete env.FB_PAGE_TOKEN_SPORTS;
  const g = stubGraph({ feed: coveredFeed() });
  const r = await checkFeedForStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 47 * H });
  check("P1-4a control: Arabic needle, no token -> null graph_feed_disabled_no_token",
    r.result === null && r.reason === "graph_feed_disabled_no_token" && g.feedGets === 0,
    JSON.stringify({ result: r.result, reason: r.reason, gets: g.feedGets }));
  restoreFetch();
}

// ---------- P1-4b: hash-less record with a title is checked, not downgraded blind ----------
const DATE = algiersDateStr(0);
{
  // Hash-less record + Arabic headline, feed check inconclusive -> HELD.
  const env = mockEnv();
  env.store.set(slotKey("sports", DATE, 1), JSON.stringify({
    page: "sports", status: "done", leg: "worker",
    headline: AR_TITLE, updated_utc: NOW,
  }));
  const g = stubGraph({ feed: [], failAtPage: 1 });
  captureLogs();
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  releaseLogs();
  const after = JSON.parse(env.store.get(slotKey("sports", DATE, 1)));
  check("P1-4b hash-less + title, inconclusive -> held (status stays done)",
    after.status === "done", JSON.stringify(after));
  check("P1-4b hash-less + title, inconclusive -> sweep_feed_check_unknown logged",
    logged("sweep_feed_check_unknown"), JSON.stringify(captured));
  check("P1-4b hash-less + title, inconclusive -> no downgrade",
    !logged("sweep_unverified_downgrade"), JSON.stringify(captured));
  check("P1-4b hash-less + title, inconclusive -> the feed check ran (>=1 GET)",
    g.feedGets >= 1, JSON.stringify({ gets: g.feedGets }));
  restoreFetch();
}
{
  // Hash-less record + Arabic headline, feed confirms missing -> downgraded (unchanged).
  const env = mockEnv();
  env.store.set(slotKey("sports", DATE, 1), JSON.stringify({
    page: "sports", status: "done", leg: "worker",
    headline: AR_TITLE, updated_utc: NOW,
  }));
  const feed = [post(0, 1 * H), post(1, 2 * H)];
  stubGraph({ feed });
  captureLogs();
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  releaseLogs();
  const after = JSON.parse(env.store.get(slotKey("sports", DATE, 1)));
  check("P1-4b hash-less + title, feed confirms missing -> downgraded to failed",
    after.status === "failed", JSON.stringify(after));
  restoreFetch();
}
{
  // Hash-less record with NEITHER headline nor title -> gate skipped (unchanged).
  const env = mockEnv();
  env.store.set(slotKey("sports", DATE, 1), JSON.stringify({
    page: "sports", status: "done", leg: "worker", updated_utc: NOW,
  }));
  stubGraph({ feed: [post(0, 1 * H), post(1, 2 * H)] });
  captureLogs();
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  releaseLogs();
  const after = JSON.parse(env.store.get(slotKey("sports", DATE, 1)));
  check("P1-4b hash-less, no headline/title -> gate skipped, downgraded to failed",
    after.status === "failed", JSON.stringify(after));
  check("P1-4b hash-less, no headline/title -> no feed-check log",
    !logged("sweep_feed_check_unknown"), JSON.stringify(captured));
  restoreFetch();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
