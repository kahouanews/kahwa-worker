// Phase 2 slice w05 — regression test for kahwa-worker-w33-F01:
// extractStartedWithPlayers Arabic arm never matched, and parseNumToken
// أ-keys never resolved — so checkCausalClaims gate (a), the guard for
// the F4 founding defect (Karbalaa: draft wrote "reduced to 7 due to
// injuries" for a team that STARTED with 7), never ran on Arabic sources.
// Half 1: the Arabic regexes demanded a FREE-STANDING "ب" (ب + whitespace)
// but real Arabic attaches it ("بسبعة", "بـ7" — tatweel is stripped by
// normTemporalAr). Fix: ب\s* keeps the free-standing form and accepts
// the attached forms. Half 2: AR_WORD_NUMS keys keep hamza ("أربعة",
// "أول", "أحد عشر") while parseNumToken looked the NORMALISED token up
// in it. Fix: a lazily-built normalised-key map for this lookup only —
// the table keeps its أ-keys because wordNumsIn / extractArDeductionNumber
// look raw tokens up in it.
// Tested end-to-end through checkCausalClaims (gate (a) isolated: the
// source grounds the injury, so only arm (a) can fire).
// Run: node test-phase2-w05-w33-F01.mjs
import { checkCausalClaims } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + JSON.stringify(extra))); cond ? pass++ : fail++; };

// Injury grounded in English (as in the w33 harness): arm (b) stays
// silent, so only gate (a) can fire.
const INJ_EN = "Several players were injured before the match.";
const draft7 = "تقلص إلى 7 لاعبين فقط بسبب الإصابات";
const draft4 = "تقلص إلى 4 لاعبين فقط بسبب الإصابات";

const rAttached = checkCausalClaims(draft7, "", { title: "بدأت المباراة بسبعة لاعبين فقط", description: INJ_EN });
check("attached-ب word 'بسبعة' starts gate (a)", rAttached.ok === false && rAttached.reason === "causal-reversed" && (rAttached.bad || []).join("").includes("reversed-to-7"), rAttached);

const rTatweel = checkCausalClaims(draft7, "", { title: "بدأت المباراة بـ7 لاعبين", description: INJ_EN });
check("attached-ب digit 'بـ7' starts gate (a)", rTatweel.ok === false && rTatweel.reason === "causal-reversed", rTatweel);

const rHamza = checkCausalClaims(draft4, "", { title: "بدأت المباراة بأربعة لاعبين", description: INJ_EN });
check("أ-word 'بأربعة' resolves to 4 and starts gate (a)", rHamza.ok === false && rHamza.reason === "causal-reversed" && (rHamza.bad || []).join("").includes("reversed-to-4"), rHamza);

const rDakhala = checkCausalClaims(draft7, "", { title: "دخلت المباراة بسبعة لاعبين", description: INJ_EN });
check("second verb 'دخلت … بسبعة' starts gate (a)", rDakhala.ok === false && rDakhala.reason === "causal-reversed", rDakhala);

const rFree = checkCausalClaims(draft7, "", { title: "بدأت المباراة ب 7 لاعبين", description: INJ_EN });
check("CONTROL: free-standing 'ب 7' still starts gate (a)", rFree.ok === false && rFree.reason === "causal-reversed", rFree);

const rEn = checkCausalClaims(draft7, "", { title: "Karbalaa started with only seven players", description: "Karbalaa took to the field with only 7 players. Several players were injured before the match." });
check("CONTROL: English started-with-7 still starts gate (a)", rEn.ok === false && rEn.reason === "causal-reversed", rEn);

// Wrong count must NOT fire: source started with 7, draft says reduced to 6.
const rWrong = checkCausalClaims("تقلص إلى 6 لاعبين فقط بسبب الإصابات", "", { title: "بدأت المباراة بسبعة لاعبين فقط", description: INJ_EN });
check("started 7, draft claims reduced to 6: gate (a) stays silent", rWrong.ok === true, rWrong);

console.log("TOTAL pass=" + pass + " fail=" + fail);
process.exit(fail ? 1 : 0);
