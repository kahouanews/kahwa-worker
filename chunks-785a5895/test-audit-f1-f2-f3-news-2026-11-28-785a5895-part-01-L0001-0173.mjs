// test-audit-f1-f2-f3-news-2026-11-28.mjs — audit F1+F2+F3 news-leg guards,
// Momo's order 27 Nov 2026 09:05 CET ("fix everything radically").
// F1: Man City post INVERTED the Liverpool result (20:35Z 27 Nov,
// 122115038163518080): "تلقى هزيمة بثلاثة أهداف دون رد أمام ليفربول"
// — City BEAT Liverpool 3-0 at Anfield (Haaland 65', Doku 68',
// Cherki 78', 19 Nov 2026). F2: Arsenal want Nico Paz "في نوفمبر
// الجاري" (21:35Z, 122115047091518080) — the interest is for the
// SUMMER 2027 window. F3: Paz "سجل هدفين وصنع آخر في فوز فريقه
// (4-1) في دوري أبطال أوروبا في نوفمبر الجاري" (17:36Z,
// 122115013155518080) — Como 4-1 Man Utd was 21 OCTOBER 2026.
// Root causes (proven pre-fix in repro-f1-f2-f3-prefix.mjs, all gates
// passing the wrong drafts): (a) extractScoreClaims needs both teams
// in ONE clause — the F1/F3 drafts split them across clauses (City in
// the headline, Liverpool alone in the score clause; "فريقه" never
// names Como at all) — so claims [] and the FotMob gate never ran;
// checkSlotFacts only checks numbers appear SOMEWHERE in the source
// ("ثلاثة" passes via the source's "3-0"; the margin sense was a
// DOCUMENTED known limit) and NO gate ever checked winner/loser.
// (b) checkBareMonths + the checkSlotFacts date check anchor every
// month to the ARTICLE's pubDate — a November article recalling an
// October match, or a summer-2027 move, passes as "November".
// Fixes: cross-clause pair resolution in extractScoreClaims (worded
// scores only), checkResultDirection + checkEventDate +
// checkTransferWindow (all pure, wired into checkWriterMeaning, so
// the Sports ladder, the News/Haya path and breaking all get them),
// Grade C for all three reasons, LLM_SLOT_PROMPT hardening.
// Run: node test-audit-f1-f2-f3-news-2026-11-28.mjs
import {
  checkResultDirection, checkEventDate, checkTransferWindow,
  checkWriterMeaning, checkSlotFacts, checkBareMonths, gradeSlotDiag,
  extractScoreClaims, checkLiveMatchFacts, postPickedItem, LLM_SLOT_PROMPT,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- shared fixtures: faithful to the live sources ----------
// F1 source: Reuters/AP slump piece, 27 Nov 2026 (City 3-0 WIN at Anfield).
const F1_ITEM = {
  title: "Man City's Maresca stays calm amid slump ahead of Arsenal showdown",
  description: "Manchester City have won just one of their last seven games in all competitions. The run includes a 3-0 win over Liverpool at Anfield, with goals from Erling Haaland, Jeremy Doku and Rayan Cherki. Maresca, appointed in June after Guardiola's departure, said there was no panic.",
  pubDate: "2026-11-27T10:00:00Z",
};
const F1_H = "أزمات مانشستر سيتي مع إنزو ماريسكا";
const F1_B = "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وتلقى هزيمة بثلاثة أهداف دون رد أمام ليفربول في نوفمبر الجاري.";
// F3 source: Athletic DealSheet via Football-Talk / SBOTOP (21 Oct 2026).
const F3_ITEM = {
  title: "Man Utd eye move to sign Como midfielder Nico Paz",
  description: "Manchester United have identified Como midfielder Nico Paz as a serious option to replace Bruno Fernandes if he leaves the club next year. Paz scored twice and provided an assist in Como's 4-1 win over Manchester United on 21 October 2026 in the Champions League.",
  pubDate: "2026-11-27T10:00:00Z",
};
const F3_H = "نيكو باز يلفت أنظار مانشستر يونايتد";
const F3_B = "لفت الأرجنتيني نيكو باز أنظار مانشستر يونايتد بعدما سجل هدفين وصنع آخر في فوز فريقه (4-1) في دوري أبطال أوروبا في نوفمبر الجاري، ليصبح خيارا جديا لخلافة القائد برونو فرنانديز.";
// F2 source: Yardbarker + Romano (summer 2027; finishes the season at Como).
const F2_ITEM = {
  title: "Arsenal ready to go all out for Nico Paz",
  description: "Arsenal have identified Nico Paz as a priority target for the 2027 summer transfer window. Fabrizio Romano: forget about Nico Paz for the January transfer window, he is going to finish the season at Como for sure.",
  pubDate: "2026-11-27T10:00:00Z",
};
const F2_H = "أرسنال يسعى للتعاقد مع نيكو باز";
const F2_B = "يسعى نادي أرسنال للتعاقد مع لاعب وسط كومو نيكو باز في نوفمبر الجاري، ويخاطر مانشستر يونايتد بفقدان فرصة التعاقد معه إذا لم يتأهل إلى دوري أبطال أوروبا.";

// ---------- (1) F1 — scoreline direction ----------
// 1a: the verbatim F1 shape is refused (draft winner Liverpool, source winner City).
check("1a F1: inverted 3-0 refused (result-direction)",
  (() => { const r = checkResultDirection(F1_H, F1_B, F1_ITEM); return !r.ok && (r.bad || []).join(",").includes("direction:"); })(),
  "got=" + JSON.stringify(checkResultDirection(F1_H, F1_B, F1_ITEM)));
// 1b: the correct direction passes (City won 3-0).
const F1_GOOD_B = "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، رغم فوزه بثلاثة أهداف دون رد على ليفربول في نوفمبر الجاري.";
check("1b F1: correct-direction 3-0 passes",
  checkResultDirection(F1_H, F1_GOOD_B, F1_ITEM).ok === true,
  "got=" + JSON.stringify(checkResultDirection(F1_H, F1_GOOD_B, F1_ITEM)));
// 1c: same-clause defeat-worded inversion refused ("خسر ليفربول ... بهدفين نظيفين" vs source Liverpool 2-0 Chelsea).
check("1c F1: same-clause defeat-worded inversion refused",
  (() => {
    const item = { title: "Liverpool beat Chelsea 2-0", description: "Liverpool beat Chelsea 2-0 at Anfield with two second-half goals.", pubDate: "2026-11-27T10:00:00Z" };
    const r = checkResultDirection("ليفربول يخسر", "خسر ليفربول أمام تشيلسي بهدفين نظيفين في الدوري.", item);
    return !r.ok && (r.bad || []).join(",").includes("direction:");
  })(),
  "got=" + JSON.stringify(checkResultDirection("ليفربول يخسر", "خسر ليفربول أمام تشيلسي بهدفين نظيفين في الدوري.", { title: "Liverpool beat Chelsea 2-0", description: "Liverpool beat Chelsea 2-0 at Anfield.", pubDate: "2026-11-27T10:00:00Z" })));
// 1d: same-clause win-worded correct draft passes.
check("1d F1: same-clause win-worded correct draft passes",
  checkResultDirection("ليفربول يفوز", "فاز ليفربول على تشيلسي بهدفين نظيفين في الدوري.",
    { title: "Liverpool beat Chelsea 2-0", description: "Liverpool beat Chelsea 2-0 at Anfield.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
// 1e: digit-pair listing source ("Liverpool 0-3 Man City") refuses the inverted digit draft.
check("1e F1: digit draft vs listing source refused",
  (() => {
    const item = { title: "Liverpool 0-3 Man City", description: "Liverpool 0-3 Manchester City: Haaland, Doku and Cherki score at Anfield.", pubDate: "2026-11-27T10:00:00Z" };
    const r = checkResultDirection(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وتلقى هزيمة 3-0 أمام ليفربول في نوفمبر الجاري.", item);
    return !r.ok && (r.bad || []).join(",").includes("direction:");
  })());
// 1k: digit cross-clause, named team is the SUBJECT ("فاز ليفربول 3-0") — refused when the source says City won.
check("1k F1: digit cross-clause, subject-named, refused",
  (() => {
    const item = { title: "Liverpool 0-3 Man City", description: "Liverpool 0-3 Manchester City: Haaland, Doku and Cherki score at Anfield.", pubDate: "2026-11-27T10:00:00Z" };
    const r = checkResultDirection(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وفاز ليفربول 3-0 في نوفمبر الجاري.", item);
    return !r.ok && (r.bad || []).join(",").includes("direction:");
  })());
// 1l: digit cross-clause, subject-named, passes when the source agrees.
check("1l F1: digit cross-clause, subject-named, passes when source agrees",
  checkResultDirection("ليفربول يفوز", "فاز ليفربول 3-0 على مانشستر سيتي في نوفمبر الجاري.",
    { title: "Liverpool beat Man City 3-0", description: "Liverpool beat Manchester City 3-0 at Anfield.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
// 1m: digit cross-clause with an ambiguous role ("3-0 أمام ليفربول" with no verb) — fail-open.
check("1m F1: digit cross-clause, no verb -> fail-open",
  checkResultDirection(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، 3-0 أمام ليفربول في نوفمبر الجاري.",
    { title: "Liverpool 0-3 Man City", description: "Liverpool 0-3 Manchester City.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
check("1f F1: digit draft passes when the source really says Liverpool won",
  checkResultDirection(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وتلقى هزيمة 3-0 أمام ليفربول في نوفمبر الجاري.",
    { title: "Liverpool beat Man City 3-0", description: "Liverpool beat Manchester City 3-0 at Anfield.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
// 1g: a draw has no direction — passes (fail-open by design).
check("1g F1: draw claim has no direction to invert",
  checkResultDirection("تعادل سلبي", "تعادل ليفربول مع مانشستر سيتي دون أهداف في الدوري.",
    { title: "Liverpool 0-0 Man City", description: "Liverpool 0-0 Manchester City at Anfield.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
// 1h: source states no score at all — fail-open (the FotMob gate is the backstop).
check("1h F1: source with no score -> fail-open",
  checkResultDirection(F1_H, F1_B, { title: "Man City slump continues", description: "Manchester City have won just one of their last seven games.", pubDate: "2026-11-27T10:00:00Z" }).ok === true);
// 1i: Arabic source, same inversion — refused.
check("1i F1: Arabic source inversion refused",
  (() => {
    const item = { title: "مانشستر سيتي يفوز على ليفربول", description: "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أنفيلد.", pubDate: "2026-11-27T10:00:00Z" };
    const r = checkResultDirection(F1_H, F1_B, item);
    return !r.ok && (r.bad || []).join(",").includes("direction:");
  })());
// 1j: "lost 3-0 to" source pattern refuses the inversion.
check("1j F1: 'lost 3-0 to' source pattern refused",
  (() => {
    const item = { title: "Liverpool slump", description: "Liverpool lost 3-0 to Manchester City at Anfield on Wednesday.", pubDate: "2026-11-27T10:00:00Z" };
    const r = checkResultDirection(F1_H, F1_B, item);
    return !r.ok && (r.bad || []).join(",").includes("direction:");
  })());

// ---------- (2) cross-clause extraction (the FotMob gate's blind spot) ----------
// 2a: F1's claim is now extracted (pair + winner Liverpool + 3-0, oriented).
check("2a F1: cross-clause claim extracted (pair, winner, score)",
  (() => {
    const c = extractScoreClaims(F1_H, F1_B);
    return c.length === 1 && c[0].pair.join("|") === "ليفربول|مانشستر سيتي" && c[0].firstId === "ليفربول" && c[0].score.a === 3 && c[0].score.b === 0 && c[0].oriented === true;
  })(),
  "got=" + JSON.stringify(extractScoreClaims(F1_H, F1_B)));
// 2b: correct-direction control extracts the winner as firstId (City).
check("2b F1-good: cross-clause claim orients to City",
  (() => {
    const c = extractScoreClaims(F1_H, F1_GOOD_B);
    return c.length === 1 && c[0].firstId === "مانشستر سيتي" && c[0].score.a === 3 && c[0].score.b === 0;
  })(),
  "got=" + JSON.stringify(extractScoreClaims(F1_H, F1_GOOD_B)));
// 2c: digit pairs are NOT resolved cross-clause (ambiguous conventions) — the pure direction guard covers them instead.
check("2c digit cross-clause stays unresolved (fail-open, by design)",
  extractScoreClaims(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وتلقى هزيمة 3-0 أمام ليفربول في نوفمبر الجاري.").length === 0);
// 2d: a roundup naming 4+ teams never resolves a pair (would be a guess).
check("2d roundup (4 teams) stays unresolved",
  (() => {
    const c = extractScoreClaims("نتائج الأمس", "فاز ليفربول على تشيلسي، وتلقى هزيمة بثلاثة أهداف دون رد أمام ليفربول، وفاز أرسنال على توتنهام.");
    return c.every((x) => x.clause.includes("تشيلسي") || x.clause.includes("توتنهام"));
  })(),
  "got=" + JSON.stringify(extractScoreClaims("نتائج الأمس", "فاز ليفربول على تشيلسي، وتلقى هزيمة بثلاثة أهداف دون رد أمام ليفربول، وفاز أرسنال على توتنهام.")));
// 2e: a clause with both win and defeat verbs stays unresolved (ambiguous).
check("2e both-verbs clause stays unresolved",
  extractScoreClaims(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وفاز وخسر بثلاثة أهداف دون رد أمام ليفربول في نوفمبر الجاري.").length === 0);
// 2f: a worded score with NO verb stays unresolved.
check("2f no-verb worded clause stays unresolved",
  extractScoreClaims(F1_H, "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، بثلاثة أهداف دون رد أمام ليفربول في نوفمبر الجاري.").length === 0);
// 2g: same-clause behaviour unchanged (win-worded, digit win/defeat).
check("2g same-clause claims unchanged",
  (() => {
    const w = extractScoreClaims("ليفربول يفوز", "فاز ليفربول على تشيلسي بهدفين نظيفين في الدوري.");
    const d = extractScoreClaims("تشيلسي يخسر", "خسر تشيلسي أمام ليفربول 0-2 في الدوري.");
    return w.length === 1 && w[0].firstId === "ليفربول" && w[0].score.a === 2 && w[0].score.b === 0
      && d.length === 1 && d[0].firstId === "تشيلسي" && d[0].score.a === 0 && d[0].score.b === 2;
  })());

// ---------- (3) FotMob gate now sees the F1 claim ----------
// FotMob stub (same shape as test-live-score-gates-2026-11-25.mjs).