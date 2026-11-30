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
