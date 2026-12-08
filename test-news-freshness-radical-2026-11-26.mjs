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
// ---------- (1g-1j) w6w42: singular "a minute ago" + Arabic duals ----------
// "a minute ago" is the standard 1-minute label and the duals قبل ساعتين /
// قبل دقيقتين / قبل يومين are the standard Arabic labels for exactly 2
// units (Google/Serper hl=ar). On the base worker all four returned ""
// (undated) and were skipped by the 240-min age gate, so a fresh Serper
// item was silently dropped; قبل ساعتين (true age 2h00-2h59) must PASS
// the gate. Worst-case rule, same as 1a-1f: N units -> now - ((N+1)u - 1s).
check("1g parseSerperDate: 'a minute ago' parses to ~2 min (worst case, still fresh)",
  (() => { const a = ageMin(parseSerperDate("a minute ago"), Date.now()); return a > 1.9 && a < 2.1; })(),
  "ageMin=" + ageMin(parseSerperDate("a minute ago"), Date.now()));
check("1h parseSerperDate: 'قبل ساعتين' parses to ~180 min (worst case, passes the 240-min gate)",
  (() => { const a = ageMin(parseSerperDate("قبل ساعتين"), Date.now()); return a > 175 && a < 185; })(),
  "ageMin=" + ageMin(parseSerperDate("قبل ساعتين"), Date.now()));
check("1i parseSerperDate: 'قبل دقيقتين' parses to ~3 min (worst case, still fresh)",
  (() => { const a = ageMin(parseSerperDate("قبل دقيقتين"), Date.now()); return a > 2.9 && a < 3.1; })(),
  "ageMin=" + ageMin(parseSerperDate("قبل دقيقتين"), Date.now()));
check("1j parseSerperDate: 'قبل يومين' parses to ~4320 min (dated-old, fails the gate as old, not undated)",
  (() => { const iso = parseSerperDate("قبل يومين"); const a = ageMin(iso, Date.now()); return iso !== "" && a > 4315 && a < 4325; })(),
  "ageMin=" + ageMin(parseSerperDate("قبل يومين"), Date.now()));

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
    news: [{ url: "https://example.com/n1", title: "خبر", page_age: "2026-11-26T10:00:00Z", date: "2026-11-26T09:00:00Z" }],
  } }) }] };
  const out = mapYoucomResults(res);
  check("8a mapYoucomResults: web[] item uses `date` ONLY (page_age ignored)",
    out.length === 3 && out[0].pubDate === "2026-11-26T08:00:00Z",
    "got=" + JSON.stringify(out.map((x) => x.pubDate)));
  check("8b mapYoucomResults: web[] item with page_age but no date -> undated (skipped at pick)",
    out[1].pubDate === "",
    "got=" + JSON.stringify(out.map((x) => x.pubDate)));
  check("8c mapYoucomResults: news[] item keeps page_age",
    out[2].pubDate === "2026-11-26T10:00:00Z",
    "got=" + JSON.stringify(out.map((x) => x.pubDate)));
  check("8d mapYoucomResults: order stays [...web, ...news]",
    out[0].title === "صفحة ويب" && out[2].title === "خبر");
}

// ---------- (9) parseRssItems: no `updated` fallback (audit A H1) ----------
{
  const xml = `<rss><channel>
    <item><title>Old live blog</title><link>https://example.com/old</link><description>Rolling coverage.</description><updated>2026-11-26T11:55:00Z</updated></item>
    <item><title>Fresh story</title><link>https://example.com/fresh</link><description>Breaking news.</description><pubDate>2026-11-26T11:50:00Z</pubDate><updated>2026-11-26T11:55:00Z</updated></item>
    <item><title>Atom entry</title><link>https://example.com/atom</link><summary>Summary.</summary><published>2026-11-26T11:40:00Z</published><updated>2026-11-26T11:59:00Z</updated></item>
  </channel></rss>`;
  const items = parseRssItems(xml, "https://example.com/feed");
  check("9a parseRssItems: item with ONLY <updated> is undated (last-modified is not publish time)",
    items[0] && items[0].pubDate === "",
    "got=" + JSON.stringify(items.map((x) => x.pubDate)));
  check("9b parseRssItems: <pubDate> still wins over <updated>",
    items[1] && items[1].pubDate === "2026-11-26T11:50:00Z",
    "got=" + JSON.stringify(items.map((x) => x.pubDate)));
  check("9c parseRssItems: <published> still used, <updated> ignored",
    items[2] && items[2].pubDate === "2026-11-26T11:40:00Z",
    "got=" + JSON.stringify(items.map((x) => x.pubDate)));
}

