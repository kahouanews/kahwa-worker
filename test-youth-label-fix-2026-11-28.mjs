// test-youth-label-fix-2026-11-28.mjs — youth-team age-label gate.
// Live defect (Sports post 122115253719518080, 28 Nov 2026 17:13Z):
// the breaking writer turned Al Ahly's 2010-born YOUTH girls team
// (فريق الناشئات مواليد 2010) into "فريق السيدات لنسخة عام 2010" —
// a youth-team win posted as a senior women's team win. The source
// carried the label ("مواليد 2010"); the draft dropped it and
// substituted "للسيدات" + "نسخة عام".
// Fix: prompt rule (14) in LLM_SYSTEM_PROMPT_SPORTS + the same rule
// in LLM_SLOT_PROMPT / LLM_SLOT_PROMPT_HAYA / LLM_REPAIR_PROMPT, and
// a deterministic Grade C gate (checkYouthLabel, wired into
// checkWriterMeaning so checkBreakingText enforces it on the breaking
// path too). A repair preserves wording literally and cannot restore
// a dropped label, so the gate is re-pick (never repair), same
// doctrine as the rule (10)/(11)/(12) gates.
// Run: node test-youth-label-fix-2026-11-28.mjs
import {
  checkBreakingText, checkYouthLabel,
  LLM_SYSTEM_PROMPT_SPORTS, LLM_SLOT_PROMPT, LLM_SLOT_PROMPT_HAYA, LLM_REPAIR_PROMPT,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// --- the live Al Ahly source item (title + description, as ingested) ---
const AHLY_ITEM = {
  title: "كرة الأهلي النسائية| «فريق 2010» يفوز على «في إف سي» برباعية نظيفة في بطولة الجمهورية",
  description: "حقق فريق الناشئات لكرة القدم بالنادي الأهلي مواليد 2010 الفوز على مضيفه «في إف سي» بأربعة أهداف دون رد، في المباراة التي جمعت الفريقين اليوم السبت، ضمن منافسات الجولة التاسعة من بطولة الجمهورية. سجلت سارة عبد المنعم ثلاثة أهداف للأهلي، وهدف لكارما شريف.",
};
// The live mangled draft (post 122115253719518080), verbatim body.
const MANGLED = "حقق فريق النادي الأهلي المصري لكرة القدم للسيدات لنسخة عام 2010 انتصاراً كبيراً بأربعة أهداف دون رد على حساب فريق في إف سي ضمن منافسات بطولة الجمهورية. ويعزز هذا الفوز الواضح موقع الفريق في مسار البطولة المحلية.";
// A correct draft: keeps the youth label literally, keeps the scorers + round.
const CORRECT = "حقق فريق الناشئات مواليد 2010 بالنادي الأهلي فوزاً كبيراً بأربعة أهداف دون رد على حساب في إف سي ضمن منافسات الجولة التاسعة من بطولة الجمهورية. وسجلت سارة عبد المنعم ثلاثة أهداف وأضافت كارما شريف الهدف الرابع.";
// A draft that drops the youth label without the edition substitution.
const DROPPED = "حقق فريق النادي الأهلي المصري لكرة القدم للسيدات فوزاً كبيراً بأربعة أهداف دون رد على حساب في إف سي ضمن منافسات بطولة الجمهورية.";
// An ordinary senior women's story (no youth label anywhere): must fail open.
const SENIOR_ITEM = {
  title: "سيدات الأهلي يهزمن مركز شباب الزهور برباعية",
  description: "حقق الفريق الأول لكرة القدم سيدات بالنادي الأهلي الفوز على مركز شباب الزهور بأربعة أهداف دون رد، في المباراة التي جمعت الفريقين اليوم الجمعة، ضمن منافسات الجولة الثانية عشرة من بطولة الدوري.",
};
const SENIOR_DRAFT = "حقق فريق النادي الأهلي لكرة القدم للسيدات فوزاً كبيراً بأربعة أهداف دون رد على حساب مركز شباب الزهور ضمن منافسات الجولة الثانية عشرة من بطولة الدوري.";

// ---------- 1. the prompt rule is present in all four prompts ----------
check("sports prompt has rule (14) + مواليد", LLM_SYSTEM_PROMPT_SPORTS.includes("(14)") && LLM_SYSTEM_PROMPT_SPORTS.includes("مواليد YYYY"));
check("sports rule (14) forbids نسخة عام substitution", LLM_SYSTEM_PROMPT_SPORTS.includes("نسخة عام YYYY"));
check("slot prompt keeps مواليد literally", LLM_SLOT_PROMPT.includes("مواليد YYYY") && LLM_SLOT_PROMPT.includes("فريق الناشئات مواليد 2010"));
check("haya prompt keeps مواليد literally", LLM_SLOT_PROMPT_HAYA.includes("مواليد YYYY"));
check("repair prompt keeps مواليد literally", LLM_REPAIR_PROMPT.includes("مواليد YYYY"));

// ---------- 2. checkYouthLabel, unit level ----------
// (a) the live mangling: edition substituted for birth year.
check("unit: live mangled draft fails edition-for-birth-year",
  (() => { const r = checkYouthLabel("", MANGLED, AHLY_ITEM); return !r.ok && r.bad[0] === "youth-label:edition-for-birth-year"; })());
// (b) the correct draft passes.
check("unit: correct youth draft passes",
  (() => checkYouthLabel("", CORRECT, AHLY_ITEM).ok)());
// (c) dropping the label entirely fails.
check("unit: dropped-label draft fails",
  (() => { const r = checkYouthLabel("", DROPPED, AHLY_ITEM); return !r.ok && r.bad[0] === "youth-label:dropped"; })());
// (d) no youth label in the source -> fail open (ordinary women's story).
check("unit: senior women's story fails open",
  (() => checkYouthLabel("", SENIOR_DRAFT, SENIOR_ITEM).ok)());
// (e) "تحت N سنة" labels are covered both ways.
const U20_ITEM = { title: "منتخب تحت 20 سنة يفوز", description: "فاز منتخب الشباب تحت 20 سنة على نظيره بهدفين دون رد." };
check("unit: تحت 20 سنة kept passes",
  (() => checkYouthLabel("", "حقق منتخب الشباب تحت 20 سنة فوزاً بهدفين دون رد.", U20_ITEM).ok)());
check("unit: تحت 20 سنة dropped fails",
  (() => { const r = checkYouthLabel("", "حقق المنتخب فوزاً بهدفين دون رد.", U20_ITEM); return !r.ok && r.bad[0] === "youth-label:dropped"; })());
// (f) U19/U21 Latin labels are covered (unit level only: a breaking
// draft with Latin letters would fail script-purity first, as designed).
const U19_ITEM = { title: "U19 team wins", description: "The U19 side won 2-0." };
check("unit: U19 kept passes",
  (() => checkYouthLabel("", "فاز فريق U19 بهدفين دون رد.", U19_ITEM).ok)());
check("unit: U19 dropped fails",
  (() => { const r = checkYouthLabel("", "فاز الفريق بهدفين دون رد.", U19_ITEM); return !r.ok && r.bad[0] === "youth-label:dropped"; })());
// (g) boys' youth labels (الناشئين) are covered too.
const BOYS_ITEM = { title: "الناشئون يفوزون", description: "فاز فريق الناشئين مواليد 2011 على غزل المحلة بأربعة أهداف دون رد." };
check("unit: الناشئين مواليد kept passes",
  (() => checkYouthLabel("", "حقق فريق الناشئين مواليد 2011 فوزاً بأربعة أهداف دون رد.", BOYS_ITEM).ok)());

// ---------- 3. checkBreakingText, end to end (breaking path) ----------
check("breaking: live mangled draft fails with reason youth-label",
  (() => { const r = checkBreakingText(MANGLED, AHLY_ITEM); return !r.ok && r.reason === "youth-label"; })());
check("breaking: correct youth draft passes",
  (() => { const r = checkBreakingText(CORRECT, AHLY_ITEM); return r.ok; })());
check("breaking: dropped-label draft fails with reason youth-label",
  (() => { const r = checkBreakingText(DROPPED, AHLY_ITEM); return !r.ok && r.reason === "youth-label"; })());
check("breaking: senior women's story passes (no false positive)",
  (() => { const r = checkBreakingText(SENIOR_DRAFT, SENIOR_ITEM); return r.ok; })());

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
