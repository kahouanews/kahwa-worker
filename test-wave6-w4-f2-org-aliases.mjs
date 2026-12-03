// Regression test for Wave 6 W4-F2 (kahwa-worker worker.js storyEntity):
// the Arabic branch compared RAW STORY_ORGS_AR aliases against a
// normArKey-folded view, so any alias containing أ/إ/آ/ة/ى/ز/ذ/ث/ص/ظ
// could never match (14 of 19 aliases dead). An Arabic-titled org-level
// story (FIFA/UEFA/CAF decision, World Cup, league announcement — no
// team named) got entity=null, so the shared story-event identity layer
// never blocked it and dedupe degraded to title similarity.
// Usage: node test-wave6-w4-f2-org-aliases.mjs
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { storyEntity } from "./worker.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const cases = [
  ["الدوري الإنجليزي يعلن تغيير موعد مباراة", "premierleague"],
  ["الدوري الإسباني يعلن موعد الكلاسيكو", "laliga"],
  ["الدوري الإيطالي يعلن جدول الجولة", "seriea"],
  ["الدوري الألماني يعلن موعد مباراة", "bundesliga"],
  ["الدوري الأوروبي يعلن قرعة الدور المقبل", "europaleague"],
  ["دوري أبطال أوروبا يعلن موعد النهائي", "championsleague"],
  ["كأس العالم 2026 يشهد مفاجأة كبيرة", "worldcup"],
  ["الاتحاد الدولي لكرة القدم يعلن قرارا جديدا", "fifa"],
  ["الاتحاد الأوروبي لكرة القدم يصدر بيانا", "uefa"],
  ["الاتحاد الأوروبي يعلن عقوبة جديدة", "uefa"],
  ["الاتحاد الأفريقي يعلن موعد كأس الأمم", "caf"],
  ["الاتحاد الآسيوي يعلن قرعة التصفيات", "afc"],
  ["محكمة التحكيم الرياضية تصدر حكمها", "cas"],
  ["اللجنة الأولمبية تعلن قرارا مهما", "ioc"],
  // Controls: aliases that already worked must keep working.
  ["الدوري الفرنسي يعلن موعد مباراة", "ligue1"],
  ["الفيفا تعلن قرارا جديدا", "fifa"],
  ["اليويفا تعلن قرعة جديدة", "uefa"],
  ["الكاف يعلن موعد البطولة", "caf"],
  // Latin path untouched.
  ["FIFA announces a new decision today", "fifa"],
  ["UEFA confirms the draw for the next round", "uefa"],
  // No org named: falls through to the team-pair identity (unchanged).
  ["ليفربول يفوز على تشيلسي بهدفين نظيفين", "تشيلسي|ليفربول"],
];
for (const [title, want] of cases) {
  const got = storyEntity(title, title);
  check(`storyEntity ${want ?? "null"}: ${title.slice(0, 30)}…`, got === want, `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
