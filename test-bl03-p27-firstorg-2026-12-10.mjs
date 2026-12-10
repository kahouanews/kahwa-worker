// test-bl03-p27-firstorg-2026-12-10.mjs — BL-03 P2-7a + P2-7b:
// (a) firstOrgId padded branch: check BOTH neighbours instead of
// baking the space into the needle — a padded alias preceded by
// punctuation ("(CAF") must resolve, and in-word hits ("xcaf") must
// still miss.
// (b) firstOrgId: flatten line breaks in the view — a multi-word
// alias folded across a line break ("كأس\nالعالم") must resolve.
// Bare Arabic matching is deliberate and unchanged: prefix-glued
// matches ("والكاف") still resolve, bare line-start matches still do.
//   node test-bl03-p27-firstorg-2026-12-10.mjs   (exit 0 = all pass)
import { firstOrgId, STORY_ORGS_EN, STORY_ORGS_AR, normLatin, normArKey } from "./worker.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

// Replicate the storyEntity callers' padding exactly.
const enView = (title) => " " + normLatin(title) + " ";
const arView = (title) => normArKey(title);

// ---------- P2-7a: two-sided boundary check (EN, padded) ----------
check("'(CAF announces' -> caf (leading punctuation)",
  firstOrgId(enView("(CAF announces"), true, STORY_ORGS_EN) === "caf",
  JSON.stringify(firstOrgId(enView("(CAF announces"), true, STORY_ORGS_EN)));
check("'CAF, announces' -> caf (trailing punctuation, unchanged)",
  firstOrgId(enView("CAF, announces"), true, STORY_ORGS_EN) === "caf");
check("'CAF wins' -> caf (unchanged)",
  firstOrgId(enView("CAF wins"), true, STORY_ORGS_EN) === "caf");
check("'xcaf wins' -> null (in-word hit still misses)",
  firstOrgId(enView("xcaf wins"), true, STORY_ORGS_EN) === null,
  JSON.stringify(firstOrgId(enView("xcaf wins"), true, STORY_ORGS_EN)));
check("'CAF: announces' -> caf (unchanged)",
  firstOrgId(enView("CAF: announces"), true, STORY_ORGS_EN) === "caf");
check("'the fa cup' -> fa (unchanged)",
  firstOrgId(enView("the fa cup"), true, STORY_ORGS_EN) === "fa",
  JSON.stringify(firstOrgId(enView("the fa cup"), true, STORY_ORGS_EN)));
check("':CAF announces' -> caf (leading colon)",
  firstOrgId(enView(":CAF announces"), true, STORY_ORGS_EN) === "caf",
  JSON.stringify(firstOrgId(enView(":CAF announces"), true, STORY_ORGS_EN)));
check("'Cafe owner meets FIFA boss' -> fifa (no caf substring match)",
  firstOrgId(enView("Cafe owner meets FIFA boss"), true, STORY_ORGS_EN) === "fifa",
  JSON.stringify(firstOrgId(enView("Cafe owner meets FIFA boss"), true, STORY_ORGS_EN)));

// ---------- P2-7b: line-break flattening (AR, bare) ----------
check("'كأس\\nالعالم يعلن' -> worldcup",
  firstOrgId(arView("كأس\nالعالم يعلن"), false, STORY_ORGS_AR) === "worldcup",
  JSON.stringify(firstOrgId(arView("كأس\nالعالم يعلن"), false, STORY_ORGS_AR)));
check("'دوري أبطال\\nأوروبا يعلن' -> championsleague",
  firstOrgId(arView("دوري أبطال\nأوروبا يعلن"), false, STORY_ORGS_AR) === "championsleague",
  JSON.stringify(firstOrgId(arView("دوري أبطال\nأوروبا يعلن"), false, STORY_ORGS_AR)));
check("'الكاف يعلن' -> caf (bare AR at line start, unchanged)",
  firstOrgId(arView("الكاف يعلن"), false, STORY_ORGS_AR) === "caf");
check("'والكاف يعلن' -> caf (prefix glue, unchanged)",
  firstOrgId(arView("والكاف يعلن"), false, STORY_ORGS_AR) === "caf",
  JSON.stringify(firstOrgId(arView("والكاف يعلن"), false, STORY_ORGS_AR)));
check("'كأس العالم يعلن' -> worldcup (no break, unchanged)",
  firstOrgId(arView("كأس العالم يعلن"), false, STORY_ORGS_AR) === "worldcup");

// ---------- P2-7b: line-break flattening (EN, padded) ----------
check("'CAF\\nannounces' -> caf (newline is a word boundary)",
  firstOrgId(enView("CAF\nannounces"), true, STORY_ORGS_EN) === "caf",
  JSON.stringify(firstOrgId(enView("CAF\nannounces"), true, STORY_ORGS_EN)));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
