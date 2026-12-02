// test-w6w34-template-sched-2026-12-01.mjs — templateText arabic gate +
// schedWebhooks non-object guard regression test (wave 6 agent w6w34,
// 1 Dec 2026).
//
// Prior findings fixed here (all re-verified STILL LIVE on main 5a39d342
// with exact live bytes before the fix):
// - Q-004 Fix 6 (trio-designed, CORRECTED diff hunk @@ -5753): templateText
//   had NO arabicRatio gate, so an English feed item sailed through the
//   template fallback and could ship as an English post. The one-line gate
//   existed only on improved-785a5895, never merged to main.
// - Q-003 P2-5 / kahwa-worker-w38-F01: schedWebhooks("null") returned null
//   and schedulerLegs threw TypeError on wh.latenode, losing EVERY leg
//   with no log. Fix degrades non-object JSON to {} and logs the shape
//   only (never the value — SCHED_WEBHOOKS holds webhook URLs).
// - kahwa-worker-w38-F02 / -F03 (doc-only, pinned by code review not by
//   this test): header rank numbers 9-10 -> 15-16, 1-8 -> 1-14; Buffer key
//   expiry 2026-11-27 -> 2027-11-11 (Q-003 triage).
// Run: node test-w6w34-template-sched-2026-12-01.mjs
import { templateText, schedWebhooks, schedulerLegs } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// Capture console.log lines (the worker log() writes one JSON line per event).
function withCapturedLogs(fn) {
  const logs = [];
  const orig = console.log;
  console.log = (...a) => { logs.push(a.join(" ")); };
  try { fn(); } finally { console.log = orig; }
  return logs;
}

// --- templateText: Q-004 Fix 6 arabicRatio gate (0.7, same as L1743/L2462) ---
const EN = { description: "Manchester United beat Liverpool 4-0 at Old Trafford on Saturday evening in the Premier League clash.", title: "Man Utd 4-0 Liverpool" };
const AR = { description: "حقق مانشستر يونايتد فوزا كبيرا على ليفربول بأربعة أهداف دون رد في قمة الدوري الإنجليزي الممتاز مساء السبت.", title: "مانشستر يونايتد يهزم ليفربول" };
check("EN feed item is gated to '' (was shipped verbatim)", templateText(EN) === "", JSON.stringify(templateText(EN)).slice(0, 60));
check("AR feed item still passes through", /مانشستر/.test(templateText(AR)), JSON.stringify(templateText(AR)).slice(0, 60));
check("empty item returns '' (was undefined)", templateText({}) === "");
check("AR title fallback kept when description empty",
  templateText({ description: "", title: "مانشستر يونايتد يهزم ليفربول في القمة" }) === "مانشستر يونايتد يهزم ليفربول في القمة");
check("EN title fallback gated to ''",
  templateText({ description: "", title: "Man Utd beat Liverpool" }) === "");
check("mostly-AR text with Latin FIFA/UEFA names kept",
  templateText({ description: "أعلن الاتحاد الدولي لكرة القدم FIFA عن موعد قرعة كأس العالم المقبلة التي ستقام في الصيف" }).includes("FIFA"));
check("mostly-EN text with a few Arabic words gated to ''",
  templateText({ description: "Manchester United won the match and the fans celebrated in the stadium مباراة جميلة" }) === "");
check("ratio exactly 0.7 (7 AR + 3 Latin letters) is kept",
  templateText({ description: "ااااااا abc" }) === "ااااااا abc");
check("ratio 0.6 (6 AR + 4 Latin letters) is gated to ''",
  templateText({ description: "اااااا abcd" }) === "");
check("digits-only body is gated to '' (ratio 0)",
  templateText({ description: "123456789012345678901234567890" }) === "");

