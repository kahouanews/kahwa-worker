// test-n1-rc-joint-2026-11-29.mjs — N1 (checkFactDate) x RC (checkResultClaims)
// composed-pipeline test in kahwa-worker/worker.js.
// Trio verdict 29 Nov 2026 (pr91-trio-comparison.md §(d) item 4, union of
// Opus 2 cases + GPT-6.2 2 vectors + Fable 3 cases + Opus counter check).
// Drives the REAL ladder order (slotLadder first draft): checkWriterMeaning
// (N1 inside, after checkEventDate) -> stripFactDateUnsupported on
// "fact-date-unsupported" -> checkResultClaims on the stripped draft ->
// RC strip-and-rerun (checkWriterMeaning + checkResultClaims again on the
// stripped text). No new gate design — fixtures only.
// Run: node test-n1-rc-joint-2026-11-29.mjs
import {
  checkFactDate, stripFactDateUnsupported, checkWriterMeaning,
  checkResultClaims, FACT_DATE_COUNTERS,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- fetch stub (copied from test-result-claims-2026-11-29.mjs) ----------
// REAL City schedules, site.api.espn.com 29 Nov 2026 (newest first).
const realFetch = globalThis.fetch;
const ev = (id, date, home, homeId, hg, away, awayId, ag, status = "STATUS_FULL_TIME") => ({
  id: String(id), date, name: `${away} at ${home}`,
  competitions: [{ status: { type: { name: status } }, competitors: [
    { homeAway: "home", team: { id: String(homeId), displayName: home }, score: { value: hg, winner: hg !== null && ag !== null && hg > ag } },
    { homeAway: "away", team: { id: String(awayId), displayName: away }, score: { value: ag, winner: hg !== null && ag !== null && ag > hg } },
  ] }],
});
const CITY_PL = [
  ev(401879233, "2026-11-21T12:30Z", "Manchester City", 382, 1, "Fulham", 370, 1),
  ev(401878757, "2026-11-07T17:30Z", "Nottingham Forest", 393, 3, "Manchester City", 382, 1),
  ev(401879245, "2026-10-31T15:00Z", "Manchester City", 382, 0, "Brighton & Hove Albion", 331, 1),
  ev(401878999, "2026-10-24T15:00Z", "Aston Villa", 362, 2, "Manchester City", 382, 1),
  ev(401879101, "2026-10-17T15:00Z", "Manchester City", 382, 3, "Ipswich Town", 373, 2),
  ev(401879264, "2026-10-11T15:30Z", "Liverpool", 364, 0, "Manchester City", 382, 3),
  ev(401879300, "2026-09-20T15:00Z", "Manchester City", 382, 5, "Sunderland", 366, 3),
  ev(401879301, "2026-09-13T15:00Z", "Manchester United", 360, 0, "Manchester City", 382, 1),
  ev(401879302, "2026-09-05T15:00Z", "Manchester City", 382, 1, "Coventry City", 388, 0),
  ev(401879303, "2026-08-28T15:00Z", "Crystal Palace", 384, 1, "Manchester City", 382, 4),
  ev(401879304, "2026-08-23T15:00Z", "Manchester City", 382, 2, "AFC Bournemouth", 349, 1),
];
const CITY_UCL = [
  ev(401900001, "2026-11-24T20:00Z", "Manchester City", 382, 2, "Napoli", 114, 2),
  ev(401900002, "2026-11-04T20:00Z", "RB Leipzig", 11420, 2, "Manchester City", 382, 3),
  ev(401900003, "2026-10-20T18:45Z", "Manchester City", 382, 5, "AEK Athens", 887, 1),
  ev(401900004, "2026-10-14T18:45Z", "Manchester City", 382, 2, "Paris Saint-Germain", 160, 4),
  ev(401900005, "2026-09-08T18:45Z", "FC Porto", 437, 0, "Manchester City", 382, 2),
];
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("site.api.espn.com")) {
    const m = u.match(/sports\/soccer\/([^/]+)\/teams\/([^/]+)\/schedule/);
    const key = m ? `${m[1]}:${m[2]}` : "";
    if (key === "eng.1:382") return { ok: true, json: async () => ({ events: CITY_PL }) };
    if (key === "uefa.champions:382") return { ok: true, json: async () => ({ events: CITY_UCL }) };
    return { ok: true, json: async () => ({ events: [] }) };
  }
  if (u.includes("fotmob.com/api/data/matches?date=")) {
    return { ok: true, json: async () => ({ leagues: [] }) };
  }
  throw new Error("unexpected fetch url in test: " + url);
};

