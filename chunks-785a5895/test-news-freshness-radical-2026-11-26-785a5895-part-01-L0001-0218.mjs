// test-news-freshness-radical-2026-11-26.mjs — radical news-freshness fix,
// Momo's order 26 Nov 2026 10:54 CET ("fix everything radically").
// Audits: audit-sources-slots.md (A), audit-writer-gates.md (B),
// audit-publish-diet.md (C). Diet numbers behind the fix: 35% of the last
// 20 news-worker posts >12 h old, 3 score-less result posts, 4 wrong
// non-score facts.
// FotMob is unreachable from this VM, so every FotMob call is served by
// a stubbed global fetch returning canned payloads (same pattern as
// test-live-score-gates-2026-11-25.mjs). The LLM leg is stubbed the same
// way (Gemini endpoint returns a canned Arabic draft) for the
// postPickedItem wiring tests (§12).
// Run: node test-news-freshness-radical-2026-11-26.mjs
import {
  parseSerperDate, breakingAgeMin, reorderFreshestTop, checkPublishFreshness,
  checkCurrentScoresFreshness, checkLiveMatchFacts, checkWriterMeaning,
  mapYoucomResults, parseRssItems, searchKeenable, gradeSlotDiag,
  postPickedItem, LLM_SLOT_PROMPT,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const ageMin = (iso, nowMs) => (nowMs - Date.parse(iso)) / 60000;

// ---------- fetch stub (FotMob + Gemini + Keenable) ----------
const realFetch = globalThis.fetch;
const realLog = console.log;
let stubCfg = { bundle: null, bundleY: null, details: {}, fail: false, llmText: "", keenResults: [] };
let logged = [];
function installStub() {
  console.log = (...a) => { logged.push(a.join(" ")); realLog(...a); };
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com")) {
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: stubCfg.llmText }] } }] }) };
    }
    if (u.includes("api.keenable.ai")) {
      return { ok: true, status: 200, json: async () => ({ results: stubCfg.keenResults }) };
    }
    if (stubCfg.fail) throw new Error("stub fetch failure");
    if (u.includes("/api/data/matches?date=20261126")) {
      return { ok: true, json: async () => stubCfg.bundle };
    }
    if (u.includes("/api/data/matches?date=20261125")) {
      return { ok: true, json: async () => (stubCfg.bundleY || { leagues: [] }) };
    }
    if (u.includes("/api/data/matchDetails?matchId=")) {
      const id = Number(u.split("matchId=")[1]);
      const d = stubCfg.details[id];
      return d ? { ok: true, json: async () => d } : { ok: false, json: async () => ({}) };
    }
    throw new Error("unexpected fetch url in test: " + u);
  };
}
function restoreAll() { globalThis.fetch = realFetch; console.log = realLog; }

// ---------- in-memory KV mock (KAHWA_STATE get/put shape) ----------
function kvMock(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
  };
}

const NOW = Date.parse("2026-11-26T12:00:00Z");
const isoAgo = (min) => new Date(NOW - min * 60000).toISOString();

// ---------- (1) parseSerperDate worst-case ages (audit A H3) ----------
// Relative labels truncate: "4 hours ago" is a true age of 4h00–4h59,
// so it must parse to ~299.98 min (>= 240, FAILS the slot gate) and
// "3 hours ago" to ~239.98 min (< 240, passes). On the base worker
// these parse to exactly 240 / 180 min, so every bound below fails there.
check("1a parseSerperDate: '4 hours ago' parses to ~300 min (worst case, fails the 240-min gate)",
  (() => { const a = ageMin(parseSerperDate("4 hours ago"), Date.now()); return a > 295 && a < 300; })(),
  "ageMin=" + ageMin(parseSerperDate("4 hours ago"), Date.now()));
check("1b parseSerperDate: '3 hours ago' parses to ~240 min but below the gate (passes)",
  (() => { const a = ageMin(parseSerperDate("3 hours ago"), Date.now()); return a > 235 && a < 240; })(),
  "ageMin=" + ageMin(parseSerperDate("3 hours ago"), Date.now()));
