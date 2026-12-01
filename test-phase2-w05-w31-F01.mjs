// Phase 2 slice w05 — regression test for kahwa-worker-w31-F01:
// extractSourceXi Arabic TOTW arm was dead: /تشكيله/ never matches the
// ة-spelled normalised text ("تشكيلة" survives normTemporalAr), so an
// Arabic TOTW source never parsed and the F5 completeness gate never ran
// on it. Fix: /تشكيل[ةه]/ (same spelling strategy as AWARD_XI_SEG_SKIP's
// ة-less "تشكيل" and the wave-6 hasXiMarker fix in open PR #142).
// Run: node test-phase2-w05-w31-F01.mjs
import { extractSourceXi } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + JSON.stringify(extra))); cond ? pass++ : fail++; };

const XI11 = [
  ["Alisson Becker", 8.6], ["William Saliba", 8.4], ["Gabriel Magalhaes", 8.2],
  ["Josko Gvardiol", 8.1], ["Andrew Robertson", 8.0], ["Declan Rice", 8.7],
  ["Martin Odegaard", 8.5], ["Bukayo Saka", 8.9], ["Mohamed Salah", 9.1],
  ["Erling Haaland", 8.8], ["Kylian Mbappe", 9.3],
];
const xiText = XI11.map(([n, r]) => n + " " + r.toFixed(1)).join(", ");

const itemAr = { title: "تشكيلة الأسبوع: أفضل 11 لاعباً في الدوري الإنجليزي", description: xiText };
const xiAr = extractSourceXi(itemAr);
check("Arabic TOTW 'تشكيلة الأسبوع' parses 11 names", !!(xiAr && xiAr.names && xiAr.names.length === 11), xiAr && xiAr.names);

const itemArHeh = { title: "تشكيله الاسبوع: أفضل 11 لاعباً", description: xiText };
const xiHeh = extractSourceXi(itemArHeh);
check("Arabic TOTW ه-spelled 'تشكيله الاسبوع' also parses 11", !!(xiHeh && xiHeh.names && xiHeh.names.length === 11), xiHeh && xiHeh.names);

const itemArMonth = { title: "تشكيلة الشهر: الأفضل في أوروبا", description: xiText };
const xiMonth = extractSourceXi(itemArMonth);
check("Arabic TOTW 'تشكيلة الشهر' parses 11 names", !!(xiMonth && xiMonth.names && xiMonth.names.length === 11), xiMonth && xiMonth.names);

const itemEn = { title: "Team of the Week: Premier League best XI", description: xiText };
const xiEn = extractSourceXi(itemEn);
check("CONTROL: English TOTW still parses 11", !!(xiEn && xiEn.names && xiEn.names.length === 11), xiEn && xiEn.names);

const itemPlain = { title: "أخبار الدوري الإنجليزي: نتائج الجولة", description: xiText };
check("Non-TOTW Arabic article still returns null", extractSourceXi(itemPlain) === null, extractSourceXi(itemPlain));

const itemShort = { title: "تشكيلة الأسبوع: أفضل اللاعبين", description: "Kylian Mbappe 9.3, Erling Haaland 8.8" };
check("Arabic TOTW snippet with != 11 names still returns null", extractSourceXi(itemShort) === null, extractSourceXi(itemShort));

console.log("TOTAL pass=" + pass + " fail=" + fail);
process.exit(fail ? 1 : 0);
