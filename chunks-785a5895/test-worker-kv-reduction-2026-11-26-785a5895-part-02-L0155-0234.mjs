  const r = await runSlot(env, "haya", 9, "cron", "2026-11-26");
  check("b empty slot: returns no fresh clean item", r.ok === false && r.reason === "no fresh clean item", JSON.stringify(r));
  check("b empty slot: zero puts (no `empty` record)", putKeys(env.KAHWA_STATE).length === 0,
    JSON.stringify(putKeys(env.KAHWA_STATE)));
}

// ---------- (c) successful slot: exactly claim + seen + done (3 puts) ----------
{
  stubCfg = { feeds: "haya", llm: "slot", graph: "ok" };
  const env = makeEnv();
  const r = await runSlot(env, "haya", 9, "cron", "2026-11-26");
  check("c slot success: posted", r.ok === true && r.reason === "posted", JSON.stringify(r));
  const keys = putKeys(env.KAHWA_STATE);
  // SHARED STORY-EVENT DEDUPE (fix 2026-11-26): +1 put for the
  // story-event record (after seen.add, before the seen KV write).
  // Total 4 puts. Budget: 12 slots/day/page -> +12 puts/day/page.
  check("c slot success: exactly 4 puts (claim + story-record + seen + done)",
    keys.length === 4 && keys[0] === "slot:haya:2026-11-26:9" && keys[1] === "story:events:haya:2026-11-26" && keys[2] === "kahwa:seen:2026-11-26" && keys[3] === "slot:haya:2026-11-26:9",
    JSON.stringify(keys));
  check("c slot success: slot record goes claimed -> done",
    JSON.stringify(putStatuses(env.KAHWA_STATE, "slot:haya:2026-11-26:9")) === JSON.stringify(["claimed", "done"]),
    JSON.stringify(putStatuses(env.KAHWA_STATE, "slot:haya:2026-11-26:9")));
  check("c slot success: re-run dedups to 0 further puts", await (async () => {
    const before = env.KAHWA_STATE.puts.length;
    const r2 = await runSlot(env, "haya", 9, "cron", "2026-11-26");
    return r2.ok === true && r2.reason === "already done" && env.KAHWA_STATE.puts.length === before;
  })(), JSON.stringify(putKeys(env.KAHWA_STATE)));
}

// ---------- (d) breaking post: all 5 puts ----------
{
  stubCfg = { feeds: "breaking", llm: "breaking", graph: "ok" };
  const env = makeEnv();
  const req = new Request("https://worker/breaking-check?t=adminkey", { method: "GET" });
  const res = await worker.fetch(req, env, {});
  const body = await res.json();
  check("d breaking: posted", res.status === 200 && body.ok === true && body.posted === true, JSON.stringify(body));
  const keys = putKeys(env.KAHWA_STATE);
  const recKey = keys.find((k) => k.startsWith("brk:sports:"));
  const laneKey = keys.find((k) => /^brk:(count:sports:2026-11-26:b\d|flex:sports:2026-11-26|major:sports:2026-11-26)$/.test(k));
  // SHARED STORY-EVENT DEDUPE (fix 2026-11-26): a breaking post now
  // writes 8 puts, not 5 (the 5-count was already stale on main —
  // the claim + record each wrote brk:events, i.e. 6). The 8 are:
  // claim legacy + claim shared + record-key claim + story record
  // (postPickedItem) + seen + record-key done + lane counter +
  // record legacy. recordBreakingEvent's shared mirror is a no-op
  // here (postPickedItem already recorded it — deduped, no 9th put).
  // Budget: breaking posts stay <= 13/day -> +26 puts/day worst case.
  check("d breaking: exactly 8 puts", keys.length === 8, JSON.stringify(keys));
  check("d breaking: shared story key written (claim + record)", keys.filter((k) => k === "story:events:sports:2026-11-26").length === 2, JSON.stringify(keys));
  check("d breaking: record key written claim -> done",
    !!recKey && JSON.stringify(putStatuses(env.KAHWA_STATE, recKey)) === JSON.stringify(["claimed", "done"]),
    JSON.stringify(keys));
  check("d breaking: seen list written once", keys.filter((k) => k === "kahwa:seen:2026-11-26").length === 1, JSON.stringify(keys));
  check("d breaking: lane counter written", !!laneKey, JSON.stringify(keys));
  check("d breaking: events list written", keys.includes("brk:events:sports:2026-11-26"), JSON.stringify(keys));
}

// ---------- (e) failed slot: claim + failed (record puts) ----------
{
  stubCfg = { feeds: "haya", llm: "slot", graph: "fail" };
  const env = makeEnv();
  const r = await runSlot(env, "haya", 9, "cron", "2026-11-26");
  check("e failed slot: returns facebook error", r.ok === false && String(r.reason || "").startsWith("facebook error"), JSON.stringify(r));
  const keys = putKeys(env.KAHWA_STATE);
  const slotKeys = keys.filter((k) => k === "slot:haya:2026-11-26:9");
  check("e failed slot: slot record goes claimed -> failed (2 record puts)",
    slotKeys.length === 2 && JSON.stringify(putStatuses(env.KAHWA_STATE, "slot:haya:2026-11-26:9")) === JSON.stringify(["claimed", "failed"]),
    JSON.stringify(keys));
  // The kahwa:sched-breakers save is pre-existing behaviour (one
  // failed leg marks its breaker dirty) — unrelated to R1/R2 and
  // untouched by this PR; it is the only other put here.
  check("e failed slot: only other put is the pre-existing sched-breaker save",
    keys.length === 3 && keys.includes("kahwa:sched-breakers"), JSON.stringify(keys));
}
restoreFetch();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
