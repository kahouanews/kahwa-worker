// test-fix-w18-w21-f02.mjs — fix-everything slice w18, brief kahwa-worker-w21-F02:
// checkFactDate's noun link must not fire on substring false positives
// (bank/urban/band/banner, unsigned, unnamed, renewable, borne/reborn,
// courted/courtyard) while the deliberate stems keep matching their
// inflections. Run: node test-fix-w18-w21-f02.mjs
import { bgEnWordHit, checkFactDate } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// Word matrix (brief's cases)
const no = [
  ["ban", "the bank announced its results"], ["ban", "urban development bank"],
  ["ban", "the band played on"], ["ban", "a banner year"], ["ban", "the banquet hall"],
  ["signed", "the unsigned player trained"], ["named", "the unnamed source said"],
  ["renew", "renewable energy deal"], ["born", "borne by the wind"],
  ["born", "reborn as a star"], ["court", "he courted controversy"],
  ["court", "the courtyard was full"], ["appoint", "he was disappointed"],
];
for (const [w, s] of no) check(`no link: "${w}" in "${s}"`, bgEnWordHit(s, w) === false);
const yes = [
  ["ban", "he was banned for two games"], ["ban", "the ban stands"], ["ban", "transfer bans apply"],
  ["signed", "he signed a new deal"], ["named", "he was named captain"],
  ["named as", "named as captain"], ["renew", "the club renewed his contract"],
  ["renew", "a contract renewal"], ["born", "he was born in 1990"],
  ["court", "the court ruled today"], ["diagnos", "a terminal diagnosis"],
  ["retir", "he retired in June"], ["injur", "an injury kept him out"],
  ["sentenc", "he was sentenced"], ["contract extension", "signed a contract extension"],
  ["new contract", "signed a new contract"], ["transfer", "a transfer deal"],
];
for (const [w, s] of yes) check(`link: "${w}" in "${s}"`, bgEnWordHit(s, w) === true);

// End-to-end: bank + November must NOT license a November suspension marker
// (the إيقاف entry's EN list contains "ban"; "bank" used to link it).
const item = (desc) => ({ title: "News story", description: desc, pubDate: "2026-11-28T10:00:00Z" });
const draft = "تم إيقاف اللاعب في نوفمبر الجاري";
const bankSrc = checkFactDate(draft, "", item("The bank announced its November results."));
check("bank+November does not license (unsupported, not ok)", bankSrc.ok === false && bankSrc.why === "fact_month_unsupported", JSON.stringify(bankSrc));
const banSrc = checkFactDate(draft, "", item("He was banned in November after the incident."));
check("banned+November still licenses", banSrc.ok === true, JSON.stringify(banSrc));

// Contract-renewal end-to-end: renewable must not license, renewed must
const draftC = "تم تجديد عقد اللاعب في نوفمبر الجاري";
const renewSrc = checkFactDate(draftC, "", item("The club's renewable energy deal was signed in November."));
check("renewable+November does not license", renewSrc.ok === false && renewSrc.why === "fact_month_unsupported", JSON.stringify(renewSrc));
const renewedSrc = checkFactDate(draftC, "", item("The club renewed his contract in November."));
check("renewed+November still licenses", renewedSrc.ok === true, JSON.stringify(renewedSrc));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
