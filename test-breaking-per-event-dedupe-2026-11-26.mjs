// test-breaking-per-event-dedupe-2026-11-26.mjs — breaking-robot
// per-event dedupe, D13 (2026-11-26).
//
// Gap (MEMORY.md: "per-event dedupe still pending"): the breaking pick
// already had title-similarity dedupe (2026-11-20, tokenOverlap >= 0.7
// over brk:events:sports:<date>), but three holes remained:
//   (1) it never read the 72 h match registry (kahwa:matches:sports)
//       the slot pick reads — a result re-posted in a second wording,
//       Arabic after English or vice versa, slipped through because
//       title overlap across scripts is 0 (proven below: Leeds–Chelsea
//       4-1 yields ONE match key in both languages, overlap 0);
//   (2) the events set was same-day only — a story posted at 23:5x
//       re-posted after midnight while still within its 30-min age;
//   (3) two ticks inside the ~15 s LLM/post window could pick the
//       same event before either recorded it (no claim marker).
// Fix: pick-time match-registry check (same semantics as the slot
// pick), today+yesterday events window, and a 5-min claim marker in
// the events list (no new key/binding). No worker execution here:
// pure helpers + a fake in-memory KV env only. The worker itself is
// never run (no fetch, no post).
// Run: node test-breaking-per-event-dedupe-2026-11-26.mjs
import {
  extractMatchKey, tokenOverlap, eventMatchesTitle,
  readBreakingEvents, readBreakingEventsWindow,
  recordBreakingEvent, claimBreakingEvent, prevAlgiersDate,
  loadPostedMatches,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function fakeEnv() {
  const store = new Map();
  return {
    store,
    KAHWA_STATE: {
      get: async (k) => (store.has(k) ? store.get(k) : null),
      put: async (k, v) => { store.set(k, v); },
    },
  };
}
function failingEnv() {
  return {
    KAHWA_STATE: {
      get: async () => { throw new Error("kv down"); },
      put: async () => { throw new Error("kv down"); },
    },
  };
}
const NOW = Date.now(); // relative: loadPostedMatches prunes registry
// entries older than the 72 h window (KV_TTL_MATCH_S), so a frozen
// 26 Nov seed expired on 29 Nov. Seeding at the real clock keeps the
// seed inside the window on any run; every other timestamp in this
// file is already derived from NOW.

// ---------- fixtures: the LIVE duplicate shape ----------
// Leeds 4-1 Chelsea, 21 Nov (same pair as test-match-dup-2026-11-23
// Pair B): one event, two languages, two outlets' wordings.
const AR_TITLE = "ليدز يهزم تشيلسي 4-1 في الدوري الإنجليزي";
const EN_TITLE = "Leeds United 4-1 Chelsea: Farke's side stun the Blues at Elland Road";
const EN_TITLE_2 = "Chelsea 1-4 Leeds United: Okafor double sinks the hosts";
const TRANSFER_AR = "رسمي: ريال مدريد يعلن التعاقد مع مبابي حتى 2029";
const TRANSFER_EN = "Real Madrid announce signing of Mbappe until 2029";

// ---------- (1) the match layer catches what the title layer misses ----------
const arKey = extractMatchKey(AR_TITLE, "ar");
const enKey = extractMatchKey(EN_TITLE, "en");
const enKey2 = extractMatchKey(EN_TITLE_2, "en");
check("AR + EN wordings of Leeds–Chelsea yield the same match key", arKey !== null && arKey === enKey && enKey === enKey2, JSON.stringify([arKey, enKey, enKey2]));
check("match key is the Leeds+Chelsea pair", arKey === "تشيلسي|ليدس يونايتد", JSON.stringify(arKey));
check("title overlap AR vs EN is 0 (old dedupe missed this dup)", tokenOverlap(AR_TITLE, EN_TITLE) === 0, String(tokenOverlap(AR_TITLE, EN_TITLE)));
check("title overlap EN vs EN-rewording is below 0.7 (old dedupe missed it too)", tokenOverlap(EN_TITLE, EN_TITLE_2) < 0.7, String(tokenOverlap(EN_TITLE, EN_TITLE_2)));
// Registry predicate, as pickBreakingItem runs it:
{
  const env = fakeEnv();
  env.store.set("kahwa:matches:sports", JSON.stringify([{ m: arKey, ts: NOW }]));
  const posted = await loadPostedMatches(env, "sports");
  const keys = new Set(posted.entries.map((e) => e.m));
  check("seeded registry contains the EN title's key (pick would skip it)", keys.has(enKey));
  check("seeded registry contains the EN-rewording's key too", keys.has(enKey2));
}
// 72 h registry, not forever: a 4-day-old pair is pruned.
{
  const env = fakeEnv();
  env.store.set("kahwa:matches:sports", JSON.stringify([{ m: arKey, ts: NOW - 4 * 24 * 3600 * 1000 }]));
  const posted = await loadPostedMatches(env, "sports");
  check("4-day-old pair is pruned from the registry (72 h window)", posted.entries.length === 0, JSON.stringify(posted.entries));
}
// Non-match stories yield no key and pass through untouched.
check("transfer story (AR) yields no match key", extractMatchKey(TRANSFER_AR, "ar") === null, JSON.stringify(extractMatchKey(TRANSFER_AR, "ar")));
check("transfer story (EN) yields no match key", extractMatchKey(TRANSFER_EN, "en") === null, JSON.stringify(extractMatchKey(TRANSFER_EN, "en")));

// ---------- (2) title layer: contract locked (threshold stays 0.7) ----------
check("near-identical rewording overlaps >= 0.7 (still caught)",
  eventMatchesTitle("ريال مدريد يفوز على برشلونة بهدفين لهدف", [{ title: "ريال مدريد يفوز على برشلونة 2-1" }], NOW));
check("transfer rewording overlaps 0.6 < 0.7 (known residual: title layer misses it, match layer cannot help — non-match)",
  !eventMatchesTitle("ريال مدريد يعلن التعاقد مع مبابي", [{ title: "رسمي: مبابي إلى ريال مدريد" }], NOW));
check("distinct stories about the same club do NOT dedupe",
  !eventMatchesTitle("ريال مدريد يستعد لمواجهة برشلونة في الكلاسيكو", [{ title: "ريال مدريد يعلن التعاقد مع مبابي" }], NOW));

// ---------- (3) yesterday's window closes the midnight rollover ----------
check("prevAlgiersDate rolls back one day", prevAlgiersDate("2026-11-26") === "2026-11-25", prevAlgiersDate("2026-11-26"));
check("prevAlgiersDate crosses month + year boundaries", prevAlgiersDate("2026-12-01") === "2026-11-30" && prevAlgiersDate("2026-01-01") === "2025-12-31");
{
  const env = fakeEnv();
  env.store.set("brk:events:sports:2026-11-25", JSON.stringify([{ title: "ريال مدريد يفوز على برشلونة 2-1", hash: "abc", at: new Date(NOW - 12 * 3600 * 1000).toISOString() }]));
  const window = await readBreakingEventsWindow(env, "2026-11-26", NOW);
  check("window contains yesterday's event", window.length === 1 && window[0].title.includes("ريال مدريد"), JSON.stringify(window));
  check("yesterday's event still blocks the same title today",
    eventMatchesTitle("ريال مدريد يفوز على برشلونة بهدفين لهدف", window, NOW));
  const todayOnly = await readBreakingEvents(env, "2026-11-26", NOW);
  check("today-only read misses yesterday's event (the old hole)", todayOnly.length === 0);
}

// ---------- (4) claim marker: hold, then record replaces it ----------
{
  const env = fakeEnv();
  const claimed = await claimBreakingEvent(env, "2026-11-26", AR_TITLE, "h1", NOW);
  check("claim write succeeds", claimed === true);
  const afterClaim = await readBreakingEvents(env, "2026-11-26", NOW);
  check("claim blocks the same title within TTL", eventMatchesTitle(AR_TITLE, afterClaim, NOW));
  check("claim entry is marked claimed with a 5-min expiry", afterClaim.length === 1 && afterClaim[0].claimed === true && afterClaim[0].until === NOW + 5 * 60 * 1000, JSON.stringify(afterClaim));
  check("expired claim no longer blocks (10 min later)", !eventMatchesTitle(AR_TITLE, afterClaim, NOW + 10 * 60 * 1000));
  const pruned = await readBreakingEvents(env, "2026-11-26", NOW + 10 * 60 * 1000);
  check("expired claim is pruned on read", pruned.length === 0, JSON.stringify(pruned));
  // Re-claim (fresh window) then post: record replaces the claim.
  await claimBreakingEvent(env, "2026-11-26", AR_TITLE, "h1", NOW);
  const recorded = await recordBreakingEvent(env, "2026-11-26", AR_TITLE, "h1");
  check("record after claim succeeds", recorded === true);
  const afterRecord = await readBreakingEvents(env, "2026-11-26", NOW);
  check("record replaces the claim with one real entry", afterRecord.length === 1 && !afterRecord[0].claimed && afterRecord[0].hash === "h1", JSON.stringify(afterRecord));
  check("real record still blocks after the claim TTL passes", eventMatchesTitle(AR_TITLE, afterRecord, NOW + 60 * 60 * 1000));
  // Recording the same event again adds no duplicate entry.
  await recordBreakingEvent(env, "2026-11-26", "ليدز يهزم تشيلسي 4-1 في الدوري الإنجليزي", "h2");
  const afterDup = await readBreakingEvents(env, "2026-11-26", NOW);
  check("re-recording the same event adds no duplicate entry", afterDup.length === 1, JSON.stringify(afterDup));
}

// ---------- (5) fail behaviour: KV down is surfaced, never silent ----------
{
  const env = failingEnv();
  check("claim returns false when the KV put fails", (await claimBreakingEvent(env, "2026-11-26", AR_TITLE, "h1", NOW)) === false);
  check("record returns false when the KV put fails", (await recordBreakingEvent(env, "2026-11-26", AR_TITLE, "h1")) === false);
  check("events read returns [] when KV is down (checks see empty)", (await readBreakingEvents(env, "2026-11-26", NOW)).length === 0);
  const window = await readBreakingEventsWindow(env, "2026-11-26", NOW);
  check("window read returns [] when KV is down", window.length === 0);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
