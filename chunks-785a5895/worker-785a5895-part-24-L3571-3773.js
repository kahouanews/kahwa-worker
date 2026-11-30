    const re = new RegExp(`(?<![\\p{L}])${escapeRegExp(bad)}(?![\\p{L}])`, "gu");
    if (re.test(out)) {
      out = out.replace(re, good);
      fixed.push(bad);
    }
  }
  // 2026-11-25 (Sports post 122114156865518080): near-miss club
  // names ("بورسيا دورتموند") are not in AR_NAME_FIXES — correct
  // them against the worker's own name table (anchored + unambiguous
  // only, see correctNearMissTeamNames).
  const nm = correctNearMissTeamNames(out);
  if (nm.fixed.length) { out = nm.text; fixed.push(...nm.fixed); }
  return { text: out, fixed };
}

// Masculine -> feminine person-role pairs (singular). NOUNS only for
// the contrast rules: verbs can take the team ("الفريق", a masculine
// noun) as subject, so "سجل الفريق" is correct masculine and must
// never fail the gate. Verbs are covered only by the name-anchored
// rule below, where the subject is a known female player.
const AR_GENDER_NOUN_PAIRS = [
  ["قائد", "قائدة"],
  ["لاعب", "لاعبة"],
  ["نجم", "نجمة"],
  ["هداف", "هدافة"],
  ["حارس", "حارسة"],
  ["مهاجم", "مهاجمة"],
  ["مدافع", "مدافعة"],
];
const AR_GENDER_VERB_PAIRS = [
  ["يلهم", "تلهم"],
  ["قاد", "قادت"],
  ["سجل", "سجلت"],
  ["قدم", "قدمت"],
];
const AR_GENDER_VOCAB = new Set([...AR_GENDER_NOUN_PAIRS, ...AR_GENDER_VERB_PAIRS].flat());

// Known female players (Arabic form as the LLM writes it). SEED ONLY:
// the women's-league rule below is the primary mechanism and does not
// depend on this list; the list only extends coverage to stories whose
// league signal is missing.
const FEMALE_PLAYERS_AR = [
  "درو سبنس", "ماتيلدا فينبرج", "خديجة شو",
  "لورين هيمب", "كلوي كيلي", "أليسيا روسو", "بيث ميد",
  "فيفيان ميديما", "سام كير", "غورو رايتن", "لورين جيمس",
  "مايرا راميريز", "كاتارينا ماكاريو", "ساندي بالتيمور",
  "كاديدياتو دياني", "ماري أنطوانيت كاتوتو", "سكينة كرشاوي",
  "سلمى باشا", "ويندي رينارد", "أيتانا بونماتي", "أليكسيا بوتياس",
  "كارولين غراهام هانسن", "سلمى بارالويلو", "باتري غويخارو",
  "كلاوديا بينا", "إيفا بايور", "بيرنيلي هاردر", "آدا هيغربرغ",
  "ليندسي هوران", "ترينيتي رودمان", "صوفيا سميث", "مالوري سوانسون",
  "ناومي غيرما", "أليسا نايهر",
];

// Base form of one Arabic token: strip one attached prefix (و/ف/ب/ل/ك)
// and/or the definite article — but only when the stripped form is a
// word we actually look up, so "لاعب" never becomes "اعب".
function arBaseWord(w, vocab) {
  if (vocab.has(w)) return w;
  let b = w;
  for (let i = 0; i < 3; i++) {
    let next = null;
    if (b.startsWith("ال")) next = b.slice(2);
    else if (b.length > 3 && "وفبلك".includes(b[0])) next = b.slice(1);
    if (!next) break;
    if (vocab.has(next)) return next;
    b = next;
  }
  return w;
}

// Set of base word forms in a text (for gender-marker lookup).
function arWordSet(text) {
  const out = new Set();
  for (const w of String(text || "").split(/[^\p{L}]+/u)) {
    if (!w) continue;
    out.add(arBaseWord(w, AR_GENDER_VOCAB));
  }
  return out;
}

// Ordered base-word tokens of a text (for the name-anchored rule).
function arWordTokens(text) {
  return String(text || "").split(/[^\p{L}]+/u).filter(Boolean).map((w) => arBaseWord(w, AR_GENDER_VOCAB));
}

// A story is a women's competition when the SOURCE says so (English
// feed title/description) or the Arabic text itself says "للسيدات".
function isWomensStory(item, headline, body) {
  const en = ((item?.title || "") + "\n" + slotSourceText(item || {})).toLowerCase();
  if (/\bwomen'?s\b|\bwomen\b|\bladies\b|\bfemenino\b|\bfrauen\b|\bwsl\b|\buwcl\b/.test(en)) return true;
  const ar = (headline || "") + " " + (body || "");
  return /للسيدات|دوري السيدات|كأس السيدات/.test(ar);
}

// Gender-agreement gate for one slot draft. Returns {ok:true} or
// {ok:false, bad:[...]}. Three rules, all deterministic:
//   R1 — pair contrast in a women's story (or around a known female
//        player): the SAME role word appears masculine in one part
//        and feminine in the other (headline vs body). The Spence
//        post: headline "قائد", body "قائدة".
//   R2 — women's story, masculine role noun in the headline with no
//        feminine role word anywhere: both parts misgendered.
//   R3 — name-anchored verb contrast: a known female player's name
//        in the headline within 4 words of a masculine verb whose
//        feminine form is in the body. (Verbs are never judged without
//        the name: "سجل الفريق" is correct masculine.)
function checkGenderAgreement(headline, body, item) {
  const h = headline || "", b = body || "";
  const hSet = arWordSet(h), bSet = arWordSet(b);
  const both = new Set([...hSet, ...bSet]);
  const womens = isWomensStory(item, h, b);
  const namedFemale = FEMALE_PLAYERS_AR.some((n) => (h + " " + b).includes(n));
  const bad = [];
  if (womens || namedFemale) {
    for (const [m, f] of AR_GENDER_NOUN_PAIRS) {
      if ((hSet.has(m) && bSet.has(f)) || (hSet.has(f) && bSet.has(m))) bad.push(`gender:${m}/${f}`);
    }
  }
  if (womens && bad.length === 0) {
    const mascInHeadline = AR_GENDER_NOUN_PAIRS.some(([m]) => hSet.has(m));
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