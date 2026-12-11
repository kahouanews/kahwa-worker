// test-worker-kv-reduction-2026-11-26.mjs — KV-write reduction PR
// (R1: drop unread burst: record writes; R2: drop the `empty` record
// write). Proves the put counts per path by intercepting
// env.KAHWA_STATE.put and recording every key (+ value snapshot).
//
// Harness (same pattern as test-writer-fix-2026-11-26.mjs): the
// worker's own exports (runSlot, postPickedItem) + its default-export
// fetch router (POST /burst, GET /breaking-check — runBurst /
// runBreaking are NOT exported, so the routes drive them), a fake
// in-memory KV, and a stubbed global fetch serving canned RSS feeds,
// a canned Gemini reply, and a canned Graph API. FotMob is
// unreachable from this VM, so every FotMob call throws (fail-open,
// same pattern as the writer test).
// Run: node test-worker-kv-reduction-2026-11-26.mjs
import worker, { runSlot, postPickedItem } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- fake KV (records every put) ----------
function makeKV() {
  const store = new Map();
  const puts = []; // [{key, value}]
  return {
    store, puts,
    async get(key, type) {
      const v = store.has(key) ? store.get(key) : null;
      if (v === null) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(key, value) { store.set(key, String(value)); puts.push({ key, value: String(value) }); },
  };
}
const putKeys = (kv) => kv.puts.map((p) => p.key);
const putStatuses = (kv, key) => kv.puts.filter((p) => p.key === key).map((p) => { try { return JSON.parse(p.value).status; } catch { return p.value; } });

// ---------- env ----------
function makeEnv() {
  return {
    KAHWA_STATE: makeKV(),
    PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true",
    HAYA_POST_ENABLED: "true", NEWS_POST_ENABLED: "true",
    SPORTS_POST_ENABLED: "true", // Sports gate 2026-12-01 is fail-closed:
    // an env that models "publishing on" must declare the flag, like HAYA/NEWS.
    BREAKING_ENABLED: "true",
    GEMINI_API_KEY: "test-key",
    FB_PAGE_ID_TECH: "1001", FB_PAGE_TOKEN_TECH: "tok-tech",
    FB_PAGE_ID_SPORTS: "1002", FB_PAGE_TOKEN_SPORTS: "tok-sports",
    WORKER_ADMIN_KEY: "adminkey", KAHWA_GLUE_TRIGGER_KEY: "gluekey",
  };
}

// ---------- canned feeds ----------
// pubDate: 10 min ago (slot max age 240 min, breaking max age 30 min).
const pubDate = () => new Date(Date.now() - 10 * 60000).toUTCString();
const rss = (items) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>t</title>${
  items.map((it) => `<item><title>${it.t}</title><link>https://example.test/${it.id}</link><guid>guid-${it.id}</guid><description>${it.d}</description><pubDate>${pubDate()}</pubDate></item>`).join("")
}</channel></rss>`;
const HAYA_ITEMS = [
  { id: "haya1", t: "شركة سامسونغ تعلن عن هاتف جديد ببطارية 5000 مللي أمبير",
    d: "أعلنت شركة سامسونغ عن هاتف ذكي جديد يتميز ببطارية 5000 مللي أمبير وشاشة كبيرة وكاميرا متطورة، وسيتوفر الهاتف في الأسواق خلال الفترة المقبلة." },
  { id: "haya2", t: "شركة شاومي تعلن عن ساعة ذكية جديدة ببطارية 5000 مللي أمبير",
    d: "أعلنت شركة شاومي عن ساعة ذكية جديدة تتميز ببطارية 5000 مللي أمبير وشاشة لمس كبيرة وخصائص صحية متطورة، وستتوفر الساعة في الأسواق خلال الفترة المقبلة." },
];
const BREAKING_ITEMS = [
  { id: "brk1", t: "رسمي: الفيفا يعلن قائمة المنتخب لكأس العالم",
    d: "أعلن الاتحاد الدولي لكرة القدم رسميا قائمة المنتخب المشارك في كأس العالم، وتضم القائمة أسماء اللاعبين الذين سيخوضون البطولة المقبلة." },
];
// Slot draft: headline, blank line, body. Pure Arabic, no numbers /
// dates (checkSlotFacts: every number/date in the draft must be in
// the source), body >= 40 chars.
const SLOT_LLM_TEXT = "سامسونغ تعلن عن هاتف جديد ببطارية قوية\n\nأعلنت شركة سامسونغ عن هاتف جديد يتميز ببطارية تدوم طويلا وتصميم حديث وكاميرا متطورة، وقالت الشركة إن الهاتف سيتوفر في الأسواق خلال الفترة المقبلة بمواصفات تناسب المستخدمين.";
// Breaking rewrite: must read as a rewrite of the source (Jaccard
// < 0.45, no 8-word run), no scorer claims (else FotMob crosscheck),
// no technical terms ungrounded in the item — and no "المشاركة"
// (it contains the substring "شارك", which the LLM draft filter
// rejects as engagement bait).
const BREAKING_LLM_TEXT = "أعلن الاتحاد الدولي رسميا عن القائمة النهائية للمنتخبات التي ستلعب في البطولة العالمية المقبلة، وتضم القائمة نخبة من اللاعبين بعد أشهر طويلة من التحضيرات، ويستعد الفريق لخوض المنافسة المقبلة بكل قوة.";

// ---------- fetch stub ----------
const realFetch = globalThis.fetch;
let stubCfg = { feeds: "haya", llm: "slot", graph: "ok" };
function installStub() {
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com")) {
      const text = stubCfg.llm === "breaking" ? BREAKING_LLM_TEXT : SLOT_LLM_TEXT;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("graph.facebook.com")) {
      if (u.includes("/feed") && (opts.method || "GET") === "POST") {
        if (stubCfg.graph === "fail") return new Response(JSON.stringify({ error: { code: 500, message: "boom" } }), { status: 500, headers: { "Content-Type": "application/json" } });
        return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("fotmob")) throw new Error("stub: fotmob unreachable");
    if (u.includes("aitnews.com") || u.includes("news.google.com")) {
      const items = stubCfg.feeds === "breaking" ? BREAKING_ITEMS : stubCfg.feeds === "empty" ? [] : HAYA_ITEMS;
      return new Response(rss(items), { status: 200, headers: { "Content-Type": "application/rss+xml" } });
    }
    return new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } });
  };
}
function restoreFetch() { globalThis.fetch = realFetch; }

// ---------- (a) burst: ONLY seen + counter puts, zero burst: puts ----------
installStub();
{
  stubCfg = { feeds: "haya", llm: "slot", graph: "ok" };
  const env = makeEnv();
  const pending = [];
  const ctx = { waitUntil(p) { pending.push(p); } };
  const req = new Request("https://worker/burst", { method: "POST",
    headers: { Authorization: "Bearer gluekey", "Content-Type": "application/json" },
    body: JSON.stringify({ page: "haya", date: "2026-11-26", count: 2 }) });
  const res = await worker.fetch(req, env, ctx);
  const body = await res.json();
  await Promise.all(pending);
  const keys = putKeys(env.KAHWA_STATE);
  check("a burst: POST /burst starts (planned 2)", res.status === 200 && body.status === "burst-started" && body.planned === 2, JSON.stringify(body));
  // SHARED STORY-EVENT DEDUPE (fix 2026-11-26): each posted
  // non-match story also records one put to story:events:<page>:<date>
  // (2 posts -> 2 story puts, before the batched seen write). Total
  // 4 puts. Budget: burst is at most 2 posts/call, so +2 puts/call
  // worst case — inside the 1,000/day KV write budget.
  // W3-F07-TOKENFREE (4 Dec 2026): +1 backstop dispatch-evidence
  // record per successful dispatch (backstop:<page>:<date>:<key>),
  // written inside publishViaScheduler before the story-event
  // record — 2 posts -> 2 backstop puts, total 6 puts.
  // P7-14c (Q-065-14c, 8 Dec 2026): +1 publish-idempotency record
  // per successful post (pubidem:<page>:<slot>:<storyHash>), written
  // inside publishViaScheduler after the post succeeds, before the
  // story-event record — 2 posts -> 2 idem puts, total 8 puts.
  // Q-062 (10 Dec 2026): +2 intent-record puts per post (W-1
  // `intended` write before the walk + W-2 `queued` upgrade in the
  // success block), key kahwa:intent:<page>:<date>:<slot> — 2 posts
  // -> 4 intent puts, total 12 puts, 10 non-idempotency. Same pattern
  // as the P7-14c update (Q-071 G1 PR #403): the pinned spine grows
  // by the new record, the idempotency records stay pinned by
  // burst-slot name.
  // The assertions below pin the pre-idempotency spine exactly and
  // the idempotency records by burst-slot name, with the total as a
  // floor (>=) so the next legitimate +1 record does not re-break
  // the test the way the backstop and idempotency puts did.
  const nonIdem = keys.filter((k) => !k.startsWith("pubidem:") && k !== "haya:bank"); // +1 bank put/pick (supply core, change-detected)
  const idem = keys.filter((k) => k.startsWith("pubidem:"));
  const idem1 = keys.find((k) => k.startsWith("pubidem:haya:burst:haya:2026-11-26:1:"));
  const idem2 = keys.find((k) => k.startsWith("pubidem:haya:burst:haya:2026-11-26:2:"));
  const storyIdx1 = keys.indexOf("story:events:haya:2026-11-26");
  const storyIdx2 = keys.lastIndexOf("story:events:haya:2026-11-26");
  check("a burst: writes seen + counter + 2 story records + 2 backstop records + 4 intent puts (10 non-idempotency puts)",
    keys.length >= 10 && nonIdem.length === 10 && nonIdem[0] === "kahwa:intent:haya:2026-11-26:1"
    && nonIdem[1].startsWith("backstop:haya:2026-11-26:") && nonIdem[2] === "kahwa:intent:haya:2026-11-26:1"
    && nonIdem[3] === "story:events:haya:2026-11-26" && nonIdem[4] === "kahwa:intent:haya:2026-11-26:2"
    && nonIdem[5].startsWith("backstop:haya:2026-11-26:") && nonIdem[6] === "kahwa:intent:haya:2026-11-26:2"
    && nonIdem[7] === "story:events:haya:2026-11-26"
    && nonIdem[8] === "kahwa:seen:2026-11-26" && nonIdem[9] === "kahwa:count:haya:2026-11-26",
    JSON.stringify(keys));
  check("a burst: one publish-idempotency record per post, named by burst slot (P7-14c)",
    idem.length === 2 && !!idem1 && !!idem2
    && keys.indexOf(idem1) > keys.indexOf(nonIdem[1]) && keys.indexOf(idem1) < storyIdx1
    && keys.indexOf(idem2) > keys.indexOf(nonIdem[5]) && keys.indexOf(idem2) < storyIdx2,
    JSON.stringify(keys));
  check("a burst: zero puts to any burst: key", keys.filter((k) => k.startsWith("burst:")).length === 0, JSON.stringify(keys));
  check("a burst: counter counts both posts", env.KAHWA_STATE.store.get("kahwa:count:haya:2026-11-26") === "2",
    String(env.KAHWA_STATE.store.get("kahwa:count:haya:2026-11-26")));
  check("a burst: seen list holds both hashes", (() => { try { return JSON.parse(env.KAHWA_STATE.store.get("kahwa:seen:2026-11-26") || "[]").length === 2; } catch { return false; } })(),
    String(env.KAHWA_STATE.store.get("kahwa:seen:2026-11-26")));
}

// ---------- (a2) burst failure paths write no burst: record either ----------
// postPickedItem directly with a burst key: a dry-run burst post must
// write zero puts (dry-run-done record skipped for burst: keys).
{
  stubCfg = { feeds: "haya", llm: "slot", graph: "ok" };
  const env = makeEnv();
  env.PUBLISHING_ENABLED = "false"; // dry-run branch
  const picked = { hash: "h1", title: "t", description: "أعلنت شركة سامسونغ عن هاتف جديد ببطارية 5000 مللي أمبير.", sourceName: "AIT" };
  const r = await postPickedItem(env, "haya", "2026-11-26", picked, new Set(), "burst:haya:2026-11-26:1",
    { page: "haya", date: "2026-11-26", slot: "burst" }, 1, { batchSeen: true, extraMatches: new Set() });
  check("a2 burst dry-run: returns dry-run", r.ok === true && r.reason === "dry-run", JSON.stringify(r));
  check("a2 burst dry-run: zero puts (dry-run-done record skipped)", putKeys(env.KAHWA_STATE).length === 0,
    JSON.stringify(putKeys(env.KAHWA_STATE)));
}

// ---------- (b) empty slot: youcom claim + empty record + streak ----------
// Live runSlot claims the Youcom attempt UP FRONT (budgetClaim,
// key = YOUCOM_DAY_KEY + utcDayKey() = today's UTC date) even when
// the slot finds nothing. Slot-empty observability (11 Dec 2026 Haya
// silence) reverses R2 for this record: an empty slot now also
// writes its `empty` slot record (pick_reason + pick_stats) and the
// per-page consecutive-empty streak — 3 puts total, still far inside
// the KV write budget (empty slots are the exception, not the norm).
{
  stubCfg = { feeds: "empty", llm: "slot", graph: "ok" };
  const env = makeEnv();
  const r = await runSlot(env, "haya", 9, "cron", "2026-11-26");
  check("b empty slot: returns no fresh clean item", r.ok === false && r.reason === "no fresh clean item", JSON.stringify(r));
  const utcToday = new Date().toISOString().slice(0, 10);
  check("b empty slot: bank + youcom-day claim + streak + empty record (4 puts)",
    JSON.stringify(putKeys(env.KAHWA_STATE)) === JSON.stringify(["haya:bank", "kahwa:youcom-day:" + utcToday, "slot_empty_streak:haya", "slot:haya:2026-11-26:9"]),
    JSON.stringify(putKeys(env.KAHWA_STATE)));
  const rec = JSON.parse(env.KAHWA_STATE.store.get("slot:haya:2026-11-26:9") || "null");
  check("b empty slot: record status empty with pick stats",
    rec?.status === "empty" && Array.isArray(rec?.pick_stats?.feeds), JSON.stringify(rec));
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
  // W3-F07-TOKENFREE (4 Dec 2026): +1 backstop dispatch-evidence
  // record (backstop:<page>:<date>:<key>), written inside
  // publishViaScheduler before the story-event record — total 5 puts.
  // P7-14c (Q-065-14c, 8 Dec 2026): +1 publish-idempotency record
  // (pubidem:haya:slot:haya:2026-11-26:9:<storyHash>), written after
  // the post succeeds, before the story-event record — total 6 puts.
  // Q-062 (10 Dec 2026): +2 intent-record puts (W-1 `intended` +
  // W-2 `queued`), key kahwa:intent:haya:2026-11-26:9 — total 8 puts,
  // 7 non-idempotency. Same pattern as P7-14c (Q-071 G1 PR #403).
  // Spine pinned exactly, idempotency record by slot name, total as
  // a floor (>=) — same pattern as section (a).
  const nonIdemC = keys.filter((k) => !k.startsWith("pubidem:") && k !== "haya:bank");
  const idemC = keys.find((k) => k.startsWith("pubidem:haya:slot:haya:2026-11-26:9:"));
  check("c slot success: 7 non-idempotency puts (claim + intent W-1 + backstop + intent W-2 + story-record + seen + done)",
    keys.length >= 7 && nonIdemC.length === 7 && nonIdemC[0] === "slot:haya:2026-11-26:9" && nonIdemC[1] === "kahwa:intent:haya:2026-11-26:9" && nonIdemC[2].startsWith("backstop:haya:2026-11-26:") && nonIdemC[3] === "kahwa:intent:haya:2026-11-26:9" && nonIdemC[4] === "story:events:haya:2026-11-26" && nonIdemC[5] === "kahwa:seen:2026-11-26" && nonIdemC[6] === "slot:haya:2026-11-26:9",
    JSON.stringify(keys));
  check("c slot success: one publish-idempotency record, named by slot (P7-14c)",
    keys.filter((k) => k.startsWith("pubidem:")).length === 1 && !!idemC
    && keys.indexOf(idemC) > keys.indexOf(nonIdemC[2]) && keys.indexOf(idemC) < keys.indexOf(nonIdemC[4]),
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
  // Relative date: runBreaking derives its keys from the REAL current
  // date (algiersDate, worker.js runBreaking) — not from any date
  // parameter — so the breaking keys carry today, never 2026-11-26.
  const algiersToday = new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 10);
  const laneKey = keys.find((k) => new RegExp(`^brk:(count:sports:${algiersToday}:b\\d|flex:sports:${algiersToday}|major:sports:${algiersToday})$`).test(k));
  // SHARED STORY-EVENT DEDUPE (fix 2026-11-26): a breaking post now
  // writes 8 puts, not 5 (the 5-count was already stale on main —
  // the claim + record each wrote brk:events, i.e. 6). The 8 are:
  // claim legacy + claim shared + record-key claim + story record
  // (postPickedItem) + seen + record-key done + lane counter +
  // record legacy. recordBreakingEvent's shared mirror is a no-op
  // here (postPickedItem already recorded it — deduped, no 9th put).
  // Budget: breaking posts stay <= 13/day -> +26 puts/day worst case.
  // W3-F07-TOKENFREE (4 Dec 2026): +1 backstop dispatch-evidence
  // record — total 9 puts.
  // P7-14c (Q-065-14c, 8 Dec 2026): +1 publish-idempotency record
  // (pubidem:sports:<record-key>:<storyHash>), written after the post
  // succeeds, before the story-event record — total 10 puts. The 9
  // non-idempotency puts keep their exact count; the total is a floor
  // (>=) and the idempotency record is pinned by its full name,
  // derived from the record key — no magic hash in the test.
  // Q-062 (10 Dec 2026): +2 intent-record puts (W-1 `intended` +
  // W-2 `queued`), key kahwa:intent:sports:<today>:<record-suffix> —
  // total 12 puts, 11 non-idempotency. Same pattern as P7-14c
  // (Q-071 G1 PR #403).
  const nonIdemD = keys.filter((k) => !k.startsWith("pubidem:"));
  const idemD = keys.find((k) => k.startsWith(`pubidem:sports:brk:sports:${algiersToday}:`));
  const backstopD = keys.find((k) => k.startsWith(`backstop:sports:${algiersToday}:`));
  check("d breaking: 11 non-idempotency puts", keys.length >= 11 && nonIdemD.length === 11, JSON.stringify(keys));
  check("d breaking: intent record written twice (Q-062 W-1 + W-2), named by record key",
    !!recKey && keys.filter((k) => k === `kahwa:intent:sports:${algiersToday}:${recKey.split(":").pop()}`).length === 2, JSON.stringify(keys));
  check("d breaking: one publish-idempotency record, named by record key (P7-14c)",
    keys.filter((k) => k.startsWith("pubidem:")).length === 1 && !!idemD && !!recKey
    && idemD === `pubidem:sports:${recKey}:${recKey.split(":").pop()}`
    && keys.indexOf(idemD) > keys.indexOf(backstopD) && keys.indexOf(idemD) < keys.lastIndexOf(`story:events:sports:${algiersToday}`),
    JSON.stringify(keys));
  check("d breaking: shared story key written (claim + record)", keys.filter((k) => k === `story:events:sports:${algiersToday}`).length === 2, JSON.stringify(keys));
  check("d breaking: record key written claim -> done",
    !!recKey && JSON.stringify(putStatuses(env.KAHWA_STATE, recKey)) === JSON.stringify(["claimed", "done"]),
    JSON.stringify(keys));
  check("d breaking: seen list written once", keys.filter((k) => k === `kahwa:seen:${algiersToday}`).length === 1, JSON.stringify(keys));
  check("d breaking: lane counter written", !!laneKey, JSON.stringify(keys));
  check("d breaking: events list written", keys.includes(`brk:events:sports:${algiersToday}`), JSON.stringify(keys));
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
  // untouched by this PR. Q-062 (10 Dec 2026): the failed slot ALSO
  // carries the W-1 `intended` record (written before the walk, so
  // it exists even though no leg succeeded) — that record is the
  // phantom rule's input, not a leak: `intended` past DISPATCH_GRACE
  // with no successful leg in the slot record permits one re-run.
  // Those two are the only other puts here.
  check("e failed slot: only other puts are the pre-existing sched-breaker save + the Q-062 intended record",
    keys.length === 5 && keys.includes("haya:bank") && keys.includes("kahwa:sched-breakers") && keys.includes("kahwa:intent:haya:2026-11-26:9"), JSON.stringify(keys));
}
// ---------- (f) w75-F01: failed lane-counter put is logged, post still ships ----------
{
  stubCfg = { feeds: "breaking", llm: "breaking", graph: "ok" };
  const env = makeEnv();
  const kv = env.KAHWA_STATE;
  const realPut = kv.put.bind(kv);
  kv.put = async (key, value, opts) => {
    if (/^brk:(count|flex|major):/.test(key)) throw new Error("KV put down (simulated)");
    return realPut(key, value, opts);
  };
  const lines = [];
  const realLog = console.log;
  console.log = (...a) => { lines.push(a.join(" ")); realLog(...a); };
  let body, status;
  try {
    const req = new Request("https://worker/breaking-check?t=adminkey", { method: "GET" });
    const res = await worker.fetch(req, env, {});
    status = res.status; body = await res.json();
  } finally {
    console.log = realLog;
  }
  const logged = lines.filter((l) => l.includes("breaking_lane_count_fail"));
  check("w75-F01 lane put fails: post still ships", status === 200 && body.ok === true && body.posted === true, JSON.stringify(body));
  check("w75-F01 lane put fails: breaking_lane_count_fail logged", logged.length === 1, JSON.stringify(logged));
  check("w75-F01 lane put fails: log names the lane key", logged.length === 1 && /brk:(count|flex|major):/.test(logged[0]), logged[0] || "");
}
restoreFetch();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
