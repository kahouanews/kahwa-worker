  { en: ["guinea", "guinean"], ar: "غينيا", adj: "الغيني" },
  { en: ["burkina faso", "burkinabe"], ar: "بوركينا فاسو", adj: "البوركينابي" },
  { en: ["zambia", "zambian"], ar: "زامبيا", adj: "الزامبي" },
  { en: ["angola", "angolan"], ar: "أنغولا", adj: "الأنغولي" },
  { en: ["gabon", "gabonese"], ar: "الغابون", adj: "الغابوني" },
  { en: ["liberia", "liberian"], ar: "ليبيريا", adj: "الليبيري" },
  { en: ["guinea-bissau", "bissau-guinean"], ar: "غينيا بيساو", adj: "الغيني بيساو" },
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