    const femAnywhere = AR_GENDER_NOUN_PAIRS.some(([, f]) => both.has(f));
    if (mascInHeadline && !femAnywhere) bad.push("gender:headline-masculine");
  }
  if (namedFemale && bad.length === 0) {
    const hWords = arWordTokens(h);
    for (const [m, f] of AR_GENDER_VERB_PAIRS) {
      if (!bSet.has(f)) continue;
      const verbIdx = hWords.map((w, i) => (w === m ? i : -1)).filter((i) => i >= 0);
      if (!verbIdx.length) continue;
      const nameSpans = [];
      for (const name of FEMALE_PLAYERS_AR) {
        const nt = name.split(/\s+/);
        for (let j = 0; j + nt.length <= hWords.length; j++) {
          if (nt.every((t, k) => hWords[j + k] === arBaseWord(t, AR_GENDER_VOCAB))) nameSpans.push([j, j + nt.length - 1]);
        }
      }
      const anchored = verbIdx.some((i) => nameSpans.some(([a, z]) => (i >= a && i <= z) || Math.min(Math.abs(i - a), Math.abs(i - z)) <= 4));
      if (anchored) bad.push(`gender:${m}/${f}`);
    }
  }
  return bad.length === 0 ? { ok: true } : { ok: false, bad };
}

// Post-generation text finalization for one slot draft: canonicalize
// known-wrong names (deterministic rewrite), then run the gender gate.
// Returns {headline, body, fixed, gender}. Callers use the returned
// headline/body from here on — never the raw LLM text.
function finalizeSlotText(headline, body, item) {
  const cH = canonicalizeArNames(headline);
  const cB = canonicalizeArNames(body);
  const fixed = [...new Set([...cH.fixed, ...cB.fixed])];
  const gender = checkGenderAgreement(cH.text, cB.text, item);
  return { headline: cH.text, body: cB.text, fixed, gender };
}

// 2026-11-24 (Sports posts 122114107827518080 + 122114102445518080,
// 24 Nov 15:35 + 15:55 CET): two LLM-text defects the Arabic gate,
// the fact check and the gender gate cannot see, because both are
// about MEANING, not numbers or names:
//   (1) RESTORATION VERB: the model wrote "السنغال تُعيد لقب كأس الأمم
//       الأفريقية 2025" — BACKWARDS. تُعيد (form IV أَعَادَ) means to
//       return/give something back; the truth was the opposite (CAS
//       restored the title TO Senegal). Correct: "تستعيد" (to regain)
//       or the passive "أُعيد اللقب إلى السنغال".
//   (2) MISSING WHY: the body never said why the title was gone —
//       Senegal won the final 1-0 in Jan 2026, CAF stripped the title
//       in March and gave it to Morocco, CAS restored it today. A
//       reader who does not know the saga cannot follow the post.
//   (3) STALE FRAMING (15:55 post): a Moroccan FA complaint written
//       as if the final has not happened yet ("ضمان سير المواجهة
//       النهائية") ten months after the final.
// All three are Grade C (re-pick, never repair): the repair prompt
// preserves wording literally, so a repair would keep a reversed verb
// and cannot add missing context (it may add no new facts) — same
// doctrine as fact-check (23 Nov) and gender-check (23 Nov).
// No deterministic REWRITE for the verb: "أعاد الاتحاد اللقب إلى
// السنغال" is CORRECT usage of أعاد (someone returns something TO
// someone), and "ريال مدريد يعيد لقب الدوري" is correct when the
// team re-won it on the pitch — a blind تُعيد→تستعيد rewrite would
// break both. Gate only, and only in a court/decision restoration
// story, where the active verb implies the team did it.

