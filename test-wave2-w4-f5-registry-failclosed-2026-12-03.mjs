// test-wave2-w4-f5-registry-failclosed-2026-12-03.mjs — W4-F5 (wave 2):
// `loadPostedMatches` fails open — a KV failure or corrupt JSON was
// coerced to an empty posted list, and reposts could go out (trio
// comparison W4-F5 §4 reconciled verdict).
//
// The loader now returns a four-state contract {state, entries, meta}:
// ok / empty (raw === null, benign) / unavailable (KV read threw after
// one ~250 ms retry, or the LKG/suspect_empty rule fired) / corrupt
// (invalid JSON, wrong shape, malformed rows >20% or >5). On
// unavailable/corrupt the registry is "everything posted": pick time
// excludes match-keyed candidates only (a non-match item can still be
// picked — Haya must never stop for a sports-registry fault); post
// time refuses match-keyed items only, re-reading the registry (never
// the pick-time snapshot). A corrupt value is quarantined verbatim,
// never rewritten with [], and savePostedMatches refuses to write on a
// corrupt re-read. Opus's per-pair key is a phase-2 follow-up, NOT in
// this fix; GPT's "__corrupt-shaped sentinel" never existed.
// Run: node test-wave2-w4-f5-registry-failclosed-2026-12-03.mjs
import {
  pickFreshItem, postPickedItem, runSlot,
  loadPostedMatches, savePostedMatches, resetPostedMatchesRegistryState,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- log capture (worker log() lines are JSON) ----------
const realLog = console.log;
const logs = [];
console.log = (...a) => { const s = a.join(" "); try { const j = JSON.parse(s); if (j && j.event) logs.push(j); } catch { /* PASS/FAIL lines */ } realLog(...a); };
const saw = (event, pred) => logs.some((l) => l.event === event && (!pred || pred(l)));
const clearLogs = () => { logs.length = 0; };

// ---------- fake KV ----------
function makeKV() {
  const store = new Map();
  const puts = [];
  const counts = { matchesGets: 0 };
  const kv = {
    store, puts, counts,
    failMatches: false, failMatchesFromGet: 0, // throw once matchesGets reaches this (0 = never)
    async get(key, type) {
      if (key.startsWith("kahwa:matches:")) {
        counts.matchesGets++;
        if (kv.failMatches || (kv.failMatchesFromGet > 0 && counts.matchesGets >= kv.failMatchesFromGet)) throw new Error("KV down");
      }
      const v = store.has(key) ? store.get(key) : null;
      if (v === null) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(key, value) { store.set(key, String(value)); puts.push({ key, value: String(value) }); },
    async delete(key) { store.delete(key); },
  };
  return kv;
}
const seedReg = (kv, page, entries) => kv.store.set(`kahwa:matches:${page}`, JSON.stringify(entries));
const readReg = (kv, page) => { try { return JSON.parse(kv.store.get(`kahwa:matches:${page}`) || "null"); } catch { return "<unparsed>"; } };
const NOW = Date.now();
const PAIR_A = "برشلونه|ريال مدريد"; // the Clásico pair (MATCH_ITEMS below)
const PAIR_B = "ليفربول|مانشستر سيتي";
const PAIR_C = "ارسنال|تشيلسي";
const PAIR_D = "الاهلي|السمالك";

// ---------- canned feeds / LLM / Graph (proven shapes from
// test-runburst-endwrites-2026-12-01.mjs) ----------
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
        return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("fotmob.com/api/data/matches?date=")) {
      const d = u.split("date=")[1];
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const matches = d === today ? [{ id: 7000002,
        home: { name: "Real Madrid", score: 2 }, away: { name: "Barcelona", score: 1 },
        status: { finished: true, started: true } }] : [];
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
    GEMINI_API_KEY: "stub-key", HAYA_POST_ENABLED: "true", NEWS_POST_ENABLED: "true", SPORTS_POST_ENABLED: "true",
    FB_PAGE_ID_TECH: "1001", FB_PAGE_TOKEN_TECH: "tok-tech",
    FB_PAGE_ID_SPORTS: "1002", FB_PAGE_TOKEN_SPORTS: "tok-sports",
    FB_PAGE_ID_NEWS: "1003", FB_PAGE_TOKEN_NEWS: "tok-news", ...extra };
}
const DATE = "2026-12-03";
installStub();

