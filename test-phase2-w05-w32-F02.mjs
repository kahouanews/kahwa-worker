// Phase 2 slice w05 — regression test for kahwa-worker-w32-F02:
// award count `digitClaim` took the FIRST digits+لاعب in the draft and
// overwrote whatever AWARD_COUNT_RES found, so a scene-setting sentence
// ("شارك 5 لاعبين من الدوري الإنجليزي في الجولة") before the true XI
// count ("وتضم التشكيلة المثالية 3 لاعبين") was read as claiming 5 and
// the correct XI was re-picked (award-count, claimed-5-named-3). Fix:
// prefer the first digits+لاعب at or after the first تشكيل mention;
// fall back to the first match when the draft never names the XI (old
// behaviour). This is the digit arm only — the AWARD_COUNT_RES table
// (P1-8, fixed in open PR #142) is untouched.
// Run: node test-phase2-w05-w32-F02.mjs
import { checkAwardNames } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + JSON.stringify(extra))); cond ? pass++ : fail++; };

const H10 = "ثلاثة لاعبين من ريال مدريد وبرشلونة في التشكيلة المثالية";
const TOTW_SRC = { title: "UEFA Champions League Team of the Week: Matchday 5", description: "The UEFA Team of the Week for Matchday 5 features Kylian Mbappé and Jude Bellingham of Real Madrid and Anthony Gordon of Barcelona, plus nine more stars from across Europe.", sourceName: "UEFA" };
const B3official = "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة الرسمية لدوري أبطال أوروبا حسب اليويفا: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.";

// The brief's repro: leading "5 لاعبين" must not win over the XI claim "3 لاعبين".
const B_F02 = "شارك 5 لاعبين من الدوري الإنجليزي في الجولة، وتضم التشكيلة المثالية 3 لاعبين حسب اليويفا: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.";
const rF02 = checkAwardNames(H10, B_F02, TOTW_SRC);
check("leading '5 لاعبين' before the XI claim no longer re-picks", rF02.ok === true, rF02);

// A genuinely wrong count still fails: XI claim 5, named 3.
const B_WRONG = "وتضم التشكيلة المثالية 5 لاعبين حسب اليويفا: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.";
const rWrong = checkAwardNames(H10, B_WRONG, TOTW_SRC);
check("wrong XI count (claim 5, named 3) still refused", rWrong.ok === false && rWrong.reason === "award-count" && (rWrong.bad || []).join("").includes("claimed-5-named-3"), rWrong);

// Count stated first, stray digits+لاعب later: the XI claim still wins.
const B_LATE = "وتضم التشكيلة المثالية 3 لاعبين حسب اليويفا: كيليان مبابي وجود بيلينغهام وأنتوني جوردون. وسجل 2 لاعبين من الفريق في الجولة الماضية.";
const rLate = checkAwardNames(H10, B_LATE, TOTW_SRC);
check("XI claim first, later stray digits do not override it", rLate.ok === true, rLate);

// No تشكيل mention at all: old behaviour (first match) is preserved.
// ("أفضل لاعب" is an award marker, so this draft still enters the XI
// count branch; without any award marker checkAwardNames returns early.)
const B_NOXI = "سجل 5 لاعبين في المباراة: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.";
const rNoXi = checkAwardNames("أفضل لاعب في الجولة: ثلاثة لاعبين سجلوا", B_NOXI, TOTW_SRC);
check("no تشكيل mention: first digits+لاعب still read (old behaviour)", rNoXi.ok === false && rNoXi.reason === "award-count", rNoXi);

check("CONTROL: count claim 3, named 3 passes", checkAwardNames(H10, B3official, TOTW_SRC).ok === true);

console.log("TOTAL pass=" + pass + " fail=" + fail);
process.exit(fail ? 1 : 0);
