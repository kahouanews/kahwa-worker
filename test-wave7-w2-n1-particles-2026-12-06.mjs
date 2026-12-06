// Regression test for Wave 7 W7-W2-N1 (kahwa-worker worker.js):
// particle surnames (van / de / der / van der / ...) break the
// award-name extractor — a correct 11-player XI draft still fails
// `award:count-claimed-11-named-10`, and the step-5 XI-set backstop
// goes blind (extractSourceXi -> null).
// Implements the trio FINAL 3/3 merged design (comparison §8, option
// (a)): segment-first, phrase grammar with frozen particle list,
// GPT tail-subset + particle-agreement dedupe (longest wins),
// drop-particles-both-sides count matcher + agreement check,
// `award:unknown-particle:<token>` fail-closed reason, CORRECTED CAP
// class (§8.4), frozen tables (§8.9).
// Usage: node test-wave7-w2-n1-particles-2026-12-06.mjs
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import {
  checkAwardNames, extractSourceXi, extractDraftXiPlayers,
  countNamedSourcePersons, awardNameMatches, awardDedupeNames,
  awardUnknownParticles, extractAwardLatinNames,
  AWARD_NAME_PARTICLES, AWARD_AR_PARTICLES,
} from "./worker.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const H = "التشكيلة المثالية للأسبوع حسب اليويفا الرسمية";
const mkSrc = (names, desc = "UEFA Team of the Week for matchday 5.") => ({
  title: "UEFA Team of the Week: " + names.join(", "),
  description: desc, pubDate: "2026-11-28T10:00:00Z",
});
const mkBody = (ar) => "تضم التشكيلة المثالية للأسبوع أحد عشر لاعبا: " + ar.join("، ");
const names11 = ["Alisson Becker", "Trent Alexander-Arnold", "Virgil van Dijk", "William Saliba", "Josko Gvardiol", "Declan Rice", "Jude Bellingham", "Martin Odegaard", "Mohamed Salah", "Erling Haaland", "Kylian Mbappé"];
const ar11 = ["أليسون بيكر", "ترينت ألكسندر أرنولد", "فيرجيل فان دايك", "ويليام ساليبا", "يوشكو غفارديول", "ديكلان رايس", "جود بيلينغهام", "مارتن أوديغارد", "محمد صلاح", "إرلينغ هالاند", "كيليان مبابي"];

// §8.9: every Latin particle has a non-empty Arabic row (tables in sync).
for (const p of AWARD_NAME_PARTICLES) {
  check(`sync table: Latin particle "${p}" has an Arabic row`, Array.isArray(AWARD_AR_PARTICLES[p]) && AWARD_AR_PARTICLES[p].length > 0);
}

// V1: probe 5 replay (UEFA TOTW, Virgil van Dijk + 10) — end to end.
{
  const src = mkSrc(names11);
  const r = checkAwardNames(H, mkBody(ar11), src);
  check("V1 probe5 full11 end-to-end {ok:true}", r.ok === true, JSON.stringify(r));
  const xi = extractSourceXi(src);
  check("V1 extractSourceXi returns 11 canonical names", xi !== null && xi.names.length === 11, JSON.stringify(xi && xi.names));
  check("V1 particles preserved: 'Virgil van Dijk'", xi !== null && xi.names.includes("Virgil van Dijk"));
  check("V1 hyphen preserved whole: 'Trent Alexander-Arnold'", xi !== null && xi.names.includes("Trent Alexander-Arnold"));
}

// V2: De Bruyne variant.
{
  const names = [...names11]; names[2] = "Kevin De Bruyne";
  const ar = [...ar11]; ar[2] = "كيفن دي بروين";
  const src = mkSrc(names);
  const r = checkAwardNames(H, mkBody(ar), src);
  check("V2 De Bruyne end-to-end {ok:true}", r.ok === true, JSON.stringify(r));
  const xi = extractSourceXi(src);
  check("V2 xi has 'Kevin de Bruyne'", xi !== null && xi.names.includes("Kevin de Bruyne"));
}

