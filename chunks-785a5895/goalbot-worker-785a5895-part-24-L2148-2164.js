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