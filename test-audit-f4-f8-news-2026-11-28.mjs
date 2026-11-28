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
const MIN15_SRC = { title: "Match ends after just 15 minutes of play", description: "The referee ended the match after just 15 minutes of play in Round 15.", sourceName: "Sloboden" };
check("3f F4 minute: 'after 15 minutes' passes when the source itself says 15 (source-selection residual, not a writer error)",
  checkMatchMinute(F4_H, F4_B, MIN15_SRC).ok === true,
  "got=" + JSON.stringify(checkMatchMinute(F4_H, F4_B, MIN15_SRC)));
// Fail-closed: source states no minute at all.
const NOMIN_SRC = { title: "Zakho vs Karbalaa in Round 15", description: "Zakho beat Karbalaa 3-0 in the Iraq Stars League on Friday.", sourceName: "Wire" };
check("3g F4 minute: minute claim refused when the source states no minute (fail-closed)",
  (() => { const r = checkMatchMinute(F4_H, F4_B, NOMIN_SRC); return !r.ok && r.bad.includes("minute:15"); })(),
  "got=" + JSON.stringify(checkMatchMinute(F4_H, F4_B, NOMIN_SRC)));
// Round-15-only source: the number 15 alone must NOT ground a minute claim.
check("3h F4 minute: 'Round 15' alone does not ground 'after 15 minutes'",
  (() => { const r = checkMatchMinute(F4_H, F4_B, NOMIN_SRC); return !r.ok; })(),
  "got=" + JSON.stringify(checkMatchMinute(F4_H, F4_B, NOMIN_SRC)));
// No minute claim at all: untouched.
check("3i F4 minute: draft with no minute claim passes",
  checkMatchMinute("فوز زاخو على كربلاء", "فاز زاخو على كربلاء بثلاثة أهداف دون رد في الدوري العراقي.", NOMIN_SRC).ok === true,
  "got=" + JSON.stringify(checkMatchMinute("فوز زاخو على كربلاء", "فاز زاخو على كربلاء بثلاثة أهداف دون رد في الدوري العراقي.", NOMIN_SRC)));

// ---------- (4) wiring: shared gates + grades ----------
// F8 surfaces through the fact-check path (like the half-volley term gate).
check("4a F8: checkSlotFacts refuses the thigh draft (bodypart:thigh)",
  (() => { const r = checkSlotFacts(F8_H, F8_B, F8_SRC); return !r.ok && r.bad.includes("bodypart:thigh"); })(),
  "got=" + JSON.stringify(checkSlotFacts(F8_H, F8_B, F8_SRC)));
check("4b F8: checkSlotFacts passes the 'right leg' draft",
  checkSlotFacts(F8_GOOD_H, F8_GOOD_B, F8_SRC).ok === true,
  "got=" + JSON.stringify(checkSlotFacts(F8_GOOD_H, F8_GOOD_B, F8_SRC)));
check("4c F4: checkSlotFacts refuses the 15-minute draft (minute:15)",
  (() => { const r = checkSlotFacts(F4_H, F4_B, F4_SRC); return !r.ok && r.bad.includes("minute:15"); })(),
  "got=" + JSON.stringify(checkSlotFacts(F4_H, F4_B, F4_SRC)));
check("4d F4: checkWriterMeaning surfaces the reversal (causal-reversed)",
  (() => { const r = checkWriterMeaning(F4_H, F4_B, F4_SRC); return !r.ok && r.reason === "causal-reversed"; })(),
  "got=" + JSON.stringify(checkWriterMeaning(F4_H, F4_B, F4_SRC)));
check("4e F4: checkWriterMeaning passes the correct-causality draft",
  checkWriterMeaning(F4_GOOD_H, F4_GOOD_B, F4_SRC).ok === true,
  "got=" + JSON.stringify(checkWriterMeaning(F4_GOOD_H, F4_GOOD_B, F4_SRC)));
check("4f F4: gradeSlotDiag maps causal-reversed to C (re-pick, never repair)",
  gradeSlotDiag({ ok: false, reason: "causal-reversed" }) === "C");
check("4g F4: gradeSlotDiag maps causal-unsupported to C (re-pick, never repair)",
  gradeSlotDiag({ ok: false, reason: "causal-unsupported" }) === "C");
