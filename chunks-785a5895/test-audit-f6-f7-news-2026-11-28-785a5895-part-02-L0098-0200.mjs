  "got=" + JSON.stringify(checkNamedPersonRequired("أرسنال يعين مدرباً جديداً", "عين نادي أرسنال مدرباً جديداً للفريق الأول.", APPT_SRC)));
check("3d F7: named appointment passes (ميليسا كلارك ريد)",
  checkNamedPersonRequired("ميليسا كلارك ريد مدربة أرسنال الجديدة", "عين نادي أرسنال ميليسا كلارك ريد مدربة جديدة للفريق الأول.", APPT_SRC).ok === true,
  "got=" + JSON.stringify(checkNamedPersonRequired("ميليسا كلارك ريد مدربة أرسنال الجديدة", "عين نادي أرسنال ميليسا كلارك ريد مدربة جديدة للفريق الأول.", APPT_SRC)));
const NONAME_SRC = { title: "Club extends star contract", description: "The club announced today that a contract extension has been agreed with one of its players.", sourceName: "Club" };
check("3e F7: fail-open — source itself names nobody, draft passes",
  checkNamedPersonRequired("مدد النادي عقداً جديداً لأحد نجومه", "مدد النادي عقداً جديداً لأحد نجومه رسمياً.", NONAME_SRC).ok === true,
  "got=" + JSON.stringify(checkNamedPersonRequired("مدد النادي عقداً جديداً لأحد نجومه", "مدد النادي عقداً جديداً لأحد نجومه رسمياً.", NONAME_SRC)));
check("3f F7: non-renewal, non-appointment draft unaffected",
  checkNamedPersonRequired("فوز ريال مدريد على ألافيس", "فاز ريال مدريد على ألافيس بثلاثة أهداف دون رد.", { title: "Real Madrid beat Alavés 3-0", description: "Real Madrid beat Alavés 3-0 at the Bernabéu.", sourceName: "ESPN" }).ok === true);
check("3g F7: renewal via source signal only (draft has contract word, no renewal marker) refused",
  (() => { const r = checkNamedPersonRequired("مدد النادي عقد نجمه", "مدد النادي عقد نجمه لأعوام قادمة.", BRAHIM_SRC); return !r.ok && r.reason === "renewal-nameless"; })(),
  "got=" + JSON.stringify(checkNamedPersonRequired("مدد النادي عقد نجمه", "مدد النادي عقد نجمه لأعوام قادمة.", BRAHIM_SRC)));
const AR_RENEWAL_SRC = { title: "ريال مدريد يمدد عقد براهيم دياز حتى 2031", description: "مدد نادي ريال مدريد عقد لاعبه براهيم دياز حتى 30 يونيو 2031، وفقاً لإعلان رسمي من النادي.", sourceName: "beIN" };
check("3h F7: Arabic source, nameless renewal draft refused",
  (() => { const r = checkNamedPersonRequired(F7_H, F7_B, AR_RENEWAL_SRC); return !r.ok && r.reason === "renewal-nameless"; })(),
  "got=" + JSON.stringify(checkNamedPersonRequired(F7_H, F7_B, AR_RENEWAL_SRC)));
check("3i F7: Arabic source, naming renewal draft passes",
  checkNamedPersonRequired("براهيم دياز يمدد عقده مع ريال مدريد", "مدد نادي ريال مدريد عقد لاعبه براهيم دياز حتى عام 2031.", AR_RENEWAL_SRC).ok === true,
  "got=" + JSON.stringify(checkNamedPersonRequired("براهيم دياز يمدد عقده مع ريال مدريد", "مدد نادي ريال مدريد عقد لاعبه براهيم دياز حتى عام 2031.", AR_RENEWAL_SRC)));

// ---------- (4) F7/F6 wiring — writer meaning + grade + prompt ----------
// E5 regression (#84): the award-nameless guard still fires, and the
// refactor of its §(1) into countNamedSourcePersons changed nothing.
const POTW_SRC = {
  title: "Anthony Gordon named Champions League Player of the Week",
  description: "Anthony Gordon scored twice as Barcelona beat Sabah 4-0. Gordon finished ahead of Cucho Hernández of Real Betis, Antonio Nusa of RB Leipzig and Kylian Mbappé of Real Madrid in the vote.",
  sourceName: "UEFA",
};
const H18 = "لاعب الأسبوع في دوري أبطال أوروبا";
const B18 = "نال نجم برشلونة جائزة لاعب الأسبوع بعد تألقه في الجولة الماضية، متفوقاً على مهاجم ريال مدريد.";
check("4a E5 regression: nameless POTW still refused (award-nameless)",
  (() => { const r = checkAwardNames(H18, B18, POTW_SRC); return !r.ok && r.reason === "award-nameless"; })(),
  "got=" + JSON.stringify(checkAwardNames(H18, B18, POTW_SRC)));
check("4b E5 regression: naming POTW still passes",
  checkAwardNames("أنتوني جوردون لاعب الأسبوع في دوري أبطال أوروبا", "نال أنتوني جوردون جائزة لاعب الأسبوع بعد ثنائيته في مرمى صباح، متفوقاً على كوتشو هيرنانديز وأنطونيو نوسا وكيليان مبابي.", POTW_SRC).ok === true);
check("4c F7: checkWriterMeaning surfaces renewal-nameless (ladder + N/H path + breaking)",
  (() => { const r = checkWriterMeaning(F7_H, F7_B, BRAHIM_SRC); return !r.ok && r.reason === "renewal-nameless"; })(),
  "got=" + JSON.stringify(checkWriterMeaning(F7_H, F7_B, BRAHIM_SRC)));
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