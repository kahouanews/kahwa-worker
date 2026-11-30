  // Current framing: the count belongs to the leading (first-named) team.
  const c = extractScoreClaims("ليفربول يتقدم", "يتقدم ليفربول على كلوب بروج بهدفين سجلهما إيزاك وفيرتز.");
  check("claims: current framing yields teamGoals 2 for the leader",
    c.length === 1 && c[0].framing === "current" && c[0].teamGoals === 2 && c[0].goalsId === "ليفربول", JSON.stringify(c[0]));
}
check("grades: goal-count is Grade C (re-pick, never repair)",
  gradeSlotDiag({ ok: false, reason: "goal-count" }) === "C");

// ---------- (4) ERROR 1: the gate, stubbed FotMob ----------
installStub();
{
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const before = fetchCalls;
  const r = await checkLiveMatchFacts(env, ISAK_H, ISAK_B, DUMMY_ITEM, POST_TIME, {});
  check("gate: verbatim Isak post, FT 0-3 -> REJECT goal-count",
    r.ok === false && r.reason === "goal-count", JSON.stringify(r));
  check("budget: goal-count check costs 2 bundle fetches, 0 details", fetchCalls - before === 2, `calls=${fetchCalls - before}`);
}
{
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, ISAK_H, ISAK_B_FIXED, DUMMY_ITEM, POST_TIME, {});
  check("gate: corrected 3-goal variant, FT 0-3 -> PASS", r.ok === true, JSON.stringify(r));
}
{
  // Repair branch preservation: the repair branch calls the SAME
  // checkLiveMatchFacts on the repaired text, and the repair prompt
  // preserves numbers literally — a repaired draft identical to the
  // live post must still be rejected (Grade C means no repair is
  // attempted at all, but the gate itself must hold if one runs).
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, ISAK_H, ISAK_B, DUMMY_ITEM, POST_TIME, {});
  check("gate: repair-branch re-check rejects the same draft (goal-count)",
    r.ok === false && r.reason === "goal-count", JSON.stringify(r));
}
{
  // Current framing at 80' (live 0-2): "يتقدم … بهدفين" is TRUE then.
  stubCfg = { bundle: bundleLive20, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "ليفربول يتقدم", "يتقدم ليفربول على كلوب بروج بهدفين سجلهما إيزاك وفيرتز.", DUMMY_ITEM, Date.parse("2026-11-25T21:20:00Z"), {});
  check("gate: current claim بهدفين, live 0-2 at 80' -> PASS", r.ok === true, JSON.stringify(r));
}
{
  // Same current claim one minute later (live 0-3 after Isak 82'):
  // now FALSE — the third goal has happened.
  stubCfg = { bundle: bundleLive30, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "ليفربول يتقدم", "يتقدم ليفربول على كلوب بروج بهدفين سجلهما إيزاك وفيرتز.", DUMMY_ITEM, Date.parse("2026-11-25T21:23:00Z"), {});
  check("gate: current claim بهدفين, live 0-3 at 83' -> REJECT goal-count",
    r.ok === false && r.reason === "goal-count", JSON.stringify(r));
}
{
  // Loser-first wording with the WRONG count: "خسر بروج … بهدفين"
  // claims Liverpool scored 2; real total is 3.
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "خسارة بروج", "خسر كلوب بروج أمام ليفربول بهدفين سجلهما ألكسندر إيزاك وفلوريان فيرتز.", DUMMY_ITEM, POST_TIME, {});
  check("gate: خسر wording, claimed 2 vs FT 3 -> REJECT goal-count",
    r.ok === false && r.reason === "goal-count", JSON.stringify(r));
}
{
  // FotMob dead: FAIL-CLOSED since the radical freshness fix
  // (2026-11-26, audit B H5) — see test-live-score-gates-2026-11-25.mjs.
  stubCfg = { bundle: null, bundleY: null, details: {}, fail: true };
  const env = {};
  const r = await checkLiveMatchFacts(env, ISAK_H, ISAK_B, DUMMY_ITEM, POST_TIME, {});
  check("gate: fetch failure -> FAIL CLOSED (live-unverifiable)", r.ok === false && r.reason === "live-unverifiable", JSON.stringify(r));
}
restoreFetch();

