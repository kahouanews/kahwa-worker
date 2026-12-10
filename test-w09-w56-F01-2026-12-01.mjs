// test-w09-w56-F01-2026-12-01.mjs — w56-F01: pageFeedHasStory is
// tri-state (true = confirmed on the Page, false = confirmed missing,
// null = could not verify) and sweepRecover HOLDS (no downgrade, no
// re-fire) on null instead of treating a Graph failure as a confirmed
// miss and re-posting a story that is already live.
//   node test-w09-w56-F01-2026-12-01.mjs   (exit 0 = all pass)
// BL-03 (10 Dec 2026): TITLE switched to Arabic — see note at TITLE.
import { pageFeedHasStory, sweepRecover } from "./worker.js";

// Relative slot date: sweepRecover refuses slots older than
// SWEEP_STALE_SLOT_MS (72 h, worker.js:353). A frozen 2026-12-01 slot
// is 171 h old at the 8 Dec run, so the sweep never reaches the Graph
// check. Yesterday's Algiers date is 17–41 h old — fresh enough to
// run, old enough that slot 1 has certainly started.
const algiersToday = () => new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 10);
const DATE = new Date(Date.parse(algiersToday() + "T00:00:00Z") - 24 * 3600 * 1000).toISOString().slice(0, 10);
// BL-03 P1-4a: the needle must be Arabic — a non-Arabic needle now holds
// (unknown_non_arabic_needle) instead of confirming a miss, so the
// confirmed-miss / downgrade paths below would never run with an English
// title. Same story as before, Arabic wording (as AR_TITLE in w3-f07).
const TITLE = "فيفا ضحية هجوم سيبراني وملفات تتعلق ببيع حصة كأس العالم لم تتأثر";
const SLOT_KEY = `slot:sports:${DATE}:1`;

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

function mockEnv() {
  const store = new Map();
  return {
    store,
    WORKER_ENABLED: "false", // runSlot (if ever reached) aborts before any write/fetch
    FB_PAGE_ID_SPORTS: "111",
    FB_PAGE_TOKEN_SPORTS: "tok",
    KAHWA_STATE: {
      async get(key, type) {
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) { store.set(key, value); },
      async delete(key) { store.delete(key); },
    },
  };
}

const realFetch = globalThis.fetch;
function stubGraph(handler) {
  globalThis.fetch = async (url) => handler(String(url));
}
function restoreFetch() { globalThis.fetch = realFetch; }

// ---------- unit: failure arms return null, not false ----------
{
  const env = mockEnv();
  stubGraph(async () => new Response("boom", { status: 500 }));
  const r = await pageFeedHasStory(env, "sports", TITLE);
  check("unit: Graph 500 -> null (not false)", r === null, JSON.stringify(r));
  restoreFetch();
}
{
  const env = mockEnv();
  stubGraph(async () => { throw new Error("network down"); });
  const r = await pageFeedHasStory(env, "sports", TITLE);
  check("unit: fetch throw -> null", r === null, JSON.stringify(r));
  restoreFetch();
}
{
  const env = mockEnv();
  stubGraph(async () => new Response("not-json{{", { status: 200 }));
  const r = await pageFeedHasStory(env, "sports", TITLE);
  check("unit: unparsable JSON -> null", r === null, JSON.stringify(r));
  restoreFetch();
}
{
  const env = mockEnv();
  delete env.FB_PAGE_TOKEN_SPORTS;
  const r = await pageFeedHasStory(env, "sports", TITLE);
  check("unit: missing token -> null", r === null, JSON.stringify(r));
}
{
  const env = mockEnv();
  stubGraph(async () => new Response(JSON.stringify({ data: [{ message: "nothing matching here" }] }), { status: 200 }));
  const r = await pageFeedHasStory(env, "sports", TITLE);
  check("unit: Graph 200, no match -> false (confirmed miss)", r === false, JSON.stringify(r));
  restoreFetch();
}
{
  const env = mockEnv();
  stubGraph(async () => new Response(JSON.stringify({ data: [{ message: "roundup: " + TITLE }] }), { status: 200 }));
  const r = await pageFeedHasStory(env, "sports", TITLE);
  check("unit: Graph 200, needle present -> true", r === true, JSON.stringify(r));
  restoreFetch();
}

// ---------- integration: sweep holds a done record on Graph 500 ----------
{
  const env = mockEnv();
  env.store.set(SLOT_KEY, JSON.stringify({
    page: "sports", status: "done", leg: "worker", story_hash: "abc123",
    headline: TITLE, updated_utc: Date.now(),
  }));
  const seenUrls = [];
  stubGraph(async (url) => {
    seenUrls.push(url);
    return new Response("boom", { status: 500 });
  });
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  restoreFetch();
  const after = JSON.parse(env.store.get(SLOT_KEY));
  check("sweep: Graph 500 -> record stays done (no downgrade)", after.status === "done", JSON.stringify(after));
  check("sweep: Graph 500 -> no re-fire fetch attempted", seenUrls.every((u) => u.includes("graph.facebook.com")), JSON.stringify(seenUrls));
}

// ---------- integration control: confirmed miss still downgrades ----------
{
  const env = mockEnv();
  env.store.set(SLOT_KEY, JSON.stringify({
    page: "sports", status: "done", leg: "worker", story_hash: "abc123",
    headline: TITLE, updated_utc: Date.now(),
  }));
  stubGraph(async () => new Response(JSON.stringify({ data: [{ message: "unrelated tennis news" }] }), { status: 200 }));
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  restoreFetch();
  const after = JSON.parse(env.store.get(SLOT_KEY));
  check("control: confirmed miss -> record downgraded to failed", after.status === "failed", JSON.stringify(after));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
