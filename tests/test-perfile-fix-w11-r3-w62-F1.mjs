// Regression tests: w62-F1 — Q&A penalty misses the Arabic question mark
// (fix-everything round-3 w11, 2 Dec 2026). scoreBreakingItem's Q&A
// penalty checked only the ASCII "?" — Arabic titles use "؟" (U+061F),
// so an Arabic question title scored 60 (official+ucl+big-club) and
// crossed BREAKING_MIN_SCORE 50, while the identical title with ASCII
// "?" scored 30 (qna applied) and was blocked. The fix adds
// title.includes("؟") to the same condition. Values (-30) and the
// threshold are untouched; the check stays title-scoped (a "؟" in the
// description alone does not penalise).
// Run: node tests/test-perfile-fix-w11-r3-w62-F1.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function loadWorker() {
  const src = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "w62f1-test-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { scoreBreakingItem };\n");
  return import(pathToFileURL(file).href);
}
const { scoreBreakingItem } = await loadWorker();

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const score = (title, description = "") => scoreBreakingItem({ title, description });
const hasQna = (r) => r.reasons.includes("qna");
const qnaCount = (r) => r.reasons.filter((x) => x === "qna").length;

// Brief cases — the Arabic ؟ title now earns the qna penalty.
let r = score("رسمياً: هل يفوز ريال مدريد بدوري أبطال أوروبا؟");
check("brief F1a: Arabic ؟ title scores 30 with qna (was 60, no qna)", r.score === 30 && hasQna(r), JSON.stringify(r));
r = score("رسمياً: هل يفوز ريال مدريد بدوري أبطال أوروبا?");
check("brief F1b: ASCII ? title still scores 30 with qna", r.score === 30 && hasQna(r), JSON.stringify(r));
check("brief pair: Arabic ؟ and ASCII ? now score identically", score("رسمياً: هل يفوز ريال مدريد بدوري أبطال أوروبا؟").score === score("رسمياً: هل يفوز ريال مدريد بدوري أبطال أوروبا?").score);

// Threshold-crossing Arabic question: official + world-cup + big-club.
r = score("رسمياً: هل يفوز ريال مدريد بكأس العالم؟");
check("Arabic ؟ World Cup question scores 35 with qna, below 50 (was 65)", r.score === 35 && hasQna(r), JSON.stringify(r));

// ؟ in other positions / languages.
r = score("هل يفوز ريال مدريد بدوري أبطال أوروبا؟");
check("bare Arabic ؟ question scores 0 with qna (was 30)", r.score === 0 && hasQna(r), JSON.stringify(r));
r = score("؟هل يفوز ريال مدريد بدوري أبطال أوروبا");
check("leading ؟ still triggers qna", r.score === 0 && hasQna(r), JSON.stringify(r));
r = score("Will Real Madrid win the Champions League؟");
check("Latin title with Arabic ؟ scores 0 with qna (was 30)", r.score === 0 && hasQna(r), JSON.stringify(r));
r = score("رسمياً: هل يفوز ريال مدريد بدوري أبطال أوروبا؟?");
check("both ؟ and ? in one title: single -30, qna pushed once", r.score === 30 && qnaCount(r) === 1, JSON.stringify(r));

// The check stays title-scoped: ؟ in the description alone is not a qna.
r = score("رسمياً: ريال مدريد يفوز بدوري أبطال أوروبا", "هل يفوز؟");
check("؟ in description only: still 60, no qna", r.score === 60 && !hasQna(r), JSON.stringify(r));

// Word-based fallbacks and the plain statement control are unchanged.
r = score("أسئلة الجماهير: ريال مدريد");
check("word fallback \"أسئلة\" still earns qna", r.score === 0 && hasQna(r), JSON.stringify(r));
r = score("سؤال: هل يرحل مدرب ريال مدريد؟");
check("word fallback \"سؤال\" still earns qna", hasQna(r), JSON.stringify(r));
r = score("رسمياً: ريال مدريد يفوز بدوري أبطال أوروبا");
check("plain statement control: 60, no qna", r.score === 60 && !hasQna(r), JSON.stringify(r));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