// --- schedWebhooks: Q-003 P2-5 non-object guard + sched_webhooks_bad log ---
check("unset -> {}", JSON.stringify(schedWebhooks({})) === "{}");
check("malformed JSON -> {} + logs parse failure",
  (() => { const logs = withCapturedLogs(() => { if (JSON.stringify(schedWebhooks({ SCHED_WEBHOOKS: "{bad" })) !== "{}") throw new Error("not {}"); });
    return logs.length === 1 && logs[0].includes("sched_webhooks_bad") && logs[0].includes("parse"); })());
check("'null' -> {} + logs got:null (was null, crashed schedulerLegs)",
  (() => { let v; const logs = withCapturedLogs(() => { v = schedWebhooks({ SCHED_WEBHOOKS: "null" }); });
    return v && typeof v === "object" && JSON.stringify(v) === "{}" && logs.length === 1 && logs[0].includes('"got":"null"'); })());
check("'42' -> {} + logs got:number",
  (() => { let v; const logs = withCapturedLogs(() => { v = schedWebhooks({ SCHED_WEBHOOKS: "42" }); });
    return JSON.stringify(v) === "{}" && logs.length === 1 && logs[0].includes('"got":"number"'); })());
check("string value -> {} and the secret-shaped value is NEVER logged",
  (() => { let v; const logs = withCapturedLogs(() => { v = schedWebhooks({ SCHED_WEBHOOKS: '"SECRET-VALUE-456"' }); });
    return JSON.stringify(v) === "{}" && logs.length === 1 && !logs[0].includes("SECRET-VALUE-456"); })());
check("malformed JSON containing a secret substring is NEVER logged",
  (() => { let v; const logs = withCapturedLogs(() => { v = schedWebhooks({ SCHED_WEBHOOKS: '{bad "SECRET-VALUE-123"}' }); });
    return JSON.stringify(v) === "{}" && logs.length === 1 && !logs[0].includes("SECRET-VALUE-123"); })());
check("array passes through unchanged (benign per Q-003 NOTES)",
  Array.isArray(schedWebhooks({ SCHED_WEBHOOKS: "[]" })));
check("valid webhook JSON passes through",
  schedWebhooks({ SCHED_WEBHOOKS: '{"latenode":"https://example.invalid/hook","albato_news":"https://example.invalid/a"}' }).latenode === "https://example.invalid/hook");

// --- schedulerLegs: the chain survives a bad SCHED_WEBHOOKS value ---
// 18 legs since 2 Dec 2026: rank 17 BrightBean appended (was 17).
check("schedulerLegs('null') builds all 18 legs (was TypeError)",
  (() => { const legs = schedulerLegs({ SCHED_WEBHOOKS: "null" });
    return legs.length === 18 && legs.map((l) => l.rank).join(",") === "0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17"
      && new Set(legs.map((l) => l.id)).size === 18; })());
check("schedulerLegs({}) builds 18 legs, graph-api rank 0, latenode empty URL",
  (() => { const legs = schedulerLegs({});
    return legs.length === 18 && legs[0].id === "graph-api" && legs.find((l) => l.id === "latenode").webhookUrl === ""; })());
check("schedulerLegs honours webhook JSON (latenode/albato/ifttt)",
  (() => { const legs = schedulerLegs({ SCHED_WEBHOOKS: JSON.stringify({ latenode: "https://example.invalid/l", albato_sports: "https://example.invalid/as", ifttt: "https://example.invalid/i" }) });
    return legs.find((l) => l.id === "latenode").webhookUrl === "https://example.invalid/l"
      && legs.find((l) => l.id === "albato").webhookUrlByPage.sports === "https://example.invalid/as"
      && legs.find((l) => l.id === "ifttt").webhookUrlByPage.news === "https://example.invalid/i"; })());
check("schedulerLegs falls back to env webhook vars when JSON is empty",
  schedulerLegs({ SCHED_WEBHOOKS: "{}", LATENODE_WEBHOOK_URL: "https://env.invalid/l" })
    .find((l) => l.id === "latenode").webhookUrl === "https://env.invalid/l");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
