// test-fix-w3-f07-feed-coverage-2026-12-03.mjs — Wave 6 W3-F07:
// pageFeedHasStory only looked at the newest 25 feed posts, so a
// story pushed past 25 by a burst was reported "missing" and the
// sweep re-created it (duplicate). The fix is a time-bounded
// paginated scan (limit=100, max 3 pages, 20 s deadline) with a
// coverage proof: `false` ONLY when the scan provably reached the
// story's floor (slot_start - 15 min) or the cursors ran out;
// anything uncovered is `null` (hold). Plus the 46 h /sweep
// selection guard, the 72 h stale_slot guard, post-id-first order,
// null escalation, and the read-only plan + debug endpoints.
//   node test-fix-w3-f07-feed-coverage-2026-12-03.mjs   (exit 0 = all pass)
import worker, { pageFeedHasStory, checkFeedForStory, newFeedSnapshot, sweepFeedNullKey, sweepHoldEscalatedKey, sweepRecover } from "./worker.js";

const TITLE = "FIFA victim of cyber attack, files related to World Cup stake selloff unaffected";
// BL-03 P1-4a: scan-mechanics fixtures use this Arabic headline as the
// needle — an English needle now holds before any scan, so TITLE can no
// longer drive a feed scan. TITLE stays for the non-scanning fixtures.
const AR_TITLE = "فيفا ضحية هجوم سيبراني وملفات تتعلق ببيع حصة كأس العالم لم تتأثر";
const NOW = Date.now();
const H = 3600e3;
const GLUE_KEY = "test-glue-key";
const slotKey = (page, date, slot) => `slot:${page}:${date}:${slot}`;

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
    FB_PAGE_ID_NEWS: "222",
    FB_PAGE_TOKEN_NEWS: "tokn",
    FB_PAGE_ID_TECH: "333",
    FB_PAGE_TOKEN_TECH: "tokt",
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

// Mocked Graph: a flat newest-first feed, sliced by the request's
// limit=/offset= (the worker follows paging.next verbatim, so the
// mock's next URLs carry offset+limit). `since` is deliberately
// IGNORED, like a Graph that does not honour it — coverage must come
// from created_time, never from since.
// Options: { feed, failAtPage, loopBackPage, goodIds, onUrl }
function stubGraph({ feed, failAtPage = 0, loopBackPage = 0, goodIds = new Set() } = {}) {
  let feedGets = 0;
  let idGets = 0;
  const urls = [];
  let firstFeedUrl = null;
  globalThis.fetch = async (url) => {
    const u = String(url);
    urls.push(u);
    if (u.includes("/posts?")) {
      feedGets++;
      if (!firstFeedUrl) firstFeedUrl = u;
      const q = new URL(u);
      const limit = Number(q.searchParams.get("limit") || 100);
      const offset = Number(q.searchParams.get("offset") || 0);
      const pageNo = Math.floor(offset / limit) + 1;
      if (failAtPage && pageNo === failAtPage) return new Response("boom", { status: 500 });
      const data = feed.slice(offset, offset + limit);
      const body = { data };
      const nextOffset = offset + limit;
      if (loopBackPage && pageNo === loopBackPage) {
        body.paging = { next: firstFeedUrl }; // cursor repeats: loop
      } else if (nextOffset < feed.length) {
        body.paging = { next: `https://graph.facebook.com/mock/posts?offset=${nextOffset}&limit=${limit}` };
      }
      return new Response(JSON.stringify(body), { status: 200 });
    }
    const m = u.match(/\/v26\.0\/([^/?]+)\?fields=id/);
    if (m) {
      idGets++;
      const id = decodeURIComponent(m[1]);
      if (goodIds.has(id)) return new Response(JSON.stringify({ id }), { status: 200 });
      return new Response(JSON.stringify({ error: { message: "not found" } }), { status: 404 });
    }
    throw new Error("unexpected fetch: " + u);
  };
  return { get feedGets() { return feedGets; }, get idGets() { return idGets; }, urls };
}

