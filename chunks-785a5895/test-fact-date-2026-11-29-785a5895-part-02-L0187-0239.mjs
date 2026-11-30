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
