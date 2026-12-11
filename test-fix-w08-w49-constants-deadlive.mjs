// test-fix-w08-w49-constants-deadlive.mjs — Round-3 w08 regression test
// for w49-F02 (checkPublishFreshness hardcodes the publish age limits
// 30/240 instead of BREAKING_MAX_AGE_MIN / SLOT_MAX_AGE_MIN) and
// w49-F04 (postPickedItem declares `const live = isLive(env)` that is
// never read, then shadows it with the fact-gate result).
// The behaviour is identical today (values coincide); the regression
// surface is the source itself: the literals must be gone and the dead
// declaration must be gone, with the live behaviour unchanged.
// Run: node test-fix-w08-w49-constants-deadlive.mjs
import { readFileSync } from "node:fs";
import { checkPublishFreshness } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const now = Date.now();
const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
const pick = (minAgo) => ({ title: "خبر عاجل", description: "وصف", pubDate: iso(minAgo) });

// ---------- w49-F02: behaviour unchanged, literals gone ----------
check("F02 breaking 29 min still publishes", checkPublishFreshness(pick(29), true, now, []).ok === true);
check("F02 breaking 31 min still publish-stale", checkPublishFreshness(pick(31), true, now, []).ok === false);
check("F02 normal 239 min still publishes", checkPublishFreshness(pick(239), false, now, []).ok === true);
check("F02 normal 241 min still publish-stale", checkPublishFreshness(pick(241), false, now, []).ok === false);
check("F02 literal limit line is gone", !src.includes("const limitMin = isBreaking ? 30 : 240;"));
check("F02 literal log line is gone", !src.includes("opts.breakingRewrite ? 30 : 240"));
check("F02 named constants are used", src.includes("const limitMin = isBreaking ? BREAKING_MAX_AGE_MIN : (opts.tech ? TECH_SLOT_MAX_AGE_MIN : SLOT_MAX_AGE_MIN);"));

// ---------- w49-F04: dead `live` gone, the shadow untouched ----------
// postPickedItem's dead declaration sat between the meta line and the
// MATCH-DEDUP comment. The count is scoped to postPickedItem's own
// span (other functions legitimately declare their own `live`, and
// siblings keep adding sites — a global count would be brittle).
const ppiStart = src.indexOf("async function postPickedItem(");
const ppiEnd = src.indexOf("\nasync function runBurst(", ppiStart);
const ppi = ppiStart >= 0 && ppiEnd > ppiStart ? src.slice(ppiStart, ppiEnd) : "";
check("F04 dead declaration block is gone",
  !src.includes("const meta = CATEGORY_META[category];\n  const live = isLive(env);\n  // MATCH-DEDUP"));
check("F04 no `const live = isLive(env)` remains inside postPickedItem",
  ppi !== "" && !ppi.includes("const live = isLive(env);"),
  "postPickedItem span found=" + (ppi !== ""));
check("F04 the fact-gate shadow still exists",
  src.includes("const live = await checkLiveMatchFacts(env, parsed.headline, parsed.body, picked, Date.now(), base);"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
