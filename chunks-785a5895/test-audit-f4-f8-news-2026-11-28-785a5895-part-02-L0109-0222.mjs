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