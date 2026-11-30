// test-h1-breaking-events-strict-pick.mjs — H-1 (A #68) regression test
// (30 Nov 2026). Fable 5.2's nine-assert test for the picked design (A):
// pick-only strict breaking-events reader family (readBreakingEventsStrict
// + readBreakingEventsWindowStrict); the lenient reader is untouched and
// pickBreakingItem fails closed with reason "breaking-events-kv-unavailable"
// when the breaking-events window cannot be read.
//
// Mechanical notes (no design change):
//   - Fable named this tests/h1_breaking_events_strict_pick.test.js; the
//     worker repo's convention is root-level test-*.mjs (run_suite2.sh
//     globs test*.mjs + tests/test*.mjs), so it lives here instead.
//   - The strict readers are NOT exported (Fable's diff adds no exports),
//     so every assert goes through the exported pickBreakingItem, plus the
//     exported lenient readBreakingEvents for assert 7.
//   - breakingEventsKey / seenKey are not exported either; the test spells
//     their formats from worker.js (L9188 `brk:events:sports:<date>`,
//     L277 `kahwa:seen:<date>`). storyEventsKey IS exported and used.
//   - Fable's diff comment lines are applied as ADDED lines: hunk 1 adds
//     11 lines (2 comment + 9 code) and hunk 2 adds 15 (2 comment + 13
//     code), which is the only reading consistent with his hunk headers.
// Run: node test-h1-breaking-events-strict-pick.mjs   (from the repo root)
// No real network: global fetch is mocked (one canned RSS feed, FotMob
// down). No real KV: an in-memory mock with per-key failure control.
import {
  pickBreakingItem, readBreakingEvents,
  prevAlgiersDate, storyEventsKey,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const DATE = "2026-11-30";
const YEST = prevAlgiersDate(DATE); // "2026-11-29" (verified)
const NOW = Date.parse("2026-11-30T10:00:00Z");
const BK_TODAY = `brk:events:sports:${DATE}`;
const BK_YEST = `brk:events:sports:${YEST}`;
const SEEN_KEY = `kahwa:seen:${DATE}`;
const SHARED_TODAY = storyEventsKey("sports", DATE);

// One fresh, important candidate (score 55: official 30 + world-cup 25,
// age 5 min): the same fixture the pre-fix probe picked on main 785a5895.
const FEED_XML = `<rss version="2.0"><channel><title>Test</title><item>` +
  `<title>رسمي: ريال مدريد يعلن التعاقد مع مبابي قبل كأس العالم</title>` +
  `<description>أعلن ريال مدريد رسمياً التعاقد مع كيليان مبابي حتى 2029.</description>` +
  `<link>https://example.com/mbappe</link><guid>mbappe-1</guid>` +
  `<pubDate>${new Date(NOW - 5 * 60000).toUTCString()}</pubDate>` +
  `</item></channel></rss>`;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("fotmob")) throw new Error("fotmob down (simulated)");
  if (u.includes("news.google.com/rss/search?q=when:24h+%D9%83")) return new Response(FEED_XML, { status: 200 });
  return new Response("", { status: 200 });
};

// KV mock: entries resolve, keys in throwKeys reject (per-key failure).
function makeKv(entries = {}, throwKeys = []) {
  const store = new Map(Object.entries(entries));
  const throws = new Set(throwKeys);
  return {
    store,
    get: async (k) => {
      if (throws.has(k)) throw new Error("KV down (simulated) for " + k);
      return store.has(k) ? store.get(k) : null;
    },
    put: async (k, v) => { store.set(k, v); },
  };
}
const env = (kv) => ({ KAHWA_STATE: kv });
const isClosed = (r) =>
  r.picked === null && r.reason === "breaking-events-kv-unavailable" &&
  r.unimportant === 0 && r.eventDupes === 0 && r.matchDupes === 0;

// ---------- (1) today breaking-events read rejects -> fail closed ----------
{
  const r = await pickBreakingItem(env(makeKv({}, [BK_TODAY])), DATE, NOW);
  check("1 today breaking key rejects -> breaking-events-kv-unavailable, zero counters", isClosed(r), JSON.stringify(r));
}

// ---------- (2) yesterday breaking-events read rejects -> fail closed ----------
{
  const r = await pickBreakingItem(env(makeKv({}, [BK_YEST])), DATE, NOW);
  check("2 yesterday breaking key rejects -> breaking-events-kv-unavailable, zero counters", isClosed(r), JSON.stringify(r));
}

// ---------- (3) corrupt payload in either breaking key -> fail closed ----------
{
  const bad = ["{not json", "", '{"a":1}']; // malformed, empty, valid non-array
  let ok = true; const seen = [];
  for (const key of [BK_TODAY, BK_YEST]) {
    for (const raw of bad) {
      const r = await pickBreakingItem(env(makeKv({ [key]: raw })), DATE, NOW);
      if (!isClosed(r)) { ok = false; seen.push(`${key} ${JSON.stringify(raw)} -> ${JSON.stringify(r.reason)}`); }
    }
  }
  check("3 malformed/empty/non-array payload in either breaking key -> breaking-events-kv-unavailable (6/6)", ok, seen.join("; "));
}

