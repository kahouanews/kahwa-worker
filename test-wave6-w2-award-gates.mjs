// Regression test for Wave 6 W2 P1-1/P1-2/P1-3 (kahwa-worker worker.js):
// P1-1: checkAwardNames digit-claim fallback re-picks the pre-XI
//   scene-setting number ("شارك 5 لاعبين …" before تشكيل) as the count claim,
//   failing a correct XI post with award:count-claimed-5-named-11.
// P1-2: AWARD_COUNT_RES has no word counts 7-11, so "سبعة / أحد عشر لاعبين"
//   falls through to the dual pattern and is misread as TWO.
// P1-3: extractSourceRatings / checkTopRatedClaim parse ratings to ONE
//   decimal, so a true 9.69 vs 9.60 collapses to a false tie.
// Usage: node test-wave6-w2-award-gates.mjs
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import {
  checkAwardNames, extractSourceRatings, checkTopRatedClaim,
} from "./worker.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const names11 = ["Alisson Becker", "Trent Alexander-Arnold", "Bukayo Saka", "William Saliba", "Josko Gvardiol", "Declan Rice", "Jude Bellingham", "Martin Odegaard", "Mohamed Salah", "Erling Haaland", "Kylian Mbappé"];
const ar11 = "أليسون بيكر، ترينت ألكسندر أرنولد، بوكايو ساكا، ويليام ساليبا، يوشكو غفارديول، ديكلان رايس، جود بيلينغهام، مارتن أوديغارد، محمد صلاح، إرلينغ هالاند، كيليان مبابي";
const src11 = { title: "UEFA Team of the Week: " + names11.join(", "), description: "UEFA Team of the Week for matchday 5.", pubDate: "2026-11-28T10:00:00Z" };
const H = "التشكيلة المثالية للأسبوع حسب اليويفا الرسمية";
const isCountFail = (r) => r && r.ok === false && r.reason === "award-count";

// P1-1: pre-XI scene-setting number must be IGNORED (no digit claim).
{
  const r = checkAwardNames(H, "شارك 5 لاعبين من الفريق في المباراة. تضم التشكيلة المثالية للأسبوع: " + ar11, src11);
  check("P1-1 scene-setting 5 before تشكيل is not the count claim", !isCountFail(r), JSON.stringify(r));
  const r2 = checkAwardNames(H, "تضم التشكيلة المثالية للأسبوع: " + ar11, src11);
  check("P1-1 control (no scene number) also passes the count gate", !isCountFail(r2), JSON.stringify(r2));
  // Genuine bare dual (no digits anywhere) must still claim 2.
  const src2 = { title: "UEFA Team of the Week: Mohamed Salah, Kylian Mbappé", description: "UEFA Team of the Week.", pubDate: "2026-11-28T10:00:00Z" };
  const rD = checkAwardNames(H, "تضم التشكيلة المثالية للأسبوع لاعبان: محمد صلاح، كيليان مبابي", src2);
  check("P1-1 genuine bare dual لاعبان still claims 2", rD.ok === true, JSON.stringify(rD));
}

// P1-2: word counts 7-11 must claim their value, never 2.
{
  const names7 = names11.slice(0, 7), ar7 = ar11.split("، ").slice(0, 7).join("، ");
  const src7 = { title: "UEFA Team of the Week: " + names7.join(", "), description: "UEFA Team of the Week for matchday 5.", pubDate: "2026-11-28T10:00:00Z" };
  const r7 = checkAwardNames(H, "تضم التشكيلة المثالية للأسبوع سبعة لاعبين: " + ar7, src7);
  check("P1-2 سبعة لاعبين claims 7 (not 2)", !isCountFail(r7), JSON.stringify(r7));
  const r11 = checkAwardNames(H, "تضم التشكيلة المثالية للأسبوع أحد عشر لاعبا: " + ar11, src11);
  check("P1-2 أحد عشر لاعبا claims 11 (not 2)", !isCountFail(r11), JSON.stringify(r11));
  const r8 = checkAwardNames(H, "تضم التشكيلة المثالية للأسبوع ثمانية لاعبين: " + ar11.split("، ").slice(0, 8).join("، "), { title: "UEFA Team of the Week: " + names11.slice(0, 8).join(", "), description: "UEFA Team of the Week.", pubDate: "2026-11-28T10:00:00Z" });
  check("P1-2 ثمانية لاعبين claims 8 (not 2)", !isCountFail(r8), JSON.stringify(r8));
  // Existing 3-6 behaviour preserved.
  const names3 = names11.slice(0, 3), ar3 = ar11.split("، ").slice(0, 3).join("، ");
  const src3 = { title: "UEFA Team of the Week: " + names3.join(", "), description: "UEFA Team of the Week.", pubDate: "2026-11-28T10:00:00Z" };
  const r3 = checkAwardNames(H, "تضم التشكيلة المثالية للأسبوع ثلاثة لاعبين: " + ar3, src3);
  check("P1-2 control ثلاثة لاعبين still claims 3 and passes", r3.ok === true, JSON.stringify(r3));
}

// P1-3: two-decimal ratings must not collapse to a false tie.
{
  const ratings = new Map(extractSourceRatings("Mbappé 9.69, Isak 9.60, Bellingham 8.90"));
  check("P1-3 extractSourceRatings keeps 9.69", ratings.get("mbappe")?.rating === 9.69, JSON.stringify([...ratings]));
  check("P1-3 extractSourceRatings keeps 9.60 distinct", ratings.get("isak")?.rating === 9.6 && ratings.get("mbappe")?.rating !== ratings.get("isak")?.rating, JSON.stringify([...ratings]));
  const itemR = { title: "Team of the Week ratings", description: "Mbappé 9.69, Isak 9.60, Bellingham 8.90", pubDate: "2026-11-28T10:00:00Z" };
  const r = checkTopRatedClaim("الأعلى تقييماً حسب سوفاسكور: كيليان مبابي (9.6)", "الأعلى تقييماً حسب سوفاسكور: كيليان مبابي (9.6)", itemR);
  // Fixed verdict: NOT a tie any more (9.69 vs 9.60 are distinct). The
  // draft's value itself is off (9.6 vs source 9.69), so it fails on
  // VALUE — the gate's pre-existing exact-value strictness, not a tie.
  // Whether a 1-decimal rounding should be tolerated is a separate
  // design question, not part of this fix.
  check("P1-3 sole-top 9.69 vs 9.60 is not a tie", r.ok === false && JSON.stringify(r.bad).includes("toprated-value"), JSON.stringify(r));
  const r2 = checkTopRatedClaim("الأعلى تقييماً حسب سوفاسكور: كيليان مبابي (9.69)", "الأعلى تقييماً حسب سوفاسكور: كيليان مبابي (9.69)", itemR);
  check("P1-3 draft claiming (9.69) is value-checked and passes", r2.ok === true, JSON.stringify(r2));
  // A genuine tie at two decimals must still fail (tie arm intact).
  const itemTie = { title: "Team of the Week ratings", description: "Mbappé 9.69, Isak 9.69, Bellingham 8.90", pubDate: "2026-11-28T10:00:00Z" };
  const r3 = checkTopRatedClaim("الأعلى تقييماً حسب سوفاسكور: كيليان مبابي (9.69)", "الأعلى تقييماً حسب سوفاسكور: كيليان مبابي (9.69)", itemTie);
  check("P1-3 true tie 9.69 vs 9.69 still fails", r3.ok === false && JSON.stringify(r3.bad).includes("toprated-tie"), JSON.stringify(r3));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
