// Phase 2 slice w05 — regression test for kahwa-worker-w32-F01:
// srcOfficial / draftOfficial matched "unofficial" / "غير رسمي" by
// substring, so an UNOFFICIAL source/draft was read as OFFICIAL:
// fail-open (a draft attributing a 365/FotMob XI to UEFA passed) and
// fail-closed (correct drafts re-picked whenever the source honestly
// said unofficial). Fix: EN arm uses a word boundary (/\bofficial/,
// so "unofficial" never matches); AR arm is guarded by the
// غير/ليس/ليست negation (same guard as the AWARD_LABEL_RE fix in open
// PR #142). The draft side gains no EN arm — that asymmetry is the
// brief's trio note, deliberately untouched here.
// Run: node test-phase2-w05-w32-F01.mjs
import { checkAwardNames } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + JSON.stringify(extra))); cond ? pass++ : fail++; };

const H10 = "ثلاثة لاعبين من ريال مدريد وبرشلونة في التشكيلة المثالية";
const TOTW_365 = { title: "365Scores Champions League Team of the Week", description: "The 365Scores Team of the Week features Kylian Mbappé (9.9) and Jude Bellingham of Real Madrid and Anthony Gordon of Barcelona.", sourceName: "365Scores" };
const TOTW_FOT = { title: "FotMob Team of the Week", description: "The FotMob Team of the Week features Kylian Mbappé (9.9) and Jude Bellingham of Real Madrid and Anthony Gordon of Barcelona.", sourceName: "FotMob" };
const B3mix365 = "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية لدوري أبطال أوروبا حسب 365: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.";
const B3official = "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة الرسمية لدوري أبطال أوروبا حسب اليويفا: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.";
const B3fot = "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية لدوري أبطال أوروبا حسب فوت موب: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.";
const B3unofficialDraft = "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة غير الرسمية لدوري أبطال أوروبا حسب 365: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.";

// Fail-open hole, now closed: official draft on a 365 source whose text
// happens to say "unofficial" must still be refused.
const srcUn = { ...TOTW_365, description: TOTW_365.description + " This is an unofficial fan selection." };
check("official draft + 'unofficial' 365 src is refused", checkAwardNames(H10, B3official, srcUn).ok === false, checkAwardNames(H10, B3official, srcUn));

// Fail-closed, now fixed: correct drafts on an unofficial source pass.
const rD = checkAwardNames(H10, B3fot, { ...TOTW_FOT, description: TOTW_FOT.description + " This is an unofficial fan selection." });
check("correct FotMob draft + 'unofficial' src passes", rD.ok === true, rD);
const rE = checkAwardNames(H10, B3fot, { ...TOTW_FOT, description: TOTW_FOT.description + " التشكيلة غير الرسمية حسب تصويت الجماهير." });
check("correct FotMob draft + 'غير رسمي' src passes", rE.ok === true, rE);
const rF = checkAwardNames(H10, B3unofficialDraft, TOTW_365);
check("draft honestly saying 'غير الرسمية' + 365 src passes", rF.ok === true, rF);
// Negation variants.
const rG = checkAwardNames(H10, B3fot, { ...TOTW_FOT, description: TOTW_FOT.description + " التشكيلة ليست رسمية، بل من تصويت الجماهير." });
check("correct FotMob draft + 'ليست رسمية' src passes", rG.ok === true, rG);
const rH = checkAwardNames(H10, "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة غير الرسمي لدوري أبطال أوروبا حسب 365: كيليان مبابي وجود بيلينغهام وأنتوني جوردون.", TOTW_365);
check("draft saying 'غير الرسمي' (masculine) + 365 src passes", rH.ok === true, rH);

// Controls: genuine official still counts as official.
check("CONTROL: official draft on plain 365 src still refused", checkAwardNames(H10, B3official, TOTW_365).ok === false);
check("CONTROL: correct 365 draft on plain 365 src still passes", checkAwardNames(H10, B3mix365, TOTW_365).ok === true);
check("CONTROL: correct FotMob draft on plain FotMob src still passes", checkAwardNames(H10, B3fot, TOTW_FOT).ok === true);

console.log("TOTAL pass=" + pass + " fail=" + fail);
process.exit(fail ? 1 : 0);