check("4h F4: breaking path surfaces the reversal too (checkBreakingText)",
  (() => { const r = checkBreakingText(F4_B, F4_SRC); return !r.ok && r.reason === "causal-reversed"; })(),
  "got=" + JSON.stringify(checkBreakingText(F4_B, F4_SRC)));
check("4i prompt: LLM_SLOT_PROMPT forbids unattributed causes, unnamed body parts, and wrong minutes",
  LLM_SLOT_PROMPT.includes("ولا تنسب سبباً") && LLM_SLOT_PROMPT.includes("جزءاً من الجسم") && LLM_SLOT_PROMPT.includes("الدقيقة كما ذكرها الخبر حرفياً"));

// ---------- (5) postPickedItem wiring (News path, stubbed Gemini + FotMob) ----------
const realFetch = globalThis.fetch;
let stubCfg = { bundle: { leagues: [] }, bundleY: { leagues: [] }, llmText: "" };
function installStub() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com")) {
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: stubCfg.llmText }] } }] }) };
    }
    if (u.includes("/api/data/matches?date=20261126")) return { ok: true, json: async () => stubCfg.bundle };
    if (u.includes("/api/data/matches?date=20261125")) return { ok: true, json: async () => stubCfg.bundleY };
    if (u.includes("/api/data/matchDetails?matchId=")) return { ok: false, json: async () => ({}) };
    throw new Error("unexpected fetch url in test: " + u);
  };
}
function kvMock(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
  };
}
async function runPost({ page, picked, llmText }) {
  const kv = kvMock();
  const env = { KAHWA_STATE: kv, GEMINI_API_KEY: "stub-key", PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true" };
  stubCfg = { bundle: { leagues: [] }, bundleY: { leagues: [] }, llmText };
  const recordKey = "kahwa:slot:test:2026-11-26";
  const r = await postPickedItem(env, page, "2026-11-26", { ...picked, hash: "testhash-f4f8" }, new Set(), recordKey, { page, slot: 1 }, 1, {});
  return { r, claimed: kv.store.has(recordKey) };
}
installStub();
{
  // 5a: News slot, F8 thigh draft -> fact check, no KV claim.
  const { r, claimed } = await runPost({ page: "news", picked: { ...F8_SRC, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F8_H + "\n\n" + F8_B });
  check("5a postPickedItem (News): thigh draft -> fact check, no KV claim",
    r.ok === false && r.reason === "fact check" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 5b: News slot, F4 draft with a CORRECT minute but reversed causality ->
  // the fact check passes (14 is grounded) and the meaning gate refuses it.
  const b = "أنهى الحكم مباراة زاخو وكربلاء في الدوري العراقي في الدقيقة 14 يوم الجمعة في افتتاح الجولة 15، لأن كربلاء تقلص إلى 7 لاعبين فقط نتيجة الإصابات.";
  // NOTE: the headline must carry the FIXED minute (14) — with F4_H's
  // "بعد 15 دقيقة" the fact check rightly refuses it first (minute:15)
  // and the meaning gate never runs.
  const { r, claimed } = await runPost({ page: "news", picked: { ...F4_SRC, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F4_GOOD_H + "\n\n" + b });
  check("5b postPickedItem (News): reversed-causality draft (minute fixed) -> causal-reversed, no KV claim",
    r.ok === false && r.reason === "causal-reversed" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 5c: control — correct F4 draft passes the publish check (scheduler fails, claim written).
  const { r, claimed } = await runPost({ page: "news", picked: { ...F4_SRC, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F4_GOOD_H + "\n\n" + F4_GOOD_B });
  check("5c postPickedItem (News): correct F4 draft -> passes publish check (scheduler fails, claim written)",
    r.ok === false && r.reason !== "fact check" && r.reason !== "causal-reversed" && claimed === true,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 5d: control — correct F8 draft passes the publish check (scheduler fails, claim written).
  const { r, claimed } = await runPost({ page: "news", picked: { ...F8_SRC, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F8_GOOD_H + "\n\n" + F8_GOOD_B });
  check("5d postPickedItem (News): correct F8 draft -> passes publish check (scheduler fails, claim written)",
    r.ok === false && r.reason !== "fact check" && claimed === true,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
