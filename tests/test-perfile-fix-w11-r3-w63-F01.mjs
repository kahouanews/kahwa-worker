// Regression tests: w63-F01 — latinNameSkeleton splits æ/œ/ı names
// (fix-everything round-3 w11, 2 Dec 2026). normLatin does not fold æ, œ
// or ı (dotless i): NFKD has no decomposition for them, so the
// /[^a-z0-9]+/ split in latinNameSkeleton cut the name at those letters
// ("Lægreid" -> ["l","grd"]) and scorerNamesMatch returned false, so
// crosscheckBreakingScorers dropped the true scorer claim (fail-closed:
// lost true posts, never a wrong publish).
// The fix folds the three letters inside latinNameSkeleton only
// (æ -> ae, œ -> oe, ı -> i, mirroring fmNmBase), before the split.
// The shared normLatin helper is intentionally NOT touched: it feeds
// many other matchers, and this brief's expected behaviour is only
// about latinNameSkeleton / scorerNamesMatch.
// Run: node tests/test-perfile-fix-w11-r3-w63-F01.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function loadWorker() {
  const src = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "w63f01-test-"));
  const file = join(dir, "worker-under-test.mjs");
  // latinNameSkeleton / scorerNamesMatch are already exported by worker.js,
  // so no export line is appended (a duplicate export would be a SyntaxError).
  writeFileSync(file, src);
  return import(pathToFileURL(file).href);
}
const { latinNameSkeleton, scorerNamesMatch, normLatin } = await loadWorker();

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Defect cases from the brief — must now skeletonise as ONE token.
check("\"Lægreid\" -> [\"lgrd\"]", eq(latinNameSkeleton("Lægreid"), ["lgrd"]), JSON.stringify(latinNameSkeleton("Lægreid")));
check("\"Hæstad\" -> [\"hstd\"]", eq(latinNameSkeleton("Hæstad"), ["hstd"]), JSON.stringify(latinNameSkeleton("Hæstad")));
check("\"Cœur\" -> [\"kr\"]", eq(latinNameSkeleton("Cœur"), ["kr"]), JSON.stringify(latinNameSkeleton("Cœur")));
check("\"Işık\" -> [\"sk\"]", eq(latinNameSkeleton("Işık"), ["sk"]), JSON.stringify(latinNameSkeleton("Işık")));
check("scorerNamesMatch(\"لاغريد\", \"Lægreid\")", scorerNamesMatch("لاغريد", "Lægreid") === true);
check("scorerNamesMatch(\"هاستاد\", \"Hæstad\")", scorerNamesMatch("هاستاد", "Hæstad") === true);
check("scorerNamesMatch(\"كور\", \"Cœur\")", scorerNamesMatch("كور", "Cœur") === true);
// Uppercase forms: normLatin lowercases first, so Æ/Œ must fold too.
check("\"LÆGREID\" -> [\"lgrd\"]", eq(latinNameSkeleton("LÆGREID"), ["lgrd"]), JSON.stringify(latinNameSkeleton("LÆGREID")));
check("\"CŒUR\" -> [\"kr\"]", eq(latinNameSkeleton("CŒUR"), ["kr"]), JSON.stringify(latinNameSkeleton("CŒUR")));
// Multi-token æ name: only the æ token was split before; others unaffected.
check("\"Sturla Holm Lægreid\" tokens", eq(latinNameSkeleton("Sturla Holm Lægreid"), ["strl", "hlm", "lgrd"]), JSON.stringify(latinNameSkeleton("Sturla Holm Lægreid")));

// Controls from the brief — must keep passing exactly as before.
check("control Yamal -> [\"yml\"]", eq(latinNameSkeleton("Yamal"), ["yml"]));
check("control Yamal matches", scorerNamesMatch("يامال", "Yamal") === true);
check("control Messi -> [\"ms\"]", eq(latinNameSkeleton("Messi"), ["ms"]));
check("control Mbappé -> [\"mb\"]", eq(latinNameSkeleton("Mbappé"), ["mb"]));
check("control Mbappé matches", scorerNamesMatch("مبابي", "Mbappé") === true);
// Uppercase of dotless ı IS plain ASCII I, which normLatin lowercases
// to "i" before the fold — so "IŞIK" already worked on pristine main;
// kept as a regression guard, not a defect case.
check("control \"IŞIK\" -> [\"sk\"] (ASCII-I uppercase already worked)", eq(latinNameSkeleton("IŞIK"), ["sk"]), JSON.stringify(latinNameSkeleton("IŞIK")));
check("control Haaland -> [\"hlnd\"]", eq(latinNameSkeleton("Haaland"), ["hlnd"]));
check("control Schmidt -> [\"shmdt\"]", eq(latinNameSkeleton("Schmidt"), ["shmdt"]));
check("different names still do not match", scorerNamesMatch("يامال", "Lægreid") === false);
check("empty name -> []", eq(latinNameSkeleton(""), []));
check("bare \"æ\" -> [] (ae is all vowels, dropped)", eq(latinNameSkeleton("æ"), []));

// Narrow-site guard: the shared normLatin helper is unchanged by this fix.
check("normLatin still leaves æ unfolded (shared helper untouched)", normLatin("Lægreid") === "lægreid", JSON.stringify(normLatin("Lægreid")));

// NOTE (out of scope, not asserted as a match): scorerNamesMatch("إشيق",
// "Işık") stays false even after this fix, because the Arabic skeleton
// maps ش -> "sh" and ق -> "q" while the Latin skeleton gives "sk" — a
// separate transliteration gap, not the æ/œ/ı split this brief covers.

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
