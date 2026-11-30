  const env = { KAHWA_STATE: kv, GEMINI_API_KEY: "stub-key", PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true" };
  stubCfg = { bundle: { leagues: [] }, bundleY: { leagues: [] }, llmText };
  const recordKey = "kahwa:slot:test:2026-11-26";
  const r = await postPickedItem(env, page, "2026-11-26", { ...picked, hash: "testhash-f4f8" }, new Set(), recordKey, { page, slot: 1 }, 1, {});
  return { r, claimed: kv.store.has(recordKey) };
}
installStub();
{
  // 5a: News slot, F8 thigh draft -> fact check, no KV claim.
  const { r, claimed } = await runPost({ page: "news", picked: { ...F8_SRC, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F8_H + "\n\n" + F8_B });
  check("5a postPickedItem (News): thigh draft -> fact check, no KV claim",
    r.ok === false && r.reason === "fact check" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 5b: News slot, F4 draft with a CORRECT minute but reversed causality ->
  // the fact check passes (14 is grounded) and the meaning gate refuses it.
  const b = "أنهى الحكم مباراة زاخو وكربلاء في الدوري العراقي في الدقيقة 14 يوم الجمعة في افتتاح الجولة 15، لأن كربلاء تقلص إلى 7 لاعبين فقط نتيجة الإصابات.";
  // NOTE: the headline must carry the FIXED minute (14) — with F4_H's
  // "بعد 15 دقيقة" the fact check rightly refuses it first (minute:15)
  // and the meaning gate never runs.
  const { r, claimed } = await runPost({ page: "news", picked: { ...F4_SRC, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F4_GOOD_H + "\n\n" + b });
  check("5b postPickedItem (News): reversed-causality draft (minute fixed) -> causal-reversed, no KV claim",
    r.ok === false && r.reason === "causal-reversed" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 5c: control — correct F4 draft passes the publish check (scheduler fails, claim written).
  const { r, claimed } = await runPost({ page: "news", picked: { ...F4_SRC, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F4_GOOD_H + "\n\n" + F4_GOOD_B });
  check("5c postPickedItem (News): correct F4 draft -> passes publish check (scheduler fails, claim written)",
    r.ok === false && r.reason !== "fact check" && r.reason !== "causal-reversed" && claimed === true,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 5d: control — correct F8 draft passes the publish check (scheduler fails, claim written).
  const { r, claimed } = await runPost({ page: "news", picked: { ...F8_SRC, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F8_GOOD_H + "\n\n" + F8_GOOD_B });
  check("5d postPickedItem (News): correct F8 draft -> passes publish check (scheduler fails, claim written)",
    r.ok === false && r.reason !== "fact check" && claimed === true,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
