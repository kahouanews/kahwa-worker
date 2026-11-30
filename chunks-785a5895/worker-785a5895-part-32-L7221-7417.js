const SLOT_RESULT_VERBS = ["beat", "beats", "beaten", "win", "wins", "won", "drew", "drawn", "lost", "lose", "loses", "return", "returns", "returned", "scores", "scored", "nets", "netted", "sink", "sinks", "thrash", "thrashes", "thrashed", "demolish", "demolishes", "stun", "stuns", "stunned", "seal", "seals", "sealed", "فاز", "فازت", "يفوز", "خسر", "خسرت", "يخسر", "تعادل", "يتعادل", "عاد", "يعود", "يسجل", "سجل", "يهزم", "يتغلب", "يحسم", "حسم"];
// Scoring verbs (fix 2026-11-21, slot-empty): a result told as
// "X scores twice" earned nothing — "scores" was no signal. Bare
// "net"/"edge" are deliberately NOT here: substrings of
// "internet"/"network" and "knowledge"/"pledges".
const SLOT_ANNOUNCE_VERBS = ["announce", "announces", "announced", "confirm", "confirms", "confirmed", "join", "joins", "joined", "agree", "agrees", "agreed", "admits", "admit", "ruled out", "out for", "يعلن", "أعلن", "أعلنت", "تعلن", "يوقع", "وقّع", "ينضم", "انضم", "سيغيب", "يغيب", "يغيب عن", "سيفوت"];
// Transfer (fix 2026-11-20, scorer-gaps): a signing used to earn only the
// +15 announce-verb point ("التعاقد"/"تعاقد" sat in SLOT_ANNOUNCE_VERBS),
// so "ريال مدريد يتعاقد مع مبابي" scored 15 + 5 club = 20 and the slot
// skipped a real transfer story. Transfers are hard news: their own
// +20 signal, so a transfer + a named club/team reaches the 25 threshold
// on its own. "signed"/"signing"/"وقع عقد" moved here from the announce
// list (same words, one home — no double count). Bare "sign" was dropped
// from the announce list: it is a substring of "signing"/"signed", so one
// word earned both +15 and +20. "signs" lives here instead. Note "يتعاقد" matches
// "تعاقد" as a substring, and "انتقل إلى" needs the full phrase so a
// bare "انتقل" (moved on, as in a match report) does not fire.
const SLOT_TRANSFER_VERBS = ["التعاقد", "تعاقد", "يتعاقد", "وقع عقد", "يوقع عقد", "انتقال", "ينتقل", "انتقل إلى", "signs", "signing", "signed", "transfer", "transfers", "transferred"];
// Accusation (fix 2026-11-20, scorer-gaps): the Shevchenko/Mudryk story
// ("Shevchenko accuses Mudryk camp of 'baseless slander'") scored 0 —
// "accuses" matched no signal list. A named-person accusation is hard
// news: +20 for the accusation verb, +10 more when a named person is
// present (hasNamedPerson, below). A bare accusation with no named person
// (e.g. "club accuses referee") scores 20 and still needs a club/digit
// to reach 25 — deliberately, so rumour-ish claims do not pass alone.
const SLOT_ACCUSE_VERBS = ["accuses", "accused", "accusation", "اتهام", "يتهم", "اتهم", "اتهمت"];
// Reporting verbs / event nouns / news entities / tech launches
// (fix 2026-11-21, slot-empty): the F1 scorer was English-sports-
// centric — a plain fresh Arabic hard-news headline scored 0, so
// every News slot on 21 Nov went empty (e.g. "إيران تقول إنّ
// محادثات الوساطة مع قطر مستمرة…" = 0). A reporting verb is +15,
// an event noun +10, a named country/institution +5, a tech-launch
// verb +20. Deliberately NOT in these lists: "اتفاق" and "قمة"
// (they would re-pin the F1 test fixtures' exact scores), company
// names (Apple/آبل would re-pin F1 scenario 11), "الاتحاد
// الأوروبي" (would re-pin scenario 7), and English "injury" (the
// ghost feature would gain a fact). Banned names are never
// entities — banned items are skipped before scoring.
const SLOT_REPORT_VERBS = ["يقول", "تقول", "قال", "أكد", "كشف", "حذر", "أشار", "نفى", "أدان", "دعا", "أصدر", "قرر", "وافق", "رفض", "أضاف", "says", "said", "reveals", "warns", "urges", "declares"];
// Tech-event nouns (radical fix 2026-11-21, Haya starved): a hack /
// breach / outage IS a news event, but the slot scorer had no signal
// for it — fresh TechCrunch headlines ("Trump says reported FBI
// database hack is 'not good'", 21 Nov) scored 15 and never reached
// the 25 threshold. "data leak" (not bare "leak") — bare "leak" would
// match "leaked" in a feature title and inflate it. Single line: the
// test-slot harness extracts this const by its first line.
const SLOT_EVENT_NOUNS = ["محادثات", "مفاوضات", "هجوم", "انفجار", "إصابة", "قتلى", "اشتباكات", "قصف", "غارة", "زلزال", "مؤتمر", "انتخابات", "حكم", "عقوبات", "صواريخ", "attack", "explosion", "blast", "injured", "killed", "clashes", "strikes", "airstrike", "earthquake", "summit", "conference", "election", "verdict", "sanctions", "missiles", "talks", "negotiations", "hack", "hacked", "hacking", "hacker", "breach", "breached", "cyberattack", "cyber attack", "ransomware", "malware", "vulnerability", "data leak", "outage", "اختراق", "اخترق", "مخترق", "قرصنة", "تسريب", "تسرب", "ثغرة", "ثغرات", "هجوم سيبراني", "هجوم إلكتروني", "برمجية خبيثة", "انقطاع"];
const SLOT_NEWS_ENTITIES = ["إيران", "سوريا", "لبنان", "اليمن", "السودان", "ليبيا", "العراق", "فلسطين", "أوكرانيا", "روسيا", "الأمم المتحدة", "الناتو", "البنك المركزي", "Iran", "Syria", "Lebanon", "Yemen", "Sudan", "Libya", "Iraq", "Palestine", "Ukraine", "Russia", "United Nations", "NATO", "central bank"];
const SLOT_TECH_VERBS = ["يطلق", "تطلق", "يطرح", "launches", "unveils", "releases", "rolls out", "debuts", "ships"];
// Stopwords for hasNamedPerson: capitalized words that are competitions,
// outlets or generic title words, not person names.
const SLOT_NAME_STOPWORDS = new Set(["the", "a", "an", "in", "on", "at", "for", "of", "and", "to", "from", "with", "premier", "league", "cup", "world", "champions", "nations", "europa", "football", "live", "breaking", "uefa", "fifa", "caf"]);
const SLOT_OFFICIAL_MARKERS = ["official", "officially", "رسمي", "رسمياً", "رسميا"];
const SLOT_KNOCKOUT_MARKERS = ["ربع النهائي", "ربع نهائي", "نصف النهائي", "نصف نهائي", "quarter-final", "semi-final", "knockout"];
const SLOT_TOP_COMPETITIONS = ["دوري الأمم", "nations league", "كأس الأمم", "afcon", "كأس العالم", "world cup", "دوري أبطال أوروبا", "champions league", "ucl"];
const SLOT_DRAW_MARKERS = ["قرعة", "draw"];
const SLOT_EXPLAINER_MARKERS = ["why", "how", "what", "inside", "rise of", "predictions", "analysis", "10 things", "look out for", "لماذا", "كيف", "داخل", "توقعات", "تحليل"];