// ---------- §1 the loader contract ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  let r = await loadPostedMatches(env, "sports");
  check("1 fresh registry (raw === null) is benign empty", r.state === "empty" && r.entries.length === 0, JSON.stringify(r));
  seedReg(kv, "sports", [{ m: PAIR_A, ts: NOW }, { m: PAIR_B, ts: NOW }]);
  r = await loadPostedMatches(env, "sports");
  check("2 healthy array is ok, entries trusted", r.state === "ok" && r.entries.length === 2 && r.entries[0].m === PAIR_A, JSON.stringify(r));
}
{
  resetPostedMatchesRegistryState();
  const kv = makeKV(); kv.failMatches = true;
  const env = { KAHWA_STATE: kv };
  clearLogs();
  const before = kv.counts.matchesGets;
  const r = await loadPostedMatches(env, "sports");
  check("3 KV read throws -> unavailable (after one retry: 2 reads)",
    r.state === "unavailable" && r.meta.reason === "kv_err" && kv.counts.matchesGets - before === 2, JSON.stringify(r) + " gets=" + (kv.counts.matchesGets - before));
  check("3b retry failure logs registry:load:err with retry=1",
    saw("registry:load:err", (l) => l.retry === 1 && l.reason === "kv_err" && l.entries === "unknown"));
}
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  seedReg(kv, "sports", [{ m: PAIR_A, ts: NOW }, { m: PAIR_B, ts: NOW }]);
  await loadPostedMatches(env, "sports"); // warm the LKG so the corrupt read is not also suspect
  kv.store.set("kahwa:matches:sports", "{not json");
  clearLogs();
  const r = await loadPostedMatches(env, "sports");
  check("4 corrupt JSON -> corrupt, never []",
    r.state === "corrupt" && r.meta.reason === "corrupt_json" && r.entries.length === 0, JSON.stringify(r));
  check("4b corrupt bytes preserved in KV (not rewritten with [])",
    kv.store.get("kahwa:matches:sports") === "{not json");
  check("4c corrupt bytes quarantined verbatim to the side key",
    kv.store.get("kahwa:matches:sports:quarantine") === "{not json");
  check("4d corrupt read logs registry:load:corrupt with the signature",
    saw("registry:load:corrupt", (l) => l.reason === "corrupt_json" && l.byteLen === 9 && typeof l.head === "string"));
}
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  kv.store.set("kahwa:matches:sports", JSON.stringify({ m: PAIR_A }));
  clearLogs();
  let r = await loadPostedMatches(env, "sports");
  check("5a wrong top-level shape (object) -> corrupt_shape",
    r.state === "corrupt" && r.meta.reason === "corrupt_shape", JSON.stringify(r));
  check("5b wrong shape logs registry:load:bad_shape",
    saw("registry:load:bad_shape", (l) => l.reason === "corrupt_shape"));
  kv.store.set("kahwa:matches:sports", JSON.stringify("just a string"));
  r = await loadPostedMatches(env, "sports");
  check("5c wrong top-level shape (string) -> corrupt_shape", r.state === "corrupt" && r.meta.reason === "corrupt_shape", JSON.stringify(r));
}
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  kv.store.set("kahwa:matches:sports", "");
  const r = await loadPostedMatches(env, "sports");
  check("6 empty JSON string is corrupt, NOT benign empty", r.state === "corrupt" && r.meta.reason === "corrupt_json", JSON.stringify(r));
  kv.store.set("kahwa:matches:sports", "[]");
  const r2 = await loadPostedMatches(env, "sports");
  check("7 valid empty array is ok with 0 entries (distinct from null)", r2.state === "ok" && r2.entries.length === 0, JSON.stringify(r2));
}
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  const good = (m) => ({ m, ts: NOW });
  const bad = { nope: true };
  const ten = [good(PAIR_A), good(PAIR_B), good(PAIR_C), good(PAIR_D), good("x1|y1"), good("x2|y2"), good("x3|y3"), good("x4|y4"), good("x5|y5"), bad];
  seedReg(kv, "sports", ten);
  clearLogs();
  let r = await loadPostedMatches(env, "sports");
  check("8a malformed rows below threshold (1/10) -> filtered, ok, 9 entries",
    r.state === "ok" && r.entries.length === 9 && !r.entries.some((e) => e.nope), JSON.stringify(r));
  check("8b each malformed row logs registry:entry:bad with its index",
    saw("registry:entry:bad", (l) => l.row === 9));
  const threeBad = [good(PAIR_A), good(PAIR_B), good(PAIR_C), good(PAIR_D), good("x1|y1"), good("x2|y2"), good("x3|y3"), bad, bad, bad];
  seedReg(kv, "sports", threeBad);
  r = await loadPostedMatches(env, "sports");
  check("9 malformed rows above threshold (3/10 = 30% > 20%) -> whole value corrupt",
    r.state === "corrupt" && r.meta.reason === "corrupt_shape", JSON.stringify(r));
  const sixBad = Array.from({ length: 100 }, (_, i) => (i < 94 ? good(`p${i}|q${i}`) : bad));
  seedReg(kv, "sports", sixBad);
  r = await loadPostedMatches(env, "sports");
  check("10 malformed rows above count (>5, even at 6%) -> whole value corrupt",
    r.state === "corrupt" && r.meta.reason === "corrupt_shape", JSON.stringify(r));
}
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  seedReg(kv, "sports", [{ m: PAIR_A, ts: NOW }]);
  kv.store.set("kahwa:matches:sports", "{corrupt");
  clearLogs();
  await savePostedMatches(env, "sports", [{ m: PAIR_B, ts: NOW }]);
  check("11a save refuses on corrupt re-read (registry:write_skipped)",
    saw("registry:write_skipped", (l) => l.reason === "corrupt_json"));
  check("11b corrupt value preserved after refused save",
    kv.store.get("kahwa:matches:sports") === "{corrupt");
  kv.store.set("kahwa:matches:sports", JSON.stringify([{ m: PAIR_A, ts: NOW }]));
  kv.failMatches = true;
  clearLogs();
  await savePostedMatches(env, "sports", [{ m: PAIR_B, ts: NOW }]);
  check("12a save refuses on KV-throw re-read (registry:write_skipped)",
    saw("registry:write_skipped", (l) => l.reason === "kv_err"));
  check("12b healthy value preserved after refused save",
    readReg(kv, "sports").length === 1 && readReg(kv, "sports")[0].m === PAIR_A);
  kv.failMatches = false;
  await savePostedMatches(env, "sports", [{ m: PAIR_B, ts: NOW }]);
  const after = readReg(kv, "sports");
  check("13 save merges on a healthy registry (control)",
    after.length === 2 && after.some((e) => e.m === PAIR_A) && after.some((e) => e.m === PAIR_B), JSON.stringify(after));
}

