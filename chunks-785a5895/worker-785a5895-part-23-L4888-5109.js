  // check (audit F5 §6) — it must not dodge it by omitting the XI.
  const tr = checkTopRatedClaim(headline, body, item);
  if (!isAward) return tr.ok ? { ok: true } : { ok: false, reason: "award-toprated", bad: tr.bad };
  const isXi = hasXiMarker(draft) || /team of the (?:week|month|round|season)/i.test(srcEn);
  // (1) Named winners: distinct source names the draft reproduces.
  const { named } = countNamedSourcePersons(headline, body, item);
  if (named === 0) return { ok: false, reason: "award-nameless", bad: ["award:nameless"] };
  if (isXi) {
    // (2) Count: a claimed player count must equal the named players.
    let claimed = null;
    for (const c of AWARD_COUNT_RES) if (c.re.test(draftNums)) { claimed = c.n; break; }
    const digitClaim = draftNums.match(/(\d+)\s*لاعب/);
    if (digitClaim) claimed = +digitClaim[1];
    if (claimed !== null && claimed !== named) return { ok: false, reason: "award-count", bad: ["award:count-claimed-" + claimed + "-named-" + named] };
    // (3) Label: an XI post must say which list it is.
    if (!AWARD_LABEL_RE.test(draft)) return { ok: false, reason: "award-unlabelled", bad: ["award:unlabelled-xi"] };
    // (4) List-mix: the draft must not attribute the XI to the other list.
    const srcLow = srcEn.toLowerCase();
    const srcHas365 = srcLow.includes("365");
    const srcOfficial = /uefa|official/.test(srcLow) || /يويفا|رسمي/.test(normTemporalAr(srcEn));
    const draftHas365 = draft.includes("365");
    const draftOfficial = /(يويفا|رسمي)/.test(draft);
    const itemRatingKeys = AWARD_RATING_SOURCES.filter((s) => s.latin.test(srcEn) || s.ar.some((a) => normTemporalAr(srcEn).includes(normTemporalAr(a)))).map((s) => s.key);
    if ((draftHas365 && !srcHas365) || (draftOfficial && srcHas365 && !srcOfficial) || (draftOfficial && !srcOfficial && itemRatingKeys.length > 0)) return { ok: false, reason: "award-list-mix", bad: ["award:list-mix"] };
    // (4b) Ratings-label mix (audit F5): a draft labelled with one
    // ratings provider while the source item names another provider
    // (or is UEFA's official, expert-picked list — "حسب تقييمات فوت
    // موب" on a UEFA source attributes an expert XI to a ratings
    // provider). The XI-set check below is the backstop when the
    // item names no provider at all. The key is read from the draft
    // BEFORE the top-rated line: the XI label and the top-rated
    // source are independent claims (an XI by Flashscore can carry a
    // FotMob top rating), so the top-rated line's provider must not
    // be mistaken for the XI's.
    const xiLabelNorm = draft.split(AWARD_TOPRATED_RE)[0];
    const draftKey = draftRatingSource(xiLabelNorm, xiLabelNorm);
    if (draftKey) {
      if ((itemRatingKeys.length > 0 && !itemRatingKeys.includes(draftKey)) || srcOfficial) return { ok: false, reason: "award-list-mix", bad: ["award:list-mix-ratings"] };
    }
    // (5) Single-source completeness (audit F5): when the source item
    // parses as a full XI, the draft's XI must be that XI exactly.
    const xi = extractSourceXi(item);
    if (xi) {
      const draftXi = extractDraftXiPlayers(headline, body, xi.names);
      if (draftXi) {
        const missing = xi.names.filter((ln) => !draftXi.some((dp) => xiNameMatches(dp, ln)));
        const extra = draftXi.filter((dp) => !xi.names.some((ln) => xiNameMatches(dp, ln)));
        if (missing.length || extra.length) return { ok: false, reason: "award-xi-mismatch", bad: ["award:xi-mismatch:missing-" + missing.length + ":extra-" + extra.length] };
      }
    }
  }
  // (6) Top-rated claim (audit F5): value + sole-top on the named source.
  if (!tr.ok) return { ok: false, reason: "award-toprated", bad: tr.bad };
  return { ok: true };
}