function post(i, ageMs, message) {
  return { id: `p${i}`, created_time: isoAgo(ageMs), message: message ?? `regular story number ${i} from the feed` };
}
function burstFeed(n, stepMs, matchAt = -1) {
  const feed = [];
  for (let i = 0; i < n; i++) {
    feed.push(post(i, i * stepMs, i === matchAt ? `roundup: ${TITLE} — ${AR_TITLE}` : undefined));
  }
  return feed;
}

// The OLD 25-post code, copied verbatim from worker.js @ dd6e7ce4
// (L9872-9895) — the regression proof runs it on the same fixture.
async function oldPageFeedHasStory(env, category, storyTitle) {
  const meta = { sports: { pageIdVar: "FB_PAGE_ID_SPORTS", tokenVar: "FB_PAGE_TOKEN_SPORTS" } }[category];
  const pageId = env[meta.pageIdVar];
  const token = env[meta.tokenVar];
  if (!pageId || !token || !storyTitle) return null;
  const needle = String(storyTitle).slice(0, 80);
  if (needle.length < 10) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(`https://graph.facebook.com/v26.0/${pageId}/posts?fields=message&limit=25&access_token=${encodeURIComponent(token)}`, { signal: ctrl.signal });
      if (!res.ok) return null;
      const j = await res.json().catch(() => null);
      if (!j) return null;
      const posts = j?.data || [];
      return posts.some((p) => typeof p.message === "string" && p.message.includes(needle));
    } finally {
      clearTimeout(timer);
    }
  } catch { return null; }
}

// ---------- 1. same-day recovery -> true, 1 GET ----------
{
  const env = mockEnv();
  const feed = [post(0, 1 * H), post(1, 2 * H), post(2, 3 * H, `roundup: ${AR_TITLE}`)];
  const g = stubGraph({ feed });
  const r = await checkFeedForStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 10 * H });
  check("same-day recovery -> true, 1 GET", r.result === true && r.reason === "feed_hit" && g.feedGets === 1, JSON.stringify({ result: r.result, reason: r.reason, gets: g.feedGets }));
  restoreFetch();
}

// ---------- 2. 48 h-old burst recovery (70 posts, hash at position 62) ----------
{
  const env = mockEnv();
  const feed = burstFeed(70, 40 * 60e3, 61); // match is the 62nd post
  const g = stubGraph({ feed });
  const r = await checkFeedForStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 47 * H });
  check("48h burst recovery -> true, 1 GET", r.result === true && r.reason === "feed_hit" && g.feedGets === 1, JSON.stringify({ result: r.result, reason: r.reason, gets: g.feedGets }));
  // Regression proof: the OLD 25-post code on the SAME fixture -> false.
  const old = await oldPageFeedHasStory(env, "sports", TITLE);
  check("REGRESSION PROOF: old 25-post code -> false on same fixture", old === false, JSON.stringify(old));
  restoreFetch();
}
{
  // Same fixture with page size forced to 25: paging exercised, 3 GETs.
  const env = mockEnv();
  const feed = burstFeed(70, 40 * 60e3, 61);
  const g = stubGraph({ feed });
  const r = await checkFeedForStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 47 * H, pageSize: 25 });
  check("48h burst, pageSize=25 -> true, 3 GETs", r.result === true && g.feedGets === 3, JSON.stringify({ result: r.result, gets: g.feedGets, pages: r.pagesFetched }));
  restoreFetch();
}

// ---------- 3. absent + coverage proven -> false ----------
{
  const env = mockEnv();
  const feed = [];
  for (let i = 0; i < 30; i++) feed.push(post(i, (i + 1) * 100 * 60e3));
  const g = stubGraph({ feed });
  const r = await checkFeedForStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 47 * H });
  check("absent + coverage proven -> false (exhausted)", r.result === false && r.reason === "feed_miss_exhausted" && r.coverageProven === true && g.feedGets === 1, JSON.stringify({ result: r.result, reason: r.reason, gets: g.feedGets }));
  restoreFetch();
}

