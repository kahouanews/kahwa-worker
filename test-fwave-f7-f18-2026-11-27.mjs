// test-fwave-f7-f18-2026-11-27.mjs — F-WAVE regression tests (27 Nov 2026).
// F-7: pickFreshItem + pickBreakingItem fail CLOSED on a `seen` KV read
//   error (reason "seen-kv-unavailable", no pick) instead of failing open
//   with an empty seen set and re-posting the top item. A missing key
//   (get resolves null) is still a fresh day, not an error.
// F-18: match-dedup checks the KNOWN item key (cur/picked.matchKey,
//   stashed at pick time) against the 72 h registry, not only the key
//   extracted from the generated Arabic text — an LLM draft that uses a
//   team alias the extractor misses must still be blocked when the item
//   is a posted match. Covered: slot ladder main path, ladder repair
//   path, News/Haya single-call path (postPickedItem).
// Run: node test-fwave-f7-f18-2026-11-27.mjs   (from the repo root)
// No real network: global fetch is mocked (empty feeds, canned Gemini
// drafts, FotMob down). No real KV: an in-memory mock.
import {
  pickFreshItem, pickBreakingItem, slotLadder, postPickedItem,
  extractMatchKey, breakingBudget, breakingLaneFor,
} from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? " " + extra : "")); cond ? pass++ : fail++; };

// ---------- fixtures ----------
// The Leeds–Chelsea / Man Utd–Liverpool audit pair (test-match-dup):
// the EN title yields the Arabic registry key "ليفربول|مانشستر يونايتد".
const MATCH_KEY = "ليفربول|مانشستر يونايتد";
const LIV_MUN = {
  title: "Liverpool 4-0 Manchester United: Arne Slot's side thrash Ruben Amorim's men",
  description: "Liverpool thrashed Manchester United 4-0 at Anfield on Sunday, 22 November 2026. Szoboszlai (10'), Wirtz (13'), Ngumoha (66') and Munoz (82') scored the goals.",
  link: "https://example.com/liv-mun",
  guid: "liv-mun-1",
  pubDate: new Date(Date.now() - 10 * 60000).toUTCString(),
  sourceName: "BBC",
  hash: "livmun-test-1",
  matchKey: MATCH_KEY,
};
// w6w43 (w49-F01 fixture): the SAME Liverpool–Man Utd match, but the
// feed item is Arabic-titled — the EN alias table sees no pair in it,
// the AR table yields the registry key "ليفربول|مانشستر يونايتد".
// Verified live: extractMatchKey(ar,"en") === null,
// extractMatchKey(ar,"ar") === MATCH_KEY, score 60, hasConcreteFact true.
const AR_MUN = {
  title: "ليفربول يفوز على مانشستر يونايتد 4-0 في أنفيلد",
  description: "فاز ليفربول على مانشستر يونايتد بأربعة أهداف دون رد في أنفيلد، في مباراة سيطر عليها أصحاب الأرض منذ البداية وحتى النهاية. سجل سوبوسلاي (10') و ويرتز (13') و نغوموها (66') و مونوز (82') أهداف اللقاء.",
  link: "https://example.com/liv-mun-ar",
  guid: "liv-mun-ar-1",
  pubDate: new Date().toUTCString(),
  sourceName: "BBC",
};
// Alias draft: no team pair the extractor can see (nicknames only, no
// score pattern), so extractMatchKey returns null — but the ITEM is the
// posted Liverpool–Man Utd match. No numbers/dates, so the fact check
// and the FotMob live gate (no score claims) both pass.
const ALIAS_DRAFT =
  "الريدز يواصل التألق على ملعبه\n\n" +
  "قدم الفريق المضيف عرضاً هجومياً قوياً أمام جماهيره في أنفيلد، وسيطر على مجريات اللعب منذ البداية وحتى النهاية، ليحقق انتصاراً مستحقاً يعزز موقعه في جدول الترتيب.";
// Text-key draft: the extractor DOES see the pair (both names + word-form score).
// The score is verified by the mocked FotMob bundle below, so the live
// gate passes and the test reaches the dedup check itself.
const TEXT_DRAFT =
  "ليفربول يكتسح مانشستر يونايتد\n\n" +
  "فاز ليفربول على مانشستر يونايتد بأربعة أهداف دون رد في أنفيلد، في مباراة سيطر عليها أصحاب الأرض منذ البداية وحتى النهاية.";
