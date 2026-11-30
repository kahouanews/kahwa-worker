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
