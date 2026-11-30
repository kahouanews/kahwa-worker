// the same item blocks a second pick of it.
function storyEventMatches(identity, title, events, nowMs = Date.now(), ownHash = null) {
  const t = String(title || "").trim();
  if (!t && !identity) return false;
  return (events || []).some((ev) => {
    if (!isLiveStoryEvent(ev, nowMs)) return false;
    if (ownHash && ev.hash && ev.hash === ownHash) return false;
    if (identity && ev.identity && identity === ev.identity) return true;
    if (t && ev.title && tokenOverlap(t, ev.title) >= BREAKING_EVENT_SIM_THRESHOLD) return true;
    return false;
  });
}

// Lenient read (a missing key is an empty set; a corrupt value is an
// empty set). Used by record/claim and by the breaking window union.
async function readStoryEvents(env, page, date, nowMs = Date.now()) {
  let raw = null;
  try { raw = await env.KAHWA_STATE.get(storyEventsKey(page, date)); } catch { return []; }
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return (Array.isArray(arr) ? arr : []).filter((ev) => isLiveStoryEvent(ev, nowMs));
  } catch { return []; }
}
// Strict read: a KV get rejection THROWS so the caller can fail
// closed (hold, do not post blindly). A missing key still returns [].
async function readStoryEventsStrict(env, page, date, nowMs = Date.now()) {
  const raw = await env.KAHWA_STATE.get(storyEventsKey(page, date));
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return (Array.isArray(arr) ? arr : []).filter((ev) => isLiveStoryEvent(ev, nowMs));
  } catch { return []; }
}
// Pick/post-time read: the strict shared window, plus — for sports
// only — the legacy breaking window (lenient: a failed legacy get
// is an empty set; the shared set is authoritative and its failure
// still fails closed). The legacy union closes the migration gap
// for breaking events recorded before this deploy, and stays as
// belt-and-braces afterwards (breaking keeps writing both keys).
async function readStoryEventsForPick(env, page, date, nowMs = Date.now()) {
  const shared = await readStoryEventsWindowStrict(env, page, date, nowMs);
  if (page !== "sports") return shared;
  const legacy = await readBreakingEventsWindow(env, date, nowMs);
  return [...shared, ...legacy];
}
// Today + yesterday (midnight rollover, same as the breaking D13
// window): a story posted at 23:5x is still the same story after
// midnight. Lenient and strict variants; the strict one is the
// fail-closed read for pick/post time.
async function readStoryEventsWindow(env, page, date, nowMs = Date.now()) {
  const [today, yesterday] = await Promise.all([
    readStoryEvents(env, page, date, nowMs),
    readStoryEvents(env, page, prevAlgiersDate(date), nowMs),
  ]);
  return [...today, ...yesterday];
}
async function readStoryEventsWindowStrict(env, page, date, nowMs = Date.now()) {
  const [today, yesterday] = await Promise.all([
    readStoryEventsStrict(env, page, date, nowMs),
    readStoryEventsStrict(env, page, prevAlgiersDate(date), nowMs),
  ]);
  return [...today, ...yesterday];
}

// Record a posted story in the shared set. A same-hash claim is
// REPLACED by the real record (the claim's firstSeen is kept); a
// live record with the same identity already present means the
// story was already recorded — return true WITHOUT writing, so the
// firstPostedMs anchor never moves. Returns false only when the KV
// put itself failed (caller logs; the post already happened, so a
// failed record never fails the post — that would make the sweep
// re-post it, which is worse).
async function recordStoryEvent(env, page, date, rec) {
  const title = String(rec?.title || "").trim();
  if (!title) return true;
  const nowMs = rec?.nowMs || Date.now();
  const firstPostedMs = typeof rec?.firstPostedMs === "number" ? rec.firstPostedMs : nowMs;
  const events = await readStoryEvents(env, page, date, nowMs);
  const record = { title, hash: rec?.hash || null, identity: rec?.identity || null, at: new Date(firstPostedMs).toISOString(), firstPostedMs };
  const claimIdx = events.findIndex((ev) => ev && ev.claimed && ev.hash === record.hash);
  if (claimIdx >= 0) {
    const firstSeenMs = typeof events[claimIdx].firstSeenMs === "number" ? events[claimIdx].firstSeenMs : Date.parse(events[claimIdx].at || "") || firstPostedMs;
    events[claimIdx] = { ...record, firstSeenMs };
  } else if (events.some((ev) => ev && !ev.claimed && ((record.identity && ev.identity === record.identity) || (record.hash && ev.hash === record.hash)))) {
    return true; // already recorded live — do not refresh the anchor
  } else {
    events.push(record);
  }
  try {
    await env.KAHWA_STATE.put(storyEventsKey(page, date), JSON.stringify(events.slice(-STORY_EVENTS_MAX)), { expirationTtl: KV_TTL_SEEN_S });
    return true;
  } catch { return false; }
}

