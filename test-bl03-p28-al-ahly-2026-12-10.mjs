// test-bl03-p28-al-ahly-2026-12-10.mjs — BL-03 P2-8: one canonical id
// for Al Ahly (11 map values, phrases unchanged). A mixed-script title
// naming Al Ahly in both scripts must yield exactly ONE team; a
// genuine mixed-script two-team title must still yield two.
//   node test-bl03-p28-al-ahly-2026-12-10.mjs   (exit 0 = all pass)
import { extractStoryTeams, clubNameIndex, MATCH_TEAMS_AR } from "./worker.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

{
  // Mixed-script Al Ahly (men): EN "al ahly" + AR "الاهلي" -> one id.
  const teams = extractStoryTeams("Al Ahly beat الاهلي اليوم");
  check("mixed-script Al Ahly -> exactly 1 team (الاهلي)",
    teams.length === 1 && teams[0] === "الاهلي", JSON.stringify(teams));
}
{
  // "الاهلي المسري" alone -> الاهلي (the value, not the spelling, is fixed).
  const teams = extractStoryTeams("الاهلي المسري يفوز اليوم");
  check("'الاهلي المسري' alone -> الاهلي",
    teams.length === 1 && teams[0] === "الاهلي", JSON.stringify(teams));
}
{
  // Mixed-script Al Ahly women -> exactly 1 team (الاهلي للسيدات|w).
  const teams = extractStoryTeams("Al Ahly women beat الاهلي للسيدات اليوم");
  check("mixed-script Al Ahly women -> exactly 1 team (الاهلي للسيدات|w)",
    teams.length === 1 && teams[0] === "الاهلي للسيدات|w", JSON.stringify(teams));
}
{
  // Regression guard for the rejected AR-guard: a genuine mixed-script
  // two-team title must still yield TWO teams.
  const teams = extractStoryTeams("Real Madrid beat الهلال في المباراة الودية");
  check("genuine mixed-script two-team title -> still 2 teams",
    teams.length === 2 && teams.includes("ريال مدريد") && teams.includes("الهلال"),
    JSON.stringify(teams));
}
{
  // Control: English-only Al Ahly -> الاهلي (was الاهلي المسري).
  const teams = extractStoryTeams("Al Ahly win their opening match today");
  check("English-only Al Ahly -> الاهلي",
    teams.length === 1 && teams[0] === "الاهلي", JSON.stringify(teams));
}

// BL-03 P2-8 follow-up §4.4 — REQUIRED three-part assertion (unified
// design): the AR second feed is wired, and the folded-word guards hold.
{
  const FOLDED = ["السمالك", "المسري", "النسر"];
  const idx = clubNameIndex();
  // (1) Positive: the ("الاهلي","المصري") entry is in the built index.
  let hasAhly = false;
  for (const arr of idx.values()) {
    for (const e of arr) {
      if (e.table.length === 2 && e.table[0] === "الاهلي" && e.table[1] === "المصري") hasAhly = true;
    }
  }
  check("clubNameIndex contains (\"الاهلي\",\"المصري\") entry", hasAhly);
  // (2) No folded replacement: no stored entry's table contains a folded word.
  let foldedFound = null;
  for (const arr of idx.values()) {
    for (const e of arr) {
      for (const w of e.table) if (FOLDED.includes(w)) foldedFound = w;
    }
  }
  check("no stored index entry table contains a folded word", foldedFound === null, JSON.stringify(foldedFound));
  // (3) No multi-word AR phrase key contains "السمالك" or "النسر".
  let badKey = null;
  for (const [phrase] of MATCH_TEAMS_AR) {
    const base = String(phrase).split("|")[0].replace(/ للسيدات$/, "").trim();
    const words = base.split(/\s+/).filter(Boolean);
    if (words.length >= 2 && words.some((w) => w === "السمالك" || w === "النسر")) badKey = phrase;
  }
  check("no multi-word MATCH_TEAMS_AR phrase key contains السمالك/النسر", badKey === null, JSON.stringify(badKey));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
