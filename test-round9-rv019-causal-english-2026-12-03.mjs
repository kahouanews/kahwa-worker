// Round 9 RV-019 (P1, LIVE) — checkCausalClaims arm (b) only tested the
// Arabic stems of CAUSE_LEXICON when detecting a concrete cause in the
// draft clause, so an English cause word after an Arabic marker
// ("بسبب injury", "عقب red card") never matched any concept and passed
// unchecked — even when the source never mentions that cause. The
// English stems were used only for source grounding. Fix: test the
// English stems at the detection gate too (lowercasing the cause window
// first — the draft is not lowercased, so capital "Injury" would split
// into "njury" at the tokeniser).
// Run: node test-round9-rv019-causal-english-2026-12-03.mjs
import { checkCausalClaims } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + JSON.stringify(extra))); cond ? pass++ : fail++; };

const SRC_RESTED = { title: "Striker rested", description: "the striker was rested for the cup game" };
const SRC_INJURY = { title: "Striker injured", description: "the striker is out with an injury" };
const SRC_NORED = { title: "Team wins", description: "the team won the game two nil" };

// 1. English cause, ungrounded source: MUST be refused (was ok:true before the fix).
const r1 = checkCausalClaims("غاب المهاجم بسبب injury", "", SRC_RESTED);
check("English 'injury' ungrounded is refused", r1.ok === false && r1.reason === "causal-unsupported" && r1.bad[0] === "causal:unsupported-injury", r1);

// 2. English cause, grounded English source: still passes.
const r2 = checkCausalClaims("غاب المهاجم بسبب injury", "", SRC_INJURY);
check("English 'injury' grounded in English source passes", r2.ok === true, r2);

// 3. Capitalised English cause: lowercasing keeps the token intact.
const r3 = checkCausalClaims("غاب المهاجم بسبب Injury", "", SRC_RESTED);
check("Capitalised 'Injury' ungrounded is refused", r3.ok === false && r3.reason === "causal-unsupported", r3);

// 4. Two-word English cause ("red card") after a marker, ungrounded.
const r4 = checkCausalClaims("سجل الفريق عقب red card", "", SRC_NORED);
check("English 'red card' ungrounded is refused", r4.ok === false && r4.reason === "causal-unsupported" && r4.bad[0] === "causal:unsupported-red-card", r4);

// 5. CONTROL: Arabic cause detection unchanged.
const r5 = checkCausalClaims("غاب المهاجم بسبب الإيقاف", "", SRC_RESTED);
check("CONTROL: Arabic suspension ungrounded still refused", r5.ok === false && r5.reason === "causal-unsupported", r5);

// 6. CONTROL: vague cause stays fail-open (no lexicon concept).
const r6 = checkCausalClaims("فاز الفريق بسبب تألقه", "", SRC_NORED);
check("CONTROL: vague cause still passes", r6.ok === true, r6);

// 7. English cause grounded in an Arabic source still passes.
const r7 = checkCausalClaims("غاب المهاجم بسبب injury", "", { title: "إصابة المهاجم", description: "تعرض المهاجم لإصابة قوية" });
check("English 'injury' grounded in Arabic source passes", r7.ok === true, r7);

console.log("TOTAL pass=" + pass + " fail=" + fail);
process.exit(fail ? 1 : 0);