// ---------- §2 last-known-good / suspect_empty ----------
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  const env = { KAHWA_STATE: kv };
  const four = [{ m: PAIR_A, ts: NOW }, { m: PAIR_B, ts: NOW }, { m: PAIR_C, ts: NOW }, { m: PAIR_D, ts: NOW }];
  seedReg(kv, "sports", four);
  let r = await loadPostedMatches(env, "sports");
  check("14a LKG warms on a healthy read", r.state === "ok" && r.entries.length === 4);
  kv.store.delete("kahwa:matches:sports");
  clearLogs();
  r = await loadPostedMatches(env, "sports");
  check("14b young LKG + null read -> suspect_empty (unavailable, hold once)",
    r.state === "unavailable" && r.meta.reason === "suspect_empty" && r.meta.lkg === true, JSON.stringify(r));
  check("14c suspect_empty logs lkg + the LKG count",
    saw("registry:load:err", (l) => l.reason === "suspect_empty" && l.lkg === true && l.lkgEntries === 4));
  r = await loadPostedMatches(env, "sports");
  check("14d second consecutive null read is trusted (hold spent once)",
    r.state === "empty" && r.entries.length === 0, JSON.stringify(r));
  seedReg(kv, "sports", four);
  r = await loadPostedMatches(env, "sports");
  check("14e re-read next tick after a restore recovers (ok again)", r.state === "ok" && r.entries.length === 4, JSON.stringify(r));
  // A valid empty array is never suspect: the system never writes
  // "[]", so it is deliberate (operator/test), never a stale read.
  kv.store.set("kahwa:matches:sports", "[]");
  r = await loadPostedMatches(env, "sports");
  check("14f valid empty array is trusted immediately (never suspect)",
    r.state === "ok" && r.entries.length === 0, JSON.stringify(r));
  seedReg(kv, "sports", four);
  r = await loadPostedMatches(env, "sports");
  check("15a LKG warms again (4 entries)", r.state === "ok" && r.entries.length === 4);
  seedReg(kv, "sports", [{ m: PAIR_A, ts: NOW }]);
  r = await loadPostedMatches(env, "sports");
  check("15b young LKG + shrink >50% (4 -> 1) -> suspect_empty",
    r.state === "unavailable" && r.meta.reason === "suspect_empty", JSON.stringify(r));
  r = await loadPostedMatches(env, "sports");
  check("15c second consecutive shrunken read is trusted (hold spent once)",
    r.state === "ok" && r.entries.length === 1, JSON.stringify(r));
  seedReg(kv, "sports", four);
  r = await loadPostedMatches(env, "sports");
  check("15d LKG warms again (4 entries)", r.state === "ok" && r.entries.length === 4);
  seedReg(kv, "sports", [{ m: PAIR_A, ts: NOW }, { m: PAIR_B, ts: NOW }]);
  r = await loadPostedMatches(env, "sports");
  check("15e exactly-50% shrink (4 -> 2) is NOT suspect (ok)",
    r.state === "ok" && r.entries.length === 2, JSON.stringify(r));
}

