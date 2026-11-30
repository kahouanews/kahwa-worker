    && !hasTitle("موعد", "القنوات الناقلة", "قبل القرعة", "محتمل", "متوقع", "تعرف على", "كل ما تريد", "when is", "how to watch", "preview", "live", "live blog", "blog", "update", "updates", "مباشر", "تغطية مباشرة", "لحظة بلحظة", "مدونة", "لايف")) add(40, "major-draw");
  if (hasTitle("الكلاسيكو", "ديربي", "el clasico", "derby")) add(10, "clasico-derby");
  if (hasTitle("الهبوط", "الصعود", "relegation")) add(5, "relegation");
  // Bare "وقع" is a trap: it is a substring of "التوقعات" (expectations)
  // and of the idiom "وقع الاختيار" (the choice fell on...) — neither is
  // a signing. Use only the unambiguous signing forms: "وقّع" (signed),
  // "وقع عقد" (signed a contract), "وقع رسمياً" (signed officially).
  if (has("انتقل", "ينتقل", "انضم", "ينضم", "يوقع", "وقّع", "وقع عقد", "وقع رسمياً", "joins", "signs", "completes move")) add(20, "transfer-done");
  if (has("مدرب جديد", "أقال", "يقيل", "تعيين مدرب", "appointed", "sacked")) add(20, "manager");
  if (has("إصابة خطيرة", "إصابة قوية", "يغيب حتى نهاية الموسم", "season-ending", "strong injury", "جراحة", "surgery", "يغيب لأسابيع")) add(15, "serious-injury");
  if (has("إصابة", "أصيب", "injured", "يغيب عن")) add(5, "injury");
  if (has("عودة", "عاد", "returns", "يعود")) add(5, "return");
  if (has("رقم قياسي", "record")) add(15, "record");
  if (has("اعتزال", "retires")) add(15, "retirement");
  if (has("الكرة الذهبية", "ballon d'or", "جائزة")) add(15, "award");
  if (has("تصفيات", "qualifier")) add(10, "qualifiers");
  if (has("يستدعي", "استدعاء", "قائمة المنتخب")) add(10, "call-up");
  if (hasTitle("الكاف", "الاتحاد الإفريقي", "الفيفا", "fifa", "uefa", "caf")) add(10, "federation");
  if (hasTitle("انتخابات", "election", "رئاسة")) add(10, "election");
  if (hasTitle("شعار", "logo")) add(15, "identity-reveal");
  if (BREAKING_BIG_CLUBS.some((c) => title.includes(c))) add(10, "big-club");
  if (BREAKING_NATIONAL_TEAMS.some((c) => title.includes(c))) add(10, "national-team");
  // Penalties: rumour (unless officially confirmed), friendly, FPL, opinion.
  if (!officialWord && !has("رسمي", "رسمياً", "رسميا") && has("تقارير", "يقال", "مهتم", "reports", "interested", "monitoring", "يفكر", "قد يرحل", "could leave", "rumour", "شائعة")) { score -= 15; reasons.push("rumour"); }
  if (has("ودية", "friendly")) { score -= 10; reasons.push("friendly"); }
  if (has("فانتازي", "fpl", "fantasy")) { score -= 30; reasons.push("fpl"); }
  if (has("رأي", "تحليل", "opinion", "analysis")) { score -= 15; reasons.push("opinion"); }
  // A leak is the opposite of an official confirmation: "تسريب يكشف"
  // must not earn the official boost (Asian award leak, 19 Nov).
  if (has("تسريب", "leak")) { score -= 20; reasons.push("leak"); }
  // A question title is a Q&A / preview / interactive, never breaking news.
  if (title.includes("?") || title.includes("answering your questions") || title.includes("your questions") || title.includes("أسئلة") || title.includes("سؤال")) { score -= 30; reasons.push("qna"); }
  return { score: Math.max(0, Math.min(100, score)), reasons };
}

// ------------------------------------------------------------------
// ORIGINALITY (owner 19 Nov, FATEFUL — Facebook "Limited Originality
// of Content"): a breaking post must be a MEANINGFUL TRANSFORMATION
// of the source — Kahwa's own words, own angle, added context —
// never near-verbatim. isTransformed rejects a draft that shares
// too much wording with the source (Jaccard >= 0.45 on content
// words, or any identical 8-word run). Cheap (a few dozen words);
// the harness proves it with a copied draft (test 10).
// ------------------------------------------------------------------
function normWords(s) {
  return String(s || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length >= 3);
}
function longestWordRun(a, b) {
  for (let k = Math.min(a.length, b.length); k >= 1; k--) {
    const bWindows = new Set();
    for (let i = 0; i + k <= b.length; i++) bWindows.add(b.slice(i, i + k).join(" "));
    for (let i = 0; i + k <= a.length; i++) {
      if (bWindows.has(a.slice(i, i + k).join(" "))) return k;
    }
  }
  return 0;
}
function isTransformed(draft, sourceText) {
  const d = normWords(draft), s = normWords(sourceText);
  const dSet = new Set(d), sSet = new Set(s);
  let inter = 0;
  for (const w of dSet) if (sSet.has(w)) inter++;
  const union = new Set([...dSet, ...sSet]).size;
  const jaccard = union ? inter / union : 0;
  const maxRun = longestWordRun(d, s);
  return { ok: jaccard < 0.45 && maxRun < 8, jaccard: Math.round(jaccard * 1000) / 1000, maxRun };
}

