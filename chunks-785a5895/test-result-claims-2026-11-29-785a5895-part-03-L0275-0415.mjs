  check("GPT6.2-3 wrong score 2-0 (real 3-0)", s.ok === false && s.reason === "result_score_mismatch", JSON.stringify(s));
  const m = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في نوفمبر الجاري.");
  check("T3/GPT6.2-4 right result, wrong month", m.ok === false && m.reason === "result_month_mismatch", JSON.stringify(m));
}

// ---------- 15. incomplete form window (GPT-6.2 6) ----------
{
  resetCfg();
  const r = await gate("أزمات مانشستر سيتي", "حقق مانشستر سيتي خمسة انتصارات في آخر 20 مباراة.");
  check("GPT6.2-6 window 20 > 16 FT matches -> result_unresolved", r.ok === false && r.reason === "result_unresolved", JSON.stringify(r));
}

// ---------- 16. postponed / live fixture (GPT-6.2 7) ----------
{
  resetCfg();
  stubCfg.schedules["eng.1:382"] = [ev(9990005, "2026-11-27T15:00Z", "Liverpool", 364, null, "Manchester City", 382, null, "STATUS_SCHEDULED")];
  installStub();
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في نوفمبر الجاري.");
  check("GPT6.2-7 scheduled (not FT) fixture -> result_unresolved", r.ok === false && r.reason === "result_unresolved", JSON.stringify(r));
}

// ---------- 17. ESPN/FotMob disagreement (GPT-6.2 9) ----------
{
  resetCfg();
  stubCfg.fotmob = { "20261011": FM_LIV_CITY_WRONG };
  installStub();
  const before = fetchCalls;
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("GPT6.2-9 ESPN primary wins over conflicting FotMob", r.ok === true && r.source === "espn", JSON.stringify(r));
  check("GPT6.2-9 FotMob never fetched when ESPN resolves", !fetchedUrls.slice(before).some((u) => u.includes("fotmob.com")), fetchedUrls.slice(before).join(","));
}

// ---------- 18. empty / partial response (GPT-6.2 10) ----------
{
  resetCfg();
  stubCfg.espn = "empty"; installStub();
  const e = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("GPT6.2-10 empty schedule payload -> result_nodata", e.ok === false && e.reason === "result_nodata", JSON.stringify(e));
  resetCfg();
  stubCfg.schedules["eng.1:382"] = CITY_PL.map((e) => e.id === "401879264" ? ev(9990006, "2026-10-11T15:30Z", "Liverpool", 364, null, "Manchester City", 382, null) : e);
  installStub();
  const p = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("GPT6.2-10 partial event (no scores) -> result_unresolved", p.ok === false && p.reason === "result_unresolved", JSON.stringify(p));
}

// ---------- 19. opponent not in last 90 days (T6) ----------
{
  resetCfg();
  const r = await gate("", "فاز مانشستر سيتي على بورنموث بهدفين لهدف في أغسطس.");
  check("T6 Bournemouth 23 Aug is 96 days out -> result_unresolved", r.ok === false && r.reason === "result_unresolved", JSON.stringify(r));
}

// ---------- 20. Opus-2 (a) unparsed number ----------
{
  resetCfg();
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف وربع.");
  check("(a) unparseable number -> unparsed_result_claim", r.ok === false && r.reason === "unparsed_result_claim", JSON.stringify(r));
}

// ---------- 21. Opus-2 (b) penalties + extra time ----------
// SYNTHETIC shootout fixture: City 1-1 Real Madrid (UCL), 28 Oct 2026.
{
  resetCfg();
  stubCfg.schedules["uefa.champions:382"] = [...CITY_UCL, ev(9990007, "2026-10-28T20:00Z", "Manchester City", 382, 1, "Real Madrid", 86, 1)];
  installStub();
  const a = await gate("", "فاز مانشستر سيتي على ريال مدريد بركلات الترجيح 4-2 بعد تعادل بهدف لمثله.");
  check("(b) shootout win on a 1-1 FT passes (tally unverified)", a.ok === true && a.shootout_tally_unverified === true, JSON.stringify(a));
  const b = await gate("", "فاز مانشستر سيتي على ليفربول بركلات الترجيح 4-2.");
  check("(b) shootout claim on a 3-0 FT fails (no pens happened)", b.ok === false && b.reason === "result_score_mismatch", JSON.stringify(b));
  const c = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد بعد التمديد.");
  check("(b) extra-time 3-0 passes (ET score is the FT score)", c.ok === true, JSON.stringify(c));
  const d = await gate("", "فاز مانشستر سيتي على ليفربول بهدفين دون رد بعد التمديد.");
  check("(b) extra-time 2-0 fails", d.ok === false && d.reason === "result_score_mismatch", JSON.stringify(d));
}

