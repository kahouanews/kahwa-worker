// test-fix-w3-f07-allthree-2026-12-05.mjs — W3-F07 feed-probe scope:
// ALL THREE PAGES (Momo's decision, 5 Dec 2026 11:57 CET).
//
// The backstop mechanism is page-generic in the live bytes (worker
// main eca18c00): STEP 1 idempotency, the evaluator, the sweep hook,
// the ledger reader and /debug/backstop take the page as a parameter
// — no page is hardcoded. These tests prove the scope instead of
// asserting it: the same checks the TOKENFREE file runs for Haya,
// run here for News and Sports (per-page expiry, verified_posted,
// fingerprint fallback, capability gate, STEP 1 wiring, sweep hook)
// plus the ledger reader's per-channel and all-three defaults.
//   node test-fix-w3-f07-allthree-2026-12-05.mjs   (exit 0 = all pass)
import worker, {
  checkFeedForStory,
  backstopFingerprint, backstopIdempotencyKey,
  backstopEvaluate, backstopSweepEvaluate, bufferLedgerRead,
  extractFbObjectId, checkBackstopDuplicate, recordBackstopDispatch,
  backstopResetLedgerCache,
} from "./worker.js";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// publishViaScheduler is NOT exported from worker.js (the photo
// tests append `export { publishViaScheduler };` to temp copies —
// exporting it twice is a SyntaxError). Load it the same way here.
const { publishViaScheduler } = await (async () => {
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "w3-f07-allthree-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { publishViaScheduler };\n");
  return import(pathToFileURL(file).href);
})();

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

// --- Live channel ids (verified live 4–5 Dec 2026) ---
const ORG = "6ae20e35308b90c0ffb63392";
const HAYA_CH = "6b083dab8541f09ecbb00ffe";
const NEWS_CH = "6ae2134d2f1f5ed648fd6f66";
const SPORTS_CH = "6b083dab8541f09ecbb01000";

const TEXT_NEWS = "📰 الجزائر تفوز على مصر بهدفين نظيفين\n\nفاز المنتخب الجزائري على نظيره المصري بهدفين دون رد في مباراة ودية أقيمت مساء اليوم. سجل الهدفان في الشوط الثاني.\n\n#قهوة_نيوز";
const TEXT_SPORTS = "⚽ ريال مدريد يتعادل مع برشلونة\n\nانتهت قمة الدوري الإسباني بين ريال مدريد وبرشلونة بالتعادل الإيجابي بهدف لمثله. سجل الفريقان في الشوط الأول.\n\n#قهوة_سبور";
const TEXT_HAYA = "💻 اختراق مزوّد تقنيات سجون أمريكية\n\nسرقت مجموعة حنظلة بيانات نزلاء في سجون محلية أمريكية بعد اختراق شركة «بروديجي سوليوشنز». وعرضت المجموعة تهديدات بالقنابل على الأجهزة اللوحية الخاصة بالنزلاء نتيجة لهذا الاختراق التقني.\n\n#هايا_تك";
const NODE_NEWS = { id: "6b12b3e35437d3106072cff1", status: "sent", sentAt: "2026-12-04T12:35:46.000Z", dueAt: "2026-12-04T12:35:46.000Z", externalLink: "https://www.facebook.com/122114146473529208/posts/122116565691529209", text: TEXT_NEWS, channelId: NEWS_CH, createdAt: "2026-12-04T12:35:46.000Z", updatedAt: "2026-12-04T12:35:46.000Z", metricsUpdatedAt: "2026-12-04T12:36:51.000Z" };
const NODE_SPORTS = { id: "6b12b3e35437d3106072cff2", status: "sent", sentAt: "2026-12-04T12:35:46.000Z", dueAt: "2026-12-04T12:35:46.000Z", externalLink: "https://www.facebook.com/122114146473529208/posts/122116565691529210", text: TEXT_SPORTS, channelId: SPORTS_CH, createdAt: "2026-12-04T12:35:46.000Z", updatedAt: "2026-12-04T12:35:46.000Z", metricsUpdatedAt: "2026-12-04T12:36:51.000Z" };
const NODE_HAYA = { id: "6b12b3e35437d3106072cff9", status: "sent", sentAt: "2026-12-04T12:35:46.000Z", dueAt: "2026-12-04T12:35:46.000Z", externalLink: "https://www.facebook.com/122114146473529208/posts/122116565691529208", text: TEXT_HAYA, channelId: HAYA_CH, createdAt: "2026-12-04T12:35:46.000Z", updatedAt: "2026-12-04T12:35:46.000Z", metricsUpdatedAt: "2026-12-04T12:36:51.000Z" };

