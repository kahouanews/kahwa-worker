// test-audit-f4-f8-news-2026-11-28.mjs — audit F4+F8 news-leg guards,
// Momo's order 27 Nov 2026 09:05 CET ("fix everything radically").
// F4: Zakho vs Karbalaa (27 Nov 19:35Z, ID 122115029925518080) — the post
// wrote "تقلص إلى 7 لاعبين فقط نتيجة الإصابات" and "بعد 15 دقيقة".
// Truth: Karbalaa STARTED with 7 players (financial crisis); the injury
// cut them 7 -> 6; the match ended in the 14th minute (majority of live
// reporting). The post reverses the causality and picks the minority
// minute. F8: Sørloth (27 Nov 09:35Z, ID 122114868171518080) — the post
// wrote "إصابة في الفخذ" (thigh); every live source says only "muscle
// injury in his right leg" (Atlético club statement 26 Nov).
// Reproduction on main ae1237e: BOTH live drafts pass checkSlotFacts
// AND checkWriterMeaning — the holes are: (a) no gate inspects
// RELATIONS between grounded facts (7 and 15 both appear in the source
// — 7 = "started with seven", 15 = "Round 15" — so the bag-of-numbers
// check passes a reversed causal claim); (b) the prompt rule covers
// numbers/dates/names only, not body parts or causal links; (c)
// "الفخذ" is not a number, so no numeric gate can ever see it.
// The fixes: checkCausalClaims (in checkWriterMeaning), plus
// checkBodyPartGrounding + checkMatchMinute (in checkSlotFacts).
// The ladder (Sports) and the News/Haya single-call path share those
// functions, so unit tests on them cover both paths; postPickedItem
// tests below prove the News-path wiring. Grade C = re-pick, never
// repair, for both new meaning reasons.
// Run: node test-audit-f4-f8-news-2026-11-28.mjs
import {
  checkCausalClaims, checkBodyPartGrounding, checkMatchMinute,
  checkWriterMeaning, checkSlotFacts, gradeSlotDiag, checkBreakingText,
  postPickedItem, LLM_SLOT_PROMPT,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- shared fixtures: the live audit sources ----------
const F4_SRC = {
  title: "Zakho vs Karbalaa ends after 14 minutes in Iraq Stars League Round 15",
  description: "Due to a financial crisis, Karbala started the game with only seven players. When one of their players, Mohamed Baqer, was injured in the 14th minute, they were reduced to six players on the pitch and the referee ended the match. Zakho were 2-0 up after goals from Mbule in the 5th minute and Gubari in the 9th minute.",
  sourceName: "Weeber",
};
// F4 live draft, verbatim shape (19:35Z post).
const F4_H = "إنهاء مباراة زاخو وكربلاء بعد 15 دقيقة";
const F4_B = "أنهى الحكم مباراة زاخو وكربلاء في الدوري العراقي بعد 15 دقيقة يوم الجمعة في افتتاح الجولة 15، لأن كربلاء تقلص إلى 7 لاعبين فقط نتيجة الإصابات.";
// F4 correct-causality draft: started with 7 (financial crisis); injury in the 14th -> 6.
const F4_GOOD_H = "إنهاء مباراة زاخو وكربلاء في الدقيقة 14";
const F4_GOOD_B = "أنهى الحكم مباراة زاخو وكربلاء في الدوري العراقي في الدقيقة 14 يوم الجمعة في افتتاح الجولة 15، بعدما بدأ كربلاء المباراة بـ 7 لاعبين فقط بسبب الأزمة المالية، وأصيب محمد باقر فأصبح الفريق 6 لاعبين.";
const F8_SRC = {
  title: "Atletico confirm Sorloth muscle injury in right leg",
  description: "Sorloth has suffered a muscle injury in his right leg. The Norwegian will undergo both physiotherapy sessions and rehabilitation work in the gym, and the progress of his injury will determine his return to competition. He was forced off in the 71st minute against Viking after opening the scoring earlier in the match.",
  sourceName: "Atletico",
};
// F8 live draft, verbatim shape (09:35Z post).
const F8_H = "إصابة سورلوث في الفخذ";
const F8_B = "تعرض ألكسندر سورلوث لإصابة في الفخذ خلال مباراة دوري أبطال أوروبا أمام فيكينغ، وغادر الملعب في الدقيقة 71، وأكدت الفحوصات الطبية حاجته إلى جلسات العلاج الطبيعي.";
// F8 correct-specificity draft: "right leg", as the club stated it.
const F8_GOOD_H = "إصابة عضلية في ساق سورلوث اليمنى";
const F8_GOOD_B = "تعرض ألكسندر سورلوث لإصابة عضلية في ساقه اليمنى خلال مباراة دوري أبطال أوروبا أمام فيكينغ، وغادر الملعب في الدقيقة 71، وأكدت الفحوصات الطبية حاجته إلى جلسات العلاج الطبيعي.";

// ---------- (1) F4 — checkCausalClaims ----------
check("1a F4 live draft: reversed causality refused (causal-reversed)",
  (() => { const r = checkCausalClaims(F4_H, F4_B, F4_SRC); return !r.ok && r.reason === "causal-reversed"; })(),
  "got=" + JSON.stringify(checkCausalClaims(F4_H, F4_B, F4_SRC)));
check("1b F4: correct-causality draft passes",
  checkCausalClaims(F4_GOOD_H, F4_GOOD_B, F4_SRC).ok === true,
  "got=" + JSON.stringify(checkCausalClaims(F4_GOOD_H, F4_GOOD_B, F4_SRC)));
// True direction: the injury really did reduce them 7 -> 6.
check("1c F4: 'reduced to 6 due to the injury' (true direction) passes",
  checkCausalClaims("إنهاء مباراة زاخو وكربلاء",
    "أنهى الحكم المباراة بعدما تقلص كربلاء إلى 6 لاعبين نتيجة إصابة محمد باقر.", F4_SRC).ok === true,
  "got=" + JSON.stringify(checkCausalClaims("إنهاء مباراة زاخو وكربلاء", "أنهى الحكم المباراة بعدما تقلص كربلاء إلى 6 لاعبين نتيجة إصابة محمد باقر.", F4_SRC)));
// Unsupported concrete cause: rain is nowhere in the source.
check("1d F4: 'due to the rain' with no rain in the source -> causal-unsupported",
  (() => { const r = checkCausalClaims("تأجيل مباراة زاخو وكربلاء", "تأجلت المباراة بسبب الأمطار الغزيرة التي هطلت على الملعب.", F4_SRC); return !r.ok && r.reason === "causal-unsupported"; })(),
  "got=" + JSON.stringify(checkCausalClaims("تأجيل مباراة زاخو وكربلاء", "تأجلت المباراة بسبب الأمطار الغزيرة التي هطلت على الملعب.", F4_SRC)));
// Grounded concrete cause: the injury IS in the source.
check("1e F4: 'ended because of the injury' (injury in source) passes",
  checkCausalClaims("إنهاء مباراة زاخو وكربلاء",
    "أنهى الحكم المباراة بسبب إصابة لاعب من كربلاء في الدقيقة 14.", F4_SRC).ok === true,
  "got=" + JSON.stringify(checkCausalClaims("إنهاء مباراة زاخو وكربلاء", "أنهى الحكم المباراة بسبب إصابة لاعب من كربلاء في الدقيقة 14.", F4_SRC)));
// Vague cause: fail-open (cannot be verified deterministically).
check("1f F4: vague cause ('due to his brilliance') is fail-open, passes",
  checkCausalClaims("تألق سورلوث", "فاز أتلتيكو بسبب تألق مهاجمه في الشوط الثاني.", F8_SRC).ok === true,
  "got=" + JSON.stringify(checkCausalClaims("تألق سورلوث", "فاز أتلتيكو بسبب تألق مهاجمه في الشوط الثاني.", F8_SRC)));
// No causal marker at all: untouched.
check("1g F4: draft with no causal claim passes",
  checkCausalClaims(F8_GOOD_H, F8_GOOD_B, F8_SRC).ok === true,
  "got=" + JSON.stringify(checkCausalClaims(F8_GOOD_H, F8_GOOD_B, F8_SRC)));
// "Took to the field" source variant (Sloboden Pečat wording).
const F4_SRC_FIELD = { title: "Karbala took to the field with only seven players", description: "Karbala took to the field with only seven players, and the reason for this was the financial crisis at the club. The problems culminated in the 15th minute, when one of Karbala's players was injured.", sourceName: "Sloboden" };
check("1h F4: 'took to the field with only seven' source variant also refuses the reversal",
  (() => { const r = checkCausalClaims(F4_H, F4_B, F4_SRC_FIELD); return !r.ok && r.reason === "causal-reversed"; })(),
  "got=" + JSON.stringify(checkCausalClaims(F4_H, F4_B, F4_SRC_FIELD)));
// Arabic source variant: "بدأ بـ 7 لاعبين".
const F4_SRC_AR = { title: "زاخو وكربلاء", description: "بدأ كربلاء المباراة بـ 7 لاعبين فقط بسبب الأزمة المالية، وأصيب محمد باقر في الدقيقة 14 فأصبح الفريق 6 لاعبين وأنهى الحكم المباراة.", sourceName: "عربي" };
check("1i F4: Arabic source ('بدأ بـ 7 لاعبين') also refuses the reversal",
  (() => { const r = checkCausalClaims(F4_H, F4_B, F4_SRC_AR); return !r.ok && r.reason === "causal-reversed"; })(),
  "got=" + JSON.stringify(checkCausalClaims(F4_H, F4_B, F4_SRC_AR)));
check("1j F4: Arabic source + correct draft passes",
  checkCausalClaims(F4_GOOD_H, F4_GOOD_B, F4_SRC_AR).ok === true,
  "got=" + JSON.stringify(checkCausalClaims(F4_GOOD_H, F4_GOOD_B, F4_SRC_AR)));

// ---------- (2) F8 — checkBodyPartGrounding ----------
check("2a F8 live draft: 'thigh' refused when source says only 'right leg' (bodypart:thigh)",
  (() => { const r = checkBodyPartGrounding(F8_H, F8_B, F8_SRC); return !r.ok && r.bad.includes("bodypart:thigh"); })(),
  "got=" + JSON.stringify(checkBodyPartGrounding(F8_H, F8_B, F8_SRC)));
check("2b F8: 'right leg' draft passes",
  checkBodyPartGrounding(F8_GOOD_H, F8_GOOD_B, F8_SRC).ok === true,
  "got=" + JSON.stringify(checkBodyPartGrounding(F8_GOOD_H, F8_GOOD_B, F8_SRC)));
// Genuine thigh injury: the source names it, the draft passes.
const THIGH_SRC = { title: "Sorloth thigh injury confirmed", description: "Sorloth has suffered a thigh injury and will undergo physiotherapy. He was forced off in the 71st minute against Viking.", sourceName: "Atletico" };
check("2c F8: genuine thigh source ('thigh injury') passes the thigh draft",
  checkBodyPartGrounding(F8_H, F8_B, THIGH_SRC).ok === true,
  "got=" + JSON.stringify(checkBodyPartGrounding(F8_H, F8_B, THIGH_SRC)));
// Knee: same over-specification shape, other body part.
check("2d F8: 'knee' refused when source says only 'right leg'",
  (() => { const r = checkBodyPartGrounding("إصابة سورلوث في الركبة", "تعرض سورلوث لإصابة في الركبة خلال المباراة أمام فيكينغ.", F8_SRC); return !r.ok && r.bad.includes("bodypart:knee"); })(),
  "got=" + JSON.stringify(checkBodyPartGrounding("إصابة سورلوث في الركبة", "تعرض سورلوث لإصابة في الركبة خلال المباراة أمام فيكينغ.", F8_SRC)));
const KNEE_SRC = { title: "Knee injury rules out defender", description: "The defender suffered a knee injury in training and will miss six weeks.", sourceName: "Club" };
check("2e F8: genuine knee source passes the knee draft",
  checkBodyPartGrounding("إصابة المدافع في الركبة", "تعرض المدافع لإصابة في الركبة خلال التدريبات وسيغيب ستة أسابيع.", KNEE_SRC).ok === true,
  "got=" + JSON.stringify(checkBodyPartGrounding("إصابة المدافع في الركبة", "تعرض المدافع لإصابة في الركبة خلال التدريبات وسيغيب ستة أسابيع.", KNEE_SRC)));
// Arabic source naming the thigh passes.
const THIGH_SRC_AR = { title: "إصابة سورلوث", description: "تعرض سورلوث لإصابة في الفخذ وسيخضع لجلسات العلاج الطبيعي.", sourceName: "عربي" };
check("2f F8: Arabic source naming 'الفخذ' passes the thigh draft",
  checkBodyPartGrounding(F8_H, F8_B, THIGH_SRC_AR).ok === true,
  "got=" + JSON.stringify(checkBodyPartGrounding(F8_H, F8_B, THIGH_SRC_AR)));
// Non-injury clause: fail-open (a "ركبة" outside an injury clause is not checked).
check("2g F8: body-part word outside an injury clause is fail-open",
  checkBodyPartGrounding("ركبة الفريق", "اعتمد المدرب على ركبة الفريق في خطته للمباراة المقبلة.", F8_SRC).ok === true,
  "got=" + JSON.stringify(checkBodyPartGrounding("ركبة الفريق", "اعتمد المدرب على ركبة الفريق في خطته للمباراة المقبلة.", F8_SRC)));

// ---------- (3) F4 minute — checkMatchMinute ----------
// The F4 hole, isolated: the source says "14th minute" AND "Round 15";
// the old bag-of-numbers check passed 15 via the round number.
check("3a F4 minute: 'after 15 minutes' refused against a 14th-minute source (minute:15)",
  (() => { const r = checkMatchMinute(F4_H, F4_B, F4_SRC); return !r.ok && r.bad.includes("minute:15"); })(),
  "got=" + JSON.stringify(checkMatchMinute(F4_H, F4_B, F4_SRC)));
check("3b F4 minute: 14th-minute draft passes",
  checkMatchMinute(F4_GOOD_H, F4_GOOD_B, F4_SRC).ok === true,
  "got=" + JSON.stringify(checkMatchMinute(F4_GOOD_H, F4_GOOD_B, F4_SRC)));
// Goal minutes: Mbule 5', Gubari 9' — both grounded in the source.
check("3c F4 minute: goal minutes 5' and 9' pass",
  checkMatchMinute("ثنائية زاخو في الشوط الأول", "سجل مبولي في الدقيقة 5 وأضاف جوباري الهدف الثاني في الدقيقة 9.", F4_SRC).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("ثنائية زاخو في الشوط الأول", "سجل مبولي في الدقيقة 5 وأضاف جوباري الهدف الثاني في الدقيقة 9.", F4_SRC)));
// Word-form minute: "الخامسة عشرة" (15th) vs a 14th-minute source.
check("3d F4 minute: word-form 'الدقيقة الخامسة عشرة' refused vs 14th-minute source",
  (() => { const r = checkMatchMinute("إنهاء المباراة", "أنهى الحكم المباراة في الدقيقة الخامسة عشرة.", F4_SRC); return !r.ok && r.bad.includes("minute:15"); })(),
  "got=" + JSON.stringify(checkMatchMinute("إنهاء المباراة", "أنهى الحكم المباراة في الدقيقة الخامسة عشرة.", F4_SRC)));
check("3e F4 minute: word-form 'الدقيقة الرابعة عشرة' passes",
  checkMatchMinute("إنهاء المباراة", "أنهى الحكم المباراة في الدقيقة الرابعة عشرة.", F4_SRC).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("إنهاء المباراة", "أنهى الحكم المباراة في الدقيقة الرابعة عشرة.", F4_SRC)));
// Minority source: when the picked source itself says 15, the draft is faithful to it.