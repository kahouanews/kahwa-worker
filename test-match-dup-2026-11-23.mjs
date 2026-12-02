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
  loadPostedMatches, savePostedMatches,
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
check("Registry starts empty", Array.isArray(r0) && r0.length === 0);
await savePostedMatches(fakeEnv, "sports", [{ m: b1, ts: now }]);
const r1 = await loadPostedMatches(fakeEnv, "sports");
check("Saved pair loads back", r1.length === 1 && r1[0].m === b1, JSON.stringify(r1));
await savePostedMatches(fakeEnv, "sports", [{ m: b1, ts: now }, { m: c1, ts: now }, { m: "old|pair", ts: now - 73 * 3600 * 1000 }]);
const r2 = await loadPostedMatches(fakeEnv, "sports");
check("Both pairs load back", r2.length === 2 && r2.some((e) => e.m === b1) && r2.some((e) => e.m === c1), JSON.stringify(r2));
check("Entry older than 72 h is pruned on load (raw KV write, bypassing save)",
  await (async () => { store["kahwa:matches:sports"] = JSON.stringify([{ m: "old|pair", ts: now - 73 * 3600 * 1000 }, { m: b1, ts: now }]); return (await loadPostedMatches(fakeEnv, "sports")).length === 1; })());
check("Entry inside 72 h survives (71 h old) — and the save keeps the stored entry (merge, not replace)",
  await (async () => { await savePostedMatches(fakeEnv, "sports", [{ m: "fresh|pair", ts: now - 71 * 3600 * 1000 }]); const s = await loadPostedMatches(fakeEnv, "sports"); return s.some((e) => e.m === "fresh|pair") && s.some((e) => e.m === b1); })());
check("Registry key is per page (sports vs haya isolated)",
  await (async () => { await savePostedMatches(fakeEnv, "haya", [{ m: b1, ts: now }]); const s = await loadPostedMatches(fakeEnv, "sports"); const h = await loadPostedMatches(fakeEnv, "haya"); return s.length === 2 && s.some((e) => e.m === b1) && s.some((e) => e.m === "fresh|pair") && h.length === 1 && h[0].m === b1; })());
// Trio Q5 (APPLY20, Opus): same pair, freshest ts wins.
check("merge: same pair, freshest ts wins",
  await (async () => { store["kahwa:matches:sports"] = JSON.stringify([{ m: b1, ts: now - 5 * 3600 * 1000 }]); await savePostedMatches(fakeEnv, "sports", [{ m: b1, ts: now }]); const s = await loadPostedMatches(fakeEnv, "sports"); return s.length === 1 && s[0].m === b1 && s[0].ts === now; })());
// Trio Q5 (APPLY20, Opus): a KV read failure skips the write — the
// registry is left untouched instead of being wiped by a merge over [].
check("merge: KV read failure skips the write (registry untouched)",
  await (async () => { store["kahwa:matches:sports"] = JSON.stringify([{ m: b1, ts: now }]); const throwingEnv = { KAHWA_STATE: { get: async () => { throw new Error("kv down"); }, put: async (k, v) => { store[k] = v; } } }; await savePostedMatches(throwingEnv, "sports", [{ m: "fresh|pair", ts: now }]); const s = await loadPostedMatches(fakeEnv, "sports"); return s.length === 1 && s[0].m === b1; })());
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
check("extractMatchKey keys the result sentence, not an earlier transfer sentence",
  extractMatchKey("Arsenal want Chelsea star. Liverpool beat Everton 2-0.", "en") === extractMatchKey("Liverpool beat Everton 2-0.", "en")
  && extractMatchKey("Arsenal want Chelsea star. Liverpool beat Everton 2-0.", "en") !== null);

// ---------- (8) trio Q3 (APPLY20): bare words need corroboration ----------
// Opus test table + GPT-6.2 cases + the canonical Arabic phrasings.
check("Q3 EN: \"Draw 2-2 at the Bernabeu\" (scoreline) is a match story", isMatchStory("Draw 2-2 at the Bernabeu", "en") === true);
check("Q3 EN: \"Bayern win the race to sign X\" (transfer) is not", isMatchStory("Bayern win the race to sign X", "en") === false);
check("Q3 EN: \"Winger set for 3-year deal, win-win says agent\" is not", isMatchStory("Winger set for 3-year deal, win-win says agent", "en") === false);
check("Q3 EN: \"Beats Chelsea\" (strong verb, no score) is", isMatchStory("Beats Chelsea", "en") === true);
check("Q3 EN: \"City beats Chelsea\" (strong verb) is", isMatchStory("City beats Chelsea", "en") === true);
check("Q3 EN: \"Arsenal lost the race to sign X\" (lost-family rumour) is not", isMatchStory("Arsenal lost the race to sign X", "en") === false);
check("Q3 EN: \"Liverpool win the derby\" (weak + match noun) is", isMatchStory("Liverpool win the derby", "en") === true);
check("Q3 EN: \"Chelsea lose to Leeds\" (loss-to phrasing) is", isMatchStory("Chelsea lose to Leeds", "en") === true);
check("Q3 EN: transfer story without a result word is not", isMatchStory("Arsenal want Chelsea's star", "en") === false);
check("Q3 AR: \"فوز الأهلي 3-1 على الزمالك\" (scoreline) is a match story", isMatchStory("فوز الأهلي 3-1 على الزمالك", "ar") === true);
check("Q3 AR: \"فاز الأهلي على الزمالك\" (canonical win phrasing) is", isMatchStory("فاز الأهلي على الزمالك", "ar") === true);
check("Q3 AR: \"تعادل مانشستر سيتي مع ليفربول بهدف لمثله\" (canonical draw phrasing) is", isMatchStory("تعادل مانشستر سيتي مع ليفربول بهدف لمثله", "ar") === true);
check("Q3 AR: \"تغلب ليفربول على تشيلسي\" (strong verb) is", isMatchStory("تغلب ليفربول على تشيلسي", "ar") === true);
check("Q3 AR: \"أهداف ليفربول في سوق الانتقالات\" (targets, not goals) is not", isMatchStory("أهداف ليفربول في سوق الانتقالات", "ar") === false);
check("Q3 AR: \"سقطت صفقة انتقال النجم\" (deal collapsed) is not", isMatchStory("سقطت صفقة انتقال النجم", "ar") === false);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