const T0 = Date.parse("2026-12-04T12:30:46.000Z"); // dispatch time
const DUE_1235 = Date.parse("2026-12-04T12:35:46.000Z");
const NOW_1240 = Date.parse("2026-12-04T12:40:00.000Z");
const MIN = 60e3;

// --- Mocks (same shape as the TOKENFREE file) ---
function mockKV(failGet = false) {
  const store = new Map();
  return {
    store,
    async get(k, type) {
      if (failGet) throw new Error("kv down");
      const v = store.get(k);
      if (v === undefined) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); },
  };
}
function mockEnv(extra = {}) {
  return {
    KAHWA_STATE: mockKV(),
    KAHWA_BACKSTOP_MODE: "shadow",
    BUFFER_API_KEY: "test-buffer-key",
    BUFFER_ORG_ID: ORG,
    BUFFER_CHANNEL_ID_HAYA: HAYA_CH,
    BUFFER_CHANNEL_ID_NEWS: NEWS_CH,
    BUFFER_CHANNEL_ID_SPORTS: SPORTS_CH,
    ...extra,
  };
}
function jsonResp(body, { status = 200, headers = {} } = {}) {
  const lower = {};
  for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
  return { ok: status >= 200 && status < 300, status, json: async () => body, headers: { get: (n) => lower[String(n).toLowerCase()] ?? null } };
}
const realFetch = globalThis.fetch;
function setFetch(fn) { globalThis.fetch = fn; }
function restoreFetch() { globalThis.fetch = realFetch; }

function bufferPostsBody(nodes, pageInfo = { hasNextPage: false, endCursor: null }) {
  return { data: { posts: { edges: nodes.map((node) => ({ node })), pageInfo } } };
}
// Mocked Buffer GraphQL endpoint: routes on the request body.
function bufferFetch(nodes, { headers = {}, calls = null } = {}) {
  return async (url, opts) => {
    if (calls) calls.push({ url, body: opts?.body });
    if (url !== "https://api.buffer.com") return jsonResp({}, { status: 404 });
    const body = JSON.parse(String(opts?.body || "{}"));
    if (typeof body.query === "string" && body.query.includes("createPost")) {
      return jsonResp({ data: { createPost: { id: "6bTESTBUFFERID00000000001" } } }, { headers });
    }
    if (typeof body.query === "string" && body.query.includes("posts(")) {
      return jsonResp(bufferPostsBody(nodes), { headers });
    }
    return jsonResp({ errors: [{ message: "unexpected query" }] });
  };
}

const PAGE_TEXT = { news: TEXT_NEWS, sports: TEXT_SPORTS, haya: TEXT_HAYA };
const PAGE_CHANNEL = { news: NEWS_CH, sports: SPORTS_CH, haya: HAYA_CH };
const PAGE_NODE = { news: NODE_NEWS, sports: NODE_SPORTS, haya: NODE_HAYA };
async function makePageRecord(env, page, overrides = {}) {
  const node = PAGE_NODE[page];
  const fp = await backstopFingerprint(PAGE_TEXT[page]);
  const keyHex = await backstopIdempotencyKey("story-" + page + "-1", page, "2026-12-04");
  return {
    version: 2, idempotency_key: keyHex, story_id: "story-" + page + "-1", page, date: "2026-12-04",
    leg: "buffer", leg_post_id: node.id, platform_post_id: null, channel_id: PAGE_CHANNEL[page],
    legs_attempted: ["buffer"], dispatch_mode: "scheduled", due_at: DUE_1235, dispatched_at: T0,
    fingerprint: fp, verdict: "unknown_pending", evidence_tier: "E2",
    evidence_snapshot: null, verdict_locked_at: null, requeue_count: 0, polls: [],
    ...overrides,
  };
}
function ledgerOk(nodes, pageInfo) {
  return { ok: true, reason: null, nodes, pageInfo: pageInfo || { hasNextPage: false, endCursor: null }, channelsQueried: 1, channelsHealthy: 1, coverageProven: true, rateBudget: { usedToday: 1, capDay: 80, used30d: 57, cap30d: 3000, resetAt: null } };
}

