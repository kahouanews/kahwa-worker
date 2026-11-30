check("4d F7: checkWriterMeaning passes the Brahim-named renewal",
  checkWriterMeaning("براهيم دياز يمدد عقده مع ريال مدريد حتى 2031", "مدد نادي ريال مدريد عقد لاعبه براهيم دياز حتى عام 2031، وفقاً لإعلان رسمي من النادي.", BRAHIM_SRC).ok === true,
  "got=" + JSON.stringify(checkWriterMeaning("براهيم دياز يمدد عقده مع ريال مدريد حتى 2031", "مدد نادي ريال مدريد عقد لاعبه براهيم دياز حتى عام 2031، وفقاً لإعلان رسمي من النادي.", BRAHIM_SRC)));
check("4e F6: checkWriterMeaning surfaces name-spelling (variant the dict missed)",
  (() => { const r = checkWriterMeaning("رحيل المدربة رينيه سليغرص عن أرسنال للسيدات", "غادرت رينيه سليغرص منصبها بالتراضي بعد بداية مخيبة للآمال."); return !r.ok && r.reason === "name-spelling"; })(),
  "got=" + JSON.stringify(checkWriterMeaning("رحيل المدربة رينيه سليغرص عن أرسنال للسيدات", "غادرت رينيه سليغرص منصبها بالتراضي بعد بداية مخيبة للآمال.")));
check("4f F6: checkWriterMeaning passes the correct Slegers spelling",
  checkWriterMeaning("رحيل المدربة رينيه سليغرس عن أرسنال للسيدات", "غادرت رينيه سليغرس منصبها بالتراضي بعد بداية مخيبة للآمال.", SLEGERS_SRC).ok === true,
  "got=" + JSON.stringify(checkWriterMeaning("رحيل المدربة رينيه سليغرس عن أرسنال للسيدات", "غادرت رينيه سليغرس منصبها بالتراضي بعد بداية مخيبة للآمال.", SLEGERS_SRC)));
check("4g F7: gradeSlotDiag maps renewal-nameless to C (re-pick, never repair)",
  gradeSlotDiag({ ok: false, reason: "renewal-nameless" }) === "C");
check("4h F7: gradeSlotDiag maps appointment-nameless to C",
  gradeSlotDiag({ ok: false, reason: "appointment-nameless" }) === "C");
check("4i F6: gradeSlotDiag maps name-spelling to C",
  gradeSlotDiag({ ok: false, reason: "name-spelling" }) === "C");
check("4j F7: LLM_SLOT_PROMPT requires renewal/appointment posts to name the person",
  LLM_SLOT_PROMPT.includes("بلا اسم"));
check("4k F6: LLM_SLOT_PROMPT carries the Slegers spelling",
  LLM_SLOT_PROMPT.includes("سليغرس"));

// ---------- (5) postPickedItem wiring (News path, stubbed Gemini + FotMob) ----------
// Same harness as the E5+E6 file: stubbed Gemini returns the draft,
// FotMob bundles are empty, TEXT_ONLY on so the text-only post runs.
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
  const recordKey = "kahwa:slot:test:2026-11-28";
  const r = await postPickedItem(env, page, "2026-11-26", { ...picked, hash: "testhash-f6f7" }, new Set(), recordKey, { page, slot: 1 }, 1, {});
  return { r, claimed: kv.store.has(recordKey) };
}
installStub();
{
  // 5a: News slot, fresh Brahim renewal pick, verbatim F7 nameless draft -> renewal-nameless, no claim.
  const { r, claimed } = await runPost({ page: "news", picked: { ...BRAHIM_SRC, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F7_H + "\n\n" + F7_B });
  check("5a postPickedItem (News): nameless renewal draft -> renewal-nameless, no KV claim",
    r.ok === false && r.reason === "renewal-nameless" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 5b: control — same pick, Brahim-named draft -> passes the publish check (scheduler fails, claim written).
  // No day+month in the draft ("حتى عام 2031" is a year, exempt from the fact check).
  const GOOD = "براهيم دياز يمدد عقده مع ريال مدريد حتى 2031\n\nمدد نادي ريال مدريد عقد لاعبه براهيم دياز حتى عام 2031، وفقاً لإعلان رسمي من النادي.";
  const { r, claimed } = await runPost({ page: "news", picked: { ...BRAHIM_SRC, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: GOOD });
  check("5b postPickedItem (News): Brahim-named renewal -> passes publish check (scheduler fails, claim written)",
    r.ok === false && r.reason !== "renewal-nameless" && claimed === true,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
