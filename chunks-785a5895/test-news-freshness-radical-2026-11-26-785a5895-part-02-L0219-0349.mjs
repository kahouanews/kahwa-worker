    news: [{ url: "https://example.com/n1", title: "خبر", page_age: "2026-11-26T10:00:00Z", date: "2026-11-26T09:00:00Z" }],
  } }) }] };
  const out = mapYoucomResults(res);
  check("8a mapYoucomResults: web[] item uses `date` ONLY (page_age ignored)",
    out.length === 3 && out[0].pubDate === "2026-11-26T08:00:00Z",
    "got=" + JSON.stringify(out.map((x) => x.pubDate)));
  check("8b mapYoucomResults: web[] item with page_age but no date -> undated (skipped at pick)",
    out[1].pubDate === "",
    "got=" + JSON.stringify(out.map((x) => x.pubDate)));
  check("8c mapYoucomResults: news[] item keeps page_age",
    out[2].pubDate === "2026-11-26T10:00:00Z",
    "got=" + JSON.stringify(out.map((x) => x.pubDate)));
  check("8d mapYoucomResults: order stays [...web, ...news]",
    out[0].title === "صفحة ويب" && out[2].title === "خبر");
}

// ---------- (9) parseRssItems: no `updated` fallback (audit A H1) ----------
{
  const xml = `<rss><channel>
    <item><title>Old live blog</title><link>https://example.com/old</link><description>Rolling coverage.</description><updated>2026-11-26T11:55:00Z</updated></item>
    <item><title>Fresh story</title><link>https://example.com/fresh</link><description>Breaking news.</description><pubDate>2026-11-26T11:50:00Z</pubDate><updated>2026-11-26T11:55:00Z</updated></item>
    <item><title>Atom entry</title><link>https://example.com/atom</link><summary>Summary.</summary><published>2026-11-26T11:40:00Z</published><updated>2026-11-26T11:59:00Z</updated></item>
  </channel></rss>`;
  const items = parseRssItems(xml, "https://example.com/feed");
  check("9a parseRssItems: item with ONLY <updated> is undated (last-modified is not publish time)",
    items[0] && items[0].pubDate === "",
    "got=" + JSON.stringify(items.map((x) => x.pubDate)));
  check("9b parseRssItems: <pubDate> still wins over <updated>",
    items[1] && items[1].pubDate === "2026-11-26T11:50:00Z",
    "got=" + JSON.stringify(items.map((x) => x.pubDate)));
  check("9c parseRssItems: <published> still used, <updated> ignored",
    items[2] && items[2].pubDate === "2026-11-26T11:40:00Z",
    "got=" + JSON.stringify(items.map((x) => x.pubDate)));
}

// ---------- (10) searchKeenable logs raw published_at (audit A H2) ----------
{
  logged = [];
  stubCfg = { bundle: null, bundleY: null, details: {}, fail: false, llmText: "", keenResults: [
    { url: "https://example.com/k1", title: "Keen story one", snippet: "s1", published_at: "2026-11-26T08:15:00Z" },
    { url: "https://example.com/k2", title: "Keen story two", snippet: "s2", published_at: "2026-11-26T07:00:00Z" },
  ] };
  const kv = kvMock();
  const items = await searchKeenable({ KAHWA_STATE: kv, KEENABLE_API_KEY: "stub-key" }, "news");
  const keenLog = logged.find((l) => l.includes("search_keen_used"));
  check("10a searchKeenable: log line carries the raw published_at values (fabrication now observable)",
    !!keenLog && keenLog.includes("2026-11-26T08:15:00Z") && keenLog.includes("2026-11-26T07:00:00Z"),
    "got=" + String(keenLog || "(no search_keen_used line)"));
  check("10b searchKeenable: items still mapped with pubDate (log-only change)",
    items.length === 2 && items[0].pubDate === "2026-11-26T08:15:00Z",
    "got=" + JSON.stringify(items));
}

// ---------- (11) prompt hint (audit B H1) ----------
check("11a LLM_SLOT_PROMPT forbids the 'بنتيجة غير معروفة' phrase (hint; the gates enforce)",
  LLM_SLOT_PROMPT.includes("بنتيجة غير معروفة"));