// Grade-B draft: filler opener ("في هذا الخبر") -> repair path, then the
// repair leg returns the alias draft.
const FILLER_DRAFT =
  "الريدز يواصل التألق على ملعبه\n\n" +
  "في هذا الخبر نقدم لكم تفاصيل المباراة التي قدم فيها الفريق المضيف عرضاً هجومياً قوياً أمام جماهيره في أنفيلد، وسيطر على مجريات اللعب منذ البداية وحتى النهاية.";

// ---------- mocks ----------
function makeKv(entries = {}, opts = {}) {
  const store = new Map(Object.entries(entries));
  let gets = 0;
  return {
    store,
    get: async (k) => {
      gets++;
      if (opts.throwOnGet) throw new Error("KV down (simulated)");
      if (opts.throwOnFirstGet && gets === 1) throw new Error("KV down once (simulated transient)");
      return store.has(k) ? store.get(k) : null;
    },
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
  };
}
const registryKv = (page, keys) => makeKv({
  [`kahwa:matches:${page}`]: JSON.stringify(keys.map((m) => ({ m, ts: Date.now() }))),
});

// FotMob day bundle for the text-key test: Liverpool 4-0 Man Utd,
// finished today — so the live-score gate verifies the TEXT_DRAFT's
// 4-0 claim instead of failing closed on "fotmob-unreachable".
const FM_BUNDLE = { leagues: [{ matches: [{ id: 12345, home: { name: "Liverpool", score: 4 }, away: { name: "Manchester United", score: 0 }, status: { finished: true } }] }] };

// One-item RSS feed (the LIV_MUN article, fresh) — so the F-7 test can
// show the REAL consequence: on baseline the transient seen-read error
// is swallowed and this top item IS picked (the duplicate post); on
// patched code the pick holds with "seen-kv-unavailable".
const FEED_XML = (it = LIV_MUN) =>
  `<rss version="2.0"><channel><title>Test</title><item>` +
  `<title>${it.title}</title>` +
  `<description>${it.description}</description>` +
  `<link>${it.link}</link><guid>${it.guid}</guid>` +
  `<pubDate>${new Date().toUTCString()}</pubDate>` +
  `</item></channel></rss>`;
// w6w43: the feed item served by the mock is switchable so the
// bilingual pick-time test can serve an Arabic-titled item instead.
let currentFeedItem = LIV_MUN;
// empty 200 (empty feeds, search legs tolerate empty). FotMob day
// bundles return FM_BUNDLE; any other FotMob call fails (down).
let geminiDrafts = [];
let geminiCalls = 0;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("generativelanguage.googleapis.com")) {
    const text = geminiDrafts[Math.min(geminiCalls++, geminiDrafts.length - 1)] || "";
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
  }
  if (u.includes("fotmob.com/api/data/matches")) {
    return new Response(JSON.stringify(FM_BUNDLE), { status: 200 });
  }
  if (u.includes("fotmob")) throw new Error("fotmob down (simulated)");
  if (u.includes("rss") || u.includes("bbci.co.uk") || u.includes("theguardian.com") || u.includes("france24")) {
    return new Response(FEED_XML(currentFeedItem), { status: 200 });
  }
  return new Response("", { status: 200 });
};

const baseEnv = (kv) => ({
  KAHWA_STATE: kv,
  GEMINI_API_KEY: "test-key",
  LLM_GEMINI_FLASHLITE_MODEL: "gemini-test-model",
  TEXT_ONLY: "true", // photo gates bypassed (irrelevant to the dup checks, keeps controls short)
});

// F-7 throw shape: the transient error hits EXACTLY the `seen` read (the
// first KV get) while every later read succeeds — the audit's scenario.
// (makeKv's throwOnGet throws on every get; the breaking picker uses it
// because its reason string alone discriminates the code path.)

// ---------- (0) fixture validity ----------
check("EN title yields the registry key", extractMatchKey(LIV_MUN.title, "en") === MATCH_KEY, JSON.stringify(extractMatchKey(LIV_MUN.title, "en")));
check("alias draft yields NO text key", extractMatchKey(ALIAS_DRAFT, "ar") === null, JSON.stringify(extractMatchKey(ALIAS_DRAFT, "ar")));
check("text draft yields the registry key", extractMatchKey(TEXT_DRAFT, "ar") === MATCH_KEY, JSON.stringify(extractMatchKey(TEXT_DRAFT, "ar")));

