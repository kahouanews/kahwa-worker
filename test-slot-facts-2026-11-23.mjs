// test-slot-facts-2026-11-23.mjs — deterministic fact check for slot LLM
// output (sports audit 2026-11-23). The Arabic gate grades language only;
// four Sports posts invented facts the source never stated. checkSlotFacts
// requires every number/date in the LLM output to appear in the source
// (title + full description). Run: node test-slot-facts-2026-11-23.mjs
import { checkSlotFacts, slotSourceText, checkArabicTypos } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- fixtures: the four bad posts from the 2026-11-23 audit ----------
const MAN_UTD = {
  title: "Liverpool 4-0 Manchester United: Arne Slot's side thrash Ruben Amorim's men",
  description: "Liverpool thrashed Manchester United 4-0 at Anfield on Sunday, 22 November 2026. Szoboszlai (10'), Wirtz (13'), Ngumoha (66') and Munoz (82') scored the goals.",
  pubDate: "Sun, 22 Nov 2026 20:00:00 GMT",
  sourceName: "BBC",
};
const PREVIEW = {
  title: "Liverpool vs Manchester United preview: team news and kick-off time",
  description: "Liverpool host Manchester United at Anfield on Sunday, with kick-off at 16:30.",
  pubDate: "Sun, 22 Nov 2026 12:00:00 GMT",
  sourceName: "BBC",
};
const CITY_WOMEN = {
  title: "Tottenham 3-1 Man City: Spurs stun the champions",
  description: "Khadija Shaw scored in the 10th minute for Manchester City, but Tottenham came back to win 3-1.",
  pubDate: "Sun, 22 Nov 2026 14:00:00 GMT",
  sourceName: "BBC",
};
const BLACKBURN = {
  title: "Burnley 2-2 Blackburn: Cantwell penalty earns a point",
  description: "Burnley drew 2-2 with Blackburn Rovers at Turf Moor on Sunday, 22 November 2026. Cantwell scored a penalty in the 74th minute.",
  pubDate: "Sun, 22 Nov 2026 17:00:00 GMT",
  sourceName: "BBC",
};

// ---------- (1) the four audit cases must FAIL ----------
check("Man Utd 'lost by three goals' fails (3 not in a 4-0 source)",
  checkSlotFacts("مانشستر يونايتد يخسر بثلاثية", "خسر مانشستر يونايتد بثلاثة أهداف أمام ليفربول في الدوري الإنجليزي.", MAN_UTD).ok === false);
check("Man Utd fail names the bad number",
  (checkSlotFacts("مانشستر يونايتد يخسر بثلاثية", "خسر مانشستر يونايتد بثلاثة أهداف أمام ليفربول.", MAN_UTD).bad || []).join(",").includes("word:3"));
check("Liverpool preview 'الرابع من الشهر الجاري' fails (pubDate 22 Nov)",
  checkSlotFacts("ليفربول يستضيف مانشستر يونايتد", "يستضيف ليفربول مانشستر يونايتد في الرابع من الشهر الجاري على ملعب أنفيلد.", PREVIEW).ok === false);
check("Man City Women 'Amelia Shaw 12\\'' fails (source: Khadija Shaw 10th)",
  checkSlotFacts("أميليا شو تسجل في الدقيقة 12", "سجلت أميليا شو هدف التقدم لمانشستر سيتي في الدقيقة 12 من المباراة.", CITY_WOMEN).ok === false);
check("Blackburn '1 نوفمبر' fails (match 22 Nov)",
  checkSlotFacts("بيرنلي يتعادل مع بلاكبيرن", "تعادل بيرنلي مع بلاكبيرن بهدفين لمثلهما في 1 نوفمبر على ملعب تورف مور.", BLACKBURN).ok === false);
check("Blackburn 'الأول من نوفمبر' (word form) fails too",
  checkSlotFacts("بيرنلي يتعادل مع بلاكبيرن", "تعادل بيرنلي مع بلاكبيرن في الأول من نوفمبر على ملعب تورف مور.", BLACKBURN).ok === false);
check("Hallucinated score pair 2-1 fails against a 3-1 source",
  checkSlotFacts("توتنهام يفوز 2-1", "فاز توتنهام على مانشستر سيتي بهدفين مقابل هدف واحد.", CITY_WOMEN).ok === false);
check("Wrong month '22 ديسمبر' fails (pubDate 22 Nov)",
  checkSlotFacts("ليفربول يفوز 4-0", "فاز ليفربول على مانشستر يونايتد بأربعة أهداف دون رد في 22 ديسمبر.", MAN_UTD).ok === false);

// ---------- (2) correct posts must PASS ----------
check("Correct 4-0 post passes (pair + word 4 both in source)",
  checkSlotFacts("ليفربول يكتسح مانشستر يونايتد 4-0", "فاز ليفربول على مانشستر يونايتد بأربعة أهداف دون رد في أنفيلد.", MAN_UTD).ok === true);
check("Correct minute as Arabic ordinal passes (العاشرة vs source 10th)",
  checkSlotFacts("شو تسجل في الدقيقة العاشرة", "سجلت خديجة شو هدف التقدم لمانشستر سيتي في الدقيقة العاشرة.", CITY_WOMEN).ok === true);
check("Correct date '22 نوفمبر' passes (pubDate 22 Nov)",
  checkSlotFacts("ليفربول يفوز 4-0", "فاز ليفربول على مانشستر يونايتد بأربعة أهداف دون رد في 22 نوفمبر على ملعب أنفيلد.", MAN_UTD).ok === true);