// Normalized Arabic word tokens of a text: tashkeel stripped, أ/إ/آ→ا،
// ى→ي، ة→ه. Used by the restoration/staleness gates so تُعيد == تعيد
// and إلى == الى. Each token maps to a small SET of candidate stems:
// the token itself plus what remains after stripping one affix, then
// another — because a prefix letter can also be a stem letter
// ("لقب" starts with ل, so a strip loop would eat it into "قب").
// Affixes tried: ال, and one of و/ف/ب/ل/ك. Returns {raw, stems}
// where stems[i] is the candidate set for raw[i].
function stemCandidates(w) {
  const out = new Set([w]);
  const strip1 = (s) => {
    const r = [];
    if (s.startsWith("ال")) r.push(s.slice(2));
    if (s[0] && "وفبكل".includes(s[0])) r.push(s.slice(1));
    return r;
  };
  for (const a of strip1(w)) {
    out.add(a);
    for (const b of strip1(a)) out.add(b);
  }
  return out;
}
function normArTokens(text) {
  const norm = String(text || "")
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");
  const raw = norm.split(/[^\u0600-\u06FF]+/).filter(Boolean);
  return { raw, stems: raw.map(stemCandidates) };
}
// Does any candidate stem of token i belong to the set?
function tokenIn(stems, i, set) {
  for (const c of stems[i]) if (set.has(c)) return true;
  return false;
}
// Union of all candidate stems in the text — for marker membership.
function allStems(stems) {
  const out = new Set();
  for (const s of stems) for (const c of s) out.add(c);
  return out;
}

// Restoration story? Headline/body about a title/cup being regained:
// a regain verb (استعاد family, passive أُعيد, AND the active
// تُعيد/يعيد/أعاد family — the active forms signal the topic even
// though the verb gate judges them) + لقب/بطولة/كأس. Ordinary title
// wins ("فازت السنغال باللقب") do not match — no regain verb.
function isRestorationStory(headline, body) {
  const { stems } = normArTokens((headline || "") + " " + (body || ""));
  const set = allStems(stems);
  // ة→ه makes استعادة == استعاده, so only the ه form is listed.
  const verbs = ["استعاد", "يستعيد", "تستعيد", "استعادت", "استعاده", "اعيد", "اعيدت", "تعيد", "يعيد", "اعاد", "اعادت"];
  const prizes = ["لقب", "بطوله", "كاس"];
  return verbs.some((v) => set.has(v)) && prizes.some((p) => set.has(p));
}

// (1) Restoration-verb gate. Fires only in a court/decision
// restoration story (محكمة/التحكيم/الاستئناف/الطاس in the text): an
// ACTIVE أَعَادَ-family verb (تعيد/يعيد/اعاد/اعادت, incl. س- future)
// with لقب/بطولة/كأس as its object, and NO recipient (إلى X / لـX)
// after the noun, says the regaining side GIVES the title back —
// the live Senegal headline. Correct forms never fire: استعاد family,
// passive أُعيد + إلى, and أعاد WITH a recipient ("أعاد الاتحاد
// اللقب إلى السنغال"). Returns {ok} or {ok:false, bad:["verb:<phrase>"]}.
function checkRestorationVerbs(headline, body) {
  const { raw, stems } = normArTokens((headline || "") + " " + (body || ""));
  const set = allStems(stems);
  const court = ["محكمه", "تحكيم", "استئناف", "طاس"].some((w) => set.has(w));
  if (!court) return { ok: true };
  const verbs = new Set(["تعيد", "يعيد", "اعاد", "اعادت"]);
  const prizes = new Set(["لقب", "بطوله", "كاس"]);
  const isVerb = (i) => { for (const c of stems[i]) if (verbs.has(c) || verbs.has(c.replace(/^س/, ""))) return true; return false; };
  for (let i = 0; i < stems.length; i++) {
    if (!isVerb(i)) continue;
    for (let j = i + 1; j <= Math.min(i + 4, stems.length - 1); j++) {
      if (!tokenIn(stems, j, prizes)) continue;
      // Recipient after the noun? إلى X, or لـX (للسنغال، للمغرب…).
      // "للمرة" also starts with ل — accepted: it reads as winning
      // the title again, a legitimate on-pitch regain, not a court case.
      let recipient = false;
      for (let k = j + 1; k <= Math.min(j + 3, raw.length - 1); k++) {
        if (raw[k] === "الي" || (raw[k].startsWith("ل") && raw[k].length > 2)) { recipient = true; break; }
      }
      if (!recipient) return { ok: false, bad: ["verb:" + raw.slice(i, j + 1).join(" ")] };
      break; // noun found with a recipient — this verb is fine
    }
  }
  return { ok: true };
}

