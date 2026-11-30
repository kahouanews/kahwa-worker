  const srcText = (item?.title || "") + " " + slotSourceText(item || {});
  const src = extractEnDeductionNumber(srcText) ?? extractArDeductionNumber(srcText);
  if (src === null) return { ok: true }; // source states no number — nothing to compare
  return out === src ? { ok: true } : { ok: false, bad: [`points:${out}!=${src}`] };
}

// 2026-11-23 (Sports posts 122113745997518080 + 122113770801518080) —
// two LLM-text defects the Arabic gate and the fact check cannot see,
// because both are about WORDS, not numbers:
//   (1) GENDER: the LLM wrote a masculine headline ("درو سبنس قائد
//       توتنهام يلهم الفريق") about a WOMAN — Tottenham women's
//       captain Drew Spence — while the body correctly used feminine
//       forms ("قائدة ... قادت ... فريقها"). The headline contradicted
//       the body and misgendered her.
//   (2) NAME: the LLM transliterated Lamine Yamal as "لامين جمال"
//       (Jamal — a different person). The project's canonical form is
//       "لامين يامال" (goalbot NICK + TAGS_SEED: "Lamine Yamal").
// Both are fixed post-generation, deterministically, before the text
// is accepted. The LLM is never trusted with either again: names are
// canonicalized by exact rewrite, gender is a gate (Grade C, re-pick
// — the repair prompt preserves wording literally, so it would keep
// a gender error, exactly like an invented number).