check("Yesterday's match date passes (22 Nov vs pubDate 23 Nov)",
  checkSlotFacts("ليفربول يفوز 4-0", "فاز ليفربول على مانشستر يونايتد بأربعة أهداف دون رد في 22 نوفمبر.", { ...MAN_UTD, pubDate: "Mon, 23 Nov 2026 08:00:00 GMT" }).ok === true);
check("Correct 3-1 pair passes",
  checkSlotFacts("توتنهام يفوز 3-1", "فاز توتنهام على مانشستر سيتي بثلاثة أهداف مقابل هدف واحد.", CITY_WOMEN).ok === true);
check("Small numbers 0-2 exempt (هدفان, no number claim)",
  checkSlotFacts("المهاجم يسجل هدفين", "سجل المهاجم هدفين في المباراة.", MAN_UTD).ok === true);
check("Year 2026 exempt when absent from source",
  checkSlotFacts("كأس العالم 2026", "تستعد المنتخبات لكأس العالم 2026.", PREVIEW).ok === true);
check("Arabic-Indic digits ٤-٠ normalise to the 4-0 source",
  checkSlotFacts("ليفربول يفوز ٤-٠", "فاز ليفربول على مانشستر يونايتد بأربعة أهداف دون رد.", MAN_UTD).ok === true);
check("English word number in source counts (four goals -> 4)",
  checkSlotFacts("ليفربول يفوز بأربعة", "فاز ليفربول على مانشستر يونايتد بأربعة أهداف.", { ...MAN_UTD, description: "Liverpool beat Manchester United by four goals at Anfield." }).ok === true);

// ---------- (3) slotSourceText: full text, HTML stripped, capped ----------
const htmlItem = { title: "T", description: "<p>Liverpool beat Manchester United 4-0 at Anfield.</p><p>Szoboszlai scored in the 10th minute.</p>", sourceName: "BBC" };
const st = slotSourceText(htmlItem);
check("slotSourceText strips HTML tags", !st.includes("<") && st.includes("4-0") && st.includes("10th"), JSON.stringify(st));
check("slotSourceText keeps the full description (not just the first sentence)",
  st.includes("Szoboszlai"), JSON.stringify(st));
const longItem = { title: "T", description: "x".repeat(2000), sourceName: "BBC" };
const stLong = slotSourceText(longItem);
check("slotSourceText caps at ~1500 chars with an ellipsis", stLong.length <= 1501 && stLong.endsWith("…"), String(stLong.length));
check("checkSlotFacts uses the full description, not the first sentence",
  checkSlotFacts("ليفربول يفوز 4-0", "فاز ليفربول 4-0.", { ...MAN_UTD, description: "First sentence has no numbers. Second sentence: Liverpool beat Manchester United 4-0 at Anfield." }).ok === true);

// ---------- (4) typo guard (sports audit item 2, 2026-11-23) ----------
// The two attested corruptions from the audit: the Hull post's "منافسهق"
// (BPE token-boundary gluing) and the Bruno Fernandes post's "قايد"
// (dialectal spelling of قائد). Both must fail checkSlotFacts as
// typo:<word> (Grade C -> re-pick), never reach a post.
check("checkArabicTypos flags منافسهق",
  checkArabicTypos("خسر مانشستر يونايتد أمام منافسهق في المباراة.").includes("منافسهق"));
check("checkArabicTypos flags قايد",
  checkArabicTypos("قال قايد الفريق إن المباراة كانت صعبة.").includes("قايد"));
check("checkArabicTypos flags العباراة as text",
  checkArabicTypos("انتهت العباراة بالتعادل.").includes("العباراة"));
check("checkArabicTypos flags prefixed forms (القايد)",
  checkArabicTypos("قال القايد إن الفريق جاهز.").includes("القايد"));
check("checkArabicTypos flags triple-letter elongation (مبروووك)",
  checkArabicTypos("سجل مبروووك هدفا جميلا.").length === 1);
check("checkArabicTypos passes clean text (منافسه/قائد/القهوة)",
  checkArabicTypos("فاز ليفربول على منافسه بأربعة أهداف، وقال قائد الفريق إن القهوة كانت حاضرة.").length === 0);
check("checkArabicTypos passes المباراة (no العباراة false positive)",
  checkArabicTypos("نهاية المباراة بالتعادل بين الفريقين.").length === 0);
check("checkArabicTypos passes شاهق (4 letters) and الممر (double letter)",
  checkArabicTypos("سجل هدفا شاهقا من مسافة بعيدة في الممر الأيمن.").length === 0);
check("checkArabicTypos ignores diacritics (قَايد still flags)",
  checkArabicTypos("قال قَايد الفريق إن المباراة كانت صعبة.").length === 1);
check("Hull typo fails checkSlotFacts as typo:منافسهق",
  (() => { const r = checkSlotFacts("هال سيتي يخسر", "خسر هال سيتي أمام منافسهق في المباراة.", MAN_UTD); return r.ok === false && (r.bad || []).some((b) => b === "typo:منافسهق"); })());
check("Fernandes typo fails checkSlotFacts as typo:قايد",
  (() => { const r = checkSlotFacts("برونو فرنانديز قائد يونايتد", "قال قايد الفريق إن المباراة كانت صعبة.", MAN_UTD); return r.ok === false && (r.bad || []).some((b) => b === "typo:قايد"); })());
check("a clean draft still passes checkSlotFacts (no typo false positive)",
  checkSlotFacts("ليفربول يفوز 4-0", "فاز ليفربول على مانشستر يونايتد بأربعة أهداف دون رد في أنفيلد.", MAN_UTD).ok === true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