// ---------- (5) ERROR 2: script purity allowlist ----------
check("E2 foreignScriptLetters finds گ (U+06AF) in the live name",
  (() => { const f = foreignScriptLetters(GABRIEL_BAD); return f.length === 1 && f[0].codePointAt(0) === 0x06AF; })(),
  "got: " + JSON.stringify(foreignScriptLetters(GABRIEL_BAD)));
for (const [name, ch] of [["چ U+0686", CHEH], ["پ U+067E", PEH], ["ژ U+0698", ZHEH], ["ڤ U+06A4", VEH], ["ۆ U+06C6", OE], ["ں U+06BA", NOON_GHUNNA], ["ی U+06CC", FARSI_YEH], ["ک U+06A9", FARSI_KEHEH]]) {
  check(`E2 foreignScriptLetters rejects ${name}`, foreignScriptLetters("اسم" + ch + "لاعب").length === 1,
    "got: " + JSON.stringify(foreignScriptLetters("اسم" + ch + "لاعب")));
}
check("E2 checkScriptPurity fails the live گ name, naming U+06AF",
  (() => { const s = checkScriptPurity(GABRIEL_BAD, ""); return !s.ok && s.bad.includes("script:U+06AF"); })(),
  JSON.stringify(checkScriptPurity(GABRIEL_BAD, "")));
check("E2 checkScriptPurity fails لۆتارو (ۆ U+06C6)",
  checkScriptPurity("لۆتارو مارتينيز", "").ok === false);
check("E2 clean Arabic still passes (غابرييل جيسوس)",
  foreignScriptLetters(GABRIEL_GOOD).length === 0 && checkScriptPurity(GABRIEL_GOOD, "سجل هدفين في مرمى بروج").ok === true);
check("E2 Latin tokens still pass (FIFA / UEFA / L'Équipe)",
  foreignScriptLetters("FIFA UEFA L'Équipe").length === 0);
check("E2 tashkeel still passes", foreignScriptLetters("مُحَمَّد صَلَّى").length === 0);
check("E2 alef wasla ٱ still passes", foreignScriptLetters("ٱلله").length === 0);
check("E2 old Telugu case still fails (no regression on PR #73)",
  (() => { const g = "موتس" + "\u0C2A\u0C47"; return foreignScriptLetters(g).length === 2; })());
check("E2 Cyrillic still fails", foreignScriptLetters("\u041C").length === 1);
check("E2 diagnoseSlotLlm fails a گ draft with reason script-purity",
  (() => { const d = diagnoseSlotLlm("جيسوس يقود برشلونة للفوز\n\nسجل " + GABRIEL_BAD + " هدف الفوز في مرمى صباح ضمن منافسات دوري أبطال أوروبا."); return !d.ok && d.reason === "script-purity"; })());
check("E2 gradeSlotDiag maps script-purity to C (re-pick, never repair)",
  gradeSlotDiag({ ok: false, reason: "script-purity" }) === "C");
check("E2 checkBreakingText fails a گ breaking body with script-purity",
  (() => { const b = checkBreakingText("سجل " + GABRIEL_BAD + " هدف الفوز في مرمى صباح ضمن منافسات دوري أبطال أوروبا.", DUMMY_ITEM); return !b.ok && b.reason === "script-purity"; })());
{
  // Slot path coverage: canonicalizeArNames touches names (team
  // near-misses + AR_NAME_FIXES) and runs AFTER diagnoseSlotLlm in
  // the ladder — it must neither clean a گ name (it has no rule for
  // player names) nor hide it: the purity gate still catches the
  // canonicalized text downstream.
  const c = canonicalizeArNames("سجل " + GABRIEL_BAD + " هدف الفوز.");
  check("E2 canonicalizeArNames leaves the گ name untouched (no player-name rule)",
    c.text.includes(GAF), JSON.stringify(c));
  check("E2 purity gate still catches the canonicalized گ text",
    checkScriptPurity("", c.text).ok === false);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
