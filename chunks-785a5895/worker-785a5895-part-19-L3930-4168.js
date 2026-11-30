  { en: ["south sudan", "south sudanese"], ar: "جنوب السودان", adj: "الجنوب سوداني" },
  { en: ["sudan", "sudanese"], ar: "السودان", adj: "السوداني" },
  { en: ["niger", "nigerien"], ar: "النيجر", adj: "النيجري" },
  { en: ["france", "french"], ar: "فرنسا", adj: "الفرنسي" },
  { en: ["spain", "spanish"], ar: "إسبانيا", adj: "الإسباني" },
  { en: ["england", "english"], ar: "إنجلترا", adj: "الإنجليزي" },
  { en: ["germany", "german"], ar: "ألمانيا", adj: "الألماني" },
  { en: ["italy", "italian"], ar: "إيطاليا", adj: "الإيطالي" },
  { en: ["portugal", "portuguese"], ar: "البرتغال", adj: "البرتغالي" },
  { en: ["netherlands", "dutch"], ar: "هولندا", adj: "الهولندي" },
  { en: ["belgium", "belgian"], ar: "بلجيكا", adj: "البلجيكي" },
  { en: ["brazil", "brazilian"], ar: "البرازيل", adj: "البرازيلي" },
  { en: ["argentina", "argentine", "argentinian"], ar: "الأرجنتين", adj: "الأرجنتيني" },
  { en: ["uruguay", "uruguayan"], ar: "الأوروغواي", adj: "الأوروغوياني" },
  { en: ["croatia", "croatian"], ar: "كرواتيا", adj: "الكرواتي" },
  { en: ["denmark", "danish"], ar: "الدنمارك", adj: "الدنماركي" },
  { en: ["sweden", "swedish"], ar: "السويد", adj: "السويدي" },
  { en: ["norway", "norwegian"], ar: "النرويج", adj: "النرويجي" },
  { en: ["poland", "polish"], ar: "بولندا", adj: "البولندي" },
  { en: ["switzerland", "swiss"], ar: "سويسرا", adj: "السويسري" },
  { en: ["turkey", "turkish", "türkiye"], ar: "تركيا", adj: "التركي" },
  { en: ["saudi arabia", "saudi"], ar: "السعودية", adj: "السعودي" },
  { en: ["qatar", "qatari"], ar: "قطر", adj: "القطري" },
  { en: ["jordan", "jordanian"], ar: "الأردن", adj: "الأردني" },
  { en: ["iraq", "iraqi"], ar: "العراق", adj: "العراقي" },
  { en: ["palestine", "palestinian"], ar: "فلسطين", adj: "الفلسطيني" },
  { en: ["united states", "usa", "american"], ar: "الولايات المتحدة", adj: "الأمريكي" },
  { en: ["mexico", "mexican"], ar: "المكسيك", adj: "المكسيكي" },
  { en: ["japan", "japanese"], ar: "اليابان", adj: "الياباني" },
  { en: ["south korea", "korean"], ar: "كوريا الجنوبية", adj: "الكوري" },
  { en: ["australia", "australian"], ar: "أستراليا", adj: "الأسترالي" },
];
// Plain Arabic normalization for country matching (tashkeel +
// hamza + ة/ى only — no س-family collapse, so "مصر" stays "مصر").
function normCountryAr(s) {
  return String(s || "").replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");
}
// Accepted normalized forms of a country in Arabic text: the name,
// the (masculine) adjective, and the feminine adjective ("السنغالي"
// / "السنغالية" → "السنغاليه" after normalization).
function countryForms(c) {
  const ar = normCountryAr(c.ar), adj = normCountryAr(c.adj);
  return [ar, adj, adj + "ه"];
}
// Countries named in the source story (title + description, EN or
// AR). Returns a Set of Arabic country names. Two disambiguations:
// "Guinea-Bissau" must not also count as "Guinea", and "South
// Sudan" must not also count as "Sudan".
function detectSourceCountries(item) {
  const raw = (item?.title || "") + " " + slotSourceText(item || {});
  const srcEn = raw.toLowerCase();
  const srcAr = normCountryAr(raw);
  const found = new Set();
  for (const c of NATIONAL_TEAM_COUNTRIES) {
    let hit = false;
    for (const en of c.en) {
      const esc = escapeRegExp(en);
      if (new RegExp(`\\b${esc}(?![-a-z])`).test(srcEn)) { hit = true; break; }
    }
    if (!hit) {
      const forms = countryForms(c);
      const re = (w) => new RegExp(`(?<![\\u0600-\\u06FF])${escapeRegExp(w)}(?![\\u0600-\\u06FF])`);
      if (forms.some((f) => re(f).test(srcAr))) hit = true;
    }
    if (hit) found.add(c.ar);
  }
  if (found.has("غينيا بيساو")) {
    const enLeft = srcEn.replace(/guinea-bissau/g, "");
    const arLeft = srcAr.replace(/غينيا بيساو/g, "");
    const guineaLeft = /\bguinea(?![-a-z])/.test(enLeft) || /(?<![\u0600-\u06FF])غينيا(?![\u0600-\u06FF])/.test(arLeft);
    if (!guineaLeft) found.delete("غينيا");
  }
  if (found.has("جنوب السودان")) {
    const enLeft = srcEn.replace(/south sudan/g, "");
    const arLeft = srcAr.replace(/جنوب السودان/g, "");
    const sudanLeft = /\bsudan(?![-a-z])/.test(enLeft) || /(?<![\u0600-\u06FF])السودان(?![\u0600-\u06FF])/.test(arLeft);
    if (!sudanLeft) found.delete("السودان");
  }
  return found;
}
// National-team country gate (fix 2026-11-25, Sports post
// 122114017071518080): the post said the Paralympic Committee
// announced "المنتخب الوطني" (the national team) squad for the Deaf
// AFCON — naming NO country. On an Algerian page readers read it as
// Algeria, but Algeria is not in the tournament and no Algerian
// announcement exists; the real announcement in that window was
// Senegal's. A national-team story must name its country explicitly
// in the text — never a bare "المنتخب الوطني" unless the story is
// verifiably Algeria's (the source names Algeria and no other
// country). A country named anywhere in the text cures the bare
// reference (the reader can resolve it). Grade C (re-pick, never
// repair). Known limit: a source that names the country only by
// nickname ("the Black Stars") detects no country, so a bare
// reference fails — the cost is one re-pick, never a bad post.
function checkNationalTeamCountry(headline, body, item) {
  const text = normCountryAr((headline || "") + " " + (body || ""));
  const words = text.split(/[^\u0600-\u06FF]+/).filter(Boolean);
  let bare = false;
  for (let i = 0; i + 1 < words.length; i++) {
    if (words[i] !== "المنتخب" || words[i + 1] !== "الوطني") continue;
    const after = words.slice(i + 2, i + 5);
    const named = NATIONAL_TEAM_COUNTRIES.some((c) => countryForms(c).some((f) => after.includes(f)));
    if (!named) { bare = true; break; }
  }
  if (!bare) return { ok: true };
  const namedAny = NATIONAL_TEAM_COUNTRIES.some((c) => countryForms(c).some((f) => words.includes(f)));
  if (namedAny) return { ok: true };
  const src = detectSourceCountries(item);
  if (src.size === 1 && src.has("الجزائر")) return { ok: true };
  return { ok: false, bad: ["national-team-country"] };
}