// ---------- (10) searchKeenable logs raw published_at (audit A H2) ----------
{
  logged = [];
  stubCfg = { bundle: null, bundleY: null, details: {}, fail: false, llmText: "", keenResults: [
    { url: "https://example.com/k1", title: "Keen story one", snippet: "s1", published_at: "2026-11-26T08:15:00Z" },
    { url: "https://example.com/k2", title: "Keen story two", snippet: "s2", published_at: "2026-11-26T07:00:00Z" },
  ] };
  const kv = kvMock();
  const items = await searchKeenable({ KAHWA_STATE: kv, KEENABLE_API_KEY: "stub-key" }, "news");
  const keenLog = logged.find((l) => l.includes("search_keen_used"));
  check("10a searchKeenable: log line carries the raw published_at values (fabrication now observable)",
    !!keenLog && keenLog.includes("2026-11-26T08:15:00Z") && keenLog.includes("2026-11-26T07:00:00Z"),
    "got=" + String(keenLog || "(no search_keen_used line)"));
  check("10b searchKeenable: items still mapped with pubDate (log-only change)",
    items.length === 2 && items[0].pubDate === "2026-11-26T08:15:00Z",
    "got=" + JSON.stringify(items));
}

// ---------- (11) prompt hint (audit B H1) ----------
check("11a LLM_SLOT_PROMPT forbids the 'بنتيجة غير معروفة' phrase (hint; the gates enforce)",
  LLM_SLOT_PROMPT.includes("بنتيجة غير معروفة"));

