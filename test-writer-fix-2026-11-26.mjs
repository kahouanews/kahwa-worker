// test-writer-fix-2026-11-26.mjs — radical fix for two live Sports-post
// writing errors from Wed 2026-11-25 (fix in code, never from the page).
//   ERROR 1 (post 122114436717518080, 23:35 CET, Club Brugge–Liverpool):
//   "فاز فريق ليفربول على نادي كلوب بروج بهدفين سجلهما ألكسندر إيزاك
//   فلوريان فيرتز." — WRONG: real FT 0-3 (Isak 13', Wirtz 79', Isak
//   82'). The headline "ثنائية إيزاك" (Isak brace) is right, but the
//   body understates the win as "بهدفين" (two goals) scored by Isak
//   and Wirtz. The PR #75 live-score gate parses only digit pairs
//   and worded scorelines ("بهدف مقابل لا شيء" -> 1-0, "بهدفين
//   نظيفين" -> 2-0) — a bare goal-count claim ("بهدفين سجلهما …")
//   is NOT in its patterns, so the verbatim post passed every gate.
//   The post predates the PR #75 deploy (23:10Z), but the gap is
//   real: the gate must verify bare goal-count claims too.
//   ERROR 2 (post 122114418435518080, 21:35 CET, Gabriel Jesus):
//   "گابرييل جيسوس" with گ (U+06AF, Persian/Kurdish gaf), while the
//   goalbot FT post the same night writes "غابرييل جيسوس". The PR
//   #73/#74 script-purity check (foreignScriptLetters scanning
//   \p{L}/\p{M}) only rejects NON-Arabic-script letters — but گ چ پ
//   ژ ڤ ۆ ں ی are Arabic-script letters (Persian/Kurdish/Urdu), so
//   they PASS. The check is now an allowlist of the letters Arabic
//   actually uses.
// FotMob is unreachable from this VM, so every FotMob call is served
// by a stubbed global fetch returning canned payloads (same pattern
// as test-live-score-gates-2026-11-25.mjs).
// Run: node test-writer-fix-2026-11-26.mjs
import {
  foreignScriptLetters, checkScriptPurity, diagnoseSlotLlm, gradeSlotDiag,
  canonicalizeArNames, checkBreakingText,
  checkLiveMatchFacts, extractScoreClaims, wordedScoreIn, liveGoalsCount,
  goalCountClaimIn, extractMatchTeams,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- fetch stub ----------
const realFetch = globalThis.fetch;
let fetchCalls = 0;
let stubCfg = { bundle: null, bundleY: null, details: {}, fail: false };
function installStub() {
  fetchCalls = 0;
  globalThis.fetch = async (url) => {
    fetchCalls++;
    if (stubCfg.fail) throw new Error("stub fetch failure");
    if (String(url).includes("/api/data/matches?date=20261125")) {
      return { ok: true, json: async () => stubCfg.bundle };
    }
    if (String(url).includes("/api/data/matches?date=20261124")) {
      return { ok: true, json: async () => (stubCfg.bundleY || { leagues: [] }) };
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
// Club Brugge 0-3 Liverpool, FT (FotMob 6106399; Isak 13' + 82',
// Wirtz 79'). Verified live: Opta Analyst + VAVEL (see
// VERIFY-UCL-2026-11-26.md).
const UCL = (matches) => ({ leagues: [{ name: "Champions League", matches }] });
const bundleFT = UCL([
  { id: 6106399, home: { name: "Club Brugge", score: 0 }, away: { name: "Liverpool", score: 3 }, status: { finished: true, started: true } },
]);
// Live at ~80' (after Wirtz 79', before Isak 82'): 0-2, unfinished.
const bundleLive20 = UCL([
  { id: 6106399, home: { name: "Club Brugge", score: 0 }, away: { name: "Liverpool", score: 2 }, status: { finished: false, started: true } },
]);
// Live at ~83' (after Isak 82'): 0-3, unfinished.
const bundleLive30 = UCL([
  { id: 6106399, home: { name: "Club Brugge", score: 0 }, away: { name: "Liverpool", score: 3 }, status: { finished: false, started: true } },
]);

// ---------- the incidents (verbatim) ----------
const POST_TIME = Date.parse("2026-11-25T22:35:00Z"); // 23:35 CET
const ISAK_H = "⚽ ثنائية إيزاك تقود ليفربول للفوز على بروج";
const ISAK_B = "فاز فريق ليفربول على نادي كلوب بروج بهدفين سجلهما ألكسندر إيزاك فلوريان فيرتز.";
const ISAK_CLAUSE = "فاز فريق ليفربول على نادي كلوب بروج بهدفين سجلهما ألكسندر إيزاك فلوريان فيرتز";
const ISAK_B_FIXED = "فاز فريق ليفربول على نادي كلوب بروج بثلاثة أهداف سجلها ألكسندر إيزاك وفلوريان فيرتز.";
const DUMMY_ITEM = { title: "Club Brugge 0-3 Liverpool", description: "Isak scored twice as Liverpool won 3-0 at Club Brugge." };

// Non-Arabic Arabic-block letters as escapes (exact code points):
const GAF = "\u06AF"; // گ Persian/Kurdish gaf — the live post
const CHEH = "\u0686"; // چ
const PEH = "\u067E"; // پ
const ZHEH = "\u0698"; // ژ
const VEH = "\u06A4"; // ڤ
const OE = "\u06C6"; // ۆ
const NOON_GHUNNA = "\u06BA"; // ں
const FARSI_YEH = "\u06CC"; // ی
const FARSI_KEHEH = "\u06A9"; // ک
const GABRIEL_BAD = GAF + "ابرييل جيسوس";
const GABRIEL_GOOD = "غابرييل جيسوس";

// ---------- (1) ERROR 1: the PR #75 gap, reproduced ----------
// The old gate sees no scoreline here at all (no مقابل / نظيفين /
// لمثله / digits), so checkLiveMatchFacts on main would pass this
// draft: pairing verified, finality satisfied (match finished),
// no score to compare.
check("GAP: wordedScoreIn sees NO scoreline in the Isak clause",
  wordedScoreIn(ISAK_CLAUSE) === null, JSON.stringify(wordedScoreIn(ISAK_CLAUSE)));
check("GAP: liveGoalsCount alone cannot scope the count to a team",
  liveGoalsCount("بهدفين سجلهما") === 2); // the phrase HAS a count — the old gate just never looked for it

// ---------- (2) ERROR 1: the new goal-count parser ----------
check("count: بهدفين سجلهما -> 2", goalCountClaimIn("فاز ليفربول على بروج بهدفين سجلهما إيزاك وفيرتز") === 2);
check("count: بثلاثة أهداف سجلها -> 3", goalCountClaimIn("فاز ليفربول على بروج بثلاثة أهداف سجلها إيزاك وفيرتز") === 3);
check("count: بهدف سجله -> 1", goalCountClaimIn("فاز ليفربول على بروج بهدف سجله إيزاك") === 1);
check("count: بأربعة أهداف أحرزها -> 4", goalCountClaimIn("فاز برشلونة على صباح بأربعة أهداف أحرزها جوردون") === 4);
check("count: ب3 أهداف سجلها (digit) -> 3", goalCountClaimIn("فاز ليفربول على بروج ب3 أهداف سجلها إيزاك") === 3);
check("count: shadda سجّلها -> 3", goalCountClaimIn("فاز ليفربول على بروج بثلاثة أهداف سجّلها إيزاك") === 3);
check("count: bare بهدفين with NO verb is a margin, not a total -> null",
  goalCountClaimIn("فاز ليفربول على بروج بهدفين") === null);
check("count: verb-first player count (سجل إيزاك هدفين) is not a team total -> null",
  goalCountClaimIn("سجل إيزاك هدفين في فوز ليفربول على بروج") === null);
check("count: بهدفين نظيفين سجلهما still reads 2 (wordedScoreIn takes precedence in extraction)",
  goalCountClaimIn("فاز ليفربول على بروج بهدفين نظيفين سجلهما إيزاك وفيرتز") === 2);

// ---------- (3) ERROR 1: claim extraction ----------
{
  const c = extractScoreClaims(ISAK_H, ISAK_B);
  check("claims: verbatim Isak post yields exactly 1 claim", c.length === 1, JSON.stringify(c));
  check("claims: final framing, Liverpool first, teamGoals 2",
    c[0] && c[0].framing === "final" && c[0].teamGoals === 2 && c[0].score === null && c[0].goalsId === "ليفربول",
    JSON.stringify(c[0]));
}
{
  // Root cause of the missed pair: MATCH_TEAMS_AR held a bare alias
  // ["نادي", "نادي بارادو"], so "نادي كلوب بروج" matched THREE ids
  // and extractMatchTeams returned null — the gate never saw the
  // match at all. The alias is removed; the full phrase still works.
  const c = extractScoreClaims(ISAK_H, ISAK_B);
  check("claims: نادي prefix no longer poisons the pair (verbatim post)",
    c.length === 1 && c[0].teamGoals === 2, JSON.stringify(c[0]));
  const p = extractMatchTeams("فاز نادي بارادو على مولوديه الجزائر بهدف.", "ar");
  check("teams: full phrase نادي بارادو still matches",
    Array.isArray(p) && p.includes("نادي بارادو"), JSON.stringify(p));
}
{
  const c = extractScoreClaims(ISAK_H, ISAK_B_FIXED);
  check("claims: corrected 3-goal variant yields teamGoals 3",
    c.length === 1 && c[0].teamGoals === 3 && c[0].goalsId === "ليفربول", JSON.stringify(c[0]));
}
{
  // Loser-first: the count belongs to the WINNER (second-named team).
  const c = extractScoreClaims("خسارة بروج", "خسر كلوب بروج أمام ليفربول بثلاثة أهداف سجلها إيزاك وفيرتز.");
  check("claims: خسر routes the count to the second-named team (Liverpool)",
    c.length === 1 && c[0].teamGoals === 3 && c[0].goalsId === "ليفربول", JSON.stringify(c[0]));
}
{
  // Bare margin, no verb: no goal-count claim at all (fail open by design).
  const c = extractScoreClaims("ليفربول يفوز", "فاز ليفربول على كلوب بروج بهدفين.");
  check("claims: bare margin بهدفين (no verb) -> no teamGoals",
    c.length === 1 && c[0].teamGoals === null, JSON.stringify(c[0]));
}
{
  // Current framing: the count belongs to the leading (first-named) team.
  const c = extractScoreClaims("ليفربول يتقدم", "يتقدم ليفربول على كلوب بروج بهدفين سجلهما إيزاك وفيرتز.");
  check("claims: current framing yields teamGoals 2 for the leader",
    c.length === 1 && c[0].framing === "current" && c[0].teamGoals === 2 && c[0].goalsId === "ليفربول", JSON.stringify(c[0]));
}
check("grades: goal-count is Grade C (re-pick, never repair)",
  gradeSlotDiag({ ok: false, reason: "goal-count" }) === "C");

// ---------- (4) ERROR 1: the gate, stubbed FotMob ----------
installStub();
{
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const before = fetchCalls;
  const r = await checkLiveMatchFacts(env, ISAK_H, ISAK_B, DUMMY_ITEM, POST_TIME, {});
  check("gate: verbatim Isak post, FT 0-3 -> REJECT goal-count",
    r.ok === false && r.reason === "goal-count", JSON.stringify(r));
  check("budget: goal-count check costs 2 bundle fetches, 0 details", fetchCalls - before === 2, `calls=${fetchCalls - before}`);
}
{
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, ISAK_H, ISAK_B_FIXED, DUMMY_ITEM, POST_TIME, {});
  check("gate: corrected 3-goal variant, FT 0-3 -> PASS", r.ok === true, JSON.stringify(r));
}
{
  // Repair branch preservation: the repair branch calls the SAME
  // checkLiveMatchFacts on the repaired text, and the repair prompt
  // preserves numbers literally — a repaired draft identical to the
  // live post must still be rejected (Grade C means no repair is
  // attempted at all, but the gate itself must hold if one runs).
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, ISAK_H, ISAK_B, DUMMY_ITEM, POST_TIME, {});
  check("gate: repair-branch re-check rejects the same draft (goal-count)",
    r.ok === false && r.reason === "goal-count", JSON.stringify(r));
}
{
  // Current framing at 80' (live 0-2): "يتقدم … بهدفين" is TRUE then.
  stubCfg = { bundle: bundleLive20, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "ليفربول يتقدم", "يتقدم ليفربول على كلوب بروج بهدفين سجلهما إيزاك وفيرتز.", DUMMY_ITEM, Date.parse("2026-11-25T21:20:00Z"), {});
  check("gate: current claim بهدفين, live 0-2 at 80' -> PASS", r.ok === true, JSON.stringify(r));
}
{
  // Same current claim one minute later (live 0-3 after Isak 82'):
  // now FALSE — the third goal has happened.
  stubCfg = { bundle: bundleLive30, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "ليفربول يتقدم", "يتقدم ليفربول على كلوب بروج بهدفين سجلهما إيزاك وفيرتز.", DUMMY_ITEM, Date.parse("2026-11-25T21:23:00Z"), {});
  check("gate: current claim بهدفين, live 0-3 at 83' -> REJECT goal-count",
    r.ok === false && r.reason === "goal-count", JSON.stringify(r));
}
{
  // Loser-first wording with the WRONG count: "خسر بروج … بهدفين"
  // claims Liverpool scored 2; real total is 3.
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const r = await checkLiveMatchFacts(env, "خسارة بروج", "خسر كلوب بروج أمام ليفربول بهدفين سجلهما ألكسندر إيزاك وفلوريان فيرتز.", DUMMY_ITEM, POST_TIME, {});
  check("gate: خسر wording, claimed 2 vs FT 3 -> REJECT goal-count",
    r.ok === false && r.reason === "goal-count", JSON.stringify(r));
}
{
  // FotMob dead: FAIL-CLOSED since the radical freshness fix
  // (2026-11-26, audit B H5) — see test-live-score-gates-2026-11-25.mjs.
  stubCfg = { bundle: null, bundleY: null, details: {}, fail: true };
  const env = {};
  const r = await checkLiveMatchFacts(env, ISAK_H, ISAK_B, DUMMY_ITEM, POST_TIME, {});
  check("gate: fetch failure -> FAIL CLOSED (live-unverifiable)", r.ok === false && r.reason === "live-unverifiable", JSON.stringify(r));
}
restoreFetch();

// ---------- (5) ERROR 2: script purity allowlist ----------
check("E2 foreignScriptLetters finds گ (U+06AF) in the live name",
  (() => { const f = foreignScriptLetters(GABRIEL_BAD); return f.length === 1 && f[0].codePointAt(0) === 0x06AF; })(),
  "got: " + JSON.stringify(foreignScriptLetters(GABRIEL_BAD)));
for (const [name, ch] of [["چ U+0686", CHEH], ["پ U+067E", PEH], ["ژ U+0698", ZHEH], ["ڤ U+06A4", VEH], ["ۆ U+06C6", OE], ["ں U+06BA", NOON_GHUNNA], ["ی U+06CC", FARSI_YEH], ["ک U+06A9", FARSI_KEHEH]]) {
  check(`E2 foreignScriptLetters rejects ${name}`, foreignScriptLetters("اسم" + ch + "لاعب").length === 1,
    "got: " + JSON.stringify(foreignScriptLetters("اسم" + ch + "لاعب")));
}
check("E2 checkScriptPurity fails the live گ name, naming U+06AF",
  (() => { const s = checkScriptPurity(GABRIEL_BAD, ""); return !s.ok && s.bad.includes("script:U+06AF"); })(),
  JSON.stringify(checkScriptPurity(GABRIEL_BAD, "")));
check("E2 checkScriptPurity fails لۆتارو (ۆ U+06C6)",
  checkScriptPurity("لۆتارو مارتينيز", "").ok === false);
check("E2 clean Arabic still passes (غابرييل جيسوس)",
  foreignScriptLetters(GABRIEL_GOOD).length === 0 && checkScriptPurity(GABRIEL_GOOD, "سجل هدفين في مرمى بروج").ok === true);
check("E2 Latin tokens still pass (FIFA / UEFA / L'Équipe)",
  foreignScriptLetters("FIFA UEFA L'Équipe").length === 0);
check("E2 tashkeel still passes", foreignScriptLetters("مُحَمَّد صَلَّى").length === 0);
check("E2 alef wasla ٱ still passes", foreignScriptLetters("ٱلله").length === 0);
check("E2 old Telugu case still fails (no regression on PR #73)",
  (() => { const g = "موتس" + "\u0C2A\u0C47"; return foreignScriptLetters(g).length === 2; })());
check("E2 Cyrillic still fails", foreignScriptLetters("\u041C").length === 1);
check("E2 diagnoseSlotLlm fails a گ draft with reason script-purity",
  (() => { const d = diagnoseSlotLlm("جيسوس يقود برشلونة للفوز\n\nسجل " + GABRIEL_BAD + " هدف الفوز في مرمى صباح ضمن منافسات دوري أبطال أوروبا."); return !d.ok && d.reason === "script-purity"; })());
check("E2 gradeSlotDiag maps script-purity to C (re-pick, never repair)",
  gradeSlotDiag({ ok: false, reason: "script-purity" }) === "C");
check("E2 checkBreakingText fails a گ breaking body with script-purity",
  (() => { const b = checkBreakingText("سجل " + GABRIEL_BAD + " هدف الفوز في مرمى صباح ضمن منافسات دوري أبطال أوروبا.", DUMMY_ITEM); return !b.ok && b.reason === "script-purity"; })());
{
  // Slot path coverage: canonicalizeArNames touches names (team
  // near-misses + AR_NAME_FIXES) and runs AFTER diagnoseSlotLlm in
  // the ladder — it must neither clean a گ name (it has no rule for
  // player names) nor hide it: the purity gate still catches the
  // canonicalized text downstream.
  const c = canonicalizeArNames("سجل " + GABRIEL_BAD + " هدف الفوز.");
  check("E2 canonicalizeArNames leaves the گ name untouched (no player-name rule)",
    c.text.includes(GAF), JSON.stringify(c));
  check("E2 purity gate still catches the canonicalized گ text",
    checkScriptPurity("", c.text).ok === false);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
