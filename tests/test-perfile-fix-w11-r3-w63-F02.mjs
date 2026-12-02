// Regression tests: w63-F02 — countWordRe allows the definite article
// on EVERY word of a multi-word count, not just single-word counts
// (fix-everything round-3 w11, 2 Dec 2026). countWordRe added the
// optional article `(?:ال)?` only when the count was a single word, so
// "ثلاثة الأهداف" / "أربعة الأهداف" / "خمسة الأهداف" / "سوبر الهاتريك"
// never matched their count regexes and extractScorerClaims extracted
// nothing — the breaking scorer check then took the no-claim path and
// the draft passed completely unverified (fail-OPEN, the opposite
// direction from w63-F01). The fix prefixes every part with `(?:ال)?`:
// first word, second word, or both. Single-word behaviour is
// byte-identical (the same `(?:ال)?` prefix), so no existing match is
// lost. No thresholds, weights, gates or mechanisms changed.
// NOTE on fail-first: article-on-first-word-only forms ("الثلاثة
// أهداف", "السوبر هاتريك") already matched on pristine main by
// substring slide, so they are CONTROLS here, not defect cases. The
// defect cases are the article on the SECOND word (and on both words).
// Run: node tests/test-perfile-fix-w11-r3-w63-F02.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function loadWorker() {
  const src = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "w63f02-test-"));
  const file = join(dir, "worker-under-test.mjs");
  // countWordRe is not exported; extractScorerClaims already is, so only
  // the helper needs the appended export (re-exporting
  // extractScorerClaims would be a duplicate-export SyntaxError).
  writeFileSync(file, src + "\nexport { countWordRe };\n");
  return import(pathToFileURL(file).href);
}
const { countWordRe, extractScorerClaims } = await loadWorker();

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const re = (word) => new RegExp(countWordRe(word));
const claims = (text) => extractScorerClaims(text).claims;
const hasCount = (text, n) => claims(text).some((c) => c.count === n);
const hasCountBy = (text, n, player) => claims(text).some((c) => c.count === n && c.player === player);

// ---- countWordRe level: the brief's exact table ----
// Bare forms (controls — matched on pristine).
check("bare 'ثلاثة أهداف' matches", re("ثلاثة أهداف").test("ثلاثة أهداف"));
check("bare 'سوبر هاتريك' matches", re("سوبر هاتريك").test("سوبر هاتريك"));
// Definite article on the SECOND word (defect — no match on pristine).
check("definite 'ثلاثة الأهداف' matches", re("ثلاثة أهداف").test("ثلاثة الأهداف"));
check("definite 'أربعة الأهداف' matches", re("أربعة أهداف").test("أربعة الأهداف"));
check("definite 'خمسة الأهداف' matches", re("خمسة أهداف").test("خمسة الأهداف"));
check("definite 'سوبر الهاتريك' matches", re("سوبر هاتريك").test("سوبر الهاتريك"));
// Definite article on BOTH words (defect — no match on pristine).
check("definite 'الثلاثة الأهداف' matches", re("ثلاثة أهداف").test("الثلاثة الأهداف"));
check("definite 'السوبر الهاتريك' matches", re("سوبر هاتريك").test("السوبر الهاتريك"));
// Definite article on the FIRST word only (controls — already matched
// on pristine by substring slide, must keep matching).
check("definite 'الثلاثة أهداف' still matches", re("ثلاثة أهداف").test("الثلاثة أهداف"));
check("definite 'السوبر هاتريك' still matches", re("سوبر هاتريك").test("السوبر هاتريك"));
// Single-word controls (byte-identical behaviour — matched on pristine).
check("single-word 'الهدفين' still matches", re("هدفين").test("الهدفين"));
check("single-word 'الهاتريك' still matches", re("هاتريك").test("الهاتريك"));
// Negatives: a wrong number / a missing first word must not match.
check("3-goal pattern does NOT match 'أربعة الأهداف'", !re("ثلاثة أهداف").test("أربعة الأهداف"));
check("'سوبر هاتريك' pattern does NOT match bare 'هاتريك'", !re("سوبر هاتريك").test("هاتريك"));

// ---- End-to-end through exported extractScorerClaims (fail-open path) ----
// Pattern A (verb name count), bare controls — extracted on pristine.
check("e2e bare 'سجل هالاند ثلاثة أهداف' extracts n=3",
  hasCountBy("سجل هالاند ثلاثة أهداف في المباراة", 3, "هالاند"),
  JSON.stringify(claims("سجل هالاند ثلاثة أهداف في المباراة")));
check("e2e bare 'سجل هالاند سوبر هاتريك' extracts n=4",
  hasCount("سجل هالاند سوبر هاتريك في المباراة", 4),
  JSON.stringify(claims("سجل هالاند سوبر هاتريك في المباراة")));
// Pattern A, definite second word (defect — zero claims on pristine).
check("e2e definite 'سجل هالاند ثلاثة الأهداف' extracts n=3 for هالاند",
  hasCountBy("سجل هالاند ثلاثة الأهداف في المباراة", 3, "هالاند"),
  JSON.stringify(claims("سجل هالاند ثلاثة الأهداف في المباراة")));
check("e2e definite 'سجل هالاند أربعة الأهداف' extracts n=4",
  hasCount("سجل هالاند أربعة الأهداف في المباراة", 4),
  JSON.stringify(claims("سجل هالاند أربعة الأهداف في المباراة")));
check("e2e definite 'سجل هالاند خمسة الأهداف' extracts n=5",
  hasCount("سجل هالاند خمسة الأهداف في المباراة", 5),
  JSON.stringify(claims("سجل هالاند خمسة الأهداف في المباراة")));
check("e2e definite 'سجل هالاند سوبر الهاتريك' extracts n=4",
  hasCount("سجل هالاند سوبر الهاتريك في المباراة", 4),
  JSON.stringify(claims("سجل هالاند سوبر الهاتريك في المباراة")));
// Pattern B (name verb count), definite second word (defect) + bare control.
check("e2e pattern B 'هالاند سجل ثلاثة الأهداف' extracts n=3",
  hasCount("هالاند سجل ثلاثة الأهداف في المباراة", 3),
  JSON.stringify(claims("هالاند سجل ثلاثة الأهداف في المباراة")));
check("e2e pattern B bare 'هالاند سجل ثلاثة أهداف' extracts n=3",
  hasCount("هالاند سجل ثلاثة أهداف في المباراة", 3),
  JSON.stringify(claims("هالاند سجل ثلاثة أهداف في المباراة")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