// ---------- (12) postPickedItem wiring — stubbed Gemini LLM + KV ----------
// env: live mode (publishing on, dry-run off), TEXT_ONLY (photo gates off).
// The Gemini stub returns the canned Arabic draft in stubCfg.llmText;
// FotMob bundles are empty (no score claims in these drafts).
const CLEAN_DRAFT = "الذكاء الاصطناعي يغير طريقة العمل في الشركات\n\nأعلنت شركات تقنية عدة اعتماد أدوات جديدة تعتمد على الذكاء الاصطناعي لتحسين الإنتاجية وتنظيم العمل اليومي للموظفين في مختلف القطاعات.";
const CLEAN_ITEM = {
  title: "Tech firms unveil 12 new AI tools for workplaces",
  description: "Twelve technology companies unveiled 12 new AI-powered tools on Tuesday to improve workplace productivity.",
  sourceName: "Wire",
};
const DEAF_H = "المنتخب الوطني للصم يعلن قائمته لكأس إفريقيا";
const DEAF_B = "أعلنت اللجنة البارالمبية قائمة المنتخب الوطني لكرة القدم للصم استعداداً للتوجه إلى أديس أبابا وخوض منافسات كأس أمم إفريقيا. وتأتي هذه الخطوة في إطار مساعي الفريق لحصد اللقب القاري وتشريف الرياضة البارالمبية في البطولة المرتقبة.";
const DEAF_ITEM = {
  title: "Senegal deaf football team announces 23-player squad for Deaf AFCON in Addis Ababa",
  description: "The Association des Sports des Sourds du Sénégal published a 23-player list for the inaugural Deaf African Cup of Nations in Addis Ababa from 30 November to 13 December 2026.",
  sourceName: "Record Senegal",
};
const BREAK_BODY = "أعلن نادي ليفربول تعيين مدرب جديد للفريق الأول استعدادا للموسم المقبل، وأكدت إدارة النادي أن القرار جاء بعد دراسة شاملة للمرشحين.";
const BREAK_ITEM = {
  title: "Liverpool appoint new head coach",
  // The appointment gate (checkAppointmentRecency) runs on the
  // breaking path BEFORE the publish check: a "new coach" draft
  // needs an announcement in the source. The live order is
  // checkBreakingText -> checkWriterMeaning/appointment gate ->
  // checkPublishFreshness, so 12d/12e can only exercise the publish
  // check if the fixture carries the announcement the gate requires.
  // The announcement below is the Arabic form of what the English
  // source already says ("have appointed"); worded to stay under the
  // isTransformed caps (jaccard < 0.45, no 8-word run vs the draft).
  description: "Liverpool have appointed a new head coach ahead of next season. أعلنت إدارة ليفربول رسميا تعيين مدرب جديد.",
  sourceName: "BBC",
};
async function runPost({ page, picked, llmText, breaking = false }) {
  const kv = kvMock();
  const env = { KAHWA_STATE: kv, GEMINI_API_KEY: "stub-key", PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true" };
  stubCfg = { bundle: { leagues: [] }, bundleY: { leagues: [] }, details: {}, fail: false, llmText, keenResults: [] };
  const recordKey = "kahwa:slot:test:2026-11-26";
  const r = await postPickedItem(env, page, "2026-11-26", { ...picked, hash: "testhash1" }, new Set(), recordKey, { page, slot: 1 }, 1, breaking ? { breakingRewrite: true } : {});
  return { r, claimed: kv.store.has(recordKey) };
}
{
  // 12a: News slot, stale pick (5 h old) + clean draft -> publish-stale, NO claim written.
  const { r, claimed } = await runPost({ page: "news", picked: { ...CLEAN_ITEM, pubDate: new Date(Date.now() - 300 * 60000).toISOString() }, llmText: CLEAN_DRAFT });
  check("12a postPickedItem (slot): stale pick -> publish-stale, no KV claim written (sweep retries fresh)",
    r.ok === false && r.reason === "publish-stale" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 12b: News slot, fresh pick (10 min) + clean draft -> passes the publish check
  // (fails later at the scheduler — no legs configured in the test env — with a claim written).
  const { r, claimed } = await runPost({ page: "news", picked: { ...CLEAN_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: CLEAN_DRAFT });
  check("12b postPickedItem (slot): fresh pick passes the publish check (scheduler fails, claim written)",
    r.ok === false && r.reason !== "publish-stale" && claimed === true,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 12c: News slot, fresh pick, draft failing the writer-meaning bundle
  // (bare المنتخب الوطني for Senegal) -> rejected with that reason: the
  // N/H single-call path now runs checkWriterMeaning (audit B H3).
  const { r } = await runPost({ page: "news", picked: { ...DEAF_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: DEAF_H + "\n\n" + DEAF_B });
  check("12c postPickedItem (slot): writer-meaning defect on News path -> rejected (national-team-country)",
    r.ok === false && r.reason === "national-team-country",
    "got=" + JSON.stringify(r));
}
{
  // 12d: breaking, stale pick (40 min > 30-min breaking limit) -> publish-stale, no claim.
  const { r, claimed } = await runPost({ page: "sports", picked: { ...BREAK_ITEM, pubDate: new Date(Date.now() - 40 * 60000).toISOString() }, llmText: BREAK_BODY, breaking: true });
  check("12d postPickedItem (breaking): 40-min-old breaking pick -> publish-stale, no KV claim written",
    r.ok === false && r.reason === "publish-stale" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 12e: breaking, fresh pick (10 min) -> passes the publish check (scheduler fails, claim written).
  const { r, claimed } = await runPost({ page: "sports", picked: { ...BREAK_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: BREAK_BODY, breaking: true });
  check("12e postPickedItem (breaking): fresh breaking pick passes the publish check (scheduler fails, claim written)",
    r.ok === false && r.reason !== "publish-stale" && claimed === true,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
restoreAll();

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
