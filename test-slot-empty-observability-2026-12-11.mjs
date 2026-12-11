// test-slot-empty-observability-2026-12-11.mjs — Haya silence 11 Dec 2026:
// slots 1+9 empty (supply dry) left NO slot record, so the failure was
// invisible for 13h+. slot_empty must write an `empty` slot record with
// pickReason + pickStats (per-feed items/freshest-age, rejection counts,
// search legs), count consecutive empty slots per page and alert at >=2,
// and stopped pages must stay record-less. No gate/threshold change.
// Run: node test-slot-empty-observability-2026-12-11.mjs
import { runSlot } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function makeKV() {
  const store = new Map(); const puts = [];
  return { store, puts,
    async get(key, type) { const v = store.has(key) ? store.get(key) : null; if (v === null) return null; return type === "json" ? JSON.parse(v) : v; },
    async put(key, value) { store.set(key, String(value)); puts.push({ key, value: String(value) }); },
    async delete(key) { store.delete(key); } };
}
const makeEnv = (over = {}) => ({
  KAHWA_STATE: makeKV(), PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true",
  HAYA_POST_ENABLED: "true", NEWS_POST_ENABLED: "false", SPORTS_POST_ENABLED: "false",
  FB_PAGE_ID_TECH: "1001", FB_PAGE_TOKEN_TECH: "tok", ...over,
});

// Capture structured logs.
const logs = [];
const realLog = console.log;
console.log = (...a) => { const s = a.join(" "); try { const j = JSON.parse(s); if (j.event) { logs.push(j); return; } } catch {} realLog(...a); };

// Feed stub: mode empty | stale (items 30h old) | fresh
let mode = "empty";
const rss = (items, ageMin) => `<?xml version="1.0"?><rss version="2.0"><channel>${items.map((it) =>
  `<item><title>${it.t}</title><link>https://example.test/${it.id}</link><guid>g-${it.id}</guid><description>${it.d}</description><pubDate>${new Date(Date.now() - ageMin * 60000).toUTCString()}</pubDate></item>`).join("")}</channel></rss>`;
const ITEMS = [{ id: "h1", t: "شركة سامسونغ تعلن عن هاتف جديد ببطارية 5000 مللي أمبير",
  d: "أعلنت شركة سامسونغ عن هاتف ذكي جديد يتميز ببطارية 5000 مللي أمبير وشاشة كبيرة وكاميرا متطورة." }];
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("aitnews.com") || u.includes("news.google.com")) {
    const items = mode === "empty" ? [] : ITEMS;
    return new Response(rss(items, mode === "stale" ? 30 * 60 : 10), { status: 200, headers: { "Content-Type": "application/rss+xml" } });
  }
  return new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } });
};

// (a) empty feeds: record written with stats
{
  mode = "empty"; logs.length = 0;
  const env = makeEnv();
  const r = await runSlot(env, "haya", 1, "cron", "2026-12-11");
  check("a returns no fresh clean item", r.ok === false && r.reason === "no fresh clean item", JSON.stringify(r));
  const rec = JSON.parse(env.KAHWA_STATE.store.get("slot:haya:2026-12-11:1") || "null");
  check("a empty slot record written", rec?.status === "empty", JSON.stringify(rec));
  check("a record carries pickReason", typeof rec?.pick_reason === "string" && rec.pick_reason.length > 0, JSON.stringify(rec));
  check("a record carries per-feed stats", Array.isArray(rec?.pick_stats?.feeds) && rec.pick_stats.feeds.length >= 1
    && rec.pick_stats.feeds.every((f) => typeof f.items === "number"), JSON.stringify(rec?.pick_stats));
  check("a record carries search legs", Array.isArray(rec?.pick_stats?.search) && rec.pick_stats.search.length === 3
    && rec.pick_stats.search.every((s) => typeof s.attempted === "boolean"), JSON.stringify(rec?.pick_stats?.search));
  const ev = logs.find((l) => l.event === "slot_empty");
  check("a slot_empty log carries pickStats", !!ev?.pickStats?.feeds, JSON.stringify(ev));
  check("a streak = 1, no alert yet", rec?.empty_streak === 1 && !logs.some((l) => l.event === "slot_empty_consecutive"), JSON.stringify(rec));
}

// (b) stale supply (the 11 Dec shape): age rejections + freshest age visible
{
  mode = "stale"; logs.length = 0;
  const env = makeEnv();
  const r = await runSlot(env, "haya", 1, "cron", "2026-12-11");
  const rec = JSON.parse(env.KAHWA_STATE.store.get("slot:haya:2026-12-11:1") || "null");
  check("b stale: empty record", r.ok === false && rec?.status === "empty", JSON.stringify(rec));
  check("b stale: age rejections counted", (rec?.pick_stats?.rejected?.age || 0) >= 1, JSON.stringify(rec?.pick_stats));
  check("b stale: feed freshest age ~30h", rec?.pick_stats?.feeds?.some((f) => f.freshest_age_min > 1000), JSON.stringify(rec?.pick_stats?.feeds));
}

// (c) consecutive empty slots alert at 2; same-slot retry does not inflate
{
  mode = "empty"; logs.length = 0;
  const env = makeEnv();
  await runSlot(env, "haya", 1, "cron", "2026-12-11");
  await runSlot(env, "haya", 1, "sweep", "2026-12-11"); // retry same slot
  let rec1 = JSON.parse(env.KAHWA_STATE.store.get("slot:haya:2026-12-11:1"));
  check("c same-slot retry keeps streak 1", rec1.empty_streak === 1, JSON.stringify(rec1));
  await runSlot(env, "haya", 9, "cron", "2026-12-11");
  const rec9 = JSON.parse(env.KAHWA_STATE.store.get("slot:haya:2026-12-11:9"));
  check("c second empty slot streak 2", rec9.empty_streak === 2, JSON.stringify(rec9));
  check("c consecutive alert logged", logs.some((l) => l.event === "slot_empty_consecutive" && l.streak === 2), JSON.stringify(logs.map((l) => l.event)));
}

// (d) stopped page stays record-less
{
  mode = "empty"; logs.length = 0;
  const env = makeEnv();
  const r = await runSlot(env, "news", 1, "cron", "2026-12-11");
  check("d news stopped: skip, no record", r.reason === "news-no-publish" && !env.KAHWA_STATE.store.has("slot:news:2026-12-11:1"), JSON.stringify(r));
}

console.log = realLog;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