// V3: Van de Ven variant — Micky, NOT Fable's invented "Jurriën".
{
  const names = [...names11]; names[2] = "Micky van de Ven";
  const ar = [...ar11]; ar[2] = "ميكي فان دي فين";
  const src = mkSrc(names);
  const r = checkAwardNames(H, mkBody(ar), src);
  check("V3 Micky van de Ven end-to-end {ok:true}", r.ok === true, JSON.stringify(r));
  const xi = extractSourceXi(src);
  check("V3 xi has 'Micky van de Ven'", xi !== null && xi.names.includes("Micky van de Ven"));
}

// V4: Di María variant.
{
  const names = [...names11]; names[2] = "Ángel Di María";
  const ar = [...ar11]; ar[2] = "أنخل دي ماريا";
  const src = mkSrc(names);
  const r = checkAwardNames(H, mkBody(ar), src);
  check("V4 Di María end-to-end {ok:true}", r.ok === true, JSON.stringify(r));
  const xi = extractSourceXi(src);
  check("V4 xi has 'Ángel di María' (particle lowercased per §8.5)", xi !== null && xi.names.includes("Ángel di María"), JSON.stringify(xi && xi.names));
}

// V5: particle-free control ("Virgil Dijk").
// COUNT half: with the particle removed on BOTH sides the count gate
// passes (named=11) — the particle was the cause. END-TO-END half:
// the comparison's "{ok:true} end-to-end" does NOT hold, and the
// reason is execution-proven (see APPLY-RECORD.md): the step-5
// surname rule needs "dk" to match "djk" ("دايك" vs "Dijk"), which
// neither skelTokenMatch nor _skelEqOrSubseq allows (2-letter
// skeletons must be exactly equal) — a pre-existing Dutch-"ij"
// transliteration gap in xiNameMatches, OUT of §8 scope (the trio's
// §8.7 leaves the step-5 matcher unchanged). The comparison's "on
// Trent Alexander" attribution is also wrong: Trent matches — the
// baseline missing-2 were [Virgil Dijk, Martin Odegaard].
{
  const names = [...names11]; names[2] = "Virgil Dijk";
  const ar = [...ar11]; ar[2] = "فيرجيل دايك";
  const src = mkSrc(names);
  const c = countNamedSourcePersons(H, mkBody(ar), src);
  check("V5 particle-free control: count named=11", c.named === 11 && c.sourceCount === 11, JSON.stringify(c));
  const r = checkAwardNames(H, mkBody(ar), src);
  check("V5 end-to-end is the documented dk/djk step-5 refusal (missing-1:extra-1, NOT a count failure)", r.ok === false && r.reason === "award-xi-mismatch" && JSON.stringify(r.bad) === JSON.stringify(["award:xi-mismatch:missing-1:extra-1"]), JSON.stringify(r));
}

// V6: comma-adjacency forgery — draft names only ONE of van Dijk /
// Saliba; the count refuses with the correct figure and no phantom.
{
  const src = mkSrc(names11);
  const ar10 = ar11.filter((_, i) => i !== 3); // drop Saliba
  const r = checkAwardNames(H, mkBody(ar10), src);
  check("V6 draft-minus-Saliba refuses claimed-11-named-10", r.ok === false && r.reason === "award-count" && JSON.stringify(r.bad) === JSON.stringify(["award:count-claimed-11-named-10"]), JSON.stringify(r));
  const s = extractAwardLatinNames(src);
  check("V6 no 'Dijk William' phantom in S", !s.some((n) => n.includes("Dijk William")) && !s.some((n) => n.includes("William") && n.includes("Dijk")), JSON.stringify(s));
  check("V6 S still has both real names", s.includes("Virgil van Dijk") && s.includes("William Saliba"));
}

// V7: dedupe — "Van Dijk" twice + "Virgil van Dijk" once -> union 11.
{
  const names = ["Van Dijk", "Virgil van Dijk", ...names11.filter((_, i) => i !== 2)];
  const src = mkSrc(names);
  const xi = extractSourceXi(src);
  check("V7 dedupe: union is 11, longest canonical kept", xi !== null && xi.names.length === 11 && xi.names.includes("Virgil van Dijk") && !xi.names.includes("van Dijk"), JSON.stringify(xi && xi.names));
}

