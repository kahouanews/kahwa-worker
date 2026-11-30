  const r = await checkLiveMatchFacts(env, "ليفربول يفوز على أرسنال", "فاز ليفربول على أرسنال بهدفين نظيفين.", DUMMY_ITEM, POST_TIME, {});
  check("fetch failure: fails open (post as-is)", r.ok === true, JSON.stringify(r));
}
stubCfg.fail = false;
restoreFetch();

// ---------- (4) breaking pure check: no FotMob, same rule ----------
check("breaking pure: Lille caption FAILS (no score)", checkResultHasScore("", LILLE_H + " " + LILLE_B).ok === false);
check("breaking pure: scored result PASSES", checkResultHasScore("", "فاز ليفربول على أرسنال بهدفين نظيفين.").ok === true);
check("breaking pure: preview PASSES", checkResultHasScore("", "ليل يستضيف بايرن ميونخ في دوري أبطال أوروبا.").ok === true);
check("breaking pure: draw without score FAILS", checkResultHasScore("", "تعادل ليفربول مع أرسنال في الدوري الإنجليزي.").ok === false);

// ---------- (5) appointment recency: the Ahly draft fails, a real announcement passes ----------
{
  const r = checkBreakingText(AHLY_B, AHLY_ITEM);
  check("Ahly: breaking text FAILS appointment-unverified", r.ok === false && r.reason === "appointment-unverified", JSON.stringify(r));
  const r2 = checkWriterMeaning("", AHLY_B, AHLY_ITEM);
  check("Ahly: ladder meaning gate FAILS appointment-unverified", r2.ok === false && r2.reason === "appointment-unverified", JSON.stringify(r2));
}
{
  const body = "أعلن النادي الأهلي تعيين الحسين عموتة مدربًا جديدًا للفريق الأول لكرة القدم.";
  const item = { title: "الأهلي يعلن تعيين الحسين عموتة مدربًا للفريق الأول", description: "", pubDate: "2026-10-06T10:00:00Z" };
  check("genuine announcement PASSES (source says يعلن/تعيين)", checkBreakingText(body, item).ok === true, JSON.stringify(checkBreakingText(body, item)));
  check("appointment fn: genuine passes", checkAppointmentRecency("", body, item).ok === true);
  check("appointment fn: Ahly staff page fails", checkAppointmentRecency("", AHLY_B, AHLY_ITEM).ok === false);
}
{
  // A match story is not an appointment story: no trigger, no false fail.
  const r = checkWriterMeaning("ليفربول يفوز على أرسنال", "فاز ليفربول على أرسنال بهدفين نظيفين.", DUMMY_ITEM);
  check("match story: appointment gate does not trigger", r.ok === true, JSON.stringify(r));
}

// ---------- (7) the map defects: losc drop + Bayern override, exact matches kept ----------
// "losc lille" keys to "lille" (losc in FM_NM_DROP); Bayern is forced
// to FotMob's "bayern munich"; longest-wins stays so the EXACT
// "tottenham hotspur women" is not demoted to prefix-only "tottenham
// women" (that broke the Vinberg + team-brace e2e tests: the same
// match in two day bundles goes ambiguous on a prefix match).
check("map: losc lille keys to lille", fmTeamKey(arToLatinTeamMap().get("ليل")).k === "lille", arToLatinTeamMap().get("ليل"));
check("map: bayern -> bayern munich (FotMob spelling)", arToLatinTeamMap().get("بايرن ميونخ") === "bayern munich", arToLatinTeamMap().get("بايرن ميونخ"));
check("map: tottenham hotspur women kept (exact)", arToLatinTeamMap().get("توتنهام للسيدات|w") === "tottenham hotspur women", arToLatinTeamMap().get("توتنهام للسيدات|w"));
check("map: manchester city kept", arToLatinTeamMap().get("مانشستر سيتي") === "manchester city", arToLatinTeamMap().get("مانشستر سيتي"));
{
  // The exact women's latins find the women's match (9001), not the
  // men's same-day decoy (9002), even with the same bundle on both days.
  const bundleSpurs = { leagues: [{ matches: [
    { id: 9001, home: { name: "Tottenham Hotspur Women" }, away: { name: "Everton Women" } },
    { id: 9002, home: { name: "Tottenham Hotspur" }, away: { name: "Everton" } },
  ] }] };
  installStub();
  setBundles(bundleSpurs, bundleSpurs);
  const latins = ["توتنهام للسيدات|w", "ايفرتون للسيدات|w"].map((id) => arToLatinTeamMap().get(id));
  const r = await fmFindMatch(env, latins[0], latins[1], ["20261126", "20261125"]);
  check("map: women's latins find the women's match (9001)", r.mid === 9001, JSON.stringify(r));
  restoreFetch();
}

// ---------- (6) new reasons are Grade C (re-pick, never repair) ----------
check("grade: result-no-score -> C", gradeSlotDiag({ ok: false, reason: "result-no-score" }) === "C");
check("grade: result-stale-event -> C", gradeSlotDiag({ ok: false, reason: "result-stale-event" }) === "C");
check("grade: appointment-unverified -> C", gradeSlotDiag({ ok: false, reason: "appointment-unverified" }) === "C");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
