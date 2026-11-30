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