check("1c parseSerperDate: 'قبل 4 ساعات' parses to ~300 min (Arabic branch, same rule)",
  (() => { const a = ageMin(parseSerperDate("قبل 4 ساعات"), Date.now()); return a > 295 && a < 300; })(),
  "ageMin=" + ageMin(parseSerperDate("قبل 4 ساعات"), Date.now()));
check("1d parseSerperDate: 'قبل ساعة واحدة' parses to ~2 h (worst case)",
  (() => { const a = ageMin(parseSerperDate("قبل ساعة واحدة"), Date.now()); return a > 115 && a < 125; })(),
  "ageMin=" + ageMin(parseSerperDate("قبل ساعة واحدة"), Date.now()));
check("1e parseSerperDate: 'an hour ago' parses to ~2 h (worst case)",
  (() => { const a = ageMin(parseSerperDate("an hour ago"), Date.now()); return a > 115 && a < 125; })(),
  "ageMin=" + ageMin(parseSerperDate("an hour ago"), Date.now()));
check("1f parseSerperDate: '5 minutes ago' parses to ~6 min (worst case, still fresh)",
  (() => { const a = ageMin(parseSerperDate("5 minutes ago"), Date.now()); return a > 5.9 && a < 6.1; })(),
  "ageMin=" + ageMin(parseSerperDate("5 minutes ago"), Date.now()));

// ---------- (2) breakingAgeMin future-date guard (audit A H6) ----------
check("2a breakingAgeMin: future-dated item -> Infinity (was negative, sorted FIRST)",
  breakingAgeMin({ pubDate: isoAgo(-120) }, NOW) === Infinity,
  "got=" + breakingAgeMin({ pubDate: isoAgo(-120) }, NOW));
check("2b breakingAgeMin: 10-min-old item -> ~10 (unchanged)",
  (() => { const a = breakingAgeMin({ pubDate: isoAgo(10) }, NOW); return a > 9.9 && a < 10.1; })(),
  "got=" + breakingAgeMin({ pubDate: isoAgo(10) }, NOW));
check("2c breakingAgeMin: missing pubDate -> Infinity (unchanged)",
  breakingAgeMin({}, NOW) === Infinity);

// ---------- (3) reorderFreshestTop (audit A H8) ----------
const T = (score, min) => ({ slotScore: score, pubDate: min === null ? undefined : isoAgo(min), title: "s" + score + "/" + min });
check("3a reorderFreshestTop: freshest within 5 points of max moves to front, rest keep score order",
  (() => {
    const out = reorderFreshestTop([T(90, 200), T(88, 5), T(86, 100)], NOW);
    return out[0].slotScore === 88 && out[1].slotScore === 90 && out[2].slotScore === 86;
  })(),
  "got=" + JSON.stringify(reorderFreshestTop([T(90, 200), T(88, 5), T(86, 100)], NOW).map((x) => x.slotScore)));
check("3b reorderFreshestTop: undated item never wins and stays last",
  (() => {
    const out = reorderFreshestTop([T(90, 200), T(89, null), T(88, 5)], NOW);
    return out[0].slotScore === 88 && out[2].slotScore === 89;
  })(),
  "got=" + JSON.stringify(reorderFreshestTop([T(90, 200), T(89, null), T(88, 5)], NOW).map((x) => x.slotScore)));
check("3c reorderFreshestTop: item more than 5 points below max is NOT promoted even when freshest",
  (() => {
    const out = reorderFreshestTop([T(90, 200), T(84, 1)], NOW);
    return out[0].slotScore === 90 && out[1].slotScore === 84;
  })());
check("3d reorderFreshestTop: single-item passthrough",
  (() => { const one = [T(50, 10)]; const out = reorderFreshestTop(one, NOW); return out.length === 1 && out[0] === one[0]; })());
check("3e reorderFreshestTop: empty passthrough",
  reorderFreshestTop([], NOW).length === 0);

// ---------- (4) checkPublishFreshness (audit A H7 / C H1) ----------
check("4a checkPublishFreshness: fresh slot (10 min) ok",
  checkPublishFreshness({ pubDate: isoAgo(10) }, false, NOW).ok === true);
check("4b checkPublishFreshness: 239-min slot ok (legal at pick, still legal at publish)",
  checkPublishFreshness({ pubDate: isoAgo(239) }, false, NOW).ok === true);