// --- 1. Ledger scope (§4.1): per-channel read + all-three default ---
{
  backstopResetLedgerCache();
  const envN = mockEnv();
  const callsN = [];
  const resN = await bufferLedgerRead(envN, { channelIds: [NEWS_CH], fetchFn: bufferFetch([NODE_NEWS], { calls: callsN }) });
  const qN = JSON.parse(callsN[0].body).query;
  check("news read: query carries NEWS only", resN.ok && resN.channelsQueried === 1 && qN.includes(NEWS_CH) && !qN.includes(HAYA_CH) && !qN.includes(SPORTS_CH), qN.slice(0, 220));
  backstopResetLedgerCache();
  const envS = mockEnv();
  const callsS = [];
  const resS = await bufferLedgerRead(envS, { channelIds: [SPORTS_CH], fetchFn: bufferFetch([NODE_SPORTS], { calls: callsS }) });
  const qS = JSON.parse(callsS[0].body).query;
  check("sports read: query carries SPORTS only", resS.ok && resS.channelsQueried === 1 && qS.includes(SPORTS_CH) && !qS.includes(HAYA_CH) && !qS.includes(NEWS_CH), qS.slice(0, 220));
  backstopResetLedgerCache();
  const envD = mockEnv();
  const callsD = [];
  const resD = await bufferLedgerRead(envD, { fetchFn: bufferFetch([NODE_NEWS, NODE_SPORTS, NODE_HAYA], { calls: callsD }) });
  const qD = JSON.parse(callsD[0].body).query;
  check("default read: all three channels, queried 3", resD.ok && resD.channelsQueried === 3 && resD.nodes.length === 3 && qD.includes(HAYA_CH) && qD.includes(NEWS_CH) && qD.includes(SPORTS_CH), JSON.stringify({ q: resD.channelsQueried, n: resD.nodes.length }));
}

// --- 2. Per-page expiry (§4.5): news/sports 12 h, haya 48 h ---
{
  const env = mockEnv();
  const absent = async (page, ageMs, ledgerNodes) => {
    const rec = await makePageRecord(env, page, { leg_post_id: "6b9999999999999999999999", dispatched_at: T0, due_at: DUE_1235, polls: [] });
    return backstopEvaluate(rec, ledgerOk(ledgerNodes), T0 + ageMs);
  };
  const vNews13 = await absent("news", 13 * 3600e3, [NODE_HAYA]);
  check("news at 13 h -> expired_dropped", vNews13.verdict === "expired_dropped" && vNews13.reason === "expired_dropped", JSON.stringify(vNews13));
  const vSports13 = await absent("sports", 13 * 3600e3, [NODE_HAYA]);
  check("sports at 13 h -> expired_dropped", vSports13.verdict === "expired_dropped" && vSports13.reason === "expired_dropped", JSON.stringify(vSports13));
  const vNews1159 = await absent("news", 11 * 3600e3 + 59 * MIN, [NODE_HAYA]);
  check("news at 11 h 59 m -> unknown_held, NOT expired", vNews1159.verdict === "unknown_held" && vNews1159.reason === "needs_adjudication", JSON.stringify(vNews1159));
  // Haya controls: the ledger must NOT contain the Haya node, or the
  // fingerprint fallback would match before the expiry drain runs.
  const vHaya13 = await absent("haya", 13 * 3600e3, [NODE_NEWS]);
  check("haya at 13 h -> unknown_held, NOT expired", vHaya13.verdict === "unknown_held" && vHaya13.reason === "needs_adjudication", JSON.stringify(vHaya13));
  const vHaya49 = await absent("haya", 49 * 3600e3, [NODE_NEWS]);
  check("haya at 49 h -> expired_dropped", vHaya49.verdict === "expired_dropped" && vHaya49.reason === "expired_dropped", JSON.stringify(vHaya49));
}

