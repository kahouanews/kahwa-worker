// Phase 2 slice w05 — regression test for kahwa-worker-w33-F02:
// causeEnMatches under-matched English cause words, so correct drafts
// were refused (Grade C re-pick): "banned" never matched 3-letter stem
// "ban" (exact-only rule), "suspended" never matched "suspens" (the
// s/d diverge at the 7th letter), "illness" never matched 3-letter
// "ill". Fix: explicit stems added to CAUSE_LEXICON — "suspend" +
// "banned" for suspension, "illness" for illness. A blanket prefix rule
// for short stems was NOT used: it would false-positive ("bank" for
// ban, "illegal" for ill).
// Tested end-to-end through checkCausalClaims arm (b).
// Run: node test-phase2-w05-w33-F02.mjs
import { checkCausalClaims } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + JSON.stringify(extra))); cond ? pass++ : fail++; };

const rBan = checkCausalClaims("غاب المهاجم بسبب الإيقاف", "", { title: "Striker banned for three games", description: "the striker was banned for three games" });
check("'banned' grounds suspension", rBan.ok === true, rBan);

const rSusp = checkCausalClaims("غاب المهاجم بسبب الإيقاف", "", { title: "Striker suspended", description: "the striker was suspended for three games" });
check("'suspended' grounds suspension", rSusp.ok === true, rSusp);

const rIll = checkCausalClaims("غاب اللاعب بسبب المرض", "", { title: "Player out", description: "the player missed the game through illness" });
check("'illness' grounds illness", rIll.ok === true, rIll);

const rSuspN = checkCausalClaims("غاب المهاجم بسبب الإيقاف", "", { title: "Striker suspension", description: "the striker serves a three-game suspension" });
check("CONTROL: 'suspension' still grounds suspension", rSuspN.ok === true, rSuspN);

const rIllWord = checkCausalClaims("غاب اللاعب بسبب المرض", "", { title: "Player ill", description: "the player is ill and misses the game" });
check("CONTROL: bare 'ill' still grounds illness", rIllWord.ok === true, rIllWord);

// No false grounding: a source that never mentions the cause must still
// be refused, and lookalike words must not ground the concept.
const rUngrounded = checkCausalClaims("غاب المهاجم بسبب الإيقاف", "", { title: "Striker rested", description: "the striker was rested for the cup game" });
check("ungrounded suspension still refused", rUngrounded.ok === false && rUngrounded.reason === "causal-unsupported", rUngrounded);
const rBank = checkCausalClaims("غاب المهاجم بسبب الإيقاف", "", { title: "Bank sponsors club", description: "the bank sponsors the club this season" });
check("'bank' does NOT ground suspension", rBank.ok === false, rBank);
const rIllegal = checkCausalClaims("غاب اللاعب بسبب المرض", "", { title: "Illegal tackle", description: "an illegal tackle ended the game" });
check("'illegal' does NOT ground illness", rIllegal.ok === false, rIllegal);

console.log("TOTAL pass=" + pass + " fail=" + fail);
process.exit(fail ? 1 : 0);
