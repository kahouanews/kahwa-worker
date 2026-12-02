// Regression tests: w61-F03 — bare "inter" in BREAKING_BIG_CLUBS matched
// inside "winter" / "international" / "interview" / "interim", so a title
// with no big club named earned phantom +10 "big-club" (breaking scorer)
// and +5 "club-team" (slot scorer). Latin club names now match as whole
// words via slotTermMatches (the w46-F01 rule); Arabic names keep substring
// matching (affixation requires it). Values (+10/+5) and thresholds
// untouched. The Arabic "إنتر"-in-"إنترناشيونال" shape is NOT changed
// (unverified, no live probe) — only the verified Latin cases are fixed.
// Run: node tests/test-perfile-fix-w11-r3-w61-F03.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function loadWorker() {
  const src = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "w61f03-test-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { scoreBreakingItem };\n");
  return import(pathToFileURL(file).href);
}
const { scoreBreakingItem, scoreSlotItem } = await loadWorker();

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const bScore = (title, description = "") => scoreBreakingItem({ title, description });
const sScore = (title, description = "") => scoreSlotItem({ title, description });
const noBigClub = (r) => !r.reasons.includes("big-club");
const noClubTeam = (r) => !r.reasons.includes("club-team");

// --- Brief case + Latin false positives (breaking scorer) ---
let r = bScore("Winter break plans for Premier League clubs");
check("\"Winter break plans for Premier League clubs\" scores 10, no big-club", r.score === 10 && noBigClub(r), JSON.stringify(r));
r = bScore("International break: England squad news");
check("\"International break: England squad news\" scores 10 (national-team only), no big-club", r.score === 10 && noBigClub(r) && r.reasons.includes("national-team"), JSON.stringify(r));
r = bScore("Interview: England boss on title race");
check("\"Interview: England boss on title race\" scores 20 (title-race + national-team), no big-club", r.score === 20 && noBigClub(r) && r.reasons.includes("national-team"), JSON.stringify(r));
r = bScore("Interim manager appointed at Everton");
check("\"Interim manager appointed at Everton\" scores 20 (manager only), no big-club", r.score === 20 && noBigClub(r) && r.reasons.includes("manager"), JSON.stringify(r));
r = bScore("Winter transfer window opens for Premier League clubs");
check("\"Winter transfer window opens for Premier League clubs\" scores 10, no big-club", r.score === 10 && noBigClub(r), JSON.stringify(r));

// --- Real "Inter" still counts (breaking scorer) ---
r = bScore("Inter Milan win Serie A derby");
check("\"Inter Milan win Serie A derby\" still 30 with big-club", r.score === 30 && r.reasons.includes("big-club"), JSON.stringify(r));
r = bScore("Inter-Milan derby ends level");
check("\"Inter-Milan derby ends level\" still earns big-club (hyphen boundary)", r.reasons.includes("big-club"), JSON.stringify(r));
r = bScore("Milan derby: Inter host AC Milan");
check("\"Milan derby: Inter host AC Milan\" still earns big-club", r.reasons.includes("big-club"), JSON.stringify(r));
r = bScore("Winter transfer window: Real Madrid target striker");
check("\"Winter transfer window: Real Madrid target striker\" still earns big-club via Real Madrid", r.score === 10 && r.reasons.includes("big-club"), JSON.stringify(r));

// --- Other Latin clubs still match (breaking scorer) ---
r = bScore("Real Madrid beat Barcelona in El Clasico");
check("\"Real Madrid beat Barcelona in El Clasico\" still earns big-club", r.reasons.includes("big-club"), JSON.stringify(r));
r = bScore("PSG win Ligue 1 title");
check("\"PSG win Ligue 1 title\" still earns big-club", r.reasons.includes("big-club"), JSON.stringify(r));
r = bScore("Bayern Munich win Bundesliga");
check("\"Bayern Munich win Bundesliga\" still earns big-club", r.reasons.includes("big-club"), JSON.stringify(r));

// --- Arabic names keep substring matching (breaking scorer) ---
r = bScore("إنتر ميلان يفوز بالديربي");
check("Arabic \"إنتر ميلان يفوز بالديربي\" still 20 with big-club", r.score === 20 && r.reasons.includes("big-club"), JSON.stringify(r));
r = bScore("ريال مدريد يفوز بالكلاسيكو");
check("Arabic \"ريال مدريد يفوز بالكلاسيكو\" still earns big-club", r.reasons.includes("big-club"), JSON.stringify(r));

// --- Slot scorer: same list, same trap ---
r = sScore("Winter break plans for Premier League clubs");
check("SLOT \"Winter break plans for Premier League clubs\" scores 0, no club-team", r.score === 0 && noClubTeam(r), JSON.stringify(r));
r = sScore("International break plans for clubs");
check("SLOT \"International break plans for clubs\" scores 0, no club-team", r.score === 0 && noClubTeam(r), JSON.stringify(r));
r = sScore("Interview with the manager: winter plans");
check("SLOT \"Interview with the manager: winter plans\" scores 0, no club-team", r.score === 0 && noClubTeam(r), JSON.stringify(r));
r = sScore("Inter Milan win Serie A derby");
check("SLOT \"Inter Milan win Serie A derby\" still 20 with club-team", r.score === 20 && r.reasons.includes("club-team"), JSON.stringify(r));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
