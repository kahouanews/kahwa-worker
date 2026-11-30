  { id: "worldcup", aliases: ["world cup"] },
  { id: "championsleague", aliases: ["champions league"] },
  { id: "europaleague", aliases: ["europa league"] },
  { id: "premierleague", aliases: ["premier league"] },
  { id: "seriea", aliases: ["serie a"] },
  { id: "bundesliga", aliases: ["bundesliga"] },
  { id: "ligue1", aliases: ["ligue 1"] },
  { id: "laliga", aliases: ["la liga", "laliga"] },
  { id: "fifa", aliases: ["fifa"] },
  { id: "uefa", aliases: ["uefa"] },
  { id: "caf", aliases: ["caf"] },
  { id: "cas", aliases: ["court of arbitration for sport", "court of arbitration"] },
  { id: "wada", aliases: ["wada"] },
  { id: "ioc", aliases: ["ioc"] },
  { id: "fifpro", aliases: ["fifpro"] },
  { id: "fa", aliases: ["the fa", "football association"] },
];
const STORY_ORGS_AR = [
  { id: "worldcup", aliases: ["كأس العالم"] },
  { id: "championsleague", aliases: ["دوري أبطال أوروبا"] },
  { id: "europaleague", aliases: ["الدوري الأوروبي"] },
  { id: "premierleague", aliases: ["الدوري الإنجليزي"] },
  { id: "seriea", aliases: ["الدوري الإيطالي"] },
  { id: "bundesliga", aliases: ["الدوري الألماني"] },
  { id: "ligue1", aliases: ["الدوري الفرنسي"] },
  { id: "laliga", aliases: ["الدوري الإسباني"] },
  { id: "fifa", aliases: ["الاتحاد الدولي لكرة القدم", "الاتحاد الدولي", "فيفا"] },
  { id: "uefa", aliases: ["الاتحاد الأوروبي لكرة القدم", "الاتحاد الأوروبي", "يويفا"] },
  { id: "caf", aliases: ["الاتحاد الأفريقي", "الكاف"] },
  { id: "afc", aliases: ["الاتحاد الآسيوي"] },
  { id: "cas", aliases: ["محكمة التحكيم الرياضية"] },
  { id: "ioc", aliases: ["اللجنة الأولمبية"] },
];

