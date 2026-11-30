  // alias draft whose known key is in the registry -> must be rejected.
  geminiDrafts = [FILLER_DRAFT, ALIAS_DRAFT]; geminiCalls = 0;
  const r = await slotLadder(baseEnv(registryKv("sports", [MATCH_KEY])), "sports", "2026-11-27", { ...LIV_MUN }, new Set(), {}, 1);
  check("F-18 ladder repair: known-key dup in repaired text is rejected", r.ok === false, JSON.stringify(r));
  check("F-18 ladder repair: repair leg was actually used", geminiCalls >= 2, `calls=${geminiCalls}`);
}
{
  geminiDrafts = [FILLER_DRAFT, ALIAS_DRAFT]; geminiCalls = 0;
  const r = await slotLadder(baseEnv(registryKv("sports", [])), "sports", "2026-11-27", { ...LIV_MUN }, new Set(), {}, 1);
  check("F-18 ladder repair control: clean match still posts after repair", r.ok === true, JSON.stringify(r));
}

// ---------- (5) F-18: News/Haya single-call path ----------
{
  geminiDrafts = [ALIAS_DRAFT]; geminiCalls = 0;
  const r = await postPickedItem(baseEnv(registryKv("news", [MATCH_KEY])), "news", "2026-11-27", { ...LIV_MUN }, new Set(), "slot:news:test", {}, 1, {});
  check("F-18 postPickedItem (news): known-key dup returns match-dup", r.ok === false && r.reason === "match-dup", JSON.stringify(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