// Claim the event for 5 min before the LLM/post window (same shape
// as claimBreakingEvent, per page). Returns true when the event is
// claimed or was already claimed/recorded, false only when the KV
// write itself failed.
async function claimStoryEvent(env, page, date, title, hash, identity, nowMs = Date.now()) {
  const clean = String(title || "").trim();
  if (!clean) return true;
  const events = await readStoryEvents(env, page, date, nowMs);
  if (storyEventMatches(identity, clean, events, nowMs)) return true; // already claimed/recorded
  events.push({ title: clean, hash: hash || null, identity: identity || null, claimed: true, until: nowMs + BREAKING_EVENT_CLAIM_TTL_MS, at: new Date(nowMs).toISOString() });
  try {
    await env.KAHWA_STATE.put(storyEventsKey(page, date), JSON.stringify(events.slice(-STORY_EVENTS_MAX)), { expirationTtl: KV_TTL_SEEN_S });
    return true;
  } catch { return false; }
}
// UTC hour -> 6-hour block (0: 00-06, 1: 06-12, 2: 12-18, 3: 18-24).
function breakingBlockOf(hourUtc) { return Math.floor(hourUtc / BREAKING_BLOCK_HOURS); }

// Sports content rule (goalbot rule): only Israel + UAE banned.
const SPORTS_BANNED_NAMES = ["uae", "الإمارات", "الامارات", "israel", "إسرائيل", "اسرائيل"];
const SPORTS_BANNED_CURRENCIES = ["ILS", "AED"];
const SPORTS_BANNED = [...SPORTS_BANNED_NAMES, ...SPORTS_BANNED_CURRENCIES, ...GORE_WORDS];
function containsBannedSports(text) {
  const t = String(text || "").toLowerCase();
  return SPORTS_BANNED.some((w) => t.includes(w.toLowerCase()));
}
// Kahwa sports voice (v2): the robot does NOT summarize the source —
// it REWRITES the story in Kahwa's own words with its own angle and
// added context. Facebook "Limited Originality of Content" (owner
// 19 Nov, FATEFUL): a post that copies the source's wording risks
// the page's monetization. The prompt enforces transformation, not
// rephrasing; the worker enforces it again at runtime (isTransformed).
const LLM_SYSTEM_PROMPT_SPORTS =
  "أنت محرر رياضي في قناة «قهوة سبور». أعد كتابة الخبر التالي بأسلوب القناة الخاص، لا بأسلوب المصدر. " +
  "القواعد: (1) نفس الحقائق والأرقام والأسماء، لكن بكلماتك أنت تماماً — لا تنسخ أي جملة أو عبارة من العنوان أو الوصف، ولا حتى ترتيب الجمل. " +
  "(2) أضف جملة سياق واحدة: ماذا يعني الخبر (للصدارة، للفريق، للاعب) أو ما الخطوة التالية (المباراة المقبلة، الموعد، القرار المنتظر). " +
  "(3) ابدأ بالخبر نفسه (من + ماذا)، لغة عربية فصحى بسيطة ومباشرة، بلا رأي وبلا مبالغة وبلا أسئلة وبلا دعوات وبلا روابط. " +
  "(4) «رسمي» فقط إذا كان الخبر مؤكداً رسمياً. (5) من جملتين إلى ثلاث جمل قصيرة، 120–450 حرفاً. " +
  "(6) التاريخ: تاريخ المباراة هو التاريخ المذكور في نص الخبر نفسه — وليس تاريخ نشر الخبر. إذا لم يذكر النص تاريخ المباراة صراحةً، فلا تذكر أي تاريخ. " +
  "(7) الأهداف: لا تنسب للاعب أكثر من هدف إلا إذا ذكر النص صراحةً عدد أهدافه — الهدف الواحد مع تمريرة حاسمة ليس هدفين، والثنائية تعني هدفين للاعب نفسه. " +
  "(8) الاستعادة: إذا كان الخبر عن لقب أو بطولة استُعيدت، اكتب «تستعيد» أو «أُعيد اللقب إلى» — ولا تكتب أبداً «تُعيد» أو «يعيد» أو «أعاد» أو «أعادت» عن الطرف الذي استعاد اللقب. واذكر من سحب اللقب ومتى ومن أعاده ومتى، فقط إن ذكرها النص حرفياً. " +
  "(9) الزمن: لا تكتب عن مباراة أو نهائي بصيغة المستقبل (ستقام، المقبلة، قبل المباراة، لضمان سير) إذا كان النص نفسه يذكر أن المباراة انتهت أو يذكر نتيجتها. " +
  // 2026-11-25 (morning audit): (10) المنتخب الوطني والمنافسة
  // النسائية، (11) التعادل السلبي، (12) توقيت الواقعة — the
  // breaking path now gates these (checkBreakingText); the prompt is
  // the first-try help.
  "(10) المنتخب الوطني: إذا كان الخبر عن منتخب وطني فاذكر اسم بلده صراحةً (مثل «المنتخب السنغالي»)، ولا تكتب «المنتخب الوطني» وحده إلا إذا كان الخبر عن المنتخب الجزائري. وإذا كان الخبر عن منافسة نسائية فاذكر «للسيدات» صراحةً. " +