// Canonical Arabic names: [wrong form the LLM emits, correct form].
// FULL-NAME match only, with Arabic-letter boundaries on both sides.
// Bare "جمال" is a valid name on its own (Jamal Musiala = "جمال
// موسيالا", Djamel = "جمال") and is NEVER rewritten — only the full
// "لامين جمال" is. Extend this list when a new wrong-name case is
// proven; never add a variant spelling (فيرتز/ويرتز are both fine).
const AR_NAME_FIXES = [
  ["لامين جمال", "لامين يامال"], // PROVEN 2026-11-23, post 122113770801518080
  ["رينيه سليغرز", "رينيه سليغرس"], // PROVEN 2026-11-28 (audit F6), posts 122114996007518080 (15:35Z, "سليغرز") + 122115024633518080 (19:05Z, "سليغرس"): the same person spelled two ways on the same day. Slegers ends in "s", so "سليغرس" (س) is faithful and "سليغرز" (ز) is wrong. Full name first: canonicalizeArNames walks the list in order, so the full-name pair fires before the bare-surname pair below.
  ["سليغرز", "سليغرس"], // bare surname, same defect — a draft may name her by surname only.
  ["محكمة التحقيق الرياضية", "محكمة التحكيم الرياضية"], // PROVEN 2026-11-24, post 122113760433518080 (AFCON 2025 / CAS): the model wrote "التحقيق" (investigation) for the Court of Arbitration for Sport — the court is "التحكيم" (arbitration). Full-phrase match only; bare "التحقيق" elsewhere is untouched.
];

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Near-miss club-name correction (fix 2026-11-25, Sports post
// 122114156865518080): the LLM wrote "بورسيا دورتموند" (missing و)
// twice. A multi-word canonical club name is corrected only when
// EXACTLY ONE of its words is at edit distance 1 from the text's
// word and every other word matches exactly, in order — the exact
// sibling word is the anchor, so a correction can never fire on an
// unrelated real word. It is also skipped when two different
// canonical names match the same window (ambiguous). Single-word
// club names have no anchor and are left alone (documented limit:
// "ليفربول" misspelled with no sibling word is not corrected).
// Attached prefixes (ال، و/ف/ب/ل/ك) are stripped for matching and
// preserved in the replacement. Canonical names come from the
// worker's own MATCH_TEAMS_EN Arabic side (440 base names), the
// same table the match-dedup and scorer checks use. Returns
// {text, fixed} where fixed lists "wrong→right" pairs.
function editDistIsOne(a, b) {
  if (a === b) return false;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    let diff = 0;
    for (let i = 0; i < la; i++) if (a[i] !== b[i] && ++diff > 1) return false;
    return diff === 1;
  }
  const [s, l] = la < lb ? [a, b] : [b, a]; // s shorter by exactly 1
  let i = 0, j = 0, skipped = false;
  while (i < s.length && j < l.length) {
    if (s[i] === l[j]) { i++; j++; }
    else if (!skipped) { skipped = true; j++; }
    else return false;
  }
  return true;
}
let _clubNameIndex = null;
function clubNameIndex() {
  if (_clubNameIndex) return _clubNameIndex;
  const idx = new Map();
  const seen = new Set();
  for (const [, ar] of MATCH_TEAMS_EN) {
    const base = String(ar).split("|")[0].replace(/ للسيدات$/, "").trim();
    if (!base || seen.has(base)) continue;
    seen.add(base);
    const table = base.split(/\s+/).filter(Boolean);
    if (table.length < 2 || table.length > 4) continue;
    const norm = table.map((w) => normArKey(w));
    table.forEach((w, pos) => {
      const k = norm[pos];
      if (!idx.has(k)) idx.set(k, []);
      idx.get(k).push({ norm, table, pos });
    });
  }
  _clubNameIndex = idx;
  return idx;
}
function correctNearMissTeamNames(text) {
  const src = String(text || "");
  const idx = clubNameIndex();
  // Each raw word carries its plausible cores, full word FIRST:
  // the word itself, then ال-stripped, prefix-stripped (و/ف/ب/ل/ك),
  // prefix+ال-stripped. A position matches a canonical word when ANY
  // core is exactly equal to it, and is a near-miss when any core is
  // at edit distance 1 — so "وبوروسيا" resolves exactly (no change),
  // "وبورسيا" corrects to "وبوروسيا" (prefix preserved), and bare
  // "بورسيا" corrects to "بوروسيا" (the full word is tried before
  // any strip, so its ب is never eaten — the first version stripped
  // blindly and turned "وبوروسيا" into "وببوروسيا").
  const words = [];
  for (const m of src.matchAll(/[\u0600-\u06FF]+/gu)) {
    const raw = m[0];
    const variants = [];
    const seen = new Set();
    const push = (core, off) => {
      if (core.length < 3 || seen.has(core)) return;
      seen.add(core);
      variants.push({ core, start: m.index + off, norm: normArKey(core) });
    };
    push(raw, 0);
    if (raw.startsWith("ال") && raw.length > 3) push(raw.slice(2), 2);
    if (raw.length > 3 && "وفبلك".includes(raw[0])) {
      push(raw.slice(1), 1);
      const rest = raw.slice(1);
      if (rest.startsWith("ال") && rest.length > 3) push(rest.slice(2), 3);
    }
    words.push({ variants });
  }
  if (words.length < 2) return { text: src, fixed: [] };
  const fixed = [];
  let out = src;
  let shift = 0; // replacement length drift vs the original string
  for (let i = 0; i < words.length;) {
    let applied = null;
    for (let len = 2; len <= 4 && i + len <= words.length; len++) {
      const cands = new Map();
      for (let j = 0; j < len; j++) {
        for (const v of words[i + j].variants) {
          for (const e of idx.get(v.norm) || []) {
            if (e.norm.length !== len || e.pos !== j) continue;
            cands.set(e.norm.join(" "), e);
          }
        }
      }
      const corrections = [];
      for (const e of cands.values()) {
        let miss = -1, missVar = null, missOk = true;
        for (let j = 0; j < len; j++) {
          const vs = words[i + j].variants, cw = e.norm[j];
          if (vs.some((v) => v.norm === cw)) continue; // exact, any core
          let near = null;
          for (const v of vs) {
            if (v.core.length < 3 || cw.length < 3) continue;
            if (editDistIsOne(v.norm, cw)) { near = v; break; }
          }
          if (!near) { missOk = false; break; }
          if (miss !== -1) { missOk = false; break; }
          miss = j; missVar = near;
        }
        if (missOk && miss !== -1) corrections.push({ pos: miss, wrong: missVar.core, right: e.table[miss], span: missVar });
      }
      // Unambiguous only: every matching name must agree on the same
      // position and replacement word. An ambiguous window does not
      // apply — but a longer window starting here may still match, so
      // only break out of the length loop on a real application.
      if (corrections.length) {
        const first = corrections[0];
        if (corrections.every((c) => c.pos === first.pos && c.right === first.right)) {
          applied = { ...first, at: i + first.pos };
          break;
        }
      }
    }
    if (applied) {
      const from = applied.span.start + shift;
      out = out.slice(0, from) + applied.right + out.slice(from + applied.span.core.length);
      shift += applied.right.length - applied.span.core.length;
      fixed.push(applied.wrong + "→" + applied.right);
      i = applied.at + 1;
    } else {
      i++;
    }
  }
  return { text: out, fixed };
}

// Deterministic name canonicalization: replace every whole occurrence
// of a known-wrong Arabic name with the canonical form. Returns
// {text, fixed} where fixed lists the wrong forms replaced.
function canonicalizeArNames(text) {
  let out = text || "";
  const fixed = [];
  for (const [bad, good] of AR_NAME_FIXES) {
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