// ---------- 4. absent + budget used up (400 newer posts) -> null after 3 GETs ----------
{
  const env = mockEnv();
  const feed = burstFeed(400, 5 * 60e3);
  const g = stubGraph({ feed });
  const r = await checkFeedForStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 47 * H });
  check("absent + budget used up -> null after 3 GETs", r.result === null && r.reason === "unknown_budget" && g.feedGets === 3, JSON.stringify({ result: r.result, reason: r.reason, gets: g.feedGets }));
  restoreFetch();
}

// ---------- 5. error on page 2 -> null ----------
{
  const env = mockEnv();
  const feed = burstFeed(150, 10 * 60e3);
  const g = stubGraph({ feed, failAtPage: 2 });
  const r = await checkFeedForStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 47 * H });
  check("error on page 2 -> null", r.result === null && r.reason === "unknown_graph_error" && g.feedGets === 2, JSON.stringify({ result: r.result, reason: r.reason, gets: g.feedGets }));
  restoreFetch();
}

// ---------- 6. match on page 1 + page 2 fails -> true (shared snapshot) ----------
{
  const env = mockEnv();
  const feed = burstFeed(150, 10 * 60e3, 5); // match on page 1
  const g = stubGraph({ feed, failAtPage: 2 });
  const snap = newFeedSnapshot(env, "sports", NOW - 47 * H - 15 * 60e3);
  const a = await checkFeedForStory(env, "sports", "عنوان لا يطابق أي شيء هنا على الإطلاق", { slotStartMs: NOW - 47 * H, snapshot: snap });
  check("match-later-fail setup: first check null (page 2 fails)", a.result === null && a.reason === "unknown_graph_error", JSON.stringify({ result: a.result, reason: a.reason }));
  const b = await checkFeedForStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 47 * H, snapshot: snap });
  check("match on page 1 + page 2 failed -> true", b.result === true && b.reason === "feed_hit" && g.feedGets === 2, JSON.stringify({ result: b.result, reason: b.reason, gets: g.feedGets }));
  restoreFetch();
}

// ---------- 7. cursor loop -> null ----------
{
  const env = mockEnv();
  const feed = burstFeed(150, 10 * 60e3);
  const g = stubGraph({ feed, loopBackPage: 2 });
  const r = await checkFeedForStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 47 * H });
  check("cursor loop -> null", r.result === null && r.reason === "unknown_cursor_loop" && g.feedGets === 2, JSON.stringify({ result: r.result, reason: r.reason, gets: g.feedGets }));
  restoreFetch();
}

// ---------- 8. pinned old post first ----------
{
  // (a) Not exhausted: the pinned post's age must NOT fake coverage.
  const env = mockEnv();
  const feed = [post(0, 5 * 24 * H, "pinned announcement from five days ago")];
  for (let i = 1; i <= 5; i++) feed.push(post(i, i * H));
  for (let i = 6; i < 150; i++) feed.push(post(i, (i - 5) * H));
  const g = stubGraph({ feed });
  const r = await checkFeedForStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 47 * H });
  check("pinned old post first, not exhausted -> null (no fake coverage)", r.result === null && r.reason === "unknown_cursor_loop" && g.feedGets === 1, JSON.stringify({ result: r.result, reason: r.reason, gets: g.feedGets }));
  restoreFetch();
}
{
  // (b) Exhausted: the whole feed was seen, so false is genuinely proven.
  const env = mockEnv();
  const feed = [post(0, 5 * 24 * H, "pinned announcement from five days ago")];
  for (let i = 1; i <= 5; i++) feed.push(post(i, i * H));
  const g = stubGraph({ feed });
  const r = await checkFeedForStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 47 * H });
  check("pinned old post first, exhausted -> false", r.result === false && r.reason === "feed_miss_exhausted" && g.feedGets === 1, JSON.stringify({ result: r.result, reason: r.reason, gets: g.feedGets }));
  restoreFetch();
}

