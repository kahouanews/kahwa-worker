// Regression tests for Wave 6 W2 P2s (kahwa-worker worker.js):
//   W2-P2-1 checkWomensQualifier rejected a draft that DOES say "سيدات"
//         (bare form, no ال) — every alternative required the definite
//         article, although isWomensStory already accepts bare "سيدات".
//   W2-P2-2 checkRestorationContext time list missed feminine "الماضية"
//         (arrives as "الماضيه" after the ة→ه fold; only masculine
//         "الماضي" was listed), so a restoration story whose only time
//         marker was feminine was refused with no-time.
//   W2-P2-3 checkCurrentSituationCoverage missed "الأخير / الأخيرة"
//         (normalise to "اخير"/"اخيره", neither starts with "اخر"), so a
//         body whose only present-tense marker was "في التطورات الأخيرة"
//         was refused with headline-body-current.
// Usage: node test-wave6-p2-w2-gates.mjs [path-to-worker.js ...]
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const W = await import(pathToFileURL(resolve(process.argv[2] || "./worker.js")).href);

// ---------- W2-P2-1: bare سيدات / نساء ----------
const PALACE_ITEM = { title: "Crystal Palace Women docked points in Women's Super League", description: "Crystal Palace Women docked points." };
{
  const r = W.checkWomensQualifier("فريق سيدات كريستال بالاس يخسر نقاطا", "قررت الرابطة خصم نقاط من فريق سيدات كريستال بالاس", PALACE_ITEM);
  check("W2-P2-1 bare سيدات qualifies", r.ok === true, JSON.stringify(r));
}
{
  const r = W.checkWomensQualifier("منتخب نساء مصر يفوز", "حقق منتخب نساء مصر فوزا مهما", { title: "Egypt Women win their qualifier", description: "" });
  check("W2-P2-1 bare نساء qualifies", r.ok === true, JSON.stringify(r));
}
{
  const r = W.checkWomensQualifier("فريق السيدات كريستال بالاس يخسر نقاطا", "قررت الرابطة خصم نقاط من فريق السيدات", PALACE_ITEM);
  check("W2-P2-1 control السيدات qualifies", r.ok === true, JSON.stringify(r));
}
{
  // Live-post shape: women's story, draft names no women's form at all.
  const r = W.checkWomensQualifier("خصم نقطتين من كريستال بالاس", "أعلن نادي كريستال بالاس عن خيبة أمله بعد قرار خصم نقطتين", PALACE_ITEM);
  check("W2-P2-1 control no qualifier word still fails", r.ok === false && (r.bad || []).includes("womens-qualifier"), JSON.stringify(r));
}

// ---------- W2-P2-2: feminine الماضية ----------
const REST_H = "السنغال تستعيد لقب كأس الأمم الإفريقية";
{
  const r = W.checkRestorationContext(REST_H, "بعدما سحبت الكاف اللقب من السنغال في الجولة الماضية، قررت محكمة التحكيم إعادة اللقب إلى السنغال");
  check("W2-P2-2 feminine الماضية counts as time", r.ok === true, JSON.stringify(r));
}
{
  const r = W.checkRestorationContext(REST_H, "بعدما سحبت الكاف اللقب من السنغال في الجولة الماضية قررت محكمة التحكيم إعادة اللقب إلى السنغال");
  check("W2-P2-2 feminine الماضية counts as time (no comma)", r.ok === true, JSON.stringify(r));
}
{
  const r = W.checkRestorationContext(REST_H, "بعدما سحبت الكاف اللقب من السنغال في الشهر الماضي، قررت محكمة التحكيم إعادة اللقب إلى السنغال");
  check("W2-P2-2 control الماضي counts as time", r.ok === true, JSON.stringify(r));
}
{
  const r = W.checkRestorationContext(REST_H, "بعدما سحبت الكاف اللقب من السنغال، قررت محكمة التحكيم إعادة اللقب إلى السنغال");
  check("W2-P2-2 control no time marker still fails no-time", r.ok === false && (r.bad || []).includes("no-time"), JSON.stringify(r));
}

// ---------- W2-P2-3: الأخير / الأخيرة ----------
const CUR_H = "الوضع الحالي لغارناتشو في أستون فيلا";
{
  const r = W.checkCurrentSituationCoverage(CUR_H, "في التطورات الأخيرة تحدث غارناتشو عن مستقبله");
  check("W2-P2-3 الأخيرة counts as current", r.ok === true, JSON.stringify(r));
}
{
  const r = W.checkCurrentSituationCoverage(CUR_H, "في التطور الأخير تحدث غارناتشو عن مستقبله");
  check("W2-P2-3 الأخير counts as current", r.ok === true, JSON.stringify(r));
}
{
  const r = W.checkCurrentSituationCoverage(CUR_H, "حاليا يلعب غارناتشو أساسيا مع أستون فيلا");
  check("W2-P2-3 control حاليا counts as current", r.ok === true, JSON.stringify(r));
}
{
  const r = W.checkCurrentSituationCoverage(CUR_H, "انضم غارناتشو إلى مانشستر يونايتد قادماً من أتلتيكو مدريد، وسجل هدفاً رائعاً في نوفمبر 2023");
  check("W2-P2-3 control history-only body still fails", r.ok === false && (r.bad || []).includes("headline-body-current"), JSON.stringify(r));
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