// ---------- (4) missing breaking-events key (null) stays valid ----------
{
  const r = await pickBreakingItem(env(makeKv({})), DATE, NOW);
  check("4 missing breaking key -> pick proceeds, no unavailable reason", r.picked !== null && (r.picked.title || "").includes("مبابي") && r.reason !== "breaking-events-kv-unavailable", JSON.stringify({ picked: r.picked && r.picked.title, reason: r.reason }));
}

// ---------- (5) valid arrays keep the old semantics ----------
{
  // (a) live event, same title -> still blocks the candidate (eventDupes 1).
  const live = await pickBreakingItem(env(makeKv({ [BK_TODAY]: JSON.stringify([{ title: "ريال مدريد يعلن التعاقد مع مبابي قبل كأس العالم" }]) })), DATE, NOW);
  // (b) EXPIRED claim, same title -> filtered, candidate is picked.
  const expired = await pickBreakingItem(env(makeKv({ [BK_TODAY]: JSON.stringify([{ title: "ريال مدريد يعلن التعاقد مع مبابي قبل كأس العالم", claimed: true, until: NOW - 60000 }]) })), DATE, NOW);
  // (c) legacy record WITHOUT identity, reworded title: title overlap with
  // the candidate is 0.6 (< 0.7), so only the identity the strict reader
  // computes from the title ("ريال مدريد|transfer") can block it.
  const legacy = await pickBreakingItem(env(makeKv({ [BK_TODAY]: JSON.stringify([{ title: "انتقال مبابي إلى ريال مدريد" }]) })), DATE, NOW);
  const ok = live.picked === null && live.eventDupes === 1 &&
    expired.picked !== null && (expired.picked.title || "").includes("مبابي") && expired.eventDupes === 0 &&
    legacy.picked === null && legacy.eventDupes === 1;
  check("5 valid arrays: live blocks, expired claim filtered, legacy identity mapped", ok, JSON.stringify({ live: [live.picked, live.eventDupes], expired: [expired.picked && expired.picked.title, expired.eventDupes], legacy: [legacy.picked, legacy.eventDupes] }));
}

// ---------- (6) rejected shared sports-event read -> fail closed ----------
{
  const r = await pickBreakingItem(env(makeKv({}, [SHARED_TODAY])), DATE, NOW);
  check("6 shared sports-event read rejects -> breaking-events-kv-unavailable, zero counters", isClosed(r), JSON.stringify(r));
}

// ---------- (7) lenient readBreakingEvents is unchanged ----------
{
  const throwing = { KAHWA_STATE: { get: async () => { throw new Error("KV down (simulated)"); }, put: async () => {} } };
  const a = await readBreakingEvents(throwing, DATE, NOW);
  const b = await readBreakingEvents(env(makeKv({ [BK_TODAY]: "{not json" })), DATE, NOW);
  const c = await readBreakingEvents(env(makeKv({ [BK_TODAY]: '{"a":1}' })), DATE, NOW);
  const d = await readBreakingEvents(env(makeKv({ [BK_TODAY]: "" })), DATE, NOW);
  const ok = Array.isArray(a) && a.length === 0 && Array.isArray(b) && b.length === 0 &&
    Array.isArray(c) && c.length === 0 && Array.isArray(d) && d.length === 0;
  check("7 lenient readBreakingEvents unchanged: reject/malformed/non-array/empty -> []", ok, JSON.stringify({ a, b, c, d }));
}

// ---------- (8) seen-key rejection still wins, before the window read ----------
{
  const r = await pickBreakingItem(env(makeKv({}, [SEEN_KEY])), DATE, NOW);
  check("8 seen-key rejection -> seen-kv-unavailable (before strict window read)", r.picked === null && r.reason === "seen-kv-unavailable", JSON.stringify(r));
}

// ---------- (9) selection + dedupe counters match the pre-fix behaviour ----------
{
  // Pre-fix values, probed on pristine main 785a5895 (30 Nov 2026, before
  // the patch): healthy empty window picks the candidate with
  // unimportant/eventDupes/matchDupes all 0; a live same-title event
  // blocks it with eventDupes 1. The patched strict path must reproduce
  // both exactly.
  const healthy = await pickBreakingItem(env(makeKv({})), DATE, NOW);
  const duped = await pickBreakingItem(env(makeKv({ [BK_TODAY]: JSON.stringify([{ title: "ريال مدريد يعلن التعاقد مع مبابي قبل كأس العالم" }]) })), DATE, NOW);
  const ok = healthy.picked !== null && (healthy.picked.title || "").includes("مبابي") &&
    healthy.unimportant === 0 && healthy.eventDupes === 0 && healthy.matchDupes === 0 &&
    duped.picked === null && duped.eventDupes === 1 && duped.unimportant === 0 && duped.matchDupes === 0;
  check("9 fully readable window: selection + counters match pre-fix behaviour", ok, JSON.stringify({ healthy: [healthy.picked && healthy.picked.title, healthy.unimportant, healthy.eventDupes, healthy.matchDupes], duped: [duped.picked, duped.unimportant, duped.eventDupes, duped.matchDupes] }));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