// Women's-competition qualifier (fix 2026-11-25, Sports post
// 122114119707518080): Crystal Palace WOMEN were docked points in
// the WSL, but the post never said "للسيدات" — readers took it for
// the men's Premier League team. When the source says the story is a
// women's competition (isWomensStory), the Arabic text must say so
// explicitly. A gender-agreement gate cannot see a missing
// qualifier. Grade C (re-pick, never repair).
function checkWomensQualifier(headline, body, item) {
  if (!isWomensStory(item, headline, body)) return { ok: true };
  const text = (headline || "") + " " + (body || "");
  if (/للسيدات|السيدات|النسائية|النسائي/.test(text)) return { ok: true };
  return { ok: false, bad: ["womens-qualifier"] };
}

// Youth-team age label (fix 2026-11-28, Sports post 122115253719518080):
// the breaking writer turned Al Ahly's 2010-born YOUTH girls team
// (فريق الناشئات مواليد 2010) into "فريق السيدات لنسخة عام 2010" —
// a youth-team win posted as a senior women's team win. The source
// carried the label ("مواليد 2010"); the draft dropped it and
// substituted "للسيدات" + "نسخة عام". Two failures, one gate:
// (a) the draft says "نسخة عام" while the source says "مواليد" —
// the edition-for-birth-year substitution seen live; (b) the draft
// keeps no youth label at all while the source names one. Grade C
// (re-pick, never repair): a repair preserves wording literally and
// cannot restore a dropped label. Fail open when the source names
// no youth label.
const YOUTH_LABEL_SRC_RE = /مواليد\s*\d{4}|الناشئين|الناشئات|تحت\s*\d+|U\s?1[79]|U\s?2[013]/;
const YOUTH_LABEL_DRAFT_RE = /مواليد\s*\d{4}|الناشئين|الناشئات|الشباب|تحت\s*\d+|U\s?1[79]|U\s?2[013]/;
function checkYouthLabel(headline, body, item) {
  const src = (item?.title || "") + "\n" + slotSourceText(item || {});
  if (!YOUTH_LABEL_SRC_RE.test(src)) return { ok: true };
  const text = (headline || "") + " " + (body || "");
  if (/نسخة عام/.test(text) && /مواليد/.test(src)) return { ok: false, bad: ["youth-label:edition-for-birth-year"] };
  if (!YOUTH_LABEL_DRAFT_RE.test(text)) return { ok: false, bad: ["youth-label:dropped"] };
  return { ok: true };
}