// ---------- (1) F-7: pickFreshItem ----------
{
  // Transient error on the seen read only; the feed carries the top
  // article, already "seen" in a previous run is irrelevant here — the
  // point is the pick must NOT happen when the guard read failed.
  const kv = makeKv({}, { throwOnFirstGet: true });
  const r = await pickFreshItem(baseEnv(kv), "sports", "2026-11-27");
  check("F-7 pickFreshItem: KV error -> no pick", r.picked === null, JSON.stringify(r));
  check("F-7 pickFreshItem: reason is seen-kv-unavailable", r.reason === "seen-kv-unavailable", JSON.stringify(r.reason));
}
{
  const r = await pickFreshItem(baseEnv(makeKv({})), "sports", "2026-11-27");
  check("F-7 pickFreshItem: healthy KV still picks the top item", r.picked !== null && (r.picked.title || "").includes("Liverpool"), JSON.stringify(r.picked && r.picked.title));
}

// ---------- (2) F-7: pickBreakingItem ----------
{
  const r = await pickBreakingItem(baseEnv(makeKv({}, { throwOnGet: true })), "2026-11-27", Date.now());
  check("F-7 pickBreakingItem: KV error -> no pick", r.picked === null, JSON.stringify(r));
  check("F-7 pickBreakingItem: reason is seen-kv-unavailable", r.reason === "seen-kv-unavailable", JSON.stringify(r.reason));
}
{
  const r = await pickBreakingItem(baseEnv(makeKv({})), "2026-11-27", Date.now());
  check("F-7 pickBreakingItem: missing key is a fresh day (no throw)", r.picked === null && r.reason === "no fresh important breaking item", JSON.stringify(r));
}

// ---------- (3) F-18: slot ladder, main path ----------
{
  geminiDrafts = [ALIAS_DRAFT]; geminiCalls = 0;
  const r = await slotLadder(baseEnv(registryKv("sports", [MATCH_KEY])), "sports", "2026-11-27", { ...LIV_MUN }, new Set(), {}, 1);
  check("F-18 ladder main: known-key dup is rejected (no post)", r.ok === false, JSON.stringify(r));
}
{
  geminiDrafts = [ALIAS_DRAFT]; geminiCalls = 0;
  const r = await slotLadder(baseEnv(registryKv("sports", [])), "sports", "2026-11-27", { ...LIV_MUN }, new Set(), {}, 1);
  check("F-18 ladder main control: clean match still posts", r.ok === true, JSON.stringify(r));
  check("F-18 ladder main control: matchKey is the known key", r.matchKey === MATCH_KEY, JSON.stringify(r.matchKey));
}
{
  // Old text-only path preserved: no known key, but the TEXT key dups.
  geminiDrafts = [TEXT_DRAFT]; geminiCalls = 0;
  const cur = { ...LIV_MUN, matchKey: null };
  const r = await slotLadder(baseEnv(registryKv("sports", [MATCH_KEY])), "sports", "2026-11-27", cur, new Set(), {}, 1);
  check("F-18 ladder main: text-key dup still rejected (old path)", r.ok === false, JSON.stringify(r));
}

// ---------- (4) F-18: slot ladder, repair path ----------
{
  // Draft 1 is Grade B (filler opener) -> repair; repair returns the
  // alias draft whose known key is in the registry -> must be rejected.
  geminiDrafts = [FILLER_DRAFT, ALIAS_DRAFT]; geminiCalls = 0;
  const r = await slotLadder(baseEnv(registryKv("sports", [MATCH_KEY])), "sports", "2026-11-27", { ...LIV_MUN }, new Set(), {}, 1);
  check("F-18 ladder repair: known-key dup in repaired text is rejected", r.ok === false, JSON.stringify(r));
  check("F-18 ladder repair: repair leg was actually used", geminiCalls >= 2, `calls=${geminiCalls}`);
}
{
  geminiDrafts = [FILLER_DRAFT, ALIAS_DRAFT]; geminiCalls = 0;
  const r = await slotLadder(baseEnv(registryKv("sports", [])), "sports", "2026-11-27", { ...LIV_MUN }, new Set(), {}, 1);
  check("F-18 ladder repair control: clean match still posts after repair", r.ok === true, JSON.stringify(r));
}