// ---------- 22. Opus-2 (c) subject-team-second ----------
{
  resetCfg();
  const a = await gate("", "خسر ليفربول أمام مانشستر سيتي بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("(c) loser-first phrasing resolves the winner", a.ok === true, JSON.stringify(a));
  const b = await gate("", "خسر مانشستر سيتي أمام ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("(c) inverted loser-first fails result_inverted", b.ok === false && b.reason === "result_inverted", JSON.stringify(b));
}

// ---------- 23. Opus-2 (d) without a win in N ----------
{
  resetCfg();
  const a = await gate("أزمات مانشستر سيتي", "لم يحقق مانشستر سيتي أي فوز في آخر ثلاث مباريات.");
  check("(d) no win in 3 (true: D,L,L) passes", a.ok === true, JSON.stringify(a));
  const b = await gate("أزمات مانشستر سيتي", "لم يحقق مانشستر سيتي أي فوز في آخر سبع مباريات.");
  check("(d) no win in 7 (false: 3 wins) fails", b.ok === false && b.reason === "form_count_mismatch", JSON.stringify(b));
}

// ---------- 24. Opus-2 (e) unknown team alias ----------
{
  resetCfg();
  const r = await gate("ليفربول يفوز 3-0", "قدم الفريق أداء رائعا في المباراة.");
  check("(e) one-team digit claim, opponent unidentifiable -> result_unresolved", r.ok === false && r.reason === "result_unresolved", JSON.stringify(r));
}

// ---------- 25. bare goal-count claims (teamGoals) ----------
{
  resetCfg();
  const a = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف سجلها هالاند ومرموش ودوكو.");
  check("teamGoals 3 for City (real 3) passes", a.ok === true, JSON.stringify(a));
  const b = await gate("", "فاز مانشستر سيتي على ليفربول بهدفين سجلهما هالاند ومرموش.");
  check("teamGoals 2 for City (real 3) fails", b.ok === false && b.reason === "result_score_mismatch", JSON.stringify(b));
}

// ---------- 26. extractors, direct ----------
{
  const f = extractFormClaims(CITY_H, CITY_B);
  check("extractFormClaims ManCity caption: wins=1/7", f.length === 1 && f[0].outcome === "wins" && f[0].count === 1 && f[0].window === 7, JSON.stringify(f));
  const m = extractManagerClaims(CITY_H, CITY_B);
  check("extractManagerClaims ManCity caption: Maresca+City", m.length === 1 && m[0].manager === "إنزو ماريسكا" && m[0].teamId === "مانشستر سيتي", JSON.stringify(m));
}

// ---------- 27. v2 structured facts (TQ1) ----------
// Score facts are the subject-perspective fixture: City were AWAY
// at Liverpool, 11 Oct 2026, won 3-0, ESPN event 401879264.
// Form facts ride on the SAME array espnFormOf counted
// (allComp || leagueOnly): last 7 before PUB across PL+UCL are
// Napoli D, Fulham D, Forest L, Leipzig W, Brighton L, Villa L,
// Ipswich W -> 2W/2D/3L, sequence "DDLWLLW", as_of 2026-11-24.
{
  resetCfg();
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بهدفين دون رد في أكتوبر الماضي.");
  check("v2 score mismatch carries facts", r.ok === false && r.reason === "result_score_mismatch" && r.facts && r.facts.kind === "score", JSON.stringify(r));
  check("v2 score facts values", r.facts && r.facts.team === "مانشستر سيتي" && r.facts.opponent === "ليفربول" && r.facts.fixture_date === "2026-10-11" && r.facts.venue === "away" && r.facts.score_for === 3 && r.facts.score_against === 0 && r.facts.winner === "مانشستر سيتي" && r.facts.source === "espn" && r.facts.source_event_id === "401879264" && typeof r.facts.claimed_raw === "string" && r.facts.claimed_raw.length > 0, JSON.stringify(r.facts));
  check("v2 score mismatch is retry-eligible", resultRetryEligible(r) === true, JSON.stringify(r));
  const block = resultFactsBlock(r.facts);
  check("v2 score facts block text", typeof block === "string" && block.includes("فاز مانشستر سيتي على ليفربول بنتيجة 3-0") && block.includes("11 أكتوبر 2026") && block.includes("استخدم هذه الحقائق لتصحيح الخبر"), block);
}
{
  resetCfg();
  // Form-only draft: the full CITY_B caption also carries an inverted
  // score clause, which the gate rejects (with score facts) before it
  // ever reaches the form loop.
  const r = await gate(CITY_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات.");
  check("v2 form mismatch carries facts", r.ok === false && r.reason === "form_count_mismatch" && r.facts && r.facts.kind === "form", JSON.stringify(r));
  check("v2 form facts values", r.facts && r.facts.team === "مانشستر سيتي" && r.facts.window === 7 && r.facts.wins === 2 && r.facts.draws === 2 && r.facts.losses === 3 && r.facts.sequence === "DDLWLLW" && r.facts.as_of === "2026-11-24" && r.facts.source === "espn", JSON.stringify(r.facts));