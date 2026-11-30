  const pubMs = Date.parse(item?.pubDate || "");
  const cur = Number.isNaN(pubMs) ? null : new Date(pubMs).getUTCMonth() + 1;
  const prev = cur === null ? null : cur === 1 ? 12 : cur - 1;
  const unsupported = [];
  for (const part of [{ name: "headline", text: headline || "" }, { name: "body", text: body || "" }]) {
    const clauses = String(part.text || "").split(/[.!؟؛،\n]+/).map((s) => s.trim()).filter(Boolean);
    for (const cl of clauses) {
      for (const mk of factDateMarkersIn(cl, cur, prev)) {
        if (clauseKindAr(cl) !== "BACKGROUND") continue;
        const nouns = bgNounsIn(cl);
        let licensed = false, contradicted = false;
        for (const s of sentences) {
          const nounLinked = nouns.some((n) => n.en.some((w) => s.toLowerCase().includes(w)));
          const nameLinked = !nounLinked && nameSkeletonLinks(cl, s);
          if (!nounLinked && !nameLinked) continue;
          const claim = enDateClaim(s, item?.pubDate || "");
          if (claim.contradictsYear) { contradicted = true; continue; }
          if (!claim.months.size) continue;
          if (claim.kind === "date" || claim.kind === "relative") {
            if (claim.months.has(mk.month)) { if (nounLinked) licensed = true; }
            else contradicted = true;
          } else if (claim.kind === "season") {
            if (!claim.months.has(mk.month)) contradicted = true;
            // season containing the month: neither licence nor
            // contradiction — seasons never license, only contradict.
          }
          if (licensed) break;
        }
        if (licensed) continue;
        if (contradicted) {
          FACT_DATE_COUNTERS.fail++;
          return { ok: false, why: "fact_month_contradicted", bad: [`fact_month_contradicted:${mk.month}`], spans: [] };
        }
        unsupported.push({ part: part.name, month: mk.month, phrase: mk.phrase, clause: cl });
      }
    }
  }
  if (unsupported.length) {
    FACT_DATE_COUNTERS.fail++;
    return { ok: false, why: "fact_month_unsupported", bad: [`fact_month_unsupported:${[...new Set(unsupported.map((u) => u.month))].join(",")}`], spans: unsupported };
  }
  return { ok: true };
}
function stripFactDateMarkers(headline, body, spans) {
  // Deletes each span's exact phrase and tidies the leftover space /
  // space-before-punctuation. The phrase is removed inside its own
  // CLAUSE (spans carry it) — a plain first-occurrence replace would
  // strip the wrong one when the same phrase occurs twice, e.g. a
  // November news clause plus a November background clause in one
  // body. Falls back to a first occurrence in the span's part, then
  // the other part. Returns null when any phrase cannot be located —
  // never half-strip.
  let h = headline || "", b = body || "";
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const sp of spans || []) {
    if (!sp.phrase) return null;
    const re = new RegExp(esc(sp.phrase));
    let done = false;
    for (const part of [sp.part, sp.part === "headline" ? "body" : "headline"]) {
      let target = part === "headline" ? h : b;
      if (sp.clause) {
        const ci = target.indexOf(sp.clause);
        if (ci !== -1) {
          const clText = target.slice(ci, ci + sp.clause.length);
          if (re.test(clText)) {
            target = target.slice(0, ci) + clText.replace(re, "") + target.slice(ci + sp.clause.length);
            if (part === "headline") h = target; else b = target;
            done = true;
            break;
          }
        }
      }
      if (re.test(target)) {
        target = target.replace(re, "");
        if (part === "headline") h = target; else b = target;
        done = true;
        break;
      }
    }
    if (!done) return null;
  }
  const tidy = (s) => String(s || "").replace(/ {2,}/g, " ").replace(/\s+([.!؟،؛])/g, "$1").replace(/^\s+|\s+$/g, "");
  return { headline: tidy(h), body: tidy(b) };
}
function stripFactDateUnsupported(headline, body, item) {
  // Deterministic repair for fact_month_unsupported: delete the
  // offending month-marker phrases and re-run the gate; returns the
  // stripped { headline, body } or null when the failure is a
  // contradiction, the phrase cannot be located, or the re-run still
  // fails. The caller logs fact_date_stripped and ships the post.
  const fd = checkFactDate(headline, body, item);
  if (fd.ok || fd.why !== "fact_month_unsupported") return null;
  const stripped = stripFactDateMarkers(headline, body, fd.spans || []);
  if (!stripped) return null;
  if (!checkFactDate(stripped.headline, stripped.body, item).ok) return null;
  FACT_DATE_COUNTERS.repaired++;
  return stripped;
}
// 2026-11-28 (audit F2) — TRANSFER-WINDOW guard. A November article
// about a SUMMER 2027 move ("Arsenal identify Paz as a priority
// target for the 2027 summer transfer window") is summarised as a
// November move ("يسعى أرسنال للتعاقد معه في نوفمبر الجاري") and
// checkBareMonths blesses it — November is the pub month. Refuse a
// draft that attaches a current-month marker to a transfer claim
// when the source states a future window (summer 2027 / next summer
// / finishes the season at Como / no January move). Fail-open when
// the source states no window. Whole-source match: the snippet is
// one story, and a false refuse costs one re-pick, not a bad post.
// Pure — wired into checkWriterMeaning. Grade C (re-pick, never
// repair).
const AR_TRANSFER_RE = /التعاقد|يتعاقد|يسعى للتعاقد|يريد التعاقد|ضم|انتقال|ينتقل|صفقة|التوقيع|يرغب في ضم|التعاقد مع/;
const TRANSFER_WINDOW_SRC = [
  { label: "summer-2027", re: /summer\s+(?:of\s+)?2027|2027\s+summer|next summer|صيف\s*2027|الصيف المقبل/i },
  { label: "stays-this-season", re: /finish(?:es|ing)? the season at|going to finish the season|will stay at|staying at|ينهي الموسم|سيبقى حتى نهاية الموسم|البقاء حتى نهاية الموسم/i },
  { label: "no-january", re: /forget about .* for the january (transfer )?window|not.*january (transfer )?window|لن ينتقل في يناير/i },
];
function checkTransferWindow(headline, body, item) {
  const text = (headline || "") + "\n" + (body || "");
  if (!AR_TRANSFER_RE.test(text)) return { ok: true };
  const hasCurrentMonth = bareMonthsIn(text).some((b) => !b.past) || /هذا الشهر|الشهر الجاري|الشهر الحالي/.test(text);
  if (!hasCurrentMonth) return { ok: true };
  const src = cleanText(item?.title || "") + "\n" + slotSourceText(item || {});
  for (const w of TRANSFER_WINDOW_SRC) {
    if (w.re.test(src)) return { ok: false, bad: [`transfer-window:${w.label}`] };
  }
  return { ok: true };
}
// 2026-11-23 (sports audit, item 2): deterministic Arabic-typo guard.
// Two mechanisms produce these corruptions in LLM Arabic output:
//  (a) BPE token-boundary gluing — frequency-driven subword merges ignore
//      morpheme boundaries in Arabic (ACL 2026 "Orthographic Structure
//      Matters", MorphBPE), so the model can emit a token merging the tail
//      of one word with the head of the next ("منافسه" + "ق" -> "منافسهق").
//  (b) Dialectal spelling leak — training data in dialect writes قائد as
//      "قايد" (Egyptian/Gulf), which is not MSA.
// The guard is deliberately narrow (whole-word deny-list + two structural
// patterns with no valid MSA counter-example) so a false positive can only
// cost a re-pick, never a good post. "شاهق" is valid, so the هق rule has a
// length floor of 5 letters; the triple-letter rule also catches emphatic
// elongation ("مبروووك"), which has no place in a news post anyway.
// Written as a char loop (no \u regex escapes — they do not survive the
// edit channel intact for combining marks). Keep in sync with the
// goalbot's hasArabicTypo (same list + rules, same attested words).
const AR_TYPO_DENY = new Set(["منافسهق", "قايد", "العباراة"]); // attested corruptions (audit 23 Nov); "العباراة" as TEXT is a genuine misspelling of "المباراة" (the Le Mans case was an image-OCR false positive, not text)
function checkArabicTypos(text) { // -> [offending words] — deny-list (+ ال/و/ف/ب/ل/ك prefixes stripped) + structural patterns
  const words = [];
  let cur = "";
  for (const ch of String(text || "")) {
    const c = ch.codePointAt(0);
    if (c >= 0x064B && c <= 0x0652) continue; // tashkeel: ignore for matching
    if (c >= 0x0600 && c <= 0x06FF) cur += ch;
    else { if (cur) { words.push(cur); cur = ""; } }
  }
  if (cur) words.push(cur);
  const out = [];
  for (const w of words) {
    let base = w;
    for (;;) {
      if (base.startsWith("ال")) base = base.slice(2);
      else if (base[0] && "وفبلك".includes(base[0])) base = base.slice(1);
      else break;
      if (!base) break;
    }
    if (AR_TYPO_DENY.has(w) || AR_TYPO_DENY.has(base)) { if (!out.includes(w)) out.push(w); continue; }
    if (w.length >= 5 && w.endsWith("هق")) { if (!out.includes(w)) out.push(w); continue; } // glued stray ق after the ه suffix ("منافسهق"); "شاهق" (4 letters, valid) is excluded by the length floor
    let triple = false;
    for (let i = 2; i < w.length; i++) if (w[i] === w[i - 1] && w[i] === w[i - 2]) { triple = true; break; }
    if (triple && !out.includes(w)) out.push(w); // 3+ identical letters in a row — no valid MSA word has them
  }
  return out;
}
function checkSlotFacts(headline, body, item) {
  const out = normDigitsStr((headline || "") + " " + (body || ""));
  const src = normDigitsStr(cleanText(item.title || "") + "\n" + slotSourceText(item));
  const srcNums = allNumsIn(src);
  const srcPairs = new Set(scorePairsIn(src).map((p) => p.a + "-" + p.b));
  const bad = [];
  for (const w of checkArabicTypos(out)) bad.push("typo:" + w); // 2026-11-23 (item 2): a typo is a fact fail — Grade C (re-pick, never repair) on Sports, skip on News/Haya
  const dup = checkDuplicatedWords(headline, body); // 2026-11-27 (audit E6, post [39]): "نادي النادي" — the paraphrase's own slip, source text clean; a duplicated word is a fact fail, same grade as a typo
  if (!dup.ok) bad.push(...dup.bad);
  const pd = checkPointsDeduction(headline, body, item); // 2026-11-25 (post 122114119707518080): "خصم نقطتين" for a 3-point deduction — the dual form escapes the number-word check and numbers <= 2 are exempt
  if (!pd.ok) bad.push(...pd.bad);
  const tt = checkTechnicalTermGrounding(headline, body, item); // 2026-11-25 (post 122114354751518080): "نصف طائرة" for a full volley — narrow grounding check, same pattern as AR_TYPO_DENY
  if (!tt.ok) bad.push(...tt.bad);
  const bp = checkBodyPartGrounding(headline, body, item); // 2026-11-28 (audit F8, post 122114868171518080): "إصابة في الفخذ" — every live source says only "muscle injury in his right leg"; a specific body part the source never names is invented specificity
  if (!bp.ok) bad.push(...bp.bad);
  const mm = checkMatchMinute(headline, body, item); // 2026-11-28 (audit F4, post 122115029925518080): "بعد 15 دقيقة" for a match ended in the 14th minute — the bare number check passed it because the source also contains "Round 15"; a minute claim must be grounded in a MINUTE context, not just any number in the source
  if (!mm.ok) bad.push(...mm.bad);
  const pairs = scorePairsIn(out);
  const dates = dateMentionsIn(out);
  const covered = [...pairs, ...dates].map((x) => [x.start, x.end]);
  const inside = (i) => covered.some(([a, b]) => i >= a && i < b);
  for (const p of pairs) {
    if (!srcPairs.has(p.a + "-" + p.b)) bad.push(`score:${p.a}-${p.b}`);
  }
  for (const m of out.matchAll(/\d+/g)) {
    const n = +m[0];
    if (n <= 2) continue;
    if (n >= 1900 && n <= 2099) continue; // year
    if (inside(m.index)) continue; // inside a checked pair/date
    if (!srcNums.has(n)) bad.push(String(n));
  }
  for (const w of wordNumsIn(out)) {
    if (w.n <= 2) continue;
    if (inside(w.i)) continue; // ordinal inside a checked date mention
    if (!srcNums.has(w.n)) bad.push("word:" + w.n);
  }
  const pub = Date.parse(item.pubDate || "");
  if (!Number.isNaN(pub)) {
    const d0 = new Date(pub), d1 = new Date(pub - 86400000);
    const allowed = [
      { day: d0.getUTCDate(), month: d0.getUTCMonth() + 1 },
      { day: d1.getUTCDate(), month: d1.getUTCMonth() + 1 },
    ];
    for (const dm of dates) {
      const ok = dm.month === null
        ? allowed.some((a) => a.day === dm.day)
        : allowed.some((a) => a.day === dm.day && a.month === dm.month);
      if (!ok) bad.push(`date:${dm.day}${dm.month ? "/" + dm.month : ""}`);
    }
  }
  const bm = checkBareMonths(headline, body, item); // 2026-11-25 (post 122114317233518080): bare "سبتمبر الماضي" — invisible to the day+month check above
  if (!bm.ok) bad.push(...bm.bad);
  return bad.length === 0 ? { ok: true } : { ok: false, bad };
}

