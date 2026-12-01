// test-w09-w58-F03-2026-12-01.mjs — w58-F03: ban, arrest and award
// are person-centric classes, so two different people with the same
// entity and class within 72 h must get distinct identities instead
// of collapsing (the second story would otherwise be over-blocked).
//   node test-w09-w58-F03-2026-12-01.mjs   (exit 0 = all pass)
import { extractStoryIdentity } from "./worker.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

// Ban: two different players banned, same club, same week.
{
  const a = extractStoryIdentity("Arsenal defender Gabriel banned for three matches", "");
  const b = extractStoryIdentity("Arsenal midfielder Rice banned for two matches", "");
  check("ban: two players, same club -> distinct identities", a && b && a !== b, JSON.stringify({ a, b }));
}
// Arrest: two different people arrested, same org.
{
  const a = extractStoryIdentity("FIFA official Blatter arrested in corruption probe", "");
  const b = extractStoryIdentity("FIFA official Valcke arrested in ticket probe", "");
  check("arrest: two people, same org -> distinct identities", a && b && a !== b, JSON.stringify({ a, b }));
}
// Award: two awards from one org to two people.
{
  const a = extractStoryIdentity("Player of the Month: Real Madrid star Mbappe", "");
  const b = extractStoryIdentity("Player of the Month: Real Madrid star Bellingham", "");
  check("award: two people, same org -> distinct identities", a && b && a !== b, JSON.stringify({ a, b }));
}
// Control: the same person reworded still collapses to one identity.
{
  const a = extractStoryIdentity("Arsenal defender Gabriel banned for three matches", "");
  const b = extractStoryIdentity("Arsenal defender Gabriel handed three-match ban", "");
  check("control: same person reworded still collapses", a && b && a === b, JSON.stringify({ a, b }));
}
// Control: death and cyberattack stay non-person (org-level events).
{
  const a = extractStoryIdentity("FIFA mourns death of former president Havelange", "");
  const b = extractStoryIdentity("FIFA mourns death of former referee Collina", "");
  check("control: death stays non-person (same identity)", a && b && a === b, JSON.stringify({ a, b }));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
