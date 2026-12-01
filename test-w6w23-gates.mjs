// test-w6w23-gates.mjs — wave-6 w6w23 regression tests for the L3964–4146
// gates in worker.js (kahwa-worker @ 5a39d342).
// Fixes proven live on verbatim main bytes before implementation:
//  - w26-F01 (A): prefixed bare "المنتخب الوطني" (والمنتخب/بالمنتخب/
//    فالمنتخب/للمنتخب/كالمنتخب) slipped checkNationalTeamCountry.
//  - w26-F03 (C): detectSourceCountries missed Arabic countries with an
//    attached prefix ("بالجزائر", "ومصر", "للسنغال", "بالغينيا").
//  - w26-F04 (C): multi-word country names ("بوركينا فاسو",
//    "الولايات المتحدة", "كوريا الجنوبية") could never match the
//    single-token checks in checkNationalTeamCountry.
//  - w26-F02 (B): YOUTH_LABEL_SRC_RE/DRAFT_RE covered only
//    U17/U19/U20/U21/U23 — U15/U16/U18/U22 and "U-18"/"Under-18" passed.
//  - w26-F05 (C): checkWomensQualifier rejected "بطولة النساء".
//  - w27-F02 (B): checkGoallessContradiction split on the Arabic comma,
//    so teams named before the comma never scoped the goalless claim;
//    and the halftime exemption missed hamza-less "الشوط الاول".
// Deliberately NOT changed here (trio design question, still live):
// w27-F03 — GOAL_WORDS_AR noun senses ("سجل المواجهات", "أحرز اللقب").
// Run: node test-w6w23-gates.mjs
import {
  detectSourceCountries, checkNationalTeamCountry, checkWomensQualifier,
  checkYouthLabel, checkGoallessContradiction,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const setEq = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

// --- w26-F03: attached-prefix country detection ---
check("F03: plain Algeria", setEq(detectSourceCountries({ title: "", description: "منتخب الجزائر يعلن قائمته" }), ["الجزائر"]));
check("F03: بالجزائر detected", setEq(detectSourceCountries({ title: "", description: "فاز بالجزائر على تونس" }), ["الجزائر", "تونس"]));
check("F03: ومصر detected", setEq(detectSourceCountries({ title: "", description: "تعادل ومصر في القاهرة" }), ["مصر"]));
check("F03: للسنغال detected", setEq(detectSourceCountries({ title: "", description: "أعلنت للسنغال قائمتها" }), ["السنغال"]));
check("F03: في مصر control", setEq(detectSourceCountries({ title: "", description: "المباراة في مصر" }), ["مصر"]));
check("F03: ليبيا exact still detected", setEq(detectSourceCountries({ title: "", description: "ليبيا تعلن قائمتها" }), ["ليبيا"]));
check("F03: لليبيا prefixed detected", setEq(detectSourceCountries({ title: "", description: "فازت لليبيا على مصر" }), ["ليبيا", "مصر"]));
check("F03: Guinea-Bissau + بالغينيا both kept", setEq(detectSourceCountries({ title: "", description: "غينيا بيساو تفوز على بالغينيا" }), ["غينيا", "غينيا بيساو"]));
check("F03: Guinea-Bissau alone drops Guinea", setEq(detectSourceCountries({ title: "Guinea-Bissau announces squad", description: "" }), ["غينيا بيساو"]));

// --- w26-F01: prefixed bare المنتخب الوطني ---
const noCountry = { title: "Deaf AFCON squad announced", description: "The squad for the Deaf AFCON was announced." };
check("F01: plain bare blocked", checkNationalTeamCountry("المنتخب الوطني يعلن قائمته", "أعلن المنتخب الوطني قائمته النهائية", noCountry).ok === false);
check("F01: والمنتخب blocked", checkNationalTeamCountry("والمنتخب الوطني يعلن قائمته", "أعلن والمنتخب الوطني قائمته النهائية", noCountry).ok === false);
check("F01: بالمنتخب blocked", checkNationalTeamCountry("فوز بالمنتخب الوطني", "احتفل بالمنتخب الوطني بعد الإعلان", noCountry).ok === false);
check("F01: فالمنتخب blocked", checkNationalTeamCountry("فالمنتخب الوطني يعلن قائمته", "أعلن فالمنتخب الوطني قائمته", noCountry).ok === false);
check("F01: للمنتخب blocked", checkNationalTeamCountry("للمنتخب الوطني يعلن قائمته", "أعلن للمنتخب الوطني قائمته النهائية", noCountry).ok === false);
check("F01: كالمنتخب blocked", checkNationalTeamCountry("كالمنتخب الوطني يعلن قائمته", "أعلن كالمنتخب الوطني قائمته", noCountry).ok === false);
check("F01: prefixed + Algeria named still passes", checkNationalTeamCountry("والمنتخب الوطني الجزائري يعلن قائمته", "أعلن والمنتخب الوطني الجزائري قائمته", { title: "", description: "Algeria announces squad" }).ok === true);

// --- w26-F04: multi-word country names ---
const bfSrc = { title: "", description: "بوركينا فاسو تعلن قائمة المنتخب الوطني" };
check("F04: Burkina Faso passes", checkNationalTeamCountry("المنتخب الوطني لبوركينا فاسو يعلن قائمته", "أعلن المنتخب الوطني لبوركينا فاسو قائمته", bfSrc).ok === true);
check("F04: Ivory Coast passes", checkNationalTeamCountry("المنتخب الوطني لكوت ديفوار يعلن قائمته", "أعلن المنتخب الوطني لكوت ديفوار قائمته", { title: "", description: "كوت ديفوار تعلن قائمتها" }).ok === true);
check("F04: USA passes", checkNationalTeamCountry("المنتخب الوطني للولايات المتحدة يعلن قائمته", "أعلن المنتخب الوطني للولايات المتحدة قائمته", { title: "United States announces squad", description: "" }).ok === true);
check("F04: South Sudan still passes", checkNationalTeamCountry("المنتخب الوطني لجنوب السودان يعلن قائمته", "أعلن المنتخب الوطني لجنوب السودان قائمته", { title: "", description: "جنوب السودان تعلن قائمتها" }).ok === true);
check("F04: South Korea passes", checkNationalTeamCountry("المنتخب الوطني لكوريا الجنوبية يعلن قائمته", "أعلن المنتخب الوطني لكوريا الجنوبية قائمته", { title: "", description: "كوريا الجنوبية تعلن قائمتها" }).ok === true);
check("F04: bare + non-Algeria source still blocked", checkNationalTeamCountry("المنتخب الوطني يعلن قائمته", "أعلن المنتخب الوطني قائمته", { title: "", description: "Burkina Faso announces squad" }).ok === false);

// --- w26-F02: youth U-levels ---
const youth = (t) => checkYouthLabel("الأهلي يفوز بالدوري", "فاز فريق الأهلي بلقب الدوري", { title: t, description: t });
check("F02: U17 control blocked", youth("Al Ahly U17 girls win the league").ok === false);
check("F02: U18 blocked", youth("Al Ahly U18 girls win the league").ok === false);
check("F02: U16 blocked", youth("Al Ahly U16 girls win the league").ok === false);
check("F02: U-18 hyphen blocked", youth("Al Ahly U-18 girls win the league").ok === false);
check("F02: U23 control blocked", youth("Al Ahly U23 girls win the league").ok === false);
check("F02: U15 blocked", youth("Al Ahly U15 girls win the league").ok === false);
check("F02: U22 blocked", youth("Al Ahly U22 girls win the league").ok === false);
check("F02: lowercase u18 blocked", youth("Al Ahly u18 girls win the league").ok === false);
check("F02: Under-18 blocked", youth("Al Ahly Under-18 girls win the league").ok === false);
check("F02: draft keeps U18 label passes", checkYouthLabel("الأهلي تحت 18 عاما يفوز بالدوري", "فاز فريق الأهلي تحت 18 عاما بلقب الدوري", { title: "Al Ahly U18 girls win the league", description: "Al Ahly U18 girls win the league" }).ok === true);
check("F02: senior source passes", youth("Al Ahly senior team win the league").ok === true);

// --- w26-F05: بطولة النساء qualifier ---
const wItem = { title: "Crystal Palace Women docked points", description: "Crystal Palace Women docked points in the WSL" };
check("F05: للسيدات control passes", checkWomensQualifier("كريستال بالاس للسيدات يخسر نقاطا", "تم خصم نقاط من فريق السيدات", wItem).ok === true);
check("F05: بطولة النساء passes", checkWomensQualifier("كريستال بالاس يخسر نقاطا في بطولة النساء", "تم خصم نقاط من الفريق في بطولة النساء", wItem).ok === true);
check("F05: no qualifier still blocked", checkWomensQualifier("كريستال بالاس يخسر نقاطا", "تم خصم نقاط من الفريق", wItem).ok === false);

// --- w27-F02: goalless comma-split + hamza-less halftime ---
const gulSrc = { title: "Galatasaray 2-1 Tottenham: Deniz Gul scores 77th-minute winner", description: "Galatasaray 2-1 Tottenham: Deniz Gul scores 77th-minute winner" };
check("F02g: comma-split stale line blocked", checkGoallessContradiction("", "وفي المباراة الأخرى بين غلطة سراي وتوتنهام، تعادل الفريقان دون أهداف", gulSrc).ok === false);
check("F02g: no-comma control blocked", checkGoallessContradiction("", "تعادل غلطة سراي وتوتنهام دون أهداف", gulSrc).ok === false);
const rmSrc = { title: "Real Madrid 2-1 Barcelona", description: "Real Madrid beat Barcelona 2-1" };
check("F02g: hamza-less halftime exempt", checkGoallessContradiction("", "انتهى الشوط الاول بالتعادل السلبي بين ريال مدريد وبرشلونة", rmSrc).ok === true);
check("F02g: hamza halftime control exempt", checkGoallessContradiction("", "انتهى الشوط الأول بالتعادل السلبي بين ريال مدريد وبرشلونة", rmSrc).ok === true);
check("F02g: no inheritance across full stop", checkGoallessContradiction("", "فاز ريال مدريد على برشلونة 2-1. تعادل الفريقان دون أهداف", rmSrc).ok === true);
check("F02g: goalless 0-0 source stays ok", checkGoallessContradiction("", "وفي المباراة الأخرى بين غلطة سراي وتوتنهام، تعادل الفريقان دون أهداف", { title: "Galatasaray 0-0 Tottenham", description: "Galatasaray 0-0 Tottenham" }).ok === true);
check("F02g: source-side comma goal clause fires", checkGoallessContradiction("", "تعادل ريال مدريد وبرشلونة دون أهداف", { title: "بين ريال مدريد وبرشلونة، سجل مبابي هدفا في الدقيقة 70", description: "بين ريال مدريد وبرشلونة، سجل مبابي هدفا في الدقيقة 70" }).ok === false);
check("F02g: genuinely goalless roundup stays ok", checkGoallessContradiction("", "تعادل ريال مدريد وبرشلونة دون أهداف", { title: "Real Madrid 0-0 Barcelona", description: "Real Madrid 0-0 Barcelona" }).ok === true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
