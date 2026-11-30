check("1h Flashscore ratings show Mbappé 9.7 (not 9.5)",
  (() => { const r = extractSourceRatings(FLASH_SRC.title + " " + FLASH_SRC.description); return r.get("kylian mbappe")?.rating === 9.7; })());
check("1i Draft XI parser finds all 11 players in the F5 draft",
  (() => { const d = extractDraftXiPlayers(F5_H, F5_B_NORATE, flashXi.names); return d && d.length === 11; })(),
  "got=" + JSON.stringify(extractDraftXiPlayers(F5_H, F5_B_NORATE, flashXi.names)));
check("1j Draft XI parser returns null for a prose draft (fail-open)",
  extractDraftXiPlayers("ثلاثة لاعبين من ريال مدريد وبرشلونة في التشكيلة المثالية", "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام.") === null);

// ---------- (2) The blended F5 draft ----------
check("2a F5 as-published + Flashscore source refused (award-unlabelled — the E5 label guard)",
  (() => { const r = checkAwardNames(F5_H, F5_B, FLASH_SRC); return !r.ok && r.reason === "award-unlabelled"; })(),
  "got=" + JSON.stringify(checkAwardNames(F5_H, F5_B, FLASH_SRC)));
check("2b F5 blended XI labelled 'فلاش سكور' + Flashscore source refused (award-xi-mismatch — the F5 hole: the label is right, the XI is a blend)",
  (() => { const r = checkAwardNames(F5_H_FLASH, F5_B, FLASH_SRC); return !r.ok && r.reason === "award-xi-mismatch"; })(),
  "got=" + JSON.stringify(checkAwardNames(F5_H_FLASH, F5_B, FLASH_SRC)));
check("2c F5 blended XI labelled 'اليويفا الرسمية' + UEFA source refused (award-xi-mismatch)",
  (() => { const r = checkAwardNames(F5_H_UEFA, F5_B, UEFA_SRC); return !r.ok && r.reason === "award-xi-mismatch"; })(),
  "got=" + JSON.stringify(checkAwardNames(F5_H_UEFA, F5_B, UEFA_SRC)));
check("2d F5 blended XI labelled 'سوفا سكور' + Sofascore source refused (award-xi-mismatch)",
  (() => { const r = checkAwardNames(F5_H_SOFA, F5_B, SOFASCORE_SRC); return !r.ok && r.reason === "award-xi-mismatch"; })(),
  "got=" + JSON.stringify(checkAwardNames(F5_H_SOFA, F5_B, SOFASCORE_SRC)));
check("2e F5 relabelled, no top-rated line + roundup source PASSES (fail-open: source XI unparseable)",
  checkAwardNames(F5_H_OFFICIAL, F5_B_NORATE, ROUNDUP_SRC).ok === true,
  "got=" + JSON.stringify(checkAwardNames(F5_H_OFFICIAL, F5_B_NORATE, ROUNDUP_SRC)));
check("2f checkWriterMeaning surfaces award-xi-mismatch and gradeSlotDiag maps it to C (re-pick)",
  (() => {
    const wm = checkWriterMeaning(F5_H_FLASH, F5_B, FLASH_SRC);
    return !wm.ok && wm.reason === "award-xi-mismatch" && gradeSlotDiag({ ok: false, reason: "award-xi-mismatch" }) === "C";
  })(),
  "got=" + JSON.stringify(checkWriterMeaning(F5_H_FLASH, F5_B, FLASH_SRC)));
check("2g F5 blended XI labelled 'الرسمية' + Flashscore source refused (award-list-mix — an official label on a ratings source)",
  (() => { const r = checkAwardNames(F5_H_OFFICIAL, F5_B, FLASH_SRC); return !r.ok && r.reason === "award-list-mix"; })(),
  "got=" + JSON.stringify(checkAwardNames(F5_H_OFFICIAL, F5_B, FLASH_SRC)));
check("2h Marker fragility closed: 'التشكيلة الرسمية للأسبوع' IS an award draft (hasXiMarker)",
  hasXiMarker("التشكيلة الرسمية للأسبوع في دوري أبطال أوروبا") === true
  && hasXiMarker("تشكيلة الأسبوع في دوري أبطال أوروبا") === true
  && hasXiMarker("فاز ريال مدريد على أيندهوفن في دوري أبطال أوروبا") === false);

