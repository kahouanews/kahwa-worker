// test-wave7-q045-pending-queue-2026-12-09.mjs — Q-045 (W4-N1):
// deferred re-record queue for skipped registry saves.
//
// A posted match whose registry write was skipped (unavailable /
// corrupt, or a save refused after the caller's read) is parked in
// KV under `postedMatches:pending:{page}` and drained on the next
// slot run / sweep pass / successful save, through the same
// never-clobber savePostedMatches path. Covers the unified design's
// §11 verification plan V1–V22 against the real loader/saver and
// the new queue functions, on a mock KV. No live posting; News and
// Sports remain stopped and Haya is untouched (all publishes go to
// the stubbed Graph API).
// Run: node test-wave7-q045-pending-queue-2026-12-09.mjs
import worker, {
  pickFreshItem, postPickedItem, runSlot,
  loadPostedMatches, savePostedMatches, resetPostedMatchesRegistryState,
  pendingMatchesKey, loadPendingMatches, enqueuePendingMatches,
  drainPendingMatches, readPendingEntries, pendingMatchKeysForPick,
  MAX_PENDING_ENTRIES, MAX_DRAIN_ATTEMPTS, CORRUPT_STUCK_AFTER_S,
} from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- log capture (worker log() lines are JSON) ----------
const realLog = console.log;
const logs = [];
console.log = (...a) => { const s = a.join(" "); try { const j = JSON.parse(s); if (j && j.event) logs.push(j); } catch { /* PASS/FAIL lines */ } realLog(...a); };
const saw = (event, pred) => logs.some((l) => l.event === event && (!pred || pred(l)));
const sawCount = (event, pred) => logs.filter((l) => l.event === event && (!pred || pred(l))).length;
const clearLogs = () => { logs.length = 0; };