// Points-deduction number (fix 2026-11-25, Sports post
// 122114119707518080): Crystal Palace Women were docked THREE
// points; the post said "خصم نقطتين" (two). checkSlotFacts never
// saw it: "نقطتين" is a dual noun, not a number word, and bare
// numbers <= 2 are exempt as too generic. Extract the deduction
// number on both sides — Arabic digit / word / dual on the output,
// English digit / word (or Arabic, for Arabic sources) on the
// source — and fail when both are present and differ. When the
// source itself states the wrong number this check passes: the fault
// is then the source, not the writer (feed curation — documented
// residual; no surviving log of the 15:35 pick records which outlet
// the item came from).
function extractArDeductionNumber(text) {
  const t = normDigitsStr(text || "");
  const m = t.match(/(خصم|حسم|حسمت|خصمت)\s+([^\s]+)\s+(نقطة|نقاط)/);
  if (m) {
    if (/^\d+$/.test(m[2])) return +m[2];
    const w = stripArPrefix(m[2]);
    if (AR_WORD_NUMS[w] !== undefined) return AR_WORD_NUMS[w];
    return null;
  }
  const d = t.match(/(خصم|حسم|حسمت|خصمت)\s+(نقطتين|نقطة)/);
  if (d) return d[2] === "نقطتين" ? 2 : 1;
  return null;
}
function extractEnDeductionNumber(text) {
  const s = String(text || "").toLowerCase();
  let m = s.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten)[ -]points?\b/);
  if (m) return EN_WORD_NUMS[m[1]];
  m = s.match(/\b(\d+)\s*points?\b/);
  if (m) return +m[1];
  m = s.match(/deduction of\s+(one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s*points?/);
  if (m) return /^\d+$/.test(m[1]) ? +m[1] : EN_WORD_NUMS[m[1]];
  return null;
}
function checkPointsDeduction(headline, body, item) {
  const out = extractArDeductionNumber((headline || "") + " " + (body || ""));
  if (out === null) return { ok: true };