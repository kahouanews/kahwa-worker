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
