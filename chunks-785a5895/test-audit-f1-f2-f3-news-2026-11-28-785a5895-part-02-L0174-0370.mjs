const realFetch = globalThis.fetch;
let stubCfg = { bundle: { leagues: [] }, bundleY: { leagues: [] } };
function installStub() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/api/data/matches?date=20261127")) return { ok: true, json: async () => stubCfg.bundle };
    if (u.includes("/api/data/matches?date=20261126")) return { ok: true, json: async () => stubCfg.bundleY };
    if (u.includes("/api/data/matches?date=20261128")) return { ok: true, json: async () => stubCfg.bundle };
    if (u.includes("/api/data/matchDetails?matchId=")) return { ok: false, json: async () => ({}) };
    throw new Error("unexpected fetch url in test: " + u);
  };
}
const UCL = (matches) => ({ leagues: [{ name: "Premier League", matches }] });
const POST_TIME = Date.parse("2026-11-27T20:35:00Z");
installStub();
{
  // 3a: match finished TODAY (27 Nov) in the bundle: inverted draft -> live-score fail.
  stubCfg.bundle = UCL([{ id: 6106500, home: { name: "Liverpool", score: 0 }, away: { name: "Manchester City", score: 3 }, status: { finished: true, started: true } }]);
  stubCfg.bundleY = { leagues: [] };
  const r = await checkLiveMatchFacts({}, F1_H, F1_B, F1_ITEM, POST_TIME, {});
  check("3a F1: FotMob gate refuses the inverted 3-0 (live-score)",
    !r.ok && r.reason === "live-score", "got=" + JSON.stringify(r));
}
{
  // 3b: same bundle, correct-direction draft -> passes.
  stubCfg.bundle = UCL([{ id: 6106500, home: { name: "Liverpool", score: 0 }, away: { name: "Manchester City", score: 3 }, status: { finished: true, started: true } }]);
  const r = await checkLiveMatchFacts({}, F1_H, F1_GOOD_B, F1_ITEM, POST_TIME, {});
  check("3b F1-good: FotMob gate passes the correct 3-0", r.ok === true, "got=" + JSON.stringify(r));
}
{
  // 3c: the REAL 27 Nov position — the 19 Nov match is out of the
  // today+yesterday window, so the gate fails CLOSED (fixture-pairing).
  stubCfg.bundle = { leagues: [] };
  stubCfg.bundleY = { leagues: [] };
  const r = await checkLiveMatchFacts({}, F1_H, F1_B, F1_ITEM, POST_TIME, {});
  check("3c F1: out-of-window match fails closed (fixture-pairing)",
    !r.ok && r.reason === "fixture-pairing", "got=" + JSON.stringify(r));
}
{
  // 3d: digit cross-clause draft is invisible to the FotMob gate
  // (claims []) — the pure direction guard is its only cover (see 1e).
  stubCfg.bundle = UCL([{ id: 6106500, home: { name: "Liverpool", score: 0 }, away: { name: "Manchester City", score: 3 }, status: { finished: true, started: true } }]);
  const r = await checkLiveMatchFacts({}, F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وتلقى هزيمة 3-0 أمام ليفربول في نوفمبر الجاري.", F1_ITEM, POST_TIME, {});
  check("3d digit cross-clause: live gate blind by design (checked:false)",
    r.ok === true && r.checked === false, "got=" + JSON.stringify(r));
}
globalThis.fetch = realFetch;

// ---------- (4) F3 — event date ----------
// 4a: verbatim F3 shape refused (draft month 11 vs source 21 October).
check("4a F3: October match dated November refused (event-date)",
  (() => { const r = checkEventDate(F3_H, F3_B, F3_ITEM); return !r.ok && (r.bad || []).join(",").includes("event-date:11vs10"); })(),
  "got=" + JSON.stringify(checkEventDate(F3_H, F3_B, F3_ITEM)));
// 4b: the corrected month passes ("في أكتوبر الماضي").
const F3_GOOD_B = "لفت الأرجنتيني نيكو باز أنظار مانشستر يونايتد بعدما سجل هدفين وصنع آخر في فوز فريقه (4-1) في دوري أبطال أوروبا في أكتوبر الماضي، ليصبح خيارا جديا لخلافة القائد برونو فرنانديز.";
check("4b F3-good: 'في أكتوبر الماضي' passes",
  checkEventDate(F3_H, F3_GOOD_B, F3_ITEM).ok === true,
  "got=" + JSON.stringify(checkEventDate(F3_H, F3_GOOD_B, F3_ITEM)));
// 4c: day+month draft claim against the October source is refused even when the day equals the pub day.
check("4c F3: day+month '27 نوفمبر' vs source 21 October refused",
  (() => {
    const b = "لفت الأرجنتيني نيكو باز أنظار مانشستر يونايتد بعدما سجل هدفين وصنع آخر في فوز فريقه (4-1) في دوري أبطال أوروبا في 27 نوفمبر، ليصبح خيارا جديا لخلافة القائد برونو فرنانديز.";
    const r = checkEventDate(F3_H, b, F3_ITEM);
    return !r.ok && (r.bad || []).join(",").includes("event-date:");
  })(),
  "got=" + JSON.stringify(checkEventDate(F3_H, "لفت الأرجنتيني نيكو باز أنظار مانشستر يونايتد بعدما سجل هدفين وصنع آخر في فوز فريقه (4-1) في دوري أبطال أوروبا في 27 نوفمبر، ليصبح خيارا جديا لخلافة القائد برونو فرنانديز.", F3_ITEM)));
// 4d: same-month event passes (November match, November claim).
check("4d same-month event passes",
  checkEventDate("ليفربول يفوز", "فاز ليفربول على تشيلسي بهدفين نظيفين في نوفمبر الجاري.",
    { title: "Liverpool beat Chelsea 2-0", description: "Liverpool beat Chelsea 2-0 on 22 November 2026.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
// 4e: source states NO date for the event — fail-open (documented limit).
check("4e undated source -> fail-open",
  checkEventDate(F3_H, F3_B, { ...F3_ITEM, description: "Manchester United have identified Como midfielder Nico Paz as a serious option to replace Bruno Fernandes. Paz scored twice and provided an assist in Como's 4-1 win over Manchester United in the Champions League." }).ok === true);
// 4f: an appointment month in the source must NOT link to a match claim (F1's "appointed in June" sentence).
check("4f appointment month does not false-link",
  checkEventDate(F1_H, F1_B, F1_ITEM).ok === true,
  "got=" + JSON.stringify(checkEventDate(F1_H, F1_B, F1_ITEM)));
// 4g: a linked sentence carrying BOTH months does not contradict (June appointment + November match).
check("4g sentence with both months does not contradict",
  checkEventDate(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، رغم فوزه بثلاثة أهداف دون رد على ليفربول في نوفمبر الجاري.",
    { title: "City slump", description: "Maresca, appointed in June, saw his side's 3-0 win over Liverpool in November. City have won one of seven.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
// 4h: "October 21" (month-first) source dating is parsed too.
check("4h month-first source date parsed",
  (() => {
    const item = { ...F3_ITEM, description: "Paz scored twice and provided an assist in Como's 4-1 win over Manchester United on October 21, 2026 in the Champions League." };
    const r = checkEventDate(F3_H, F3_B, item);
    return !r.ok && (r.bad || []).join(",").includes("event-date:11vs10");
  })());

// ---------- (5) F2 — transfer window ----------
// 5a: verbatim F2 shape refused (summer-2027 window in the source).
check("5a F2: summer-2027 interest dated November refused (transfer-window)",
  (() => { const r = checkTransferWindow(F2_H, F2_B, F2_ITEM); return !r.ok && (r.bad || []).join(",").includes("transfer-window:summer-2027"); })(),
  "got=" + JSON.stringify(checkTransferWindow(F2_H, F2_B, F2_ITEM)));
// 5b: the corrected window passes ("في صيف 2027").
const F2_GOOD_B = "يسعى نادي أرسنال للتعاقد مع لاعب وسط كومو نيكو باز في صيف 2027، ويخاطر مانشستر يونايتد بفقدان فرصة التعاقد معه إذا لم يتأهل إلى دوري أبطال أوروبا.";
check("5b F2-good: 'في صيف 2027' passes",
  checkTransferWindow(F2_H, F2_GOOD_B, F2_ITEM).ok === true,
  "got=" + JSON.stringify(checkTransferWindow(F2_H, F2_GOOD_B, F2_ITEM)));
// 5c: "finishes the season at Como" alone (no summer-2027 phrase) still refuses.
check("5c F2: 'finishes the season' alone refuses",
  (() => {
    const item = { ...F2_ITEM, description: "Arsenal are tracking Nico Paz. Romano: he is going to finish the season at Como for sure." };
    const r = checkTransferWindow(F2_H, F2_B, item);
    return !r.ok && (r.bad || []).join(",").includes("transfer-window:stays-this-season");
  })());
// 5d: "forget about Paz for the January window" alone refuses.
check("5d F2: 'forget about January window' alone refuses",
  (() => {
    const item = { ...F2_ITEM, description: "Romano: forget about Nico Paz for the January transfer window for Man United, for Premier League clubs, for anyone." };
    const r = checkTransferWindow(F2_H, F2_B, item);
    return !r.ok && (r.bad || []).join(",").includes("transfer-window:no-january");
  })());
// 5e: source states no window — fail-open.
check("5e no window in source -> fail-open",
  checkTransferWindow(F2_H, F2_B, { ...F2_ITEM, description: "Arsenal are tracking Como midfielder Nico Paz, who has impressed this season." }).ok === true);
// 5f: a transfer claim with NO current-month marker is untouched.
check("5f transfer without a month marker untouched",
  checkTransferWindow(F2_H, "يسعى نادي أرسنال للتعاقد مع لاعب وسط كومو نيكو باز، ويخاطر مانشستر يونايتد بفقدان فرصة التعاقد معه.", F2_ITEM).ok === true);
// 5g: a non-transfer November draft is untouched.
check("5g non-transfer November draft untouched",
  checkTransferWindow("رحيل مدربة أرسنال", "غادرت المدربة رينيه سليغرس منصبها بالتراضي في نوفمبر الجاري بعد سلسلة نتائج سلبية.",
    { title: "Slegers leaves Arsenal", description: "Renée Slegers has left her position as head coach by mutual consent. Arsenal are sixth in the WSL.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);

// ---------- (6) wiring — writer meaning + grade ----------
// 6a-c: checkWriterMeaning surfaces each new reason (ladder + News/Haya + breaking share it).
check("6a checkWriterMeaning surfaces result-direction (F1)",
  (() => { const r = checkWriterMeaning(F1_H, F1_B, F1_ITEM); return !r.ok && r.reason === "result-direction"; })(),
  "got=" + JSON.stringify(checkWriterMeaning(F1_H, F1_B, F1_ITEM)));
check("6b checkWriterMeaning surfaces event-date (F3)",
  (() => { const r = checkWriterMeaning(F3_H, F3_B, F3_ITEM); return !r.ok && r.reason === "event-date"; })(),
  "got=" + JSON.stringify(checkWriterMeaning(F3_H, F3_B, F3_ITEM)));
check("6c checkWriterMeaning surfaces transfer-window (F2)",
  (() => { const r = checkWriterMeaning(F2_H, F2_B, F2_ITEM); return !r.ok && r.reason === "transfer-window"; })(),
  "got=" + JSON.stringify(checkWriterMeaning(F2_H, F2_B, F2_ITEM)));
// 6d-f: Grade C for all three (re-pick, never repair).
check("6d gradeSlotDiag maps result-direction to C", gradeSlotDiag({ ok: false, reason: "result-direction" }) === "C");
check("6e gradeSlotDiag maps event-date to C", gradeSlotDiag({ ok: false, reason: "event-date" }) === "C");
check("6f gradeSlotDiag maps transfer-window to C", gradeSlotDiag({ ok: false, reason: "transfer-window" }) === "C");
// 6g: the corrected drafts pass checkWriterMeaning end to end.
check("6g corrected drafts pass checkWriterMeaning",
  checkWriterMeaning(F1_H, F1_GOOD_B, F1_ITEM).ok === true
  && checkWriterMeaning(F3_H, F3_GOOD_B, F3_ITEM).ok === true
  && checkWriterMeaning(F2_H, F2_GOOD_B, F2_ITEM).ok === true,
  "got=" + JSON.stringify([checkWriterMeaning(F1_H, F1_GOOD_B, F1_ITEM), checkWriterMeaning(F3_H, F3_GOOD_B, F3_ITEM), checkWriterMeaning(F2_H, F2_GOOD_B, F2_ITEM)]));
// 6h: the Slegers control (correct November departure, no score) still passes — no false positive from the new guards.
// (Draft keeps "للسيدات" as the live post does, so the pre-existing womens-qualifier gate is satisfied.)
check("6h Slegers November control passes",
  checkWriterMeaning("رحيل مدربة أرسنال للسيدات", "غادرت المدربة رينيه سليغرس منصبها كمديرة فنية لفريق أرسنال للسيدات بالتراضي في نوفمبر الجاري بعد سلسلة نتائج سلبية.",
    { title: "Slegers leaves Arsenal", description: "Renée Slegers has left her position as head coach by mutual consent on 27 November. Arsenal are sixth in the WSL.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);

// ---------- (7) postPickedItem wiring (News path, stubbed Gemini + FotMob) ----------
function kvMock(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
  };
}
let stubCfg2 = { bundle: { leagues: [] }, bundleY: { leagues: [] }, llmText: "" };
function installStub2() {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com")) {
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: stubCfg2.llmText }] } }] }) };
    }
    if (u.includes("/api/data/matches?date=")) return { ok: true, json: async () => stubCfg2.bundle };
    if (u.includes("/api/data/matchDetails?matchId=")) return { ok: false, json: async () => ({}) };
    throw new Error("unexpected fetch url in test: " + u);
  };
}
async function runPost({ page, picked, llmText, bundle }) {
  const kv = kvMock();
  const env = { KAHWA_STATE: kv, GEMINI_API_KEY: "stub-key", PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true" };
  stubCfg2 = { bundle: bundle || { leagues: [] }, bundleY: { leagues: [] }, llmText };
  const recordKey = "kahwa:slot:test:2026-11-28";
  const r = await postPickedItem(env, page, "2026-11-28", { ...picked, hash: "testhash-f1f2f3" }, new Set(), recordKey, { page, slot: 1 }, 1, {});
  return { r, claimed: kv.store.has(recordKey) };
}
installStub2();
{
  // 7a: News slot, F1 draft -> result-direction, no KV claim.
  const { r, claimed } = await runPost({ page: "news", picked: { ...F1_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F1_H + "\n\n" + F1_B });
  check("7a postPickedItem (News): F1 draft -> result-direction, no KV claim",
    r.ok === false && r.reason === "result-direction" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{
  // 7b: News slot, F3 draft -> event-date, no KV claim.
  const { r, claimed } = await runPost({ page: "news", picked: { ...F3_ITEM, pubDate: new Date(Date.now() - 10 * 60000).toISOString() }, llmText: F3_H + "\n\n" + F3_B });
  check("7b postPickedItem (News): F3 draft -> event-date, no KV claim",
    r.ok === false && r.reason === "event-date" && claimed === false,
    "got=" + JSON.stringify(r) + " claimed=" + claimed);
}
{