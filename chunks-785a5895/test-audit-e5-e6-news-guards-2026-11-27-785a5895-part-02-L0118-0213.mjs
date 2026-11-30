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
