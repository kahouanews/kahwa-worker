// test-engwomen-preview-date-2026-12-10.mjs — England-women writer-path
// date fix (Wave 7 fix round, 10 Dec 2026): checkEventDate failed open on
// future-fixture previews. A preview sentence names the teams and dates
// the fixture but carries no result word and no scoreline, so no source
// sentence links, sDates stays empty and the month check was skipped —
// a draft claiming "في نوفمبر الجاري" (November, publication month) for
// a December fixture passed every gate.
// Run: node test-engwomen-preview-date-2026-12-10.mjs
import {
  checkEventDate, checkWriterMeaning, checkBareMonths, checkFactDate,
  gradeSlotDiag,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- reconstructed regression corpus ----------
// The source item was NOT preserved; rebuilt from the authoritative
// sources (England Football + UEFA):
// - England Football, "England senior women's squad confirmed for World
//   Cup play-offs in December", squad announcement 17 Nov 2026 — the
//   fixture sentence below is VERBATIM: "England will face Ukraine in
//   the first leg at the Pinatar Arena in Murcia, Spain on Tuesday
//   1 December (5pm GMT), before heading home to Wembley Stadium,
//   connected by EE, on Saturday 5 December (5.30pm GMT) for the second
//   leg, with World Cup qualification on the line."
// - UEFA, Women's European Qualifiers 2027, Play-offs Round 2:
//   leg 1 Ukraine-England, 1 Dec 2026 17:00Z, Pinatar Arena Murcia
//   (match 2048857); leg 2 England-Ukraine, 5 Dec 2026 17:30Z, Wembley
//   (match 2048865). England Football match centre confirms the 5 Dec
//   leg (5.30pm GMT, Saturday 5 December 2026, Wembley Stadium).
// The draft is the defective shape: a November-published preview whose
// team-naming clause dates the December tie "في نوفمبر الجاري".
const EW_ITEM = {
  title: "England senior women's squad confirmed for World Cup play-offs in December",
  description: "Sarina Wiegman has named 25 players in her squad for England's decisive FIFA Women's World Cup play-off against Ukraine. England will face Ukraine in the first leg at the Pinatar Arena in Murcia, Spain on Tuesday 1 December (5pm GMT), before heading home to Wembley Stadium, connected by EE, on Saturday 5 December (5.30pm GMT) for the second leg, with World Cup qualification on the line.",
  pubDate: "2026-11-17T11:00:00Z",
};
const EW_H = "منتخب إنجلترا للسيدات يواجه أوكرانيا في ملحق كأس العالم";
const EW_B = "يستعد منتخب إنجلترا للسيدات لمواجهة نظيره الأوكراني في الدور الثاني من ملحق التصفيات الأوروبية المؤهلة لكأس العالم 2027 في نوفمبر الجاري، حيث تقام مباراة الذهاب على ملعب بيناتار أرينا في مورسيا، قبل لقاء الإياب على ملعب ويمبلي.";
// F3 fixture (Como 4-1 Man Utd, 21 Oct 2026) + Ipswich 2-2 Villa
// (28 Nov 2026) — linked-path regressions, shapes from
// test-fact-date-2026-11-29.mjs.
const F3_ITEM = {
  title: "Man Utd eye move to sign Como midfielder Nico Paz",
  description: "Manchester United have identified Como midfielder Nico Paz as a serious option to replace Bruno Fernandes if he leaves the club next year. Paz scored twice and provided an assist in Como's 4-1 win over Manchester United on 21 October 2026 in the Champions League.",
  pubDate: "2026-11-27T10:00:00Z",
};
const F3_B = "لفت الأرجنتيني نيكو باز أنظار مانشستر يونايتد بعدما سجل هدفين وصنع آخر في فوز فريقه (4-1) في دوري أبطال أوروبا في نوفمبر الجاري، ليصبح خيارا جديا لخلافة القائد برونو فرنانديز.";
const IPSWICH_H = "تعادل مثير بين إبسويتش وأستون فيلا";
const IPSWICH_B = "سجل اللاعب ديفيس هدفاً قاد به فريق إبسويتش للتعادل بهدفين لمثلهما أمام نادي أستون فيلا في نوفمبر الجاري. وأحرز هدفي أستون فيلا اللاعبان أليسون وجواو غوميز، بينما سجل إيميرسون أحد أهداف إبسويتش.";
const IPSWICH_ITEM = {
  title: "Ipswich Town 2-2 Aston Villa: Davis equalises",
  description: "Ipswich Town 2-2 Aston Villa, Premier League, Portman Road, 28 November 2026. Goals: Alysson 16, Emersonn 18, Joao Gomes 26, Leif Davis 56.",
  pubDate: "2026-11-28T20:00:00Z",
};

// 1. The defect: November draft + December preview source -> fail (was ok:true)
{
  const r = checkEventDate(EW_H, EW_B, EW_ITEM);
  check("1 preview of December tie dated November -> event-date-preview:11vs12", r.ok === false && JSON.stringify(r.bad) === JSON.stringify(["event-date-preview:11vs12"]), JSON.stringify(r));
}
// 2. Writer ladder: same draft -> reason event-date, grade C (re-pick)
{
  const w = checkWriterMeaning(EW_H, EW_B, EW_ITEM);
  check("2 writer-meaning preview -> event-date", w.ok === false && w.reason === "event-date", JSON.stringify(w));
  check("2b grade event-date -> C", gradeSlotDiag({ ok: false, reason: "event-date" }) === "C");
}
// 3. No double-fire: checkFactDate passes the team-naming preview clause
{
  const r = checkFactDate(EW_H, EW_B, EW_ITEM);
  check("3 checkFactDate passes preview clause (no double-fire)", r.ok === true, JSON.stringify(r));
}
// 4. checkBareMonths still passes it (November = pub month) — the new gate is the catcher
{
  const r = checkBareMonths(EW_H, EW_B, EW_ITEM);
  check("4 checkBareMonths still passes preview (new gate catches it)", r.ok === true, JSON.stringify(r));
}
// 5. Same-month preview (November legs) -> pass
{
  const item = { title: "England v Ukraine preview", description: "England will face Ukraine in the first leg at the Pinatar Arena in Murcia, Spain on Tuesday 25 November (5pm GMT), before heading home to Wembley Stadium on Saturday 29 November (5.30pm GMT) for the second leg.", pubDate: "2026-11-17T11:00:00Z" };
  const r = checkEventDate(EW_H, EW_B, item);
  check("5 November-dated preview -> pass", r.ok === true, JSON.stringify(r));
}
// 6. Undated preview -> pass (fail-open: no date to contradict)
{
  const item = { title: "England v Ukraine preview", description: "England will face Ukraine in the World Cup play-off. Sarina Wiegman has named her squad.", pubDate: "2026-11-17T11:00:00Z" };
  const r = checkEventDate(EW_H, EW_B, item);
  check("6 undated preview -> pass (fail-open)", r.ok === true, JSON.stringify(r));
}
// 7. No-team clause + December source -> pass (fail-open: background is checkFactDate's territory)
{
  const b = "جاء ذلك بعد تشخيص إصابة والده بمرض مميت في نوفمبر الجاري.";
  const r = checkEventDate(EW_H, b, { title: "x", description: "England will face Ukraine on 1 December.", pubDate: "2026-11-17T11:00:00Z" });
  check("7 no-team clause + December source -> pass (fail-open)", r.ok === true, JSON.stringify(r));
}
// 8. Result-word link still fails with the OLD code (linked path untouched)
{
  const item = { title: "Ukraine 0-4 England", description: "England beat Ukraine 4-0 in Murcia on 1 December 2026.", pubDate: "2026-12-01T20:00:00Z" };
  const r = checkEventDate(EW_H, EW_B, item);
  check("8 result-word link still fails event-date:11vs12", r.ok === false && JSON.stringify(r.bad) === JSON.stringify(["event-date:11vs12"]), JSON.stringify(r));
}
// 9. F3 linked-path regression: Como 4-1 (21 Oct) dated November -> event-date:11vs10
{
  const r = checkEventDate("نيكو باز يلفت أنظار مانشستر يونايتد", F3_B, F3_ITEM);
  check("9 F3 checkEventDate still fails event-date:11vs10", r.ok === false && JSON.stringify(r.bad) === JSON.stringify(["event-date:11vs10"]), JSON.stringify(r));
}
// 10. Correct November news-event still passes
{
  const r = checkEventDate(IPSWICH_H, IPSWICH_B, IPSWICH_ITEM);
  check("10 correct November news-event -> pass", r.ok === true, JSON.stringify(r));
}
// 11. Source dates legs in November AND December, draft says November -> pass (a date supports the draft month)
{
  const item = { title: "England v Ukraine preview", description: "England will face Ukraine in the first leg at the Pinatar Arena on Tuesday 25 November (5pm GMT), before heading home to Wembley Stadium on Saturday 5 December (5.30pm GMT) for the second leg.", pubDate: "2026-11-17T11:00:00Z" };
  const r = checkEventDate(EW_H, EW_B, item);
  check("11 Nov+Dec legs, November draft -> pass", r.ok === true, JSON.stringify(r));
}
// 12. Arabic day-dated preview source -> fail (same class, Arabic dates)
{
  const item = { title: "إنجلترا تواجه أوكرانيا", description: "تواجه إنجلترا منتخب أوكرانيا في 1 ديسمبر على ملعب بيناتار أرينا، قبل لقاء الإياب في 5 ديسمبر على ملعب ويمبلي.", pubDate: "2026-11-17T11:00:00Z" };
  const r = checkEventDate(EW_H, EW_B, item);
  check("12 Arabic day-dated preview -> event-date-preview:11vs12", r.ok === false && JSON.stringify(r.bad) === JSON.stringify(["event-date-preview:11vs12"]), JSON.stringify(r));
}
// 13. December preview, draft correctly says December -> pass
{
  const b = "يستعد منتخب إنجلترا للسيدات لمواجهة نظيره الأوكراني في الدور الثاني من ملحق التصفيات الأوروبية المؤهلة لكأس العالم 2027 في ديسمبر المقبل، حيث تقام مباراة الذهاب على ملعب بيناتار أرينا في مورسيا، قبل لقاء الإياب على ملعب ويمبلي.";
  const r = checkEventDate(EW_H, b, EW_ITEM);
  check("13 December draft + December preview -> pass", r.ok === true, JSON.stringify(r));
}
// 14. Scoping (v1 regression): a transfer-window sentence naming a draft
// team and a bare month must NOT trip the preview branch — the January
// here dates the window, not a fixture, and the transfer-window gate
// owns the verdict (F2 shape from test-audit-f1-f2-f3-news-2026-11-28.mjs).
{
  const h = "أرسنال يسعى للتعاقد مع نيكو باز";
  const b = "يسعى نادي أرسنال للتعاقد مع لاعب وسط كومو نيكو باز في نوفمبر الجاري، ويخاطر مانشستر يونايتد بفقدان فرصة التعاقد معه إذا لم يتأهل إلى دوري أبطال أوروبا.";
  const item = {
    title: "Arsenal ready to go all out for Nico Paz",
    description: "Arsenal have identified Nico Paz as a priority target for the 2027 summer transfer window. Fabrizio Romano: forget about Nico Paz for the January transfer window, he is going to finish the season at Como for sure.",
    pubDate: "2026-11-27T10:00:00Z",
  };
  const r = checkEventDate(h, b, item);
  check("14 transfer-window January sentence -> no event-date-preview", r.ok === true, JSON.stringify(r));
  const w = checkWriterMeaning(h, b, item);
  check("14b writer-meaning F2 still surfaces transfer-window", w.ok === false && w.reason === "transfer-window", JSON.stringify(w));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
