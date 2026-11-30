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