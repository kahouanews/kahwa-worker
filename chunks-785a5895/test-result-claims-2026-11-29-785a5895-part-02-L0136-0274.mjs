  check("T1c direction+month fixed, form wrong -> form_count_mismatch", r3.ok === false && r3.reason === "form_count_mismatch", JSON.stringify(r3));
  const r4 = await gate(CITY_H, "حقق فريق مانشستر سيتي ثلاثة انتصارات في آخر سبع مباريات، وفاز بثلاثة أهداف دون رد على ليفربول في أكتوبر الماضي.");
  check("T2 fully corrected caption passes", r4.ok === true && r4.checked === true, JSON.stringify(r4));
}

// ---------- 2. correct claims pass (Opus 2, GPT-6.2 1, T2) ----------
{
  resetCfg();
  const r = await gate("فوز مانشستر سيتي على ليفربول", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر.");
  check("Opus2 correct claim (unmarked month) passes", r.ok === true, JSON.stringify(r));
  const r2 = await gate("فوز مانشستر سيتي على ليفربول", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("Opus2 correct claim (marked month) passes", r2.ok === true, JSON.stringify(r2));
}

// ---------- 3. digit order / home-first (Opus 3, T5) ----------
{
  resetCfg();
  const a = await gate("", "خسر ليفربول أمام مانشستر سيتي بنتيجة 0-3.");
  check("Opus3/T5 home-first digits pass (loser-first 0-3)", a.ok === true, JSON.stringify(a));
  const b = await gate("", "فاز مانشستر سيتي على ليفربول بنتيجة 3-0.");
  check("Opus3 winner-first digits pass (3-0)", b.ok === true, JSON.stringify(b));
  const c = await gate("", "خسر مانشستر سيتي أمام ليفربول بنتيجة 3-0.");
  check("Opus3 inverted digit order fails result_inverted", c.ok === false && c.reason === "result_inverted", JSON.stringify(c));
}

// ---------- 4. Arabic digits + worded scores (Opus 4, T4) ----------
{
  resetCfg();
  const a = await gate("", "فاز مانشستر سيتي على ليفربول ٣-٠.");
  check("Opus4 Arabic-Indic digits ٣-٠ pass", a.ok === true, JSON.stringify(a));
  const b = await gate("", "فاز مانشستر سيتي على ليفربول بهدفين لهدف.");
  check("Opus4 worded 2-1 fails (real 3-0) result_score_mismatch", b.ok === false && b.reason === "result_score_mismatch", JSON.stringify(b));
}

// ---------- 5. draw claims (Opus 5, T9) ----------
{
  resetCfg();
  const a = await gate("تعادل مثير بين سيتي وفولهام", "تعادل مانشستر سيتي مع فولهام بهدف لمثله في نوفمبر الجاري.");
  check("T9 draw 1-1 vs Fulham (21 Nov) passes", a.ok === true, JSON.stringify(a));
  const b = await gate("", "تعادل مانشستر سيتي مع ليفربول بهدف لمثله.");
  check("Opus5 wrong draw fails result_score_mismatch", b.ok === false && b.reason === "result_score_mismatch", JSON.stringify(b));
}

// ---------- 6. two fixtures vs same opponent (Opus 6) ----------
// SYNTHETIC second fixture: a cup tie, Liverpool 1-1 City, 25 Nov
// 2026 — the gate must match the month to the fixture whose SCORE
// matched, not blindly to the newest.
{
  resetCfg();
  stubCfg.schedules["uefa.champions:382"] = [...CITY_UCL, ev(9990003, "2026-11-25T20:00Z", "Liverpool", 364, 1, "Manchester City", 382, 1)];
  installStub();
  const a = await gate("", "تعادل مانشستر سيتي مع ليفربول بهدف لمثله في نوفمبر الجاري.");
  check("Opus6 draw 1-1 matches the NOV fixture (not Oct 0-3)", a.ok === true, JSON.stringify(a));
  const b = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في نوفمبر الجاري.");
  check("Opus6 3-0 claim with NOV month fails (3-0 was OCT)", b.ok === false && b.reason === "result_month_mismatch", JSON.stringify(b));
}

// ---------- 7. fixtures after pubTs ignored (Opus 7) ----------
{
  resetCfg();
  stubCfg.schedules["eng.1:382"] = [...CITY_PL, ev(9990004, "2026-12-15T20:00Z", "Liverpool", 364, 2, "Manchester City", 382, 1)];
  installStub();
  const a = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("Opus7 future fixture ignored, Oct 3-0 verified", a.ok === true, JSON.stringify(a));
}

// ---------- 8. form windows, either/or (Opus 8, T10, GPT-6.2 5) ----------
// League-only last 7 = 3W/1D/3L; all-comp last 7 = 2W/2D/3L.
// League-only last 5 = 1W/1D/3L; all-comp last 5 = 1W/2D/2L.
// League-only last 10 = 6W/1D/3L; all-comp last 10 = 4W/2D/4L.
{
  resetCfg();
  const form = async (body) => gate("أزمات مانشستر سيتي", body);
  check("T10 2 wins/7 passes via all-comp", (await form("حقق مانشستر سيتي فوزين في آخر سبع مباريات.")).ok === true);
  check("T10 3 wins/7 passes via league", (await form("حقق مانشستر سيتي ثلاثة انتصارات في آخر سبع مباريات.")).ok === true);
  check("T10 2 draws/5 passes via all-comp", (await form("تعادل مانشستر سيتي مرتين في آخر خمس مباريات.")).ok === true);
  check("T10 4 wins/10 passes via all-comp", (await form("حقق مانشستر سيتي أربعة انتصارات في آخر عشر مباريات.")).ok === true);
  check("T10 6 wins/10 passes via league", (await form("حقق مانشستر سيتي ستة انتصارات في آخر عشر مباريات.")).ok === true);
  const bad5 = await form("حقق مانشستر سيتي خمسة انتصارات في آخر عشر مباريات.");
  check("T10 5 wins/10 fails both windows", bad5.ok === false && bad5.reason === "form_count_mismatch", JSON.stringify(bad5));
  const badD = await form("تعادل مانشستر سيتي ثلاث مرات في آخر خمس مباريات.");
  check("GPT6.2-5 3 draws/5 fails both windows", badD.ok === false && badD.reason === "form_count_mismatch", JSON.stringify(badD));
}

// ---------- 9. ESPN down, FotMob up (Opus 9) ----------
{
  resetCfg();
  stubCfg.failEspn = true;
  stubCfg.fotmob = { "20261010": { leagues: [] }, "20261011": FM_LIV_CITY, "20261012": { leagues: [] } };
  installStub();
  const a = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في 11 أكتوبر.");
  check("Opus9 ESPN down, FotMob verifies 3-0", a.ok === true && a.source === "fotmob", JSON.stringify(a));
  const b = await gate(CITY_H, "تلقى مانشستر سيتي هزيمة بثلاثة أهداف دون رد أمام ليفربول في 11 أكتوبر.");
  check("Opus9 ESPN down, FotMob catches the inversion", b.ok === false && b.reason === "result_inverted" && b.source === undefined, JSON.stringify(b));
}

// ---------- 10. both down (Opus 10, GPT-6.2 11, T7) ----------
{
  resetCfg();
  stubCfg.failAll = true; installStub();
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي.");
  check("T7/Opus10 both down -> result_nodata (drop-and-advance)", r.ok === false && r.reason === "result_nodata", JSON.stringify(r));
}

// ---------- 11. team not found -> clause stripped (Opus 11) ----------
{
  resetCfg();
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أكتوبر الماضي، وفاز مانشستر سيتي على ريال مدريد بهدفين دون رد.");
  check("Opus11 unresolvable clause -> result_unresolved", r.ok === false && r.reason === "result_unresolved", JSON.stringify(r));
  check("Opus11 stripped body keeps only the good clause", !!r.stripped && r.stripped.body.includes("ليفربول") && !r.stripped.body.includes("ريال مدريد"), JSON.stringify(r.stripped));
  const r2 = await gate("", r.stripped.body);
  check("Opus11 stripped text passes the gate", r2.ok === true, JSON.stringify(r2));
}

// ---------- 12. manager (Opus 12, R5) ----------
{
  resetCfg();
  const bad = await gate("أزمات ليفربول مع إنزو ماريسكا", "يواجه الفريق تحديات كبيرة هذا الموسم.");
  check("Opus12 Maresca+Liverpool -> manager_unverified", bad.ok === false && bad.reason === "manager_unverified", JSON.stringify(bad));
  check("Opus12 name stripped from headline", !!bad.stripped && bad.stripped.headline === "أزمات ليفربول", JSON.stringify(bad.stripped));
  const good = await gate("أزمات مانشستر سيتي مع إنزو ماريسكا", "يواجه الفريق تحديات كبيرة هذا الموسم.");
  check("R5 Maresca+City verified (Jenny live 29 Jun 2026)", good.ok === true && good.checked === true, JSON.stringify(good));
  const unknown = await gate("أزمات ليفربول مع المدرب الجديد", "يواجه الفريق تحديات كبيرة هذا الموسم.");
  check("R5 unknown manager out of scope (pass)", unknown.ok === true, JSON.stringify(unknown));
}

// ---------- 13. N1 + claim-free prose (Opus 13/14, T8, GPT-6.2 12) ----------
{
  resetCfg();
  const n1 = await gate(N1_H, N1_B);
  check("Opus13 N1 diagnosis caption passes the gate untouched", n1.ok === true && n1.checked === false, JSON.stringify(n1));
  const free = await gate("اجتماع طارئ في الاتحاد الأوروبي", "يناقش الاتحاد الأوروبي اليوم ملف الهجرة في اجتماع طارئ في بروكسل.");
  check("T8/Opus14 claim-free prose -> no_claims", free.ok === true && free.checked === false && free.source === "no-claims", JSON.stringify(free));
}

// ---------- 14. wrong score / wrong month (GPT-6.2 3/4, T3) ----------
{
  resetCfg();
  const s = await gate("", "فاز مانشستر سيتي على ليفربول بهدفين دون رد.");