// --- 3. News + sports verified_posted (E3), id + fingerprint ---
{
  const env = mockEnv();
  const recN = await makePageRecord(env, "news");
  const vN = await backstopEvaluate(recN, ledgerOk([NODE_NEWS, NODE_SPORTS]), NOW_1240);
  check("news post -> verified_posted E3 leg_post_id", vN.verdict === "verified_posted" && vN.evidence_tier === "E3" && vN.match_strategy === "leg_post_id" && vN.object_id === "122116565691529209", JSON.stringify(vN));
  const recS = await makePageRecord(env, "sports");
  const vS = await backstopEvaluate(recS, ledgerOk([NODE_NEWS, NODE_SPORTS]), NOW_1240);
  check("sports post -> verified_posted E3 leg_post_id", vS.verdict === "verified_posted" && vS.evidence_tier === "E3" && vS.match_strategy === "leg_post_id" && vS.object_id === "122116565691529210", JSON.stringify(vS));
  // Fingerprint fallback: wrong leg_post_id, right text+channel+window.
  const recFp = await makePageRecord(env, "news", { leg_post_id: "6b0000000000000000000000" });
  const vFp = await backstopEvaluate(recFp, ledgerOk([NODE_NEWS, NODE_SPORTS]), NOW_1240);
  check("news fingerprint fallback -> verified_posted E3", vFp.verdict === "verified_posted" && vFp.evidence_tier === "E3" && vFp.match_strategy === "fingerprint" && vFp.object_id === "122116565691529209", JSON.stringify(vFp));
  // Fingerprint must NOT match across channels.
  const recWrongCh = await makePageRecord(env, "news", { leg_post_id: "6b0000000000000000000000", channel_id: SPORTS_CH });
  const vWrong = await backstopEvaluate(recWrongCh, ledgerOk([NODE_NEWS, NODE_SPORTS]), NOW_1240);
  check("news fingerprint on sports channel -> no match", vWrong.verdict !== "verified_posted", JSON.stringify(vWrong));
  // Object id extraction for the new nodes.
  check("object id from news externalLink", extractFbObjectId(NODE_NEWS.externalLink) === "122116565691529209");
  check("object id from sports externalLink", extractFbObjectId(NODE_SPORTS.externalLink) === "122116565691529210");
}

// --- 4. Capability gate (§4.7): no token -> graph_feed_disabled_no_token, news too ---
{
  const envNoTok = { FB_PAGE_ID_NEWS: "1421674611030655" }; // page id but NO token
  const r = await checkFeedForStory(envNoTok, "news", "خبر طويل بما يكفي للفحص", {});
  check("news no token -> graph_feed_disabled_no_token", r.result === null && r.reason === "graph_feed_disabled_no_token" && r.pagesFetched === 0 && r.coverageProven === false, JSON.stringify({ result: r.result, reason: r.reason }));
}

