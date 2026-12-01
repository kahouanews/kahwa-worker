// test-perfile-fix-wg-d.mjs — per-file fix wave, worker-copy trio briefs wg11–wg14
// (30 Nov 2026). Implements + regression-tests 8 CONFIRMED-live briefs in
// goalbot-worker.js (base d4797002):
//   wg11-F01 UAE removed from FIFA_ARAB_TEAMS (never mentioned, owner rule)
//   wg12-F01 rankingCaption: Algeria listed once (seen check on the alg line)
//   wg12-F02 rankingTick: ranking:last write failure -> ranking_last_failed
//            (posted:true) after one retry, never an escaped throw
//   wg13-F01 dayCap + /cal count: corrupt pday: ("NaN"/garbage) counts as 0
//   wg13-F02 toArabic: dead post-GOALS_ONLY FT/HT/KO/missed-penalty branches
//            removed (GOALS_ONLY is const true); live branches still work
//   wg13-F03 foEvaluate: corrupt fo:pending JSON self-heals (log + reset "[]")
//   wg14-F01 foEvaluate: no alive proxy — a global lastOk is not per-event proof
//   wg14-F02 f_isRepost: repost-ness read from the feed ITEM (reason), not the post
// Run: node test-perfile-fix-wg-d.mjs   (from the repo root)
// No real network: global fetch is mocked (FIFA page without a build id,
// canned Wikipedia ranking content, Make webhook OK, zstat canned, rest 404).
// No real KV: an in-memory mock with per-key failure control.
import {
  rankingCardUrl, rankingCaption, rankingTick, dayCap, toArabic, f_isRepost,
  tr, tagify, guardText, __foTest,
} from "./goalbot-worker.js";
import GOALBOT from "./goalbot-worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const countSub = (s, sub) => (String(s).match(new RegExp(sub, "g")) || []).length;

// ---------- KV mock (per-key failure control; records every put) ----------
function makeKv(entries = {}, throwPutKeys = [], throwGetKeys = []) {
  const store = new Map(Object.entries(entries));
  const throwPuts = new Set(throwPutKeys), throwGets = new Set(throwGetKeys);
  const puts = [];
  return {
    store, puts,
    async get(k) { if (throwGets.has(k)) throw new Error("kv get fail " + k); return store.has(k) ? store.get(k) : null; },
    async put(k, v) { puts.push(k); if (throwPuts.has(k)) throw new Error("kv put fail " + k); store.set(k, v); },
    async delete(k) { store.delete(k); },
  };
}
const guardLog = (kv) => { try { return JSON.parse(kv.store.get("guard:log") || "[]"); } catch { return []; } };
const guardWhats = (kv) => guardLog(kv).map((e) => e.what);

// ---------- shared fixtures ----------
const UPDATED = { iso: "2026-10-07", ar: "7 أكتوبر 2026" };
const NEXT = { iso: "2026-11-18", ar: "18 نوفمبر 2026" };
const R = (team, rank, move, pts) => ({ team, rank, move, pts });
const TOP20 = [
  R("Spain", 1, 0, 1880.50), R("Argentina", 2, 0, 1870.25), R("France", 3, 0, 1860.10),
  R("England", 4, 0, 1850.00), R("Brazil", 5, 0, 1840.00), R("Portugal", 6, 0, 1830.00),
  R("Netherlands", 7, 0, 1820.00), R("Belgium", 8, 0, 1810.00), R("Germany", 9, 0, 1800.00),
  R("Morocco", 10, 2, 1790.00), R("Croatia", 11, 0, 1780.00), R("Italy", 12, -1, 1770.00),
  R("USA", 13, 0, 1760.00), R("Mexico", 14, 0, 1750.00), R("Colombia", 15, 0, 1740.00),
  R("Uruguay", 16, 0, 1730.00), R("Switzerland", 17, 0, 1720.00), R("Japan", 18, 0, 1710.00),
  R("Senegal", 19, 0, 1700.00), R("Algeria", 20, 0, 1690.00),
];
const PDAY = "pday:" + new Date().toISOString().slice(0, 10);

