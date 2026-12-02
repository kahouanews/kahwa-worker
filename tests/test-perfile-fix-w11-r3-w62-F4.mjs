// Regression tests: w62-F4 — longestWordRun was cubic-ish
// (fix-everything round-3 w11, 2 Dec 2026). For every k from min(n,m)
// down to 1 it rebuilt ALL b-windows with a join(" ") of length k and
// scanned all a-windows the same way, so the no-overlap case — the
// COMMON passing case on the breaking path, where draft and source
// share nothing — cost ~75-190 ms at 100v100 and ~150-190 ms at
// 150v150 of Worker CPU per breaking candidate. The replacement is the
// classic longest-common-substring DP over word arrays: same result
// for every input, O(n*m) cheap word comparisons, sub-ms at 150v150.
// Run: node tests/test-perfile-fix-w11-r3-w62-F4.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function loadWorker() {
  const src = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "w62f4-test-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { longestWordRun, isTransformed, normWords };\n");
  return import(pathToFileURL(file).href);
}
const { longestWordRun, isTransformed, normWords } = await loadWorker();

// Reference: the OLD cubic implementation, verbatim from main 3feef4b0
// (worker.js L11259-11268), for equivalence fuzzing.
function longestWordRunOld(a, b) {
  for (let k = Math.min(a.length, b.length); k >= 1; k--) {
    const bWindows = new Set();
    for (let i = 0; i + k <= b.length; i++) bWindows.add(b.slice(i, i + k).join(" "));
    for (let i = 0; i + k <= a.length; i++) {
      if (bWindows.has(a.slice(i, i + k).join(" "))) return k;
    }
  }
  return 0;
}

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---- Correctness (must hold on pristine AND patched) ----
check("empty vs empty = 0", longestWordRun([], []) === 0);
check("empty vs words = 0", longestWordRun([], ["alpha", "beta"]) === 0);
check("words vs empty = 0", longestWordRun(["alpha", "beta"], []) === 0);
check("no overlap = 0", longestWordRun(["alpha", "beta", "gamma"], ["delta", "epsilon", "zeta"]) === 0);
check("full overlap = 3", longestWordRun(["alpha", "beta", "gamma"], ["alpha", "beta", "gamma"]) === 3);
check("single shared word = 1", longestWordRun(["alpha", "zeta"], ["zeta", "beta"]) === 1);
check("middle run = 3", longestWordRun(["xray", "alpha", "beta", "gamma", "yankee"], ["quebec", "alpha", "beta", "gamma", "romeo"]) === 3);
check("run at start = 2", longestWordRun(["alpha", "beta", "xray"], ["alpha", "beta", "quebec"]) === 2);
check("run at end = 2", longestWordRun(["xray", "beta", "gamma"], ["quebec", "beta", "gamma"]) === 2);
check("longest of two runs wins = 4", longestWordRun(["alpha", "beta", "xray", "delta", "epsilon", "zeta", "eta"], ["alpha", "beta", "quebec", "delta", "epsilon", "zeta", "eta"]) === 4);
check("repeated words, run 3", longestWordRun(["go", "go", "go", "stop"], ["go", "go", "go", "go"]) === 3);
check("all same word = min length", longestWordRun(["go", "go", "go"], ["go", "go"]) === 2);
check("reversed order shares only singles = 1", longestWordRun(["alpha", "beta", "gamma"], ["gamma", "beta", "alpha"]) === 1);
check("Arabic words, run 3", longestWordRun(["ريال", "مدريد", "يفوز", "اليوم"], ["فاز", "ريال", "مدريد", "يفوز"]) === 3);
check("case-sensitive words stay distinct", longestWordRun(["Alpha", "Beta"], ["alpha", "beta"]) === 0);

