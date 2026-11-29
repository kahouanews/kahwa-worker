// test-fact-date-2026-11-29.mjs — audit Pass C N1: background-fact
// date guard (checkFactDate) in kahwa-worker/worker.js.
// Momo's order 29 Nov 2026 ~11:36 CET ("نعم، نفذ إصلاحات الدفعة C").
// Merged suite: Fable 7 + GPT-6.2 10 (audit-passC-comparison.md).
// Fixtures are faithful to the live sources in verify-news.md.
// Run: node test-fact-date-2026-11-29.mjs
import {
  checkFactDate, stripFactDateMarkers, stripFactDateUnsupported,
  clauseKindAr, enDateClaim, enSeasonsIn,
  checkEventDate, checkWriterMeaning, checkBreakingText, checkBareMonths,
  gradeSlotDiag, FACT_DATE_COUNTERS, LLM_SLOT_PROMPT,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- shared fixtures ----------
const N1_H = "يورغن ستراند لاررسن يدعم حملة التوعية بالسرطان";
const N1_B = "انضم المهاجم النرويجي يورغن ستراند لارسن إلى مؤسسة بروستات كانسر يو كيه للتوعية بالمرض. جاء ذلك بعد تشخيص إصابة والده أتل فيستر بمرض مميت في نوفمبر الجاري.";
// Guardian (28 Nov 2026): "given a terminal diagnosis this year" — no month.
const N1_GUARDIAN = {
  title: "Jorgen Strand Larsen: dad and I have been best mates since I was a kid",
  description: "Jorgen Strand Larsen has joined forces with Prostate Cancer UK to raise awareness. His father Atle Wester was given a terminal diagnosis this year.",
  pubDate: "2026-11-28T10:00:00Z",
};
// VG / Halden Arbeiderblad (17 Sep 2026): diagnosis in the spring.
const N1_VG_SPRING = {
  title: "Strand Larsen with campaign for father",
  description: "Atle Wester Larsen received his prostate cancer diagnosis in the spring, with metastases, and surgery was not an option.",
  pubDate: "2026-09-17T10:00:00Z",
};
// Numerically dated source: "12 November 2026".
const N1_NUMERIC = {
  title: "Strand Larsen campaign",
  description: "His father Atle Wester was given a terminal diagnosis on 12 November 2026, the family confirmed.",
  pubDate: "2026-11-28T10:00:00Z",
};
// Correct November news-event post, 28 Nov (Ipswich 2-2 Villa).
const IPSWICH_H = "تعادل مثير بين إبسويتش وأستون فيلا";
const IPSWICH_B = "سجل اللاعب ديفيس هدفاً قاد به فريق إبسويتش للتعادل بهدفين لمثلهما أمام نادي أستون فيلا في نوفمبر الجاري. وأحرز هدفي أستون فيلا اللاعبان أليسون وجواو غوميز، بينما سجل إيميرسون أحد أهداف إبسويتش.";
const IPSWICH_ITEM = {
  title: "Ipswich Town 2-2 Aston Villa: Davis equalises",
  description: "Ipswich Town 2-2 Aston Villa, Premier League, Portman Road, 28 November 2026. Goals: Alysson 16, Emersonn 18, Joao Gomes 26, Leif Davis 56.",
  pubDate: "2026-11-28T20:00:00Z",
};
// F3 fixture from test-audit-f1-f2-f3-news-2026-11-28.mjs (Como 4-1, 21 Oct).
const F3_ITEM = {
  title: "Man Utd eye move to sign Como midfielder Nico Paz",
  description: "Manchester United have identified Como midfielder Nico Paz as a serious option to replace Bruno Fernandes if he leaves the club next year. Paz scored twice and provided an assist in Como's 4-1 win over Manchester United on 21 October 2026 in the Champions League.",
  pubDate: "2026-11-27T10:00:00Z",
};
const F3_B = "لفت الأرجنتيني نيكو باز أنظار مانشستر يونايتد بعدما سجل هدفين وصنع آخر في فوز فريقه (4-1) في دوري أبطال أوروبا في نوفمبر الجاري، ليصبح خيارا جديا لخلافة القائد برونو فرنانديز.";
const F2_ITEM = {
  title: "Arsenal ready to go all out for Nico Paz",
  description: "Arsenal have identified Nico Paz as a priority target for the 2027 summer transfer window. Fabrizio Romano: forget about Nico Paz for the January transfer window, he is going to finish the season at Como for sure.",
  pubDate: "2026-11-27T10:00:00Z",
};
const F2_B = "يسعى أرسنال للتعاقد مع نيكو باز في نوفمبر الجاري.";

// 1. N1 draft + Guardian "this year" -> fact_month_unsupported (Fable 1 / GPT-6.2 1)
{
  const r = checkFactDate(N1_H, N1_B, N1_GUARDIAN);
  check("1 N1 draft + Guardian 'this year' -> unsupported", r.ok === false && r.why === "fact_month_unsupported" && r.bad[0] === "fact_month_unsupported:11", JSON.stringify(r));
  check("1b span covers the marker phrase", r.spans && r.spans.length === 1 && r.spans[0].phrase === "في نوفمبر الجاري" && r.spans[0].part === "body", JSON.stringify(r.spans));
}
// 2. N1 draft + VG spring -> fact_month_contradicted (Fable 2 / GPT-6.2 5)
{
  const r = checkFactDate(N1_H, N1_B, N1_VG_SPRING);
  check("2 N1 draft + spring source -> contradicted", r.ok === false && r.why === "fact_month_contradicted" && r.bad[0] === "fact_month_contradicted:11", JSON.stringify(r));
}
// 3. Strip the N1 marker -> ships as "بمرض مميت." with no month (GPT-6.2 2)
{
  const s = stripFactDateUnsupported(N1_H, N1_B, N1_GUARDIAN);
  check("3 stripped N1 ships without the marker", !!s && s.body.includes("بمرض مميت.") && !s.body.includes("نوفمبر") && !s.body.includes("الجاري"), JSON.stringify(s));
  check("3b stripped N1 passes the gate", !!s && checkFactDate(s.headline, s.body, N1_GUARDIAN).ok === true);
  check("3c headline untouched by the strip", !!s && s.headline === N1_H);
}
// 4. Correct November news-event post -> pass (Fable 3 / GPT-6.2 3)
{
  const r = checkFactDate(IPSWICH_H, IPSWICH_B, IPSWICH_ITEM);
  check("4 correct November news-event -> pass", r.ok === true, JSON.stringify(r));
  check("4b match clause classifies NEWS_EVENT", clauseKindAr("سجل اللاعب ديفيس هدفاً قاد به فريق إبسويتش للتعادل بهدفين لمثلهما أمام نادي أستون فيلا في نوفمبر الجاري") === "NEWS_EVENT");
  check("4c N1 background clause classifies BACKGROUND", clauseKindAr("جاء ذلك بعد تشخيص إصابة والده أتل فيستر بمرض مميت في نوفمبر الجاري") === "BACKGROUND");
}
// 5. Background clause whose source says "in November" -> pass (GPT-6.2 4)
{
  const h = "لاعب يعلن اعتزاله";
  const b = "أعلن اللاعب اعتزاله بعد مسيرة طويلة، وجاء ذلك بعدما خضع لجراحة في الركبة في نوفمبر الجاري.";
  const item = { title: "Player retires", description: "The player announced his retirement in November after knee surgery. He underwent surgery in November.", pubDate: "2026-11-28T10:00:00Z" };
  const r = checkFactDate(h, b, item);
  check("5 background fact dated 'in November' by the source -> pass", r.ok === true, JSON.stringify(r));
}
// 6. Claim October + source "last month", source pubDate 10 Nov -> pass (GPT-6.2 6)
{
  const h = "لاعب يعلن اعتزاله";
  const b = "أعلن اللاعب اعتزاله في أكتوبر الماضي بعد مسيرة طويلة.";
  const item = { title: "Player retires", description: "He announced his retirement last month after a long career.", pubDate: "2026-11-10T10:00:00Z" };
  const r = checkFactDate(h, b, item);
  check("6 October claim + 'last month' vs 10 Nov pubDate -> pass", r.ok === true, JSON.stringify(r));
}
// 7. Numerically dated source ("12 November 2026") -> pass (Fable 7)
{
  const r = checkFactDate(N1_H, N1_B, N1_NUMERIC);
  check("7 numerically dated source '12 November 2026' -> pass", r.ok === true, JSON.stringify(r));
}
// 8. Mixed post: Nov news clause + spring background clause -> only background fails (Fable 6)
{
  const h = "تعادل مثير بين إبسويتش وأستون فيلا";
  const b = "سجل اللاعب ديفيس هدفاً قاد به فريق إبسويتش للتعادل بهدفين لمثلهما أمام نادي أستون فيلا في نوفمبر الجاري. جاء ذلك بعد تشخيص إصابة والده أتل فيستر بمرض مميت في نوفمبر الجاري.";
  const item = { title: "Ipswich 2-2 Villa; Strand Larsen campaign", description: "Ipswich Town 2-2 Aston Villa, 28 November 2026. Atle Wester Larsen received his prostate cancer diagnosis in the spring.", pubDate: "2026-11-28T10:00:00Z" };
  const r = checkFactDate(h, b, item);
  check("8 mixed post -> contradicted (background only)", r.ok === false && r.why === "fact_month_contradicted", JSON.stringify(r));
  const s = stripFactDateUnsupported(h, b, N1_GUARDIAN);
  check("8b mixed post with unsourced background -> strip keeps the news clause", !!s && s.body.includes("في نوفمبر الجاري") && s.body.includes("بمرض مميت."), JSON.stringify(s));
}
// 9. Name-skeleton link only + undated source -> fail; a name link NEVER licenses (GPT-6.2 8)
{
  const h = "يورغن ستراند لاررسن يدعم حملة التوعية بالسرطان";
  const b = "جاء ذلك بعد تشخيص إصابة والد يورغن ستراند لارسن بمرض مميت في نوفمبر الجاري.";
  const undated = { title: "Strand Larsen speaks", description: "Jorgen Strand Larsen spoke to the press about the campaign.", pubDate: "2026-11-28T10:00:00Z" };
  const r1 = checkFactDate(h, b, undated);
  check("9a name link only + undated source -> unsupported", r1.ok === false && r1.why === "fact_month_unsupported", JSON.stringify(r1));
  const datedNov = { title: "Strand Larsen campaign", description: "Jorgen Strand Larsen launched the fundraising campaign in November.", pubDate: "2026-11-28T10:00:00Z" };
  const r2 = checkFactDate(h, b, datedNov);
  check("9b name link + November campaign sentence -> still unsupported (never licenses)", r2.ok === false && r2.why === "fact_month_unsupported", JSON.stringify(r2));
}
// 10. Empty snippet + marker -> fail (GPT-6.2 7)
{
  const r = checkFactDate(N1_H, N1_B, { title: "", description: "", pubDate: "2026-11-28T10:00:00Z" });
  check("10 empty snippet + marker -> unsupported", r.ok === false && r.why === "fact_month_unsupported", JSON.stringify(r));
}
// 11. Match clause -> checkEventDate byte-identical, no double-fire (Fable 4 / GPT-6.2 9)
{
  const ed = checkEventDate("نيكو باز يلفت أنظار مانشستر يونايتد", F3_B, F3_ITEM);
  check("11a F3 checkEventDate still fails event-date:11vs10", ed.ok === false && JSON.stringify(ed.bad) === JSON.stringify(["event-date:11vs10"]), JSON.stringify(ed));
  const fd = checkFactDate("نيكو باز يلفت أنظار مانشستر يونايتد", F3_B, F3_ITEM);
  check("11b F3 checkFactDate passes (no double-fire)", fd.ok === true, JSON.stringify(fd));
  const wm3 = checkWriterMeaning("نيكو باز يلفت أنظار مانشستر يونايتد", F3_B, F3_ITEM);
  check("11c F3 checkWriterMeaning reason stays event-date", wm3.ok === false && wm3.reason === "event-date", JSON.stringify(wm3));
  const wm2 = checkWriterMeaning("أرسنال يسعى للتعاقد مع نيكو باز", F2_B, F2_ITEM);
  check("11d F2 checkWriterMeaning reason stays transfer-window", wm2.ok === false && wm2.reason === "transfer-window", JSON.stringify(wm2));
}
// 12. Repaired N1 -> pass + counter incremented (Fable 5)
{
  FACT_DATE_COUNTERS.fail = 0; FACT_DATE_COUNTERS.repaired = 0;
  const s = stripFactDateUnsupported(N1_H, N1_B, N1_GUARDIAN);
  check("12 repaired N1 passes + counter incremented", !!s && checkFactDate(s.headline, s.body, N1_GUARDIAN).ok === true && FACT_DATE_COUNTERS.repaired === 1, JSON.stringify(FACT_DATE_COUNTERS));
}
// 13. Full ladder run with repair stubbed -> post ships stripped, fact_date_stripped logged (GPT-6.2 10)
{
  // The ladder's wm-fail branch, with the LLM repair stubbed to return
  // the same text (so the deterministic strip is what ships the post):
  // checkWriterMeaning fails unsupported -> strip -> re-run passes.
  const wm = checkWriterMeaning(N1_H, N1_B, N1_GUARDIAN);
  check("13a ladder first draft fails fact-date-unsupported", wm.ok === false && wm.reason === "fact-date-unsupported", JSON.stringify(wm));
  const stripped = stripFactDateUnsupported(N1_H, N1_B, N1_GUARDIAN);
  const re = stripped && checkWriterMeaning(stripped.headline, stripped.body, N1_GUARDIAN);
  check("13b stubbed-repair ladder ships the stripped post", !!stripped && re && re.ok === true && stripped.body.includes("بمرض مميت.") && !stripped.body.includes("نوفمبر"), JSON.stringify(stripped));
  // The real breaking-path call site logs fact_date_stripped on the strip.
  const seen = [];
  const origLog = console.log;
  console.log = (...a) => { seen.push(a.join(" ")); };
  let bt;
  try { bt = checkBreakingText(N1_B, N1_GUARDIAN); } finally { console.log = origLog; }
  check("13c breaking path ships stripped + logs fact_date_stripped", !!bt && bt.ok === true && bt.body && bt.body.includes("بمرض مميت.") && !bt.body.includes("نوفمبر") && seen.some((l) => l.includes("fact_date_stripped")), JSON.stringify(bt) + " logs=" + JSON.stringify(seen));
}
// 14. checkWriterMeaning wiring (both verdicts + correct Nov passes)
{
  const w1 = checkWriterMeaning(N1_H, N1_B, N1_GUARDIAN);
  check("14a writer-meaning N1+Guardian -> fact-date-unsupported", w1.ok === false && w1.reason === "fact-date-unsupported", JSON.stringify(w1));
  const w2 = checkWriterMeaning(N1_H, N1_B, N1_VG_SPRING);
  check("14b writer-meaning N1+spring -> fact-date", w2.ok === false && w2.reason === "fact-date", JSON.stringify(w2));
  const w3 = checkWriterMeaning(IPSWICH_H, IPSWICH_B, IPSWICH_ITEM);
  check("14c writer-meaning correct Nov news-event -> ok", w3.ok === true, JSON.stringify(w3));
}
// 15. Seasons never license, only contradict
{
  const autumn = { title: "Diagnosis", description: "His father was given a terminal diagnosis in the autumn.", pubDate: "2026-11-28T10:00:00Z" };
  const r1 = checkFactDate(N1_H, N1_B, autumn);
  check("15a autumn + November claim -> unsupported (never licenses)", r1.ok === false && r1.why === "fact_month_unsupported", JSON.stringify(r1));
  const summer = { title: "Diagnosis", description: "His father was given a terminal diagnosis in the summer.", pubDate: "2026-11-28T10:00:00Z" };
  const r2 = checkFactDate(N1_H, N1_B, summer);
  check("15b summer + November claim -> contradicted", r2.ok === false && r2.why === "fact_month_contradicted", JSON.stringify(r2));
  const earlier = { title: "Diagnosis", description: "His father was given a terminal diagnosis earlier this year.", pubDate: "2026-11-28T10:00:00Z" };
  const r3 = checkFactDate(N1_H, N1_B, earlier);
  check("15c 'earlier this year' + November claim -> contradicted", r3.ok === false && r3.why === "fact_month_contradicted", JSON.stringify(r3));
  const seasons = enSeasonsIn("diagnosed in the spring");
  check("15d enSeasonsIn spring -> 3,4,5", seasons.length === 1 && JSON.stringify(seasons[0].months) === "[3,4,5]", JSON.stringify(seasons));
}
// 16. "في الشهر الجاري" marker form (no month name)
{
  const b = "جاء ذلك بعد تشخيص إصابة والده أتل فيستر بمرض مميت في الشهر الجاري.";
  const r = checkFactDate(N1_H, b, N1_GUARDIAN);
  check("16a 'في الشهر الجاري' background marker -> unsupported", r.ok === false && r.why === "fact_month_unsupported", JSON.stringify(r));
  const s = stripFactDateUnsupported(N1_H, b, N1_GUARDIAN);
  check("16b 'في الشهر الجاري' strips cleanly", !!s && s.body.includes("بمرض مميت.") && !s.body.includes("الشهر"), JSON.stringify(s));
}
// 17. Year mismatch: "November 2025" is not "this November"
{
  const item = { title: "Diagnosis", description: "His father was given a terminal diagnosis in November 2025.", pubDate: "2026-11-28T10:00:00Z" };
  const r = checkFactDate(N1_H, N1_B, item);
  check("17 November 2025 + November 2026 claim -> contradicted", r.ok === false && r.why === "fact_month_contradicted", JSON.stringify(r));
}
// 18. Relative dates: "today" resolves against source pubDate
{
  const h = "لاعب يخضع لجراحة";
  const b = "خضع اللاعب لعملية جراحية في نوفمبر الجاري بعد تعرضه لإصابة قوية.";
  const item = { title: "Surgery", description: "The club confirmed the surgery today after the player picked up a serious injury.", pubDate: "2026-11-28T10:00:00Z" };
  const r = checkFactDate(h, b, item);
  check("18 'today' + 28 Nov pubDate licenses November", r.ok === true, JSON.stringify(r));
  const claim = enDateClaim("He announced his retirement last month", "2026-11-10T10:00:00Z");
  check("18b enDateClaim 'last month' vs 10 Nov -> {10}", claim.kind === "relative" && claim.months.has(10) && !claim.months.has(11), JSON.stringify([...claim.months]));
}
// 19. Prompt: :1232 narrowed to the news event + Opus carve-out; :1259 broadened to "أي حدث"
{
  check("19a :1232 scoped to حدث الخبر نفسه", LLM_SLOT_PROMPT.includes("شهراً بلا يوم عن حدث الخبر نفسه"));
  check("19b :1232 carries Opus carve-out verbatim", LLM_SLOT_PROMPT.includes("ولا تضع شهراً على واقعة خلفية (تشخيص، مرض، وفاة، تعيين، إقالة، جراحة، اعتزال، تجديد عقد) إلا إذا ذكر المصدر ذلك الشهر صراحةً، وإلا فاكتبها بلا تاريخ."));
  check("19c :1259 broadened to أي حدث", LLM_SLOT_PROMPT.includes("ولا تقل «في <الشهر> الجاري» عن أي حدث — مباراة أو انتقال أو واقعة خلفية"));
  check("19d :1259 old scope gone", !LLM_SLOT_PROMPT.includes("عن مباراة أو انتقال إلا إذا ذكر الخبر"));
}
// 20. Grades: contradicted -> C (re-pick), unsupported -> B (repair-eligible fallback)
{
  check("20a grade fact-date -> C", gradeSlotDiag({ ok: false, reason: "fact-date" }) === "C");
  check("20b grade fact-date-unsupported -> B", gradeSlotDiag({ ok: false, reason: "fact-date-unsupported" }) === "B");
}
// 21. checkBareMonths untouched: N1 still passes it (November = pub month) — the new gate is the catcher
{
  const r = checkBareMonths(N1_H, N1_B, N1_GUARDIAN);
  check("21 checkBareMonths still passes N1 (new gate catches it)", r.ok === true, JSON.stringify(r));
}
// 22. stripFactDateMarkers refuses a phrase it cannot locate (never half-strips)
{
  const r = stripFactDateMarkers(N1_H, N1_B, [{ part: "body", month: 11, phrase: "في ديسمبر الجاري" }]);
  check("22 unlocatable phrase -> null (no half-strip)", r === null);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