// ---------- 9. snapshot sharing: 12 slots, different floors -> <=3 GETs ----------
{
  const env = mockEnv();
  const feed = burstFeed(250, 12 * 60e3);
  const g = stubGraph({ feed });
  // Seed at (or older than) the earliest floor, as sweepRecover does;
  // a newer seed would force a correct-but-costly re-seed per slot.
  const snap = newFeedSnapshot(env, "sports", NOW - 50 * H);
  let allResolved = true;
  for (let k = 0; k < 12; k++) {
    const slotStartMs = NOW - (5 + k * 4) * H; // floors from ~5 h to ~49 h
    const r = await checkFeedForStory(env, "sports", `عنوان غير مرتبط رقم ${k} لا يطابق أي شيء`, { slotStartMs, snapshot: snap });
    if (r.result !== false || r.coverageProven !== true) allResolved = false;
  }
  check("snapshot sharing: 12 slots -> <=3 GETs total", g.feedGets <= 3 && allResolved, JSON.stringify({ gets: g.feedGets, allResolved }));
  restoreFetch();
}

// ---------- 10. post-id path via sweepRecover ----------
const DATE = algiersDateStr(0);
{
  // (a) id true -> verified-done, NO feed GET.
  const env = mockEnv();
  env.store.set(slotKey("sports", DATE, 1), JSON.stringify({
    page: "sports", status: "done", leg: "worker", story_hash: "abc123",
    headline: TITLE, post_id: "111_999", updated_utc: NOW,
  }));
  const g = stubGraph({ feed: [], goodIds: new Set(["111_999"]) });
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  const after = JSON.parse(env.store.get(slotKey("sports", DATE, 1)));
  check("post-id true -> verified-done, no feed GET", after.status === "done" && after.verified === "fb-id" && g.feedGets === 0 && g.idGets === 1, JSON.stringify({ after, feedGets: g.feedGets, idGets: g.idGets }));
  restoreFetch();
}
{
  // (b) id false (404) -> feed scan decides: feed hit -> verified-done.
  const env = mockEnv();
  env.store.set(slotKey("sports", DATE, 1), JSON.stringify({
    page: "sports", status: "done", leg: "worker", story_hash: "abc123",
    headline: AR_TITLE, post_id: "111_999", updated_utc: NOW,
  }));
  const feed = [post(0, 1 * H, `roundup: ${AR_TITLE}`)];
  const g = stubGraph({ feed, goodIds: new Set() });
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  const after = JSON.parse(env.store.get(slotKey("sports", DATE, 1)));
  check("post-id false + feed hit -> verified-done", after.status === "done" && after.verified === "fb-id" && g.feedGets === 1, JSON.stringify({ after, feedGets: g.feedGets }));
  restoreFetch();
}
{
  // (c) id false + feed miss covered -> downgraded to failed (no re-post here).
  const env = mockEnv();
  env.store.set(slotKey("sports", DATE, 1), JSON.stringify({
    page: "sports", status: "done", leg: "worker", story_hash: "abc123",
    headline: AR_TITLE, post_id: "111_999", updated_utc: NOW,
  }));
  const feed = [post(0, 1 * H), post(1, 2 * H)];
  const g = stubGraph({ feed, goodIds: new Set() });
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  const after = JSON.parse(env.store.get(slotKey("sports", DATE, 1)));
  check("post-id false + feed miss covered -> downgraded to failed", after.status === "failed", JSON.stringify(after));
  restoreFetch();
}

// ---------- 11. `since` ignored -> false via created_time ----------
{
  const env = mockEnv();
  const feed = [post(0, 48 * H), post(1, 50 * H)]; // older than the since floor: Graph ignored since
  const g = stubGraph({ feed });
  const r = await checkFeedForStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 47 * H });
  const sentSince = g.urls.some((u) => u.includes("since="));
  check("since ignored -> false via created_time", r.result === false && r.coverageProven === true && sentSince, JSON.stringify({ result: r.result, sentSince }));
  restoreFetch();
}