// V8: unknown particle — synthetic "Jens 'z Vier" refuses with the
// named reason; ordinary prose ("Dijk met Saliba") does NOT fire.
{
  const names = [...names11]; names[2] = "Jens z Vier";
  const ar = [...ar11]; ar[2] = "ينس فير";
  const src = mkSrc(names);
  const r = checkAwardNames(H, mkBody(ar), src);
  check("V8 unknown particle refuses with award:unknown-particle:z", r.ok === false && r.bad[0] === "award:unknown-particle:z", JSON.stringify(r));
  // Prose negative: "met" is recorded but named === claimed -> no fire.
  const srcP = mkSrc(names11, "Virgil van Dijk met William Saliba after the match. UEFA Team of the Week for matchday 5.");
  const rP = checkAwardNames(H, mkBody(ar11), srcP);
  check("V8 prose 'met' does not refuse when the count is complete", rP.ok === true, JSON.stringify(rP));
  extractAwardLatinNames(srcP);
  check("V8 prose token 'met' is still recorded (observability)", awardUnknownParticles().includes("met"), JSON.stringify(awardUnknownParticles()));
}

// V9: 10-name claim (probe 10 / Wave 6 P1-2 regression guard).
{
  const names = names11.slice(0, 10);
  const ar = ar11.slice(0, 10);
  const src = mkSrc(names);
  const body = "تضم التشكيلة المثالية للأسبوع عشرة لاعبين: " + ar.join("، ");
  const r = checkAwardNames(H, body, src);
  check("V9 10-name claim with 10 names still passes", r.ok === true, JSON.stringify(r));
  check("V9 extractSourceXi is null for a 10-name source (fail open, not 11)", extractSourceXi(src) === null);
}

// V10: extractSourceXi on the V1 source — exactly 11, particles kept.
{
  const xi = extractSourceXi(mkSrc(names11));
  check("V10 xi is exactly 11 canonical names", xi !== null && xi.names.length === 11);
  check("V10 xi keeps 'Virgil van Dijk' whole", xi !== null && xi.names.includes("Virgil van Dijk"));
}

// V11: segmentation negative — "Dijk." new sentence "William Saliba".
{
  const src = { title: "UEFA Team of the Week: Virgil van Dijk. William Saliba", description: "UEFA Team of the Week for matchday 5.", pubDate: "2026-11-28T10:00:00Z" };
  const s = extractAwardLatinNames(src);
  check("V11 sentence split: two separate NAMEs, never joined", s.includes("Virgil van Dijk") && s.includes("William Saliba") && !s.some((n) => n.includes("Dijk") && n.includes("William")), JSON.stringify(s));
}

// V12: hyphen / apostrophe / Mc under the CORRECTED CAP class (§8.4).
{
  const names = ["Alisson Becker", "Trent Alexander-Arnold", "Danilo D'Ambrosio", "Paul O'Brien", "Callum McGregor", "William Saliba", "Josko Gvardiol", "Declan Rice", "Jude Bellingham", "Martin Odegaard", "Mohamed Salah"];
  const ar = ["أليسون بيكر", "ترينت ألكسندر أرنولد", "دانيلو دامبروزيو", "بول أوبراين", "كالوم ماكغريغور", "ويليام ساليبا", "يوشكو غفارديول", "ديكلان رايس", "جود بيلينغهام", "مارتن أوديغارد", "محمد صلاح"];
  const src = mkSrc(names);
  const r = checkAwardNames(H, mkBody(ar), src);
  check("V12 hyphen/apostrophe/Mc end-to-end {ok:true}", r.ok === true, JSON.stringify(r));
  const xi = extractSourceXi(src);
  for (const want of ["Trent Alexander-Arnold", "Danilo D'Ambrosio", "Paul O'Brien", "Callum McGregor"]) {
    check(`V12 canonical form kept whole: '${want}'`, xi !== null && xi.names.includes(want), JSON.stringify(xi && xi.names));
  }
}

