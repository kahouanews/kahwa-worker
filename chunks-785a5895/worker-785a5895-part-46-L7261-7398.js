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