// ---------- wg11-F01: UAE never selected by any ranking path ----------
{
  const rows = [...TOP20.slice(0, 10), R("United Arab Emirates", 60, 0, 1400.00), R("Algeria", 30, 0, 1650.00), R("Egypt", 35, 0, 1600.00)];
  const url = rankingCardUrl(rows, UPDATED);
  const urlDec = (() => { try { return decodeURIComponent(url); } catch { return url; } })(); // pill names are URL-encoded in the card URL
  check("wg11 card: no UAE name in Arab Top 10", !urlDec.includes("الإمارات") && !url.includes("United%20Arab%20Emirates"), url.slice(0, 120));
  check("wg11 card: no UAE flag layer", !url.includes("kahwa_flags:ae"), url.slice(0, 120));
  check("wg11 card: Morocco still drawn", urlDec.includes("المغرب"));
  check("wg11 card: Algeria still drawn", urlDec.includes("الجزائر"));
  const d = { rows: [R("Spain", 1, 0, 1880.50), R("United Arab Emirates", 11, 0, 1785.00), R("Morocco", 12, 0, 1780.00), ...TOP20.slice(2, 20)], updated: UPDATED, next: NEXT, alg: R("Algeria", 30, 0, 1650.00) };
  const cap = rankingCaption(d);
  check("wg11 caption: first-Arab slot skips UAE", !cap.includes("الإمارات"), cap);
  check("wg11 caption: first-Arab slot is Morocco", cap.includes("المغرب"), cap);
}

// ---------- wg12-F01: Algeria exactly once in the caption ----------
{
  const once = (name, d) => {
    const cap = rankingCaption(d);
    check(`wg12-F01 ${name}: Algeria once`, countSub(cap, "الجزائر") === 1, `got ${countSub(cap, "الجزائر")} in: ${cap}`);
    check(`wg12-F01 ${name}: Algeria still mentioned`, cap.includes("الجزائر"), cap);
  };
  // Algeria #1 (top1 + alg): pre-fix the alg line repeated it.
  once("top1", { rows: [R("Algeria", 1, 0, 1880.50), ...TOP20.slice(1)], updated: UPDATED, next: NEXT, alg: R("Algeria", 1, 0, 1880.50) });
  // Algeria biggest climber (+3).
  once("climber", { rows: [R("Spain", 1, 0, 1880.50), R("Argentina", 2, 0, 1870.25), R("France", 3, 0, 1860.10), R("England", 4, 0, 1850.00), R("Algeria", 5, 3, 1840.00), ...TOP20.slice(5, 20)], updated: UPDATED, next: NEXT, alg: R("Algeria", 5, 3, 1840.00) });
  // Algeria biggest faller (-2).
  once("faller", { rows: [R("Spain", 1, 0, 1880.50), R("Argentina", 2, 0, 1870.25), R("France", 3, 1, 1860.10), R("England", 4, 0, 1850.00), R("Algeria", 5, -2, 1840.00), ...TOP20.slice(5, 20)], updated: UPDATED, next: NEXT, alg: R("Algeria", 5, -2, 1840.00) });
  // Algeria first Arab (rank 12, no other role).
  once("first-arab", { rows: [...TOP20.slice(0, 10), R("Croatia", 11, 0, 1780.00), R("Algeria", 12, 0, 1770.00), ...TOP20.slice(12, 20)], updated: UPDATED, next: NEXT, alg: R("Algeria", 12, 0, 1770.00) });
  // Algeria only via the alg line (Morocco is first Arab): still exactly once.
  once("alg-only", { rows: TOP20, updated: UPDATED, next: NEXT, alg: R("Algeria", 20, 0, 1690.00) });
}

// ---------- wg-d-F09 (additional): the ranking caption must pass the publish guard ----------
// Pre-fix the Latin photo credit ("Biso / Wikimedia Commons") tripped guardText's
// latin-letters block, so bufferPost always returned guard_block and no ranking
// post could ever publish (rankingTick never reached Make or the ranking:last mark).
{
  const d = { rows: TOP20, updated: UPDATED, next: NEXT, alg: R("Algeria", 20, 0, 1690.00) };
  const cap = tagify(rankingCaption(d));
  const g = guardText(cap);
  check("wg-d-F09 caption passes guardText", g.block === false && g.issues.length === 0, JSON.stringify(g.issues));
  check("wg-d-F09 credit attribution kept (Arabic script)", cap.includes("بيسو / ويكيميديا كومنز"), cap);
  check("wg-d-F09 caption has no Latin letters", !/[A-Za-z]/.test(cap.replace(/https?:\/\/\S+/g, "")), cap);
}

