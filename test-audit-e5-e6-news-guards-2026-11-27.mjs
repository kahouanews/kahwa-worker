// test-audit-e5-e6-news-guards-2026-11-27.mjs — audit E5+E6 news-leg guards,
// Momo's order 27 Nov 2026 09:05 CET ("fix everything radically").
// E5: UCL POTW/TOTW posts named NO players ([18] vague-but-true, [10]
// "لاعبان" undercounts the official three). E6: "نادي النادي" paraphrase
// slip ([39]) and a developing story posted with a stale reason ([40]:
// CAF approval + 31 Warraq victims published 16:56 CET, post out 17:01
// CET saying only "requested").
// The ladder (Sports) and the News/Haya single-call path share the
// guarded functions (checkWriterMeaning, checkSlotFacts,
// checkPublishFreshness), so unit tests on those functions cover both
// paths; postPickedItem tests below prove the News-path wiring and the
// publish-time freshness re-check. The ladder consumes the same
// checkWriterMeaning reason via gradeSlotDiag (C = re-pick, never
// repair) — tested in §2.
// Run: node test-audit-e5-e6-news-guards-2026-11-27.mjs
import {
  checkAwardNames, checkDuplicatedWords, checkDevelopingStoryFreshness,
  checkPublishFreshness, checkWriterMeaning, gradeSlotDiag, checkSlotFacts,
  postPickedItem, LLM_SLOT_PROMPT,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- (1) E5 — checkAwardNames ----------
const POTW_SRC = {
  title: "Anthony Gordon named Champions League Player of the Week",
  description: "Anthony Gordon scored twice as Barcelona beat Sabah 4-0. Gordon finished ahead of Cucho Hernández of Real Betis, Antonio Nusa of RB Leipzig and Kylian Mbappé of Real Madrid in the vote.",
  sourceName: "UEFA",
};
// [18] verbatim shape: names nobody; Mbappé was 4th, NOT runner-up.
const H18 = "لاعب الأسبوع في دوري أبطال أوروبا";
const B18 = "نال نجم برشلونة جائزة لاعب الأسبوع بعد تألقه في الجولة الماضية، متفوقاً على مهاجم ريال مدريد.";
check("1a E5 [18]: nameless POTW post refused (award-nameless)",
  (() => { const r = checkAwardNames(H18, B18, POTW_SRC); return !r.ok && r.reason === "award-nameless"; })(),
  "got=" + JSON.stringify(checkAwardNames(H18, B18, POTW_SRC)));
// Same story, winner named: passes (Gordon + the 2nd/3rd/4th all match).
const Hgood = "أنتوني جوردون لاعب الأسبوع في دوري أبطال أوروبا";
const Bgood = "نال أنتوني جوردون جائزة لاعب الأسبوع بعد ثنائيته في مرمى صباح، متفوقاً على كوتشو هيرنانديز وأنطونيو نوسا وكيليان مبابي.";
check("1b E5: POTW draft naming Gordon (+ runners-up) passes",
  checkAwardNames(Hgood, Bgood, POTW_SRC).ok === true,
  "got=" + JSON.stringify(checkAwardNames(Hgood, Bgood, POTW_SRC)));
// [10] verbatim shape: "لاعبان" names nobody — and undercounts (official 3).
const TOTW_SRC = {
  title: "UEFA Champions League Team of the Week: Matchday 5",
  description: "The UEFA Team of the Week for Matchday 5 features Kylian Mbappé and Jude Bellingham of Real Madrid and Anthony Gordon of Barcelona, plus nine more stars from across Europe.",
  sourceName: "UEFA",
};
const H10 = "ثلاثة لاعبين من ريال مدريد وبرشلونة في التشكيلة المثالية";
const B10 = "دخل لاعبان من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية لدوري أبطال أوروبا بعد تألقهما في الجولة الخامسة.";
check("1c E5 [10]: nameless TOTW post refused (award-nameless)",
  (() => { const r = checkAwardNames(H10, B10, TOTW_SRC); return !r.ok && r.reason === "award-nameless"; })(),
  "got=" + JSON.stringify(checkAwardNames(H10, B10, TOTW_SRC)));
// Count: claims 3, names 2 (Mbappé + Bellingham, Gordon missing).
const B2of3 = "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام.";
check("1d E5: TOTW claims 3, names 2 -> award-count",
  (() => { const r = checkAwardNames(H10, B2of3, TOTW_SRC); return !r.ok && r.reason === "award-count"; })(),
  "got=" + JSON.stringify(checkAwardNames(H10, B2of3, TOTW_SRC)));
// Label: names all 3, claims 3, but no list label -> award-unlabelled.
const B3nolabel = "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية لدوري أبطال أوروبا: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.";
check("1e E5: TOTW names 3, no list label -> award-unlabelled",
  (() => { const r = checkAwardNames(H10, B3nolabel, TOTW_SRC); return !r.ok && r.reason === "award-unlabelled"; })(),
  "got=" + JSON.stringify(checkAwardNames(H10, B3nolabel, TOTW_SRC)));
// Label + count right, UEFA source -> passes.
const B3uefa = "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية لدوري أبطال أوروبا حسب اليويفا: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.";
check("1f E5: TOTW names 3, claims 3, UEFA label -> passes",
  checkAwardNames(H10, B3uefa, TOTW_SRC).ok === true,
  "got=" + JSON.stringify(checkAwardNames(H10, B3uefa, TOTW_SRC)));
// List-mix: 365 label on a UEFA source -> refused (the two XIs differ).
const B3mix = "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية لدوري أبطال أوروبا حسب 365: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.";
check("1g E5: TOTW with 365 label on a UEFA source -> award-list-mix",
  (() => { const r = checkAwardNames(H10, B3mix, TOTW_SRC); return !r.ok && r.reason === "award-list-mix"; })(),
  "got=" + JSON.stringify(checkAwardNames(H10, B3mix, TOTW_SRC)));
// Same draft, 365 source -> passes (label matches the source list).
const TOTW_365 = { title: "365Scores Champions League Team of the Week", description: "The 365Scores Team of the Week features Kylian Mbappé (9.9) and Jude Bellingham of Real Madrid and Anthony Gordon of Barcelona.", sourceName: "365Scores" };
check("1h E5: TOTW with 365 label on a 365 source -> passes",
  checkAwardNames(H10, B3mix, TOTW_365).ok === true,
  "got=" + JSON.stringify(checkAwardNames(H10, B3mix, TOTW_365)));
// Non-award draft: no false positive.
check("1i E5: ordinary match report unaffected",
  checkAwardNames("برشلونة يفوز على صباح برباعية في دوري الأبطال", "فاز برشلونة على صباح بأربعة أهداف دون رد في الجولة الخامسة من دوري أبطال أوروبا.", POTW_SRC).ok === true);
// Arabic source: nameless refused, naming passes (fallback path).
const AR_SRC = { title: "جوردون لاعب الأسبوع في دوري الأبطال", description: "نال أنتوني جوردون جائزة لاعب الأسبوع بعد ثنائيته في مرمى صباح، متفوقا على كوتشو هيرنانديز وأنطونيو نوسا وكيليان مبابي.", sourceName: "beIN" };
check("1j E5: Arabic source, nameless draft refused",
  (() => { const r = checkAwardNames(H18, B18, AR_SRC); return !r.ok && r.reason === "award-nameless"; })(),
  "got=" + JSON.stringify(checkAwardNames(H18, B18, AR_SRC)));
check("1k E5: Arabic source, naming draft passes",
  checkAwardNames(Hgood, Bgood, AR_SRC).ok === true,
  "got=" + JSON.stringify(checkAwardNames(Hgood, Bgood, AR_SRC)));

// ---------- (2) E5 wiring — writer meaning + grade ----------
check("2a E5: checkWriterMeaning surfaces award-nameless (ladder + N/H path)",
  (() => { const r = checkWriterMeaning(H18, B18, POTW_SRC); return !r.ok && r.reason === "award-nameless"; })(),
  "got=" + JSON.stringify(checkWriterMeaning(H18, B18, POTW_SRC)));
check("2b E5: gradeSlotDiag maps award-nameless to C (re-pick, never repair)",
  gradeSlotDiag({ ok: false, reason: "award-nameless" }) === "C");
check("2c E5: gradeSlotDiag maps award-count to C",
  gradeSlotDiag({ ok: false, reason: "award-count" }) === "C");
check("2d E5: gradeSlotDiag maps award-unlabelled to C",
  gradeSlotDiag({ ok: false, reason: "award-unlabelled" }) === "C");
check("2e E5: gradeSlotDiag maps award-list-mix to C",
  gradeSlotDiag({ ok: false, reason: "award-list-mix" }) === "C");

// ---------- (3) E6 — duplicated words ----------
const DUP_BODY = "استقبل باسم زيادة منسق الفريق الأول وفد نادي النادي الأفريقي التونسي في مطار القاهرة بالورود.";
check("3a E6 [39]: 'نادي النادي' caught (dup:نادي)",
  (() => { const r = checkDuplicatedWords("", DUP_BODY); return !r.ok && (r.bad || []).includes("dup:نادي"); })(),
  "got=" + JSON.stringify(checkDuplicatedWords("", DUP_BODY)));
check("3b E6: corrected wording passes ('بعثة النادي الأفريقي')",
  checkDuplicatedWords("", "استقبل باسم زيادة بعثة النادي الأفريقي التونسي في مطار القاهرة بالورود.").ok === true);
check("3c E6: 'فريق الفريق' caught too",
  (() => { const r = checkDuplicatedWords("", "أعلن فريق الفريق الأول قائمته للمباراة."); return !r.ok && (r.bad || []).includes("dup:فريق"); })(),
  "got=" + JSON.stringify(checkDuplicatedWords("", "أعلن فريق الفريق الأول قائمته للمباراة.")));
check("3d E6: emphatic reduplication ('جدا جدا') is NOT flagged",
  checkDuplicatedWords("", "كان الفوز كبيرا جدا جدا في ليلة تاريخية.").ok === true);
check("3e E6: duplicated word fails the fact check (ladder + N/H + breaking)",
  (() => {
    const r = checkSlotFacts("عنوان سليم", DUP_BODY, { title: "Zamalek receive Club Africain delegation", description: "Bassem Ziada received the Club Africain delegation at Cairo airport." });
    return !r.ok && (r.bad || []).includes("dup:نادي");
  })(),
  "got=" + JSON.stringify(checkSlotFacts("عنوان سليم", DUP_BODY, { title: "Zamalek receive Club Africain delegation", description: "Bassem Ziada received the Club Africain delegation at Cairo airport." })));

// ---------- (4) E6 — developing-story freshness ----------
const NOW = Date.parse("2026-11-26T16:05:00Z");
const REQ = { title: "Zamalek request minute's silence ahead of CAF Confederation Cup clash", description: "Zamalek have asked CAF for a minute's silence before the Club Africain game.", pubDate: "2026-11-26T15:30:00Z" };
const APPR = { title: "CAF approves Zamalek request for minute's silence in memory of Warraq fire victims", description: "CAF has approved a minute's silence for the 31 victims of the Warraq Ring Road fire.", pubDate: "2026-11-26T15:56:00Z" };
check("4a E6 [40]: newer approval update on the same story -> refused",
  (() => { const r = checkDevelopingStoryFreshness(REQ, [APPR], NOW); return !r.ok && (r.bad || []).includes("publish-stale:newer-update"); })(),
  "got=" + JSON.stringify(checkDevelopingStoryFreshness(REQ, [APPR], NOW)));
check("4b E6: update only 2 min newer (same-wire grace) -> passes",
  checkDevelopingStoryFreshness(REQ, [{ ...APPR, pubDate: "2026-11-26T15:32:00Z" }], NOW).ok === true);
check("4c E6: newer but unrelated story -> passes",
  checkDevelopingStoryFreshness(REQ, [{ title: "CAF announces AFCON draw date", description: "The draw will take place next month.", pubDate: "2026-11-26T15:56:00Z" }], NOW).ok === true);
check("4d E6: no candidates -> passes",
  checkDevelopingStoryFreshness(REQ, [], NOW).ok === true);
check("4e E6: checkPublishFreshness with a newer update -> publish-stale",
  (() => { const r = checkPublishFreshness(REQ, false, NOW, [APPR]); return !r.ok && r.reason === "publish-stale"; })(),
  "got=" + JSON.stringify(checkPublishFreshness(REQ, false, NOW, [APPR])));
check("4f E6: checkPublishFreshness without newer items -> unchanged (passes)",
  checkPublishFreshness(REQ, false, NOW).ok === true);

// ---------- (5) postPickedItem wiring (News path, stubbed Gemini + FotMob) ----------
const realFetch = globalThis.fetch;
let stubCfg = { bundle: { leagues: [] }, bundleY: { leagues: [] }, llmText: "" };
function installStub() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com")) {
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: stubCfg.llmText }] } }] }) };
    }
    if (u.includes("/api/data/matches?date=20261126")) return { ok: true, json: async () => stubCfg.bundle };
    if (u.includes("/api/data/matches?date=20261125")) return { ok: true, json: async () => stubCfg.bundleY };
    if (u.includes("/api/data/matchDetails?matchId=")) return { ok: false, json: async () => ({}) };
    throw new Error("unexpected fetch url in test: " + u);
  };
}
function kvMock(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
  };
}
const CLEAN_DRAFT = "الذكاء الاصطناعي يغير طريقة العمل في الشركات\n\nأعلنت شركات تقنية عدة اعتماد أدوات جديدة تعتمد على الذكاء الاصطناعي لتحسين الإنتاجية وتنظيم العمل اليومي للموظفين في مختلف القطاعات.";
const CLEAN_ITEM = {
  title: "Tech firms unveil 12 new AI tools for workplaces",
  description: "Twelve technology companies unveiled 12 new AI-powered tools on Tuesday to improve workplace productivity.",
  sourceName: "Wire",
};
async function runPost({ page, picked, llmText, newerItems }) {
  const kv = kvMock();
  const env = { KAHWA_STATE: kv, GEMINI_API_KEY: "stub-key", PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true" };
  stubCfg = { bundle: { leagues: [] }, bundleY: { leagues: [] }, llmText };
  const recordKey = "kahwa:slot:test:2026-11-26";
  const r = await postPickedItem(env, page, "2026-11-26", { ...picked, hash: "testhash-e5e6" }, new Set(), recordKey, { page, slot: 1 }, 1, newerItems ? { newerItems } : {});
  return { r, claimed: kv.store.has(recordKey) };
}
installStub();
{
  // 5a: News slot, fresh POTW pick, nameless draft -> award-nameless, no claim.
  const { r, claimed } = await runPost({ page: "news", picked: { ...POTW_SRC, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: H18 + "\n\n" + B18 });
  check("5a postPickedItem (News): nameless POTW draft -> award-nameless, no KV claim",
    r.ok === false && r.reason === "award-nameless" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 5b: News slot, fresh pick, clean draft + newer same-story update -> publish-stale, no claim.
  const newer = { title: "Tech firms unveil 12 new AI tools for workplaces, updated with pricing", description: "The 12 new AI tools now carry pricing details.", pubDate: new Date(Date.now() - 5 * 60000).toISOString() };
  const { r, claimed } = await runPost({ page: "news", picked: { ...CLEAN_ITEM, pubDate: new Date(Date.now() - 35 * 60000).toISOString() }, llmText: CLEAN_DRAFT, newerItems: [newer] });
  check("5b postPickedItem (News): newer same-story update in pool -> publish-stale, no KV claim",
    r.ok === false && r.reason === "publish-stale" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 5c: control — same clean draft, no newer items -> passes the publish check (scheduler fails, claim written).
  const { r, claimed } = await runPost({ page: "news", picked: { ...CLEAN_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: CLEAN_DRAFT });
  check("5c postPickedItem (News): clean draft, no newer update -> passes publish check (scheduler fails, claim written)",
    r.ok === false && r.reason !== "publish-stale" && claimed === true,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
globalThis.fetch = realFetch;

// ---------- (6) prompt hints ----------
check("6a LLM_SLOT_PROMPT requires award posts to name winners + list source",
  LLM_SLOT_PROMPT.includes("بلا أسماء"));
check("6b LLM_SLOT_PROMPT forbids repeating a word twice in a row",
  LLM_SLOT_PROMPT.includes("مرتين متتاليتين"));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
