// test-w6w33-slotladder-repair-retry-grade-2026-12-01.mjs — Q-004 P0-2
// (slotLadder repair-leg retry) regression test, wave 6 agent w6w33.
// The repair-leg retry draft that fails any gate must grade "C" in the
// ladder's best record: the one retry per slot is already consumed, so
// no "repairable" (B) grade may survive it. Before the fix the retry
// draft's B grade (e.g. body-filler) leaked through gradeSlotDiag and
// the failed slot record claimed grade B. The fix adds rRetryFailed
// (set in both non-returning arms of the repair-leg retry) and forces
// the repair-leg grade to "C"; it also runs the retry draft through
// the chain as a repaired draft (repaired: true, was false).
// Fixtures + mocks follow test-mancity-gate-v2-2026-11-29.mjs (same
// REAL City schedules, ESPN 29 Nov 2026; same Gemini/ESPN/FotMob
// stubs). Run: node test-w6w33-slotladder-repair-retry-grade-2026-12-01.mjs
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
  ev(401879245, "2026-10-31T15:00Z", "Manchester City", 382, 0, "Brighton & Hove Albion", 331, 1),
  ev(401878999, "2026-10-24T15:00Z", "Aston Villa", 362, 2, "Manchester City", 382, 1),
  ev(401879101, "2026-10-17T15:00Z", "Manchester City", 382, 3, "Ipswich Town", 373, 2),
  ev(401879264, "2026-10-11T15:30Z", "Liverpool", 364, 0, "Manchester City", 382, 3),
  ev(401879300, "2026-09-20T15:00Z", "Manchester City", 382, 5, "Sunderland", 366, 3),
];
const CITY_UCL = [
  ev(401900001, "2026-11-24T20:00Z", "Manchester City", 382, 2, "Napoli", 114, 2),
  ev(401900002, "2026-11-04T20:00Z", "RB Leipzig", 11420, 2, "Manchester City", 382, 3),
];
const FM_BUNDLE = { leagues: [{ name: "Premier League", matches: [
  { id: 7000001, home: { name: "Liverpool", score: 0 }, away: { name: "Manchester City", score: 3 }, status: { finished: true, started: true } },
] }] };

const CITY_LIV = {
  title: "Liverpool 0-3 Manchester City: Haaland double seals win at Anfield",
  description: "Manchester City beat Liverpool 3-0 at Anfield on 11 October 2026. Erling Haaland scored twice and Phil Foden added a third as City returned to winning ways.",
  link: "https://example.com/city-liv",
  guid: "city-liv-1",
  pubDate: new Date(Date.now() - 10 * 60000).toUTCString(),
  sourceName: "BBC",
  hash: fnv1a("city-liv-1"),
  matchKey: null,
};
CITY_LIV.matchKey = extractMatchKey(CITY_LIV.title, "en");

// Main draft: Grade B via body-ratio (bodyRatio 0.575, headlineRatio
// 0.862 — deliberately BELOW the retry draft's 1.0 so the repair-leg
// best update fires and the grade assertion discriminates).
const BODY_RATIO_DRAFT =
  "مانشستر سيتي City يفوز على ليفربول\n\n" +
  "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أنفيلد، في مباراة سيطر عليها الضيوف منذ البداية وحتى النهاية Manchester City Liverpool Mohamed Salah Virgil van Dijk Anfield Premier League";
// Repair draft: wrong score, right winner — RC gate, retry eligible.
const BAD_SCORE =
  "مانشستر سيتي يفوز على ليفربول\n\n" +
  "فاز مانشستر سيتي على ليفربول بهدفين لهدف في مباراة قوية سيطر عليها الضيوف منذ البداية.";
// Retry draft: Grade B via body-filler (ratio 1.0) — the leak case.
const FILLER_DRAFT =
  "مانشستر سيتي يفوز على ليفربول\n\n" +
  "في هذا الخبر نقدم لكم تفاصيل المباراة التي فاز فيها مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في أنفيلد، وسيطر فيها الضيوف على مجريات اللعب منذ البداية وحتى النهاية.";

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
let feedItems = [CITY_LIV];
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

async function runLadder(drafts, item, opts = {}) {
  geminiDrafts = drafts; geminiCalls = 0;
  feedItems = opts.feed || [item];
  const r = await slotLadder(baseEnv(registryKv("sports", [])), "sports", TODAY, { ...item }, new Set(), {}, 1);
  return { r, calls: geminiCalls };
}

// ---------- repair-leg retry that fails B-grade must record grade C ----------
// Draft sequence: body-ratio (B, repair) -> bad score (RC fail, repair-leg
// retry fires) -> filler (B-grade writer fail, retry consumed) -> no
// further candidate -> ladder fails. Pre-fix the failed slot recorded
// grade "B"; post-fix it records "C".
{
  const { r, calls } = await runLadder([BODY_RATIO_DRAFT, BAD_SCORE, FILLER_DRAFT], CITY_LIV);
  check("repair-leg retry failure ships nothing", r.ok === false, JSON.stringify(r));
  check("repair-leg retry failure records grade C, not B", r.ok === false && r.grade === "C", JSON.stringify(r && r.grade));
  check("failed grade came from the repair leg", r.ok === false && r.leg === "gemini-flashlite", JSON.stringify(r && r.leg));
  check("exactly three calls (draft + repair + retry)", calls === 3, `calls=${calls}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