// V13: de Jong negative — Frenkie AND Luuk count as TWO persons.
{
  const names = ["Alisson Becker", "Trent Alexander-Arnold", "Frenkie de Jong", "Luuk de Jong", "Josko Gvardiol", "Declan Rice", "Jude Bellingham", "Martin Odegaard", "Mohamed Salah", "Erling Haaland", "Kylian Mbappé"];
  const ar = ["أليسون بيكر", "ترينت ألكسندر أرنولد", "فرينكي دي يونغ", "لوك دي يونغ", "يوشكو غفارديول", "ديكلان رايس", "جود بيلينغهام", "مارتن أوديغارد", "محمد صلاح", "إرلينغ هالاند", "كيليان مبابي"];
  const src = mkSrc(names);
  const s = extractAwardLatinNames(src);
  check("V13 both de Jongs extracted as distinct names", s.includes("Frenkie de Jong") && s.includes("Luuk de Jong"), JSON.stringify(s));
  const c = countNamedSourcePersons(H, mkBody(ar), src);
  check("V13 both de Jongs counted (named=11, no collapse)", c.named === 11 && c.sourceCount === 11, JSON.stringify(c));
  const r = checkAwardNames(H, mkBody(ar), src);
  check("V13 end-to-end {ok:true}", r.ok === true, JSON.stringify(r));
}

// V14: same-particle collision — draft "فان دايك" must NOT count
// "Micky van de Ven" (the agreement check + drop-first close this).
{
  check("V14 awardNameMatches('فان دايك','Micky van de Ven') is false", awardNameMatches("فان دايك", "Micky van de Ven") === false);
  const names = [...names11]; names[2] = "Micky van de Ven";
  const src = mkSrc(names); // draft still names "فيرجيل فان دايك"
  const c = countNamedSourcePersons(H, mkBody(ar11), src);
  check("V14 van de Ven not counted for a 'فان دايك' draft (named=10)", c.named === 10, JSON.stringify(c));
}

// V15: ratings join — prose "Virgil van Dijk" + "Dijk 8.5" = one person.
// (Ratings for ALL 11 names would ALSO surface a pre-existing,
// out-of-scope ratings-extractor limit: its regex has no hyphen
// handling, so "Trent Alexander-Arnold 8.5" pairs as "Trent
// Alexander", a HEAD subset the §2 tail-subset rule rightly does not
// collapse. The V15 spec is the surname-only join; the hyphen case
// belongs to the ratings extractor, not this fix.)
{
  // (The description must not glue the rating to the title's last
  // name: "… Mbappé Dijk 8.5" would pair as "Mbappé Dijk" — the
  // ratings regex runs on the raw joined text. "Top rated: Dijk 8.5"
  // keeps the pair genuinely surname-only.)
  const src = mkSrc(names11, "Top rated: Dijk 8.5. UEFA Team of the Week for matchday 5.");
  const xi = extractSourceXi(src);
  check("V15 ratings join: union stays 11 (surname dedupes in)", xi !== null && xi.names.length === 11 && xi.names.includes("Virgil van Dijk"), JSON.stringify(xi && xi.names));
  const c = countNamedSourcePersons(H, mkBody(ar11), src);
  check("V15 count named=11 with ratings present", c.named === 11 && c.sourceCount === 11, JSON.stringify(c));
}

// V16: particle-only Arabic — a stray "فان" never counts as a person.
{
  const names = ["Alisson Becker", "Trent Alexander-Arnold", "Bukayo Saka", "William Saliba", "Josko Gvardiol", "Declan Rice", "Jude Bellingham", "Martin Odegaard", "Mohamed Salah", "Erling Haaland", "Kylian Mbappé"];
  const ar = ["أليسون بيكر", "ترينت ألكسندر أرنولد", "بوكايو ساكا", "ويليام ساليبا", "يوشكو غفارديول", "ديكلان رايس", "جود بيلينغهام", "مارتن أوديغارد", "محمد صلاح", "إرلينغ هالاند", "كيليان مبابي"];
  const src = mkSrc(names);
  const body = mkBody(ar) + ". فان لاعب مميز.";
  const c = countNamedSourcePersons(H, body, src);
  check("V16 stray 'فان' never counted (named=11)", c.named === 11, JSON.stringify(c));
  const body12 = "تضم التشكيلة المثالية للأسبوع اثنا عشر لاعبا: " + ar.join("، ") + ". فان لاعب مميز.";
  const r12 = checkAwardNames(H, body12, src);
  check("V16 a 12-claim still refuses (stray is not a 12th person)", r12.ok === false && r12.reason === "award-count", JSON.stringify(r12));
}