// Stale-roundup contradiction (fix 2026-11-25, Sports post
// 122114160069518080): the post reported Deniz Gül's 77' goal for
// Galatasaray AND, in the same post, that a goalless draw
// "dominated" Galatasaray–Villa after 75 minutes — a stale 0-0
// snapshot mixed with the newer goal. There is no separate roundup
// builder: the post is composed by the slot/breaking LLM writer from
// a multi-match feed item, so the fix is a consistency gate on the
// composed text, grounded in the source: a goalless claim about a
// match the source reports a goal for is stale. Pair-scoped (a
// genuinely goalless match in the same roundup still passes), and a
// first-half goalless line ("انتهى الشوط الأول بالتعادل السلبي") is
// exempt — a halftime state is legitimately goalless even when the
// match later had goals. Grade C (re-pick, never repair). Known
// limit: a source that reports the goal in a clause naming no teams
// (a minute-by-minute live blog) fails open — the cost is a missed
// catch, not a false positive.
const GOALLESS_RE = /(التعادل السلبي|تعادل سلبي|تعادل دون أهداف|تعادل بدون أهداف|بدون أهداف|دون أهداف)/;
const GOAL_WORDS_EN = /\b(goal|goals|scored|scores|scoring|header|winner|beat|beats|beaten|won|victory)\b/i;
const GOAL_WORDS_AR = /سجل|سجلت|أحرز|أحرزت/;
function clauseGoalEvidence(clause) {
  if (scorePairsIn(clause).some((p) => p.a + p.b > 0)) return true;
  if (GOAL_WORDS_EN.test(clause) || GOAL_WORDS_AR.test(clause)) return true;
  return false;
}
function checkGoallessContradiction(headline, body, item) {
  const text = (headline || "") + "\n" + (body || "");
  const clauses = text.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  const src = (item?.title || "") + "\n" + slotSourceText(item || {});
  const srcClauses = src.split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
  for (let ci = 0; ci < clauses.length; ci++) {
    const cl = clauses[ci];
    if (!GOALLESS_RE.test(cl)) continue;
    if (/الشوط الأول/.test(cl)) continue; // halftime state — exempt
    const pair = extractMatchTeams(cl, "ar");
    if (!pair) continue; // cannot scope the claim — fail open
    const key = pair[0] + "|" + pair[1];
    // (a) the same clause also reports a goal for the pair, or (b)
    // another clause of the composed text does, or (c) the source does.
    const goalClauses = clauses.filter((_, i) => i !== ci);
    if (clauseGoalEvidence(cl.replace(GOALLESS_RE, ""))) return { ok: false, bad: ["goalless:" + key] };
    for (const other of goalClauses) {
      const op = extractMatchTeams(other, "ar");
      if (op && op[0] + "|" + op[1] === key && clauseGoalEvidence(other)) return { ok: false, bad: ["goalless:" + key] };
    }
    for (const scl of srcClauses) {
      const sp = extractMatchTeams(scl, "en") || extractMatchTeams(scl, "ar");
      if (sp && sp[0] + "|" + sp[1] === key && clauseGoalEvidence(scl)) return { ok: false, bad: ["goalless:" + key] };
    }
  }
  return { ok: true };
}