// ---------- (5) F-18: News/Haya single-call path ----------
{
  geminiDrafts = [ALIAS_DRAFT]; geminiCalls = 0;
  const r = await postPickedItem(baseEnv(registryKv("news", [MATCH_KEY])), "news", "2026-11-27", { ...LIV_MUN }, new Set(), "slot:news:test", {}, 1, {});
  check("F-18 postPickedItem (news): known-key dup returns match-dup", r.ok === false && r.reason === "match-dup", JSON.stringify(r));
}

// ---------- (6) w6w43: w48-F01 seen-corrupt + w49-F01 bilingual pick-time key ----------
// pickSafe: on BASELINE the corrupt-seen parse throws out of
// pickFreshItem; surfacing the throw as a value keeps the file running
// so every new check reports FAIL instead of aborting the suite.
const pickSafe = async (env, page, date) => {
  try { return await pickFreshItem(env, page, date); }
  catch (e) { return { picked: "THREW", reason: "threw:" + e.constructor.name + ":" + String(e.message).slice(0, 80) }; }
};
// (6a) w48-F01: a present-but-corrupt (or non-array) seen day-key must
// fail CLOSED like a KV rejection (F-7's principle in pickFreshItem):
// no pick, so the day's top article is never re-posted blindly.
{
  const kv = makeKv({ "kahwa:seen:2026-11-27": "{bad json" });
  const r = await pickSafe(baseEnv(kv), "sports", "2026-11-27");
  check("w6w43 seen-corrupt: corrupt JSON -> no pick", r.picked === null, JSON.stringify(r));
  check("w6w43 seen-corrupt: reason is seen-corrupt", r.reason === "seen-corrupt", JSON.stringify(r.reason));
}
{
  const kv = makeKv({ "kahwa:seen:2026-11-27": "123" });
  const r = await pickSafe(baseEnv(kv), "sports", "2026-11-27");
  check("w6w43 seen-corrupt: non-array JSON number -> no pick", r.picked === null, JSON.stringify(r));
  check("w6w43 seen-corrupt: reason is seen-corrupt (number)", r.reason === "seen-corrupt", JSON.stringify(r.reason));
}
{
  const kv = makeKv({ "kahwa:seen:2026-11-27": "\"abc\"" });
  const r = await pickSafe(baseEnv(kv), "sports", "2026-11-27");
  check("w6w43 seen-corrupt: non-array JSON string -> no pick (not a char set)", r.picked === null, JSON.stringify(r));
  check("w6w43 seen-corrupt: reason is seen-corrupt (string)", r.reason === "seen-corrupt", JSON.stringify(r.reason));
}
{
  const kv = makeKv({ "kahwa:seen:2026-11-27": JSON.stringify(["deadbeef"]) });
  const r = await pickFreshItem(baseEnv(kv), "sports", "2026-11-27");
  check("w6w43 seen-corrupt control: valid array still picks the top item", r.picked !== null && (r.picked.title || "").includes("Liverpool"), JSON.stringify(r.picked && r.picked.title));
}
// (6b) w49-F01: pick time must judge BOTH alias tables, like post time
// does — an Arabic-only pair in the 72 h registry must be skipped at
// pick time (runner-up considered) instead of winning the pick and
// dying at post time with match-dup and no re-pick.
{
  check("w6w43 fixture: AR item yields no EN key", extractMatchKey(AR_MUN.title + " " + AR_MUN.description, "en") === null, JSON.stringify(extractMatchKey(AR_MUN.title + " " + AR_MUN.description, "en")));
  check("w6w43 fixture: AR item yields the registry key in AR", extractMatchKey(AR_MUN.title + " " + AR_MUN.description, "ar") === MATCH_KEY, JSON.stringify(extractMatchKey(AR_MUN.title + " " + AR_MUN.description, "ar")));
  currentFeedItem = AR_MUN;
  const r = await pickFreshItem(baseEnv(registryKv("sports", [MATCH_KEY])), "sports", "2026-11-27");
  check("w6w43 bilingual pick: AR-only pair in registry -> no pick", r.picked === null, JSON.stringify(r && r.picked && r.picked.title));
  const r2 = await pickFreshItem(baseEnv(registryKv("sports", [])), "sports", "2026-11-27");
  check("w6w43 bilingual pick control: clean registry still picks the AR item", r2.picked !== null && (r2.picked.title || "").includes("ليفربول"), JSON.stringify(r2.picked && r2.picked.title));
  check("w6w43 bilingual pick control: AR item stashes the AR key", r2.picked !== null && r2.picked.matchKey === MATCH_KEY, JSON.stringify(r2.picked && r2.picked.matchKey));
  currentFeedItem = LIV_MUN;
  const r3 = await pickFreshItem(baseEnv(registryKv("sports", [MATCH_KEY])), "sports", "2026-11-27");
  check("w6w43 bilingual pick EN arm: EN pair in registry still skipped", r3.picked === null, JSON.stringify(r3 && r3.picked && r3.picked.title));
}