// ---------- (3) Exact XIs ----------
check("3a Exact Flashscore XI + Flashscore label + 9.7 top-rated passes",
  checkAwardNames(FLASH_H, FLASH_B_RATE97, FLASH_SRC).ok === true,
  "got=" + JSON.stringify(checkAwardNames(FLASH_H, FLASH_B_RATE97, FLASH_SRC)));
check("3b Exact UEFA XI labelled as UEFA official passes",
  checkAwardNames(UEFA_H, UEFA_B, UEFA_SRC).ok === true,
  "got=" + JSON.stringify(checkAwardNames(UEFA_H, UEFA_B, UEFA_SRC)));
check("3c Exact UEFA XI labelled 'حسب التقييمات' refused (award-unlabelled — an expert XI is not a ratings XI)",
  (() => { const r = checkAwardNames(F5_H, UEFA_B, UEFA_SRC); return !r.ok && r.reason === "award-unlabelled"; })(),
  "got=" + JSON.stringify(checkAwardNames(F5_H, UEFA_B, UEFA_SRC)));
const FLASH_NO_BELLINGHAM = FLASH_B.replace("جود بيلينغهام (ريال مدريد)، ", "أردا غولر (ريال مدريد)، ");
check("3d Flashscore XI with Bellingham swapped for Güler refused (award-xi-mismatch — Bellingham omission)",
  (() => { const r = checkAwardNames(FLASH_H, FLASH_NO_BELLINGHAM, FLASH_SRC); return !r.ok && r.reason === "award-xi-mismatch"; })(),
  "got=" + JSON.stringify(checkAwardNames(FLASH_H, FLASH_NO_BELLINGHAM, FLASH_SRC)));
const FLASH_HERMOSO = FLASH_B.replace("أنطونيو نوسا (لايبزيغ)", "ماريو هيرموسو (روما)");
check("3e Flashscore XI with Hermoso in place of Nusa refused (award-xi-mismatch — Hermoso is no ratings pick)",
  (() => { const r = checkAwardNames(FLASH_H, FLASH_HERMOSO, FLASH_SRC); return !r.ok && r.reason === "award-xi-mismatch"; })(),
  "got=" + JSON.stringify(checkAwardNames(FLASH_H, FLASH_HERMOSO, FLASH_SRC)));
const FLASH_PLUS_GULER = FLASH_B + "، أردا غولر (ريال مدريد)";
check("3f Flashscore XI + Güler appended (12 players) refused (award-xi-mismatch — addition)",
  (() => { const r = checkAwardNames(FLASH_H, FLASH_PLUS_GULER, FLASH_SRC); return !r.ok && r.reason === "award-xi-mismatch"; })(),
  "got=" + JSON.stringify(checkAwardNames(FLASH_H, FLASH_PLUS_GULER, FLASH_SRC)));
check("3g Exact LiveScore XI (surname-only names incl. Buchanan) + LiveScore label passes",
  checkAwardNames(LIVE_H, LIVE_B_RATE95, LIVESCORE_SRC).ok === true,
  "got=" + JSON.stringify(checkAwardNames(LIVE_H, LIVE_B_RATE95, LIVESCORE_SRC)));
check("3h Exact Sofascore XI (surname-only) + Sofascore label passes",
  checkAwardNames(SOFA_H, SOFA_B, SOFASCORE_SRC).ok === true,
  "got=" + JSON.stringify(checkAwardNames(SOFA_H, SOFA_B, SOFASCORE_SRC)));
check("3i Exact Flashscore XI labelled 'فلاش سكور' + UEFA source refused (award-list-mix — a ratings label on the official list)",
  (() => { const r = checkAwardNames(FLASH_H, FLASH_B, UEFA_SRC); return !r.ok && r.reason === "award-list-mix"; })(),
  "got=" + JSON.stringify(checkAwardNames(FLASH_H, FLASH_B, UEFA_SRC)));