// ---------- §3 pick time ----------
{
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const kv = makeKV(); kv.failMatches = true;
  const env = makeEnv(kv);
  graphPosts = 0; clearLogs();
  const r = await pickFreshItem(env, "sports", DATE);
  check("16 KV throws at pick -> no match-keyed candidate, slot held",
    r.picked === null && r.reason === "match_registry_unavailable", JSON.stringify({ picked: !!r.picked, reason: r.reason }));
  check("16b held slot posts nothing (zero Graph calls)",
    graphPosts === 0);
  check("16c hold logs registry:hold (site=pick, reason=kv_err)",
    saw("registry:hold", (l) => l.site === "pick" && l.reason === "kv_err"));
  kv.failMatches = false;
  const r2 = await pickFreshItem(env, "sports", DATE);
  check("17 the held slot still has its match pending (healthy re-read picks it)",
    r2.picked !== null && r2.picked.matchKey === PAIR_A, JSON.stringify(r2.picked && { title: r2.picked.title, matchKey: r2.picked.matchKey }));
}
{
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "mixed", llm: "match", graph: "ok" };
  const kv = makeKV(); kv.failMatches = true;
  const env = makeEnv(kv);
  const r = await pickFreshItem(env, "sports", DATE);
  check("18 KV throws at pick, mixed feeds -> a non-match item is still picked",
    r.picked !== null && !r.picked.matchKey && (r.picked.title || "").includes("التعاقد"),
    JSON.stringify(r.picked && { title: r.picked.title, matchKey: r.picked.matchKey }));
  kv.failMatches = false;
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const r2 = await pickFreshItem(env, "sports", DATE);
  check("19 healthy registry picks the match item (control)",
    r2.picked !== null && r2.picked.matchKey === PAIR_A, JSON.stringify(r2.picked && r2.picked.matchKey));
}
{
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "haya", llm: "slot", graph: "ok" };
  const kv = makeKV(); kv.failMatches = true;
  const env = makeEnv(kv);
  const r = await pickFreshItem(env, "haya", DATE);
  check("20 Haya pick is unaffected by a dead sports registry (tech item picked)",
    r.picked !== null && (r.picked.title || "").includes("سامسونغ"), JSON.stringify(r.picked && r.picked.title));
}
{
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "mixed", llm: "match", graph: "ok" };
  const kv = makeKV();
  const env = makeEnv(kv);
  kv.store.set("kahwa:matches:sports", "{corrupt");
  clearLogs();
  const r = await pickFreshItem(env, "sports", DATE);
  check("21 corrupt registry, mixed feeds -> non-match still picked",
    r.picked !== null && !r.picked.matchKey, JSON.stringify(r.picked && r.picked.title));
  check("21b corrupt read logs registry:load:corrupt at pick",
    saw("registry:load:corrupt", (l) => l.site === "pick"));
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const r2 = await pickFreshItem(env, "sports", DATE);
  check("22 corrupt registry, match-only feeds -> held with match_registry_corrupt",
    r2.picked === null && r2.reason === "match_registry_corrupt", JSON.stringify(r2.reason));
}
{
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const kv = makeKV();
  const env = makeEnv(kv);
  const good = (m) => ({ m, ts: NOW });
  seedReg(kv, "sports", [good(PAIR_B), good(PAIR_C), good(PAIR_D), good("x1|y1"), good("x2|y2"), good("x3|y3"), good("x4|y4"), good("x5|y5"), good("x6|y6"), { nope: true }]);
  const r = await pickFreshItem(env, "sports", DATE);
  check("23 malformed rows below threshold -> registry trusted, match picked",
    r.picked !== null && r.picked.matchKey === PAIR_A, JSON.stringify(r.picked && r.picked.matchKey));
  seedReg(kv, "sports", [good(PAIR_B), good(PAIR_C), good(PAIR_D), good("x1|y1"), good("x2|y2"), good("x3|y3"), good("x4|y4"), { nope: true }, { nope: true }, { nope: true }]);
  const r2 = await pickFreshItem(env, "sports", DATE);
  check("24 malformed rows above threshold -> whole value corrupt, match held",
    r2.picked === null && r2.reason === "match_registry_corrupt", JSON.stringify(r2.reason));
}
{
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const kv = makeKV();
  const env = makeEnv(kv);
  seedReg(kv, "sports", [{ m: PAIR_B, ts: NOW }, { m: PAIR_C, ts: NOW }, { m: PAIR_D, ts: NOW }, { m: "x1|y1", ts: NOW }]);
  const warm = await loadPostedMatches(env, "sports");
  check("25a LKG warms (4 entries)", warm.state === "ok" && warm.entries.length === 4);
  kv.store.delete("kahwa:matches:sports");
  const r = await pickFreshItem(env, "sports", DATE);
  check("25b LKG suspect_empty at pick -> match held, reason unavailable",
    r.picked === null && r.reason === "match_registry_unavailable", JSON.stringify(r.reason));
  seedReg(kv, "sports", [{ m: PAIR_B, ts: NOW }, { m: PAIR_C, ts: NOW }, { m: PAIR_D, ts: NOW }, { m: "x1|y1", ts: NOW }]);
  const r2 = await pickFreshItem(env, "sports", DATE);
  check("25c re-read next tick recovers, match picked",
    r2.picked !== null && r2.picked.matchKey === PAIR_A, JSON.stringify(r2.picked && r2.picked.matchKey));
}
{
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const kv = makeKV();
  const env = makeEnv(kv);
  seedReg(kv, "sports", [{ m: PAIR_A, ts: NOW }]);
  clearLogs();
  const r = await pickFreshItem(env, "sports", DATE);
  check("26 confirmed dup is blocked at pick (positive signal, not a hold)",
    r.picked === null && r.reason === "no fresh news item", JSON.stringify(r.reason));
  check("26b confirmed dup logs registry:duplicate_blocked",
    saw("registry:duplicate_blocked", (l) => l.site === "pick" && l.key === PAIR_A));
}

