// test-w09-w59-F04-2026-12-01.mjs — w59-F04 (residual 2 only): a city
// word must not stand in for the person in a person-centric story —
// two different signings by the same club must not collapse to one
// identity. Adds doha/cairo/rome/amsterdam/seville/naples to
// STORY_SUBJECT_STOP. (Residual 1, Spezia club-as-subject, needs
// team-table expansion and is out of scope here.)
//   node test-w09-w59-F04-2026-12-01.mjs   (exit 0 = all pass)
// BL-03 (10 Dec 2026): Cairo expectation updated for the P2-8 canonical id.
import { storySubject, extractStoryIdentity } from "./worker.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

// Brief-verbatim subject leak (storySubject -> "doha" on pristine main).
check("subject of 'Al Hilal sign Mbappe in Doha' is mbappe, not doha",
  storySubject("Al Hilal sign Mbappe in Doha", "الهلال") === "mbappe",
  JSON.stringify(storySubject("Al Hilal sign Mbappe in Doha", "الهلال")));
// Identity level: two different signings in the same city must differ.
{
  const a = extractStoryIdentity("Mbappe joins Al Hilal in Doha", "");
  const b = extractStoryIdentity("Haaland joins Al Hilal in Doha", "");
  check("Doha: two signings, same club -> distinct identities", a && b && a !== b, JSON.stringify({ a, b }));
  check("Doha: Mbappe signing carries mbappe as subject", a === "الهلال|transfer|mbappe", JSON.stringify(a));
}
{
  const a = extractStoryIdentity("Vlahovic joins Juventus in Rome", "");
  check("Rome: subject is vlahovic, not rome", a === "يوفنتوس|transfer|vlahovic", JSON.stringify(a));
}
{
  const a = extractStoryIdentity("Mbappe joins Al Ahly in Cairo", "");
  check("Cairo: subject is mbappe, not cairo", a === "الاهلي|transfer|mbappe", JSON.stringify(a)); // BL-03 P2-8: canonical Al Ahly id is now "الاهلي"
}
{
  const a = extractStoryIdentity("Saka joins Ajax in Amsterdam", "");
  check("Amsterdam: subject is saka, not amsterdam", a && a.endsWith("|saka"), JSON.stringify(a));
}
// Control: a name-last title already yields the name.
check("control 'Al Hilal confirm Mbappe signing' -> mbappe",
  extractStoryIdentity("Al Hilal confirm Mbappe signing", "") === "الهلال|transfer|mbappe",
  JSON.stringify(extractStoryIdentity("Al Hilal confirm Mbappe signing", "")));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