// Named-person heuristic (fix 2026-11-20, scorer-gaps): Latin-script
// titles only — Arabic has no capitalisation, so an Arabic accusation
// earns the +20 accusation point and reaches 25 only with a club/digit
// (known limitation, documented in scorer-gaps-VERIFY.md). Counts
// capitalised words that are not competitions/outlets/generic title
// words; two or more means a person is named. The bonus only ever fires
// together with an accuse verb, so a feature title that merely names two
// clubs ("Arsenal 'have ingredients' but Europe's elite...") is unaffected.
function hasNamedPerson(title) {
  const t = String(title || "").trim();
  if (!t) return false;
  const words = t.replace(/[^A-Za-zÀ-ÿ'’-]/g, " ").split(/\s+/).filter(Boolean);
  let names = 0;
  for (const w of words) {
    const clean = w.replace(/^['"‘’]+|['"’]+$/g, "");
    if (clean.length < 2) continue;
    if (clean[0] === clean[0].toLowerCase()) continue;
    if (SLOT_NAME_STOPWORDS.has(clean.toLowerCase())) continue;
    names++;
  }
  return names >= 2;
}

// Arabic diacritics (tashkeel) break substring matching: "حذّر" does
// not contain "حذر" because the shadda sits between ذ and ر, so a
// shadda'd reporting verb earned nothing (the live COP31 item scored
// 20 instead of 35). Strip tashkeel before scoring so a diacritised
// verb still fires its signal. Pure function, no behaviour change
// for undiacritised text (the F1 fixtures are unaffected).
function stripDiacritics(s) { return String(s || "").replace(/[\u064B-\u0652\u0670]/g, ""); }

// "draw" is deliberately NOT a result verb: a live-blog title such as
// "Nations League draw; Premier League news" would otherwise score
// like a result. It only earns the small draw-event +10 below.
function scoreSlotItem(it) {
  const text = stripDiacritics(((it.title || "") + " " + (it.description || "")).toLowerCase());
  const title = (it.title || "").toLowerCase().trim();
  const desc = (it.description || "").toLowerCase().trim();
  const has = (...terms) => terms.some((w) => text.includes(w.toLowerCase()));
  let score = 0; const reasons = [];
  const add = (n, why) => { score += n; reasons.push(why); };
  if (SLOT_SCORE_RE.test(text)) add(30, "score");
  if (has(...SLOT_RESULT_VERBS)) add(15, "result-verb");
  if (has(...SLOT_ANNOUNCE_VERBS)) add(15, "announce-verb");
  if (has(...SLOT_TRANSFER_VERBS)) add(20, "transfer");
  if (has(...SLOT_ACCUSE_VERBS)) { add(20, "accusation"); if (hasNamedPerson(it.title || "")) add(10, "named-person"); }
  if (has(...SLOT_REPORT_VERBS)) add(15, "report-verb");
  if (has(...SLOT_EVENT_NOUNS)) add(10, "event-noun");
  if (has(...SLOT_NEWS_ENTITIES)) add(5, "news-entity");
  if (has(...SLOT_TECH_VERBS)) add(20, "tech-launch");
  if (has(...SLOT_OFFICIAL_MARKERS)) add(15, "official");
  if (SLOT_DIGIT_RE.test(text)) add(10, "digit");
  if (has(...SLOT_KNOCKOUT_MARKERS)) add(15, "knockout");
  if (has(...SLOT_TOP_COMPETITIONS)) add(10, "top-competition");
  if (has(...SLOT_DRAW_MARKERS)) add(10, "draw");
  if (BREAKING_BIG_CLUBS.some((c) => text.includes(c.toLowerCase())) ||
      BREAKING_NATIONAL_TEAMS.some((c) => text.includes(c.toLowerCase()))) add(5, "club-team");
  if (it.corroborated) add(10, "corroborated");
  // Feature penalties: quote-led / first-person titles, explainer
  // markers, and question titles/descriptions are not news.
  if (title.startsWith("'") || title.startsWith('"') || title.startsWith("‘") ||
      text.includes("i felt") || text.includes("i was") || text.includes("i'm ")) add(-20, "quote-led");
  if (has(...SLOT_EXPLAINER_MARKERS)) add(-20, "explainer");
  if (title.endsWith("?") || desc.endsWith("?") || text.includes("what's it like")) add(-15, "question");
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

// Source-facts gate: does the picked item contain at least one
// concrete news fact (a digit, a score, a news verb, or a named
// knockout stage + top competition)? The ghost teaser fails every
// branch — the LLM must never be asked to invent facts from it.
function hasConcreteFact(it) {
  const text = stripDiacritics(((it.title || "") + " " + (it.description || "")).toLowerCase());
  if (SLOT_DIGIT_RE.test(text)) return true;
  if (SLOT_SCORE_RE.test(text)) return true;
  const has = (...terms) => terms.some((w) => text.includes(w.toLowerCase()));
  if (has(...SLOT_RESULT_VERBS) || has(...SLOT_ANNOUNCE_VERBS) || has(...SLOT_TRANSFER_VERBS) || has(...SLOT_ACCUSE_VERBS) || has(...SLOT_REPORT_VERBS) || has(...SLOT_EVENT_NOUNS) || has(...SLOT_NEWS_ENTITIES) || has(...SLOT_TECH_VERBS)) return true;
  if (has(...SLOT_KNOCKOUT_MARKERS) && has(...SLOT_TOP_COMPETITIONS)) return true;
  return false;
}
// ------------------------------------------------------------------
// Keenable search fallback (2026-11-22, item 40 replacement).
// No Tavily call site exists in this worker (Tavily is VM-side agent
// tooling only); Keenable is the worker's search leg, tried AFTER the
// RSS feeds yield no pick, through the SAME scorer/age/facts gates
// (see pickFreshItem below). Free tier: 100,000 requests/month,
// resets Dec 21, 2026; key KEENABLE_API_KEY (secret). A 402 means
// the allowance is exhausted: log and STOP — never top up, never
// retry, never fall back to the keyless /v1/search/public endpoint
// (its per-IP quota is shared). At most one call per empty slot.
// ------------------------------------------------------------------
const KEENABLE_SEARCH_URL = "https://api.keenable.ai/v1/search";
const KEENABLE_QUERIES = {
  news: "آخر الأخبار العاجلة",
  sports: "آخر أخبار كرة القدم",
  tech: "آخر أخبار التكنولوجيا",
};
async function searchKeenable(env, page) {
  const key = env.KEENABLE_API_KEY || "";
  if (!key) { log("search_keen_skip", { page, reason: "no key" }); return []; }
  const category = pageToCategory(page);
  const query = KEENABLE_QUERIES[category] || KEENABLE_QUERIES.news;
  try {
    const res = await fetch(KEENABLE_SEARCH_URL, { method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", "User-Agent": "kahwa-worker/1.0" },
      body: JSON.stringify({ query, mode: "realtime", max_results: 5 }),
      signal: AbortSignal.timeout(10000) });
    if (res.status === 402) { log("search_keen_402", { page, reason: "allowance exhausted, leg stopped" }); return []; }
    if (!res.ok) { log("search_keen_fail", { page, status: res.status }); return []; }
    const body = await res.json();
    const results = Array.isArray(body.results) ? body.results : [];
    // 2026-11-26 (radical freshness fix, audit A H2): the raw
    // published_at values were never logged, so a systematic
    // fabrication (e.g. fetch/index time stamped as publish time)
    // would be invisible. Log the first 3, truncated, so a bad
    // date is observable in the tail. Log-only change.
    log("search_keen_used", { page, query, count: results.length,
      published_at: results.slice(0, 3).map((r) => String(r?.published_at || "").slice(0, 40)) });
    return results
      .filter((r) => r && r.url && r.title)
      .map((r) => ({ title: String(r.title), link: String(r.url), guid: String(r.url),
        description: String(r.snippet || r.description || ""), pubDate: String(r.published_at || ""),
        sourceName: "Keenable بحث" }));
  } catch (e) {
    log("search_keen_fail", { page, reason: String((e && e.message) || e).slice(0, 120) });
    return [];
  }
}

// ------------------------------------------------------------------
// Serper search fallback (2026-11-22, third leg after Keenable).
// Failover order: RSS feeds -> Keenable -> Serper, tried ONLY when
// feeds AND Keenable yield no pick, through the SAME scorer/age/
// facts gates (see pickFreshItem below). Free tier: 2,500 credits
// at signup, 1 credit per call, expires after 6 months of inactivity;
// key SERPER_API_KEY (secret). A 402/403 means the allowance is
// exhausted (or the key revoked): log and STOP — never top up, never
// retry. At most one call per empty slot.
// ENDPOINT NOTE (verified live 2026-11-22): the /search endpoint was