// Named-person guard (audit F7, 28 Nov 2026): the E5 award-nameless
// guard never fired on a nameless RENEWAL because it only fires on
// award markers — the 19:41Z Real Madrid renewal post
// (122115030741518080, "مدّد نادي ريال مدريد عقداً جديداً لأحد أبرز
// نجومه رسمياً") contains no award marker and its source
// (realmadrid.com: "Brahim Díaz ... extend the contract ... until
// June 30, 2031") matches no AWARD_EN_MARKER, so checkAwardNames
// returned {ok:true} without ever looking at names — proven by
// reproduction (checkAwardNames + checkWriterMeaning both {ok:true}
// on the verbatim post). The story class is NOT the gap:
// storyClasses(source) already yields ["contract"]
// (STORY_EVENT_CLASSES "contract" + STORY_PERSON_CLASSES) — the
// class exists but no nameless guard ever consults it. This guard
// does: a renewal or appointment post whose source names a specific
// person must name that person in the draft. Renewal detection is
// tanwin-safe ("عقداً جديداً" normalises to "عقدا جديدا", so both
// forms are markers) and mirrors the award pattern (draft markers,
// or an English renewal source + a contract word in the draft).
// Appointment detection reuses checkAppointmentRecency's own
// newness test (APPOINTMENT_NEWNESS_RE / APPOINTMENT_ROLE_NEW_RE),
// which checks recency but never required a name. Fail-CLOSED when
// the source names a person (the draft must reproduce one — shared
// countNamedSourcePersons matcher); fail-OPEN only when the source
// itself names nobody (sourceCount === 0 — nothing to verify, e.g.
// a single-name-only source the extractor cannot see). Grade C
// (re-pick, never repair — the repair preserves wording literally).
// KNOWN LIMIT: the Arabic-source fallback counts ANY shared name
// window as "named" (the E5 looseness) — a generic shared phrase
// such as "عقد جديد" can pass a nameless Arabic-source draft. Latin
// sources (the usual news-leg case) are exact.
const RENEWAL_AR_MARKERS = ["تجديد العقد", "تمديد العقد", "تجديد عقده", "تمديد عقده", "جدد عقده", "مدد عقده", "يجدد عقده", "يمدد عقده", "عقدا جديدا", "عقد جديد", "وقع عقدا جديدا", "وقع عقد جديد"];
const RENEWAL_EN_MARKERS = [/contract extension/i, /extends? (?:his |her |their |the )?contract/i, /renews? (?:his |her |their )?contract/i, /\brenewal\b/i, /new contract/i, /signs? new deal/i, /agreed (?:a )?new (?:deal|contract)/i];
function checkNamedPersonRequired(headline, body, item) {
  const draft = normTemporalAr((headline || "") + " " + (body || ""));
  const srcEn = (item?.title || "") + " " + slotSourceText(item || {});
  const isRenewalDraft = RENEWAL_AR_MARKERS.some((m) => draft.includes(normTemporalAr(m)));
  const srcRenewalEn = RENEWAL_EN_MARKERS.some((re) => re.test(srcEn));
  const isRenewal = isRenewalDraft || (srcRenewalEn && /(عقد|تجديد|تمديد|مدد|جدد)/.test(normArKey(draft)));
  const claimsNewAppt = APPOINTMENT_NEWNESS_RE.test(draft) ||
    (APPOINTMENT_ROLE_NEW_RE.test(draft) && /(الجديد|الجديدة|جديد)/.test(draft));
  const srcAppt = APPOINTMENT_ANNOUNCE_RE.test(normTemporalAr(srcEn));
  const isAppointment = claimsNewAppt || (srcAppt && /(مدرب|تعيين|الجهاز الفني|المدير الفني|الطاقم الفني)/.test(normArKey(draft)));
  if (!isRenewal && !isAppointment) return { ok: true };
  const { named, sourceCount } = countNamedSourcePersons(headline, body, item);
  if (sourceCount === 0) return { ok: true }; // fail-open: the source itself names nobody
  if (named === 0) {
    const reason = isRenewal ? "renewal-nameless" : "appointment-nameless";
    return { ok: false, reason, bad: [reason] };
  }
  return { ok: true };
}

