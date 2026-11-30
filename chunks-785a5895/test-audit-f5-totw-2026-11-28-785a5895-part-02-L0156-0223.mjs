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
check("6a E5 regression: TOTW claims 3, names 2 -> award-count (source XI unparseable, count guard still owns it)",
  (() => {
    const r = checkAwardNames("ثلاثة لاعبين من ريال مدريد وبرشلونة في التشكيلة المثالية", "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام.", TOTW_SRC_E5);
    return !r.ok && r.reason === "award-count";
  })(),
  "got=" + JSON.stringify(checkAwardNames("ثلاثة لاعبين من ريال مدريد وبرشلونة في التشكيلة المثالية", "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام.", TOTW_SRC_E5)));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