// Subject stopwords: capitalised words that are not person names
// (months, weekdays, countries, cities, generic football nouns).
const STORY_SUBJECT_STOP = new Set(["the", "a", "an", "in", "on", "at", "for", "of", "and", "to", "from", "with", "club", "team", "star", "player", "deal", "move", "signing", "official", "confirmed", "breaking", "news", "report", "reports", "sources", "source", "window", "summer", "winter", "season", "league", "cup", "final", "match", "game", "football", "soccer", "years", "year", "old", "former", "new", "world", "champions", "premier", "europa", "transfer", "contract", "injury", "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "france", "england", "spain", "italy", "germany", "brazil", "argentina", "portugal", "netherlands", "belgium", "scotland", "wales", "london", "madrid", "paris", "munich", "milan", "turin", "barcelona", "manchester", "liverpool"]);

// All event classes whose patterns match the text (sorted).
function storyClasses(text) {
  const t = String(text || "");
  if (!t.trim()) return [];
  const arView = normArKey(t);
  const found = [];
  for (const cls of STORY_EVENT_CLASSES) {
    let hit = false;
    for (const re of cls.en) if (re.test(t)) { hit = true; break; }
    if (!hit) for (const pat of cls.ar) if (arView.includes(normArKey(pat))) { hit = true; break; }
    if (hit) found.push(cls.id);
  }
  return found.sort();
}

// Earliest org alias in a normalised view (Latin views are space
// padded so "caf" never matches inside another word; Arabic views
// are matched bare because attached prefixes glue onto words).
function firstOrgId(view, padded, orgs) {
  let best = null;
  for (const org of orgs) {
    for (const alias of org.aliases) {
      const needle = padded ? " " + alias + " " : alias;
      const idx = view.indexOf(needle);
      if (idx >= 0 && (best === null || idx < best.idx)) best = { id: org.id, idx };
    }
  }
  return best ? best.id : null;
}

// Every team id named in the text (either script), via the same
// longest-phrase scan as extractMatchTeams — but any count, not
// exactly two. 0 or 3+ teams = no single entity (roundup).
function extractStoryTeams(text) {
  const found = new Map();
  for (const lang of ["en", "ar"]) {
    let toks = lang === "ar" ? toksAr(text) : toksLatin(text);
    if (lang === "ar") { const tt = arTeamTokens(); toks = toks.map((t) => stripArTeamPrefix(t, tt)); }
    if (toks.length < 2) continue;
    const idx = matchIndex(lang);
    const used = new Array(toks.length).fill(false);
    for (let i = 0; i < toks.length; i++) {
      if (used[i]) continue;
      const cands = idx.get(toks[i]);
      if (!cands) continue;
      for (const [pt, id] of cands) {
        if (i + pt.length > toks.length) continue;
        if (used.slice(i, i + pt.length).some(Boolean)) continue;
        let ok = true;
        for (let j = 0; j < pt.length; j++) if (toks[i + j] !== pt[j]) { ok = false; break; }
        if (!ok) continue;
        for (let j = 0; j < pt.length; j++) used[i + j] = true;
        if (!found.has(id)) found.set(id, true);
        break;
      }
    }
  }
  return [...found.keys()].sort();
}

// Fallback entity: a multi-word capitalised phrase or an acronym in
// the English title ("Kylian Mbappe", "FIFA"). Single capitalised
// words are never entities — a sentence-initial word is capitalised
// by position, not by being a name.
function capitalizedEntity(title) {
  const t = String(title || "");
  const phrases = t.match(/\b[A-Z][a-z]{2,}(?: [A-Z][a-z]{2,})+\b/g) || [];
  const acronyms = t.match(/\b[A-Z]{3,}\b/g) || [];
  const STOP = new Set(["the", "breaking", "live", "world", "champions", "premier", "league", "cup", "europa", "nations", "football"]);
  for (const p of phrases) {
    const low = p.toLowerCase();
    if (STOP.has(low.split(" ")[0])) continue;
    return low;
  }
  for (const a of acronyms) {
    const low = a.toLowerCase();
    if (STOP.has(low)) continue;
    return low;
  }
  return null;
}

// The WHO of a story: first org named in the title, else first org
// in the whole text, else the team(s) named, else a capitalised
// proper-noun phrase. Title-first so an incidental mention in the
// title ("files related to World Cup selloff") never wins.
function storyEntity(text, title) {
  const t = String(text || "");
  const titleStr = String(title || "");
  const hasAr = /[\u0600-\u06FF]/.test(titleStr) || /[\u0600-\u06FF]/.test(t);
  if (hasAr) {
    const id = firstOrgId(normArKey(titleStr), false, STORY_ORGS_AR);
    if (id) return id;
  }
  const idEn = firstOrgId(" " + normLatin(titleStr) + " ", true, STORY_ORGS_EN);
  if (idEn) return idEn;
  if (hasAr) {
    const id = firstOrgId(normArKey(t), false, STORY_ORGS_AR);
    if (id) return id;
  }
  const idEn2 = firstOrgId(" " + normLatin(t) + " ", true, STORY_ORGS_EN);
  if (idEn2) return idEn2;
  const teams = extractStoryTeams(t);
  if (teams.length === 1) return teams[0];
  if (teams.length === 2) return teams[0] + "|" + teams[1];
  return capitalizedEntity(titleStr);
}

// Subject for person-centric classes: the LAST capitalised token in
// the English title that is neither part of the entity nor a generic
// word. Last, not first: "Real Madrid sign France star Mbappe"
// names Mbappe last, and "Mbappe completes Real Madrid move" names
// him first — both yield "mbappe". Team-name tokens are excluded
// via the Latin team table (the entity id itself is the ARABIC team
// name, so "real"/"madrid" would otherwise survive as "subjects").
let _latinTeamTokens = null;
function latinTeamTokens() {
  if (!_latinTeamTokens) {
    _latinTeamTokens = new Set();
    for (const [phrase] of MATCH_TEAMS_EN) for (const t of phrase.split(" ")) _latinTeamTokens.add(t);
  }
  return _latinTeamTokens;
}
function storySubject(title, entity) {
  const entityToks = new Set(String(entity || "").toLowerCase().split(/[^a-z0-9\u0600-\u06FF]+/).filter(Boolean));
  const teamToks = latinTeamTokens();
  const toks = String(title || "").match(/\b[A-Z][a-z]{2,}\b/g) || [];
  const cands = toks.map((w) => w.toLowerCase()).filter((w) => !entityToks.has(w) && !teamToks.has(w) && !STORY_SUBJECT_STOP.has(w));
  return cands.length ? cands[cands.length - 1] : null;
}

// Story identity: "entity|class+class" (+ "|subject" for
// person-centric classes). Null when the story has no event class
// (match results, goals, previews — the match registry governs
// those) or no identifiable entity.
function extractStoryIdentity(title, description) {
  const text = [title, description].filter(Boolean).join(" ");
  if (!text.trim()) return null;
  const classes = storyClasses(text);
  if (!classes.length) return null;
  const entity = storyEntity(text, title);
  if (!entity) return null;
  let id = entity + "|" + classes.join("+");
  if (classes.some((c) => STORY_PERSON_CLASSES.has(c))) {
    const subj = storySubject(title, entity);
    if (subj) id += "|" + subj;
  }
  return id;
}

// Event age: ms since the event was FIRST POSTED (not since the
// latest article about it). An undated legacy record counts as fresh
// (fail closed — it is inside the today+yesterday window anyway).
function storyEventAgeMs(ev, nowMs) {
  if (ev && typeof ev.firstPostedMs === "number") return nowMs - ev.firstPostedMs;
  if (ev && ev.at) { const t = Date.parse(ev.at); if (Number.isFinite(t)) return nowMs - t; }
  return 0;
}
function isLiveStoryEvent(ev, nowMs) {
  if (!ev || !ev.title) return false;
  if (ev.claimed && typeof ev.until === "number" && nowMs > ev.until) return false;
  if (storyEventAgeMs(ev, nowMs) > STORY_EVENT_MAX_AGE_MS) return false;
  return true;
}

// The shared matcher: same identity (entity + event class set, +
// subject) OR title similarity >= 0.7 (the breaking path's existing
// threshold, kept as the backstop). ownHash exempts the caller's own
// claim/record (post-time check: this post's 5-min hold must not
// block this post); pick-time callers pass null so a live claim for