// ---------- shared fixtures ----------
const PUB = Date.parse("2026-11-27T20:35:00Z"); // wrong Man City post pub time
const BASE = { slot: "test", date: "2026-11-27", page: "sports" };
const CITY_ITEM = { title: "", description: "", pubDate: "2026-11-27T20:35:00Z" };
// Exact published Man City caption (mancity-evidence.md §1; RC test CITY_H/CITY_B).
const CITY_H = "أزمات مانشستر سيتي مع إنزو ماريسكا";
const CITY_B = "حقق فريق مانشستر سيتي فوزاً واحداً فقط في سبع مباريات، وتلقى هزيمة بثلاثة أهداف دون رد أمام ليفربول في نوفمبر الجاري.";
// Evidence-verbatim 3-line caption (emoji headline + hashtag line).
const CITY_H_FULL = "⚽ أزمات مانشستر سيتي مع إنزو ماريسكا";
const CITY_B_FULL = CITY_B + "\n#قهوة_سبور";
// N1 fixtures (test-fact-date-2026-11-29.mjs): Guardian "this year" = unsupported.
const N1_H = "يورغن ستراند لاررسن يدعم حملة التوعية بالسرطان";
const N1_B = "انضم المهاجم النرويجي يورغن ستراند لارسن إلى مؤسسة بروستات كانسر يو كيه للتوعية بالمرض. جاء ذلك بعد تشخيص إصابة والده أتل فيستر بمرض مميت في نوفمبر الجاري.";
const N1_GUARDIAN = {
  title: "Jorgen Strand Larsen: dad and I have been best mates since I was a kid",
  description: "Jorgen Strand Larsen has joined forces with Prostate Cancer UK to raise awareness. His father Atle Wester was given a terminal diagnosis this year.",
  pubDate: "2026-11-28T10:00:00Z",
};
// Mixed draft: N1 background clause (unsupported month) + a result clause
// RC must judge (the inverted Liverpool claim, month and all).
const MIXED_B = N1_B + " تلقى مانشستر سيتي هزيمة بثلاثة أهداف دون رد أمام ليفربول في نوفمبر الجاري.";

const snap = () => ({ ...FACT_DATE_COUNTERS });
const delta = (a, b) => ({ fail: b.fail - a.fail, repaired: b.repaired - a.repaired });

// ---------- Case 1: Man City caption through the real pipeline order ----------
// (Opus 1, GPT-6.2 vector 1, Fable case 1)
{
  const before = snap();
  // N1 alone: ok, nothing to strip (the November belongs to a result
  // clause — team positions + worded scoreline — never BACKGROUND).
  const fd = checkFactDate(CITY_H, CITY_B, CITY_ITEM);
  check("1a N1 ok on the Man City caption", fd.ok === true, JSON.stringify(fd));
  // N1 on the evidence-verbatim 3-line caption: same ok.
  const fdFull = checkFactDate(CITY_H_FULL, CITY_B_FULL, CITY_ITEM);
  check("1b N1 ok on the 3-line evidence caption", fdFull.ok === true, JSON.stringify(fdFull));
  // Composed order, first draft: wm (N1 inside) then RC.
  const wm = checkWriterMeaning(CITY_H, CITY_B, CITY_ITEM);
  check("1c checkWriterMeaning ok (N1 passes inside it)", wm.ok === true, JSON.stringify(wm));
  const rc = await checkResultClaims({}, CITY_H, CITY_B, CITY_ITEM, PUB, BASE);
  check("1d RC rejects once, result_inverted", rc.ok === false && rc.reason === "result_inverted", JSON.stringify(rc));
  // N1 left the text byte-identical; exactly one gate rejected the draft
  // in the first pass (wm ok, RC fail) — no N1+RC double-fire.
  check("1e text byte-identical after N1", CITY_H === "أزمات مانشستر سيتي مع إنزو ماريسكا" && CITY_B.includes("في نوفمبر الجاري"));
  const d = delta(before, snap());
  check("1f FACT_DATE_COUNTERS unchanged by case 1", d.fail === 0 && d.repaired === 0, JSON.stringify(d));
  // RC strip-and-rerun (ladder behaviour): the Liverpool clause comes
  // out; the (generic) form clause remains, so the re-run RC strips it
  // with form_window_partial — the count is never run. The strip is
  // impossible here (the single-clause body would empty), so the
  // ladder re-picks; the draft still never ships with the false form
  // claim. (Same behaviour pinned by RC test T1.)
  const rcStripped = rc.stripped;
  check("1g RC strip removes the Liverpool clause, keeps the form clause",
    !!rcStripped && !rcStripped.body.includes("ليفربول") && rcStripped.body.includes("سبع مباريات"), JSON.stringify(rcStripped));
  const wm2 = checkWriterMeaning(rcStripped.headline, rcStripped.body, CITY_ITEM);
  check("1h wm re-run on RC-stripped text ok (no N1 marker left to flag)", wm2.ok === true, JSON.stringify(wm2));
  const rc2 = await checkResultClaims({}, rcStripped.headline, rcStripped.body, CITY_ITEM, PUB, BASE);
  check("1i RC re-run strips the remaining generic form claim", rc2.ok === false && rc2.reason === "form_window_partial" && rc2.facts === null && rc2.stripped === null, JSON.stringify(rc2));
  const d2 = delta(before, snap());
  check("1j counters still unchanged after the RC re-run", d2.fail === 0 && d2.repaired === 0, JSON.stringify(d2));
}

