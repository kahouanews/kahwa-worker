function arabicRatio(t) {
  const letters = String(t || "").match(/[\p{L}]/gu) || [];
  if (letters.length === 0) return 0;
  const arabic = letters.filter((c) => /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(c)).length;
  return arabic / letters.length;
}
// Script purity (fix 2026-11-25, Sports post 122114067741518080):
// the Diallo post rendered Motsepe's name as "موتسపే" — two Telugu
// letters (U+0C2A U+0C47) inside an Arabic name. The Arabic gate
// (ratio >= 0.7) cannot catch 2 foreign letters among hundreds of
// Arabic ones, so a post can ship garbled. Allowed letter scripts in
// writer output: Arabic and Latin (incl. Latin Extended, for short
// tokens like FIFA/UEFA and names like "L'Équipe"). Any letter from
// another script — Telugu, Devanagari, Cyrillic, CJK, Hebrew, Greek,
// … — fails. Digits and punctuation are not letters and are untouched.
// Pure function; the chain (validLlmText), the slot gate
// (diagnoseSlotLlm) and the breaking gate (checkBreakingText) all use
// it.
// 2026-11-26 (Sports post 122114418435518080): "گابرييل جيسوس" —
// گ (U+06AF, Persian/Kurdish gaf) PASSED the old check, because it
// allowlisted the WHOLE Arabic block (U+0600–U+06FF) and گ IS an
// Arabic-script letter. The check is now an ALLOWLIST of the letters
// Arabic actually uses: U+0621–U+064A (the 28-letter alphabet +
// hamza forms + tatweel), U+0671 (alef wasla), tashkeel and Quranic
// marks, plus the presentation forms. Persian/Kurdish/Urdu letters
// (گ چ پ ژ ڤ ۆ ں ی ے ھ ٹ ڈ ڑ ک ...) now fail as script-purity.
// Verified: worker.js itself contains zero non-allowlisted
// Arabic-block letters, so no own string can trip the tighter check.
function foreignScriptLetters(t) {
  const out = [];
  for (const ch of String(t || "")) {
    // Letters AND combining marks: U+0C47 (Telugu vowel sign) is a
    // mark, not a letter — the live "موتسపే" carries one of each.
    // Arabic marks (tashkeel U+064B–U+0652, U+0670) sit inside the
    // allowed ranges and stay allowed; Latin combining marks
    // (U+0300–U+036F, e.g. a decomposed é) stay allowed too.
    if (!/[\p{L}\p{M}]/u.test(ch)) continue;
    if (/[\u0621-\u064A\u0671\u064B-\u0652\u0654-\u0655\u0670\u06D6-\u06ED\uFB50-\uFDFF\uFE70-\uFEFFA-Za-z\u00C0-\u024F\u0300-\u036F\u1E00-\u1EFF]/.test(ch)) continue;
    if (!out.includes(ch)) out.push(ch);
  }
  return out;
}
function checkScriptPurity(headline, body) {
  const bad = [...new Set([...foreignScriptLetters(headline), ...foreignScriptLetters(body)])];
  return bad.length === 0
    ? { ok: true }
    : { ok: false, bad: bad.map((c) => "script:U+" + c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")) };
}
// Arabic quality gate: mostly Arabic script, and no long Latin run
// (an untranslated English phrase such as "part jump shot, part
// dunk" is a Latin run of 20+ chars). Proper nouns must be
// transliterated into Arabic; a short Latin token (FIFA, UEFA) is
// tolerated up to 15 chars.
function validArabicText(t, minLen, maxLen) {
  if (!t || t.length < minLen || t.length > maxLen) return false;
  if (arabicRatio(t) < 0.7) return false;
  if (/[A-Za-z]{16,}/.test(t)) return false;
  return true;
}
// Anti-filler openers (fix 2026-11-20, slot-quality): the ghost output
// started with "ستستعرض" and sailed through the Arabic gate. Hoisted to
// module scope 2026-11-21 (F2) so parseSlotLlm and diagnoseSlotLlm share
// one list; SPORTS ONLY — News/Haya revert to the pre-#42 parse (Arabic
// gate only) via opts.strictFiller=false.
const FILLER_OPENERS = ["ستستعرض", "تشير تقارير", "تستعرض", "في هذا الخبر"];

// F2 (2026-11-21) — graded Arabic gate. Diagnose, don't just null:
// parseSlotLlm's bare null could not tell a headline fail from a body
// fail, so the caller could not grade, repair or re-pick. diagnoseSlotLlm
// returns {ok:true, headline, body, headlineRatio, bodyRatio} or
// {ok:false, reason, headline, body, headlineRatio, bodyRatio} with
// reason in unparseable | headline-ratio | headline-latin-run |
// body-ratio | body-latin-run | body-filler | body-short. Pure function,
// same thresholds and same check order as the old parseSlotLlm (headline
// first, then body, then filler). Length buckets: a headline outside
// 8–120 maps to headline-ratio, a body over 600 chars to body-ratio
// (the design has no headline-length / body-long reasons); a body under
// 40 chars is body-short.
function diagnoseSlotLlm(text, opts = {}) {
  if (!text) return { ok: false, reason: "unparseable", headline: "", body: "", headlineRatio: 0, bodyRatio: 0 };
  let headline = "", body = "";
  const blocks = String(text).split(/\n\s*\n/);
  if (blocks.length >= 2) {
    headline = blocks[0].trim();
    body = blocks.slice(1).join("\n").trim();
  } else {
    const lines = String(text).split(/\n/).map((s) => s.trim()).filter(Boolean);
    if (lines.length < 2) return { ok: false, reason: "unparseable", headline: "", body: "", headlineRatio: 0, bodyRatio: 0 };
    headline = lines[0];
    body = lines.slice(1).join(" ");
  }
  const headlineRatio = arabicRatio(headline);
  const bodyRatio = arabicRatio(body);
  const latinRunLen = (t) => { const m = t.match(/[A-Za-z]{16,}/); return m ? m[0].length : 0; };
  const fail = (reason) => ({ ok: false, reason, headline, body, headlineRatio, bodyRatio });
  if (!headline || headline.length < 8 || headline.length > 120) return fail("headline-ratio");
  if (headlineRatio < 0.7) return fail("headline-ratio");
  if (latinRunLen(headline) >= 16) return fail("headline-ratio");
  if (!body || body.length < 40) return fail("body-short");
  if (body.length > 600) return fail("body-ratio");
  if (bodyRatio < 0.7) return fail("body-ratio");
  if (latinRunLen(body) >= 16) return fail("body-latin-run");
  if (opts.strictFiller !== false && FILLER_OPENERS.some((o) => body.startsWith(o))) return fail("body-filler");
  // 2026-11-25 (Sports post 122114067741518080): 2 Telugu letters
  // inside "موتسيبي" sailed through the ratio gate. Script purity is
  // a separate fail — Grade C, re-pick, never repair (the repair
  // preserves names literally, so it would keep the garbled name).
  const sp = checkScriptPurity(headline, body);
  if (!sp.ok) return fail("script-purity");
  return { ok: true, headline, body, headlineRatio, bodyRatio };
}

// Parse a slot LLM reply (LLM_SLOT_PROMPT format) into an Arabic
// headline + body. Returns null when the reply is not parseable or
// either part fails the Arabic gate. Thin wrapper over diagnoseSlotLlm
// since F2 (2026-11-21) — same behaviour, same signature.
function parseSlotLlm(text, opts = {}) {
  const d = diagnoseSlotLlm(text, opts);
  return d.ok ? { headline: d.headline, body: d.body } : null;
}

// F2 grades. Grade A — POST (today's rule, unchanged). Grade B —
// REPAIR-ELIGIBLE: headline passes AND body >= 40 chars AND (body ratio
// in [0.5, 0.7) OR filler opener OR one Latin run of 16–40 chars).
// Facts present, rendering weak → one repair call. Grade C — REJECT, no
// repair: headline fails, body ratio < 0.5, unparseable, body < 40 chars.
function gradeSlotDiag(diag) {
  if (!diag) return "C";
  if (diag.ok) return "A";
  const r = diag.reason;
  if (r === "live-unverifiable") return "C"; // 2026-11-26: FotMob unreachable for a score claim — re-pick, never repair (fail-closed, audit B H5)
  if (r === "unparseable" || r === "body-short") return "C";
  if (r === "headline-ratio" || r === "headline-latin-run") return "C";
  if (r === "body-filler") return "B";
  if (r === "body-ratio") return (diag.bodyRatio >= 0.5) ? "B" : "C";
  if (r === "body-latin-run") {
    const runs = (diag.body || "").match(/[A-Za-z]{16,}/g) || [];
    return (runs.length === 1 && runs[0].length <= 40) ? "B" : "C";
  }
  if (r === "fact-check") return "C"; // invented number/date — re-pick, never repair
  if (r === "gender-check") return "C"; // 2026-11-23: headline/body gender mismatch — re-pick, never repair (the repair prompt preserves wording literally)
  if (r === "match-dup") return "C"; // already posted in the last 72 h — re-pick, never repair
  if (r === "restoration-verb") return "C"; // 2026-11-24: reversed restoration verb (تُعيد for the regaining side) — re-pick, never repair
  if (r === "restoration-context") return "C"; // 2026-11-24: restoration story without the why (who stripped it, who restored it, when) — re-pick, never repair
  if (r === "stale-framing") return "C"; // 2026-11-24: future framing of an event the source says is over — re-pick, never repair
  if (r === "script-purity") return "C"; // 2026-11-25: garbled foreign-script letters — re-pick, never repair (the repair preserves names literally)
  if (r === "national-team-country") return "C"; // 2026-11-25: bare "المنتخب الوطني" for a non-Algerian team — re-pick, never repair
  if (r === "goalless-contradiction") return "C"; // 2026-11-25: stale 0-0 line contradicting a goal in the same post — re-pick, never repair
  if (r === "live-score") return "C"; // 2026-11-25: claimed score contradicted by FotMob live/final — re-pick, never repair
  if (r === "goal-count") return "C"; // 2026-11-26: claimed goal total contradicted by FotMob live/final (bare "بهدفين سجلهما") — re-pick, never repair
  if (r === "result-finality") return "C"; // 2026-11-25: unfinished match presented as a finished result — re-pick, never repair
  if (r === "fixture-pairing") return "C"; // 2026-11-25: named pairing is no real fixture that day — re-pick, never repair
  if (r === "result-no-score") return "C"; // 2026-11-26: result framed with no score ("بنتيجة غير معروفة") — re-pick, never repair
  if (r === "result-stale-event") return "C"; // 2026-11-26: finished match from an earlier day as fresh news — re-pick, never repair
  if (r === "appointment-unverified") return "C"; // 2026-11-26: "new" staff/appointment with no announcement in the source — re-pick, never repair
  if (r === "award-nameless") return "C"; // 2026-11-27 (audit E5): award post naming nobody — re-pick, never repair (the repair preserves wording literally)
  if (r === "award-count") return "C"; // 2026-11-27 (audit E5): claimed XI player count != named players — re-pick, never repair
  if (r === "award-unlabelled") return "C"; // 2026-11-27 (audit E5): XI post with no list label (UEFA/365) — re-pick, never repair
  if (r === "award-list-mix") return "C"; // 2026-11-27 (audit E5): XI attributed to the wrong list — re-pick, never repair
  if (r === "renewal-nameless") return "C"; // 2026-11-28 (audit F7): renewal post naming nobody — re-pick, never repair (the repair preserves wording literally)
  if (r === "appointment-nameless") return "C"; // 2026-11-28 (audit F7): appointment post naming nobody — re-pick, never repair
  if (r === "name-spelling") return "C"; // 2026-11-28 (audit F6): wrong spelling of a canonical name — re-pick, never repair
  if (r === "award-xi-mismatch") return "C"; // 2026-11-28 (audit F5): draft XI != the single source XI (omission/addition — a blend) — re-pick, never repair
  if (r === "award-toprated") return "C"; // 2026-11-28 (audit F5): top-rated claim with no source, wrong value, or a tie presented as sole-top — re-pick, never repair
  if (r === "causal-reversed") return "C"; // 2026-11-28 (audit F4): causal claim reversed vs the source ("reduced to 7 due to injuries" for a team that STARTED with 7) — re-pick, never repair
  if (r === "causal-unsupported") return "C"; // 2026-11-28 (audit F4): concrete cause the source never states — re-pick, never repair
  if (r === "result-direction") return "C"; // 2026-11-28 (audit F1): inverted scoreline (winner/loser flipped) — re-pick, never repair
  if (r === "event-date") return "C"; // 2026-11-28 (audit F3): event dated to the wrong month — re-pick, never repair
  if (r === "transfer-window") return "C"; // 2026-11-28 (audit F2): transfer dated to the wrong window — re-pick, never repair
  if (r === "fact-date") return "C"; // 2026-11-29 (audit Pass C N1): source dates the background fact to a different month/season — hard fail, re-pick, never repair
  if (r === "fact-date-unsupported") return "B"; // 2026-11-29 (audit Pass C N1): source dates nothing — the ladder strips the marker deterministically first (stripFactDateUnsupported); B is the fallback so an LLM repair leg can still try when the strip could not run
  if (r === "womens-qualifier") return "C"; // 2026-11-25: women's story without "للسيدات" — re-pick, never repair
  if (r === "stale-current-scores") return "C"; // 2026-11-25: "current results" from a >15-min-old source — re-pick, never repair
  if (r === "headline-body-current") return "C"; // 2026-11-25: headline promises the present, body is history only — re-pick, never repair
  if (r === "result_inverted") return "C"; // 2026-11-29 (Man City audit): claimed winner != real winner — re-pick, never repair
  if (r === "result_score_mismatch") return "C"; // 2026-11-29 (Man City audit): claimed scoreline != the fixture's scoreline — re-pick, never repair
  if (r === "result_month_mismatch") return "C"; // 2026-11-29 (Man City audit): claimed month/day != the fixture's date — re-pick, never repair
  if (r === "form_count_mismatch") return "C"; // 2026-11-29 (Man City audit): claimed W/D/L count != the last N — re-pick, never repair
  if (r === "manager_unverified") return "C"; // 2026-11-29 (Man City audit): verified manager paired with the wrong club — re-pick, never repair
  if (r === "result_unresolved") return "C"; // 2026-11-29 (Man City audit): result/form claim with no locatable fixture — re-pick, never repair
  if (r === "result_nodata") return "C"; // 2026-11-29 (Man City audit): both schedule legs down, claim unverifiable — re-pick, never repair
  if (r === "unparsed_result_claim") return "C"; // 2026-11-29 (Man City audit): result verb next to an unparseable number — re-pick, never repair
  return "C";
}

// 2026-11-23 (sports audit) — deterministic fact check for slot LLM
// output. The Arabic gate grades language only; it never checked whether
// the numbers/dates the model wrote are in the source at all, so four
// Sports posts invented facts (Man Utd "بثلاثة أهداف" for a 4-0,
// "الرابع من الشهر" for 22 Nov, "Amelia Shaw 12'" for Khadija Shaw 10',
// 1 Nov for a 22 Nov match). Every number/date in the LLM output must
// appear in the source (title + full description). Pure function.
// - Digits: Arabic-Indic (٠-٩) and Eastern Arabic-Indic (۰-۹) normalised
//   to Western on both sides; thousand commas stripped.
// - Number words on both sides: Arabic in the output, English in the
//   source ("four" -> 4, "tenth" -> 10), cardinals and ordinals.
// - Scores are checked as PAIRS ("4-0" must appear as 4-0 in the source,