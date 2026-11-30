// story_hash check (research report §5.3 rule 4). The KV record
// holds the story_hash + story_title; the Page feed holds the post
// messages (the title is embedded in every Worker-built message).
// A match means the post DID publish (via a scheduler leg that never
// marked KV) — the sweep must NOT re-create it. A feed-fetch
// failure FAILS OPEN (recovery proceeds; the Worker's claim/seen
// dedup still protects against a Worker double-post). The needle is
// the first 80 characters of the title (distinctive, robust to
// message truncation).
async function pageFeedHasStory(env, category, storyTitle) {
  const meta = CATEGORY_META[category];
  const pageId = env[meta.pageIdVar];
  const token = env[meta.tokenVar];
  if (!pageId || !token || !storyTitle) return false;
  const needle = String(storyTitle).slice(0, 80);
  if (needle.length < 10) return false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(`https://graph.facebook.com/${env.FB_API_VERSION || "v26.0"}/${pageId}/posts?fields=message&limit=25&access_token=${encodeURIComponent(token)}`, { signal: ctrl.signal });
      if (!res.ok) return false;
      const j = await res.json().catch(() => null);
      const posts = j?.data || [];
      return posts.some((p) => typeof p.message === "string" && p.message.includes(needle));
    } finally {
      clearTimeout(timer);
    }
  } catch { return false; }
}

// F3 (2026-11-21): confirm a Graph-API post id really exists on
// Facebook. GET /{post-id}?fields=id with the page token. Any failure
// (404, 400, network, no token) is false — fail closed, never assume.
// Only the Graph leg returns a real Facebook object id; every scheduler
// leg returns a queue id, so this check applies to graph-api only.
async function verifyFbPostId(env, category, postId) {
  const meta = CATEGORY_META[category];
  const pageId = env[meta.pageIdVar];
  const token = env[meta.tokenVar];
  if (!pageId || !token || !postId) return false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(`https://graph.facebook.com/${env.FB_API_VERSION || "v26.0"}/${encodeURIComponent(String(postId))}?fields=id&access_token=${token}`, { signal: ctrl.signal });
      if (!res.ok) return false;
      const j = await res.json().catch(() => null);
      return !!j?.id;
    } finally { clearTimeout(timer); }
  } catch { return false; }
}

// F3 test surface (2026-11-21): named exports for the node test harness
// (test-f3-false-done.mjs) only; no runtime behaviour. (postPickedItem /
// runSlot are exercised through the default export's /slot-check and
// /sweep endpoints, so this patch does not re-export them — the F2 patch
// already exports them and a duplicate export would be a SyntaxError.)
export { verifyFbPostId, pageFeedHasStory, sweepRecover };

// ------------------------------------------------------------------
// Shared publish core — used by BOTH the slot path (runSlot) and the
// capacity path (runBurst, POST /burst). One implementation, two
// callers: a fix here fixes both legs.
// ------------------------------------------------------------------

// Kill switches shared by every publishing path: KV binding, the
// WORKER_ENABLED var, the operator off flag, the Facebook 368 block.
// Returns {ok:true} or {ok:false, reason}. NEVER posts when false.
// (runSlot keeps its own inline steps 0–2 verbatim so its verified
// behavior does not change; runBurst uses this helper.)
async function checkKillSwitches(env) {
  const now = Date.now();
  if (!env.KAHWA_STATE) return { ok: false, reason: "no KV binding" };
  if ((env.WORKER_ENABLED || "true") !== "true") return { ok: false, reason: "worker disabled" };
  const off = await env.KAHWA_STATE.get("kahwa:off").catch(() => null);
  if (off === "1") return { ok: false, reason: "operator off flag" };
  const fbBlock = await env.KAHWA_STATE.get("kahwa:fb_block", "json").catch(() => null);
  if (fbBlock && fbBlock.until > now) return { ok: false, reason: "facebook blocked" };
  return { ok: true };
}