// ---------- §4 post time (News single-call path + Sports ladder) ----------
const matchPicked = { title: MATCH_ITEMS[0].t, description: MATCH_ITEMS[0].d, link: "https://example.test/clasico1", guid: "guid-clasico1", hash: "hash-clasico", matchKey: PAIR_A, sourceName: "BBC", pubDate: new Date(Date.now() - 10 * 60000).toISOString() };
const nonMatchPicked = { title: HAYA_ITEMS[0].t, description: HAYA_ITEMS[0].d, link: "https://example.test/haya1", guid: "guid-haya1", hash: "hash-haya1", sourceName: "Ars Technica", pubDate: new Date(Date.now() - 10 * 60000).toISOString() };
async function runNewsPost(kv, picked, llm) {
  stubCfg = { feeds: "match", llm, graph: "ok" };
  const env = makeEnv(kv);
  graphPosts = 0;
  const recordKey = "slot:news:2026-12-03:1";
  const r = await postPickedItem(env, "news", DATE, { ...picked }, new Set(), recordKey, { page: "news", slot: 1 }, 1, {});
  const rec = (() => { try { return JSON.parse(kv.store.get(recordKey) || "null"); } catch { return null; } })();
  return { r, claimed: rec?.status === "claimed" || rec?.status === "done", record: rec, graphPosts };
}
{
  resetPostedMatchesRegistryState();
  const kv = makeKV(); kv.failMatches = true;
  clearLogs();
  const { r, claimed, graphPosts: gp } = await runNewsPost(kv, matchPicked, "match");
  check("27 KV throws at post -> match-keyed post aborted, zero posts",
    r.ok === false && r.reason === "match_registry_unavailable" && claimed === false && gp === 0,
    JSON.stringify({ ok: r.ok, reason: r.reason, claimed, gp }));
  check("27b abort logs registry:skip (site=post, reason=kv_err)",
    saw("registry:skip", (l) => l.site === "post" && l.reason === "kv_err"));
}
{
  resetPostedMatchesRegistryState();
  const kv = makeKV(); kv.failMatches = true;
  const { r, claimed, graphPosts: gp } = await runNewsPost(kv, nonMatchPicked, "slot");
  check("28 KV throws at post -> non-match post proceeds (claimed, Graph attempted)",
    claimed === true && gp >= 1, JSON.stringify({ ok: r.ok, reason: r.reason, claimed, gp }));
  const regNow = await loadPostedMatches({ KAHWA_STATE: kv }, "news");
  check("28b the registry really was unavailable in that env",
    regNow.state === "unavailable", JSON.stringify(regNow.state));
}
{
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  kv.store.set("kahwa:matches:news", "{corrupt");
  const { r, claimed, graphPosts: gp } = await runNewsPost(kv, matchPicked, "match");
  check("29 corrupt registry at post -> match refused, zero posts",
    r.ok === false && r.reason === "match_registry_corrupt" && claimed === false && gp === 0,
    JSON.stringify({ ok: r.ok, reason: r.reason, claimed, gp }));
  check("29b corrupt value preserved after the refused post",
    kv.store.get("kahwa:matches:news") === "{corrupt");
}
{
  resetPostedMatchesRegistryState();
  const kv = makeKV(); // no registry key at all: fresh registry
  const { r, claimed, graphPosts: gp } = await runNewsPost(kv, matchPicked, "match");
  check("30 fresh registry (raw === null) -> match post proceeds (benign case)",
    claimed === true && gp >= 1, JSON.stringify({ ok: r.ok, reason: r.reason, claimed, gp }));
}
{
  // §5 F-5 (comparison §5): the runSlotPickChain else-if must NOT
  // short-circuit — a clean knownMk must still let the draft's key
  // (mk) be checked. Registry holds the DRAFT key only; the picked
  // item's key is a different, clean pair.
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  seedReg(kv, "sports", [{ m: PAIR_A, ts: NOW }]);
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const env = makeEnv(kv);
  graphPosts = 0; clearLogs();
  const picked = { title: MATCH_ITEMS[0].t, description: MATCH_ITEMS[0].d, link: "https://example.test/clasico1", guid: "guid-clasico1", hash: "hash-clasico", matchKey: PAIR_B, sourceName: "BBC", pubDate: new Date(Date.now() - 10 * 60000).toISOString() };
  const r = await postPickedItem(env, "sports", DATE, picked, new Set(), "slot:sports:2026-12-03:1", { page: "sports", slot: 1 }, 1, {});
  check("31 else-if catches the draft key when knownMk is clean (match-dup, no post)",
    r.ok === false && graphPosts === 0
    && saw("slot_match_dup", (l) => l.key === PAIR_A)
    && saw("registry:duplicate_blocked", (l) => l.site === "post" && l.key === PAIR_A),
    JSON.stringify({ ok: r.ok, reason: r.reason, gp: graphPosts }));
}
{
  // Pick/post symmetry: pick-time ok, then the registry dies before
  // post time -> abort, NO fallback to the pick-time snapshot.
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const kv = makeKV();
  const env = makeEnv(kv);
  const pickedRes = await pickFreshItem(env, "sports", DATE);
  check("32a pick-time ok picks the match item",
    pickedRes.picked !== null && pickedRes.picked.matchKey === PAIR_A,
    JSON.stringify(pickedRes.picked && pickedRes.picked.matchKey));
  kv.failMatches = true; // the registry dies between pick and post
  graphPosts = 0; clearLogs();
  const r = await postPickedItem(env, "sports", DATE, pickedRes.picked, pickedRes.seen, "slot:sports:2026-12-03:1", { page: "sports", slot: 1 }, 1, { newerItems: pickedRes.allCandidates || [] });
  const rec = (() => { try { return JSON.parse(kv.store.get("slot:sports:2026-12-03:1") || "null"); } catch { return null; } })();
  check("32b post-time failure aborts (no snapshot fallback), zero posts",
    r.ok === false && r.reason === "match_registry_unavailable" && graphPosts === 0,
    JSON.stringify({ ok: r.ok, reason: r.reason, gp: graphPosts }));
  check("32c abort leaves a failed record, never a claim",
    rec?.status === "failed" && rec?.reason === "match_registry_unavailable", JSON.stringify(rec));
}
{
  // Post-publish save gap: the match posts, then the registry re-read
  // at save time fails -> the save is skipped LOUDLY, the registry is
  // not clobbered, the post stands.
  resetPostedMatchesRegistryState();
  const kv = makeKV();
  // Count the registry loads a healthy news post makes: dup-check (1),
  // post-publish save's own load (2), save's internal re-read (3).
  // Fail from the 3rd load on: the save's internal re-read throws.
  kv.failMatchesFromGet = 3;
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  clearLogs();
  const { r, claimed, graphPosts: gp } = await runNewsPost(kv, matchPicked, "match");
  check("33a match posts despite the later save failure",
    r.ok === true && r.reason === "posted" && claimed === true && gp >= 1,
    JSON.stringify({ ok: r.ok, reason: r.reason, claimed, gp }));
  check("33b skipped save logs registry:write_skipped loudly",
    saw("registry:write_skipped", (l) => l.site === "post"));
  check("33c registry keeps its prior value (no [] clobber, no partial write)",
    kv.store.get("kahwa:matches:news") === undefined || readReg(kv, "news") === null,
    JSON.stringify(readReg(kv, "news")));
}

