  // 7b: News slot, F3 draft -> event-date, no KV claim.
  const { r, claimed } = await runPost({ page: "news", picked: { ...F3_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F3_H + "\n\n" + F3_B });
  check("7b postPickedItem (News): F3 draft -> event-date, no KV claim",
    r.ok === false && r.reason === "event-date" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 7c: News slot, F2 draft -> transfer-window, no KV claim.
  const { r, claimed } = await runPost({ page: "news", picked: { ...F2_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F2_H + "\n\n" + F2_B });
  check("7c postPickedItem (News): F2 draft -> transfer-window, no KV claim",
    r.ok === false && r.reason === "transfer-window" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 7d: control — corrected F1 draft passes publish check (claim written).
  // The FotMob stub must carry the match finished (the News path runs
  // the live gate after the meaning gates; an empty bundle fails the
  // claim closed as fixture-pairing — see 3c).
  const bundle = { leagues: [{ name: "Premier League", matches: [{ id: 6106500, home: { name: "Liverpool", score: 0 }, away: { name: "Manchester City", score: 3 }, status: { finished: true, started: true } }] }] };
  const { r, claimed } = await runPost({ page: "news", picked: { ...F1_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F1_H + "\n\n" + F1_GOOD_B, bundle });
  check("7d postPickedItem (News): corrected F1 draft passes publish check (claim written)",
    r.ok === false && r.reason !== "result-direction" && r.reason !== "event-date" && r.reason !== "transfer-window" && claimed === true,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
globalThis.fetch = realFetch;

// ---------- (8) prompt hardening ----------
check("8a LLM_SLOT_PROMPT forbids crediting a loss to the winner",
  LLM_SLOT_PROMPT.includes("الفائز والخاسر كما في الخبر تماماً"));
check("8b LLM_SLOT_PROMPT keeps recalled matches in their own month",
  LLM_SLOT_PROMPT.includes("في أكتوبر الماضي"));
check("8c LLM_SLOT_PROMPT keeps transfers in the source window",
  LLM_SLOT_PROMPT.includes("صيف 2027"));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