// (2) Restoration-context gate ("why"). On a restoration story the
// body must carry all three: a STRIP marker (the title was taken
// away: سحب/جرّد/نزع/حرم/سلب/حجب/فقد/خسر + forms), a RESTORE marker
// (who gave it back: محكمة/التحكيم/قرر/أعاد/استعاد/نقض/ألغى…), and
// a TIME marker (a month name, اليوم/أمس, or شهر/أسبوع/عام). The
// live post had the time ("بعد عشرة أشهر") and the restore marker
// (محكمة التحكيم) but NO strip marker — a reader cannot follow it.
// "when" is enforced here as a time token; any DATE in the output
// stays honest via checkSlotFacts (it must appear in the source).
function checkRestorationContext(headline, body) {
  const { stems } = normArTokens((headline || "") + " " + (body || ""));
  const set = allStems(stems);
  const strip = ["سحب", "سحبت", "سحبها", "سحبه", "سحبوا", "جرد", "جردت", "جردها", "جرده", "نزع", "نزعت", "نزعها", "حرم", "حرمت", "سلب", "سلبت", "سلبها", "حجب", "حجبت", "فقد", "فقدت", "فقدها", "خسر", "خسرت"];
  const restore = ["محكمه", "تحكيم", "قرر", "قررت", "اعاد", "اعادت", "اعيد", "اعيدت", "استعاد", "استعادت", "نقض", "نقضت", "الغي", "الغت"];
  const time = ["يناير", "فبراير", "مارس", "ابريل", "مايو", "يونيو", "يوليو", "اغسطس", "سبتمبر", "اكتوبر", "نوفمبر", "ديسمبر", "اليوم", "امس", "اشهر", "شهر", "اسبوع", "عام", "سنه"];
  const missing = [];
  if (!strip.some((w) => set.has(w))) missing.push("no-strip");
  if (!restore.some((w) => set.has(w))) missing.push("no-restore");
  if (!time.some((w) => set.has(w))) missing.push("no-time");
  return missing.length === 0 ? { ok: true } : { ok: false, bad: missing };
}

// (3) Stale-framing gate. Fires only when BOTH hold: the output
// frames the FINAL in the future (ستقام/ستلعب/ستجري… + النهائي، or
// "لضمان سير" + النهائي، or "النهائي المقبل") AND the source itself
// proves the final is over (a score pair in the source, or a
// past-result verb + النهائي). A future-year mention (2027+) means
// the post is about a FUTURE edition — never stale. Known limit: a
// preview source that mentions an old score pair can false-positive —
// the cost is one re-pick, never a bad post.
function checkStaleFraming(headline, body, item) {
  const out = String((headline || "") + " " + (body || "")).replace(/[\u064B-\u0652\u0670\u0640]/g, "");
  if (/(202[7-9]|20[3-9]\d)/.test(normDigitsStr(out))) return { ok: true };
  const futureFinal =
    /(ستقام|ستلعب|ستجري|ستنطلق|ستشهد|سيقام|سيلعب|سينطلق|لضمان سير|ضمان سير)[^\n]{0,40}(النهائي|النهائية)/.test(out) ||
    /(النهائي|النهائية)[^\n]{0,40}(ستقام|ستلعب|ستجري|ستنطلق|ستشهد|سيقام|سيلعب|سينطلق|المقبل|مقبلة)/.test(out) ||
    /(النهائي المقبل|نهائي مقبل)/.test(out);
  if (!futureFinal) return { ok: true };
  const src = cleanText(item?.title || "") + "\n" + slotSourceText(item || {});
  const completed = scorePairsIn(src).length > 0 ||
    (/(فاز|فازت|توج|توجت|انتهت|انتهى|حسم|حسمت)/.test(src) && /(النهائي|نهائي)/.test(src));
  return completed ? { ok: false, bad: ["stale:final"] } : { ok: true };
}

