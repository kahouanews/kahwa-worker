// test-lille-ahly-fix-2026-11-26.mjs — two bad news-worker posts, 26 Nov 2026
// POST 1 — Lille (122114555499518080, published 09:36:27Z): a result post
//   with NO score ("بنتيجة غير معروفة"), ~12.5 h after FT (Lille 2-1 Bayern,
//   FT 25 Nov ~22:00Z). The #75 gate never ran: extractScoreClaims found
//   no claim — "يهزم/هزم" were not in scoreFraming — so
//   checkLiveMatchFacts returned {ok:true, checked:false} without touching
//   FotMob. The slot age gate only keys on the ARTICLE's pubDate, never
//   the event date.
// POST 2 — Al-Ahly staff (122114555685518080, published 09:37:12Z):
//   breaking pick, score 50 (official+big-club+national-team), source
//   Al-Ahly's official-site STAFF PAGE (standing page, Mosimane era
//   2020-2022) surfaced fresh by Google News. The writer presented the
//   5-year-old staff as NEW. No gate checked appointment recency; the
//   breaking path never runs the live-score gate at all.
// FotMob is unreachable from this VM, so every FotMob call is served by
// a stubbed global fetch returning canned payloads (same pattern as
// test-live-score-gates-2026-11-25.mjs).
// Run: node test-lille-ahly-fix-2026-11-26.mjs
import {
  checkLiveMatchFacts, extractScoreClaims, scoreFraming, checkWriterMeaning,
  checkBreakingText, checkResultHasScore, checkAppointmentRecency,
  gradeSlotDiag, fmFindMatchEntry, fmFindMatch, fmTeamKey, arToLatinTeamMap,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- fetch stub ----------
const realFetch = globalThis.fetch;
let stubCfg = { bundle: null, bundleY: null, details: {}, fail: false };
function installStub() {
  globalThis.fetch = async (url) => {
    if (stubCfg.fail) throw new Error("stub fetch failure");
    if (String(url).includes("/api/data/matches?date=20261126")) {
      return { ok: true, json: async () => stubCfg.bundle };
    }
    if (String(url).includes("/api/data/matches?date=20261125")) {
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
// fmDayBundle caches per env object: changing the stubbed bundles
// without clearing the cache silently reuses the old payloads.
function setBundles(b, by) { stubCfg.bundle = b; stubCfg.bundleY = by; delete env.__fmBundle; }

// ---------- canned FotMob payloads ----------
const UCL = (matches) => ({ leagues: [{ name: "Champions League", matches }] });
const LILLE_FT = { id: 6106501, home: { name: "Lille", score: 2 }, away: { name: "Bayern Munich", score: 1 }, status: { finished: true, started: true } };
const LIVERPOOL_FT = { id: 6106502, home: { name: "Liverpool", score: 2 }, away: { name: "Arsenal", score: 0 }, status: { finished: true, started: true } };
// Post time 09:36:27Z 26 Nov: "today" = 20261126, "yesterday" = 20261125.
const POST_TIME = Date.parse("2026-11-26T09:36:27Z");
const env = {};

// ---------- the two incident drafts (exact published text) ----------
const LILLE_H = "ليل يهزم بايرن ميونخ ويحقق أول خسارة له في دوري أبطال أوروبا.";
const LILLE_B = "في مباراة مثيرة ضمن دوري أبطال أوروبا، هزم نادي ليل الفرنسي ضيفه بايرن ميونخ الألماني بنتيجة غير معروفة، مما أدى إلى تحقيق الفريق البافاري لخسارته الأولى في البطولة.";
const AHLY_B = "تشكل الجهاز الفني الجديد لفريق الأهلي المصري بقيادة المدرب الجنوب افريقيا بيتسو موسيماني، حيث يشغل منصب المدير الفني، بينما يتولى سامي قمصان مهمة المدرب العام، ويقوم أحمد فتحي بدور مدرب مساعد. هذا التشكيل يأتي استعدادًا للموسم الرياضي الجديد، والذي يبدأ قريبًا.";
const AHLY_ITEM = { title: "تشكيل الجهاز الفني للفريق الأول لكرة القدم - الموقع الرسمي للنادي الأهلي المصري", description: "", pubDate: "2026-11-26T09:14:00Z" };
const DUMMY_ITEM = { title: "Lille stun Bayern Munich", description: "Lille beat Bayern Munich 2-1 in the Champions League." };

// ---------- (1) framing verbs: يهزم/هزم are result frames now ----------
check("framing: يهزم -> final", scoreFraming("ليل يهزم بايرن ميونخ") === "final", String(scoreFraming("ليل يهزم بايرن ميونخ")));
check("framing: هزم -> final", scoreFraming("هزم نادي ليل ضيفه بايرن ميونخ") === "final");
check("framing: انتصر -> final", scoreFraming("انتصر ليل على بايرن ميونخ") === "final");
check("framing: يفوز -> final", scoreFraming("ليفربول يفوز على أرسنال") === "final");
check("framing: preview يواجه -> null", scoreFraming("ليل يواجه بايرن ميونخ في دوري أبطال أوروبا") === null);
check("framing: preview يستضيف -> null", scoreFraming("ليل يستضيف بايرن ميونخ") === null);

// ---------- (2) the Lille claim is now extracted (was [] on old code) ----------
{
  const c = extractScoreClaims(LILLE_H, LILLE_B);
  check("Lille: claim extracted (was [] before the fix)", c.length >= 1, JSON.stringify(c));
  check("Lille: claim framing is final", c.length >= 1 && c[0].framing === "final");
  check("Lille: claim has no score (the defect)", c.length >= 1 && c[0].score === null && (c[0].teamGoals === null || c[0].teamGoals === undefined));
}

// ---------- (3) result-no-score + result-stale-event: the Lille draft fails the live gate ----------
// The Lille post is rejected by the STALE rule first (12.5 h after FT);
// the no-score rule is proven on the fresh-match case below.
installStub();
stubCfg.bundle = UCL([LIVERPOOL_FT]); // today: no Lille match
stubCfg.bundleY = UCL([LILLE_FT]);    // yesterday: Lille 2-1 Bayern FT
{
  const r = await checkLiveMatchFacts(env, LILLE_H, LILLE_B, DUMMY_ITEM, POST_TIME, {});
  check("Lille: live gate FAILS result-stale-event (12.5 h after FT)", r.ok === false && r.reason === "result-stale-event", JSON.stringify(r));
}
// Same scoreless wording on a FRESH finished match: no-score fires.
setBundles(UCL([LILLE_FT, LIVERPOOL_FT]), UCL([]));
{
  const r = await checkLiveMatchFacts(env, LILLE_H, LILLE_B, DUMMY_ITEM, POST_TIME, {});
  check("Lille wording, fresh match: FAILS result-no-score", r.ok === false && r.reason === "result-no-score", JSON.stringify(r));
}
setBundles(UCL([LIVERPOOL_FT]), UCL([LILLE_FT]));
// Same match WITH the score: no-score passes, stale-event fires instead.
{
  const r = await checkLiveMatchFacts(env, "ليل يهزم بايرن ميونخ", "فاز ليل على بايرن ميونخ بهدفين مقابل هدف في دوري أبطال أوروبا.", DUMMY_ITEM, POST_TIME, {});
  check("Lille with score: fails result-stale-event (yesterday's match)", r.ok === false && r.reason === "result-stale-event", JSON.stringify(r));
}
// Roundup framing exempts the stale-event check (score still required + verified).
{
  const r = await checkLiveMatchFacts(env, "نتائج الأمس في دوري أبطال أوروبا", "فاز ليل على بايرن ميونخ بهدفين مقابل هدف.", DUMMY_ITEM, POST_TIME, {});
  check("roundup نتائج الأمس: yesterday's match with score PASSES", r.ok === true, JSON.stringify(r));
}
// A scoreless draw line inside a roundup is exempt from the no-score
// fail too (a roundup summarizes many matches; the line is legitimate).
{
  const SLAVIA_FT00 = { id: 6106391, home: { name: "Slavia Prague", score: 0 }, away: { name: "Villarreal", score: 0 }, status: { finished: true, started: true } };
  setBundles(UCL([]), UCL([SLAVIA_FT00]));
  const r = await checkLiveMatchFacts(env, "نتائج الأمس في دوري أبطال أوروبا", "تعادل سلافيا براغ مع فياريال في دوري الأبطال.", DUMMY_ITEM, POST_TIME, {});
  check("roundup scoreless draw line: PASSES (exempt from no-score)", r.ok === true, JSON.stringify(r));
  setBundles(UCL([LIVERPOOL_FT]), UCL([LILLE_FT]));
}
// Same-day scored result passes.
{
  const r = await checkLiveMatchFacts(env, "ليفربول يفوز على أرسنال", "فاز ليفربول على أرسنال بهدفين نظيفين في الدوري الإنجليزي.", DUMMY_ITEM, POST_TIME, {});
  check("same-day scored result PASSES", r.ok === true, JSON.stringify(r));
}
// Preview (no result framing) is untouched by the new fails.
{
  const r = await checkLiveMatchFacts(env, "ليل يستضيف بايرن ميونخ", "يستضيف نادي ليل ضيفه بايرن ميونخ في دوري أبطال أوروبا.", DUMMY_ITEM, POST_TIME, {});
  check("preview: no claims, gate passes unchecked", r.ok === true && r.checked === false, JSON.stringify(r));
}
// fmFindMatchEntry now reports the bundle date.
{
  const r = await fmFindMatchEntry(env, "Lille", "Bayern Munich", ["20261126", "20261125"]);
  check("fmFindMatchEntry: entryDate is yesterday's bundle", r.entry && r.entryDate === "20261125", JSON.stringify({ id: r.entry && r.entry.id, entryDate: r.entryDate }));
}
// Fetch failure still fails open (existing doctrine).
stubCfg.fail = true;
{
  const r = await checkLiveMatchFacts(env, "ليفربول يفوز على أرسنال", "فاز ليفربول على أرسنال بهدفين نظيفين.", DUMMY_ITEM, POST_TIME, {});
  check("fetch failure: fails open (post as-is)", r.ok === true, JSON.stringify(r));
}
stubCfg.fail = false;
restoreFetch();

// ---------- (4) breaking pure check: no FotMob, same rule ----------
check("breaking pure: Lille caption FAILS (no score)", checkResultHasScore("", LILLE_H + " " + LILLE_B).ok === false);
check("breaking pure: scored result PASSES", checkResultHasScore("", "فاز ليفربول على أرسنال بهدفين نظيفين.").ok === true);
check("breaking pure: preview PASSES", checkResultHasScore("", "ليل يستضيف بايرن ميونخ في دوري أبطال أوروبا.").ok === true);
check("breaking pure: draw without score FAILS", checkResultHasScore("", "تعادل ليفربول مع أرسنال في الدوري الإنجليزي.").ok === false);

// ---------- (5) appointment recency: the Ahly draft fails, a real announcement passes ----------
{
  const r = checkBreakingText(AHLY_B, AHLY_ITEM);
  check("Ahly: breaking text FAILS appointment-unverified", r.ok === false && r.reason === "appointment-unverified", JSON.stringify(r));
  const r2 = checkWriterMeaning("", AHLY_B, AHLY_ITEM);
  check("Ahly: ladder meaning gate FAILS appointment-unverified", r2.ok === false && r2.reason === "appointment-unverified", JSON.stringify(r2));
}
{
  const body = "أعلن النادي الأهلي تعيين الحسين عموتة مدربًا جديدًا للفريق الأول لكرة القدم.";
  const item = { title: "الأهلي يعلن تعيين الحسين عموتة مدربًا للفريق الأول", description: "", pubDate: "2026-10-06T10:00:00Z" };
  check("genuine announcement PASSES (source says يعلن/تعيين)", checkBreakingText(body, item).ok === true, JSON.stringify(checkBreakingText(body, item)));
  check("appointment fn: genuine passes", checkAppointmentRecency("", body, item).ok === true);
  check("appointment fn: Ahly staff page fails", checkAppointmentRecency("", AHLY_B, AHLY_ITEM).ok === false);
}
{
  // A match story is not an appointment story: no trigger, no false fail.
  const r = checkWriterMeaning("ليفربول يفوز على أرسنال", "فاز ليفربول على أرسنال بهدفين نظيفين.", DUMMY_ITEM);
  check("match story: appointment gate does not trigger", r.ok === true, JSON.stringify(r));
}

// ---------- (7) the map defects: losc drop + Bayern override, exact matches kept ----------
// "losc lille" keys to "lille" (losc in FM_NM_DROP); Bayern is forced
// to FotMob's "bayern munich"; longest-wins stays so the EXACT
// "tottenham hotspur women" is not demoted to prefix-only "tottenham
// women" (that broke the Vinberg + team-brace e2e tests: the same
// match in two day bundles goes ambiguous on a prefix match).
check("map: losc lille keys to lille", fmTeamKey(arToLatinTeamMap().get("ليل")).k === "lille", arToLatinTeamMap().get("ليل"));
check("map: bayern -> bayern munich (FotMob spelling)", arToLatinTeamMap().get("بايرن ميونخ") === "bayern munich", arToLatinTeamMap().get("بايرن ميونخ"));
check("map: tottenham hotspur women kept (exact)", arToLatinTeamMap().get("توتنهام للسيدات|w") === "tottenham hotspur women", arToLatinTeamMap().get("توتنهام للسيدات|w"));
check("map: manchester city kept", arToLatinTeamMap().get("مانشستر سيتي") === "manchester city", arToLatinTeamMap().get("مانشستر سيتي"));
{
  // The exact women's latins find the women's match (9001), not the
  // men's same-day decoy (9002), even with the same bundle on both days.
  const bundleSpurs = { leagues: [{ matches: [
    { id: 9001, home: { name: "Tottenham Hotspur Women" }, away: { name: "Everton Women" } },
    { id: 9002, home: { name: "Tottenham Hotspur" }, away: { name: "Everton" } },
  ] }] };
  installStub();
  setBundles(bundleSpurs, bundleSpurs);
  const latins = ["توتنهام للسيدات|w", "ايفرتون للسيدات|w"].map((id) => arToLatinTeamMap().get(id));
  const r = await fmFindMatch(env, latins[0], latins[1], ["20261126", "20261125"]);
  check("map: women's latins find the women's match (9001)", r.mid === 9001, JSON.stringify(r));
  restoreFetch();
}

// ---------- (6) new reasons are Grade C (re-pick, never repair) ----------
check("grade: result-no-score -> C", gradeSlotDiag({ ok: false, reason: "result-no-score" }) === "C");
check("grade: result-stale-event -> C", gradeSlotDiag({ ok: false, reason: "result-stale-event" }) === "C");
check("grade: appointment-unverified -> C", gradeSlotDiag({ ok: false, reason: "appointment-unverified" }) === "C");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