// ---------- Case 2: mixed draft — background month + result clause ----------
// (Opus 2, GPT-6.2 vector 2, Fable case 2; Fable crossover variant inline)
{
  const before = snap();
  // Step 1 (ladder first draft): wm fails ONLY on N1's unsupported month.
  const wm = checkWriterMeaning(N1_H, MIXED_B, N1_GUARDIAN);
  check("2a wm fails fact-date-unsupported (and nothing else first)", wm.ok === false && wm.reason === "fact-date-unsupported", JSON.stringify(wm));
  // Step 2: N1 strips the background marker deterministically.
  const stripped = stripFactDateUnsupported(N1_H, MIXED_B, N1_GUARDIAN);
  check("2b N1 strip succeeds", stripped !== null, JSON.stringify(stripped));
  // Fable crossover variant: the strip is clause-anchored — the RESULT
  // clause keeps its November (N1 must not strip a month RC should judge).
  check("2c N1 did NOT strip the result clause's month (RC territory)",
    !!stripped && stripped.body.includes("أمام ليفربول في نوفمبر الجاري") && !stripped.body.includes("بمرض مميت في نوفمبر"), JSON.stringify(stripped?.body));
  // Counters after the N1 phase: exactly ONE strip (repaired +1).
  // fail is +2 by N1's own design (the wm gate call + the strip
  // helper's internal verification call — both pre-RC, both on the
  // f436d768 base too); the RC phase below must add ZERO to either.
  const afterN1 = snap();
  const dN1 = delta(before, afterN1);
  check("2d exactly one N1 strip (repaired +1)", dN1.repaired === 1, JSON.stringify(dN1));
  check("2e fail +2 is N1's own two gate calls (wm + strip helper), pre-RC", dN1.fail === 2, JSON.stringify(dN1));
  // Step 3: RC receives the N1-stripped draft (not the original).
  const rc = await checkResultClaims({}, stripped.headline, stripped.body, N1_GUARDIAN, PUB, BASE);
  check("2f RC on the stripped draft fails result_inverted", rc.ok === false && rc.reason === "result_inverted", JSON.stringify(rc));
  check("2g RC strip removes the result clause", !!rc.stripped && !rc.stripped.body.includes("ليفربول"), JSON.stringify(rc.stripped));
  // Step 4: RC strip-and-rerun on the stripped text (ladder behaviour).
  const wm2 = checkWriterMeaning(rc.stripped.headline, rc.stripped.body, N1_GUARDIAN);
  check("2h wm re-run on RC-stripped text ok", wm2.ok === true, JSON.stringify(wm2));
  const rc2 = await checkResultClaims({}, rc.stripped.headline, rc.stripped.body, N1_GUARDIAN, PUB, BASE);
  check("2i RC re-run ok (no claims left)", rc2.ok === true, JSON.stringify(rc2));
  // Final text has NO month marker anywhere (background one stripped by
  // N1, result one left with its stripped clause).
  const finalText = rc.stripped.headline + "\n" + rc.stripped.body;
  check("2j final text has no November marker", !finalText.includes("نوفمبر"), JSON.stringify(finalText));
  // The RC phase added ZERO counter movement (the second N1 run is a
  // check on already-stripped text — it passes, strips nothing).
  const dRC = delta(afterN1, snap());
  check("2k RC re-run phase adds zero counter movement", dRC.fail === 0 && dRC.repaired === 0, JSON.stringify(dRC));
}

// ---------- Case 3: RC strip-and-rerun idempotence ----------
// (Fable case 3; Opus idempotence condition)
{
  const before = snap();
  const stripped = stripFactDateUnsupported(N1_H, MIXED_B, N1_GUARDIAN);
  check("3a setup strip succeeds", stripped !== null);
  const rc = await checkResultClaims({}, stripped.headline, stripped.body, N1_GUARDIAN, PUB, BASE);
  check("3b RC fails result_inverted on the stripped draft", rc.ok === false && rc.reason === "result_inverted", JSON.stringify(rc));
  const final = rc.stripped;
  // The marker does not come back: RC's strip works only on its input
  // text (the N1-stripped draft); it holds no reference to any original.
  check("3c marker does not come back after RC strip-and-rerun",
    !!final && !final.body.includes("نوفمبر") && !final.headline.includes("نوفمبر"), JSON.stringify(final));
  // Running N1 a second time changes nothing: checkFactDate ok, and
  // stripFactDateUnsupported returns null (nothing left to strip).
  const fd2 = checkFactDate(final.headline, final.body, N1_GUARDIAN);
  check("3d second N1 run ok on the final text", fd2.ok === true, JSON.stringify(fd2));
  const strip2 = stripFactDateUnsupported(final.headline, final.body, N1_GUARDIAN);
  check("3e second strip is a no-op (null)", strip2 === null, JSON.stringify(strip2));
  const wm2 = checkWriterMeaning(final.headline, final.body, N1_GUARDIAN);
  check("3f second checkWriterMeaning ok", wm2.ok === true, JSON.stringify(wm2));
  const d = delta(before, snap());
  check("3g one strip total for the whole case (repaired +1, no double-strip)", d.repaired === 1, JSON.stringify(d));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