// V17: sentence-start capital particle — "Van Dijk ..." dedupes to one.
// COUNT half uses the standard full rendering "فيرجيل فان دايك" (the
// bare "فان دايك" cannot bridge "dk"↔"djk" under the adopted
// drop-first rule — see APPLY-RECORD.md; that is the deliberate price
// of closing the V14 conflation, not a bug in this fix).
{
  const src = { title: "Van Dijk opened the scoring. Virgil van Dijk leads the Team of the Week", description: "Team of the Week: Virgil van Dijk", pubDate: "2026-11-28T10:00:00Z" };
  const s = extractAwardLatinNames(src);
  check("V17 sentence-start 'Van Dijk' dedupes to 1 name in the set", s.length === 1 && s[0] === "Virgil van Dijk", JSON.stringify(s));
  const c = countNamedSourcePersons("فان دايك يقود الفريق", "فيرجيل فان دايك سجل هدفا", src);
  check("V17 full rendering counts 1 (named=1, sourceCount=1)", c.named === 1 && c.sourceCount === 1, JSON.stringify(c));
  check("V17 documented: bare 'فان دايك' does not match under drop-first", awardNameMatches("فان دايك", "Virgil van Dijk") === false);
}

// Apply correction — draft-XI parser: a first name that is a token of
// some team phrase ("مارتن" in "سينت مارتن") must NOT drop the player.
// A real team phrase ("ريال مدريد") and a generic ("نجم الفريق") still drop.
{
  const d = extractDraftXiPlayers(H, mkBody(ar11), names11);
  check("ODEGAARD draftXi keeps 'مارتن اوديغارد' (normTemporalAr form)", d !== null && d.includes("مارتن اوديغارد"), JSON.stringify(d));
  const dTeam = extractDraftXiPlayers(H, mkBody(ar11) + "، ريال مدريد", names11);
  check("ODEGAARD team phrase 'ريال مدريد' still dropped from draftXi", dTeam !== null && !dTeam.some((x) => x.includes("ريال")) && dTeam.length === 11, JSON.stringify(dTeam));
  const dGen = extractDraftXiPlayers(H, mkBody(ar11) + "، نجم الفريق", names11);
  check("ODEGAARD generic 'نجم الفريق' still dropped from draftXi", dGen !== null && !dGen.some((x) => x.includes("نجم")) && dGen.length === 11, JSON.stringify(dGen));
}

// Dedupe unit checks (§2).
{
  check("DEDUPE 'Dijk' into 'Virgil van Dijk'", JSON.stringify(awardDedupeNames(["Dijk", "Virgil van Dijk"])) === JSON.stringify(["Virgil van Dijk"]));
  check("DEDUPE 'van Dijk' into 'Virgil van Dijk'", JSON.stringify(awardDedupeNames(["van Dijk", "Virgil van Dijk"])) === JSON.stringify(["Virgil van Dijk"]));
  check("DEDUPE keeps Frenkie + Luuk de Jong apart", JSON.stringify(awardDedupeNames(["Frenkie de Jong", "Luuk de Jong"])) === JSON.stringify(["Frenkie de Jong", "Luuk de Jong"]));
  check("DEDUPE keeps 'de Jong' + 'Frenkie de Jong' as one (longest wins)", JSON.stringify(awardDedupeNames(["de Jong", "Frenkie de Jong"])) === JSON.stringify(["Frenkie de Jong"]));
  check("DEDUPE conflicting particles do not collapse ('de Dijk' vs 'Virgil van Dijk')", JSON.stringify(awardDedupeNames(["de Dijk", "Virgil van Dijk"])) === JSON.stringify(["de Dijk", "Virgil van Dijk"]));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
