const GENERIC_TAGS = new Set(["#كرة_القدم", "#كورة", "#football", "#رياضة", "#sport", "#kahwa_sports", "#kahwasports", "#مع_قهوة_سبور", "#قهوة_سبور"]);
// ===== REACH GUARD (reach audit 2026-10-28) =====
// Meta Content Distribution Guidelines: posts that EXPLICITLY ask for comments/reactions/votes/shares/tags are demoted
// (transparency.meta.com/features/approach-to-ranking/content-distribution-guidelines/engagement-bait). User rule 2026-10-28: no engagement bait.
// Meta for Creators 2025-07-14: captions with no links perform best (+ Page link-post limit 2/month, facebook.com/help/1929252614431792).
// reachClean(text): drops bait sentences (genuine questions kept) + bare URLs; idempotent; never throws. Switch: REACH_GUARD=false.
let REACH_ON = true; // set per invocation by wrapState(env) from REACH_GUARD
const RG_BAIT = new RegExp([
  "(?:اكتب|اكتبي|اكتبوا|اكتبوه|اكتبوها|ضع|ضعوا|اترك|اتركوا|شارك|شاركنا|شاركونا|شاركوا|قل|قولوا)\\s*(?:لنا\\s*)?(?:\\S+\\s+){0,3}?(?:في|ب|بـ|ف)\\s*(?:ال)?تعليق(?:ات)?",
  "(?:في|ب|بـ)\\s*التعليقات\\s*(?:👇|[.!؟،]|$)",
  "علّ?قوا\\s*(?:ب|👇)|علّ?ق\\s+(?:بكلمة|بـ|برقم|بإيموجي)",
  "(?:صوّ?ت|صوّ?توا|صوتي)\\s*(?:بتفاعل|بالتفاعل|بال?لايك|بالقلب|بالريأكت)",
  "(?:تفاعل|تفاعلوا)\\s*(?:ب|بـ)\\s*(?:👍|❤️|😮|😂|😢|😡|لايك|قلب)",
  "(?:👍|❤️|❤|😮|😂|😢|😡|🔥)\\s*(?:=|ل|لـ|إذا|اذا)\\s*\\S+(?:\\s+(?:👍|❤️|❤|😮|😂|😢|😡|🔥)\\s*(?:=|ل|لـ)?\\s*\\S+)+",
  "(?:اكتب|اكتبوا|اكتبي)\\s+(?:توقع|رأي|اختيار|تشكيل|إجابت|اجابت)\\S*(?:\\s+\\S+){0,6}?\\s*👇",
  "^\\s*(?:(?:👍|❤️|❤|😮|😂|😢|😡)\\s*[\\u0600-\\u06FF]+\\s*){2,}$",
  "(?:اعمل|اعملوا|ضع|ضعوا|اضغط|اضغطوا|دوس)\\s*(?:على\\s*)?(?:لايك|إعجاب|اعجاب|القلب|like)",
  "(?:شارك|شاركوا|انشر|انشروا)\\s*(?:ال)?(?:منشور|فيديو|بوست|الصورة|هذا)(?:\\s+\\S+){0,3}",
  "(?:منشن|تاق|تاغ|اعمل\\s+تاق|اذكر|اذكروا)\\s*(?:ل|لـ)?\\s*(?:صاحبك|صديقك|أصدقائك|اصدقائك|صحابك|خويك)",
  "\\b(?:tag|mention)\\s+a\\s+friend\\b|\\blike\\s+(?:if|for)\\b|\\bshare\\s+if\\b|\\bcomment\\s+(?:below|yes|with)\\b|\\btype\\s+yes\\b",
].map((p) => `(?:${p})`).join("|"), "iu");
const RG_BAIT_G = new RegExp(RG_BAIT.source, "giu");
const RG_URL = /(?:https?:\/\/|www\.)\S+/giu;
function hasBait(t) { return !!t && RG_BAIT.test(String(t)); }
function rgLine(line) {
  if (!RG_BAIT.test(line)) return line;
  const keep = [];
  for (const s of line.match(/[^.!؟?،\n]*[.!؟?،]?/gu) || []) {
    if (!s.trim()) continue;
    if (!RG_BAIT.test(s)) keep.push(s);
    else if (s.length > 90) keep.push(s.replace(RG_BAIT_G, ""));
  }
  return keep.join("").replace(/^[\s،,\-—|•]+|[\s،,\-—|•]+$/gu, "").replace(/\s{2,}/g, " ").trim();
}
function reachClean(text, env) {
  if (!text || (env && env.REACH_GUARD === "false")) return text;
  try {
    const out = [];
    for (const l of String(text).split("\n")) {
      let n = rgLine(l);
      if (RG_URL.test(n)) { RG_URL.lastIndex = 0; const n2 = n.replace(RG_URL, "").replace(/[\s:—\-–|•(]+$/u, ""); n = /[\u0600-\u06FF\w#]/u.test(n2) ? n2 : ""; if (!n) continue; }
      RG_URL.lastIndex = 0;
      if (n.trim() || !l.trim()) out.push(n);
    }
    return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  } catch { return text; }
}
// ===== /REACH GUARD =====
// ===== HASHTAG METHOD v2 (user approved 2026-10-28; research work/hashtag-research-2026-10-28/) =====
// JS port of work/hashtag-research-2026-10-28/lib/kahwa_tags.py (parity fixtures: test_tags.mjs). 2-4 specific tags:
// competition/event/label (Arabic) -> official Latin tag (allowlist only, posts only) -> team/player -> #مع_قهوة_سبور last.
// #كرة_القدم/#football only as an alternating filler when < 2 specific tags. #رياضة #sport retired. Reels <= 3, stories 0.
// One spelling per key (tgNorm unifies Arabic orthographic variants). Never the identical set twice in a row (per isolate).
// Dictionary = DATA: KV tags:dict (written only by POST /tags from the GitHub updater, validated here again; tags:lkg kept),
// loaded at most every 10 min per isolate (tagsLoad); invalid/missing -> embedded TAGS_SEED. Switch: TAGS_V2=false -> old rule.
const TG_SCHEMA = "kahwa-tags/1", TG_BRAND = "#مع_قهوة_سبور";
const TG_CAPS = { post: 4, reel: 3, story: 0 };
const TG_GENERIC = ["#كرة_القدم", "#football"];
const TG_LATIN_ALLOW = ["#UCL", "#UWCL", "#CarabaoCup", "#LALIGAEASPORTS", "#TotalEnergiesCAFCL", "#TotalEnergiesCAFCC", "#ballondor", "#football"]; // code change only
const TG_LATIN_L = new Set(TG_LATIN_ALLOW.map((t) => t.toLowerCase()));
const TG_DROP = ["#رياضة", "#sport", "#كورة", "#قهوة_سبور", "#نشرة_قهوة_سبور", "#Kahwa_sports", "#kahwasports", "#التشكيلة_الرسمية", "#Football", "#كرة", "#الكرة"];
const TG_BANNED = /إسرائيل|اسرائيل|اسراييل|إسراييل|الإمارات|الامارات|إماراتي|اماراتي|روشن|السعودي_?للمحترفين|explore|fyp|viral|trending|like4like|likeforlike|followme|tagsforlikes|reels|fbreels|foryou/i;
const TG_EVENT_WORDS = ["قرعة", "نهائي", "نصف_نهائي", "السوبر", "الكلاسيكو", "ديربي", "القمة", "حفل", "الميركاتو"];
const TG_TASHKEEL = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const TG_NONWORD = /[^0-9A-Za-z\u0621-\u064A\u0660-\u0669]+/g;
const TG_MAP = { "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ة": "ه", "ى": "ي", "ؤ": "و", "ئ": "ي" };