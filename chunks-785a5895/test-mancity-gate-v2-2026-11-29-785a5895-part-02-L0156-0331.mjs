  "فاز مانشستر سيتي على بورنموث بهدفين لهدف في مباراة قوية سيطر عليها الضيوف منذ البداية.";
const SUN_BAD =
  "مانشستر سيتي يفوز على سندرلاند\n\n" +
  "فاز مانشستر سيتي على سندرلاند بهدفين دون رد في مباراة قوية سيطر عليها الضيوف منذ البداية.";

// ---------- mocks ----------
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
let stubCfg = { failEspn: false, failFotmob: false };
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
    if (stubCfg.failEspn) throw new Error("espn down (simulated)");
    const m = u.match(/sports\/soccer\/([^/]+)\/teams\/([^/]+)\/schedule/);
    const key = m ? `${m[1]}:${m[2]}` : "";
    if (key === "eng.1:382") return { ok: true, json: async () => ({ events: CITY_PL }) };
    if (key === "uefa.champions:382") return { ok: true, json: async () => ({ events: CITY_UCL }) };
    return { ok: true, json: async () => ({ events: [] }) };
  }
  if (u.includes("fotmob.com/api/data/matches")) {
    if (stubCfg.failFotmob) throw new Error("fotmob down (simulated)");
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
  stubCfg = { failEspn: !!opts.failEspn, failFotmob: !!opts.failFotmob };
  feedItems = opts.feed || [item];
  const r = await slotLadder(baseEnv(registryKv("sports", [])), "sports", TODAY, { ...item }, new Set(), {}, 1);
  return { r, calls: geminiCalls };
}

// ---------- (1) score-mismatch retry repairs the claim ----------
{
  const { r, calls } = await runLadder([BAD_SCORE, CORRECTED], CITY_LIV);
  check("1 retry repairs the score claim: post ships", r.ok === true, JSON.stringify(r));
  check("1 corrected draft is the post", r.ok === true && (r.message || "").includes("بثلاثة أهداف دون رد"), JSON.stringify(r && r.message));
  check("1 matchKey is the known key", r.ok === true && r.matchKey === CITY_LIV.matchKey, JSON.stringify(r && r.matchKey));
  check("1 exactly two LLM calls (draft + retry)", calls === 2, `calls=${calls}`);
}

// ---------- (2) retry still wrong -> Grade C, re-pick, no second retry ----------
{
  const { r, calls } = await runLadder([BAD_SCORE, BAD_AGAIN], CITY_LIV);
  check("2 second failure ships nothing", r.ok === false, JSON.stringify(r));
  check("2 no second retry (calls stay 2)", calls === 2, `calls=${calls}`);
}

// ---------- (3) unresolved (no fixture in 90 days) -> NO retry ----------
{
  const { r, calls } = await runLadder([BOU_BAD], CITY_BOU);
  check("3 unresolved ships nothing", r.ok === false, JSON.stringify(r));
  check("3 no retry without facts (calls stay 1)", calls === 1, `calls=${calls}`);
}

// ---------- (4) nodata (both legs down) -> NO retry ----------
{
  const { r, calls } = await runLadder([BAD_SCORE], CITY_LIV, { failEspn: true, failFotmob: true });
  check("4 nodata ships nothing", r.ok === false, JSON.stringify(r));
  check("4 no retry without facts (calls stay 1)", calls === 1, `calls=${calls}`);
}

// ---------- (5) retry bound across picks: one retry per slot total ----------
{
  const { r, calls } = await runLadder([BAD_SCORE, BAD_AGAIN, SUN_BAD], CITY_LIV, { feed: [CITY_LIV, CITY_SUN] });
  check("5 bound across picks ships nothing", r.ok === false, JSON.stringify(r));
  check("5 exactly three calls (pick1 draft + retry + pick2 draft, no pick2 retry)", calls === 3, `calls=${calls}`);
}

// ---------- (6) retry draft with NEW invented numbers -> full chain catches it ----------
{
  const { r, calls } = await runLadder([BAD_SCORE, BAD_NEW], CITY_LIV);
  check("6 invented-number retry ships nothing", r.ok === false, JSON.stringify(r));
  check("6 no post text on a failed retry", !r.message, JSON.stringify(r && r.message));
  check("6 exactly two calls", calls === 2, `calls=${calls}`);
}

