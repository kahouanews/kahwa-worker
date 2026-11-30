        if (k === "عين" && (norm.slice(idx, idx + 4) === "عينه" || norm.slice(Math.max(0, idx - 2), idx) === "ال")) { idx = norm.indexOf(k, idx + 1); continue; }
        hit = true;
        break;
      }
      if (hit) break;
    }
    if (hit && !out.includes(n)) out.push(n);
  }
  return out;
}
function clauseKindAr(clause) {
  // BACKGROUND iff no team positions + no scoreline + (a BG
  // connective OR a BG noun hit); else NEWS_EVENT. The news-event
  // noun veto (Fable's NEWS_EVENT_NOUNS) keeps goal/match/report
  // clauses out of the BG class even when they carry a connective
  // ("بعدما سجل هدفين…") — a match clause is dated by the article,
  // not by the background-fact rule.
  if (arTeamPositions(clause).length) return "NEWS_EVENT";
  if (scorePairsIn(clause).length) return "NEWS_EVENT";
  if (/(مقابل|لمثلهما|دون رد)/.test(clause)) return "NEWS_EVENT";
  const norm = normTemporalAr(clause);
  if (BG_NEWS_EVENT_NOUNS.some((w) => norm.includes(normTemporalAr(w)))) return "NEWS_EVENT";
  if (BG_CONNECTIVES.some((c) => norm.includes(normTemporalAr(c)))) return "BACKGROUND";
  if (bgNounsIn(clause).length) return "BACKGROUND";
  return "NEWS_EVENT";
}
function factDatePhrase(clause, bm) {
  // The exact draft phrase to delete for a bare-month hit, e.g.
  // "في نوفمبر الجاري" (bm.name is the normalised month name, so
  // match it hamza-tolerantly in the original clause). Null when the
  // phrase cannot be located — the caller then refuses to strip.
  const esc = bm.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[أإآا]/g, "[أإآا]").replace(/ى/g, "[ىي]");
  const m = clause.match(new RegExp(`(في\\s+)?${esc}\\s+(الماضي|الماضية|الجاري|الجارية|الحالي|الحالية|المقبل|القادم)`));
  return m ? m[0] : null;
}
function factDateMarkersIn(clause, curMonth, prevMonth) {
  // -> [{month, past, phrase}] for every bare-month marker in the
  // clause: bareMonthsIn's marker-carrying months plus "في الشهر
  // الجاري/الماضي" (no month name; month = pub / prev month).
  const out = [];
  const seen = new Set();
  for (const bm of bareMonthsIn(clause)) {
    const key = bm.month + ":" + bm.start;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ month: bm.month, past: bm.past, phrase: factDatePhrase(clause, bm) });
  }
  const m = clause.match(/في\s+الشهر\s+(الجاري|الجارية|الحالي|الحالية|الماضي|الماضية)/);
  if (m) {
    const past = /الماضي|الماضية/.test(m[1]);
    const month = past ? prevMonth : curMonth;
    if (month) out.push({ month, past, phrase: m[0] });
  }
  return out;
}
const NAME_LINK_STOP = new Set(["جاء", "ذلك", "بعد", "كان", "قد", "والد", "والده", "في", "من", "إلى", "على", "مع", "عن", "أن", "إن", "هو", "هي", "تم", "يتم", "هذا", "هذه", "التي", "الذي", "كما", "بين", "قبل", "عند", "لدى", "دون", "غير", "كل", "أي"]);
function nameSkeletonLinks(clause, sent) {
  // GPT-6.2's name skeleton (reusing arNameSkeleton/latinNameSkeleton
  // + skelTokenMatch): >=2 matching consonant tokens, or one exact
  // skeleton match of length >=5. Recall-only booster: the caller
  // lets it ADD a contradiction, never a licence. Two guards against
  // spurious links: month names are excluded on both sides (the
  // month word itself skeleton-matches, "نوفمبر" == "November", which
  // would link every dated sentence), and skeletons shorter than 3
  // ("tl" for أتل/Atle, "mt", "bd") are dropped — short function
  // words collide across languages ("والده" == "would" == "wld").
  const monthSkels = new Set(
    [...Object.keys(AR_MONTHS).map((k) => arNameSkeleton(k)[0] || ""),
     ...Object.keys(EN_MONTHS).map((k) => latinNameSkeleton(k)[0] || "")].filter(Boolean));
  const arToks = [...String(clause || "").matchAll(/[\u0621-\u064A\u066E-\u06D3]{3,}/gu)].map((x) => x[0])
    .filter((t) => {
      const n = normTemporalAr(t);
      if (NAME_LINK_STOP.has(n)) return false;
      if (BG_FACT_NOUNS.some((e) => e.ar.some((k) => n.includes(normTemporalAr(k)) || normTemporalAr(k).includes(n)))) return false;
      return true;
    });
  const enToks = [...String(sent || "").matchAll(/[A-Za-z]{3,}/g)].map((x) => x[0]);
  if (!arToks.length || !enToks.length) return false;
  const arSkels = arToks.map((t) => (arNameSkeleton(t)[0] || "")).filter((s) => s.length >= 3 && !monthSkels.has(s));
  const enSkels = enToks.map((t) => (latinNameSkeleton(t)[0] || "")).filter((s) => s.length >= 3 && !monthSkels.has(s));
  if (!arSkels.length || !enSkels.length) return false;
  const usedEn = new Set();
  let matches = 0;
  for (const a of arSkels) {
    for (let j = 0; j < enSkels.length; j++) {
      if (usedEn.has(j)) continue;
      if (skelTokenMatch(a, enSkels[j])) {
        if (a.length >= 5) return true;
        matches++;
        usedEn.add(j);
        break;
      }
    }
  }
  return matches >= 2;
}
const FACT_DATE_COUNTERS = { fail: 0, repaired: 0 };
function checkFactDate(headline, body, item) {
  // -> { ok:true } or { ok:false, why:"fact_month_contradicted" |
  // "fact_month_unsupported", bad:[...], spans:[{part, month, phrase, clause}] }.
  // Fail-fast on the first contradicted marker (hard fail); collects
  // ALL unsupported markers so one strip pass removes them all.
  const src = cleanText(item?.title || "") + "\n" + slotSourceText(item || {});
  const sentences = String(src || "").split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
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