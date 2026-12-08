// test-wave7-q016-w5-n3-2026-12-08.mjs — Wave 7 Q-016 (W5-N3):
// runBurst lenient re-reads under-count the day total on a KV blip.
//
// W5-F3 made the /burst plan read strict (503), but runBurst's internal
// re-reads stayed lenient (getDailyTextCount fails open to 0). When the
// blip hits startCount itself, the end-write stores Math.max(0, 0+posted)
// — a counter LOWER than the true total — eroding the daily cap for
// later bursts. Harness (brief W7-W5-N3): count pre-seeded 8, cap 12,
// KV throws on the 2nd+ count-key get (blip after the strict plan read):
// endpoint answers burst-started posted_today:8 planned:1 (correct),
// runBurst posts 1, final counter is 1 on unpatched bytes — true total
// is 9. The KV blip is harness-injected, not observed live.
//
// Fix (brief options (b)+(a)+(c) combined — see worker.js runBurst):
// the endpoint carries its already-verified strict plan count into
// runBurst as a floor; runBurst re-reads STRICTLY, and when a strict
// re-read fails it falls back to that proven floor instead of 0 (or,
// with no proven floor, aborts BEFORE posting and leaves the counter
// untouched). The end-write stays Math.max(fresh, startCount+posted)
// so a concurrent burst's posts are never lost; the end-write put
// stays best-effort (a failing put leaves the counter stale-high,
// the safe direction) but is now logged loudly.
//
// Harness: same pattern as test-runburst-endwrites-2026-12-01.mjs —
// the worker's fetch router drives POST /burst, a fake in-memory KV
// that can throw on the Nth count-key get / on the count-key put, and
// a stubbed global fetch serving canned RSS, a canned Gemini reply,
// and a canned Graph API.
// Run: node test-wave7-q016-w5-n3-2026-12-08.mjs
import worker, { runBurst } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- fake KV with injectable blips ----------
function makeKV(cfg = {}) {
  const store = new Map();
  const puts = [];
  let countGets = 0;
  return {
    store, puts,
    get countGets() { return countGets; },
    async get(key, type) {
      if (key.startsWith("kahwa:count:")) {
        countGets++;
        if (cfg.throwOnCountGetFrom && countGets >= cfg.throwOnCountGetFrom) throw new Error("kv blip: count get failed");
      }
      const v = store.has(key) ? store.get(key) : null;
      if (v === null) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(key, value, _opts) {
      if (key.startsWith("kahwa:count:") && cfg.throwOnCountPut) throw new Error("kv blip: count put failed");
      store.set(key, String(value)); puts.push({ key, value: String(value) });
    },
  };
}

// ---------- env ----------
function makeEnv(kvCfg = {}, overrides = {}) {
  return {
    KAHWA_STATE: makeKV(kvCfg),
    PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true",
    HAYA_POST_ENABLED: "true", NEWS_POST_ENABLED: "true", SPORTS_POST_ENABLED: "true",
    DAILY_TEXT_CAP_PER_PAGE: "12",
    BREAKING_ENABLED: "true",
    GEMINI_API_KEY: "fake-gemini-key-for-tests",
    FB_PAGE_ID_TECH: "1001", FB_PAGE_TOKEN_TECH: "tok-tech",
    FB_PAGE_ID_SPORTS: "1002", FB_PAGE_TOKEN_SPORTS: "tok-sports",
    WORKER_ADMIN_KEY: "adminkey", KAHWA_GLUE_TRIGGER_KEY: "gluekey",
    ...overrides,
  };
}

// ---------- canned feeds (copied from test-runburst-endwrites) ----------
const pubDate = () => new Date(Date.now() - 10 * 60000).toUTCString();
const rss = (items) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>t</title>${
  items.map((it) => `<item><title>${it.t}</title><link>https://example.test/${it.id}</link><guid>guid-${it.id}</guid><description>${it.d}</description><pubDate>${pubDate()}</pubDate></item>`).join("")
}</channel></rss>`;
const HAYA_ITEMS = [
  { id: "haya1", t: "شركة سامسونغ تعلن عن هاتف جديد ببطارية 5000 مللي أمبير",
    d: "أعلنت شركة سامسونغ عن هاتف ذكي جديد يتميز ببطارية 5000 مللي أمبير وشاشة كبيرة وكاميرا متطورة، وسيتوفر الهاتف في الأسواق خلال الفترة المقبلة." },
];
const SLOT_LLM_TEXT = "سامسونغ تعلن عن هاتف جديد ببطارية قوية\n\nأعلنت شركة سامسونغ عن هاتف جديد يتميز ببطارية تدوم طويلا وتصميم حديث وكاميرا متطورة، وقالت الشركة إن الهاتف سيتوفر في الأسواق خلال الفترة المقبلة بمواصفات تناسب المستخدمين.";

// ---------- fetch stub ----------
const realFetch = globalThis.fetch;
function installStub() {
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com")) {
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: SLOT_LLM_TEXT }] } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("graph.facebook.com")) {
      if (u.includes("/feed") && (opts.method || "GET") === "POST") {
        globalThis.__q016GraphHook?.();
        return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("fotmob")) throw new Error("stub: fotmob unreachable");
    if (u.includes("aitnews.com") || u.includes("news.google.com") || u.includes("feeds.bbci.co.uk") || u.includes("theguardian.com")) {
      return new Response(rss(HAYA_ITEMS), { status: 200, headers: { "Content-Type": "application/rss+xml" } });
    }
    return new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } });
  };
}
function restoreFetch() { globalThis.fetch = realFetch; }

// ---------- driver: POST /burst, wait for the waitUntil work ----------
async function driveBurst(env, page, date, count) {
  const pending = [];
  const ctx = { waitUntil(p) { pending.push(p); } };
  const req = new Request("https://worker/burst", { method: "POST",
    headers: { Authorization: "Bearer gluekey", "Content-Type": "application/json" },
    body: JSON.stringify({ page, date, count }) });
  const res = await worker.fetch(req, env, ctx);
  const body = await res.json().catch(() => ({}));
  const settled = await Promise.allSettled(pending);
  return { res, body, settled };
}
const COUNT = "kahwa:count:haya:2026-12-08";
const countOf = (env) => env.KAHWA_STATE.store.get(COUNT);
const seenLen = (env) => { try { return JSON.parse(env.KAHWA_STATE.store.get("kahwa:seen:2026-12-08") || "[]").length; } catch { return -1; } };

installStub();

// ---------- (1) N3 MAIN: blip on the 2nd+ count-key get ----------
// Plan read (1st get) is strict and sees 8; startCount (2nd) and fresh
// (3rd) both throw. Unpatched: final counter 1 (true total 9).
// Patched: the proven plan count 8 is the floor -> final counter 9.
{
  const env = makeEnv({ throwOnCountGetFrom: 2 });
  env.KAHWA_STATE.store.set(COUNT, "8");
  const d = await driveBurst(env, "haya", "2026-12-08", 1);
  check("1 N3 blip on 2nd+ get: endpoint plans from 8 (planned 1)",
    d.res.status === 200 && d.body.status === "burst-started" && d.body.posted_today === 8 && d.body.planned === 1, JSON.stringify(d.body));
  check("1 N3 blip on 2nd+ get: waitUntil runBurst fulfils",
    d.settled.length === 1 && d.settled[0].status === "fulfilled",
    JSON.stringify(d.settled.map((s) => s.status + ":" + String(s.reason?.message || s.reason || ""))));
  check("1 N3 blip on 2nd+ get: the 1 post still published (seen holds 1 hash)",
    seenLen(env) === 1, String(env.KAHWA_STATE.store.get("kahwa:seen:2026-12-08")));
  check("1 N3 blip on 2nd+ get: final counter is 9, never 1 (true total 8+1)",
    countOf(env) === "9", `counter=${countOf(env)}`);
}

// ---------- (2) blip on fresh ONLY (3rd+ get) ----------
// startCount reads 8 cleanly; only the end-write re-read throws.
// Old Math.max already saved this case; the fix must keep it.
{
  const env = makeEnv({ throwOnCountGetFrom: 3 });
  env.KAHWA_STATE.store.set(COUNT, "8");
  const d = await driveBurst(env, "haya", "2026-12-08", 1);
  check("2 blip on fresh only: burst starts (planned 1)",
    d.res.status === 200 && d.body.status === "burst-started" && d.body.planned === 1, JSON.stringify(d.body));
  check("2 blip on fresh only: waitUntil fulfils",
    d.settled.length === 1 && d.settled[0].status === "fulfilled", JSON.stringify(d.settled.map((s) => s.status)));
  check("2 blip on fresh only: final counter is 9", countOf(env) === "9", `counter=${countOf(env)}`);
}

// ---------- (3) blip on the end-write PUT itself ----------
// The put throws; the counter must stay at its old value 8 (stale-high,
// the safe direction) — never a wrong low number — and the post stands.
{
  const env = makeEnv({ throwOnCountPut: true });
  env.KAHWA_STATE.store.set(COUNT, "8");
  const d = await driveBurst(env, "haya", "2026-12-08", 1);
  check("3 blip on end-write put: burst starts (planned 1)",
    d.res.status === 200 && d.body.status === "burst-started" && d.body.planned === 1, JSON.stringify(d.body));
  check("3 blip on end-write put: waitUntil fulfils (put failure swallowed)",
    d.settled.length === 1 && d.settled[0].status === "fulfilled", JSON.stringify(d.settled.map((s) => s.status)));
  check("3 blip on end-write put: the 1 post still published", seenLen(env) === 1,
    String(env.KAHWA_STATE.store.get("kahwa:seen:2026-12-08")));
  check("3 blip on end-write put: counter stays 8 (stale-high, safe)", countOf(env) === "8", `counter=${countOf(env)}`);
}

// ---------- (4) corrupt count value, direct runBurst, NO proven floor ----------
// Strict reads throw on a corrupt value too. With no plan count to fall
// back on, runBurst must abort BEFORE posting and leave the counter
// untouched ("garbage"), not plan and write on 0. Unpatched: posts 1
// and overwrites the counter with "1".
{
  const env = makeEnv();
  env.KAHWA_STATE.store.set(COUNT, "garbage");
  const r = await runBurst(env, "haya", "2026-12-08", 1);
  check("4 corrupt count, no floor: runBurst aborts with posted 0",
    r && r.posted === 0, JSON.stringify(r));
  check("4 corrupt count, no floor: nothing published (seen empty)",
    seenLen(env) === 0, String(env.KAHWA_STATE.store.get("kahwa:seen:2026-12-08")));
  check("4 corrupt count, no floor: counter left untouched (still corrupt, fail-closed)",
    countOf(env) === "garbage", `counter=${countOf(env)}`);
}

// ---------- (5) blip on startCount, direct runBurst, NO proven floor ----------
// KV throws on the 1st count-key get. No plan count exists, so the only
// safe move is to abort before posting. Unpatched: posts 1, writes "1".
{
  const env = makeEnv({ throwOnCountGetFrom: 1 });
  env.KAHWA_STATE.store.set(COUNT, "8");
  const r = await runBurst(env, "haya", "2026-12-08", 1);
  check("5 blip on startCount, no floor: runBurst aborts with posted 0",
    r && r.posted === 0, JSON.stringify(r));
  check("5 blip on startCount, no floor: nothing published (seen empty)",
    seenLen(env) === 0, String(env.KAHWA_STATE.store.get("kahwa:seen:2026-12-08")));
  check("5 blip on startCount, no floor: counter left at 8, untouched",
    countOf(env) === "8", `counter=${countOf(env)}`);
}

// ---------- (6) dry-run burst: posted 0, no end-write ----------
// DRY_RUN: the post attempt dry-runs, posted stays 0, the counter must
// not be rewritten (stays 8). Same on both sides; a preservation check.
{
  const env = makeEnv({}, { DRY_RUN: "true" });
  env.KAHWA_STATE.store.set(COUNT, "8");
  const d = await driveBurst(env, "haya", "2026-12-08", 1);
  check("6 dry-run: burst starts (planned 1)",
    d.res.status === 200 && d.body.status === "burst-started" && d.body.planned === 1, JSON.stringify(d.body));
  check("6 dry-run: waitUntil fulfils",
    d.settled.length === 1 && d.settled[0].status === "fulfilled", JSON.stringify(d.settled.map((s) => s.status)));
  check("6 dry-run: counter untouched at 8 (no end-write for posted 0)",
    countOf(env) === "8", `counter=${countOf(env)}`);
}

// ---------- (7) concurrent burst: Math.max merge rule preserved ----------
// A concurrent burst writes 10 between our post and our end-write
// (hook in the Graph stub). Our end-write must keep 10, not clobber
// it with 9.
{
  const env = makeEnv();
  env.KAHWA_STATE.store.set(COUNT, "8");
  globalThis.__q016GraphHook = () => env.KAHWA_STATE.store.set(COUNT, "10");
  const d = await driveBurst(env, "haya", "2026-12-08", 1);
  delete globalThis.__q016GraphHook;
  check("7 concurrent burst: burst starts (planned 1)",
    d.res.status === 200 && d.body.status === "burst-started" && d.body.planned === 1, JSON.stringify(d.body));
  check("7 concurrent burst: waitUntil fulfils",
    d.settled.length === 1 && d.settled[0].status === "fulfilled", JSON.stringify(d.settled.map((s) => s.status)));
  check("7 concurrent burst: final counter is 10 (concurrent posts never lost)",
    countOf(env) === "10", `counter=${countOf(env)}`);
}

// ---------- (8) control: clean burst, pre-seeded 8 -> 9 ----------
{
  const env = makeEnv();
  env.KAHWA_STATE.store.set(COUNT, "8");
  const d = await driveBurst(env, "haya", "2026-12-08", 1);
  check("8 control: burst starts (planned 1)",
    d.res.status === 200 && d.body.status === "burst-started" && d.body.posted_today === 8 && d.body.planned === 1, JSON.stringify(d.body));
  check("8 control: waitUntil fulfils",
    d.settled.length === 1 && d.settled[0].status === "fulfilled", JSON.stringify(d.settled.map((s) => s.status)));
  check("8 control: final counter is 9", countOf(env) === "9", `counter=${countOf(env)}`);
}
restoreFetch();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
