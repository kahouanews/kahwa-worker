// test-perfile-fix-w6w20.mjs — regression tests for per-file fix wave 6 agent w6r08
// (retry of blocked w6w20): deduction-number gates + near-miss display spelling.
//   w22-F02 (A)  extractArDeductionNumber: definite-article dual/singular
//                ("خصم النقطتين"/"خصم النقطة") returned null — a 2-point draft
//                passed against a 3-point source.
//   w23-F02 (A)  extractEnDeductionNumber: bare "N points" (e.g. a standings
//                gap) beat the anchored deduction number — "two points above
//                the drop zone before the three-point deduction" read as 2.
//   w23-F01 (A)  correctNearMissTeamNames published the normArKey-folded
//                table word: "المصر" -> "المسري" (non-word) instead of "المصري".
//   w23-F03 (C)  checkPointsDeduction built srcText from the raw item title
//                while all four sibling gates use cleanText(item?.title).
// The two extractors are not exported; they are exercised through the exported
// checkPointsDeduction (draft headline/body -> AR number, source title/desc
// -> EN number, compared). 10 of the 32 checks are sensitive: they FAIL on
// unpatched code (the full 35-check proof, incl. 3 clubNameIndex assertions
// on the unexported index, is in work/wave6/w6w20/proof.js — 35/35 patched,
// 23/12 unpatched — except its F03 "&nbsp;" check, whose stub decodeEntities
// decodes &nbsp; while live decodeEntities at 5a39d342 does not; this file
// uses a tag trigger for F03 instead, proven on live bytes).
// Run: node test-perfile-fix-w6w20.mjs   (exit 0 = all pass; no network, no KV)
import { checkPointsDeduction, correctNearMissTeamNames } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  const ok = g === w;
  console.log((ok ? "PASS" : "FAIL") + " " + name + (ok ? "" : " got " + g + " want " + w));
  ok ? pass++ : fail++;
};
const pd = (headline, title, description) =>
  checkPointsDeduction(headline, "", { title, description });

// --- Fix 1: w22-F02 definite forms (source = 3-point deduction) ---
const SRC3 = ["Crystal Palace Women docked points by the FA", "Crystal Palace Women were docked three points."];
check("ar bare dual", pd("تم خصم نقطتين من رصيد النادي", ...SRC3), { ok: false, bad: ["points:2!=3"] });
check("ar definite dual", pd("تم خصم النقطتين من رصيد النادي", ...SRC3), { ok: false, bad: ["points:2!=3"] });
check("ar definite sing", pd("تم خصم النقطة من رصيد النادي", ...SRC3), { ok: false, bad: ["points:1!=3"] });
check("ar bare sing", pd("تم خصم نقطة من رصيد النادي", ...SRC3), { ok: false, bad: ["points:1!=3"] });
check("ar word 3", pd("تم خصم ثلاث نقاط من رصيد النادي", ...SRC3), { ok: true });
check("ar digit 3", pd("تم خصم 3 نقاط من رصيد النادي", ...SRC3), { ok: true });
check("ar definite word 3", pd("تم خصم الثلاث نقاط من رصيد النادي", ...SRC3), { ok: true });
check("ar no deduction", pd("فاز الفريق 2-0", ...SRC3), { ok: true });
check("e2e definite 2 vs 3", pd("تم خصم النقطتين من رصيد النادي", ...SRC3), { ok: false, bad: ["points:2!=3"] });
check("e2e bare 2 vs 3", pd("تم خصم نقطتين من رصيد النادي", ...SRC3), { ok: false, bad: ["points:2!=3"] });
check("e2e definite 1 vs 3", pd("تم خصم النقطة من رصيد النادي", ...SRC3), { ok: false, bad: ["points:1!=3"] });
check("e2e definite 2 vs 2 ok", pd("تم خصم النقطتين من رصيد النادي", "Club docked points", "The club were docked two points."), { ok: true });

// --- Fix 2: w23-F02 anchored phrases first (draft = 2-point deduction) ---
const DRAFT2 = "خصم نقطتين من كريستال بالاس";
const T = "Crystal Palace Women docked points by the FA";
check("en palace repro", pd(DRAFT2, T, "Palace were two points above the drop zone before the three-point deduction."), { ok: false, bad: ["points:2!=3"] });
check("en deduction of 3", pd(DRAFT2, "", "deduction of three points"), { ok: false, bad: ["points:2!=3"] });
check("en deduction of digit", pd(DRAFT2, "", "a deduction of 3 points was imposed"), { ok: false, bad: ["points:2!=3"] });
check("en N-point deduction", pd(DRAFT2, "", "the three-point deduction stands"), { ok: false, bad: ["points:2!=3"] });
check("en docked 3", pd(DRAFT2, "Crystal Palace Women docked three points by the FA", ""), { ok: false, bad: ["points:2!=3"] });
check("en docked after gap", pd(DRAFT2, "", "two points above the drop zone before they were docked three points"), { ok: false, bad: ["points:2!=3"] });
check("en N points deducted", pd(DRAFT2, "", "they had three points deducted"), { ok: false, bad: ["points:2!=3"] });
check("en deducted N points", pd(DRAFT2, "", "the FA deducted three points"), { ok: false, bad: ["points:2!=3"] });
check("en bare only (unchanged)", pd(DRAFT2, "", "Palace were two points above the drop zone"), { ok: true });
check("en bare 3", pd(DRAFT2, "", "won by three points"), { ok: false, bad: ["points:2!=3"] });
check("en bare digit", pd(DRAFT2, "", "won by 4 points"), { ok: false, bad: ["points:2!=4"] });
check("en none", pd(DRAFT2, "", "no points here"), { ok: true });
check("en gap then docked 2", pd(DRAFT2, "", "won by three points before they were docked two points"), { ok: true });
check("e2e F02 repro", pd(DRAFT2, T, "Palace were two points above the drop zone before the three-point deduction."), { ok: false, bad: ["points:2!=3"] });

// --- Fix 3: w23-F01 display spelling ---
check("nm ahly near-miss", correctNearMissTeamNames("فاز الأهلي المصر على الزمالك 2-0"), { text: "فاز الأهلي المصري على الزمالك 2-0", fixed: ["المصر→المصري"] });
check("nm correct text untouched", correctNearMissTeamNames("فاز النصر على الهلال"), { text: "فاز النصر على الهلال", fixed: [] });
check("nm correct ahly untouched", correctNearMissTeamNames("فاز الأهلي المصري على الزمالك 2-0"), { text: "فاز الأهلي المصري على الزمالك 2-0", fixed: [] });
check("nm dortmund still works", correctNearMissTeamNames("فاز بورسيا دورتموند على بايرن"), { text: "فاز بوروسيا دورتموند على بايرن", fixed: ["بورسيا→بوروسيا"] });

// --- Fix 4: w23-F03 cleanText title ---
// NOTE: w6w20's proof demonstrated this with an "&nbsp;" title, but its
// harness stubbed a decodeEntities that decodes &nbsp; — live decodeEntities
// at 5a39d342 does NOT (named-&nbsp; support is open PR #110, w6w05, not
// this PR). The trigger below uses an HTML tag in the title instead, which
// live cleanText (stripTags) demonstrably handles: raw title -> src null,
// cleaned title -> src 3.
check("e2e tag title fixed", pd(DRAFT2, "Crystal Palace docked <b>three</b> points", ""), { ok: false, bad: ["points:2!=3"] });
check("e2e plain title unchanged", pd(DRAFT2, "Crystal Palace docked three points", ""), { ok: false, bad: ["points:2!=3"] });

console.log(`\nTOTAL pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