// Name-spelling guard (audit F6, 28 Nov 2026): the two Slegers posts
// spelled the surname two ways because AR_NAME_FIXES had no Slegers
// entry, so each LLM call transliterated freely — and NO check could
// have caught it, because normArKey folds س/ص/ز/ظ/ذ/ث all to س:
// normArKey("سليغرز") === normArKey("سليغرس"), so every skeleton
// matcher in the worker (awardNameMatches, scorerNamesMatch, the
// Arabic-source fallback) is BLIND to exactly this defect — proven
// by reproduction (the wrong spelling passes checkAwardNames even as
// an award winner). The deterministic fix is the AR_NAME_FIXES entry
// (finalizeSlotText canonicalizes before the gates on every path, so
// the listed wrong form never reaches a post). This guard is the
// second layer: it refuses any draft containing an UNLISTED spelling
// variant of a canonical name — a token window whose normArKey
// skeleton equals the canonical name's skeleton but whose raw text
// (tashkeel-stripped, ز/س-sensitive) differs from it. It runs on the
// post-finalize text in checkWriterMeaning, so listed forms are
// already fixed and it only fires on variants canonicalize missed.
// Prefixes (ال, و/ف/ب/ل/ك) are stripped for both comparisons, so
// "ورينيه سليغرز" is caught and "ورينيه سليغرس" passes.
// KNOWN LIMIT: variants differing outside the folded families
// (ج/غ, other consonants, dropped letters — e.g. "لامين يمال") have
// a different skeleton and are NOT caught; only the AR_NAME_FIXES
// entry covers those. FEMALE_PLAYERS_AR names are not covered —
// that list holds correct spellings only and has no wrong→right
// pairs to guard against.
function checkNameSpelling(headline, body) {
  const text = normTemporalAr((headline || "") + " " + (body || ""));
  const toks = [...text.matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
  for (const [, good] of AR_NAME_FIXES) {
    const goodToks = [...normTemporalAr(good).matchAll(/[\u0600-\u06FF]+/g)].map((m) => m[0]);
    if (!goodToks.length) continue;
    const goodSkel = goodToks.map((t) => normArKey(stripArPrefix(t))).join(" ");
    const goodRaw = goodToks.map((t) => stripArPrefix(t)).join(" ");
    for (let i = 0; i + goodToks.length <= toks.length; i++) {
      const win = toks.slice(i, i + goodToks.length);
      const winSkel = win.map((t) => normArKey(stripArPrefix(t))).join(" ");
      if (winSkel !== goodSkel) continue;
      const winRaw = win.map((t) => stripArPrefix(t)).join(" ");
      if (winRaw !== goodRaw) {
        return { ok: false, reason: "name-spelling", bad: ["name:spelling:" + winRaw + "!=" + goodRaw] };
      }
    }
  }
  return { ok: true };
}

// Developing-story freshness (audit E6, post [40]): the slot posted
// the earlier "request" story at 17:01 CET while the CAF approval +
// victims' identity had published at 16:56 CET. The picked item's
// own age was legal, so checkPublishFreshness passed it — the leg
// must prefer the latest update on the same story when one is in the
// candidate pool. Same story = same story identity, title overlap
// >= 0.7, or same entity + >= 2 shared distinctive title tokens
// (entity tokens excluded from the count, so "CAF fines Zamalek" is
// not the same story as "CAF approves Zamalek"). A newer update
// counts only when it is >= 5 min newer (same-wire re-posts share a
// timestamp), not future-dated, and itself within the slot age limit.
const DEV_STORY_EN_STOP = new Set(["the", "a", "an", "and", "or", "of", "to", "in", "on", "at", "for", "with", "after", "before", "over", "from", "into", "ahead", "amid", "says", "say", "said", "new", "latest", "breaking", "live", "report", "reports", "confirms", "confirmed", "announces", "announced"]);
function sameDevelopingStory(a, b) {
  const ida = extractStoryIdentity(a.title, a.description);
  const idb = extractStoryIdentity(b.title, b.description);
  if (ida && idb && ida === idb) return true;
  if (tokenOverlap(a.title || "", b.title || "") >= 0.7) return true;
  const entA = storyEntity((a.title || "") + " " + (a.description || ""), a.title || "");
  const entB = storyEntity((b.title || "") + " " + (b.description || ""), b.title || "");
  if (!entA || entA !== entB) return false;
  const entToks = new Set(String(entA).toLowerCase().split(/[^a-z0-9\u0600-\u06FF]+/).filter(Boolean));
  const toks = (t) => new Set(normTokens(t).filter((w) => !DEV_STORY_EN_STOP.has(w) && !entToks.has(w)));
  const ta = toks(a.title || ""), tb = toks(b.title || "");
  let shared = 0;
  for (const w of ta) if (tb.has(w)) shared++;
  return shared >= 2;
}
function checkDevelopingStoryFreshness(picked, candidates, nowMs, maxAgeMin = 240) {
  const pub = Date.parse(picked?.pubDate || "");
  if (Number.isNaN(pub)) return { ok: true }; // undated pick: the age check owns it
  const now = nowMs === undefined ? Date.now() : nowMs;
  for (const c of candidates || []) {
    if (c === picked) continue;
    const cp = Date.parse(c?.pubDate || "");
    if (Number.isNaN(cp)) continue;
    if (cp <= pub + 5 * 60000) continue; // not newer (5-min grace for same-wire re-posts)
    if (cp > now) continue; // future-dated update is unverifiable
    if (now - cp > maxAgeMin * 60000) continue; // the update itself is stale
    if (sameDevelopingStory(picked, c)) return { ok: false, bad: ["publish-stale:newer-update"], newer: { title: c.title || "", pubDate: c.pubDate || "" } };
  }
  return { ok: true };
}
// Causality guard (audit F4, post 122115029925518080): the draft wrote
// "تقلص إلى 7 لاعبين فقط نتيجة الإصابات" — but Karbalaa STARTED with
// 7 players (financial crisis); the injury cut them 7 -> 6. The
// bag-of-numbers check cannot see this: 7 and "injuries" both appear
// in the source, only the DIRECTION of the causal link is wrong.
// (a) Reversed-count causality: a draft clause claiming a team was
// "reduced to N players" under a causal marker (بسبب/نتيجة/أدى إلى/...)
// while the source states the team STARTED with N players is a
// reversal — the team never had more than N to be reduced from.
// The marker must sit in the same clause or the next one, so a
// roundup sentence about another match cannot trip it. (b) Unsupported
// concrete cause: a causal claim naming a CONCRETE cause (injury, red
// card, financial crisis, rain, suspension, illness, absence, crowd
// trouble, referee decision, weather, technical fault) must have that
// cause grounded in the source (Arabic stem or English equivalent).
// Vague causes ("بسبب تألقه", "بسبب الأداء") carry no lexicon concept
// and are fail-open — they cannot be verified deterministically and a
// refusal would cost good posts. Grade C (re-pick, never repair).
const CAUSAL_MARKER_RE = /(بسبب|نتيجة|ادي الي|ادت الي|مما ادي|تسبب|جراء)/;
const CAUSE_LEXICON = [
  { key: "injury", ar: ["اصاب", "اصيب", "مصاب"], en: ["injur"] },
  { key: "financial-crisis", ar: ["ازمه", "ماليه"], en: ["financial", "crisis"] },
  { key: "red-card", ar: ["طرد"], en: ["red", "sent", "dismiss"] },
  { key: "rain", ar: ["امطار"], en: ["rain"] },
  { key: "suspension", ar: ["ايقاف"], en: ["suspens", "ban"] },
  { key: "illness", ar: ["مرض"], en: ["ill", "sick"] },