// Current-scores freshness (fix 2026-11-25, Sports post 122114400597518080):
// "تشير النتائج الحالية إلى تقدم برشلونة على صباح بهدف مقابل لا شيء،
// وتعادل سلافيا براغ مع فياريال بدون أهداف" — STALE. At post time
// (20:05 CET) the live scores were Sabah 0–4 Barcelona (goals 31'/51'/
// 55'/60') and Slavia–Villarreal 0–1; the writer presented HT scores
// as "current". A "current results" claim is only as fresh as its
// source: when the body frames scores as current AND the source item
// is older than 15 minutes at post time, the scores cannot be trusted
// as current. Fires ONLY on "النتائج الحالية"/"النتائج حتى الآن" + at
// least one score (a digit pair, or a worded score phrase — the live
// post's scores were worded, not digitised) + pubDate > 15 min old.
// Missing/unparseable pubDate → FAIL (fail-closed, radical fix
// 2026-11-26 audit A H9: a "current results" claim from an undated
// source is unverifiable). Grade C (re-pick, never repair). nowMs is
// an optional post-time override (tests);
// production callers omit it and the gate uses Date.now().
const WORDED_SCORE_RE = /(بهدف مقابل|بهدفين مقابل|بثلاثة أهداف مقابل|بدون أهداف|دون أهداف|تعادل سلبي|التعادل السلبي|بهدف نظيف|بهدفين نظيفين)/;
function checkCurrentScoresFreshness(headline, body, item, nowMs) {
  const text = (headline || "") + " " + (body || "");
  if (!/النتائج الحالية|النتائج حتى الآن/.test(text)) return { ok: true };
  if (scorePairsIn(text).length === 0 && !WORDED_SCORE_RE.test(text)) return { ok: true };
  const pub = Date.parse(item?.pubDate || "");
  if (Number.isNaN(pub)) return { ok: false, bad: ["stale:current-scores-undated"] };
  const now = nowMs || Date.now();
  if (now - pub > 15 * 60 * 1000) return { ok: false, bad: ["stale:current-scores"] };
  return { ok: true };
}

// Headline–body current-situation coverage (fix 2026-11-25, Sports post
// 122114395185518080): the headline promised Garnacho's CURRENT
// situation at Aston Villa; the body was history only (Nov 2023, May
// 2024) — the verified current facts (season-long loan from Chelsea,
// frozen out, 95 min in 7 apps, left out of the UCL squad vs
// Galatasaray 24 Nov) were nowhere in it. When the headline promises
// the present ("الحالية", "وضعيته"), the body must carry at least one
// current-status marker. Matching is token-based (whole word, or the
// word starting with the marker, after ال/prefix stripping) so "تأخر"
// does not match "آخر". Known false-positive risk: a body that states