// ---------- fetch mock for the ranking / failover legs ----------
const WIKI_ROWS = [...TOP20, R("Egypt", 21, 0, 1680.00), R("Tunisia", 22, 0, 1670.00), R("Qatar", 23, 0, 1660.00), R("Iraq", 24, 0, 1650.00), R("United Arab Emirates", 60, 0, 1400.00)];
const WIKI_CONTENT = "data.updated = { day = 7, month = 'October', year = 2026 }\n"
  + "data.next = { day = 18, month = 'November', year = 2026 }\n"
  + WIKI_ROWS.map((r) => `{"${r.team}", ${r.rank}, ${r.move}, ${r.pts.toFixed(2)}}`).join(",\n");
let zstatBody = null; // when set, ?zstat=1 answers live-ok with this lastOk
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("inside.fifa.com/fifa-rankings")) return new Response("<html>no build id here</html>", { status: 200 });
  if (u.includes("en.wikipedia.org")) return new Response(JSON.stringify({ query: { pages: [{ revisions: [{ slots: { main: { content: WIKI_CONTENT } } }] }] } }), { status: 200 });
  if (u === "https://example.com/make") return new Response("ok", { status: 200 });
  if (u.includes("?zstat=1")) {
    if (!zstatBody) return new Response("", { status: 404 });
    return new Response(JSON.stringify({ lastOk: { t: zstatBody } }), { status: 200 });
  }
  return new Response("", { status: 404 });
};

// ---------- wg12-F02: ranking:last write failure ----------
{
  const kv = makeKv({}, ["ranking:last"]);
  const env = { STATE: kv, MAKE_WEBHOOK2: "https://example.com/make" };
  const r = await rankingTick(env, {});
  check("wg12-F02 returns ranking_last_failed", r && r.ok === false && r.err === "ranking_last_failed", JSON.stringify(r));
  check("wg12-F02 posted:true (the post went out)", r && r.posted === true, JSON.stringify(r));
  check("wg12-F02 via is make", r && r.via === "make", JSON.stringify(r));
  check("wg12-F02 updated carried", r && r.updated === "2026-10-07", JSON.stringify(r));
  check("wg12-F02 card has no UAE", r && typeof r.card === "string" && !r.card.includes("الإمارات"), String(r && r.card).slice(0, 80));
  check("wg12-F02 ranking:last retried exactly once", kv.puts.filter((k) => k === "ranking:last").length === 2, "puts=" + kv.puts.filter((k) => k === "ranking:last").length);
  check("wg12-F02 ranking:last still unmarked", !kv.store.has("ranking:last"));
  check("wg12-F02 guard-logged ranking_last_failed", guardWhats(kv).includes("ranking_last_failed"), JSON.stringify(guardWhats(kv)));
}

// ---------- wg13-F01: corrupt pday: counts as 0 ----------
// (dayCap first; the /cal endpoint is exercised through the real fetch handler.)
{
  const kv = makeKv({ [PDAY]: "garbage" });
  const ok = await dayCap({ STATE: kv });
  check("wg13-F01 dayCap corrupt 'garbage' -> true", ok === true);
  check("wg13-F01 dayCap corrupt -> stored 1", kv.store.get(PDAY) === "1", String(kv.store.get(PDAY)));
  check("wg13-F01 dayCap corrupt logged", guardWhats(kv).includes("day_cap_corrupt"), JSON.stringify(guardWhats(kv)));
  const kvNaN = makeKv({ [PDAY]: "NaN" });
  check("wg13-F01 dayCap 'NaN' -> true", (await dayCap({ STATE: kvNaN })) === true);
  check("wg13-F01 dayCap 'NaN' -> stored 1", kvNaN.store.get(PDAY) === "1", String(kvNaN.store.get(PDAY)));
  const kvGood = makeKv({ [PDAY]: "5" });
  check("wg13-F01 dayCap '5' -> true", (await dayCap({ STATE: kvGood })) === true);
  check("wg13-F01 dayCap '5' -> stored 6", kvGood.store.get(PDAY) === "6", String(kvGood.store.get(PDAY)));
  check("wg13-F01 dayCap '5' -> no corrupt log", !guardWhats(kvGood).includes("day_cap_corrupt"), JSON.stringify(guardWhats(kvGood)));
  const kvCal = makeKv({ [PDAY]: "NaN" });
  const res = await GOALBOT.fetch(new Request("https://x/cal?op=count", { method: "POST", headers: { "x-kahwa-key": "k-test" } }), { QUOTA_KEY: "k-test", STATE: kvCal }); // 2026-12-01 (#107 rebase): wg46 (merged) removed ?k= query auth — header only; the NaN-guard property under test is unchanged.
  const j = await res.json();
  check("wg13-F01 /cal count 'NaN' -> n 1", j && j.ok === true && j.n === 1, JSON.stringify(j));
  check("wg13-F01 /cal count 'NaN' -> stored 1", kvCal.store.get(PDAY) === "1", String(kvCal.store.get(PDAY)));
}

