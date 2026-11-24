// test-breaking-fotmob-crosscheck-2026-11-24.mjs — FotMob scorer
// cross-check on the breaking path (morning-audit follow-up, 24 Nov
// 2026). The live Vinberg case (post 122113745997518080, 23 Nov):
// "ماتيلدا فينبرج سجلت هدفين" — she scored ONCE (74') and assisted
// Jess Naz (79'); the other Spurs goal was Tandberg (40'). The SOURCE
// itself said "scored twice", so no prompt rule could catch it.
// FotMob is unreachable from this VM, so every FotMob call is served
// by a stubbed global fetch returning canned payloads.
// Run: node test-breaking-fotmob-crosscheck-2026-11-24.mjs
import {
  extractScorerClaims, applyClaimVerdicts, crosscheckBreakingScorers,
  breakingLatinTeams, fmFindMatch, fmScorerCounts, fmTeamKey,
  arNameSkeleton, latinNameSkeleton, scorerNamesMatch,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- fetch stub (FotMob is unreachable from this VM) ----------
const realFetch = globalThis.fetch;
let fetchCalls = 0;
let stubCfg = { bundle: null, details: {}, fail: false };
function installStub() {
  fetchCalls = 0;
  globalThis.fetch = async (url) => {
    fetchCalls++;
    if (stubCfg.fail) throw new Error("stub fetch failure");
    if (String(url).includes("/api/data/matches?date=")) {
      return { ok: true, json: async () => stubCfg.bundle };
    }
    if (String(url).includes("/api/data/matchDetails?matchId=")) {
      const id = Number(String(url).split("matchId=")[1]);
      const d = stubCfg.details[id];
      return d ? { ok: true, json: async () => d } : { ok: false, json: async () => ({}) };
    }
    throw new Error("unexpected fetch url in test: " + url);
  };
}
function restoreFetch() { globalThis.fetch = realFetch; }

// ---------- canned FotMob payloads ----------
const bundleSpurs = { leagues: [{ matches: [
  { id: 9001, home: { name: "Tottenham Hotspur Women" }, away: { name: "Everton Women" } },
  { id: 9002, home: { name: "Tottenham Hotspur" }, away: { name: "Everton" } }, // men's same-day decoy
] }] };
const detailsSpurs = { header: { status: { finished: true } }, content: { matchFacts: { events: { events: [
  { type: "Goal", isHome: true, player: { name: "Matilda Vinberg" } },
  { type: "Goal", isHome: true, player: { name: "Cathinka Tandberg" } },
  { type: "Goal", isHome: false, player: { name: "Emma Watson" } },
] } } } };
const bundleLiverpool = { leagues: [{ matches: [
  { id: 9101, home: { name: "Liverpool" }, away: { name: "Arsenal" } },
] }] };
const detailsSalah2 = { header: { status: { finished: true } }, content: { matchFacts: { events: { events: [
  { type: "Goal", isHome: true, player: { name: "Mohamed Salah" } },
  { type: "Goal", isHome: true, player: { name: "Mohamed Salah" } },
] } } } };
const bundleCity = { leagues: [{ matches: [
  { id: 9201, home: { name: "Manchester City" }, away: { name: "Chelsea" } },
] }] };
const detailsHaaland3 = { header: { status: { finished: true } }, content: { matchFacts: { events: { events: [
  { type: "Goal", isHome: true, player: { name: "Erling Haaland" } },
  { type: "Goal", isHome: true, player: { name: "Erling Haaland" } },
  { type: "Goal", isHome: true, player: { name: "Erling Haaland" } },
  { type: "Goal", isHome: false, player: { name: "Cole Palmer" } },
] } } } };
const detailsHaaland2 = { header: { status: { finished: true } }, content: { matchFacts: { events: { events: [
  { type: "Goal", isHome: true, player: { name: "Erling Haaland" } },
  { type: "Goal", isHome: true, player: { name: "Erling Haaland" } },
  { type: "Goal", isHome: false, player: { name: "Cole Palmer" } },
] } } } };
const detailsLive = { header: { status: { finished: false, started: true } }, content: { matchFacts: { events: { events: [
  { type: "Goal", isHome: true, player: { name: "Erling Haaland" } },
] } } } };

// ---------- (1) claim extraction ----------
{
  const e = extractScorerClaims("سجلت ماتيلدا فينبرج هدفين في المباراة.");
  check("extract: verb-after Vinberg", e.claims.length === 1 && e.claims[0].player === "ماتيلدا فينبرج" && e.claims[0].count === 2 && e.claims[0].kind === "verb", JSON.stringify(e.claims));
}
{
  const e = extractScorerClaims("ماتيلدا فينبرج سجلت هدفين في المباراة.");
  check("extract: verb-before Vinberg", e.claims.length === 1 && e.claims[0].player === "ماتيلدا فينبرج" && e.claims[0].count === 2, JSON.stringify(e.claims));
}
{
  const e = extractScorerClaims("قادت ماتيلدا فينبرج توتنهام للسيدات بثنائية نظيفة.");
  check("extract: noun-after, team stripped from name", e.claims.length === 1 && e.claims[0].player === "ماتيلدا فينبرج" && e.claims[0].count === 2 && e.claims[0].kind === "noun", JSON.stringify(e.claims));
}
{
  const e = extractScorerClaims("سجل محمد صلاح هدفا واحدا في المباراة.");
  check("extract: N=1 is not a claim", e.claims.length === 0, JSON.stringify(e.claims));
}
{
  const e = extractScorerClaims("فاز ليفربول على أرسنال بهدفين نظيفين في قمة الجولة.");
  check("extract: scoreline 'بهدفين' is not a scorer claim", e.claims.length === 0, JSON.stringify(e.claims));
}
{
  const e = extractScorerClaims("سجل توتنهام هدفين في مرمى إيفرتون.");
  check("extract: team brace is a nameless claim", e.claims.length === 1 && e.claims[0].player === null && e.claims[0].count === 2, JSON.stringify(e.claims));
}
{
  const e = extractScorerClaims("هاتريك هالاند يقود مانشستر سيتي للفوز.");
  check("extract: noun-before hat-trick", e.claims.length === 1 && e.claims[0].player === "هالاند" && e.claims[0].count === 3 && e.claims[0].kind === "noun", JSON.stringify(e.claims));
}
{
  const e = extractScorerClaims("أحرز إرلينغ هالاند ثلاثة أهداف في الشوط الثاني.");
  check("extract: three-goal verb claim", e.claims.length === 1 && e.claims[0].player === "إرلينغ هالاند" && e.claims[0].count === 3, JSON.stringify(e.claims));
}
{
  const e = extractScorerClaims("سجل هالاند هاتريك في فوز مانشستر سيتي على تشيلسي.");
  check("extract: verb + noun-count 'سجل هالاند هاتريك'", e.claims.length === 1 && e.claims[0].player === "هالاند" && e.claims[0].count === 3 && e.claims[0].kind === "noun", JSON.stringify(e.claims));
}

// ---------- (2) name skeleton matcher ----------
check("skeleton: Vinberg", scorerNamesMatch("ماتيلدا فينبرج", "Matilda Vinberg"));
check("skeleton: Salah", scorerNamesMatch("محمد صلاح", "Mohamed Salah"));
check("skeleton: Haaland", scorerNamesMatch("إرلينغ هالاند", "Erling Haaland"));
check("skeleton: Messi", scorerNamesMatch("ليونيل ميسي", "Lionel Messi"));
check("skeleton: Kane", scorerNamesMatch("هاري كين", "Harry Kane"));
check("skeleton: Vinberg != Tandberg", !scorerNamesMatch("ماتيلدا فينبرج", "Cathinka Tandberg"));
check("skeleton: Salah != Palmer", !scorerNamesMatch("محمد صلاح", "Cole Palmer"));
check("skeleton: ar skeleton Vinberg", JSON.stringify(arNameSkeleton("ماتيلدا فينبرج")) === JSON.stringify(["mtld", "vnbrj"]), JSON.stringify(arNameSkeleton("ماتيلدا فينبرج")));
// "Vinberg" keeps its g on the Latin side ("vnbrg"); the Arabic
// "فينبرج" is "vnbrj" — the link works via the edit-distance
// fallback (j/g differ by 1), not by exact equality.
check("skeleton: latin skeleton Vinberg", JSON.stringify(latinNameSkeleton("Matilda Vinberg")) === JSON.stringify(["mtld", "vnbrg"]), JSON.stringify(latinNameSkeleton("Matilda Vinberg")));

// ---------- (3) fmScorerCounts: own goals ----------
{
  const det = { content: { matchFacts: { events: { events: [
    { type: "Goal", isHome: true, player: { name: "Matilda Vinberg" } },
    { type: "Goal", isHome: true, player: { name: "Cathinka Tandberg" } },
    { type: "Goal", isHome: true, player: { name: "John Smith" }, ownGoal: true },
    { type: "Goal", isHome: false, player: { name: "Emma Watson" } },
    { type: "YellowCard", isHome: true, player: { name: "Matilda Vinberg" } },
  ] } } } };
  const { counts, teamGoals } = fmScorerCounts(det);
  check("counts: Vinberg 1", counts.get("Matilda Vinberg") === 1, JSON.stringify([...counts]));
  check("counts: Tandberg 1", counts.get("Cathinka Tandberg") === 1);
  check("counts: OG player excluded from tally", !counts.has("John Smith"), JSON.stringify([...counts]));
  check("counts: teamGoals counts the OG", teamGoals.home === 3 && teamGoals.away === 1, JSON.stringify(teamGoals));
  check("counts: non-goal events ignored", counts.size === 3, JSON.stringify([...counts]));
}

// ---------- (4) fmFindMatch ----------
installStub();
{
  stubCfg = { bundle: bundleSpurs, details: {}, fail: false };
  const env = {};
  const r = await fmFindMatch(env, "tottenham hotspur women", "everton women", ["20261123", "20261122"]);
  check("find: women's match found, men's decoy ignored", r.mid === 9001 && r.fetchFailed === false, JSON.stringify(r));
}
{
  stubCfg = { bundle: bundleSpurs, details: {}, fail: false };
  const env = {};
  const r = await fmFindMatch(env, "tottenham hotspur", "everton", ["20261123", "20261122"]);
  check("find: men's match found for men's claim", r.mid === 9002, JSON.stringify(r));
}
{
  // Prefix pass: FotMob spells the club short ("Tottenham"), claim long.
  stubCfg = { bundle: { leagues: [{ matches: [{ id: 9301, home: { name: "Tottenham" }, away: { name: "Everton" } }] }] }, details: {}, fail: false };
  const env = {};
  const r = await fmFindMatch(env, "tottenham hotspur", "everton", ["20261123"]);
  check("find: unique short-name prefix pass", r.mid === 9301, JSON.stringify(r));
}
{
  stubCfg = { bundle: null, details: {}, fail: true };
  const env = {};
  const r = await fmFindMatch(env, "liverpool", "arsenal", ["20261123"]);
  check("find: fetch failure flagged", r.mid === null && r.fetchFailed === true, JSON.stringify(r));
}
{
  // Two candidate matches with the same prefix -> ambiguous, no match.
  stubCfg = { bundle: { leagues: [{ matches: [
    { id: 9401, home: { name: "Tottenham" }, away: { name: "Everton" } },
    { id: 9402, home: { name: "Tottenham Hotspur Reserves" }, away: { name: "Everton" } },
  ] }] }, details: {}, fail: false };
  const env = {};
  const r = await fmFindMatch(env, "tottenham hotspur", "everton", ["20261123"]);
  check("find: ambiguous prefix -> no match (not a fetch failure)", r.mid === null && r.fetchFailed === false, JSON.stringify(r));
}

// ---------- (5) crosscheckBreakingScorers end to end ----------
const base = {};
{
  // THE LIVE VINBERG CASE: claimed twice, actually 1 goal + 1 assist.
  stubCfg = { bundle: bundleSpurs, details: { 9001: detailsSpurs }, fail: false };
  const env = {};
  const body = "فاز توتنهام للسيدات على إيفرتون بهدفين لهدف. سجلت ماتيلدا فينبرج هدفين في المباراة.";
  const picked = { title: "Tottenham Hotspur Women 2-1 Everton Women: Vinberg scores twice", description: "Matilda Vinberg scored twice as Tottenham Hotspur Women beat Everton Women 2-1." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e Vinberg: corrected, not 'scored twice'", r.action === "corrected" && r.text.includes("سجلت ماتيلدا فينبرج هدفًا") && !r.text.includes("سجلت ماتيلدا فينبرج هدفين"), JSON.stringify(r));
  check("e2e Vinberg: first sentence kept", r.text.startsWith("فاز توتنهام للسيدات على إيفرتون بهدفين لهدف."), r.text || "");
}
{
  // Correct "scored twice" passes through untouched.
  stubCfg = { bundle: bundleLiverpool, details: { 9101: detailsSalah2 }, fail: false };
  const env = {};
  const body = "سجل محمد صلاح هدفين في فوز ليفربول على أرسنال بهدفين نظيفين.";
  const picked = { title: "Liverpool 2-0 Arsenal: Salah scores twice", description: "Mohamed Salah scored twice as Liverpool beat Arsenal 2-0." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e correct twice: kept verbatim", r.action === "kept" && r.text === body, JSON.stringify(r));
}
{
  // Hat-trick confirmed: passes through.
  stubCfg = { bundle: bundleCity, details: { 9201: detailsHaaland3 }, fail: false };
  const env = {};
  const body = "أحرز إرلينغ هالاند ثلاثة أهداف في فوز مانشستر سيتي على تشيلسي.";
  const picked = { title: "Manchester City 3-1 Chelsea: Haaland hat-trick", description: "Erling Haaland scored a hat-trick as Manchester City beat Chelsea 3-1." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e hat-trick confirmed: kept", r.action === "kept" && r.text === body, JSON.stringify(r));
}
{
  // Hat-trick claimed, actually a brace: corrected to "ثنائية".
  stubCfg = { bundle: bundleCity, details: { 9201: detailsHaaland2 }, fail: false };
  const env = {};
  const body = "سجل هالاند هاتريك في فوز مانشستر سيتي على تشيلسي.";
  const picked = { title: "Manchester City 2-1 Chelsea: Haaland brace", description: "Erling Haaland scored twice as Manchester City beat Chelsea 2-1." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e hat-trick -> brace corrected", r.action === "corrected" && r.text.includes("ثنائية") && !r.text.includes("هاتريك"), JSON.stringify(r));
}
{
  // FotMob has no match for the teams: claim dropped, rest posts.
  stubCfg = { bundle: bundleCity, details: {}, fail: false };
  const env = {};
  const body = "فاز ليفربول على أرسنال بهدفين نظيفين. سجل محمد صلاح هدفين في المباراة.";
  const picked = { title: "Liverpool 2-0 Arsenal: Salah scores twice", description: "Mohamed Salah scored twice as Liverpool beat Arsenal 2-0." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e no-match: claim dropped, rest posts", r.action === "dropped" && r.text === "فاز ليفربول على أرسنال بهدفين نظيفين." && !r.text.includes("صلاح"), JSON.stringify(r));
}
{
  // FotMob fetch failure: fail-open, post as-is.
  stubCfg = { bundle: null, details: {}, fail: true };
  const env = {};
  const body = "سجلت ماتيلدا فينبرج هدفين في المباراة.";
  const picked = { title: "Tottenham Hotspur Women 2-1 Everton Women: Vinberg scores twice", description: "Matilda Vinberg scored twice." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e fetch failure: fail-open verbatim", r.action === "failopen" && r.text === body, JSON.stringify(r));
}
{
  // Live match: confirm-only, post as-is.
  stubCfg = { bundle: bundleCity, details: { 9201: detailsLive }, fail: false };
  const env = {};
  const body = "سجل هالاند هاتريك في فوز مانشستر سيتي على تشيلسي.";
  const picked = { title: "Manchester City 2-1 Chelsea: Haaland brace", description: "Erling Haaland scored twice." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e live match: confirm-only, post as-is", r.action === "live-match" && r.text === body, JSON.stringify(r));
}
{
  // No scorer claim: zero fetches, no delay for non-scorer posts.
  stubCfg = { bundle: bundleCity, details: {}, fail: false };
  const env = {};
  const body = "فاز ليفربول على أرسنال بهدفين نظيفين في قمة الجولة.";
  const picked = { title: "Liverpool 2-0 Arsenal", description: "Liverpool beat Arsenal 2-0." };
  const before = fetchCalls;
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e no-claim: zero fetches", r.action === "no-claim" && r.text === body && fetchCalls === before, `action=${r.action} calls=${fetchCalls - before}`);
}
{
  // Claimed scorer did not score at all: sentence dropped, nothing
  // postable remains -> skip.
  stubCfg = { bundle: bundleSpurs, details: { 9001: detailsSpurs }, fail: false };
  const env = {};
  const body = "سجلت جيس ناز هدفين في المباراة.";
  const picked = { title: "Tottenham Hotspur Women 2-1 Everton Women", description: "Tottenham Hotspur Women beat Everton Women 2-1." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e unscored claimant: skip", r.action === "skip" && r.text === null, JSON.stringify(r));
}
{
  // Team brace, team total matches: kept.
  stubCfg = { bundle: bundleSpurs, details: { 9001: detailsSpurs }, fail: false };
  const env = {};
  const body = "سجل توتنهام هدفين في مرمى إيفرتون.";
  const picked = { title: "Tottenham Hotspur Women 2-1 Everton Women", description: "Tottenham Hotspur Women beat Everton Women 2-1." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e team brace true: kept", r.action === "kept" && r.text === body, JSON.stringify(r));
}
{
  // Team brace, team total does NOT match: sentence dropped, rest posts.
  const detailsSpurs1 = { header: { status: { finished: true } }, content: { matchFacts: { events: { events: [
    { type: "Goal", isHome: true, player: { name: "Cathinka Tandberg" } },
    { type: "Goal", isHome: false, player: { name: "Emma Watson" } },
  ] } } } };
  stubCfg = { bundle: bundleSpurs, details: { 9001: detailsSpurs1 }, fail: false };
  const env = {};
  const body = "فاز توتنهام للسيدات على إيفرتون بهدفين نظيفين. سجل توتنهام هدفين في مرمى إيفرتون.";
  const picked = { title: "Tottenham Hotspur Women 2-1 Everton Women", description: "Tottenham Hotspur Women beat Everton Women 2-1." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e team brace false: dropped, rest posts", r.action === "dropped" && r.text === "فاز توتنهام للسيدات على إيفرتون بهدفين نظيفين.", JSON.stringify(r));
}
{
  // No team pair identifiable: claims dropped (unverifiable).
  stubCfg = { bundle: bundleSpurs, details: { 9001: detailsSpurs }, fail: false };
  const env = {};
  const body = "فاز الفريق بهدفين نظيفين. سجلت ماتيلدا فينبرج هدفين في المباراة.";
  const picked = { title: "Some team wins 2-0", description: "A team won 2-0 today." };
  const r = await crosscheckBreakingScorers(env, body, picked, base);
  check("e2e no-teams: claim dropped, rest posts", r.action === "dropped" && r.text === "فاز الفريق بهدفين نظيفين.", JSON.stringify(r));
}

restoreFetch();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
