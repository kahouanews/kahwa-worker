// test-audit-f5-totw-2026-11-28.mjs — audit F5: UCL TOTW MD5 blended XI.
// Post 122115007755518080 (27 Nov 17:00Z) labelled "حسب التقييمات" but
// matched NO published ratings XI (Flashscore 7/11 closest, Sofascore /
// LiveScore / UEFA 5/11, WhoScored 4/11): a blend of UEFA expert picks
// (Hermoso, Milla, Gordon) and ratings picks. Bellingham omitted — in
// ALL FIVE published MD5 XIs. Güler included — in NO published MD5 XI.
// "الأعلى تقييماً: مبابي (9.5)" names no source; 9.5 is wrong on
// Flashscore (9.7) and WhoScored (9.69), and on Sofascore Mbappé is
// TIED with Isak (9.5), not sole top. Fixtures are the real MD5 XIs
// from sports-audit-2026-11-28/verify-totw.md (all five sources).
// Run: node test-audit-f5-totw-2026-11-28.mjs
import {
  checkAwardNames, checkTopRatedClaim, extractSourceXi, extractDraftXiPlayers,
  extractSourceRatings, checkWriterMeaning, gradeSlotDiag, hasXiMarker, LLM_SLOT_PROMPT,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- Fixtures: the real UCL MD5 XIs (verify-totw.md) ----------
const FLASH_SRC = {
  title: "Champions League Team of the Round: Matchday 5",
  description: "Alisson Becker 8.8; Angel Ortiz 9.0, Federico Valverde 9.0, Jacobo Ramon 9.1, David Raum 8.7; Jude Bellingham 8.8, Pablo Rosario 9.1, Luis Milla 8.7, Antonio Nusa 9.1; Alexander Isak 9.3, Kylian Mbappe 9.7. The best XI of Matchday 5 by Flashscore ratings.",
  sourceName: "Flashscore",
};
const UEFA_SRC = {
  title: "Champions League Team of the Week: Matchday 5",
  description: "Alisson Becker; Nathan Ngoy, Logan Costa, Mario Hermoso; Nicolo Barella, Luis Milla, Rayan Cherki, Jude Bellingham, Anthony Gordon; Cucho Hernandez, Kylian Mbappe. The official UEFA Team of the Week for Matchday 5.",
  sourceName: "UEFA",
};
const SOFASCORE_SRC = {
  title: "Champions League Team of the Week: Round 5's Best XI",
  description: "Alisson 8.6; Mbuyamba (LASK) 8.4, Logan Costa 8.5, Raum 8.5, Valverde 9.1; Nusa (Leipzig) 9.0, Bellingham 8.9, Rosario (Porto) 9.3, Buchanan (Villarreal) 8.4; Mbappé 9.5, Isak 9.5. Sofascore ratings.",
  sourceName: "Sofascore",
};
const FOTMOB_SRC = {
  title: "Real Madrid player ratings vs PSV: Bellingham vintage comeback",
  description: "Ratings Provided by FotMob: Kylian Mbappé 9.5, Alexander Isak 9.2, Anthony Gordon 9.2, Antonio Nusa 9.1, Bruno Fernandes 8.9, Federico Valverde 8.9, Luis Milla 8.9, Arda Güler 8.8, Jude Bellingham 8.8, Alisson Becker 8.7.",
  sourceName: "SI",
};
const LIVESCORE_SRC = {
  title: "Champions League Team of the Week: Matchday 5",
  description: "Alisson Becker 8.3; Federico Valverde 7.9, Gadou 7.6, Zabarnyi 7.6, Dimarco 8.2; Jude Bellingham 8.6, Bruno Fernandes 8.8, Luis Milla 8.4; Buchanan 8.1, Kylian Mbappé 9.5, Antonio Nusa 8.8. LiveScore ratings.",
  sourceName: "LiveScore",
};
const ROUNDUP_SRC = {
  title: "Champions League Matchday 5: all the results",
  description: "Real Madrid beat PSV 5-1 with Kylian Mbappe scoring twice. Liverpool won 3-0 at Club Brugge. Barcelona beat Sabah 4-1.",
  sourceName: "UEFA",
};

// The published F5 draft, verbatim (post 122115007755518080).
const F5_H = "تشكيلة الأسبوع في دوري أبطال أوروبا — الجولة 5، حسب التقييمات";
const F5_B = "أليسون بيكر (ليفربول)\nفيديريكو فالفيردي (ريال مدريد)، ماريو هيرموسو (روما)، خاكوبو رامون (كومو)، دافيد راوم (لايبزيغ)\nبرونو فيرنانديز (مانشستر يونايتد)، أردا غولر (ريال مدريد)، لويس ميلا (كومو)\nكيليان مبابي (ريال مدريد)، ألكسندر إيزاك (ليفربول)، أنتوني جوردون (برشلونة)\nالأعلى تقييماً: كيليان مبابي (9.5).";
const F5_B_NORATE = F5_B.split("\n").slice(0, 4).join("\n");
const F5_H_OFFICIAL = "التشكيلة الرسمية للأسبوع في دوري أبطال أوروبا — الجولة 5، حسب التقييمات";
// The blended XI relabelled with each source's own label: the label is
// now RIGHT, so only the single-source set comparison can kill it.
const F5_H_FLASH = "تشكيلة الأسبوع في دوري أبطال أوروبا — الجولة 5، حسب تقييمات فلاش سكور";
const F5_H_UEFA = "تشكيلة الأسبوع في دوري أبطال أوروبا — الجولة 5، حسب اليويفا الرسمية";
const F5_H_SOFA = "تشكيلة الأسبوع في دوري أبطال أوروبا — الجولة 5، حسب تقييمات سوفا سكور";

// Exact Flashscore XI in Arabic (7/11 of the F5 post — the closest source).
const FLASH_H = "تشكيلة الأسبوع في دوري أبطال أوروبا — الجولة 5، حسب تقييمات فلاش سكور";
const FLASH_B = "أليسون بيكر (ليفربول)\nأنخيل أورتيز (ريال بيتيس)، فيديريكو فالفيردي (ريال مدريد)، خاكوبو رامون (كومو)، دافيد راوم (لايبزيغ)\nجود بيلينغهام (ريال مدريد)، بابلو روزاريو (بورتو)، لويس ميلا (كومو)، أنطونيو نوسا (لايبزيغ)\nألكسندر إيزاك (ليفربول)، كيليان مبابي (ريال مدريد)";
const FLASH_B_RATE97 = FLASH_B + "\nالأعلى تقييماً حسب فلاش سكور: كيليان مبابي (9.7).";
const FLASH_B_RATE95 = FLASH_B + "\nالأعلى تقييماً حسب فلاش سكور: كيليان مبابي (9.5).";
const FLASH_B_RATE_NOSRC = FLASH_B + "\nالأعلى تقييماً: كيليان مبابي (9.7).";
const FLASH_B_RATE_FOTMOB = FLASH_B + "\nالأعلى تقييماً حسب فوت موب: كيليان مبابي (9.7).";
// Exact UEFA XI in Arabic (expert-picked, NOT ratings-based).
const UEFA_H = "تشكيلة الأسبوع في دوري أبطال أوروبا — الجولة 5، حسب اليويفا الرسمية";
const UEFA_B = "أليسون بيكر (ليفربول)\nناثان نغوي (ليل)، لوغان كوستا (فياريال)، ماريو هيرموسو (روما)\nنيكولو باريلا (إنتر)، لويس ميلا (كومو)، ريان شرقي (مانشستر سيتي)، جود بيلينغهام (ريال مدريد)، أنتوني جوردون (برشلونة)\nكوتشو هيرنانديز (ريال بيتيس)، كيليان مبابي (ريال مدريد)";
// Exact Sofascore XI in Arabic (surname-only listings: Mbuyamba, Buchanan).
const SOFA_H = "تشكيلة الأسبوع في دوري أبطال أوروبا — الجولة 5، حسب تقييمات سوفا سكور";
const SOFA_B = "أليسون بيكر (ليفربول)\nموبويامبا (لاسك)، لوغان كوستا (فياريال)، دافيد راوم (لايبزيغ)، فيديريكو فالفيردي (ريال مدريد)\nأنطونيو نوسا (لايبزيغ)، جود بيلينغهام (ريال مدريد)، بابلو روزاريو (بورتو)، بوكانان (فياريال)\nكيليان مبابي (ريال مدريد)، ألكسندر إيزاك (ليفربول)";
const SOFA_B_RATE95 = SOFA_B + "\nالأعلى تقييماً حسب سوفا سكور: كيليان مبابي (9.5).";
const SOFA_B_RATE95_JOINT = SOFA_B + "\nالأعلى تقييماً بالتساوي حسب سوفا سكور: كيليان مبابي (9.5).";
// Exact LiveScore XI in Arabic (surname-only: Gadou, Zabarnyi, Dimarco, Buchanan).
const LIVE_H = "تشكيلة الأسبوع في دوري أبطال أوروبا — الجولة 5، حسب تقييمات لايف سكور";
const LIVE_B = "أليسون بيكر (ليفربول)\nفيديريكو فالفيردي (ريال مدريد)، جادو (دورتموند)، زابارني (باريس سان جيرمان)، ديماركو (إنتر)\nجود بيلينغهام (ريال مدريد)، برونو فيرنانديز (مانشستر يونايتد)، لويس ميلا (كومو)\nبوكانان (فياريال)، كيليان مبابي (ريال مدريد)، أنطونيو نوسا (لايبزيغ)";
const LIVE_B_RATE95 = LIVE_B + "\nالأعلى تقييماً حسب لايف سكور: كيليان مبابي (9.5).";

// ---------- (1) Source-XI parsing ----------
const flashXi = extractSourceXi(FLASH_SRC);
check("1a Flashscore source parses as a full XI (11 names)",
  flashXi && flashXi.names.length === 11, "got=" + JSON.stringify(flashXi && flashXi.names));
check("1b Flashscore XI contains Bellingham, Nusa, Rosario, Ortiz",
  flashXi && ["Jude Bellingham", "Antonio Nusa", "Pablo Rosario", "Angel Ortiz"].every((n) => flashXi.names.includes(n)),
  "got=" + JSON.stringify(flashXi && flashXi.names));
const uefaXi = extractSourceXi(UEFA_SRC);
check("1c UEFA source parses as a full XI (11 names, incl. Hermoso/Milla/Gordon)",
  uefaXi && uefaXi.names.length === 11 && ["Mario Hermoso", "Luis Milla", "Anthony Gordon"].every((n) => uefaXi.names.includes(n)),
  "got=" + JSON.stringify(uefaXi && uefaXi.names));
check("1d Sofascore source parses as a full XI (11 names, surname-only + ratings union)",
  (() => { const x = extractSourceXi(SOFASCORE_SRC); return x && x.names.length === 11; })(),
  "got=" + JSON.stringify(extractSourceXi(SOFASCORE_SRC)));
check("1e FotMob ratings article is NOT a TOTW source (fail-open, null)",
  extractSourceXi(FOTMOB_SRC) === null);
check("1f Roundup is NOT a TOTW source (fail-open, null)",
  extractSourceXi(ROUNDUP_SRC) === null);
check("1g Sofascore ratings show the Mbappé–Isak tie (both 9.5)",
  (() => { const r = extractSourceRatings(SOFASCORE_SRC.title + " " + SOFASCORE_SRC.description); return r.get("mbappe")?.rating === 9.5 && r.get("isak")?.rating === 9.5; })());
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
check("6a E5 regression: TOTW claims 3, names 2 -> award-count (source XI unparseable, count guard still owns it)",
  (() => {
    const r = checkAwardNames("ثلاثة لاعبين من ريال مدريد وبرشلونة في التشكيلة المثالية", "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام.", TOTW_SRC_E5);
    return !r.ok && r.reason === "award-count";
  })(),
  "got=" + JSON.stringify(checkAwardNames("ثلاثة لاعبين من ريال مدريد وبرشلونة في التشكيلة المثالية", "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام.", TOTW_SRC_E5)));

// ---------- (7) w6w28: GK line + one-liner splitter (w31-F02) ----------
// Before the fix the GK line "حارس المرمى: أليسون بيكر" parsed to 10 names
// (GK absent — "المرمى" survived the position-strip and was stop-dropped),
// and a hyphen/dot/colon one-liner XI parsed as ONE segment -> null.
const GK_XI_11 = [
  "حارس المرمى: أليسون بيكر (ليفربول)",
  "دفاع: فيرجيل فان دايك (ليفربول)",
  "دفاع: ويليام ساليبا (أرسنال)",
  "دفاع: غابرييل ماغالايس (أرسنال)",
  "دفاع: ترينت ألكسندر (ليفربول)",
  "وسط: محمد صلاح (ليفربول)",
  "وسط: كيليان مبابي (ريال مدريد)",
  "وسط: إيرلينغ هالاند (مانشستر سيتي)",
  "هجوم: بوكايو ساكا (أرسنال)",
  "هجوم: لامين يامال (برشلونة)",
  "هجوم: جود بيلينغهام (ريال مدريد)",
].join("\n");
check("7a GK line 'حارس المرمى:' parses to 11 names, GK first",
  (() => { const d = extractDraftXiPlayers("تشكيلة الأسبوع", GK_XI_11, []); return d && d.length === 11 && d[0].includes("اليسون"); })(),
  "got=" + JSON.stringify(extractDraftXiPlayers("تشكيلة الأسبوع", GK_XI_11, [])));
check("7b GK line 'حارس مرمى:' (no ال) also keeps the goalkeeper",
  (() => { const d = extractDraftXiPlayers("تشكيلة الأسبوع", "حارس مرمى: أليسون بيكر\nدفاع: فيرجيل فان دايك\nوسط: محمد صلاح\nهجوم: كيليان مبابي\nهجوم: إيرلينغ هالاند\nوسط: جود بيلينغهام", []); return d && d.length === 6 && d[0].includes("اليسون"); })());
check("7c Hyphen one-liner XI parses (6 names, not null)",
  (() => { const d = extractDraftXiPlayers("تشكيلة الأسبوع", "أليسون بيكر - فيرجيل فان دايك - ويليام ساليبا - غابرييل ماغالايس - ترينت ألكسندر - محمد صلاح", []); return d && d.length === 6; })());
check("7d Dot one-liner XI parses (6 names, not null)",
  (() => { const d = extractDraftXiPlayers("تشكيلة الأسبوع", "أليسون بيكر. فيرجيل فان دايك. ويليام ساليبا. غابرييل ماغالايس. ترينت ألكسندر. محمد صلاح", []); return d && d.length === 6; })());
check("7e Colon one-liner XI parses (6 names, not null)",
  (() => { const d = extractDraftXiPlayers("تشكيلة الأسبوع", "أليسون بيكر: فيرجيل فان دايك: ويليام ساليبا: غابرييل ماغالايس: ترينت ألكسندر: محمد صلاح", []); return d && d.length === 6; })());
check("7f Plain 6-line XI still parses (no splitter regression)",
  (() => { const d = extractDraftXiPlayers("تشكيلة الأسبوع", "أليسون بيكر (ليفربول)\nفيرجيل فان دايك (ليفربول)\nويليام ساليبا (أرسنال)\nغابرييل ماغالايس (أرسنال)\nترينت ألكسندر (ليفربول)\nمحمد صلاح (ليفربول)", []); return d && d.length === 6; })());

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
