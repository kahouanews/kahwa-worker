// Regression test: kahwa-worker w37-F03 — slotLadder's terminal return
// must carry the real last failure reason, not "arabic gate" for every
// failure (round-3 w06, 1 Dec 2026).
// Harness follows test-w6w33-slotladder-repair-retry-grade-2026-12-01.mjs
// (stubbed Gemini + ESPN + FotMob + RSS feed). slotLadder is already
// exported, so the test imports it directly from ./worker.js.
// Run: node test-fix-w06-w37-f03-ladder-reason.mjs (from repo root)
import { slotLadder, extractMatchKey, fnv1a } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const TODAY = new Date().toISOString().slice(0, 10);

const ev = (id, date, home, homeId, hg, away, awayId, ag, status = "STATUS_FULL_TIME") => ({
  id: String(id), date, name: `${away} at ${home}`,
  competitions: [{ status: { type: { name: status } }, competitors: [
    { homeAway: "home", team: { id: String(homeId), displayName: home }, score: { value: hg, winner: hg !== null && ag !== null && hg > ag } },
    { homeAway: "away", team: { id: String(awayId), displayName: away }, score: { value: ag, winner: hg !== null && ag !== null && ag > hg } },
  ] }],
});
const CITY_PL = [
  ev(401879233, "2026-11-21T12:30Z", "Manchester City", 382, 1, "Fulham", 370, 1),
  ev(401878757, "2026-11-07T17:30Z", "Nottingham Forest", 393, 3, "Manchester City", 382, 1),
];
const CITY_UCL = [
  ev(401900001, "2026-11-24T20:00Z", "Manchester City", 382, 2, "Napoli", 114, 2),
];
const FM_BUNDLE = { leagues: [{ name: "Premier League", matches: [
  { id: 7000001, home: { name: "Liverpool", score: 0 }, away: { name: "Manchester City", score: 3 }, status: { finished: true, started: true } },
] }] };

function cityLiv(guid) {
  const it = {
    title: "Liverpool 0-3 Manchester City: Haaland double seals win at Anfield",
    description: "Manchester City beat Liverpool 3-0 at Anfield on 11 October 2026. Erling Haaland scored twice and Phil Foden added a third as City returned to winning ways.",
    link: "https://example.com/city-liv",
    guid,
    pubDate: new Date(Date.now() - 10 * 60000).toUTCString(),
    sourceName: "BBC",
    hash: fnv1a(guid),
    matchKey: null,
  };
  it.matchKey = extractMatchKey(it.title, "en");
  return it;
}

// Grade B via body-filler (ratio 1.0): fails diagnoseSlotLlm with
// reason "body-filler" before any gate runs.
const FILLER_DRAFT =
  "مانشستر سيتي يفوز على ليفربول\n\n" +
  "في هذا الخبر نقدم لكم تفاصيل المباراة التي فاز فيها مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أنفيلد، وسيطر فيها الضيوف على مجريات اللعب منذ البداية وحتى النهاية.";

// Grade C via body-short (body < 40 chars): fails diagnoseSlotLlm
// with reason "body-short" and is NEVER repaired (Grade C -> re-pick),
// so one pick costs exactly one Gemini call. Used by check 2: under
// the W1-F1 §4.4 cap (3 Gemini calls per slot invocation) the old
// 3-pick x (main + repair) scenario needs 6 calls, so the 3rd pick
// produced no draft and the tail read "unparseable". With one call
// per pick the slot fits the cap (3 calls) and the last pick's real
// reason still has to survive to the tail.
const SHORT_DRAFT =
  "مانشستر سيتي يفوز على ليفربول\n\n" +
  "فاز مانشستر سيتي 3-0.";

function makeKv(entries = {}) {
  const store = new Map(Object.entries(entries));
  return {
    store,
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
  };
}
const registryKv = (page, keys) => makeKv({
  [`kahwa:matches:${page}`]: JSON.stringify(keys.map((m) => ({ m, ts: Date.now() }))),
});
const baseEnv = (kv) => ({
  KAHWA_STATE: kv,
  GEMINI_API_KEY: "test-key",
  LLM_GEMINI_FLASHLITE_MODEL: "gemini-test-model",
  TEXT_ONLY: "true",
});

let geminiDrafts = [];
let geminiCalls = 0;
let feedItems = [];
const FEED_XML = () =>
  `<rss version="2.0"><channel><title>Test</title>` +
  feedItems.map((it) =>
    `<item><title>${it.title}</title><description>${it.description}</description>` +
    `<link>${it.link}</link><guid>${it.guid}</guid><pubDate>${it.pubDate}</pubDate></item>`).join("") +
  `</channel></rss>`;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("generativelanguage.googleapis.com")) {
    const text = geminiDrafts[Math.min(geminiCalls++, geminiDrafts.length - 1)] || "";
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
  }
  if (u.includes("site.api.espn.com")) {
    const m = u.match(/sports\/soccer\/([^/]+)\/teams\/([^/]+)\/schedule/);
    const key = m ? `${m[1]}:${m[2]}` : "";
    if (key === "eng.1:382") return { ok: true, json: async () => ({ events: CITY_PL }) };
    if (key === "uefa.champions:382") return { ok: true, json: async () => ({ events: CITY_UCL }) };
    return { ok: true, json: async () => ({ events: [] }) };
  }
  if (u.includes("fotmob.com/api/data/matches")) {
    return new Response(JSON.stringify(FM_BUNDLE), { status: 200 });
  }
  if (u.includes("fotmob")) throw new Error("fotmob down (simulated)");
  if (u.includes("rss") || u.includes("bbci.co.uk") || u.includes("theguardian.com") || u.includes("france24")) {
    return new Response(FEED_XML(), { status: 200 });
  }
  return new Response("", { status: 200 });
};

async function runLadder(drafts, items) {
  geminiDrafts = drafts; geminiCalls = 0;
  feedItems = items;
  const saved = console.log;
  console.log = () => {};
  try {
    return await slotLadder(baseEnv(registryKv("sports", [])), "sports", TODAY, { ...items[0] }, new Set(), {}, 1);
  } finally {
    console.log = saved;
  }
}

// ---------- 1. Re-pick exhaustion carries "no-further-candidate" ----------
{
  const r = await runLadder([FILLER_DRAFT], [cityLiv("city-liv-1")]);
  check("w37-F03: no further candidate -> reason 'no-further-candidate' (was 'arabic gate')",
    r.ok === false && r.reason === "no-further-candidate", JSON.stringify(r && r.reason));
  check("w37-F03: failed shape keeps grade/leg/story",
    r.ok === false && typeof r.grade === "string" && typeof r.leg === "string" && !!r.story, JSON.stringify({ grade: r.grade, leg: r.leg }));
}

// ---------- 2. All picks exhausted carries the last pick's reason ----------
// (Grade C body-short: one Gemini call per pick, 3 picks = the W1-F1
// 3-call cap exactly, so every pick still gets its draft.)
{
  const items = [cityLiv("city-liv-1"), cityLiv("city-liv-2"), cityLiv("city-liv-3")];
  const r = await runLadder([SHORT_DRAFT, SHORT_DRAFT, SHORT_DRAFT], items);
  check("w37-F03: last pick reason 'body-short' survives the tail (was 'arabic gate')",
    r.ok === false && r.reason === "body-short", JSON.stringify(r && r.reason));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