check("4c checkPublishFreshness: 241-min slot FAILS (publish-stale)",
  (() => { const r = checkPublishFreshness({ pubDate: isoAgo(241) }, false, NOW); return !r.ok && r.reason === "publish-stale"; })(),
  "got=" + JSON.stringify(checkPublishFreshness({ pubDate: isoAgo(241) }, false, NOW)));
check("4d checkPublishFreshness: breaking 29-min ok",
  checkPublishFreshness({ pubDate: isoAgo(29) }, true, NOW).ok === true);
check("4e checkPublishFreshness: breaking 31-min FAILS",
  (() => { const r = checkPublishFreshness({ pubDate: isoAgo(31) }, true, NOW); return !r.ok && r.reason === "publish-stale"; })(),
  "got=" + JSON.stringify(checkPublishFreshness({ pubDate: isoAgo(31) }, true, NOW)));
check("4f checkPublishFreshness: missing pubDate FAILS (unverifiable)",
  (() => { const r = checkPublishFreshness({}, false, NOW); return !r.ok && r.reason === "publish-stale"; })());
check("4g checkPublishFreshness: future-dated item FAILS (negative age is unverifiable)",
  (() => { const r = checkPublishFreshness({ pubDate: isoAgo(-30) }, false, NOW); return !r.ok && r.reason === "publish-stale"; })());

// ---------- (5) checkCurrentScoresFreshness fail-closed on undated (audit A H9) ----------
const CUR_H = "النتائج الحالية في دوري الأبطال";
const CUR_B = "تشير النتائج الحالية إلى فوز برشلونة 4-0 على صباح.";
check("5a checkCurrentScoresFreshness: 'current results' from an UNDATED source FAILS",
  (() => { const r = checkCurrentScoresFreshness(CUR_H, CUR_B, {}); return !r.ok && (r.bad || [])[0] === "stale:current-scores-undated"; })(),
  "got=" + JSON.stringify(checkCurrentScoresFreshness(CUR_H, CUR_B, {})));
check("5b checkCurrentScoresFreshness: same claim from a FRESH source (5 min) passes",
  checkCurrentScoresFreshness(CUR_H, CUR_B, { pubDate: isoAgo(5) }, NOW).ok === true);
check("5c checkCurrentScoresFreshness: same claim from a STALE source (20 min) still fails",
  checkCurrentScoresFreshness(CUR_H, CUR_B, { pubDate: isoAgo(20) }, NOW).ok === false);

// ---------- (6) checkLiveMatchFacts fail-closed on FotMob outage (audit B H5) ----------
const GORDON_H = "⚽ هدف أنتوني جوردون يحسم الشوط الأول";
const GORDON_B = "سجل أنتوني جوردون الهدف الوحيد في الشوط الأول من مباريات دوري أبطال أوروبا. تشير النتائج الحالية إلى تقدم برشلونة على صباح بهدف مقابل لا شيء، وتعادل سلافيا براغ مع فياريال بدون أهداف.";
const DUMMY_ITEM = { title: "Gordon double helps Barcelona cruise past Sabah", description: "Anthony Gordon scored twice as Barcelona led Sabah 1-0 at half-time." };
const POST_TIME = Date.parse("2026-11-26T10:00:00Z");
const UCL = (matches) => ({ leagues: [{ name: "Champions League", matches }] });
installStub();
{
  stubCfg = { bundle: null, bundleY: null, details: {}, fail: true, llmText: "", keenResults: [] };
  const r = await checkLiveMatchFacts({}, GORDON_H, GORDON_B, DUMMY_ITEM, POST_TIME, {});
  check("6a checkLiveMatchFacts: FotMob fetch failure -> FAIL CLOSED (live-unverifiable, was fail-open)",
    r.ok === false && r.reason === "live-unverifiable" && (r.bad || []).includes("fotmob-unreachable"),
    "got=" + JSON.stringify(r));
}
check("6b gradeSlotDiag maps live-unverifiable to C (re-pick, never repair)",
  gradeSlotDiag({ ok: false, reason: "live-unverifiable" }) === "C");
{
  // Control: FotMob UP, live 1-0 matches the current-framing claim -> passes.
  stubCfg = { bundle: UCL([{ id: 6106421, home: { name: "Sabah", score: 0 }, away: { name: "Barcelona", score: 1 }, status: { finished: false, started: true } }]), bundleY: { leagues: [] }, details: {}, fail: false, llmText: "", keenResults: [] };
  const r = await checkLiveMatchFacts({}, "النتائج الحالية في دوري الأبطال", "تشير النتائج الحالية إلى تقدم برشلونة على صباح بهدف مقابل لا شيء.", DUMMY_ITEM, POST_TIME, {});
  check("6c checkLiveMatchFacts: FotMob up, live score matches the claim -> passes (fail-closed only on outage)",
    r.ok === true, "got=" + JSON.stringify(r));
}
{
  // Control: no score claim at all -> nothing to verify, passes without fetching.
  stubCfg = { bundle: null, bundleY: null, details: {}, fail: true, llmText: "", keenResults: [] };
  const r = await checkLiveMatchFacts({}, "عنوان بلا نتيجة", "خبر بلا أي نتيجة أو أرقام عن مباراة.", DUMMY_ITEM, POST_TIME, {});
  check("6d checkLiveMatchFacts: no claim -> ok without FotMob (outage irrelevant)",
    r.ok === true && r.checked === false, "got=" + JSON.stringify(r));
}