// ---------- (12) postPickedItem wiring — stubbed Gemini LLM + KV ----------
// env: live mode (publishing on, dry-run off), TEXT_ONLY (photo gates off).
// The Gemini stub returns the canned Arabic draft in stubCfg.llmText;
// FotMob bundles are empty (no score claims in these drafts).
const CLEAN_DRAFT = "الذكاء الاصطناعي يغير طريقة العمل في الشركات\n\nأعلنت شركات تقنية عدة اعتماد أدوات جديدة تعتمد على الذكاء الاصطناعي لتحسين الإنتاجية وتنظيم العمل اليومي للموظفين في مختلف القطاعات.";
const CLEAN_ITEM = {
  title: "Tech firms unveil 12 new AI tools for workplaces",
  description: "Twelve technology companies unveiled 12 new AI-powered tools on Tuesday to improve workplace productivity.",
  sourceName: "Wire",
};
const DEAF_H = "المنتخب الوطني للصم يعلن قائمته لكأس إفريقيا";
const DEAF_B = "أعلنت اللجنة البارالمبية قائمة المنتخب الوطني لكرة القدم للصم استعداداً للتوجه إلى أديس أبابا وخوض منافسات كأس أمم إفريقيا. وتأتي هذه الخطوة في إطار مساعي الفريق لحصد اللقب القاري وتشريف الرياضة البارالمبية في البطولة المرتقبة.";
const DEAF_ITEM = {
  title: "Senegal deaf football team announces 23-player squad for Deaf AFCON in Addis Ababa",
  description: "The Association des Sports des Sourds du Sénégal published a 23-player list for the inaugural Deaf African Cup of Nations in Addis Ababa from 30 November to 13 December 2026.",
  sourceName: "Record Senegal",
};
const BREAK_BODY = "أعلن نادي ليفربول تعيين مدرب جديد للفريق الأول استعدادا للموسم المقبل، وأكدت إدارة النادي أن القرار جاء بعد دراسة شاملة للمرشحين.";
const BREAK_ITEM = {
  title: "Liverpool appoint new head coach",
  description: "Liverpool have appointed a new head coach ahead of next season.",
  sourceName: "BBC",
};
async function runPost({ page, picked, llmText, breaking = false }) {
  const kv = kvMock();
  const env = { KAHWA_STATE: kv, GEMINI_API_KEY: "stub-key", PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true" };
  stubCfg = { bundle: { leagues: [] }, bundleY: { leagues: [] }, details: {}, fail: false, llmText, keenResults: [] };
  const recordKey = "kahwa:slot:test:2026-11-26";
  const r = await postPickedItem(env, page, "2026-11-26", { ...picked, hash: "testhash1" }, new Set(), recordKey, { page, slot: 1 }, 1, breaking ? { breakingRewrite: true } : {});
  return { r, claimed: kv.store.has(recordKey) };
}
{
  // 12a: News slot, stale pick (5 h old) + clean draft -> publish-stale, NO claim written.
  const { r, claimed } = await runPost({ page: "news", picked: { ...CLEAN_ITEM, pubDate: new Date(Date.now() - 300 * 60000).toISOString() }, llmText: CLEAN_DRAFT });
  check("12a postPickedItem (slot): stale pick -> publish-stale, no KV claim written (sweep retries fresh)",
    r.ok === false && r.reason === "publish-stale" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 12b: News slot, fresh pick (10 min) + clean draft -> passes the publish check
  // (fails later at the scheduler — no legs configured in the test env — with a claim written).
  const { r, claimed } = await runPost({ page: "news", picked: { ...CLEAN_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: CLEAN_DRAFT });
  check("12b postPickedItem (slot): fresh pick passes the publish check (scheduler fails, claim written)",
    r.ok === false && r.reason !== "publish-stale" && claimed === true,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 12c: News slot, fresh pick, draft failing the writer-meaning bundle
  // (bare المنتخب الوطني for Senegal) -> rejected with that reason: the
  // N/H single-call path now runs checkWriterMeaning (audit B H3).
  const { r } = await runPost({ page: "news", picked: { ...DEAF_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: DEAF_H + "\n\n" + DEAF_B });
  check("12c postPickedItem (slot): writer-meaning defect on News path -> rejected (national-team-country)",
    r.ok === false && r.reason === "national-team-country",
    "got=" + JSON.stringify(r));
}
{
  // 12d: breaking, stale pick (40 min > 30-min breaking limit) -> publish-stale, no claim.
  const { r, claimed } = await runPost({ page: "sports", picked: { ...BREAK_ITEM, pubDate: new Date(Date.now() - 40 * 60000).toISOString() }, llmText: BREAK_BODY, breaking: true });
  check("12d postPickedItem (breaking): 40-min-old breaking pick -> publish-stale, no KV claim written",
    r.ok === false && r.reason === "publish-stale" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 12e: breaking, fresh pick (10 min) -> passes the publish check (scheduler fails, claim written).
  const { r, claimed } = await runPost({ page: "sports", picked: { ...BREAK_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: BREAK_BODY, breaking: true });
  check("12e postPickedItem (breaking): fresh breaking pick passes the publish check (scheduler fails, claim written)",
    r.ok === false && r.reason !== "publish-stale" && claimed === true,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
restoreAll();

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