// ---- Equivalence fuzz vs the old implementation (deterministic) ----
let seed = 20261202;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const VOCAB = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "go", "win", "cup", "final", "ريال", "مدريد", "هدف", "فوز"];
const randWords = (n) => Array.from({ length: n }, () => VOCAB[Math.floor(rnd() * VOCAB.length)]);
let fuzzMismatch = 0;
for (let t = 0; t < 400; t++) {
  const a = randWords(Math.floor(rnd() * 26));
  const b = randWords(Math.floor(rnd() * 26));
  if (longestWordRun(a, b) !== longestWordRunOld(a, b)) fuzzMismatch++;
}
check("fuzz: 400 random pairs match old implementation", fuzzMismatch === 0, `mismatches=${fuzzMismatch}`);
// Spliced-overlap fuzz: b shares a planted run of a.
let spliceMismatch = 0;
for (let t = 0; t < 100; t++) {
  const a = randWords(20 + Math.floor(rnd() * 10));
  const b = randWords(20 + Math.floor(rnd() * 10));
  const run = 1 + Math.floor(rnd() * 8);
  const at = Math.floor(rnd() * (a.length - run + 1));
  const into = Math.floor(rnd() * (b.length - run + 1));
  for (let i = 0; i < run; i++) b[into + i] = a[at + i];
  if (longestWordRun(a, b) !== longestWordRunOld(a, b)) spliceMismatch++;
}
check("fuzz: 100 planted-run pairs match old implementation", spliceMismatch === 0, `mismatches=${spliceMismatch}`);

// ---- Performance (FAIL-FIRST: these fail on pristine main) ----
// No-overlap inputs, median of 3 runs. Pristine measured on this VM:
// 100v100 ~75-190 ms, 150v150 ~150-190 ms. Patched: sub-ms.
const words = (n, tag) => Array.from({ length: n }, (_, i) => `${tag}word${i}`);
const medianMs = (fn) => {
  const rs = [];
  for (let i = 0; i < 3; i++) { const t0 = Date.now(); fn(); rs.push(Date.now() - t0); }
  return rs.sort((x, y) => x - y)[1];
};
const ms100 = medianMs(() => longestWordRun(words(100, "a"), words(100, "b")));
check(`100v100 no-overlap median ${ms100} ms < 50 ms (pristine ~75-190)`, ms100 < 50);
const ms150 = medianMs(() => longestWordRun(words(150, "a"), words(150, "b")));
check(`150v150 no-overlap median ${ms150} ms < 50 ms (pristine ~150-190)`, ms150 < 50);
const ms200 = medianMs(() => longestWordRun(words(200, "a"), words(200, "b")));
check(`200v200 no-overlap median ${ms200} ms < 100 ms (pristine ~500+)`, ms200 < 100);
const ms300 = medianMs(() => longestWordRun(words(300, "a"), words(300, "b")));
check(`300v300 no-overlap median ${ms300} ms < 100 ms (pristine: seconds)`, ms300 < 100);

// ---- isTransformed integration (the only caller) ----
// A draft copying an 8-word run is still rejected (maxRun >= 8).
const src = "real madrid beat barcelona two goals vinicius junior scored twice bernabeu crowd";
const copied = "real madrid beat barcelona two goals vinicius junior scored twice bernabeu crowd tonight";
const tCopied = isTransformed(copied, src);
check("copied 8+ word run still rejected", tCopied.ok === false && tCopied.maxRun >= 8, JSON.stringify(tCopied));
// A genuinely reworded draft still passes.
const reworded = "los blancos edge el clasico rivals with a brace from their brazilian star in front of a roaring home crowd";
const tReworded = isTransformed(reworded, src);
check("reworded draft still accepted", tReworded.ok === true, JSON.stringify(tReworded));
// Long no-overlap draft/source through the real caller is fast now.
const longDraft = words(150, "draft").join(" ");
const longSource = words(150, "source").join(" ");
const t0 = Date.now();
const tLong = isTransformed(longDraft, longSource);
const msLong = Date.now() - t0;
check(`isTransformed 150v150 no-overlap ${msLong} ms < 50 ms, ok=true`, msLong < 50 && tLong.ok === true, JSON.stringify(tLong));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