// ---------- wg13-F02: live FT/HT/KO/missed-penalty branches still work ----------
{
  const ft = toArabic("🏁 FULLTIME — Real Madrid 2–1 Barcelona. LaLiga");
  check("wg13-F02 FT live", typeof ft === "string" && ft.includes("نهاية المباراة بفوز") && ft.includes("ريال مدريد"), String(ft).slice(0, 120));
  const ht = toArabic("⏸️ HALFTIME — Real Madrid 1–0 Barcelona. LaLiga");
  check("wg13-F02 HT live", typeof ht === "string" && ht.includes("نهاية الشوط الأول"), String(ht).slice(0, 120));
  const ko = toArabic("⚽ KICKOFF — Real Madrid 0–0 Barcelona. LaLiga");
  check("wg13-F02 KO live", typeof ko === "string" && ko.includes("انطلاق المباراة"), String(ko).slice(0, 120));
  const pen = toArabic("PENALTY MISSED! 70' — Vinícius Júnior's penalty is missed for Real Madrid. Real Madrid 1–1 Barcelona. LaLiga");
  check("wg13-F02 missed-penalty live", typeof pen === "string" && pen.includes("ضربة جزاء ضائعة"), String(pen).slice(0, 120));
  const src = readFileSync(new URL("./goalbot-worker.js", import.meta.url), "utf8");
  const afterGate = src.split("if (GOALS_ONLY) return null;")[1] || "";
  check("wg13-F02 no dead generic missed-penalty branch", !src.includes("if (/missed penalty|penalty missed|penalty saved/i.test(text))"));
  check("wg13-F02 nothing but return null after the gate", afterGate.slice(0, 400).includes("return null;") && !afterGate.slice(0, 400).includes("FULLTIME") && !afterGate.slice(0, 400).includes("HALFTIME") && !afterGate.slice(0, 400).includes("KICKOFF"), afterGate.slice(0, 200));
}

