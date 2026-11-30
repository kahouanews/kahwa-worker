  // No day+month in the draft ("حتى عام 2031" is a year, exempt from the fact check).
  const GOOD = "براهيم دياز يمدد عقده مع ريال مدريد حتى 2031\n\nمدد نادي ريال مدريد عقد لاعبه براهيم دياز حتى عام 2031، وفقاً لإعلان رسمي من النادي.";
  const { r, claimed } = await runPost({ page: "news", picked: { ...BRAHIM_SRC, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: GOOD });
  check("5b postPickedItem (News): Brahim-named renewal -> passes publish check (scheduler fails, claim written)",
    r.ok === false && r.reason !== "renewal-nameless" && claimed === true,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
