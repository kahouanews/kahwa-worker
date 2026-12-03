// test-match-dup-2026-11-23.mjs — team-pair match dedup (duplicate-posts
// radical fix, 2026-11-23). The per-article hash dedup cannot catch two
// DIFFERENT articles about the same match: Leeds–Chelsea posted twice
// on 21 Nov (60 min apart), Man Utd–Liverpool posted twice across the
// midnight reset (11 h apart). The fix records the TEAM PAIR of every
// posted match-result story per page for 72 h (kahwa:matches:<page>)
// and checks it at pick time (English feed text) and post time
// (Arabic LLM text). Run: node test-match-dup-2026-11-23.mjs
import {
  extractMatchKey, extractMatchTeams, isMatchStory,
  loadPostedMatches, savePostedMatches, resetPostedMatchesRegistryState,
  normArKey, stripArTeamPrefix, arTeamTokens,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- fixtures: the EXACT live captions of the duplicate pairs ----------
// Pair B (Leeds–Chelsea, 21 Nov): 122113246467518080 (19:35Z) + 122113256133518080 (20:35Z)
const B1 = "خسارة ثقيلة لفريق تشيلسي أمام ليدز\n\nتعرض نادي تشيلسي لهزيمة قاسية بأربعة أهداف مقابل هدف واحد أمام فريق ليدز على ملعبه ستامفورد بريدج. هذه النتيجة وضعت المدرب تشابي ألونسو تحت ضغط كبير في بداية مسيرته.";
const B2 = "فوز تاريخي ليدز يونايتد على تشيلسي\n\nسجل اللاعب نوح أوكافور هدفين ليقود فريقه ليدز يونايتد إلى تحقيق فوز كبير بأربعة أهداف مقابل هدف واحد على حساب تشيلسي. جاء هذا الانتصار في ملعب ستامفورد بريدج ليحقق الفريق فوزه الأول هناك منذ عام ألف وتسعة وتسعين.";
// Pair C (Man Utd–Liverpool, 22–23 Nov): 122113572741518080 (21:35Z) + 122113702503518080 (08:35Z roundup)
const C1 = "هزيمة قاسية لمانشستر يونايتد أمام ليفربول\n\nخسر نادي مانشستر يونايتد بثلاثة أهداف أمام نظيره ليفربول في الدوري الإنجليزي الممتاز لكرة القدم. وتستمر نتائج الفريق السلبية ليبقي في منطقة الهبوط بجدول الترتيب تحت قيادة المدرب ماوريسيو بوكيتينو.";
const C2 = "أبرز محطات الجولة الكروية\n\nسقط مانشستر يونايتد برباعية نظيفة أمام ليفربول في مباراة شهدت طرد اللاعب ليني يورو مبكراً. وأحرز اللاعب دومينيك سوبوسلاي هدفاً من ركلة حرة مباشرة لصالح ليفربول.";
// Pair D (Tottenham presser, NOT a duplicate — must stay unblocked):
// 122113240707518080 (19:05Z 21 Nov) + 122113401363518080 (09:35Z 22 Nov)
const D1 = "مدرب توتنهام يشيد بالمبتدئ لوكا ويليامز-بارنيت\n\nأثنى روبرتو دي زيربي، مدرب توتنهام هوتسبير، على الموهبة الشابة للاعب لوكا ويليامز-بارنيت. وقد جاء هذا الإطراء بعد الأداء المميز الذي قدمه اللاعب وساهم فيه بفوز فريقه بهدفين دون مقابل على إبسويتش تاون.";
const D2 = "مدرب توتنهام يشبه اللاعب ويليامز بارنيت باللاعب لامين يامال\n\nقارن روبرتو دي زيربي، مدرب نادي توتنهام، بين اللاعب لوكا ويليامز بارنيت واللاعب لامين يامال عقب تألقه في مواجهة نادي إيبسويتش. وأدلى دي زيربي بهذه المقارنة بعد الأداء المميز الذي قدمه الشاب ويليامز بارنيت في المباراة.";

// ---------- (1) the two duplicate pairs collide on the exact live text ----------
const b1 = extractMatchKey(B1, "ar"), b2 = extractMatchKey(B2, "ar");
check("Pair B: both Leeds–Chelsea posts yield the same key", b1 !== null && b1 === b2, JSON.stringify([b1, b2]));
check("Pair B key is the Leeds+chelsea pair", b1 === "تشيلسي|ليدس يونايتد", JSON.stringify(b1));
const c1 = extractMatchKey(C1, "ar"), c2 = extractMatchKey(C2, "ar");
check("Pair C: both Man Utd–Liverpool posts yield the same key", c1 !== null && c1 === c2, JSON.stringify([c1, c2]));
check("Pair C key is the Liverpool+Man Utd pair", c1 === "ليفربول|مانشستر يونايتد", JSON.stringify(c1));
check("Pair B key differs from Pair C key", b1 !== c1);
check("Pair C roundup yields the key from its sentence, not the headline", c2 !== null && c2 === c1);
// ---------- (2) the presser pair must NOT be blocked ----------
check("Pair D1 (presser) yields no key", extractMatchKey(D1, "ar") === null, JSON.stringify(extractMatchKey(D1, "ar")));
check("Pair D2 (presser) yields no key", extractMatchKey(D2, "ar") === null, JSON.stringify(extractMatchKey(D2, "ar")));

// ---------- (3) English feed titles (pick-time layer) ----------
check("EN Leeds 4-1 Chelsea yields the same key as the Arabic posts",
  extractMatchKey("Leeds United 4-1 Chelsea: Farke's side stun the Blues at Elland Road", "en") === b1);
check("EN Chelsea 1-4 Leeds (reversed order) yields the same key",
  extractMatchKey("Chelsea 1-4 Leeds United: Okafor double sinks the hosts", "en") === b1);
check("EN Liverpool 4-0 Man Utd yields the same key as the Arabic posts",
  extractMatchKey("Liverpool 4-0 Manchester United: Slot's side thrash Amorim's men at Anfield", "en") === c1);
check("EN 'Man Utd' alias equals 'Manchester United'",
  extractMatchKey("Liverpool 4-0 Man Utd: Slot's side thrash Amorim's men", "en") === c1);
check("EN 'Spurs' alias equals 'Tottenham Hotspur'",
  extractMatchKey("Tottenham 3-1 Man City: Spurs stun the champions", "en") === extractMatchKey("Spurs 3-1 Manchester City: Tottenham stun the champions", "en"));
check("EN Inter Milan vs Atalanta differs from AC Milan vs Inter (Milan derby)",
  extractMatchKey("Inter Milan 2-0 Atalanta: Esposito double seals it", "en") !== extractMatchKey("AC Milan 1-0 Inter: derby delight for the Rossoneri", "en"));
check("EN 'Inter' alone means Inter Milan, 'Milan' alone means AC Milan",
  extractMatchKey("Inter 2-0 Atalanta: Nerazzurri cruise", "en") !== extractMatchKey("Milan 1-0 Inter: Rossoneri win the derby", "en")
  && extractMatchKey("Inter 2-0 Atalanta: Nerazzurri cruise", "en") === extractMatchKey("Inter Milan 2-0 Atalanta: Esposito double seals it", "en"));
check("EN women are distinct from men (Arsenal Women vs Chelsea Women)",
  extractMatchKey("Arsenal Women 2-0 Chelsea Women: Gunners win the derby", "en") !== extractMatchKey("Arsenal 2-0 Chelsea: Gunners win the derby", "en"));

// ---------- (4) the match-story gate: transfer/preview/presser yield no key ----------
check("Transfer story naming two clubs yields no key",
  extractMatchKey("Arsenal want to sign Chelsea's star winger in January, sources say", "en") === null);
check("Arabic transfer story naming two clubs yields no key",
  extractMatchKey("أرسنال يريد التعاقد مع نجم تشيلسي في يناير", "ar") === null);
check("Preview (no result) yields no key",
  extractMatchKey("Liverpool vs Manchester United preview: team news and kick-off time", "en") === null);
check("Arabic preview yields no key",
  extractMatchKey("ليفربول يستضيف مانشستر يونايتد في قمة الجولة", "ar") === null);
check("isMatchStory: result verbs true, transfer/preview false",
  isMatchStory("Leeds United 4-1 Chelsea", "en") && isMatchStory("Chelsea lose to Leeds", "en")
  && !isMatchStory("Arsenal want Chelsea's star", "en") && !isMatchStory("Liverpool vs Man Utd preview", "en")
  && isMatchStory("فوز ليدز على تشيلسي", "ar") && !isMatchStory("أرسنال يريد نجم تشيلسي", "ar"));
check("Distinct FTs must NOT collide (Arsenal–Chelsea vs Tottenham–Man City)",
  extractMatchKey("Arsenal 2-0 Chelsea: Gunners cruise", "en") !== extractMatchKey("Tottenham 3-1 Man City: Spurs stun the champions", "en"));
check("Same player, two different matches must NOT collide",
  extractMatchKey("Haaland scores as Man City beat Arsenal 2-1", "en") !== extractMatchKey("Haaland scores as Man City beat Liverpool 2-1", "en"));
check("A roundup naming 3+ teams in one sentence yields no key (fail open)",
  extractMatchKey("Arsenal beat Chelsea 2-0 while Tottenham drew with Liverpool", "en") === null);

// ---------- (5) Arabic attached prefixes ----------
const tt = arTeamTokens();
check("stripArTeamPrefix: لمانشستر -> مانشستر", stripArTeamPrefix("لمانشستر", tt) === "مانشستر");
check("stripArTeamPrefix: الليفربول -> ليفربول", stripArTeamPrefix("الليفربول", tt) === "ليفربول");
check("stripArTeamPrefix: وتشيلسي -> تشيلسي", stripArTeamPrefix("وتشيلسي", tt) === "تشيلسي");
check("stripArTeamPrefix: ليدز untouched (ل is part of the name)", stripArTeamPrefix("ليدز", tt) === "ليدز");
check("stripArTeamPrefix: الزمالك untouched (ال is part of the name)", stripArTeamPrefix("الزمالك", tt) === "الزمالك");
check("stripArTeamPrefix: فريق untouched", stripArTeamPrefix("فريق", tt) === "فريق");
check("Prefixed pair still extracts (لمانشستر يونايتد أمام ليفربول)",
  extractMatchKey("خسر لمانشستر يونايتد أمام ليفربول بثلاثة أهداف", "ar") === c1);
check("normArKey collapses sibilants (تشيلسي/تشيلصي same)", normArKey("تشيلسي") === normArKey("تشيلصي"));

// ---------- (6) registry round-trip with a fake KV ----------
const store = {};
const fakeEnv = { KAHWA_STATE: { get: async (k) => (k in store ? store[k] : null), put: async (k, v) => { store[k] = v; } } };
const now = Date.now();
const r0 = await loadPostedMatches(fakeEnv, "sports");
check("Registry starts empty", r0.state === "empty" && r0.entries.length === 0, JSON.stringify(r0));
await savePostedMatches(fakeEnv, "sports", [{ m: b1, ts: now }]);
const r1 = await loadPostedMatches(fakeEnv, "sports");
check("Saved pair loads back", r1.state === "ok" && r1.entries.length === 1 && r1.entries[0].m === b1, JSON.stringify(r1));
await savePostedMatches(fakeEnv, "sports", [{ m: b1, ts: now }, { m: c1, ts: now }, { m: "old|pair", ts: now - 73 * 3600 * 1000 }]);
const r2 = await loadPostedMatches(fakeEnv, "sports");
check("Both pairs load back", r2.state === "ok" && r2.entries.length === 2 && r2.entries.some((e) => e.m === b1) && r2.entries.some((e) => e.m === c1), JSON.stringify(r2));
check("Entry older than 72 h is pruned on load (raw KV write, bypassing save)",
  await (async () => { store["kahwa:matches:sports"] = JSON.stringify([{ m: "old|pair", ts: now - 73 * 3600 * 1000 }, { m: b1, ts: now }]); return (await loadPostedMatches(fakeEnv, "sports")).entries.length === 1; })());
check("Entry inside 72 h survives (71 h old)",
  await (async () => { await savePostedMatches(fakeEnv, "sports", [{ m: "fresh|pair", ts: now - 71 * 3600 * 1000 }]); return (await loadPostedMatches(fakeEnv, "sports")).entries.some((e) => e.m === "fresh|pair"); })());
check("Registry key is per page (sports vs haya isolated) — merge semantics: a save keeps the still-valid b1, fresh ts wins",
  await (async () => { await savePostedMatches(fakeEnv, "haya", [{ m: b1, ts: now }]); const s = await loadPostedMatches(fakeEnv, "sports"); const h = await loadPostedMatches(fakeEnv, "haya"); return s.entries.length === 2 && s.entries.some((e) => e.m === b1) && s.entries.some((e) => e.m === "fresh|pair") && h.entries.length === 1 && h.entries[0].m === b1; })());
check("Merge keeps one entry per pair, fresh ts wins",
  await (async () => { await savePostedMatches(fakeEnv, "sports", [{ m: b1, ts: now - 3600 * 1000 }]); const s = await loadPostedMatches(fakeEnv, "sports"); const b = s.entries.filter((e) => e.m === b1); return b.length === 1 && b[0].ts === now && s.entries.some((e) => e.m === "fresh|pair"); })());
// W4-F5 (wave 6, 2026-12-03): the old "corrupt JSON fails open"
// check asserted the bug itself — a corrupt value read as an empty
// registry, which savePostedMatches then wrote back. The contract is
// now fail-closed: state corrupt, the verbatim bytes preserved in KV
// and copied to the quarantine side key, never rewritten with [].
check("Corrupt registry JSON fails CLOSED (state corrupt, value preserved, quarantined)",
  await (async () => {
    resetPostedMatchesRegistryState();
    store["kahwa:matches:sports"] = "{not json";
    const r = await loadPostedMatches(fakeEnv, "sports");
    return r.state === "corrupt" && r.meta.reason === "corrupt_json"
      && store["kahwa:matches:sports"] === "{not json"
      && store["kahwa:matches:sports:quarantine"] === "{not json";
  })());
check("Corrupt registry is NOT rewritten with [] by a save",
  await (async () => {
    await savePostedMatches(fakeEnv, "sports", [{ m: b1, ts: now }]);
    return store["kahwa:matches:sports"] === "{not json";
  })());

// ---------- (7) extractMatchTeams shape (raw extractor: no story gate —
// the gate lives in extractMatchKey; a transfer story names two teams
// here, and only extractMatchKey returns null for it) ----------
check("extractMatchTeams returns a sorted 2-team array or null",
  JSON.stringify(extractMatchTeams("Leeds United 4-1 Chelsea", "en")) === JSON.stringify(["تشيلسي", "ليدس يونايتد"].sort())
  && extractMatchTeams("Arsenal want Chelsea's star", "en") !== null
  && extractMatchKey("Arsenal want Chelsea's star", "en") === null
  && extractMatchTeams("Just one team: Liverpool win", "en") === null);

// ---------- (8) season year ranges are NOT scores (w6w06, 1 Dec 2026) ----------
// A season preview naming two clubs used to mint the SAME match key as
// the real result ("2024-2025 season, Arsenal and Chelsea meet" ->
// ارسنال|تشيلسي), so the preview could block the real result post for
// 72 h. The guard skips only a 4-digit first number: no scoreline in
// any sport starts with 4 digits (max real score is 3 digits, NBA
// 112-98). Two-digit years stay unguarded — "24-25" is also a real
// handball/basketball score. Sibling: trio brief w19-F02 (scorePairsIn
// "2026-27") covers a different function/guard, not this one.
check("EN season preview 2024-2025 yields no key",
  extractMatchKey("Looking ahead to the 2024-2025 season, Arsenal and Chelsea meet in the opener.", "en") === null);
check("EN season preview 2024-25 (2-digit second year) yields no key",
  extractMatchKey("The 2024-25 season kicks off with Arsenal and Chelsea meeting in the opener.", "en") === null);
check("EN year range in one sentence, pair in the next, still yields no key",
  extractMatchKey("The 2024-2025 season is here. Arsenal and Chelsea meet in the opener.", "en") === null);
check("EN isMatchStory: year ranges false, real scores true",
  !isMatchStory("Looking ahead to the 2024-2025 season.", "en") && !isMatchStory("Season 2026-27 fixtures out.", "en")
  && !isMatchStory("Back in 1999-2000, things were different.", "en") && !isMatchStory("The 2024–2025 season.", "en")
  && isMatchStory("Leeds United 4-1 Chelsea", "en") && isMatchStory("Final score 112-98", "en") && isMatchStory("Final score 24-25", "en"));
check("EN real result in the same text as a year range still yields its key",
  extractMatchKey("Season 2024-2025: Arsenal beat Chelsea 2-1.", "en") === "ارسنال|تشيلسي");
check("AR season preview 2024-2025 yields no key",
  extractMatchKey("موسم 2024-2025: الأهلي والزمالك يلتقيان في الافتتاح.", "ar") === null);
check("AR season preview with Arabic-Indic year ٢٠٢٤-٢٠٢٥ yields no key",
  extractMatchKey("موسم ٢٠٢٤-٢٠٢٥: الأهلي والزمالك يلتقيان في الافتتاح.", "ar") === null);
check("AR isMatchStory: year ranges false, real scores true",
  !isMatchStory("موسم 2024-2025 ينطلق في أغسطس", "ar") && !isMatchStory("موسم ٢٠٢٤-٢٠٢٥ ينطلق اليوم", "ar")
  && isMatchStory("فاز الأهلي على الزمالك 2-1", "ar") && isMatchStory("فاز الأهلي على الزمالك ٢-١", "ar"));
check("AR real result still yields its key",
  extractMatchKey("فاز الأهلي على الزمالك 2-1 في القمة.", "ar") === "الاهلي|السمالك");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