// --- 5. STEP 1 wiring: suppression check + dispatch record in publishViaScheduler ---
{
  // (a) Clean news dispatch: Buffer succeeds, record written with
  // page news + NEWS channel + fingerprint + attempted set.
  const envN = mockEnv();
  const callsN = [];
  setFetch(bufferFetch([NODE_NEWS], { calls: callsN }));
  const resN = await publishViaScheduler(envN, "news", "news", TEXT_NEWS, "news-1", undefined, { slotKey: "slot:news:2026-12-04:3" });
  restoreFetch();
  check("news clean dispatch -> ok via buffer", resN.ok === true && resN.leg === "buffer" && resN.postId === "6bTESTBUFFERID00000000001", JSON.stringify(resN));
  const keyN = await backstopIdempotencyKey("news-1", "news", "2026-12-04");
  const recN = await envN.KAHWA_STATE.get(`backstop:news:2026-12-04:${keyN}`, "json");
  check("news record written (page, channel, fingerprint, attempted)", !!recN && recN.page === "news" && recN.channel_id === NEWS_CH && recN.leg_post_id === "6bTESTBUFFERID00000000001" && recN.fingerprint === await backstopFingerprint(TEXT_NEWS) && Array.isArray(recN.legs_attempted) && recN.legs_attempted.includes("buffer") && recN.verdict === "unknown_pending" && recN.evidence_tier === "E2" && recN.requeue_count === 0, JSON.stringify(recN && { page: recN.page, channel_id: recN.channel_id, leg: recN.leg, attempted: recN.legs_attempted, verdict: recN.verdict }));
  check("news record carries dispatch mode + due_at", !!recN && recN.dispatch_mode === "scheduled" && typeof recN.due_at === "number", JSON.stringify(recN && { mode: recN.dispatch_mode, due_at: recN.due_at }));

  // (b) Clean sports dispatch, same wiring.
  const envS = mockEnv();
  const callsS = [];
  setFetch(bufferFetch([NODE_SPORTS], { calls: callsS }));
  const resS = await publishViaScheduler(envS, "sports", "sports", TEXT_SPORTS, "sports-1", undefined, { slotKey: "slot:sports:2026-12-04:3" });
  restoreFetch();
  check("sports clean dispatch -> ok via buffer", resS.ok === true && resS.leg === "buffer" && resS.postId === "6bTESTBUFFERID00000000001", JSON.stringify(resS));
  const keyS = await backstopIdempotencyKey("sports-1", "sports", "2026-12-04");
  const recS = await envS.KAHWA_STATE.get(`backstop:sports:2026-12-04:${keyS}`, "json");
  check("sports record written (page, channel, fingerprint, attempted)", !!recS && recS.page === "sports" && recS.channel_id === SPORTS_CH && recS.leg_post_id === "6bTESTBUFFERID00000000001" && recS.fingerprint === await backstopFingerprint(TEXT_SPORTS) && Array.isArray(recS.legs_attempted) && recS.legs_attempted.includes("buffer") && recS.verdict === "unknown_pending" && recS.evidence_tier === "E2", JSON.stringify(recS && { page: recS.page, channel_id: recS.channel_id, leg: recS.leg, attempted: recS.legs_attempted, verdict: recS.verdict }));

  // (c) Suppression: a verified_posted sports record refuses the
  // dispatch and NO leg is ever called (zero dispatches).
  const envC = mockEnv();
  const keyC = await backstopIdempotencyKey("sports-1", "sports", "2026-12-04");
  await envC.KAHWA_STATE.put(`backstop:sports:2026-12-04:${keyC}`, JSON.stringify({
    version: 2, idempotency_key: keyC, story_id: "sports-1", page: "sports", date: "2026-12-04",
    leg: "buffer", leg_post_id: NODE_SPORTS.id, platform_post_id: null, channel_id: SPORTS_CH,
    legs_attempted: ["buffer"], dispatch_mode: "scheduled", due_at: DUE_1235, dispatched_at: T0,
    fingerprint: await backstopFingerprint(TEXT_SPORTS), verdict: "verified_posted", evidence_tier: "E3",
    evidence_snapshot: { match_strategy: "leg_post_id", object_id: "122116565691529210", reason: "ledger_id_match", at: NOW_1240 },
    verdict_locked_at: NOW_1240, requeue_count: 0, polls: [],
  }));
  const callsC = [];
  setFetch(bufferFetch([NODE_SPORTS], { calls: callsC }));
  const resC = await publishViaScheduler(envC, "sports", "sports", TEXT_SPORTS, "sports-1", undefined, { slotKey: "slot:sports:2026-12-04:3" });
  restoreFetch();
  check("sports verified_posted -> duplicate_suppressed, zero leg calls", resC.ok === false && resC.reason === "duplicate_suppressed" && callsC.length === 0, JSON.stringify({ ok: resC.ok, reason: resC.reason, calls: callsC.length }));

  // (d) checkBackstopDuplicate directly: an unknown_pending news
  // record allows; a verified_posted one refuses.
  const dupN = await checkBackstopDuplicate(envN, { page: "news", date: "2026-12-04", storyId: "news-1" });
  check("news unknown_pending record -> not a duplicate", dupN.duplicate === false, JSON.stringify(dupN));
  const dupC = await checkBackstopDuplicate(envC, { page: "sports", date: "2026-12-04", storyId: "sports-1" });
  check("sports verified_posted record -> duplicate", dupC.duplicate === true, JSON.stringify(dupC));
}