// ---------- (7) checkWriterMeaning — the function the N/H path now calls (audit B H3) ----------
const COMPLAINT_ITEM = {
  title: "Morocco FA files complaint over AFCON final incident",
  description: "The Moroccan federation filed a complaint about an incident before the final. Senegal beat Morocco 1-0 in the Africa Cup of Nations final in Rabat.",
  pubDate: "Tue, 24 Nov 2026 13:00:00 GMT",
  sourceName: "BBC",
};
const STALE_H = "تقدم الاتحاد المغربي لكرة القدم بشكوى رسمية";
const STALE_B = "وتأتي هذه الخطوة وسط توتر واختلافات في وجهات النظر حول تنظيم اللقاء الحاسم. ويترقب الشارع الرياضي القرار الرسمي للجهات المنظمة لضمان سير المواجهة النهائية في ظروف طبيعية وعادلة.";
const GOOD_H = "السنغال تستعيد لقب كأس الأمم الأفريقية 2025";
const GOOD_B = "بعد أن سحب الكاف اللقب في مارس ومنحه للمغرب، أعادت محكمة التحكيم الرياضي اليوم اللقب إلى السنغال، وأكدت نتيجة النهائي 1-0.";
const CAS_ITEM = {
  title: "Senegal reinstated as 2025 Africa Cup of Nations winners",
  description: "Senegal were reinstated as 2025 Africa Cup of Nations winners after the Court of Arbitration for Sport upheld their appeal against being stripped of the title. Senegal beat Morocco 1-0 in the final in Rabat in January.",
  pubDate: "Tue, 24 Nov 2026 12:00:00 GMT",
  sourceName: "Reuters",
};
check("7a checkWriterMeaning: stale-framing draft -> not-ok (the N/H path now rejects this)",
  (() => { const r = checkWriterMeaning(STALE_H, STALE_B, COMPLAINT_ITEM); return !r.ok && r.reason === "stale-framing"; })(),
  "got=" + JSON.stringify(checkWriterMeaning(STALE_H, STALE_B, COMPLAINT_ITEM)));
check("7b checkWriterMeaning: clean draft -> ok (no false positive from the new N/H call)",
  checkWriterMeaning(GOOD_H, GOOD_B, CAS_ITEM).ok === true,
  "got=" + JSON.stringify(checkWriterMeaning(GOOD_H, GOOD_B, CAS_ITEM)));

// ---------- (8) mapYoucomResults: web[] ignores page_age (audit A H4) ----------
{
  const res = { content: [{ type: "text", text: JSON.stringify({ results: {
    web: [
      { url: "https://example.com/w1", title: "صفحة ويب", page_age: "2026-11-26T10:00:00Z", date: "2026-11-26T08:00:00Z" },
      { url: "https://example.com/w2", title: "صفحة بلا تاريخ", page_age: "2026-11-26T10:00:00Z" },
    ],