// ---------- (4) Top-rated claim ----------
const TOP_H = "كيليان مبابي الأعلى تقييماً في الجولة 5 من دوري أبطال أوروبا";
const TOP_B_FOTMOB = "سجل كيليان مبابي هدفين وصنع هدفاً في فوز ريال مدريد على أيندهوفن. الأعلى تقييماً حسب فوت موب: كيليان مبابي (9.5).";
const TOP_B_NOSRC = "سجل كيليان مبابي هدفين وصنع هدفاً في فوز ريال مدريد على أيندهوفن. الأعلى تقييماً: كيليان مبابي (9.5).";
check("4a Mbappé 9.5 sole-top passes on FotMob source",
  checkTopRatedClaim(TOP_H, TOP_B_FOTMOB, FOTMOB_SRC).ok === true,
  "got=" + JSON.stringify(checkTopRatedClaim(TOP_H, TOP_B_FOTMOB, FOTMOB_SRC)));
check("4b Mbappé 9.5 refused on Sofascore source (award-toprated — Isak ties at 9.5)",
  (() => { const r = checkAwardNames(SOFA_H, SOFA_B_RATE95, SOFASCORE_SRC); return !r.ok && r.reason === "award-toprated"; })(),
  "got=" + JSON.stringify(checkAwardNames(SOFA_H, SOFA_B_RATE95, SOFASCORE_SRC)));
check("4c Mbappé 9.5 'بالتساوي' (joint top) passes on Sofascore source",
  checkAwardNames(SOFA_H, SOFA_B_RATE95_JOINT, SOFASCORE_SRC).ok === true,
  "got=" + JSON.stringify(checkAwardNames(SOFA_H, SOFA_B_RATE95_JOINT, SOFASCORE_SRC)));
check("4d Mbappé 9.5 refused on Flashscore source (award-toprated — value is 9.7)",
  (() => { const r = checkAwardNames(FLASH_H, FLASH_B_RATE95, FLASH_SRC); return !r.ok && r.reason === "award-toprated"; })(),
  "got=" + JSON.stringify(checkAwardNames(FLASH_H, FLASH_B_RATE95, FLASH_SRC)));
check("4e Top-rated line with NO source of its own PASSES when the post's headline names the source (inherits 'فلاش سكور')",
  checkAwardNames(FLASH_H, FLASH_B_RATE_NOSRC, FLASH_SRC).ok === true,
  "got=" + JSON.stringify(checkAwardNames(FLASH_H, FLASH_B_RATE_NOSRC, FLASH_SRC)));
check("4f Top-rated claim naming the WRONG source refused (award-toprated — FotMob value on a Flashscore item)",
  (() => { const r = checkAwardNames(FLASH_H, FLASH_B_RATE_FOTMOB, FLASH_SRC); return !r.ok && r.reason === "award-toprated"; })(),
  "got=" + JSON.stringify(checkAwardNames(FLASH_H, FLASH_B_RATE_FOTMOB, FLASH_SRC)));
check("4g Bare top-rated line, no XI marker, no source refused (award-toprated)",
  (() => { const r = checkAwardNames(TOP_H, TOP_B_NOSRC, FOTMOB_SRC); return !r.ok && r.reason === "award-toprated"; })(),
  "got=" + JSON.stringify(checkAwardNames(TOP_H, TOP_B_NOSRC, FOTMOB_SRC)));
check("4h Bare top-rated line with FotMob source passes",
  checkAwardNames(TOP_H, TOP_B_FOTMOB, FOTMOB_SRC).ok === true,
  "got=" + JSON.stringify(checkAwardNames(TOP_H, TOP_B_FOTMOB, FOTMOB_SRC)));

// ---------- (5) Prompt hint ----------
check("5a LLM_SLOT_PROMPT requires a single source reproduced exactly",
  LLM_SLOT_PROMPT.includes("مصدر واحد فقط"));
check("5b LLM_SLOT_PROMPT requires the top-rated source + value as in the source",
  LLM_SLOT_PROMPT.includes("مصدر التقييم"));

// ---------- (6) No regression on the E5 shared path ----------
const TOTW_SRC_E5 = {
  title: "UEFA Champions League Team of the Week: Matchday 5",
  description: "The UEFA Team of the Week for Matchday 5 features Kylian Mbappé and Jude Bellingham of Real Madrid and Anthony Gordon of Barcelona, plus nine more stars from across Europe.",
  sourceName: "UEFA",
};