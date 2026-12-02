// Regression tests: w60-F01 — containsBannedSports substring false
// positives (fix-everything round-3 w11, 2 Dec 2026). The ban check was a
// raw substring test, so "ILS" fired inside "fails"/"details"/"trails"/
// "nails"/"rails" and "AED" inside "Maeda", silently dropping legitimate
// English breaking stories in pickBreakingItem with no log or counter.
// It now matches on whole tokens (a term must start a token, after
// stripping Arabic clitic prefixes و/ف/ب/ل/ك and the definite article ال),
// so no existing true positive is lost — including clitic forms — while
// the mid-word false positives pass through.
// Run: node tests/test-perfile-fix-w11-r3-w60-F01.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function loadWorker() {
  const src = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "w60f01-test-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { containsBannedSports };\n");
  return import(pathToFileURL(file).href);
}
const { containsBannedSports } = await loadWorker();

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// False positives from the brief — must now PASS (not banned).
check("\"fails\" no longer bans", containsBannedSports("Real Madrid star fails to train ahead of Clasico") === false);
check("\"details\" no longer bans", containsBannedSports("Match details: full-time report") === false);
check("\"trails\" no longer bans", containsBannedSports("The team trails by two goals") === false);
check("\"nails\" no longer bans", containsBannedSports("Nails it from the spot") === false);
check("\"rails\" no longer bans", containsBannedSports("Saka rails against the decision") === false);
check("\"Maeda\" no longer bans", containsBannedSports("Maeda scores the winner for Celtic") === false);
check("\"Daizen Maeda on target\" no longer bans", containsBannedSports("Daizen Maeda on target") === false);
check("clean story still passes", containsBannedSports("Real Madrid win the Clasico") === false);
check("clean story still passes (2)", containsBannedSports("Player signs new deal with club") === false);

// Genuine bans from the brief — must still ban.
check("\"UAE\" still bans", containsBannedSports("UAE announces new league deal") === true);
check("\"Israel\" still bans", containsBannedSports("Israel FA confirms friendly") === true);
check("\"الإمارات\" still bans", containsBannedSports("الإمارات تعلن عن صفقة جديدة") === true);
check("standalone \"AED\" still bans", containsBannedSports("Transfer fee quoted in AED") === true);
check("standalone \"ILS\" still bans", containsBannedSports("Fee quoted in ILS") === true);

// Opus condition: no existing true positive dropped, incl. Arabic
// clitic forms (ال، و، ب، ل + term) and derived name forms.
check("\"وإسرائيل\" (و + term) still bans", containsBannedSports("فازت وإسرائيل في المباراة") === true);
check("\"للإمارات\" (ل + term) still bans", containsBannedSports("الصفقة للإمارات") === true);
check("\"بالإمارات\" (ب + term) still bans", containsBannedSports("المنتخب بالإمارات") === true);
check("\"فالإمارات\" (ف + term) still bans", containsBannedSports("فالإمارات تعلن") === true);
check("\"ولإسرائيل\" (و + ل + term) still bans", containsBannedSports("ولإسرائيل موقف") === true);
check("\"الامارات\" (no-hamza form) still bans", containsBannedSports("الامارات تعلن") === true);
check("\"Israeli\" (derived name) still bans", containsBannedSports("Israeli FA confirms friendly") === true);
check("\"الإسرائيلي\" (derived name) still bans", containsBannedSports("المنتخب الإسرائيلي يفوز") === true);
check("\"الإماراتي\" (derived name) still bans", containsBannedSports("اللاعب الإماراتي يسجل") === true);
check("gore word \"ذبح\" still bans", containsBannedSports("مشاهد ذبح في التقرير") === true);
check("gore word \"الذبح\" (ال + term) still bans", containsBannedSports("مشاهد الذبح في التقرير") === true);
check("gore phrase \"جثة ممزقة\" still bans", containsBannedSports("العثور على جثة ممزقة") === true);
check("gore phrase \"قطع رأس\" still bans", containsBannedSports("جريمة قطع رأس تهز المدينة") === true);
check("\"UAE-based\" (hyphenated) still bans", containsBannedSports("UAE-based club signs striker") === true);

// Mid-token occurrences are no longer bans (the \b warning in APPLY2:
// a boundary must not match inside "xالإمارات").
check("\"xالإمارات\" (mid-token) no longer bans", containsBannedSports("xالإمارات") === false);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