// ---------- fake KV (W4-F5 shape, extended: put options, deletes,
// pending/get sequencing, per-key failure modes) ----------
function makeKV() {
  const store = new Map();
  const puts = []; // {key, value, options}
  const gets = []; // keys, in order
  const deletes = [];
  const counts = { matchesGets: 0, pendingGets: 0, pendingPuts: 0, idemGets: 0, idemPuts: 0 };
  const kv = {
    store, puts, gets, deletes, counts,
    failMatches: false, failMatchesFromGet: 0, failMatchesOnce: false,
    failPending: false, failPendingPuts: false, failQuarantinePuts: false,
    pendingGetSequence: null, // array of raw values (or {throw:true}) for pending gets, in order
    matchesGetOverride: null, // fn(n) -> {raw} | {throw:true} | undefined (undefined = normal store lookup)
    async get(key, type) {
      gets.push(key);
      if (key.startsWith("kahwa:matches:")) {
        counts.matchesGets++;
        if (kv.failMatches || (kv.failMatchesFromGet > 0 && counts.matchesGets >= kv.failMatchesFromGet)) throw new Error("KV down");
        if (kv.failMatchesOnce && counts.matchesGets === 1) throw new Error("KV down once");
        if (kv.matchesGetOverride) {
          const ov = kv.matchesGetOverride(counts.matchesGets);
          if (ov && ov.throw) throw new Error("KV down");
          if (ov && "raw" in ov) return ov.raw === null ? null : (type === "json" ? JSON.parse(ov.raw) : ov.raw);
        }
      }
      if (key.startsWith("postedMatches:pending:")) {
        counts.pendingGets++;
        if (kv.failPending) throw new Error("KV down");
        if (kv.pendingGetSequence && kv.pendingGetSequence.length > 0) {
          const next = kv.pendingGetSequence.shift();
          if (next && typeof next === "object" && next.throw) throw new Error("KV down");
          return next === null ? null : next;
        }
      }
      if (key.startsWith("pubidem:")) counts.idemGets++;
      const v = store.has(key) ? store.get(key) : null;
      if (v === null) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(key, value, options) {
      if (key.startsWith("postedMatches:pending:") && !key.includes(":corrupt:")) counts.pendingPuts++;
      if (key.startsWith("pubidem:")) counts.idemPuts++;
      if (key.includes(":corrupt:") && kv.failQuarantinePuts) throw new Error("KV down");
      if (key.startsWith("postedMatches:pending:") && kv.failPendingPuts) throw new Error("KV down");
      store.set(key, String(value)); puts.push({ key, value: String(value), options: options || null });
    },
    async delete(key) { store.delete(key); deletes.push(key); },
  };
  return kv;
}
const seedReg = (kv, page, entries) => kv.store.set(`kahwa:matches:${page}`, JSON.stringify(entries));
const readReg = (kv, page) => { try { return JSON.parse(kv.store.get(`kahwa:matches:${page}`) || "null"); } catch { return "<unparsed>"; } };
const seedPending = (kv, page, entries, corruptObs = 0) => kv.store.set(pendingMatchesKey(page), JSON.stringify({ v: 1, page, entries, corruptObs, updatedTs: Date.now() }));
const readPending = (kv, page) => { try { return JSON.parse(kv.store.get(pendingMatchesKey(page)) || "null"); } catch { return "<unparsed>"; } };
const regPuts = (kv, page) => kv.puts.filter((p) => p.key === `kahwa:matches:${page}`);
const pendPuts = (kv, page) => kv.puts.filter((p) => p.key === pendingMatchesKey(page));
const NOW = Date.now();
const PAIR_A = "برشلونه|ريال مدريد";
const PAIR_B = "ليفربول|مانشستر سيتي";
const PAIR_C = "ارسنال|تشيلسي";
const PAIR_D = "الاهلي|السمالك";

// ---------- canned feeds / LLM / Graph (proven shapes from the
// W4-F5 registry test + the runBurst end-writes test) ----------
const pubDate = () => new Date(Date.now() - 10 * 60000).toUTCString();
const rss = (items) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>t</title>${items.map((it) => `<item><title>${it.t}</title><link>https://example.test/${it.id}</link><guid>guid-${it.id}</guid><description>${it.d}</description><pubDate>${pubDate()}</pubDate></item>`).join("")}</channel></rss>`;
const HAYA_ITEMS = [
  { id: "haya1", t: "شركة سامسونغ تعلن عن هاتف جديد ببطارية 5000 مللي أمبير",
    d: "أعلنت شركة سامسونغ عن هاتف ذكي جديد يتميز ببطارية 5000 مللي أمبير وشاشة كبيرة وكاميرا متطورة، وسيتوفر الهاتف في الأسواق خلال الفترة المقبلة." },
];
const MATCH_ITEMS = [
  { id: "clasico1", t: "ريال مدريد يفوز على برشلونة 2-1 في الكلاسيكو",
    d: "فاز ريال مدريد على برشلونة 2-1 في مباراة الكلاسيكو التي أقيمت مساء اليوم على ملعب سانتياغو برنابيو، وسجل الفريق الملكي هدفين بينما سجل برشلونة هدفا واحدا، وحقق ريال مدريد فوزا مهما في الدوري الإسباني أمام جماهيره." },
];
const TRANSFER_ITEMS = [
  { id: "transfer1", t: "مانشستر سيتي يعلن التعاقد مع مدرب جديد للفريق الأول",
    d: "أعلن نادي مانشستر سيتي التعاقد مع مدرب جديد للفريق الأول بعقد يمتد 3 سنوات، وقال النادي إن المدرب الجديد سيقود الفريق في الموسم المقبل بعد اتفاق الطرفين على كل التفاصيل." },
];
const SLOT_LLM_TEXT = "سامسونغ تعلن عن هاتف جديد ببطارية قوية\n\nأعلنت شركة سامسونغ عن هاتف جديد يتميز ببطارية تدوم طويلا وتصميم حديث وكاميرا متطورة، وقالت الشركة إن الهاتف سيتوفر في الأسواق خلال الفترة المقبلة بمواصفات تناسب المستخدمين.";
const MATCH_LLM_TEXT = "ريال مدريد يفوز على برشلونة 2-1 في الكلاسيكو\n\nحقق ريال مدريد فوزا مهما على برشلونة في مباراة الكلاسيكو بعدما تفوق على ضيفه بهدفين مقابل هدف، وواصل الفريق الملكي عروضه القوية في الدوري الإسباني أمام جماهيره على ملعب سانتياغو برنابيو.";
const realFetch = globalThis.fetch;
let stubCfg = { feeds: "match", llm: "match", graph: "ok" };
let graphPosts = 0;
function installStub() {
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com")) {
      const text = stubCfg.llm === "match" ? MATCH_LLM_TEXT : SLOT_LLM_TEXT;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("graph.facebook.com")) {
      if (u.includes("/feed") && (opts.method || "GET") === "POST") {
        graphPosts++;
        if (stubCfg.graph === "fail") return new Response(JSON.stringify({ error: { code: 500, message: "boom" } }), { status: 500, headers: { "Content-Type": "application/json" } });
        globalThis.__q045OnGraphPost?.();
        return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("fotmob.com/api/data/matches?date=")) {
      const d = u.split("date=")[1];
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const matches = d === today ? [{ id: 7000002,
        home: { name: "Real Madrid", score: 2 }, away: { name: "Barcelona", score: 1 }, status: { finished: true, started: true } }] : [];
      return new Response(JSON.stringify({ leagues: [{ name: "LaLiga", matches }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("fotmob")) throw new Error("stub: fotmob unreachable");
    if (u.includes("site.api.espn.com")) {
      const m = u.match(/sports\/soccer\/([^/]+)\/teams\/([^/]+)\/schedule/);
      const key = m ? `${m[1]}:${m[2]}` : "";
      const ev = (id, date, home, homeId, hg, away, awayId, ag) => ({
        id: String(id), date, name: `${away} at ${home}`,
        competitions: [{ status: { type: { name: "STATUS_FULL_TIME" } }, competitors: [
          { homeAway: "home", team: { id: String(homeId), displayName: home }, score: { value: hg, winner: hg > ag } },
          { homeAway: "away", team: { id: String(awayId), displayName: away }, score: { value: ag, winner: ag > hg } },
        ] }],
      });
      const clasicoDate = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
      const events = key === "esp.1:86"
        ? [ev(9990001, clasicoDate, "Real Madrid", 86, 2, "FC Barcelona", 83, 1)]
        : [];
      return new Response(JSON.stringify({ events }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("aitnews.com") || u.includes("news.google.com") || u.includes("feeds.bbci.co.uk") || u.includes("theguardian.com") || u.includes("france24.com")) {
      const items = stubCfg.feeds === "match" ? MATCH_ITEMS : stubCfg.feeds === "haya" ? HAYA_ITEMS
        : stubCfg.feeds === "mixed" ? [...MATCH_ITEMS, ...TRANSFER_ITEMS]
        : stubCfg.feeds === "transfer" ? TRANSFER_ITEMS : [];
      return new Response(rss(items), { status: 200, headers: { "Content-Type": "application/rss+xml" } });
    }
    return new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } });
  };
}
function makeEnv(kv, extra = {}) {
  return { KAHWA_STATE: kv, PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true",
    HAYA_POST_ENABLED: "true", NEWS_POST_ENABLED: "true", SPORTS_POST_ENABLED: "true",
    BREAKING_ENABLED: "true",
    GEMINI_API_KEY: "stub-key",
    FB_PAGE_ID_TECH: "1001", FB_PAGE_TOKEN_TECH: "tok-tech",
    FB_PAGE_ID_SPORTS: "1002", FB_PAGE_TOKEN_SPORTS: "tok-sports",
    FB_PAGE_ID_NEWS: "1003", FB_PAGE_TOKEN_NEWS: "tok-news",
    WORKER_ADMIN_KEY: "adminkey", KAHWA_GLUE_TRIGGER_KEY: "gluekey", ...extra };
}
const DATE = "2026-12-09";
const matchPicked = { title: MATCH_ITEMS[0].t, description: MATCH_ITEMS[0].d, link: "https://example.test/clasico1", guid: "guid-clasico1", hash: "hash-clasico", matchKey: PAIR_A, sourceName: "BBC", pubDate: new Date(Date.now() - 10 * 60000).toISOString() };
async function runNewsPost(kv, picked, llm) {
  stubCfg = { feeds: "match", llm, graph: "ok" };
  const env = makeEnv(kv);
  graphPosts = 0;
  const recordKey = "slot:news:2026-12-09:1";
  const r = await postPickedItem(env, "news", DATE, { ...picked }, new Set(), recordKey, { page: "news", slot: 1 }, 1, {});
  const rec = (() => { try { return JSON.parse(kv.store.get(recordKey) || "null"); } catch { return null; } })();
  return { r, claimed: rec?.status === "claimed" || rec?.status === "done", record: rec, graphPosts };
}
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
installStub();

// ---------- V1 healthy control, single post ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  clearLogs();
  const { r, graphPosts: gp } = await runNewsPost(kv, matchPicked, "match");
  check("V1 healthy control: match posts, 1 registry put, 0 pending writes, no write_skipped",
    r.ok === true && r.reason === "posted" && gp >= 1
    && regPuts(kv, "news").length === 1 && pendPuts(kv, "news").length === 0
    && !saw("registry:write_skipped") && readReg(kv, "news").some((e) => e.m === PAIR_A),
    JSON.stringify({ ok: r.ok, reason: r.reason, gp, regPuts: regPuts(kv, "news").length, pendPuts: pendPuts(kv, "news").length }));
}

// ---------- V2 KV-down at publish, single post ----------
// Direct-skip shape: dup-check (get 1) succeeds, the post-publish
// load (get 2, retry 3) throws -> the skip branch enqueues.
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  kv.failMatchesFromGet = 2;
  clearLogs();
  const { r, graphPosts: gp } = await runNewsPost(kv, matchPicked, "match");
  const pend = readPending(kv, "news");
  check("V2 KV-down at publish: post stands, 0 registry puts, pending holds 1 entry",
    r.ok === true && r.reason === "posted" && gp >= 1
    && regPuts(kv, "news").length === 0
    && pend !== null && pend.entries.length === 1 && pend.entries[0].m === PAIR_A
    && pend.entries[0].src === "post" && pend.entries[0].attempts === 0,
    JSON.stringify({ ok: r.ok, reason: r.reason, gp, regPuts: regPuts(kv, "news").length, pend }));
  check("V2b write_skipped carries deferred:true + pendingCount",
    saw("registry:write_skipped", (l) => l.deferred === true && l.pendingCount === 1 && l.matchKey === PAIR_A));
  check("V2c registry:pending:enqueued present",
    saw("registry:pending:enqueued", (l) => l.page === "news" && l.site === "post" && l.matchKey === PAIR_A));
}
{
  // V2d: save-refused shape — dup-check (1) + post-publish load (2)
  // succeed, the save's internal re-read (3, retry 4) throws. The
  // guard log (no deferred field — it cannot know the enqueue
  // outcome) is followed by the enqueue event that marks the park.
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  kv.failMatchesFromGet = 3;
  clearLogs();
  const { r, graphPosts: gp } = await runNewsPost(kv, matchPicked, "match");
  const pend = readPending(kv, "news");
  check("V2d save-refused at publish: post stands, 0 registry puts, pending holds 1 entry",
    r.ok === true && r.reason === "posted" && gp >= 1
    && regPuts(kv, "news").length === 0
    && pend !== null && pend.entries.length === 1 && pend.entries[0].m === PAIR_A,
    JSON.stringify({ ok: r.ok, reason: r.reason, gp, regPuts: regPuts(kv, "news").length, pend }));
  check("V2e save-refused: guard write_skipped logged + enqueue event marks the park",
    saw("registry:write_skipped", (l) => l.site === "post" && l.reason === "kv_err")
    && saw("registry:pending:enqueued", (l) => l.page === "news" && l.matchKey === PAIR_A));
}

// ---------- V3 KV recovers, drain ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  const postTs = NOW - 3600 * 1000; // posted 1 h ago: the ORIGINAL ts must survive
  await enqueuePendingMatches(env, "sports", [{ m: PAIR_A, ts: postTs }], "post", "kv_err");
  const putsBefore = regPuts(kv, "sports").length;
  clearLogs();
  const d = await drainPendingMatches(env, "sports", "slot-start");
  const after = readReg(kv, "sports");
  check("V3 drain: exactly 1 registry put, drained m present with ORIGINAL ts, pending deleted",
    d.state === "drained" && regPuts(kv, "sports").length - putsBefore === 1
    && after.length === 1 && after[0].m === PAIR_A && after[0].ts === postTs
    && kv.store.get(pendingMatchesKey("sports")) === undefined,
    JSON.stringify({ d, after, puts: regPuts(kv, "sports").length - putsBefore }));
  check("V3b drain emits no write_skipped",
    !saw("registry:write_skipped"));
  check("V3c drain emits registry:pending:drained",
    saw("registry:pending:drained", (l) => l.page === "sports" && l.merged === 1 && l.cleared === true));
}

// ---------- V4 corrupt registry at publish ----------
// Pre-publish check reads healthy (get 1: no key -> empty); the
// post-publish load (get 2+) reads corrupt bytes instead.
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  kv.matchesGetOverride = (n) => (n >= 2 ? { raw: "{corrupt" } : undefined);
  clearLogs();
  const getsBefore = kv.counts.matchesGets;
  const { r, graphPosts: gp } = await runNewsPost(kv, matchPicked, "match");
  const pend = readPending(kv, "news");
  check("V4 corrupt at publish: post stands, 0 registry puts, pending written",
    r.ok === true && r.reason === "posted" && gp >= 1
    && regPuts(kv, "news").length === 0
    && pend !== null && pend.entries.length === 1 && pend.entries[0].m === PAIR_A,
    JSON.stringify({ ok: r.ok, reason: r.reason, gp, regPuts: regPuts(kv, "news").length, pend }));
  check("V4b skip path is exactly ONE loadPostedMatches call (no second retry layer)",
    kv.counts.matchesGets - getsBefore === 2,
    "matchesGets delta=" + (kv.counts.matchesGets - getsBefore));
  check("V4c corrupt bytes untouched in KV (no registry put) and quarantined verbatim",
    kv.store.get("kahwa:matches:news") === undefined
    && kv.store.get("kahwa:matches:news:quarantine") === "{corrupt");
}

// ---------- V5 corrupt registry at drain ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  await enqueuePendingMatches(env, "sports", [{ m: PAIR_A, ts: NOW }], "post", "kv_err");
  kv.store.set("kahwa:matches:sports", "{corrupt");
  clearLogs();
  const d = await drainPendingMatches(env, "sports", "slot-start");
  const pend = readPending(kv, "sports");
  check("V5 corrupt at drain: 0 registry puts; pending retained (entries + attempts unchanged, corruptObs 1)",
    d.state === "blocked_corrupt" && regPuts(kv, "sports").length === 0
    && pend.entries.length === 1 && pend.entries[0].m === PAIR_A && pend.entries[0].attempts === 0
    && pend.corruptObs === 1,
    JSON.stringify({ d, pend, regPuts: regPuts(kv, "sports").length }));
  check("V5b blocked_corrupt emitted",
    saw("registry:pending:blocked_corrupt", (l) => l.page === "sports" && l.count === 1 && l.corruptObs === 1));
  check("V5c corrupt registry bytes preserved (never overwritten)",
    kv.store.get("kahwa:matches:sports") === "{corrupt");
}

// ---------- V6 corrupt at drain, 3 consecutive passes ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  await enqueuePendingMatches(env, "sports", [{ m: PAIR_A, ts: NOW }], "post", "kv_err");
  kv.store.set("kahwa:matches:sports", "{corrupt");
  clearLogs();
  await drainPendingMatches(env, "sports", "slot-start");
  await drainPendingMatches(env, "sports", "slot-start");
  check("V6a no escalate before the 3rd consecutive corrupt pass",
    sawCount("registry:corrupt:escalate") === 0);
  await drainPendingMatches(env, "sports", "slot-start");
  const pend = readPending(kv, "sports");
  check("V6b escalate emitted exactly once at the 3rd pass, corruptObs 3, entry retained",
    sawCount("registry:corrupt:escalate") === 1 && pend.corruptObs === 3
    && pend.entries.length === 1 && pend.entries[0].attempts === 0,
    JSON.stringify({ escalate: sawCount("registry:corrupt:escalate"), pend }));
}

// ---------- V7 burst skip (10 keys, KV down) ----------
// Direct: the burst end-write branch calls exactly this enqueue
// with postedMatchKeys (see V7b for the end-to-end wiring proof).
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  const keys = Array.from({ length: 10 }, (_, i) => ({ m: `team${i}a|team${i}b`, ts: NOW - i * 1000 }));
  const enq = await enqueuePendingMatches(env, "sports", keys, "burst", "kv_err");
  const pend = readPending(kv, "sports");
  check("V7 burst skip: pending holds 10 per-key entries with src burst; 0 registry puts",
    enq.ok === true && pend.entries.length === 10
    && pend.entries.every((e) => e.src === "burst" && e.attempts === 0)
    && regPuts(kv, "sports").length === 0,
    JSON.stringify({ ok: enq.ok, n: pend.entries.length, regPuts: regPuts(kv, "sports").length }));
}

// ---------- V7b burst end-write wiring (POST /burst, KV dies mid-flight) ----------
{
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const env = makeEnv(makeKV());
  const kv = env.KAHWA_STATE;
  // The registry dies the moment the Graph post lands: the
  // post-publish path takes the in-memory extraMatches branch, so
  // the FIRST failing registry read is the batched end-write load.
  globalThis.__q045OnGraphPost = () => { kv.failMatches = true; };
  clearLogs();
  graphPosts = 0;
  const d = await driveBurst(env, "news", DATE, 1);
  delete globalThis.__q045OnGraphPost;
  const pend = readPending(kv, "news");
  check("V7b burst wiring: post lands, end-write fails -> key parked with src burst, 0 registry puts",
    d.settled.length === 1 && d.settled[0].status === "fulfilled" && graphPosts >= 1
    && regPuts(kv, "news").length === 0
    && pend !== null && pend.entries.length >= 1 && pend.entries[0].m === PAIR_A && pend.entries[0].src === "burst",
    JSON.stringify({ settled: d.settled[0]?.status, gp: graphPosts, regPuts: regPuts(kv, "news").length, pend }));
  check("V7b2 burst write_skipped carries deferred:true + count",
    saw("registry:write_skipped", (l) => l.deferred === true && l.count >= 1));
}

// ---------- V8 burst partial drain ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  const ten = Array.from({ length: 10 }, (_, i) => ({ m: `team${i}a|team${i}b`, ts: NOW - i * 1000 }));
  seedReg(kv, "sports", ten.slice(0, 3).map((e) => ({ m: e.m, ts: e.ts })));
  seedPending(kv, "sports", ten.map((e) => ({ ...e, src: "burst", attempts: 0, firstSkipTs: e.ts, lastReason: "kv_err" })));
  clearLogs();
  const putsBefore = regPuts(kv, "sports").length;
  const d = await drainPendingMatches(env, "sports", "slot-start");
  const after = readReg(kv, "sports");
  check("V8 partial drain: 3 already present + 7 added in exactly 1 put; pending deleted",
    d.state === "drained" && d.merged === 7 && regPuts(kv, "sports").length - putsBefore === 1
    && after.length === 10 && kv.store.get(pendingMatchesKey("sports")) === undefined,
    JSON.stringify({ d, n: after.length, puts: regPuts(kv, "sports").length - putsBefore }));
}

// ---------- V9 double drain / crash before delete ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  const postTs = NOW - 1800 * 1000;
  await enqueuePendingMatches(env, "sports", [{ m: PAIR_A, ts: postTs }], "post", "kv_err");
  await drainPendingMatches(env, "sports", "slot-start");
  const afterFirst = readReg(kv, "sports");
  // Crash between the registry put and the pending delete: the
  // pending key is still there on the next pass, entries unchanged.
  seedPending(kv, "sports", [{ m: PAIR_A, ts: postTs, src: "post", attempts: 0, firstSkipTs: postTs, lastReason: "kv_err" }]);
  clearLogs();
  const putsBefore = regPuts(kv, "sports").length;
  const d = await drainPendingMatches(env, "sports", "slot-start");
  const afterSecond = readReg(kv, "sports");
  check("V9 double drain: 0 entries added, 0 puts, pending deleted, registry unchanged (ts intact)",
    d.state === "drained" && d.merged === 0 && regPuts(kv, "sports").length - putsBefore === 0
    && afterSecond.length === afterFirst.length && afterSecond[0].ts === postTs
    && kv.store.get(pendingMatchesKey("sports")) === undefined,
    JSON.stringify({ d, puts: regPuts(kv, "sports").length - putsBefore, afterSecond }));
}

// ---------- V10 concurrent enqueue during drain ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  const a = { m: PAIR_A, ts: NOW, src: "post", attempts: 0, firstSkipTs: NOW, lastReason: "kv_err" };
  const b = { m: PAIR_B, ts: NOW, src: "post", attempts: 0, firstSkipTs: NOW, lastReason: "kv_err" };
  const c = { m: PAIR_C, ts: NOW, src: "post", attempts: 0, firstSkipTs: NOW, lastReason: "kv_err" };
  const rawAB = JSON.stringify({ v: 1, page: "sports", entries: [a, b], corruptObs: 0, updatedTs: NOW });
  const rawABC = JSON.stringify({ v: 1, page: "sports", entries: [a, b, c], corruptObs: 0, updatedTs: NOW });
  // Drain reads [A,B]; C is enqueued between that read and the
  // conditional-delete re-read (which then sees [A,B,C]).
  kv.pendingGetSequence = [rawAB, rawABC];
  kv.store.set(pendingMatchesKey("sports"), rawAB);
  clearLogs();
  const d = await drainPendingMatches(env, "sports", "slot-start");
  const pend = readPending(kv, "sports");
  const after = readReg(kv, "sports");
  check("V10 concurrent enqueue survives the conditional delete (C kept, A+B drained)",
    d.state === "drained" && d.cleared === false
    && after.some((e) => e.m === PAIR_A) && after.some((e) => e.m === PAIR_B)
    && pend !== null && pend.entries.length === 1 && pend.entries[0].m === PAIR_C,
    JSON.stringify({ d, pend, after }));
}

// ---------- V11 unavailable at drain x 5 ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  kv.failMatches = true;
  const env = { KAHWA_STATE: kv };
  await enqueuePendingMatches(env, "sports", [{ m: PAIR_A, ts: NOW }], "post", "kv_err");
  clearLogs();
  await drainPendingMatches(env, "sports", "slot-start");
  let pend = readPending(kv, "sports");
  check("V11a after 1 unavailable drain: attempts 1, entry retained, no drop yet",
    pend.entries.length === 1 && pend.entries[0].attempts === 1 && sawCount("registry:pending:dropped") === 0,
    JSON.stringify(pend));
  await drainPendingMatches(env, "sports", "slot-start");
  await drainPendingMatches(env, "sports", "slot-start");
  await drainPendingMatches(env, "sports", "slot-start");
  check("V11b after 4 drains: still retained, attempts 4",
    readPending(kv, "sports").entries[0].attempts === 4);
  const d5 = await drainPendingMatches(env, "sports", "slot-start");
  check("V11c 5th drain: dropped with terminal log, pending cleared, no registry put ever",
    d5.dropped === 1 && sawCount("registry:pending:dropped") === 1
    && saw("registry:pending:dropped", (l) => l.matchKey === PAIR_A && l.attempts === 5 && typeof l.firstSkipTs === "number" && l.firstSkipTs >= NOW)
    && kv.store.get(pendingMatchesKey("sports")) === undefined && regPuts(kv, "sports").length === 0,
    JSON.stringify({ d5, dropped: sawCount("registry:pending:dropped") }));
}

// ---------- V12 pending key unreadable at enqueue ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  kv.failMatchesFromGet = 3; // save's re-read throws (V2 shape)
  kv.failPending = true; // the pending key itself is unreadable
  clearLogs();
  const { r, graphPosts: gp } = await runNewsPost(kv, matchPicked, "match");
  check("V12 pending unreadable at enqueue: no blind put, enqueue_failed stage read, slot still succeeds",
    r.ok === true && r.reason === "posted" && gp >= 1
    && saw("registry:pending:enqueue_failed", (l) => l.stage === "read")
    && pendPuts(kv, "news").length === 0 && kv.store.get(pendingMatchesKey("news")) === undefined,
    JSON.stringify({ ok: r.ok, reason: r.reason, gp, pendPuts: pendPuts(kv, "news").length }));
}

// ---------- V13 pending value corrupt at enqueue ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  kv.store.set(pendingMatchesKey("sports"), "{bad json");
  clearLogs();
  const enq = await enqueuePendingMatches(env, "sports", [{ m: PAIR_A, ts: NOW }], "post", "kv_err");
  const pend = readPending(kv, "sports");
  const qKeys = kv.puts.filter((p) => p.key.startsWith(pendingMatchesKey("sports") + ":corrupt:"));
  check("V13 corrupt pending: quarantined verbatim, fresh pending holds only the new entry",
    enq.ok === true && qKeys.length === 1 && qKeys[0].value === "{bad json"
    && pend.entries.length === 1 && pend.entries[0].m === PAIR_A
    && saw("registry:pending:quarantined", (l) => typeof l.quarantineKey === "string"),
    JSON.stringify({ ok: enq.ok, qKeys: qKeys.length, pend }));
}
{
  // Variant: the quarantine put itself fails -> last-resort drop.
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  kv.failQuarantinePuts = true;
  const env = { KAHWA_STATE: kv };
  kv.store.set(pendingMatchesKey("sports"), "{bad json");
  clearLogs();
  const enq = await enqueuePendingMatches(env, "sports", [{ m: PAIR_A, ts: NOW }], "post", "kv_err");
  check("V13b quarantine put fails: lost_candidate, corrupt value NOT overwritten, enqueue fails",
    enq.ok === false
    && saw("registry:pending:lost_candidate", (l) => l.reason === "pending_corrupt")
    && kv.store.get(pendingMatchesKey("sports")) === "{bad json",
    JSON.stringify({ ok: enq.ok }));
}

// ---------- V14 pick-time block ----------
{
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const kv = makeKV();
  const env = makeEnv(kv);
  await enqueuePendingMatches(env, "sports", [{ m: PAIR_A, ts: NOW }], "post", "kv_err");
  clearLogs();
  const r = await pickFreshItem(env, "sports", DATE);
  check("V14 pick-time block: pending entry blocks the pick exactly like a registry entry",
    r.picked === null
    && saw("registry:duplicate_blocked", (l) => l.site === "pick" && l.key === PAIR_A),
    JSON.stringify({ picked: r.picked && r.picked.matchKey, reason: r.reason }));
}
{
  // V14b: the Sports ladder reader (runSlotPickChain matchKeySet).
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const kv = makeKV();
  const env = makeEnv(kv);
  await enqueuePendingMatches(env, "sports", [{ m: PAIR_A, ts: NOW }], "post", "kv_err");
  clearLogs();
  graphPosts = 0;
  const r = await postPickedItem(env, "sports", DATE, { ...matchPicked }, new Set(), "slot:sports:2026-12-09:1", { page: "sports", slot: 1 }, 1, {});
  check("V14b ladder block: pending entry blocks the Sports ladder pick (no post)",
    r.ok === false && graphPosts === 0
    && saw("registry:duplicate_blocked", (l) => l.key === PAIR_A),
    JSON.stringify({ ok: r.ok, reason: r.reason, gp: graphPosts }));
}

// ---------- V15 stale pending does not block ----------
{
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const kv = makeKV();
  const env = makeEnv(kv);
  // 4 days old: past KV_TTL_MATCH_S (3 d) — pruned on read.
  seedPending(kv, "sports", [{ m: PAIR_A, ts: NOW - 4 * 24 * 3600 * 1000, src: "post", attempts: 0, firstSkipTs: NOW - 4 * 24 * 3600 * 1000, lastReason: "kv_err" }]);
  clearLogs();
  const r = await pickFreshItem(env, "sports", DATE);
  check("V15 stale pending does not block: match picked, pruned emitted",
    r.picked !== null && r.picked.matchKey === PAIR_A
    && saw("registry:pending:pruned", (l) => l.page === "sports" && l.count === 1),
    JSON.stringify({ picked: r.picked && r.picked.matchKey, reason: r.reason }));
}

// ---------- V16 pick-time pending read fails ----------
{
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const kv = makeKV();
  kv.failPending = true;
  const env = makeEnv(kv);
  clearLogs();
  const r = await pickFreshItem(env, "sports", DATE);
  check("V16 pending read fails at pick: pick proceeds on the registry alone, read_failed emitted",
    r.picked !== null && r.picked.matchKey === PAIR_A
    && saw("registry:pending:read_failed", (l) => l.page === "sports"),
    JSON.stringify({ picked: r.picked && r.picked.matchKey, reason: r.reason }));
}

// ---------- V17 entry cap ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  const keys = Array.from({ length: 201 }, (_, i) => ({ m: `team${i}a|team${i}b`, ts: NOW - (200 - i) * 1000 }));
  clearLogs();
  const enq = await enqueuePendingMatches(env, "sports", keys, "burst", "kv_err");
  const pend = readPending(kv, "sports");
  check("V17 entry cap: 201st enqueue drops the oldest, 200 kept, overflow_drop logged",
    enq.ok === true && pend.entries.length === MAX_PENDING_ENTRIES
    && !pend.entries.some((e) => e.m === "team0a|team0b")
    && pend.entries.some((e) => e.m === "team200a|team200b")
    && saw("registry:pending:overflow_drop", (l) => l.droppedCount === 1 && Array.isArray(l.droppedMatchKeys) && l.droppedMatchKeys.includes("team0a|team0b")),
    JSON.stringify({ ok: enq.ok, n: pend.entries.length }));
}

// ---------- V18 TTL argument ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  await enqueuePendingMatches(env, "sports", [{ m: PAIR_A, ts: NOW }], "post", "kv_err");
  const put1 = pendPuts(kv, "sports").at(-1);
  const ttl1 = put1?.options?.expirationTtl;
  const kv2 = makeKV();
  const env2 = { KAHWA_STATE: kv2 };
  await enqueuePendingMatches(env2, "sports", [{ m: PAIR_B, ts: NOW - 24 * 3600 * 1000 }], "post", "kv_err");
  const put2 = pendPuts(kv2, "sports").at(-1);
  const ttl2 = put2?.options?.expirationTtl;
  // Expected TTLs computed from the wall clock at assertion time:
  // the file-top NOW predates the puts by seconds of test runtime,
  // so a fixed ±10s band around 864000/777600 would be wrong.
  const exp1 = Math.ceil((NOW + 3 * 24 * 3600 * 1000 - Date.now()) / 1000) + 7 * 24 * 3600;
  const exp2 = Math.ceil((NOW - 24 * 3600 * 1000 + 3 * 24 * 3600 * 1000 - Date.now()) / 1000) + 7 * 24 * 3600;
  check("V18 TTL: fresh entry -> remaining 3 d + 7 d margin; 1-day-old entry -> remaining 2 d + 7 d",
    Math.abs(ttl1 - exp1) <= 10 && Math.abs(ttl2 - exp2) <= 10,
    JSON.stringify({ ttl1, exp1, ttl2, exp2 }));
  check("V18b every pending put carries an expirationTtl",
    pendPuts(kv, "sports").every((p) => typeof p.options?.expirationTtl === "number")
    && pendPuts(kv2, "sports").every((p) => typeof p.options?.expirationTtl === "number"));
}

// ---------- V19 loader retry, not a second retry ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  kv.failMatchesOnce = true; // first registry get throws, then healthy
  clearLogs();
  const getsBefore = kv.counts.matchesGets;
  const { r, graphPosts: gp } = await runNewsPost(kv, matchPicked, "match");
  check("V19 transient KV blip: 1 registry put, 0 pending writes (loader's own retry healed it)",
    r.ok === true && r.reason === "posted" && gp >= 1
    && regPuts(kv, "news").length === 1 && pendPuts(kv, "news").length === 0,
    JSON.stringify({ ok: r.ok, reason: r.reason, gp, regPuts: regPuts(kv, "news").length }));
  check("V19b exactly 4 registry gets: pre-publish 2 (throw + retry) + post-publish 1 + save re-read 1",
    kv.counts.matchesGets - getsBefore === 4,
    "matchesGets delta=" + (kv.counts.matchesGets - getsBefore));
}

// ---------- V20 never-clobber invariant (static, on the PR bytes) ----------
{
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const countOcc = (re) => (src.match(re) || []).length;
  const saveStart = src.indexOf("async function savePostedMatches");
  const saveEnd = src.indexOf("\nasync function ", saveStart + 1);
  const savePendingStart = src.indexOf("async function savePendingMatches");
  const savePendingEnd = src.indexOf("\nasync function ", savePendingStart + 1);
  const putRegIdx = src.indexOf("KAHWA_STATE.put(postedMatchesKey(page)");
  const putPendIdx = src.indexOf("KAHWA_STATE.put(pendingMatchesKey(page)");
  const putQuarIdx = src.indexOf("KAHWA_STATE.put(qKey,");
  check("V20a exactly one direct registry put, inside savePostedMatches",
    countOcc(/KAHWA_STATE\.put\(postedMatchesKey\(page\)/g) === 1
    && putRegIdx > saveStart && putRegIdx < saveEnd);
  check("V20b exactly one pending-key put, inside savePendingMatches",
    countOcc(/KAHWA_STATE\.put\(pendingMatchesKey\(page\)/g) === 1
    && putPendIdx > savePendingStart && putPendIdx < savePendingEnd);
  check("V20c exactly one quarantine put (enqueuePendingMatches), pendingMatchesKey is the only pending-key producer",
    countOcc(/KAHWA_STATE\.put\(qKey,/g) === 1
    && countOcc(/postedMatches:pending:\$\{page\}/g) === 1);
  check("V20d registry:write_skipped still exactly 3 source sites",
    countOcc(/registry:write_skipped/g) === 3);
}

// ---------- V21 corrupt stuck > 24 h ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  const old = NOW - 25 * 3600 * 1000;
  seedPending(kv, "sports", [{ m: PAIR_A, ts: old, src: "post", attempts: 0, firstSkipTs: old, lastReason: "kv_err" }]);
  kv.store.set("kahwa:matches:sports", "{corrupt");
  clearLogs();
  const d = await drainPendingMatches(env, "sports", "slot-start");
  const pend = readPending(kv, "sports");
  check("V21 stuck corrupt > 24 h: stuck_corrupt emitted every pass, no drop, no registry put",
    d.state === "blocked_corrupt"
    && saw("registry:pending:stuck_corrupt", (l) => l.matchKey === PAIR_A && l.ageS >= 24 * 3600)
    && pend.entries.length === 1 && pend.entries[0].attempts === 0
    && regPuts(kv, "sports").length === 0,
    JSON.stringify({ d, pend }));
}

// ---------- V22 Q-065-14c non-interference ----------
{
  // Control: healthy post. Failing run: same flow with the save's
  // re-read throwing (V2 shape) so the pending path runs. The
  // idempotency record must be written exactly as before, and the
  // pending path must perform no additional idempotency reads.
  resetPostedMatchesRegistryState();
  const kvCtl = makeKV();
  await runNewsPost(kvCtl, matchPicked, "match");
  const ctlIdemPuts = kvCtl.counts.idemPuts;
  const ctlIdemGets = kvCtl.counts.idemGets;
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  kv.failMatchesFromGet = 3;
  clearLogs();
  const { r } = await runNewsPost(kv, matchPicked, "match");
  const pend = readPending(kv, "news");
  check("V22 idempotency untouched: pending written, idem record written exactly as in the healthy control, no extra idem reads",
    r.ok === true && pend !== null && pend.entries.length === 1
    && kv.counts.idemPuts === ctlIdemPuts && ctlIdemPuts >= 1
    && kv.counts.idemGets === ctlIdemGets,
    JSON.stringify({ ok: r.ok, idemPuts: kv.counts.idemPuts, ctlIdemPuts, idemGets: kv.counts.idemGets, ctlIdemGets }));
}

globalThis.fetch = realFetch;
console.log = realLog;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