// ---------- w74-F01: breakingBudget fails closed on KV read errors ----------
{
  const date = "2026-11-27";
  const keys = [
    `brk:count:sports:${date}:b0`, `brk:count:sports:${date}:b1`,
    `brk:count:sports:${date}:b2`, `brk:count:sports:${date}:b3`,
    `brk:flex:sports:${date}`, `brk:major:sports:${date}`,
  ];
  // All six reads reject: the budget read throws, it never reads as 0.
  let threw = null;
  try {
    await breakingBudget(baseEnv(makeKv({}, { throwOnGet: true })), date, 1);
  } catch (e) { threw = e; }
  check("w74-F01 budget read failure throws", threw !== null && threw.message === "breaking-budget-kv-unavailable", String(threw && threw.message));
  // One read rejects, the rest resolve null: still throws.
  const oneBad = makeKv({});
  let n = 0;
  const origGet = oneBad.get;
  oneBad.get = async (k) => { if (++n === 3) throw new Error("KV down once"); return origGet(k); };
  let threw2 = null;
  try {
    await breakingBudget(baseEnv(oneBad), date, 1);
  } catch (e) { threw2 = e; }
  check("w74-F01 one failed read still throws", threw2 !== null && threw2.message === "breaking-budget-kv-unavailable", String(threw2 && threw2.message));
  // Missing keys are a fresh day: zero counts, no throw.
  const fresh = await breakingBudget(baseEnv(makeKv({})), date, 1);
  check("w74-F01 missing keys are a fresh day", JSON.stringify(fresh.blocks) === "[0,0,0,0]" && fresh.flex === 0 && fresh.major === 0 && fresh.ordinaryTotal === 0, JSON.stringify(fresh));
  // Present counts come back exact, with the rollover flex cap.
  const entries = {};
  entries[keys[0]] = "1"; entries[keys[1]] = "2"; entries[keys[4]] = "1"; entries[keys[5]] = "2";
  const counted = await breakingBudget(baseEnv(makeKv(entries)), date, 1);
  check("w74-F01 present counts are exact", counted.blocks[0] === 1 && counted.blocks[1] === 2 && counted.flex === 1 && counted.major === 2 && counted.ordinaryTotal === 4 && breakingLaneFor(80, counted) === "major", JSON.stringify(counted));
}


// ---------- w74-F04: pickBreakingItem seen JSON.parse is fail-closed ----------
{
  const corrupt = makeKv({ "kahwa:seen:2026-11-27": "not-json{{{" });
  const r = await pickBreakingItem(baseEnv(corrupt), "2026-11-27", Date.now());
  check("w74-F04 corrupt seen payload holds the pick", r.picked === null && r.reason === "seen-kv-unavailable", JSON.stringify(r && r.reason));
  const strPayload = makeKv({ "kahwa:seen:2026-11-27": '"abc"' });
  const r2 = await pickBreakingItem(baseEnv(strPayload), "2026-11-27", Date.now());
  check("w74-F04 non-array seen payload holds the pick", r2.picked === null && r2.reason === "seen-kv-unavailable", JSON.stringify(r2 && r2.reason));
  const objPayload = makeKv({ "kahwa:seen:2026-11-27": '{"a":1}' });
  const r3 = await pickBreakingItem(baseEnv(objPayload), "2026-11-27", Date.now());
  check("w74-F04 object seen payload holds the pick", r3.picked === null && r3.reason === "seen-kv-unavailable", JSON.stringify(r3 && r3.reason));
  const valid = makeKv({ "kahwa:seen:2026-11-27": "[]" });
  const r4 = await pickBreakingItem(baseEnv(valid), "2026-11-27", Date.now());
  check("w74-F04 valid seen payload does not hold the pick", r4.picked === null && r4.reason === "no fresh important breaking item", JSON.stringify(r4 && r4.reason));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
