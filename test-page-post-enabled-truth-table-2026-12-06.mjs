// test-page-post-enabled-truth-table-2026-12-06.mjs — BACKSTOP-D1-ALIGN
// (trio FINAL 3/3, comparison §4.4).
//
// Pins the shared source of truth `pagePostEnabled(env, page)` /
// `pageStopped(env, page)` against the runSlot step-3b truth table
// (brief §2.3, executed live from main 03d958dc): 3 pages × 8 var states
// = 24 cells. The 4 cells that change vs the old `backstopPageStopped`
// are haya/sports × {missing, ""} — all false→true (stopped); the 18
// var-present cells and both news falsy cells are unchanged.
//
//   node test-page-post-enabled-truth-table-2026-12-06.mjs   (exit 0 = all pass)
//
// Q-044 (W7-W1-N1, 9 Dec 2026): the News default flipped "true" -> "false",
// so the two news falsy cells (missing, "") are now false, and the verbatim
// pins below now pin the POST-Q-044 intent (news || "false"). The header
// note about the old backstopPageStopped change is history, not the live rule.
import { pagePostEnabled, pageStopped } from "./worker.js";
import * as workerMod from "./worker.js"; // namespace import: missing export reads undefined (not a link error), so this test still runs against the unpatched head for V4

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const VAR = { haya: "HAYA_POST_ENABLED", news: "NEWS_POST_ENABLED", sports: "SPORTS_POST_ENABLED" };
const STATES = [undefined, "", "true", "false", "1", "yes", "TRUE", " true"];
// Expected `pagePostEnabled` per the step-3b column of brief §2.3.
const EXPECTED_ENABLED = {
  haya:   { missing: false, "": false, "true": true, "false": false, "1": false, yes: false, TRUE: false, " true": false },
  news:   { missing: false, "": false, "true": true, "false": false, "1": false, yes: false, TRUE: false, " true": false },
  sports: { missing: false, "": false, "true": true, "false": false, "1": false, yes: false, TRUE: false, " true": false },
};
const key = (v) => (v === undefined ? "missing" : v);

// Old step-3b expressions, copied VERBATIM from worker.js L18277-18279
// (main 03d958dc, pre-fix) — the regression pin: the helper must equal
// them in all 24 cells (brief rules 3 + 6).
// Q-044: the news pin is now (env.NEWS_POST_ENABLED || "false") — the
// post-W7-W1-N1 intent. Without this update the shipped test fails the
// build after the flip, which is the intended signal, not a regression.
function oldStep3bEnabled(env, page) {
  return page === "haya" ? (env.HAYA_POST_ENABLED || "false") === "true"
    : page === "news" ? (env.NEWS_POST_ENABLED || "false") === "true"
    : (env.SPORTS_POST_ENABLED || "false") === "true";
}
// Old negative gate form, verbatim per page (runSlot 3b/3c/3d, runBurst,
// runDeskPost, runBreaking): `(env.X || "d") !== "true"` must equal
// `!pagePostEnabled(env, page)` in every cell.
function oldGateStopped(env, page) {
  if (page === "haya") return (env.HAYA_POST_ENABLED || "false") !== "true";
  if (page === "news") return (env.NEWS_POST_ENABLED || "false") !== "true";
  return (env.SPORTS_POST_ENABLED || "false") !== "true";
}

for (const page of ["haya", "news", "sports"]) {
  for (const v of STATES) {
    const env = {};
    if (v !== undefined) env[VAR[page]] = v;
    const label = `${page} var=${JSON.stringify(v)}`;
    check(`${label}: pagePostEnabled matches step-3b`,
      pagePostEnabled(env, page) === EXPECTED_ENABLED[page][key(v)],
      `got ${pagePostEnabled(env, page)} want ${EXPECTED_ENABLED[page][key(v)]}`);
    check(`${label}: pageStopped is the negation`,
      pageStopped(env, page) === !pagePostEnabled(env, page));
    check(`${label}: regression pin vs verbatim old step-3b expression`,
      pagePostEnabled(env, page) === oldStep3bEnabled(env, page));
    check(`${label}: regression pin vs verbatim old negative gate form`,
      pageStopped(env, page) === oldGateStopped(env, page));
  }
}

// Unknown page: fails CLOSED (change from the old helper's HAYA fall-through).
// Unreachable in production (all callers pass PAGES members or slot-record
// pages) — pinned so a future dynamic caller cannot silently read the HAYA var.
check("unknown page \"weather\" (HAYA var true): pagePostEnabled false",
  pagePostEnabled({ HAYA_POST_ENABLED: "true" }, "weather") === false);
check("unknown page \"weather\" (HAYA var true): pageStopped true",
  pageStopped({ HAYA_POST_ENABLED: "true" }, "weather") === true);
check("unknown page \"weather\" (no vars): pagePostEnabled false",
  pagePostEnabled({}, "weather") === false);
check("unknown page \"weather\" (no vars): pageStopped true",
  pageStopped({}, "weather") === true);

// Q-044: the default table itself is pinned — a future default change
// must update this test, not slip past it.
check("PAGE_POST_DEFAULTS is all-false (Q-044 fail-closed)",
  JSON.stringify(workerMod.PAGE_POST_DEFAULTS) === JSON.stringify({ haya: "false", news: "false", sports: "false" }),
  `got ${JSON.stringify(workerMod.PAGE_POST_DEFAULTS)}`);

console.log(`\n# pass ${passed}`);
console.log(`# fail ${failed}`);
process.exit(failed > 0 ? 1 : 0);