// Pick the next fresh, clean story for a page: fetch both feeds,
// corroborate, skip seen/banned items. Returns {picked, seen,
// feedsChecked} or {picked: null, reason, seen, feedsChecked}.
// `seen` is the day's seen-hash set (shared across slot and burst
// posts for the page — a story is posted at most once per day,
// whichever leg posts it). `extraSeen` holds hashes posted by the
// current invocation but not yet written to KV (burst batching —
// see runBurst); they are skipped exactly like seen ones.
// ------------------------------------------------------------------
// Slot news-worthiness (fix 2026-11-20, slot-quality): the slot path
// used to take the FIRST passing item in feed order — BBC's top 5 are
// all soft features, so the pick was systematically a feature, not
// news (the 12:30 ghost post: a 5h22m-old feature, no facts, 240 px
// photo). Score title+description; the pick is the highest scorer,
// and a slot needs >= SLOT_MIN_SCORE to post at all. Slots are hourly,
// so an item older than SLOT_MAX_AGE_MIN is not news any more.
// ------------------------------------------------------------------
const SLOT_MIN_SCORE = 25;
// Slot age window (fix 2026-11-21, slot-empty): 120 min starved Haya —
// Ars Technica publishes ~5/day, so its freshest item is usually
// >120 min old and every Haya slot went empty. 240 min keeps an item
// "news" for one slot cycle + the T+90 sweep retry while still
// excluding yesterday's stories (the F1 age tests now use 300 min
// for "stale"). Slots are hourly; breaking keeps its own 30-min gate.
const SLOT_MAX_AGE_MIN = 240;
const SLOT_SCORE_RE = /\d+\s*-\s*\d+/; // "2-1"
const SLOT_DIGIT_RE = /[\d\u0660-\u0669\u06F0-\u06F9]/; // Latin + Arabic-Indic digits
const SLOT_RESULT_VERBS = ["beat", "beats", "beaten", "win", "wins", "won", "drew", "drawn", "lost", "lose", "loses", "return", "returns", "returned", "scores", "scored", "nets", "netted", "sink", "sinks", "thrash", "thrashes", "thrashed", "demolish", "demolishes", "stun", "stuns", "stunned", "seal", "seals", "sealed", "فاز", "فازت", "يفوز", "خسر", "خسرت", "يخسر", "تعادل", "يتعادل", "عاد", "يعود", "يسجل", "سجل", "يهزم", "يتغلب", "يحسم", "حسم"];
// Scoring verbs (fix 2026-11-21, slot-empty): a result told as
// "X scores twice" earned nothing — "scores" was no signal. Bare
// "net"/"edge" are deliberately NOT here: substrings of
// "internet"/"network" and "knowledge"/"pledges".
const SLOT_ANNOUNCE_VERBS = ["announce", "announces", "announced", "confirm", "confirms", "confirmed", "join", "joins", "joined", "agree", "agrees", "agreed", "admits", "admit", "ruled out", "out for", "يعلن", "أعلن", "أعلنت", "تعلن", "يوقع", "وقّع", "ينضم", "انضم", "سيغيب", "يغيب", "يغيب عن", "سيفوت"];
// Transfer (fix 2026-11-20, scorer-gaps): a signing used to earn only the
// +15 announce-verb point ("التعاقد"/"تعاقد" sat in SLOT_ANNOUNCE_VERBS),
// so "ريال مدريد يتعاقد مع مبابي" scored 15 + 5 club = 20 and the slot
// skipped a real transfer story. Transfers are hard news: their own
// +20 signal, so a transfer + a named club/team reaches the 25 threshold
// on its own. "signed"/"signing"/"وقع عقد" moved here from the announce
// list (same words, one home — no double count). Bare "sign" was dropped
// from the announce list: it is a substring of "signing"/"signed", so one
// word earned both +15 and +20. "signs" lives here instead. Note "يتعاقد" matches
// "تعاقد" as a substring, and "انتقل إلى" needs the full phrase so a
// bare "انتقل" (moved on, as in a match report) does not fire.
const SLOT_TRANSFER_VERBS = ["التعاقد", "تعاقد", "يتعاقد", "وقع عقد", "يوقع عقد", "انتقال", "ينتقل", "انتقل إلى", "signs", "signing", "signed", "transfer", "transfers", "transferred"];
// Accusation (fix 2026-11-20, scorer-gaps): the Shevchenko/Mudryk story
// ("Shevchenko accuses Mudryk camp of 'baseless slander'") scored 0 —
// "accuses" matched no signal list. A named-person accusation is hard
// news: +20 for the accusation verb, +10 more when a named person is
// present (hasNamedPerson, below). A bare accusation with no named person
// (e.g. "club accuses referee") scores 20 and still needs a club/digit
// to reach 25 — deliberately, so rumour-ish claims do not pass alone.
const SLOT_ACCUSE_VERBS = ["accuses", "accused", "accusation", "اتهام", "يتهم", "اتهم", "اتهمت"];
// Reporting verbs / event nouns / news entities / tech launches
// (fix 2026-11-21, slot-empty): the F1 scorer was English-sports-
// centric — a plain fresh Arabic hard-news headline scored 0, so
// every News slot on 21 Nov went empty (e.g. "إيران تقول إنّ
// محادثات الوساطة مع قطر مستمرة…" = 0). A reporting verb is +15,
// an event noun +10, a named country/institution +5, a tech-launch
// verb +20. Deliberately NOT in these lists: "اتفاق" and "قمة"
// (they would re-pin the F1 test fixtures' exact scores), company
// names (Apple/آبل would re-pin F1 scenario 11), "الاتحاد
// الأوروبي" (would re-pin scenario 7), and English "injury" (the
// ghost feature would gain a fact). Banned names are never
// entities — banned items are skipped before scoring.
const SLOT_REPORT_VERBS = ["يقول", "تقول", "قال", "أكد", "كشف", "حذر", "أشار", "نفى", "أدان", "دعا", "أصدر", "قرر", "وافق", "رفض", "أضاف", "says", "said", "reveals", "warns", "urges", "declares"];
// Tech-event nouns (radical fix 2026-11-21, Haya starved): a hack /