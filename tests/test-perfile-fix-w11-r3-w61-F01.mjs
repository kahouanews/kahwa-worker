// Regression tests: w61-F01 — "draw" substring matches "withdraw(s)"
// (fix-everything round-3 w11, 2 Dec 2026). A withdrawal headline scored
// as a draw-results story: phantom +10 "draw" and +40 "major-draw" (+50
// alone crosses BREAKING_MIN_SCORE 50), so a routine squad withdrawal
// reached the LLM as breaking news. "draw" now matches as a whole word
// (draw/draws/drawn), while the Arabic "قرعة" stays a substring match
// ("القرعة" is the same word with the article). Values (+10/+40) and the
// threshold are untouched.
// Run: node tests/test-perfile-fix-w11-r3-w61-F01.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function loadWorker() {
  const src = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "w61f01-test-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { scoreBreakingItem };\n");
  return import(pathToFileURL(file).href);
}
const { scoreBreakingItem } = await loadWorker();

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const score = (title, description = "") => scoreBreakingItem({ title, description });
const hasNoDraw = (r) => !r.reasons.includes("draw") && !r.reasons.includes("major-draw");

// Withdrawal headlines from the brief — no draw points any more.
let r = score("Star withdraws from World Cup");
check("\"Star withdraws from World Cup\" scores 25, no draw", r.score === 25 && hasNoDraw(r), JSON.stringify(r));
r = score("Official: star withdraws from World Cup");
check("\"Official: star withdraws from World Cup\" scores 55 (official+world-cup only)", r.score === 55 && hasNoDraw(r), JSON.stringify(r));
r = score("Key player withdraws from AFCON squad");
check("\"Key player withdraws from AFCON squad\" scores 25, no draw", r.score === 25 && hasNoDraw(r), JSON.stringify(r));
r = score("Star withdrawal hits World Cup squad");
check("\"Star withdrawal hits World Cup squad\" scores 25, no draw", r.score === 25 && hasNoDraw(r), JSON.stringify(r));
r = score("Star withdrawn from World Cup squad");
check("\"Star withdrawn from World Cup squad\" scores 25, no draw", r.score === 25 && hasNoDraw(r), JSON.stringify(r));
r = score("Player withdraws from Champions League squad");
check("\"Player withdraws from Champions League squad\" scores 20, no draw", r.score === 20 && hasNoDraw(r), JSON.stringify(r));

// Real draws keep their points (Opus step-4 test: "withdraws" scores 0,
// "draw" still scores +50).
r = score("World Cup draw: groups revealed");
check("\"World Cup draw: groups revealed\" still 75", r.score === 75 && r.reasons.includes("draw") && r.reasons.includes("major-draw"), JSON.stringify(r));
r = score("Teams drawn for Champions League quarter-final");
check("\"Teams drawn for Champions League quarter-final\" still 80 (drawn keeps points)", r.score === 80 && r.reasons.includes("draw") && r.reasons.includes("major-draw"), JSON.stringify(r));
r = score("World Cup draw results announced");
check("\"World Cup draw results announced\" still 75", r.score === 75 && r.reasons.includes("draw") && r.reasons.includes("major-draw"), JSON.stringify(r));
r = score("Champions League draws made in Nyon");
check("\"Champions League draws made in Nyon\" keeps draw points", r.reasons.includes("draw"), JSON.stringify(r));
r = score("قرعة كأس العالم: المجموعات");
check("Arabic \"قرعة\" still scores draw", r.reasons.includes("draw"), JSON.stringify(r));
r = score("القرعة تحدد مواجهات دوري أبطال أوروبا");
check("Arabic \"القرعة\" (article form) still scores draw", r.reasons.includes("draw"), JSON.stringify(r));

// Mixed headline: a real draw word alongside a withdrawal still counts.
r = score("Star withdraws from World Cup draw ceremony");
check("withdrawal + real \"draw\" in one title still scores draw", r.reasons.includes("draw"), JSON.stringify(r));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