// --- 6. Shadow hook (§4.9): news + sports sweep jobs ---
{
  const realNow = Date.now;
  backstopResetLedgerCache();
  Date.now = () => NOW_1240;
  try {
    // (a) News hook: ledger match -> verdict locked, ONE Buffer read,
    // log block carries page news.
    const envN = mockEnv();
    const recN = await makePageRecord(envN, "news");
    const keyN = await backstopIdempotencyKey("story-news-1", "news", "2026-12-04");
    await envN.KAHWA_STATE.put(`backstop:news:2026-12-04:${keyN}`, JSON.stringify(recN));
    const callsN = [];
    setFetch(bufferFetch([NODE_NEWS, NODE_SPORTS], { calls: callsN }));
    const logsN = [];
    const origLog = console.log;
    console.log = (...a) => { logsN.push(a.join(" ")); };
    const vN = await backstopSweepEvaluate(envN, { page: "news", date: "2026-12-04", slot: 3, state: { story_hash: "story-news-1" }, nowMs: NOW_1240 });
    console.log = origLog;
    restoreFetch();
    check("news hook: verified_posted + locked in KV", vN.verdict === "verified_posted", JSON.stringify(vN));
    const lockedN = await envN.KAHWA_STATE.get(`backstop:news:2026-12-04:${keyN}`, "json");
    check("news hook: record locked with evidence snapshot", !!lockedN && lockedN.verdict === "verified_posted" && !!lockedN.verdict_locked_at && lockedN.evidence_snapshot?.object_id === "122116565691529209", JSON.stringify(lockedN && { verdict: lockedN.verdict, locked: !!lockedN.verdict_locked_at }));
    check("news hook: exactly one Buffer read on the news channel", callsN.length === 1 && callsN[0].url === "https://api.buffer.com" && JSON.parse(callsN[0].body).query.includes(NEWS_CH) && !JSON.parse(callsN[0].body).query.includes(SPORTS_CH), `calls=${callsN.length}`);
    check("news hook: backstop log block v2, page news, shadow", logsN.some((l) => { try { const j = JSON.parse(l); return j.event === "backstop" && j.version === 2 && j.page === "news" && j.verdict === "verified_posted" && j.mode === "shadow"; } catch { return false; } }), logsN.filter((l) => l.includes("backstop")).join(" | ").slice(0, 400));

    // (b) Sports hook: same shape, page sports.
    backstopResetLedgerCache();
    const envS = mockEnv();
    const recS = await makePageRecord(envS, "sports");
    const keyS = await backstopIdempotencyKey("story-sports-1", "sports", "2026-12-04");
    await envS.KAHWA_STATE.put(`backstop:sports:2026-12-04:${keyS}`, JSON.stringify(recS));
    const callsS = [];
    setFetch(bufferFetch([NODE_NEWS, NODE_SPORTS], { calls: callsS }));
    const logsS = [];
    console.log = (...a) => { logsS.push(a.join(" ")); };
    const vS = await backstopSweepEvaluate(envS, { page: "sports", date: "2026-12-04", slot: 3, state: { story_hash: "story-sports-1" }, nowMs: NOW_1240 });
    console.log = origLog;
    restoreFetch();
    check("sports hook: verified_posted + locked in KV", vS.verdict === "verified_posted", JSON.stringify(vS));
    const lockedS = await envS.KAHWA_STATE.get(`backstop:sports:2026-12-04:${keyS}`, "json");
    check("sports hook: record locked with evidence snapshot", !!lockedS && lockedS.verdict === "verified_posted" && !!lockedS.verdict_locked_at && lockedS.evidence_snapshot?.object_id === "122116565691529210", JSON.stringify(lockedS && { verdict: lockedS.verdict, locked: !!lockedS.verdict_locked_at }));
    check("sports hook: backstop log block v2, page sports, shadow", logsS.some((l) => { try { const j = JSON.parse(l); return j.event === "backstop" && j.version === 2 && j.page === "sports" && j.verdict === "verified_posted" && j.mode === "shadow"; } catch { return false; } }), logsS.filter((l) => l.includes("backstop")).join(" | ").slice(0, 400));

    // (c) No record -> not_dispatched, ZERO fetches (demand-driven).
    const envB = mockEnv();
    const callsB = [];
    setFetch(bufferFetch([NODE_NEWS], { calls: callsB }));
    const vB = await backstopSweepEvaluate(envB, { page: "news", date: "2026-12-04", slot: 3, state: { story_hash: "story-never-dispatched" }, nowMs: NOW_1240 });
    restoreFetch();
    check("news hook: no record -> not_dispatched, zero fetches", vB.verdict === "not_dispatched" && callsB.length === 0, JSON.stringify({ verdict: vB.verdict, calls: callsB.length }));
  } finally {
    Date.now = realNow;
  }
}

console.log(`\n# pass ${passed}`);
console.log(`# fail ${failed}`);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
