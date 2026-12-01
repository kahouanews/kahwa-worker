// test-w6r05-slot-purity-2026-12-01.mjs — regression tests for w17-F01..F04
// (wave 6 agent w6r05; fixes designed in reports/w6w15.md §6, findings
// trio-briefs/kahwa-worker-w17-F01..F04.md). Run: node test-w6r05-slot-purity-2026-12-01.mjs
import { diagnoseSlotLlm, gradeSlotDiag, foreignScriptLetters, checkScriptPurity } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const TELUGU = "موتس\u0C2A\u0C47"; // موتس + Telugu U+0C2A U+0C47
const HEAD = "فوز كبير لبرشلونة على ريال مدريد في قمة الدوري";
const BODY = "حقق فريق برشلونة فوزا كبيرا على ريال مدريد في مباراة مثيرة شهدت أهدافا رائعة من النجوم الكبار في الملعب";

// --- w17-F01: script purity is checked BEFORE the B-eligible body reasons ---
// A garbled name must grade C (re-pick), never B (repair — repair preserves
// names literally, so it would keep the garbled name).
const fillerBody = "ستستعرض المباراة القادمة تفاصيل فوز " + TELUGU + " الكبير على المنافس في الدوري الممتاز لكرة القدم";
let d = diagnoseSlotLlm(HEAD + "\n\n" + fillerBody);
check("F01 filler+Telugu => script-purity/C (not body-filler/B)", d.reason === "script-purity" && gradeSlotDiag(d) === "C", JSON.stringify(d.reason));
const latinBody = "حقق الفريق فوزا كبيرا abcdefghijklmnopqrst على المنافس " + TELUGU + " في مباراة مثيرة جدا اليوم";
d = diagnoseSlotLlm(HEAD + "\n\n" + latinBody);
check("F01 latin-run+Telugu => script-purity/C (not body-latin-run/B)", d.reason === "script-purity" && gradeSlotDiag(d) === "C", JSON.stringify(d.reason));
const ratioBody = "حقق برشلونة فوزا كبيرا على ريال مدريد في الدوري football match today great " + TELUGU;
d = diagnoseSlotLlm(HEAD + "\n\n" + ratioBody);
check("F01 ratio+Telugu => script-purity/C (not body-ratio/B)", d.reason === "script-purity" && gradeSlotDiag(d) === "C", JSON.stringify(d.reason));
const controlBody = "شهدت المباراة تفاصيل فوز " + TELUGU + " الكبير على المنافس في الدوري الممتاز لكرة القدم اليوم";
d = diagnoseSlotLlm(HEAD + "\n\n" + controlBody);
check("F01 control (no masking reason) still script-purity/C", d.reason === "script-purity" && gradeSlotDiag(d) === "C", JSON.stringify(d.reason));
const cleanFiller = "ستستعرض المباراة القادمة تفاصيل فوز برشلونة الكبير على المنافس في الدوري الممتاز لكرة القدم";
d = diagnoseSlotLlm(HEAD + "\n\n" + cleanFiller);
check("F01 clean filler draft still body-filler/B", d.reason === "body-filler" && gradeSlotDiag(d) === "B", JSON.stringify(d.reason));

// --- w17-F02: leading blank lines no longer empty the headline ---
d = diagnoseSlotLlm("\n\n" + HEAD + "\n\n" + BODY);
check("F02 leading blanks => ok:true, headline intact", d.ok === true && d.headline === HEAD && d.body === BODY, JSON.stringify({ ok: d.ok, headline: d.headline }));
d = diagnoseSlotLlm(HEAD + "\n\n" + BODY);
check("F02 control (no leading blanks) ok", d.ok === true, JSON.stringify(d.reason));

// --- w17-F03: Arabic combining marks U+0653 / U+0656-U+065F are allowed ---
const nfd = "الآن".normalize("NFD"); // U+0627 U+0644 U+0627 U+0653 U+0646
check("F03 NFD 'الآن' has no foreign letters", JSON.stringify(foreignScriptLetters(nfd)) === "[]", JSON.stringify(foreignScriptLetters(nfd)));
check("F03 NFD 'الآن' passes script purity", checkScriptPurity(nfd, "نص عربي").ok === true);
check("F03 U+0656 allowed", JSON.stringify(foreignScriptLetters("ا\u0656")) === "[]");
check("F03 U+0657 allowed", JSON.stringify(foreignScriptLetters("ا\u0657")) === "[]");
check("F03 U+065F allowed", JSON.stringify(foreignScriptLetters("ا\u065F")) === "[]");
check("F03 Telugu still flagged", foreignScriptLetters(TELUGU).length > 0, JSON.stringify(foreignScriptLetters(TELUGU)));

// --- w17-F04: a long Latin run in the headline emits headline-latin-run ---
const latinHead = "فوز كبير ومثير لبرشلونة على ريال مدريد في قمة الدوري الإسباني abcdefghijklmnop";
d = diagnoseSlotLlm(latinHead + "\n\n" + BODY);
check("F04 Latin-run headline => headline-latin-run/C", d.reason === "headline-latin-run" && gradeSlotDiag(d) === "C", JSON.stringify(d.reason));

console.log("\nw6r05 slot-purity: " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