// ---------- 12. age guards ----------
{
  // (a) slot >72 h -> null stale_slot, zero GETs.
  const env = mockEnv();
  const g = stubGraph({ feed: [] });
  const r = await checkFeedForStory(env, "sports", TITLE, { slotStartMs: NOW - 73 * H });
  check("slot >72h -> null stale_slot, 0 GETs", r.result === null && r.reason === "stale_slot" && g.feedGets === 0, JSON.stringify({ result: r.result, reason: r.reason, gets: g.feedGets }));
  restoreFetch();
}
{
  // (b) /sweep refuses slots >46 h old: ?date= three days back selects nothing.
  const env = mockEnv();
  const oldDate = algiersDateStr(-3);
  const req = new Request(`https://worker.test/sweep?date=${oldDate}`, { headers: { Authorization: `Bearer ${GLUE_KEY}` } });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  const body = await res.json();
  check("sweep refuses slots >46h (date 3 days back)", res.status === 200 && body.recovery_started === 0 && (body.still_missed || []).length === 0 && (body.age_refused || []).length === 36, JSON.stringify({ status: res.status, recovery_started: body.recovery_started, age_refused: (body.age_refused || []).length }));
}
{
  // (c) Control: yesterday's date selects all 36 (past T+90, under 46 h).
  const env = mockEnv();
  const yDate = algiersDateStr(-1);
  stubGraph({ feed: [] });
  const req = new Request(`https://worker.test/sweep?date=${yDate}`, { headers: { Authorization: `Bearer ${GLUE_KEY}` } });
  const waitUntilCalls = [];
  const ctx = { waitUntil(p) { waitUntilCalls.push(p); if (p && typeof p.catch === "function") p.catch(() => {}); } };
  const res = await worker.fetch(req, env, ctx);
  const body = await res.json();
  await Promise.all(waitUntilCalls.map((p) => p.catch(() => {})));
  check("sweep control: yesterday selects 36, none age-refused", res.status === 200 && body.recovery_started === 36 && (body.age_refused || []).length === 0, JSON.stringify({ status: res.status, recovery_started: body.recovery_started, age_refused: (body.age_refused || []).length }));
  restoreFetch();
}

// ---------- 13. null escalation ----------
const capturedLogs = [];
const realLog = console.log;
function captureLogs() { capturedLogs.length = 0; console.log = (...a) => { capturedLogs.push(a.join(" ")); }; }
function releaseLogs() { console.log = realLog; }
{
  // (a) 3rd null in a row -> sweep_feed_check_unresolved + KV flag.
  const env = mockEnv();
  env.store.set(slotKey("sports", DATE, 1), JSON.stringify({
    page: "sports", status: "done", leg: "worker", story_hash: "abc123",
    headline: TITLE, updated_utc: NOW,
  }));
  env.store.set(sweepFeedNullKey("sports", DATE, 1), JSON.stringify({ n: 2, at: NOW }));
  stubGraph({ feed: [], failAtPage: 1 });
  captureLogs();
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  releaseLogs();
  const flag = env.store.get(sweepHoldEscalatedKey(DATE, 1));
  const logged = capturedLogs.some((l) => l.includes("sweep_feed_check_unresolved"));
  const after = JSON.parse(env.store.get(slotKey("sports", DATE, 1)));
  check("3rd null in a row -> unresolved log + escalated flag, record held", logged && !!flag && after.status === "done", JSON.stringify({ logged, flag: !!flag, status: after.status }));
  restoreFetch();
}
{
  // (b) slot >40 h old + null -> escalates on the first null.
  const env = mockEnv();
  const oldDate = algiersDateStr(-2);
  env.store.set(slotKey("sports", oldDate, 1), JSON.stringify({
    page: "sports", status: "done", leg: "worker", story_hash: "abc123",
    headline: TITLE, updated_utc: NOW - 50 * H,
  }));
  stubGraph({ feed: [], failAtPage: 1 });
  captureLogs();
  await sweepRecover(env, oldDate, [{ page: "sports", slot: 1 }]);
  releaseLogs();
  const flag = env.store.get(sweepHoldEscalatedKey(oldDate, 1));
  const logged = capturedLogs.some((l) => l.includes("sweep_feed_check_unresolved"));
  check("slot >40h + null -> escalates immediately", logged && !!flag, JSON.stringify({ logged, flag: !!flag }));
  restoreFetch();
}

