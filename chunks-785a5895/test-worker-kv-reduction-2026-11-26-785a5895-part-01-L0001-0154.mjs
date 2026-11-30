// test-worker-kv-reduction-2026-11-26.mjs — KV-write reduction PR
// (R1: drop unread burst: record writes; R2: drop the `empty` record
// write). Proves the put counts per path by intercepting
// env.KAHWA_STATE.put and recording every key (+ value snapshot).
//
// Harness (same pattern as test-writer-fix-2026-11-26.mjs): the
// worker's own exports (runSlot, postPickedItem) + its default-export
// fetch router (POST /burst, GET /breaking-check — runBurst /
// runBreaking are NOT exported, so the routes drive them), a fake
// in-memory KV, and a stubbed global fetch serving canned RSS feeds,
// a canned Gemini reply, and a canned Graph API. FotMob is
// unreachable from this VM, so every FotMob call throws (fail-open,
// same pattern as the writer test).
// Run: node test-worker-kv-reduction-2026-11-26.mjs
import worker, { runSlot, postPickedItem } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- fake KV (records every put) ----------
function makeKV() {
  const store = new Map();
  const puts = []; // [{key, value}]
  return {
    store, puts,
    async get(key, type) {
      const v = store.has(key) ? store.get(key) : null;
      if (v === null) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(key, value) { store.set(key, String(value)); puts.push({ key, value: String(value) }); },
  };
}
const putKeys = (kv) => kv.puts.map((p) => p.key);
const putStatuses = (kv, key) => kv.puts.filter((p) => p.key === key).map((p) => { try { return JSON.parse(p.value).status; } catch { return p.value; } });

// ---------- env ----------
function makeEnv() {
  return {
    KAHWA_STATE: makeKV(),
    PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true",
    HAYA_POST_ENABLED: "true", NEWS_POST_ENABLED: "true",
    BREAKING_ENABLED: "true",
    GEMINI_API_KEY: "test-key",
    FB_PAGE_ID_TECH: "1001", FB_PAGE_TOKEN_TECH: "tok-tech",
    FB_PAGE_ID_SPORTS: "1002", FB_PAGE_TOKEN_SPORTS: "tok-sports",
    WORKER_ADMIN_KEY: "adminkey", KAHWA_GLUE_TRIGGER_KEY: "gluekey",
  };
}

// ---------- canned feeds ----------
// pubDate: 10 min ago (slot max age 240 min, breaking max age 30 min).
const pubDate = () => new Date(Date.now() - 10 * 60000).toUTCString();
const rss = (items) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>t</title>${
  items.map((it) => `<item><title>${it.t}</title><link>https://example.test/${it.id}</link><guid>guid-${it.id}</guid><description>${it.d}</description><pubDate>${pubDate()}</pubDate></item>`).join("")
}</channel></rss>`;
const HAYA_ITEMS = [
  { id: "haya1", t: "شركة سامسونغ تعلن عن هاتف جديد ببطارية 5000 مللي أمبير",
    d: "أعلنت شركة سامسونغ عن هاتف ذكي جديد يتميز ببطارية 5000 مللي أمبير وشاشة كبيرة وكاميرا متطورة، وسيتوفر الهاتف في الأسواق خلال الفترة المقبلة." },
  { id: "haya2", t: "شركة شاومي تعلن عن ساعة ذكية جديدة ببطارية 5000 مللي أمبير",
    d: "أعلنت شركة شاومي عن ساعة ذكية جديدة تتميز ببطارية 5000 مللي أمبير وشاشة لمس كبيرة وخصائص صحية متطورة، وستتوفر الساعة في الأسواق خلال الفترة المقبلة." },
];
const BREAKING_ITEMS = [
  { id: "brk1", t: "رسمي: الفيفا يعلن قائمة المنتخب لكأس العالم",
    d: "أعلن الاتحاد الدولي لكرة القدم رسميا قائمة المنتخب المشارك في كأس العالم، وتضم القائمة أسماء اللاعبين الذين سيخوضون البطولة المقبلة." },
];
// Slot draft: headline, blank line, body. Pure Arabic, no numbers /
// dates (checkSlotFacts: every number/date in the draft must be in
// the source), body >= 40 chars.
const SLOT_LLM_TEXT = "سامسونغ تعلن عن هاتف جديد ببطارية قوية\n\nأعلنت شركة سامسونغ عن هاتف جديد يتميز ببطارية تدوم طويلا وتصميم حديث وكاميرا متطورة، وقالت الشركة إن الهاتف سيتوفر في الأسواق خلال الفترة المقبلة بمواصفات تناسب المستخدمين.";
// Breaking rewrite: must read as a rewrite of the source (Jaccard
// < 0.45, no 8-word run), no scorer claims (else FotMob crosscheck),
// no technical terms ungrounded in the item — and no "المشاركة"
// (it contains the substring "شارك", which the LLM draft filter
// rejects as engagement bait).
const BREAKING_LLM_TEXT = "أعلن الاتحاد الدولي رسميا عن القائمة النهائية للمنتخبات التي ستلعب في البطولة العالمية المقبلة، وتضم القائمة نخبة من اللاعبين بعد أشهر طويلة من التحضيرات، ويستعد الفريق لخوض المنافسة المقبلة بكل قوة.";

// ---------- fetch stub ----------
const realFetch = globalThis.fetch;
let stubCfg = { feeds: "haya", llm: "slot", graph: "ok" };
function installStub() {
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com")) {
      const text = stubCfg.llm === "breaking" ? BREAKING_LLM_TEXT : SLOT_LLM_TEXT;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("graph.facebook.com")) {
      if (u.includes("/feed") && (opts.method || "GET") === "POST") {
        if (stubCfg.graph === "fail") return new Response(JSON.stringify({ error: { code: 500, message: "boom" } }), { status: 500, headers: { "Content-Type": "application/json" } });
        return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("fotmob")) throw new Error("stub: fotmob unreachable");
    if (u.includes("aitnews.com") || u.includes("news.google.com")) {
      const items = stubCfg.feeds === "breaking" ? BREAKING_ITEMS : stubCfg.feeds === "empty" ? [] : HAYA_ITEMS;
      return new Response(rss(items), { status: 200, headers: { "Content-Type": "application/rss+xml" } });
    }
    return new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } });
  };
}
function restoreFetch() { globalThis.fetch = realFetch; }

// ---------- (a) burst: ONLY seen + counter puts, zero burst: puts ----------
installStub();
{
  stubCfg = { feeds: "haya", llm: "slot", graph: "ok" };
  const env = makeEnv();
  const pending = [];
  const ctx = { waitUntil(p) { pending.push(p); } };
  const req = new Request("https://worker/burst", { method: "POST",
    headers: { Authorization: "Bearer gluekey", "Content-Type": "application/json" },
    body: JSON.stringify({ page: "haya", date: "2026-11-26", count: 2 }) });
  const res = await worker.fetch(req, env, ctx);
  const body = await res.json();
  await Promise.all(pending);
  const keys = putKeys(env.KAHWA_STATE);
  check("a burst: POST /burst starts (planned 2)", res.status === 200 && body.status === "burst-started" && body.planned === 2, JSON.stringify(body));
  // SHARED STORY-EVENT DEDUPE (fix 2026-11-26): each posted
  // non-match story also records one put to story:events:<page>:<date>
  // (2 posts -> 2 story puts, before the batched seen write). Total
  // 4 puts. Budget: burst is at most 2 posts/call, so +2 puts/call
  // worst case — inside the 1,000/day KV write budget.
  check("a burst: writes seen + counter + 2 story records (4 puts)",
    keys.length === 4 && keys[0] === "story:events:haya:2026-11-26" && keys[1] === "story:events:haya:2026-11-26"
    && keys[2] === "kahwa:seen:2026-11-26" && keys[3] === "kahwa:count:haya:2026-11-26",
    JSON.stringify(keys));
  check("a burst: zero puts to any burst: key", keys.filter((k) => k.startsWith("burst:")).length === 0, JSON.stringify(keys));
  check("a burst: counter counts both posts", env.KAHWA_STATE.store.get("kahwa:count:haya:2026-11-26") === "2",
    String(env.KAHWA_STATE.store.get("kahwa:count:haya:2026-11-26")));
  check("a burst: seen list holds both hashes", (() => { try { return JSON.parse(env.KAHWA_STATE.store.get("kahwa:seen:2026-11-26") || "[]").length === 2; } catch { return false; } })(),
    String(env.KAHWA_STATE.store.get("kahwa:seen:2026-11-26")));
}

// ---------- (a2) burst failure paths write no burst: record either ----------
// postPickedItem directly with a burst key: a dry-run burst post must
// write zero puts (dry-run-done record skipped for burst: keys).
{
  stubCfg = { feeds: "haya", llm: "slot", graph: "ok" };
  const env = makeEnv();
  env.PUBLISHING_ENABLED = "false"; // dry-run branch
  const picked = { hash: "h1", title: "t", description: "أعلنت شركة سامسونغ عن هاتف جديد ببطارية 5000 مللي أمبير.", sourceName: "AIT" };
  const r = await postPickedItem(env, "haya", "2026-11-26", picked, new Set(), "burst:haya:2026-11-26:1",
    { page: "haya", date: "2026-11-26", slot: "burst" }, 1, { batchSeen: true, extraMatches: new Set() });
  check("a2 burst dry-run: returns dry-run", r.ok === true && r.reason === "dry-run", JSON.stringify(r));
  check("a2 burst dry-run: zero puts (dry-run-done record skipped)", putKeys(env.KAHWA_STATE).length === 0,
    JSON.stringify(putKeys(env.KAHWA_STATE)));
}

// ---------- (b) empty slot: ZERO puts ----------
{
  stubCfg = { feeds: "empty", llm: "slot", graph: "ok" };
  const env = makeEnv();