// test-audit-f6-f7-news-2026-11-28.mjs — audit F6+F7 news-leg guards,
// Momo's order 27 Nov 2026 09:05 CET ("fix everything radically").
// F6: two Slegers posts the same day spelled the surname two ways —
// 15:35Z (122114996007518080) "رينيه سليغرز" (ز) vs 19:05Z
// (122115024633518080) "رينيه سليغرس" (س). Slegers ends in "s", so
// "سليغرس" is faithful and "سليغرز" is wrong. F7: the 19:41Z Real
// Madrid renewal post (122115030741518080) named NO player — the
// underlying story is true (Brahim Díaz renewed 27 Nov until 30 June
// 2031, realmadrid.com 11:30Z) but the post is unverifiable on its
// face. Same classes as yesterday's E6 (wording garble) and E5
// (nameless POTW). The ladder (Sports) and the News/Haya single-call
// path share the guarded functions (checkWriterMeaning, finalizeSlotText),
// so unit tests on those functions cover both paths; postPickedItem
// tests below prove the News-path wiring. The ladder consumes the new
// reasons via gradeSlotDiag (C = re-pick, never repair) — tested in §4.
// Run: node test-audit-f6-f7-news-2026-11-28.mjs
import {
  checkAwardNames, checkNamedPersonRequired, checkNameSpelling,
  checkWriterMeaning, gradeSlotDiag, canonicalizeArNames,
  finalizeSlotText, postPickedItem, LLM_SLOT_PROMPT,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- (1) F6 — canonical dict entry (AR_NAME_FIXES) ----------
// The deterministic fix: finalizeSlotText canonicalizes before the
// gates on every path (ladder, News/Haya single-call, breaking), so
// the listed wrong form never reaches a post.
check("1a F6: canonicalize fixes wrong full name (سليغرز -> سليغرس)",
  (() => { const r = canonicalizeArNames("غادرت المدربة رينيه سليغرز منصبها"); return r.text.includes("رينيه سليغرس") && !r.text.includes("سليغرز") && r.fixed.includes("رينيه سليغرز"); })(),
  "got=" + JSON.stringify(canonicalizeArNames("غادرت المدربة رينيه سليغرز منصبها")));
check("1b F6: canonicalize fixes bare surname (سليغرز -> سليغرس)",
  (() => { const r = canonicalizeArNames("سليغرز تغادر أرسنال"); return r.text === "سليغرس تغادر أرسنال" && r.fixed.includes("سليغرز"); })(),
  "got=" + JSON.stringify(canonicalizeArNames("سليغرز تغادر أرسنال")));
check("1c F6: correct spelling untouched (fixed empty)",
  (() => { const r = canonicalizeArNames("غادرت المدربة رينيه سليغرس منصبها"); return r.text.includes("رينيه سليغرس") && r.fixed.length === 0; })(),
  "got=" + JSON.stringify(canonicalizeArNames("غادرت المدربة رينيه سليغرس منصبها")));
const SLEGERS_SRC = { title: "Renée Slegers leaves Arsenal Women", description: "Arsenal have confirmed Renée Slegers has left her position as head coach by mutual consent. Arsenal are sixth in the WSL.", sourceName: "Arsenal" };
check("1d F6: live 15:35Z post through finalizeSlotText is fixed before the gates",
  (() => {
    const fin = finalizeSlotText("رحيل مدربَة أرسنال للسيدات", "غادرت المدربة رينيه سليغرز منصبها كمديرة فنية لفريق أرسنال للسيدات بالتراضي.", SLEGERS_SRC);
    return fin.body.includes("رينيه سليغرس") && !fin.body.includes("سليغرز") && fin.fixed.includes("رينيه سليغرز");
  })(),
  "got=" + JSON.stringify(finalizeSlotText("رحيل مدربَة أرسنال للسيدات", "غادرت المدربة رينيه سليغرز منصبها كمديرة فنية لفريق أرسنال للسيدات بالتراضي.", SLEGERS_SRC)));

// ---------- (2) F6 — name-spelling guard (raw-text, NOT skeleton) ----------
// normArKey folds ز/س (and ص/ظ/ذ/ث) all to س, so every skeleton
// matcher is blind to this defect — the guard compares RAW text
// (tashkeel-stripped) against the canonical spelling instead.
check("2a F6: wrong spelling refused (name-spelling)",
  (() => { const r = checkNameSpelling("رحيل المدربة رينيه سليغرز عن أرسنال", "غادرت رينيه سليغرز منصبها بالتراضي."); return !r.ok && r.reason === "name-spelling"; })(),
  "got=" + JSON.stringify(checkNameSpelling("رحيل المدربة رينيه سليغرز عن أرسنال", "غادرت رينيه سليغرز منصبها بالتراضي.")));
check("2b F6: correct spelling passes (19:05Z post shape)",
  checkNameSpelling("رحيل المدربة رينيه سليغرس عن أرسنال", "غادرت رينيه سليغرس منصبها بالتراضي.").ok === true);
check("2c F6: unlisted variant refused (final س -> ص: سليغرص)",
  (() => { const r = checkNameSpelling("", "غادرت رينيه سليغرص منصبها."); return !r.ok && r.reason === "name-spelling"; })(),
  "got=" + JSON.stringify(checkNameSpelling("", "غادرت رينيه سليغرص منصبها.")));
check("2d F6: bare-surname variant refused (سليغرص)",
  (() => { const r = checkNameSpelling("", "سليغرص تغادر أرسنال."); return !r.ok && r.reason === "name-spelling"; })(),
  "got=" + JSON.stringify(checkNameSpelling("", "سليغرص تغادر أرسنال.")));
check("2e F6: prefixed wrong spelling refused (ورينيه سليغرز)",
  (() => { const r = checkNameSpelling("", "ورينيه سليغرز تغادر أرسنال."); return !r.ok && r.reason === "name-spelling"; })(),
  "got=" + JSON.stringify(checkNameSpelling("", "ورينيه سليغرز تغادر أرسنال.")));
check("2f F6: prefixed correct spelling passes (ورينيه سليغرس)",
  checkNameSpelling("", "ورينيه سليغرس تغادر أرسنال.").ok === true);
check("2g F6: draft with no canonical name unaffected",
  checkNameSpelling("فوز ريال مدريد على ألافيس", "فاز ريال مدريد على ألافيس بثلاثة أهداف دون رد.").ok === true);
check("2h F6: ة/ه variant of a canonical phrase refused (الرياضيه)",
  (() => { const r = checkNameSpelling("", "قالت محكمة التحكيم الرياضيه إن اللقب يعود للسنغال."); return !r.ok && r.reason === "name-spelling"; })(),
  "got=" + JSON.stringify(checkNameSpelling("", "قالت محكمة التحكيم الرياضيه إن اللقب يعود للسنغال.")));
check("2i F6: correct CAS phrase passes",
  checkNameSpelling("", "قالت محكمة التحكيم الرياضية إن اللقب يعود للسنغال.").ok === true);
// Layering (documented limit): ج/غ variants have a different
// skeleton, so the guard cannot see them — the AR_NAME_FIXES entry
// (canonicalize, §1) is the only cover. The guard passes the listed
// wrong form on its own; the pipeline never shows it the form
// because finalize runs first.
check("2j F6 (limit): ج/غ variant is guard-blind — 'لامين جمال' passes checkNameSpelling alone",
  checkNameSpelling("", "سجل لامين جمال هدفا.").ok === true);
check("2k F6 (limit): ...but canonicalize fixes it before the gates",
  (() => { const r = canonicalizeArNames("سجل لامين جمال هدفا."); return r.text === "سجل لامين يامال هدفا."; })(),
  "got=" + JSON.stringify(canonicalizeArNames("سجل لامين جمال هدفا.")));

// ---------- (3) F7 — named-person guard (renewal / appointment) ----------
const BRAHIM_SRC = { title: "Official Announcement: Brahim Díaz contract renewal", description: "Real Madrid C. F. and Brahim Díaz have agreed to extend the contract of our player, linking him to the club until June 30, 2031.", sourceName: "Real Madrid" };
const F7_H = "مدّد نادي ريال مدريد عقداً جديداً لأحد أبرز نجومه رسمياً";
const F7_B = "مدّد نادي ريال مدريد عقداً جديداً لأحد أبرز نجومه رسمياً. يأتي هذا القرار ضمن مساعي إدارة النادي للحفاظ على استقرار الفريق وتأمين نجومه لفترة أطول.";
check("3a F7 [verbatim]: nameless renewal refused (renewal-nameless)",
  (() => { const r = checkNamedPersonRequired(F7_H, F7_B, BRAHIM_SRC); return !r.ok && r.reason === "renewal-nameless"; })(),
  "got=" + JSON.stringify(checkNamedPersonRequired(F7_H, F7_B, BRAHIM_SRC)));
check("3b F7: Brahim-named renewal passes",
  checkNamedPersonRequired("براهيم دياز يمدد عقده مع ريال مدريد حتى 2031", "مدد نادي ريال مدريد عقد لاعبه براهيم دياز حتى عام 2031، وفقاً لإعلان رسمي من النادي.", BRAHIM_SRC).ok === true,
  "got=" + JSON.stringify(checkNamedPersonRequired("براهيم دياز يمدد عقده مع ريال مدريد حتى 2031", "مدد نادي ريال مدريد عقد لاعبه براهيم دياز حتى عام 2031، وفقاً لإعلان رسمي من النادي.", BRAHIM_SRC)));
const APPT_SRC = { title: "Arsenal appoint Melissa Clarke-Reed as interim head coach", description: "Arsenal have appointed Melissa Clarke-Reed as interim head coach of the women's team following the departure of Renée Slegers.", sourceName: "Arsenal" };
check("3c F7: nameless appointment refused (appointment-nameless)",
  (() => { const r = checkNamedPersonRequired("أرسنال يعين مدرباً جديداً", "عين نادي أرسنال مدرباً جديداً للفريق الأول.", APPT_SRC); return !r.ok && r.reason === "appointment-nameless"; })(),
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