// ---------- §5 runSlot / live-latent ----------
{
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "haya", llm: "slot", graph: "ok" };
  const kv = makeKV(); kv.failMatches = true;
  const env = makeEnv(kv, { PUBLISHING_ENABLED: "false" }); // non-publishing test env
  graphPosts = 0;
  const r = await runSlot(env, "haya", 1, 1, DATE);
  check("34 Haya slot completes normally (dry-run) with the registry dead",
    r.ok === true && r.reason === "dry-run" && graphPosts === 0, JSON.stringify({ ok: r.ok, reason: r.reason, gp: graphPosts }));
}
{
  resetPostedMatchesRegistryState();
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const kv = makeKV(); kv.failMatches = true;
  const env = makeEnv(kv);
  graphPosts = 0;
  const r = await runSlot(env, "sports", 1, 1, DATE);
  check("35 Sports slot held with the registry reason, zero posts",
    r.ok === false && r.reason === "match_registry_unavailable" && graphPosts === 0,
    JSON.stringify({ ok: r.ok, reason: r.reason, gp: graphPosts }));
  kv.failMatches = false;
  const env2 = makeEnv(kv, { PUBLISHING_ENABLED: "false" }); // dry-run control, no publish
  const r2 = await runSlot(env2, "sports", 1, 1, DATE);
  check("36 control: the same sports slot dry-runs fine with a healthy registry",
    r2.ok === true && r2.reason === "dry-run", JSON.stringify({ ok: r2.ok, reason: r2.reason }));
}

globalThis.fetch = realFetch;
console.log = realLog;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
