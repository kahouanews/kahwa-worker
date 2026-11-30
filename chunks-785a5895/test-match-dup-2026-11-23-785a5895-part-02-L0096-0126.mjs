const fakeEnv = { KAHWA_STATE: { get: async (k) => (k in store ? store[k] : null), put: async (k, v) => { store[k] = v; } } };
const now = Date.now();
const r0 = await loadPostedMatches(fakeEnv, "sports");
check("Registry starts empty", Array.isArray(r0) && r0.length === 0);
await savePostedMatches(fakeEnv, "sports", [{ m: b1, ts: now }]);
const r1 = await loadPostedMatches(fakeEnv, "sports");
check("Saved pair loads back", r1.length === 1 && r1[0].m === b1, JSON.stringify(r1));
await savePostedMatches(fakeEnv, "sports", [{ m: b1, ts: now }, { m: c1, ts: now }, { m: "old|pair", ts: now - 73 * 3600 * 1000 }]);
const r2 = await loadPostedMatches(fakeEnv, "sports");
check("Both pairs load back", r2.length === 2 && r2.some((e) => e.m === b1) && r2.some((e) => e.m === c1), JSON.stringify(r2));
check("Entry older than 72 h is pruned on load (raw KV write, bypassing save)",
  await (async () => { store["kahwa:matches:sports"] = JSON.stringify([{ m: "old|pair", ts: now - 73 * 3600 * 1000 }, { m: b1, ts: now }]); return (await loadPostedMatches(fakeEnv, "sports")).length === 1; })());
check("Entry inside 72 h survives (71 h old)",
  await (async () => { await savePostedMatches(fakeEnv, "sports", [{ m: "fresh|pair", ts: now - 71 * 3600 * 1000 }]); return (await loadPostedMatches(fakeEnv, "sports")).some((e) => e.m === "fresh|pair"); })());
check("Registry key is per page (sports vs haya isolated)",
  await (async () => { await savePostedMatches(fakeEnv, "haya", [{ m: b1, ts: now }]); return (await loadPostedMatches(fakeEnv, "sports")).length === 1 && (await loadPostedMatches(fakeEnv, "haya")).length === 1; })());
check("Corrupt registry JSON fails open (empty, no throw)",
  await (async () => { store["kahwa:matches:sports"] = "{not json"; return (await loadPostedMatches(fakeEnv, "sports")).length === 0; })());

// ---------- (7) extractMatchTeams shape (raw extractor: no story gate —
// the gate lives in extractMatchKey; a transfer story names two teams
// here, and only extractMatchKey returns null for it) ----------
check("extractMatchTeams returns a sorted 2-team array or null",
  JSON.stringify(extractMatchTeams("Leeds United 4-1 Chelsea", "en")) === JSON.stringify(["تشيلسي", "ليدس يونايتد"].sort())
  && extractMatchTeams("Arsenal want Chelsea's star", "en") !== null
  && extractMatchKey("Arsenal want Chelsea's star", "en") === null
  && extractMatchTeams("Just one team: Liverpool win", "en") === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