// Breaking posts carry NO source title as a headline and NO source-credit
// line: the LLM rewrite IS the whole post (originality rule — a fact
// belongs to no outlet). A "المصدر:" line is reserved for exclusive posts
// only (owner rule, 19 Nov 2026); the robot has no exclusive path yet, so
// no breaking post carries one today. sourceName stays in the signature
// for that future exclusive path.
function buildBreakingMessage(category, body, sourceName) {
  const meta = CATEGORY_META[category];
  let msg = `${meta.emoji} ${body}\n\n${meta.hashtag}`;
  if (msg.length > MAX_POST_CHARS) {
    const over = msg.length - MAX_POST_CHARS;
    const cutBody = body.slice(0, Math.max(0, body.length - over - 1)).trimEnd() + "…";
    msg = `${meta.emoji} ${cutBody}\n\n${meta.hashtag}`;
  }
  return msg;
}

// FotMob league news timeline (JSON, no key). Item shape mapped to the
// RSS item shape pickBreakingItem expects. link = the FotMob news page.
async function fetchFotMobNews(league) {
  const url = `https://www.fotmob.com/api/data/tlnews?id=${league.id}&type=league&startIndex=0`;
  const text = await fetchCappedText(url, MAX_FEED_BYTES, FETCH_TIMEOUT_MS);
  if (!text) return [];
  try {
    const j = JSON.parse(text);
    return (j.data || []).slice(0, MAX_ITEMS_PER_FEED).map((n) => {
      const item = {
        title: cleanText(n.title || ""),
        link: "https://www.fotmob.com" + ((n.page && n.page.url) || ""),
        guid: n.id || n.title || "",
        description: cleanText(n.lead || ""),
        pubDate: n.gmtTime || "",
        sourceName: "FotMob",
      };
      if (n.imageUrl) item.image = n.imageUrl;
      return item;
    }).filter((it) => it.title);
  } catch {
    return [];
  }
}

// ------------------------------------------------------------------
// FotMob scorer cross-check (2026-11-24, morning-audit follow-up).
// The live Vinberg case (post 122113745997518080, 23 Nov 2026):
// "ماتيلدا فينبرج سجلت هدفين" — she scored ONCE (74') and assisted
// Jess Naz (79'); the other Spurs goal was Tandberg (40'). The SOURCE
// itself said "scored twice", so no prompt rule could catch it. This
// check verifies scorer-count claims in a breaking draft against
// FotMob match data BEFORE the post goes out.
// Rules: (1) runs ONLY on the breaking path and ONLY when the draft
// carries a scorer-count claim (N>=2) — non-scorer posts cost zero
// fetches; (2) finished matches only — a live match is confirm-only
// (fail-open); (3) a claim FotMob contradicts is corrected from
// FotMob data when a safe count replacement exists, else the sentence
// is dropped — NEVER invent, NEVER post an unverified count; (4) a
// FotMob FETCH failure fails open to the old prompt-rule behaviour
// (post as-is, guard-log line) — publishing never stops on it;
// (5) FotMob reachable but NO match for the teams -> the claims are
// dropped (unverifiable), the rest of the post goes out.
// Cost: at most 2 day-bundle fetches (parallel, per-invocation
// cached) + 1 matchDetails fetch, only when a claim exists.
// ------------------------------------------------------------------
const FMUA = { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36", "accept": "application/json" } };

// --- FotMob fetch layer (per-invocation cache; never from this VM) ---
async function fmFetchJson(url) {
  try {
    const r = await fetchWithTimeout(url, FMUA);
    if (!r || !r.ok) return null;
    return await r.json();
  } catch { return null; }
}
async function fmDayBundle(env, ymd) {
  if (!env) return null;
  if (!env.__fmBundle) env.__fmBundle = new Map();
  if (env.__fmBundle.has(ymd)) return env.__fmBundle.get(ymd);
  const j = await fmFetchJson(`https://www.fotmob.com/api/data/matches?date=${ymd}`);
  env.__fmBundle.set(ymd, j);
  return j;
}
async function fmDetails(env, mid) {
  if (!env) return null;
  if (!env.__fmDetails) env.__fmDetails = new Map();
  if (env.__fmDetails.has(mid)) return env.__fmDetails.get(mid);
  const j = await fmFetchJson(`https://www.fotmob.com/api/data/matchDetails?matchId=${mid}`);
  env.__fmDetails.set(mid, j);
  return j;
}
function fmDateStr(d) { return d.toISOString().slice(0, 10).replace(/-/g, ""); }
function fmSearchDates(nowMs = Date.now()) {
  return [fmDateStr(new Date(nowMs)), fmDateStr(new Date(nowMs - 86400000))];
}

// --- FotMob team key (port of the goalbot's teamKey, simplified) ---
const FM_NM_DROP = new Set(["fc", "cf", "afc", "sfc", "sc", "ac", "as", "ssc", "cd", "ud", "club", "de", "del", "calcio", "football", "futbol", "foot", "the", "and", "fk", "sk", "bk", "ec", "se", "cr", "1907", "estac", "losc", "olympique"]); // 2026-11-26: "losc lille" / "olympique lyon" never prefix-match FotMob's "Lille" / "Lyon" — same class as fc/club