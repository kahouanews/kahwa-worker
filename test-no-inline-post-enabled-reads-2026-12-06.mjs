// test-no-inline-post-enabled-reads-2026-12-06.mjs — BACKSTOP-D1-ALIGN
// divergence guard (trio FINAL 3/3, comparison §4.5).
//
// Rule 4 of the brief: the "is this page stopped?" decision must have ONE
// source of truth — it must be IMPOSSIBLE for a second inline spelling to
// reappear, not merely absent today. This test fails the build if any
// `*_POST_ENABLED` var is read outside the single-source region, or if
// the old inline `|| "default"` form reappears anywhere.
//
//   node test-no-inline-post-enabled-reads-2026-12-06.mjs   (exit 0 = all pass)
//
// Caveat (recorded in the comparison): a grep guard catches the common
// copy-paste regression, not a determined bypass (e.g. env["HAYA_POST_ENABLED"]).
// An AST/ESLint rule is the follow-up if a lint stage is ever added.
import { readFileSync } from "node:fs";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const SRC = readFileSync(new URL("./worker.js", import.meta.url), "utf8");

const START_MARK = "// <<post-enabled-single-source>>";
const END_MARK = "// <</post-enabled-single-source>>";
const start = SRC.indexOf(START_MARK);
const end = SRC.indexOf(END_MARK);
check("sentinel markers exist", start !== -1 && end !== -1 && end > start,
  `start=${start} end=${end}`);
const region = start !== -1 && end !== -1 ? SRC.slice(start, end) : "";

// (A) The old inline form `X_POST_ENABLED || "default"` is gone everywhere.
// In the helper the `||` is `(raw || def)` — never adjacent to a var read.
const inlineForm = SRC.match(/_POST_ENABLED\s*\|\|/g) || [];
check("no inline _POST_ENABLED || form anywhere", inlineForm.length === 0,
  `found ${inlineForm.length}`);

// (B) Every `env.X_POST_ENABLED` code read lies inside the sentinel region.
// The matcher requires the `env.` prefix on purpose: prose comment mentions
// of the bare var names (e.g. "runSlot step 3b (HAYA_POST_ENABLED)") are
// documentation, not reads, and must not trip the guard.
const readRe = /env\.[A-Z_]+_POST_ENABLED/g;
const reads = [...SRC.matchAll(readRe)].map((m) => m.index);
check("every env.X_POST_ENABLED read is inside the single-source region",
  start !== -1 && reads.every((i) => i > start && i < end),
  `reads at ${JSON.stringify(reads)} region=[${start}, ${end}]`);

// (C) The sentinel region contains exactly 3 such reads (one per page).
const inside = reads.filter((i) => i > start && i < end);
check("sentinel region contains exactly 3 env reads (haya/news/sports)",
  inside.length === 3, `found ${inside.length}`);

console.log(`\n# pass ${passed}`);
console.log(`# fail ${failed}`);
process.exit(failed > 0 ? 1 : 0);
