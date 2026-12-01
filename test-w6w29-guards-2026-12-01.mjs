// test-w6w29-guards-2026-12-01.mjs — wave-6 w6w29 regression tests for
// kahwa-worker worker.js L4974-5115 (live main 5a39d342).
// Fixes (all minimal, fail-closed, proven on verbatim live bytes first):
//  (1) w33-F03 / Q-003 P1-5: sameDevelopingStory counted competition /
//      organisation tokens as distinctive — "CAF Champions League:
//      Zamalek appeal accepted" vs "...sign new striker" matched as the
//      same story and the correct pick was refused as publish-stale.
//      DEV_STORY_EN_STOP now holds caf/uefa/fifa/premier/league/cup/
//      champions + الدوري (Arabic "league").
//  (2) w33-F05: CAUSAL_MARKER_RE missed إثر/عقب/بفعل, so both causal
//      arms were blind to those connectives. Added in NORMALISED form
//      (اثر/عقب/بفعل) — checkCausalClaims tests the normTemporalAr
//      draft, so a naive إثر would never match.
//  (3) NEW (w6w29): the renewal guard's trigger was brittle on both
//      sides — RENEWAL_EN_MARKERS were present-tense only ("renewed /
//      extended his contract", "signed a new deal" never matched) and
//      RENEWAL_AR_MARKERS are contiguous phrases only ("جدد النادي
//      عقده" misses: the club sits between verb and عقد). EN regexes
//      now accept -ed forms; AR gains the RENEWAL_AR_RE fallback
//      (renewal verb + عقد within 0-3 words, no \b).
// Still-live pins (NOT fixed here — documented limits, see report
// reports/w6w29.md): w33-F04 (checkNameSpelling strips the prefix
// from the canonical too, so "أمين يامال" passes — dropped-letter
// variant, same class as the header comment's KNOWN LIMIT; a safe fix
// needs the shared stripArPrefix or edit-distance design), Q-003 P1-4
// 2nd instance (APPOINTMENT_ANNOUNCE_RE L4379 is Arabic-only — root
// is shared with checkAppointmentRecency, owned by the L4379 range),
// w30-F01 (countNamedSourcePersons counts generic windows — root at
// L4599-4647, trio design question per its brief).
// Run: node test-w6w29-guards-2026-12-01.mjs
import {
  checkCausalClaims,
  checkDevelopingStoryFreshness,
  checkNamedPersonRequired,
  checkNameSpelling,
  sameDevelopingStory,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- (1) F03: competition tokens are not distinctive ----------
check("1a F03 fixed: CAF CL different stories do NOT match",
  sameDevelopingStory({ title: "CAF Champions League: Zamalek appeal accepted", description: "" }, { title: "CAF Champions League: Zamalek sign new striker", description: "" }) === false);
check("1b F03 fixed: Arabic league pair does NOT match",
  sameDevelopingStory({ title: "الدوري الإسباني: برشلونة يفوز على إشبيلية", description: "" }, { title: "الدوري الإسباني: برشلونة يتعاقد مع مهاجم جديد", description: "" }) === false);
check("1c F03: comment example still does NOT match",
  sameDevelopingStory({ title: "CAF fines Zamalek for crowd trouble", description: "" }, { title: "CAF approves Zamalek appeal", description: "" }) === false);
check("1d F03: genuine same story still matches (arm 3)",
  sameDevelopingStory({ title: "Zamalek sign new striker from Al Ahly", description: "" }, { title: "Zamalek sign striker after Al Ahly talks", description: "" }) === true);

// ---------- (2) F05: causal markers اثر/عقب/بفعل ----------
const SRC7 = { title: "Karbalaa started with only seven players", description: "Karbalaa took to the field with only 7 players due to a financial crisis" };
const SRC_NORED = { title: "Striker missed the game", description: "the striker was absent for personal reasons" };
check("2a F05 fixed: arm (a) fires on إثر",
  eq(checkCausalClaims("تقلص إلى 7 لاعبين فقط إثر الإصابات", "", SRC7), { ok: false, reason: "causal-reversed", bad: ["causal:reversed-to-7"] }),
  "got=" + JSON.stringify(checkCausalClaims("تقلص إلى 7 لاعبين فقط إثر الإصابات", "", SRC7)));
check("2b F05 fixed: arm (a) fires on عقب",
  eq(checkCausalClaims("تقلص إلى 7 لاعبين فقط عقب الإصابات", "", SRC7), { ok: false, reason: "causal-reversed", bad: ["causal:reversed-to-7"] }));
check("2c F05 fixed: arm (a) fires on بفعل",
  eq(checkCausalClaims("تقلص إلى 7 لاعبين فقط بفعل الإصابات", "", SRC7), { ok: false, reason: "causal-reversed", bad: ["causal:reversed-to-7"] }));
check("2d F05: بسبب control still fires",
  eq(checkCausalClaims("تقلص إلى 7 لاعبين فقط بسبب الإصابات", "", SRC7), { ok: false, reason: "causal-reversed", bad: ["causal:reversed-to-7"] }));
check("2e F05 fixed: arm (b) fires on إثر (unsupported suspension)",
  eq(checkCausalClaims("غاب المهاجم إثر الإيقاف", "", SRC_NORED), { ok: false, reason: "causal-unsupported", bad: ["causal:unsupported-suspension"] }),
  "got=" + JSON.stringify(checkCausalClaims("غاب المهاجم إثر الإيقاف", "", SRC_NORED)));
check("2f F05: temporal عقب with no lexicon concept still passes",
  checkCausalClaims("احتفل الفريق عقب نهاية المباراة", "", SRC_NORED).ok === true);
check("2g F05: عقب + red card, ungrounded, refused",
  eq(checkCausalClaims("سجل الفريق عقب طرد لاعبه", "", SRC_NORED), { ok: false, reason: "causal-unsupported", bad: ["causal:unsupported-red-card"] }));
check("2h F05: عقب + red card, grounded in source, passes",
  checkCausalClaims("سجل الفريق عقب طرد لاعبه", "", { title: "Player sent off", description: "the referee showed a red card to the defender" }).ok === true);

// ---------- (3) NEW-REN: renewal trigger past tense + AR possessives ----------
const SRC_REN = (t) => ({ title: "Real Madrid: Vinicius Junior " + t, description: "Vinicius Junior has agreed terms with Real Madrid" });
const REN_REFUSED = { ok: false, reason: "renewal-nameless", bad: ["renewal-nameless"] };
check("3a NEW-REN fixed: 'renewed his contract' refuses nameless draft",
  eq(checkNamedPersonRequired("مدد النادي عقد لاعبه", "", SRC_REN("renewed his contract")), REN_REFUSED),
  "got=" + JSON.stringify(checkNamedPersonRequired("مدد النادي عقد لاعبه", "", SRC_REN("renewed his contract"))));
check("3b NEW-REN fixed: 'extended his contract' refuses nameless draft",
  eq(checkNamedPersonRequired("مدد النادي عقد لاعبه", "", SRC_REN("extended his contract")), REN_REFUSED));
check("3c NEW-REN fixed: 'signed a new deal' refuses nameless draft",
  eq(checkNamedPersonRequired("مدد النادي عقد لاعبه", "", { title: "Real Madrid: Vinicius Junior signed a new deal", description: "Vinicius Junior signed a new deal with Real Madrid" }), REN_REFUSED));
check("3d NEW-REN fixed: 'جدد النادي عقده' refuses nameless draft",
  eq(checkNamedPersonRequired("جدد النادي عقده", "", SRC_REN("renewed his contract")), REN_REFUSED));
check("3e NEW-REN fixed: 'وقع النادي عقد لاعبه الجديد' refuses nameless draft",
  eq(checkNamedPersonRequired("وقع النادي عقد لاعبه الجديد", "", SRC_REN("renewed his contract")), REN_REFUSED));
check("3f NEW-REN: present-tense 'renews / extends' still refuse",
  eq(checkNamedPersonRequired("مدد النادي عقد لاعبه", "", SRC_REN("renews his contract")), REN_REFUSED) &&
  eq(checkNamedPersonRequired("مدد النادي عقد لاعبه", "", SRC_REN("extends his contract")), REN_REFUSED));
check("3g NEW-REN: exact-phrase control 'جدد عقده' still refuses",
  eq(checkNamedPersonRequired("جدد عقده", "", SRC_REN("renewed his contract")), REN_REFUSED));
check("3h NEW-REN: renewal verb without عقد still passes (no false trigger)",
  checkNamedPersonRequired("جدد النادي تشكيلته", "", { title: "النادي يجدد عقده", description: "النادي يجدد عقده" }).ok === true);

// ---------- (4) checkDevelopingStoryFreshness controls (unchanged) ----------
const NOW = Date.parse("2026-11-30T12:00:00Z");
const PICK = { title: "CAF fines Zamalek for crowd trouble", description: "", pubDate: "2026-11-30T10:00:00Z" };
const UPD = { title: "CAF fines Zamalek for crowd trouble after appeal", description: "", pubDate: "2026-11-30T11:00:00Z" };
check("4a FRESH: newer same-story update refused",
  eq(checkDevelopingStoryFreshness(PICK, [PICK, UPD], NOW), { ok: false, bad: ["publish-stale:newer-update"], newer: { title: UPD.title, pubDate: UPD.pubDate } }));
check("4b FRESH: 4-min-newer update within grace passes",
  checkDevelopingStoryFreshness(PICK, [PICK, { title: UPD.title, description: "", pubDate: "2026-11-30T10:04:00Z" }], NOW).ok === true);
check("4c FRESH: future-dated update passes",
  checkDevelopingStoryFreshness(PICK, [PICK, { title: UPD.title, description: "", pubDate: "2026-11-30T13:00:00Z" }], NOW).ok === true);
check("4d FRESH: stale update (older than 240m) passes",
  checkDevelopingStoryFreshness(PICK, [PICK, { title: UPD.title, description: "", pubDate: "2026-11-30T06:00:00Z" }], NOW).ok === true);
check("4e FRESH: undated pick passes",
  checkDevelopingStoryFreshness({ title: "x", description: "" }, [UPD], NOW).ok === true);

// ---------- (5) still-live pins (known limits — behaviour pinned, not fixed) ----------
check("5a LIMIT (w33-F04): 'أمين يامال' still passes checkNameSpelling (dropped-ل variant)",
  checkNameSpelling("أمين يامال يسجل هدفا", "").ok === true);
check("5b LIMIT (w33-F04): سليغرز control still flags",
  eq(checkNameSpelling("رينيه سليغرز تقود أرسنال", ""), { ok: false, reason: "name-spelling", bad: ["name:spelling:رينيه سليغرز!=رينيه سليغرس"] }));
check("5c LIMIT (Q-003 P1-4): English appointment source still skips the guard",
  checkNamedPersonRequired("المدرب يقود الفريق", "", { title: "Club announces appointment of new head coach", description: "The club has announced the appointment of a new head coach" }).ok === true);
check("5d LIMIT (w30-F01): generic bigram 'عقد جديد' still defeats the renewal guard",
  checkNamedPersonRequired("عقد جديد للاعب", "وقع النادي عقد جديد", { title: "النادي يعلن عقد جديد", description: "أعلن النادي عقد جديد مع لاعبه" }).ok === true);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
