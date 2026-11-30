    ok = !!post && post.status !== "error";
    if (!ok) why = `${r.status} ${JSON.stringify(d?.errors || d?.data?.createPost || d).slice(0, 300)}`;
    if (!ok) await coolMark(env, "buffer", why);
    if (ok && post.id && post.status !== "sent") { // user rule 2026-10-27: any Buffer refusal -> Make. Re-check once: Facebook-side refusals show up as status error a few seconds later
      await new Promise((res) => setTimeout(res, 6000));
      try {
        const r2 = await fetch("https://api.buffer.com", { method: "POST", signal: AbortSignal.timeout(10000), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: `query { post(input:{id:${JSON.stringify(post.id)}}) { status error { message } } }` }) });
        const p2 = (await r2.json().catch(() => null))?.data?.post;
        if (p2 && /error|fail/i.test(p2.status || "")) { ok = false; why = "async " + JSON.stringify(p2.error || p2).slice(0, 300); }
      } catch {}
    }
  } catch (e) { why = String(e).slice(0, 300);
    if (!bResp) { // createPost sent, no answer: look it up (it may be out already)
      try {
        const q = `query { posts(first: 8, input:{organizationId:"6adf23d9fdbdc81be0f3a049", filter:{channelIds:[${JSON.stringify(input.channelId)}]}, sort:[{field: dueAt, direction: desc}]}) { edges { node { id status text createdAt } } } }`;
        const r2 = await fetch("https://api.buffer.com", { method: "POST", signal: AbortSignal.timeout(12000), headers: { "content-type": "application/json", authorization: "Bearer " + env.BUFFER_KEY.trim() }, body: JSON.stringify({ query: q }) });
        const E = (await r2.json())?.data?.posts?.edges;
        if (!E) throw new Error("no list");
        const hit = E.map((x) => x.node).find((p) => String(p.text || "").trim() === String(text).trim() && Date.now() - Date.parse(p.createdAt || 0) < 900e3);
        if (hit && !/error|fail/i.test(hit.status || "")) { ok = true; why = "found after timeout " + hit.status; }
      } catch { ok = true; why = "assumed (no response, lookup failed): " + why; }
    }
  }
  if (!ok && /maximum number of posts/i.test(why)) { // skip Buffer until next 00:00 UTC
    const nx = new Date(); nx.setUTCHours(24, 0, 0, 0);
    const exp = Math.floor(nx.getTime() / 1000);
    await env.STATE.put("bskip", why.slice(0, 200), exp - Date.now() / 1000 > 70 ? { expiration: exp } : { expirationTtl: 70 });
  }
  await env.STATE.put(day, String(n + 1), { expirationTtl: 172800 });
  if (!ok) await env.STATE.put("berr", JSON.stringify({ t: new Date().toISOString(), why, text: text.slice(0, 80) }), { expirationTtl: 1209600 });
  else await env.STATE.put("bok", new Date().toISOString(), { expirationTtl: 1209600 });
  return ok;
}
// ===== Extras via ESPN public API + Arabic Wikipedia: fixtures, lineups, standings, top scorers, on this day =====
Object.assign(TEAMS, { "Angers": "أنجيه", "Le Mans": "لومان", "Troyes": "تروا", "Lorient": "لوريان", "Lille": "ليل", "Toulouse": "تولوز", "Strasbourg": "ستراسبورغ", "Lens": "لانس", "Nantes": "نانت", "Brest": "بريست", "Metz": "ميتز", "Nice": "نيس", "Lyon": "ليون", "AS Monaco": "موناكو", "Stade Rennais": "رين", "AJ Auxerre": "أوكسير", "Le Havre AC": "لوهافر", "TSG Hoffenheim": "هوفنهايم", "SC Freiburg": "فرايبورغ", "AFC Bournemouth": "بورنموث", "Internazionale": "إنتر ميلان", "Brighton & Hove Albion": "برايتون" });
const ESPN_LG = [
  { k: "alg", ar: "الرابطة المحترفة الأولى", src: "tsdb", dom: 1 }, { k: "caf.champions", ar: "دوري أبطال إفريقيا" }, { k: "caf.confed", ar: "كأس الكونفدرالية الإفريقية" }, { k: "caf.nations_qual", ar: "تصفيات كأس أمم إفريقيا" }, // owner 2026-11-14: lineups for the detailed AFCON-qualifier matches (Algeria-Togo etc.)
  { k: "eng.1", ar: "الدوري الإنجليزي", dom: 1 }, { k: "esp.1", ar: "الدوري الإسباني", dom: 1 }, { k: "ita.1", ar: "الدوري الإيطالي", dom: 1 },
  { k: "ger.1", ar: "الدوري الألماني", dom: 1 }, { k: "fra.1", ar: "الدوري الفرنسي", dom: 1 },
  { k: "uefa.champions", ar: "دوري أبطال أوروبا" }, { k: "uefa.europa", ar: "الدوري الأوروبي" },
];
const DAYS_AR = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const MON_DZ = ["جانفي", "فيفري", "مارس", "أفريل", "ماي", "جوان", "جويلية", "أوت", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const MON_WIKI = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const hhmm = (iso, off) => { const d = new Date(Date.parse(iso) + off * 3600000); return d.toISOString().slice(11, 16); };
const times3 = (iso) => `🕘 الجزائر ${hhmm(iso, 1)} | غرينتش ${hhmm(iso, 0)} | السعودية ${hhmm(iso, 3)}`;
const koDtLine = (d = new Date()) => { const al = new Date(d.getTime() + 3600000); return `${DAYS_AR[al.getUTCDay()]} ${al.getUTCDate()} ${MON_DZ[al.getUTCMonth()]} ${al.getUTCFullYear()}`; };
const popular = (n) => bigTeam(n) || isPopTeam(n); // audit 2026-10-28: was substring list ("atletico" -> Atlético Pinatarense/Tordesillas, "roma" -> Romania, "inter" -> Inter Miami, "paris" -> Paris FC)
const goalsAr = (n) => n === 1 ? "هدف" : n === 2 ? "هدفان" : n <= 10 ? `${n} أهداف` : `${n} هدفًا`;
const TAIL = "#كرة_القدم #كورة #Football #Kahwa_sports"; // legacy tail; tagify() rewrites it to the standard set
// Hashtag rule v2 (user approved 2026-10-28) = tgChoose() in the HASHTAG METHOD v2 block below. The STD_TAGS line is the OLD rule
// (2026-10-27), used only when env TAGS_V2=false.
const STD_TAGS = ["#كرة_القدم", "#football", "#رياضة", "#sport"], BRAND_TAG = "#مع_قهوة_سبور";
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