// ---------- (7) manager case (non-detachable) -> retry -> corrected ships ----------
{
  const { r, calls } = await runLadder([MANAGER_BAD, MANAGER_OK], CITY_LIV);
  check("7 manager retry repairs the pairing: post ships", r.ok === true, JSON.stringify(r));
  check("7 corrected draft names the verified club", r.ok === true && (r.message || "").includes("يقود مانشستر سيتي"), JSON.stringify(r && r.message));
  check("7 exactly two calls", calls === 2, `calls=${calls}`);
}

// ---------- (8) Man City caption regression: wrong month -> retry -> corrected ships ----------
// The caption's November error, isolated (right winner, right score):
// the RC gate must catch the month against the October fixture and
// the retry must ship the October-corrected draft. Undated item: the
// event-date guard would refuse November against a dated source
// before the RC gate ever runs.
{
  const { r, calls } = await runLadder([MONTH_BAD, MONTH_OK], CITY_LIV_UNDATED);
  check("8 month-mismatch retry repairs the claim: post ships", r.ok === true, JSON.stringify(r));
  check("8 corrected draft says October", r.ok === true && (r.message || "").includes("أكتوبر الماضي"), JSON.stringify(r && r.message));
  check("8 exactly two calls", calls === 2, `calls=${calls}`);
}

// ---------- (9) repair-leg retry: filler -> repair (bad score) -> retry -> corrected ships ----------
{
  const { r, calls } = await runLadder([FILLER_DRAFT, BAD_SCORE, CORRECTED], CITY_LIV);
  check("9 repair-leg retry repairs the claim: post ships", r.ok === true, JSON.stringify(r));
  check("9 corrected draft is the post", r.ok === true && (r.message || "").includes("بثلاثة أهداف دون رد"), JSON.stringify(r && r.message));
  check("9 exactly three calls (draft + repair + retry)", calls === 3, `calls=${calls}`);
}

// ---------- (10) form mismatch retry -> accept ----------
{
  const { r, calls } = await runLadder([FORM_BAD, FORM_OK], CITY_LIV);
  check("10 form retry repairs the claim: post ships", r.ok === true, JSON.stringify(r));
  check("10 corrected draft drops the false count", r.ok === true && (r.message || "").includes("انتصارين وتعادلين وثلاث هزائم") && !(r.message || "").includes("فوزاً واحداً"), JSON.stringify(r && r.message));
  check("10 exactly two calls", calls === 2, `calls=${calls}`);
}

// ---------- (11) unparsed retry -> accept ----------
{
  const { r, calls } = await runLadder([UNPARSED_BAD, CORRECTED], CITY_LIV);
  check("11 unparsed retry repairs the claim: post ships", r.ok === true, JSON.stringify(r));
  check("11 corrected draft is the post", r.ok === true && (r.message || "").includes("بثلاثة أهداف دون رد"), JSON.stringify(r && r.message));
  check("11 exactly two calls", calls === 2, `calls=${calls}`);
}

// ---------- (12) strip-succeeds -> no retry, ships stripped ----------
{
  const { r, calls } = await runLadder([STRIP_BAD], CITY_LIV);
  check("12 strippable fail ships the stripped draft", r.ok === true, JSON.stringify(r));
  check("12 stripped draft keeps the clean sentence, drops the wrong score", r.ok === true && (r.message || "").includes("قدم الفريق أداء قويا") && !(r.message || "").includes("بهدفين"), JSON.stringify(r && r.message));
  check("12 no retry when the strip succeeds (calls stay 1)", calls === 1, `calls=${calls}`);
}

// ---------- (13) retry draft Grade B (filler) -> NO repair of the retry draft ----------
{
  const { r, calls } = await runLadder([BAD_SCORE, FILLER_DRAFT], CITY_LIV);
  check("13 filler retry ships nothing", r.ok === false, JSON.stringify(r));
  check("13 no repair of the retry draft (calls stay 2)", calls === 2, `calls=${calls}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