// Decision-based restoration? The text signals the title was restored
// by a decision, not re-won on the pitch: a court/appeal marker
// (محكمة/التحكيم/الاستئناف/الطاس) or a strip verb (سحب/جرّد/نزع…).
// An on-pitch regain ("ريال مدريد يعيد لقب الدوري" after winning the
// final) has neither — the why-context gate does not apply to it.
function isDecisionRestoration(headline, body) {
  const { stems } = normArTokens((headline || "") + " " + (body || ""));
  const set = allStems(stems);
  const court = ["محكمه", "تحكيم", "استئناف", "طاس"].some((w) => set.has(w));
  const stripVerb = ["سحب", "سحبت", "سحبها", "سحبه", "سحبوا", "جرد", "جردت", "جردها", "جرده", "نزع", "نزعت", "نزعها", "حرم", "حرمت", "سلب", "سلبت", "سلبها", "حجب", "حجبت", "فقد", "فقدت", "فقدها", "خسر", "خسرت"].some((w) => set.has(w));
  return court || stripVerb;
}

// National-team country table (fix 2026-11-25, Sports post
// 122114017071518080): [English names, Arabic name, Arabic
// adjective]. Detection runs over the source (EN or AR); the "text
// names it" check accepts the Arabic name or adjective.
const NATIONAL_TEAM_COUNTRIES = [
  { en: ["algeria", "algerian"], ar: "الجزائر", adj: "الجزائري" },
  { en: ["morocco", "moroccan"], ar: "المغرب", adj: "المغربي" },
  { en: ["tunisia", "tunisian"], ar: "تونس", adj: "التونسي" },
  { en: ["egypt", "egyptian"], ar: "مصر", adj: "المصري" },
  { en: ["senegal", "senegalese"], ar: "السنغال", adj: "السنغالي" },
  { en: ["nigeria", "nigerian"], ar: "نيجيريا", adj: "النيجيري" },
  { en: ["ghana", "ghanaian"], ar: "غانا", adj: "الغاني" },
  { en: ["cameroon", "cameroonian"], ar: "الكاميرون", adj: "الكاميروني" },
  { en: ["mali", "malian"], ar: "مالي", adj: "المالي" },
  { en: ["ivory coast", "cote d'ivoire", "côte d'ivoire", "ivorian"], ar: "كوت ديفوار", adj: "الإيفواري" },
  { en: ["dr congo", "democratic republic of congo"], ar: "الكونغو الديمقراطية", adj: "الكونغولي" },
  { en: ["republic of congo", "congo-brazzaville"], ar: "الكونغو", adj: "الكونغولي" },
  { en: ["south africa", "south african"], ar: "جنوب إفريقيا", adj: "الجنوب إفريقي" },
  { en: ["kenya", "kenyan"], ar: "كينيا", adj: "الكيني" },
  { en: ["ethiopia", "ethiopian"], ar: "إثيوبيا", adj: "الإثيوبي" },
  { en: ["libya", "libyan"], ar: "ليبيا", adj: "الليبي" },
  { en: ["guinea", "guinean"], ar: "غينيا", adj: "الغيني" },
  { en: ["burkina faso", "burkinabe"], ar: "بوركينا فاسو", adj: "البوركينابي" },
  { en: ["zambia", "zambian"], ar: "زامبيا", adj: "الزامبي" },
  { en: ["angola", "angolan"], ar: "أنغولا", adj: "الأنغولي" },
  { en: ["gabon", "gabonese"], ar: "الغابون", adj: "الغابوني" },
  { en: ["liberia", "liberian"], ar: "ليبيريا", adj: "الليبيري" },
  { en: ["guinea-bissau", "bissau-guinean"], ar: "غينيا بيساو", adj: "الغيني بيساو" },