// ---------- 14. plan=1 endpoint: read-only ----------
{
  const env = mockEnv();
  const yDate = algiersDateStr(-1);
  env.store.set(slotKey("sports", yDate, 1), JSON.stringify({
    page: "sports", status: "done", leg: "worker", story_hash: "abc123",
    headline: AR_TITLE, updated_utc: NOW,
  }));
  const feed = [post(0, 1 * H, `roundup: ${AR_TITLE}`)];
  stubGraph({ feed });
  const req = new Request(`https://worker.test/sweep?date=${yDate}&plan=1`, { headers: { Authorization: `Bearer ${GLUE_KEY}` } });
  const waitUntilCalls = [];
  const res = await worker.fetch(req, env, { waitUntil(p) { waitUntilCalls.push(p); } });
  const body = await res.json();
  const slotRow = (body.slots || []).find((s) => s.page === "sports" && s.slot === 1);
  const after = JSON.parse(env.store.get(slotKey("sports", yDate, 1)));
  check("plan=1: verified-done, no KV writes, no re-runs, record untouched",
    res.status === 200 && body.plan === true && slotRow?.decision === "verified-done" && slotRow?.coverageProven === true
    && env.puts.length === 0 && waitUntilCalls.length === 0 && after.status === "done" && !after.verified,
    JSON.stringify({ status: res.status, row: slotRow, puts: env.puts.length, waitUntil: waitUntilCalls.length }));
  restoreFetch();
}
{
  const env = mockEnv();
  const req = new Request(`https://worker.test/sweep?date=${algiersDateStr(-1)}&plan=1`, {});
  const res = await worker.fetch(req, env, { waitUntil() {} });
  check("plan=1 without auth -> 401", res.status === 401, String(res.status));
}

// ---------- 15. debug endpoint ----------
{
  const env = mockEnv();
  const feed = [post(0, 1 * H, `roundup: ${AR_TITLE}`)];
  stubGraph({ feed });
  const floorIso = new Date(NOW - 47 * H).toISOString();
  const req = new Request(`https://worker.test/debug/feed-has-story?page=sports&title=${encodeURIComponent(AR_TITLE)}&floor=${encodeURIComponent(floorIso)}`, { headers: { Authorization: `Bearer ${GLUE_KEY}` } });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  const body = await res.json();
  check("debug endpoint: match -> true, no KV writes", res.status === 200 && body.ok === true && body.result === true && body.reason === "feed_hit" && env.puts.length === 0, JSON.stringify({ status: res.status, result: body.result, reason: body.reason, puts: env.puts.length }));
  restoreFetch();
}
{
  const env = mockEnv();
  const req = new Request(`https://worker.test/debug/feed-has-story?page=sports&title=${encodeURIComponent(TITLE)}`, {});
  const res = await worker.fetch(req, env, { waitUntil() {} });
  check("debug endpoint without auth -> 401", res.status === 401, String(res.status));
}
{
  const env = mockEnv();
  const req = new Request(`https://worker.test/debug/feed-has-story?page=nope&title=${encodeURIComponent(TITLE)}`, { headers: { Authorization: `Bearer ${GLUE_KEY}` } });
  const res = await worker.fetch(req, env, { waitUntil() {} });
  check("debug endpoint bad page -> 400", res.status === 400, String(res.status));
}

// ---------- 16. tri-state wrapper kept: pageFeedHasStory ----------
{
  const env = mockEnv();
  stubGraph({ feed: [], failAtPage: 1 });
  const r = await pageFeedHasStory(env, "sports", AR_TITLE);
  check("wrapper: Graph 500 -> null", r === null, JSON.stringify(r));
  restoreFetch();
}
{
  const env = mockEnv();
  const feed = [post(0, 1 * H, `roundup: ${AR_TITLE}`)];
  stubGraph({ feed });
  const r = await pageFeedHasStory(env, "sports", AR_TITLE, { slotStartMs: NOW - 10 * H });
  check("wrapper: match -> true", r === true, JSON.stringify(r));
  restoreFetch();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