// ---------- wg13-F03 + wg14-F01: foEvaluate ----------
{
  const { foEvaluate } = __foTest;
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const ev = (uri, minsAgo) => ({ uri, actor: "a.bsky.social", kind: "goal", eventTime: iso(now - minsAgo * 60000), message: "GOAL! 10' — Player scores for Real Madrid.", full: "GOAL! 10' — Player scores for Real Madrid.\nReal Madrid 1–0 Barcelona. LaLiga", seenAt: iso(now) });

  // Corrupt fo:pending JSON self-heals (live check down -> inconclusive path).
  zstatBody = null;
  const kvBad = makeKv({ "fo:pending": "not-json{{{" });
  const outBad = await foEvaluate({ STATE: kvBad });
  check("wg13-F03 corrupt pending -> pending 0", outBad && outBad.pending === 0, JSON.stringify(outBad));
  check("wg13-F03 corrupt pending -> reset to []", kvBad.store.get("fo:pending") === "[]", String(kvBad.store.get("fo:pending")));
  check("wg13-F03 corrupt pending logged", guardWhats(kvBad).includes("fo_pending_corrupt"), JSON.stringify(guardWhats(kvBad)));

  // Parsed but not an array: same self-heal.
  const kvObj = makeKv({ "fo:pending": "{\"a\":1}" });
  await foEvaluate({ STATE: kvObj });
  check("wg13-F03 non-array pending -> reset to []", kvObj.store.get("fo:pending") === "[]", String(kvObj.store.get("fo:pending")));
  check("wg13-F03 non-array pending logged", guardWhats(kvObj).includes("fo_pending_corrupt"), JSON.stringify(guardWhats(kvObj)));

  // Valid pending + live check down: inconclusive, event kept for retry.
  const kvInc = makeKv({ "fo:pending": JSON.stringify([ev("bsky:inc", 1)]) });
  const outInc = await foEvaluate({ STATE: kvInc });
  check("wg13-F03 valid pending, live down -> inconclusive", outInc && outInc.inconclusive.includes("bsky:inc"), JSON.stringify(outInc));
  check("wg13-F03 inconclusive event kept", JSON.parse(kvInc.store.get("fo:pending") || "[]").some((x) => x.uri === "bsky:inc"), String(kvInc.store.get("fo:pending")));

  // wg14-F01: live worker posted SOMETHING ELSE after this event (lastOk = now,
  // event 10 min ago, past the 5-min grace) — must NOT be called alive.
  zstatBody = iso(now);
  const kvAlive = makeKv({ "fo:pending": JSON.stringify([ev("bsky:missed", 10)]) });
  const outAlive = await foEvaluate({ STATE: kvAlive });
  check("wg14-F01 missed event is not alive", outAlive && outAlive.alive.length === 0, JSON.stringify(outAlive));
  check("wg14-F01 missed event goes to wouldPost", outAlive && outAlive.wouldPost.includes("bsky:missed"), JSON.stringify(outAlive));
  check("wg14-F01 live check itself ok", outAlive && outAlive.liveOk === true, JSON.stringify(outAlive));

  // Grace-period event (1 min ago) still waits, even with a fresh lastOk.
  const kvGrace = makeKv({ "fo:pending": JSON.stringify([ev("bsky:grace", 1)]) });
  const outGrace = await foEvaluate({ STATE: kvGrace });
  check("wg14-F01 grace event neither alive nor wouldPost", outGrace && outGrace.alive.length === 0 && outGrace.wouldPost.length === 0, JSON.stringify(outGrace));
  check("wg14-F01 grace event kept in pending", JSON.parse(kvGrace.store.get("fo:pending") || "[]").some((x) => x.uri === "bsky:grace"), String(kvGrace.store.get("fo:pending")));
  zstatBody = null;
}

// ---------- wg14-F02: f_isRepost reads the feed item ----------
{
  const repost = { reason: { $type: "app.bsky.feed.defs#reasonRepost" }, post: { author: { handle: "other.bsky.social" }, indexedAt: "2026-11-30T10:00:00Z" } };
  const own = { post: { author: { handle: "me.bsky.social" }, indexedAt: "2026-11-30T10:00:00Z" } };
  const pin = { reason: { $type: "app.bsky.feed.defs#reasonPin" }, post: { author: { handle: "me.bsky.social" }, indexedAt: "2026-11-30T10:00:00Z" } };
  const malformed = { post: { indexedAt: "2026-11-30T10:00:00Z" } };
  check("wg14-F02 repost detected", f_isRepost(repost) === true);
  check("wg14-F02 own post kept", f_isRepost(own) === false);
  check("wg14-F02 pin kept (own post)", f_isRepost(pin) === false);
  check("wg14-F02 null item is not a repost", f_isRepost(null) === false);
  check("wg14-F02 item without reason is not a repost", f_isRepost({}) === false);
  // The run__0 pipeline (feed -> filter reposts -> map to posts -> drop malformed):
  const feed = [repost, own, pin, malformed];
  const items = feed.filter((f) => !f_isRepost(f)).map((f) => f.post).filter((p) => p && p.author?.handle !== undefined);
  check("wg14-F02 pipeline drops repost + malformed, keeps own + pin", items.length === 2 && items.every((p) => p.author.handle === "me.bsky.social"), JSON.stringify(items.map((p) => p.author && p.author.handle)));
  const src = readFileSync(new URL("./goalbot-worker.js", import.meta.url), "utf8");
  check("wg14-F02 call site filters the feed item first", src.includes("feed.filter((f) => !f_isRepost(f)).map((f) => f.post)"), "");
}

console.log(`\ntest-perfile-fix-wg-d: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
