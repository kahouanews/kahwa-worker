// Phase 2 slice w05 — regression test for kahwa-worker-w33-F06:
// gate (a) `reducedRe` required the number directly after the reduction
// verb (only optional إلى / فقط could intervene), so a subject in
// between defeated it: "تقلص الفريق إلى 7 لاعبين فقط بسبب الإصابات"
// passed while the same claim without the subject was refused. Fix:
// allow up to 3 intervening words before the optional إلى — the number
// must still sit directly before لاعب, so the window cannot swallow an
// unrelated count. (A subject phrase longer than 3 words, e.g. with an
// extra adjective, is still missed — noted limit, not fixed here.)
// Tested end-to-end through checkCausalClaims (gate (a) isolated: the
// source grounds the injury, so only arm (a) can fire).
// Run: node test-phase2-w05-w33-F06.mjs
import { checkCausalClaims } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + JSON.stringify(extra))); cond ? pass++ : fail++; };

const SRC7INJ = { title: "Karbalaa started with only seven players", description: "Karbalaa took to the field with only 7 players. Several players were injured before the match." };

const rSubj = checkCausalClaims("تقلص الفريق إلى 7 لاعبين فقط بسبب الإصابات", "", SRC7INJ);
check("subject 'الفريق' between verb and number fires gate (a)", rSubj.ok === false && rSubj.reason === "causal-reversed" && (rSubj.bad || []).join("").includes("reversed-to-7"), rSubj);

const rPhrase = checkCausalClaims("تقلص عدد لاعبي الفريق إلى 7 لاعبين فقط بسبب الإصابات", "", SRC7INJ);
check("subject phrase 'عدد لاعبي الفريق' fires gate (a)", rPhrase.ok === false && rPhrase.reason === "causal-reversed", rPhrase);

const rNoIla = checkCausalClaims("تقلص الفريق 7 لاعبين بسبب الإصابات", "", SRC7INJ);
check("subject without إلى also fires gate (a)", rNoIla.ok === false && rNoIla.reason === "causal-reversed", rNoIla);

const rOtherVerb = checkCausalClaims("انخفض عدد لاعبي الفريق إلى 7 لاعبين بسبب الإصابات", "", SRC7INJ);
check("other reduction verb 'انخفض' + subject phrase fires gate (a)", rOtherVerb.ok === false && rOtherVerb.reason === "causal-reversed", rOtherVerb);

const rControl = checkCausalClaims("تقلص إلى 7 لاعبين فقط بسبب الإصابات", "", SRC7INJ);
check("CONTROL: no subject still fires gate (a)", rControl.ok === false && rControl.reason === "causal-reversed", rControl);

// Wrong count must NOT fire even with a subject in between.
const rWrong = checkCausalClaims("تقلص الفريق إلى 6 لاعبين فقط بسبب الإصابات", "", SRC7INJ);
check("subject + wrong count (6, started 7): gate (a) stays silent", rWrong.ok === true, rWrong);

console.log("TOTAL pass=" + pass + " fail=" + fail);
process.exit(fail ? 1 : 0);
