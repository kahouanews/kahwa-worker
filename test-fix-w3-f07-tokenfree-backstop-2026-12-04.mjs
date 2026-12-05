// test-fix-w3-f07-tokenfree-backstop-2026-12-04.mjs — Wave 6 W3-F07-TOKENFREE:
// Buffer-ledger + receipts backstop, SHADOW mode only (trio 3/3,
// comparison W3-F07-TOKENFREE-comparison.md §4).
//
// Probes (§4.10, all non-destructive, dispatches: 0 unless a case
// says otherwise): reachability, known-true match (Haya 4 Dec
// 12:35 + 07:35 CET posts — fixtures are the EXACT live Buffer
// response bytes from step0/gql-posts-haya-full.json), negative
// control, induced blindness, blind leg, too-early, no-op sweep
// (shadow hook: no dispatch fetch), synthetic unknown, synthetic
// explicit failure, capability gate, STEP 1 idempotency wiring.
//   node test-fix-w3-f07-tokenfree-backstop-2026-12-04.mjs   (exit 0 = all pass)
import worker, {
  checkFeedForStory,
  backstopNormalizeText, backstopFingerprint, backstopIdempotencyKey,
  backstopEvaluate, backstopSweepEvaluate, bufferLedgerRead,
  extractFbObjectId, checkBackstopDuplicate, recordBackstopDispatch,
  backstopResetLedgerCache,
  BACKSTOP_T_EARLY_MS, BACKSTOP_T_ESCALATE_MS,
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
  const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "w3-f07-tokenfree-"));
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

// --- Live fixtures (step0/gql-posts-haya-full.json, 4 Dec 2026) ---
const ORG = "6ae20e35308b90c0ffb63392";
const HAYA_CH = "6b083dab8541f09ecbb00ffe";
const TEXT_1235 = "💻 اختراق مزوّد تقنيات سجون أمريكية\n\nسرقت مجموعة حنظلة بيانات نزلاء في سجون محلية أمريكية بعد اختراق شركة «بروديجي سوليوشنز». وعرضت المجموعة تهديدات بالقنابل على الأجهزة اللوحية الخاصة بالنزلاء نتيجة لهذا الاختراق التقني.\n\n#هايا_تك";
const TEXT_0735 = "💻 إطلاق نموذج الذكاء الاصطناعي (AI) الرائد M4\n\nأعلنت شركة MiniMax عن نموذجها الرائد M4 الذي يضم 2.74 تريليون معلمة ومصمم لشرائح Huawei Ascend. ارتفعت أسهم الشركة بنسبة 19% في هونج كونج، بينما لم يُصدر النموذج بعد في انتظار فحوصات السلامة.\n\n#هايا_تك";
const NODE_1235 = { id: "6b12b3e35437d3106072cff9", status: "sent", sentAt: "2026-12-04T12:35:46.000Z", dueAt: "2026-12-04T12:35:46.000Z", externalLink: "https://www.facebook.com/122114146473529208/posts/122116565691529208", text: TEXT_1235, channelId: HAYA_CH, createdAt: "2026-12-04T12:35:46.000Z", updatedAt: "2026-12-04T12:35:46.000Z", metricsUpdatedAt: "2026-12-04T12:36:51.000Z" };
const NODE_0735 = { id: "6b126d88c3871468a53a69be", status: "sent", sentAt: "2026-12-04T07:35:36.000Z", dueAt: "2026-12-04T07:35:36.000Z", externalLink: "https://www.facebook.com/122114146473529208/posts/122116411143529208", text: TEXT_0735, channelId: HAYA_CH, createdAt: "2026-12-04T07:35:36.000Z", updatedAt: "2026-12-04T07:35:36.000Z", metricsUpdatedAt: "2026-12-04T07:35:36.000Z" };
// 2 Dec 21:35 post — its object id is byte-identical to the Facebook
// CLI object id for the same post (step-0 finding (a)).
const NODE_2DEC = { id: "6b108f6bf130c9d9357e86a2", status: "sent", sentAt: "2026-12-02T21:35:39.000Z", dueAt: "2026-12-02T21:35:39.000Z", externalLink: "https://www.facebook.com/122114146473529208/posts/122116008681529208", text: "💻 إطلاق نموذج ذكاء اصطناعي صيني بمعالجات هواوي\n\nاعتمد تطوير نموذج الذكاء الاصطناعي الجديد على 8192 معالجا من طراز أسند 910 سي التابع لشركة هواوي. وأُتيح للمطورين استخدام أوزان النموذج بموجب رخصة أباتشي 2.0 مفتوحة المصدر.\n\n#هايا_تك", channelId: HAYA_CH, createdAt: "2026-12-02T21:35:39.000Z", updatedAt: "2026-12-02T21:35:39.000Z", metricsUpdatedAt: "2026-12-02T21:35:39.000Z" };

const T0 = Date.parse("2026-12-04T12:30:46.000Z"); // dispatch time for the 12:35 post
const DUE_1235 = Date.parse("2026-12-04T12:35:46.000Z");
const NOW_1240 = Date.parse("2026-12-04T12:40:00.000Z");
const MIN = 60e3;

// --- Mocks ---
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
    BUFFER_CHANNEL_ID_NEWS: "6ae2134d2f1f5ed648fd6f66",
    BUFFER_CHANNEL_ID_SPORTS: "6b083dab8541f09ecbb01000",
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

async function makeRecord(env, overrides = {}) {
  const fp = await backstopFingerprint(TEXT_1235);
  const keyHex = await backstopIdempotencyKey("story-1235", "haya", "2026-12-04");
  return {
    version: 2, idempotency_key: keyHex, story_id: "story-1235", page: "haya", date: "2026-12-04",
    leg: "buffer", leg_post_id: NODE_1235.id, platform_post_id: null, channel_id: HAYA_CH,
    legs_attempted: ["buffer"], dispatch_mode: "scheduled", due_at: DUE_1235, dispatched_at: T0,
    fingerprint: fp, verdict: "unknown_pending", evidence_tier: "E2",
    evidence_snapshot: null, verdict_locked_at: null, requeue_count: 0, polls: [],
    ...overrides,
  };
}
function ledgerOk(nodes, pageInfo) {
  return { ok: true, reason: null, nodes, pageInfo: pageInfo || { hasNextPage: false, endCursor: null }, channelsQueried: 1, channelsHealthy: 1, coverageProven: true, rateBudget: { usedToday: 1, capDay: 80, used30d: 57, cap30d: 3000, resetAt: null } };
}

// --- 1. Fingerprint normalisation (§4.4) ---
{
  check("norm strips url+emoji+hashtag+case+space", backstopNormalizeText("  Hello   WORLD https://x.co/a 💻 #هايا_تك ") === "hello world", JSON.stringify(backstopNormalizeText("  Hello   WORLD https://x.co/a 💻 #هايا_تك ")));
  const n = backstopNormalizeText(TEXT_1235);
  check("norm arabic: emoji+hashtag gone, headline kept", n.startsWith("اختراق مزوّد تقنيات سجون أمريكية") && !n.includes("💻") && !n.includes("#هايا_تك"), n.slice(0, 60));
  check("norm trailing hashtags only (mid-text kept)", backstopNormalizeText("خبر مهم #عاجل ثم نص #هايا_تك") === "خبر مهم #عاجل ثم نص", backstopNormalizeText("خبر مهم #عاجل ثم نص #هايا_تك"));
  const fp1 = await backstopFingerprint(TEXT_1235);
  const fp2 = await backstopFingerprint(TEXT_1235);
  check("fingerprint deterministic 64-hex", fp1 === fp2 && /^[0-9a-f]{64}$/.test(fp1), fp1);
  check("fingerprint differs across texts", (await backstopFingerprint(TEXT_0735)) !== fp1);
  check("fingerprint uses first 80 chars only", (await backstopFingerprint(TEXT_1235 + " ".repeat(200) + "EXTRA")) === fp1);
}

// --- 2. Idempotency key (§4.4, F-10: plain SHA-256) ---
{
  const k1 = await backstopIdempotencyKey("story-1235", "haya", "2026-12-04");
  check("key deterministic 64-hex", /^[0-9a-f]{64}$/.test(k1) && k1 === await backstopIdempotencyKey("story-1235", "haya", "2026-12-04"), k1);
  check("key differs by day", k1 !== await backstopIdempotencyKey("story-1235", "haya", "2026-12-05"));
  check("key differs by page", k1 !== await backstopIdempotencyKey("story-1235", "news", "2026-12-04"));
  check("key differs by story", k1 !== await backstopIdempotencyKey("story-9999", "haya", "2026-12-04"));
}

// --- 3. Object id extraction (step-0 finding (a)) ---
{
  check("object id from 12:35 externalLink", extractFbObjectId(NODE_1235.externalLink) === "122116565691529208", NODE_1235.externalLink);
  check("object id from 07:35 externalLink", extractFbObjectId(NODE_0735.externalLink) === "122116411143529208");
  check("object id from 2 Dec post == FB CLI id", extractFbObjectId(NODE_2DEC.externalLink) === "122116008681529208");
  check("object id null on garbage", extractFbObjectId("https://example.com/x") === null && extractFbObjectId(null) === null && extractFbObjectId("") === null);
}

// --- 4. Buffer ledger reader (§4.1, §4.6) ---
{
  const env = mockEnv();
  const calls = [];
  const res = await bufferLedgerRead(env, { channelIds: [HAYA_CH], fetchFn: bufferFetch([NODE_1235, NODE_0735], { headers: { "x-ratelimit-remaining": "2944", "x-ratelimit-reset": "1798889576" }, calls }) });
  check("reachability: ok + 2 nodes + healthy 1/1 + coverageProven", res.ok && res.nodes.length === 2 && res.channelsQueried === 1 && res.channelsHealthy === 1 && res.coverageProven === true, JSON.stringify({ ok: res.ok, n: res.nodes.length, q: res.channelsQueried, h: res.channelsHealthy, cov: res.coverageProven }));
  check("rate budget from live headers (3000-2944=56)", res.rateBudget && res.rateBudget.used30d === 56 && res.rateBudget.cap30d === 3000 && res.rateBudget.resetAt === 1798889576 * 1000, JSON.stringify(res.rateBudget));
  const sentBody = JSON.parse(calls[0].body);
  check("query hits api.buffer.com with real org id", calls[0].url === "https://api.buffer.com" && sentBody.query.includes(ORG), calls[0].url);
  check("query filters channelIds inside filter + status sent/error", sentBody.query.includes(HAYA_CH) && sentBody.query.includes("status: [sent, error]"), sentBody.query.slice(0, 200));
  // Cache: second read inside 60 s costs no fetch.
  const calls2 = [];
  const res2 = await bufferLedgerRead(env, { channelIds: [HAYA_CH], fetchFn: bufferFetch([NODE_1235], { calls: calls2 }) });
  check("60 s cache: second read reuses the first", res2.ok && res2.nodes.length === 2 && calls2.length === 0, `nodes=${res2.nodes.length} calls=${calls2.length}`);
  // FORBIDDEN (wrong org) is E0, never a negative.
  const envWrongOrg = mockEnv({ BUFFER_ORG_ID: "6adf23d9fdbdc81be0f3a049" });
  const bad = await bufferLedgerRead(envWrongOrg, { channelIds: [HAYA_CH], fetchFn: async () => jsonResp({ errors: [{ message: "Account is not allowed to perform this action", extensions: { code: "FORBIDDEN" } }], data: null }) });
  check("wrong org -> ledger_unreachable E0 (not absent)", bad.ok === false && bad.reason === "ledger_unreachable", JSON.stringify(bad));
  // No org id -> no fetch at all.
  const envNoOrg = mockEnv({ BUFFER_ORG_ID: "" });
  let fetched = false;
  const noOrg = await bufferLedgerRead(envNoOrg, { channelIds: [HAYA_CH], fetchFn: async () => { fetched = true; return jsonResp({}); } });
  check("no org id -> ledger_unreachable, zero fetch", noOrg.ok === false && noOrg.reason === "ledger_unreachable" && fetched === false);
  // Daily cap 80 -> budget_exhausted, zero fetch.
  // ROOT CAUSE (fixed 5 Dec 2026, test-maintenance item 2): the reader
  // keys the counter by TODAY's Algiers date — worker.js
  // `algiersDate(new Date())`, i.e. UTC+1, wall clock — while this
  // test seeded the counter for the fixture date 2026-12-04. It passed
  // on 4 Dec (seed date == today) and broke on 5 Dec (seed date ==
  // yesterday: counter miss -> usedToday 0 -> read proceeds, served
  // from the 60 s cache). Bumping the seed date would re-break
  // tomorrow; the seed MUST be computed from the wall clock with the
  // reader's exact arithmetic, so the check is date-independent.
  // Freezing Date.now cannot anchor this: `new Date()` ignores a
  // Date.now override (verified live in node), and the reader is
  // CORRECT to read the wall clock here — in production the cap is per
  // real Algiers day, so no worker.js change is needed or made. The
  // 4 Dec fixture dates stay: they are the byte-exact live Buffer
  // responses; only the cap seed was wrong. NOTE: the cap check runs
  // BEFORE the 60 s ledger-cache lookup in bufferLedgerRead, so a
  // capped read refuses even when an earlier read in this section
  // cached the same channel key.
  const todayAlgiers = new Date(Date.now() + 60 * 60 * 1000).toISOString().slice(0, 10);
  const envCapped = mockEnv();
  await envCapped.KAHWA_STATE.put(`backstop:rate:${todayAlgiers}`, "80");
  let fetched2 = false;
  const capped = await bufferLedgerRead(envCapped, { channelIds: [HAYA_CH], fetchFn: async () => { fetched2 = true; return jsonResp({}); } });
  check("daily cap 80 -> budget_exhausted, zero fetch", capped.ok === false && capped.reason === "budget_exhausted" && capped.detail === "daily_cap_80" && fetched2 === false, JSON.stringify(capped));
  // Negative control — the root-cause distinction: a cap seeded for
  // YESTERDAY (the old stale fixture) must NOT block today's read.
  // Reset the module cache first: section 4's reachability read cached
  // this channel key, and a cached hit would prove nothing about the
  // cap. This check fails if anyone re-hardcodes a calendar date.
  backstopResetLedgerCache();
  const yesterdayAlgiers = new Date(Date.now() + 60 * 60 * 1000 - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const envStaleCap = mockEnv();
  await envStaleCap.KAHWA_STATE.put(`backstop:rate:${yesterdayAlgiers}`, "80");
  let fetchedStale = false;
  const staleCap = await bufferLedgerRead(envStaleCap, { channelIds: [HAYA_CH], fetchFn: async (...a) => { fetchedStale = true; return bufferFetch([NODE_1235, NODE_0735])(...a); } });
  check("stale-day cap 80 does NOT block today's read", staleCap.ok === true && fetchedStale === true && staleCap.nodes.length === 2, JSON.stringify({ ok: staleCap.ok, fetched: fetchedStale, n: staleCap.nodes.length }));
}

// --- 5. Known-true match (§4.10 #2): the two real 4 Dec Haya posts ---
{
  const env = mockEnv();
  const rec1235 = await makeRecord(env);
  const v1 = await backstopEvaluate(rec1235, ledgerOk([NODE_1235, NODE_0735]), NOW_1240);
  check("12:35 post -> verified_posted E3 leg_post_id", v1.verdict === "verified_posted" && v1.evidence_tier === "E3" && v1.match_strategy === "leg_post_id" && v1.object_id === "122116565691529208", JSON.stringify(v1));
  const rec0735 = await makeRecord(env, { story_id: "story-0735", leg_post_id: NODE_0735.id, dispatched_at: Date.parse("2026-12-04T07:30:36.000Z"), due_at: Date.parse("2026-12-04T07:35:36.000Z"), fingerprint: await backstopFingerprint(TEXT_0735) });
  const v2 = await backstopEvaluate(rec0735, ledgerOk([NODE_1235, NODE_0735]), Date.parse("2026-12-04T07:40:00.000Z"));
  check("07:35 post -> verified_posted E3 leg_post_id", v2.verdict === "verified_posted" && v2.evidence_tier === "E3" && v2.object_id === "122116411143529208", JSON.stringify(v2));
  // Fingerprint fallback: wrong leg_post_id, right text+channel+window.
  const recFp = await makeRecord(env, { leg_post_id: "6b0000000000000000000000" });
  const v3 = await backstopEvaluate(recFp, ledgerOk([NODE_1235, NODE_0735]), NOW_1240);
  check("fingerprint fallback -> verified_posted E3", v3.verdict === "verified_posted" && v3.evidence_tier === "E3" && v3.match_strategy === "fingerprint" && v3.object_id === "122116565691529208", JSON.stringify(v3));
  // Fingerprint must NOT match across channels.
  const recWrongCh = await makeRecord(env, { leg_post_id: "6b0000000000000000000000", channel_id: "6b083dab8541f09ecbb01000" });
  const v4 = await backstopEvaluate(recWrongCh, ledgerOk([NODE_1235, NODE_0735]), NOW_1240);
  check("fingerprint on wrong channel -> no match", v4.verdict !== "verified_posted", JSON.stringify(v4));
  // Sticky: a locked verified_posted survives an empty ledger.
  const recSticky = await makeRecord(env, { verdict: "verified_posted", verdict_locked_at: NOW_1240 - 60 * MIN, evidence_snapshot: { match_strategy: "leg_post_id", object_id: "122116565691529208", reason: "ledger_id_match", at: NOW_1240 - 60 * MIN } });
  const v5 = await backstopEvaluate(recSticky, ledgerOk([]), NOW_1240);
  check("sticky verified_posted immutable on empty ledger", v5.verdict === "verified_posted" && v5.reason === "sticky_verified_posted", JSON.stringify(v5));
}

// --- 6. Negative control (§4.10 #3): never verified_not_posted ---
{
  const v0 = await backstopEvaluate(null, ledgerOk([NODE_1235]), NOW_1240);
  check("no record -> not_dispatched", v0.verdict === "not_dispatched", JSON.stringify(v0));
  const env = mockEnv();
  const rec = await makeRecord(env, { story_id: "story-madeup", leg_post_id: "6b9999999999999999999999", fingerprint: await backstopFingerprint("خبر مختلق لم ينشر أبدا") });
  const v = await backstopEvaluate(rec, ledgerOk([NODE_1235, NODE_0735]), NOW_1240);
  check("made-up story, 1 poll -> unknown_pending, NOT verified_not_posted", v.verdict === "unknown_pending" && v.verdict !== "verified_not_posted" && v.poll !== null, JSON.stringify(v));
}

// --- 7. Induced blindness (§4.10 #4) ---
{
  const env = mockEnv();
  const rec = await makeRecord(env);
  const v = await backstopEvaluate(rec, { ok: false, reason: "ledger_unreachable", detail: "http_401", nodes: [], pageInfo: null, channelsQueried: 0, channelsHealthy: 0, coverageProven: false, rateBudget: null }, NOW_1240);
  check("unreachable ledger -> unknown ledger_unreachable E0", v.verdict === "unknown" && v.reason === "ledger_unreachable" && v.evidence_tier === "E0", JSON.stringify(v));
  const v2 = await backstopEvaluate(rec, { ok: false, reason: "budget_exhausted", nodes: [], pageInfo: null, channelsQueried: 0, channelsHealthy: 0, coverageProven: false, rateBudget: null }, NOW_1240);
  check("budget exhausted -> unknown budget_exhausted E0", v2.verdict === "unknown" && v2.reason === "budget_exhausted" && v2.evidence_tier === "E0", JSON.stringify(v2));
  // A throwing fetch is E0 too (reader level). Reset the module
  // cache first: section 4 cached the same channel key.
  backstopResetLedgerCache();
  const r = await bufferLedgerRead(env, { channelIds: [HAYA_CH], fetchFn: async () => { throw new Error("socket hang up"); } });
  check("throwing fetch -> ledger_unreachable", r.ok === false && r.reason === "ledger_unreachable", JSON.stringify(r));
}

// --- 8. Blind leg (§4.10 #5) ---
{
  const env = mockEnv();
  for (const leg of ["voholabs", "woopsocial", "brightbean"]) {
    const rec = await makeRecord(env, { leg, leg_post_id: "some-" + leg + "-id" });
    const v = await backstopEvaluate(rec, null, NOW_1240);
    check(`blind leg ${leg} -> unknown blind_leg E2`, v.verdict === "unknown" && v.reason === "blind_leg" && v.evidence_tier === "E2", JSON.stringify(v));
  }
  const recGraph = await makeRecord(env, { leg: "graph", leg_post_id: "122116565691529208", platform_post_id: "122116565691529208" });
  const vG = await backstopEvaluate(recGraph, null, NOW_1240);
  check("graph receipt is E2 only, never a verdict", vG.verdict === "unknown" && vG.reason === "graph_receipt_only" && vG.evidence_tier === "E2", JSON.stringify(vG));
}

// --- 9. Too-early (§4.10 #6) ---
{
  const env = mockEnv();
  const rec = await makeRecord(env, { dispatched_at: NOW_1240 - 30 * 1000, due_at: NOW_1240 + 5 * MIN });
  const v = await backstopEvaluate(rec, ledgerOk([NODE_1235]), NOW_1240);
  check("30 s after dispatch -> unknown_pending too_early", v.verdict === "unknown_pending" && v.reason === "too_early", JSON.stringify(v));
  check("T_EARLY is 2 min", BACKSTOP_T_EARLY_MS === 2 * 60 * 1000);
}

// --- 10. Synthetic unknown (Opus P2, §4.10 #8) ---
{
  const env = mockEnv();
  // The P2 story's text matches NOTHING in the ledger (no Buffer
  // update id, no fingerprint match) — that is the synthetic unknown.
  const unknownFp = await backstopFingerprint("خبر وهمي لا يطابق أي منشور في القناة");
  const rec = await makeRecord(env, { leg_post_id: null, fingerprint: unknownFp, dispatched_at: NOW_1240 - 30 * MIN, due_at: NOW_1240 - 25 * MIN });
  const v1 = await backstopEvaluate(rec, ledgerOk([NODE_1235]), NOW_1240);
  check("P2 unknown at 30 min -> unknown_pending, no re-queue", v1.verdict === "unknown_pending" && rec.requeue_count === 0, JSON.stringify(v1));
  const recOld = await makeRecord(env, { leg_post_id: null, fingerprint: unknownFp, dispatched_at: NOW_1240 - 70 * MIN, due_at: NOW_1240 - 65 * MIN });
  const v2 = await backstopEvaluate(recOld, ledgerOk([NODE_1235]), NOW_1240);
  check("P2 unknown at 70 min -> unknown_held needs_adjudication", v2.verdict === "unknown_held" && v2.reason === "needs_adjudication" && !!v2.worklist && v2.worklist.story_id === "story-1235", JSON.stringify(v2));
  check("T_ESCALATE is 60 min", BACKSTOP_T_ESCALATE_MS === 60 * 60 * 1000);
}

// --- 11. Synthetic explicit failure (Opus P3, §4.10 #9) ---
{
  const env = mockEnv();
  const at = (minAgo) => NOW_1240 - minAgo * MIN;
  const dispatchAt = NOW_1240 - 70 * MIN;
  const dueAt = dispatchAt + 5 * MIN;
  const polls2 = [{ at: dispatchAt + 30 * MIN, tier: "E1" }, { at: dispatchAt + 50 * MIN, tier: "E1" }];
  const errNode = { id: NODE_1235.id, status: "error", sentAt: null, dueAt: new Date(dueAt).toISOString(), externalLink: null, text: TEXT_1235, channelId: HAYA_CH };
  const recN2 = await makeRecord(env, { dispatched_at: dispatchAt, due_at: dueAt, polls: polls2 });
  const vN2 = await backstopEvaluate(recN2, ledgerOk([errNode]), NOW_1240);
  check("P3 Buffer error + 2 polls -> verified_not_posted (N2)", vN2.verdict === "verified_not_posted" && vN2.reason === "ledger_error_negative", JSON.stringify(vN2));
  const recAbs = await makeRecord(env, { dispatched_at: dispatchAt, due_at: dueAt, polls: polls2 });
  const vAbs = await backstopEvaluate(recAbs, ledgerOk([NODE_0735]), NOW_1240);
  check("P3 healthy ledger absence + 2 polls -> verified_not_posted", vAbs.verdict === "verified_not_posted" && vAbs.reason === "absent_from_healthy_ledger", JSON.stringify(vAbs));
  // Counter-cases: the negative must stay unreachable.
  const recOne = await makeRecord(env, { dispatched_at: dispatchAt, due_at: dueAt, polls: [] });
  const vOne = await backstopEvaluate(recOne, ledgerOk([NODE_0735]), NOW_1240);
  check("only this poll (1 total) -> NOT verified_not_posted", vOne.verdict !== "verified_not_posted", JSON.stringify(vOne));
  const recClose = await makeRecord(env, { dispatched_at: dispatchAt, due_at: dueAt, polls: [{ at: dispatchAt + 65 * MIN, tier: "E1" }] });
  const vClose = await backstopEvaluate(recClose, ledgerOk([NODE_0735]), NOW_1240);
  check("polls 5 min apart (<15) -> NOT verified_not_posted", vClose.verdict !== "verified_not_posted", JSON.stringify(vClose));
  const recMixed = await makeRecord(env, { dispatched_at: dispatchAt, due_at: dueAt, polls: polls2, legs_attempted: ["buffer", "voholabs"] });
  const vMixed = await backstopEvaluate(recMixed, ledgerOk([NODE_0735]), NOW_1240);
  check("mixed ledger-less leg attempted -> NOT verified_not_posted", vMixed.verdict !== "verified_not_posted", JSON.stringify(vMixed));
  const recRequeued = await makeRecord(env, { dispatched_at: dispatchAt, due_at: dueAt, polls: polls2, requeue_count: 1 });
  const vRequeued = await backstopEvaluate(recRequeued, ledgerOk([NODE_0735]), NOW_1240);
  check("requeue_count 1 -> NOT verified_not_posted", vRequeued.verdict !== "verified_not_posted", JSON.stringify(vRequeued));
}

// --- 12. Capability gate (§4.7): no token -> graph_feed_disabled_no_token ---
{
  const envNoTok = { FB_PAGE_ID_SPORTS: "111" }; // page id but NO token
  const r = await checkFeedForStory(envNoTok, "sports", "خبر طويل بما يكفي للفحص", {});
  check("no token -> graph_feed_disabled_no_token (not unknown_graph_error)", r.result === null && r.reason === "graph_feed_disabled_no_token" && r.pagesFetched === 0 && r.coverageProven === false, JSON.stringify({ result: r.result, reason: r.reason }));
  // A REAL graph error mid-scan still reports unknown_graph_error.
  const envTok = { FB_PAGE_ID_SPORTS: "111", FB_PAGE_TOKEN_SPORTS: "tok" };
  setFetch(async (url) => {
    if (String(url).includes("graph.facebook.com")) return jsonResp({ error: { message: "boom", code: 1 } }, { status: 500 });
    return jsonResp({}, { status: 404 });
  });
  const r2 = await checkFeedForStory(envTok, "sports", "خبر طويل بما يكفي للفحص", {});
  restoreFetch();
  check("real graph error still -> unknown_graph_error", r2.result === null && r2.reason === "unknown_graph_error", JSON.stringify({ result: r2.result, reason: r2.reason }));
}

// --- 13. STEP 1 wiring: suppression check + dispatch record in publishViaScheduler ---
{
  // (a) Suppression: a verified_posted record refuses the dispatch
  // and NO leg is ever called (zero dispatches).
  const envA = mockEnv();
  const keyA = await backstopIdempotencyKey("12345", "haya", "2026-12-04");
  await envA.KAHWA_STATE.put(`backstop:haya:2026-12-04:${keyA}`, JSON.stringify({
    version: 2, idempotency_key: keyA, story_id: "12345", page: "haya", date: "2026-12-04",
    leg: "buffer", leg_post_id: NODE_1235.id, platform_post_id: null, channel_id: HAYA_CH,
    legs_attempted: ["buffer"], dispatch_mode: "scheduled", due_at: DUE_1235, dispatched_at: T0,
    fingerprint: await backstopFingerprint(TEXT_1235), verdict: "verified_posted", evidence_tier: "E3",
    evidence_snapshot: { match_strategy: "leg_post_id", object_id: "122116565691529208", reason: "ledger_id_match", at: NOW_1240 },
    verdict_locked_at: NOW_1240, requeue_count: 0, polls: [],
  }));
  const callsA = [];
  setFetch(bufferFetch([NODE_1235], { calls: callsA }));
  const logsA = [];
  const origLog = console.log;
  console.log = (...a) => { logsA.push(a.join(" ")); };
  const resA = await publishViaScheduler(envA, "haya", "tech", TEXT_1235, "12345", undefined, { slotKey: "slot:haya:2026-12-04:3" });
  console.log = origLog;
  restoreFetch();
  check("verified_posted -> duplicate_suppressed, zero leg calls", resA.ok === false && resA.reason === "duplicate_suppressed" && callsA.length === 0, JSON.stringify({ ok: resA.ok, reason: resA.reason, calls: callsA.length }));
  check("duplicate_suppressed logged", logsA.some((l) => l.includes("duplicate_suppressed")), logsA.filter((l) => l.includes("duplicate")).join(" | "));

  // (b) Clean dispatch: Buffer succeeds, record written with
  // leg_post_id + fingerprint + attempted set.
  const envB = mockEnv();
  const callsB = [];
  setFetch(bufferFetch([NODE_1235], { calls: callsB }));
  const resB = await publishViaScheduler(envB, "haya", "tech", TEXT_1235, "12345", undefined, { slotKey: "slot:haya:2026-12-04:3" });
  restoreFetch();
  check("clean dispatch -> ok via buffer", resB.ok === true && resB.leg === "buffer" && resB.postId === "6bTESTBUFFERID00000000001", JSON.stringify(resB));
  const keyB = await backstopIdempotencyKey("12345", "haya", "2026-12-04");
  const recB = await envB.KAHWA_STATE.get(`backstop:haya:2026-12-04:${keyB}`, "json");
  check("dispatch record written (leg_post_id, fingerprint, attempted)", !!recB && recB.leg_post_id === "6bTESTBUFFERID00000000001" && recB.fingerprint === await backstopFingerprint(TEXT_1235) && Array.isArray(recB.legs_attempted) && recB.legs_attempted.includes("buffer") && recB.verdict === "unknown_pending" && recB.evidence_tier === "E2" && recB.requeue_count === 0, JSON.stringify(recB && { leg: recB.leg, leg_post_id: recB.leg_post_id, attempted: recB.legs_attempted, verdict: recB.verdict }));
  check("record carries channel + dispatch mode + due_at", !!recB && recB.channel_id === HAYA_CH && recB.dispatch_mode === "scheduled" && typeof recB.due_at === "number", JSON.stringify(recB && { channel_id: recB.channel_id, mode: recB.dispatch_mode, due_at: recB.due_at }));

  // (c) KV read failure fails CLOSED: no dispatch at all.
  const envC = mockEnv();
  envC.KAHWA_STATE = mockKV(true);
  const callsC = [];
  setFetch(bufferFetch([NODE_1235], { calls: callsC }));
  const resC = await publishViaScheduler(envC, "haya", "tech", TEXT_1235, "12345", undefined, { slotKey: "slot:haya:2026-12-04:3" });
  restoreFetch();
  check("KV read failure -> refused, zero leg calls", resC.ok === false && resC.reason === "backstop idempotency check unavailable" && callsC.length === 0, JSON.stringify({ ok: resC.ok, reason: resC.reason, calls: callsC.length }));

  // (d) checkBackstopDuplicate directly: platform id (graph receipt)
  // refuses; an unknown_pending record allows.
  const envD = mockEnv();
  const recD = await recordBackstopDispatch(envD, { page: "haya", date: "2026-12-04", storyId: "story-g", message: TEXT_1235, leg: "graph", legPostId: "122116565691529208", legsAttempted: ["graph"], channelId: null, dispatchMode: "shareNow", dueAtMs: Date.now() });
  check("graph dispatch records platform_post_id", !!recD && recD.platform_post_id === "122116565691529208" && recD.dispatch_mode === "shareNow", JSON.stringify(recD && { platform_post_id: recD.platform_post_id, mode: recD.dispatch_mode }));
  const dupD = await checkBackstopDuplicate(envD, { page: "haya", date: "2026-12-04", storyId: "story-g" });
  check("graph platform id -> duplicate", dupD.duplicate === true, JSON.stringify(dupD));
  const dupB = await checkBackstopDuplicate(envB, { page: "haya", date: "2026-12-04", storyId: "12345" });
  check("unknown_pending record -> not a duplicate", dupB.duplicate === false, JSON.stringify(dupB));
}

// --- 14. Shadow hook (§4.10 #7 no-op sweep + §4.9 log block) ---
{
  const realNow = Date.now;
  // Freeze time at 12:40 so the record (dispatched 12:30, due 12:35)
  // evaluates past T_EARLY and past its due_at. Reset the module
  // ledger cache first: section 4 cached the same channel key.
  backstopResetLedgerCache();
  Date.now = () => NOW_1240;
  try {
    // (a) Verified path: ledger match -> verdict locked, ONE Buffer
    // read, no dispatch fetch of any kind.
    const envA = mockEnv();
    const recA = await makeRecord(envA);
    const keyA = await backstopIdempotencyKey("story-1235", "haya", "2026-12-04");
    await envA.KAHWA_STATE.put(`backstop:haya:2026-12-04:${keyA}`, JSON.stringify(recA));
    const callsA = [];
    setFetch(bufferFetch([NODE_1235, NODE_0735], { calls: callsA }));
    const logsA = [];
    const origLog = console.log;
    console.log = (...a) => { logsA.push(a.join(" ")); };
    const vA = await backstopSweepEvaluate(envA, { page: "haya", date: "2026-12-04", slot: 3, state: { story_hash: "story-1235" }, nowMs: NOW_1240 });
    console.log = origLog;
    restoreFetch();
    check("hook: verified_posted + locked in KV", vA.verdict === "verified_posted", JSON.stringify(vA));
    const lockedA = await envA.KAHWA_STATE.get(`backstop:haya:2026-12-04:${keyA}`, "json");
    check("hook: record locked with evidence snapshot", !!lockedA && lockedA.verdict === "verified_posted" && !!lockedA.verdict_locked_at && lockedA.evidence_snapshot?.object_id === "122116565691529208", JSON.stringify(lockedA && { verdict: lockedA.verdict, locked: !!lockedA.verdict_locked_at }));
    check("hook: exactly one Buffer read, no dispatch fetch", callsA.length === 1 && callsA[0].url === "https://api.buffer.com" && JSON.parse(callsA[0].body).query.includes("posts("), `calls=${callsA.length}`);
    check("hook: backstop log block v2 emitted", logsA.some((l) => { try { const j = JSON.parse(l); return j.event === "backstop" && j.version === 2 && j.verdict === "verified_posted" && j.mode === "shadow"; } catch { return false; } }), logsA.filter((l) => l.includes("backstop")).join(" | ").slice(0, 400));

    // (b) No record -> not_dispatched, ZERO fetches (demand-driven).
    const envB = mockEnv();
    const callsB = [];
    setFetch(bufferFetch([NODE_1235], { calls: callsB }));
    const vB = await backstopSweepEvaluate(envB, { page: "haya", date: "2026-12-04", slot: 3, state: { story_hash: "story-never-dispatched" }, nowMs: NOW_1240 });
    restoreFetch();
    check("hook: no record -> not_dispatched, zero fetches", vB.verdict === "not_dispatched" && callsB.length === 0, JSON.stringify({ verdict: vB.verdict, calls: callsB.length }));

    // (c) Blind leg -> unknown blind_leg, ZERO fetches.
    const envC = mockEnv();
    const recC = await makeRecord(envC, { leg: "voholabs", leg_post_id: "voho-123" });
    const keyC = await backstopIdempotencyKey("story-1235", "haya", "2026-12-04");
    await envC.KAHWA_STATE.put(`backstop:haya:2026-12-04:${keyC}`, JSON.stringify(recC));
    const callsC = [];
    setFetch(bufferFetch([NODE_1235], { calls: callsC }));
    const vC = await backstopSweepEvaluate(envC, { page: "haya", date: "2026-12-04", slot: 3, state: { story_hash: "story-1235" }, nowMs: NOW_1240 });
    restoreFetch();
    check("hook: blind leg -> unknown blind_leg, zero fetches", vC.verdict === "unknown" && vC.reason === "blind_leg" && callsC.length === 0, JSON.stringify({ verdict: vC.verdict, reason: vC.reason, calls: callsC.length }));

    // (d) Enforce mode is ignored: still shadow, no re-dispatch.
    const envD = mockEnv({ KAHWA_BACKSTOP_MODE: "enforce" });
    const recD = await makeRecord(envD);
    const keyD = await backstopIdempotencyKey("story-1235", "haya", "2026-12-04");
    await envD.KAHWA_STATE.put(`backstop:haya:2026-12-04:${keyD}`, JSON.stringify(recD));
    const callsD = [];
    setFetch(bufferFetch([NODE_1235], { calls: callsD }));
    const logsD = [];
    console.log = (...a) => { logsD.push(a.join(" ")); };
    const vD = await backstopSweepEvaluate(envD, { page: "haya", date: "2026-12-04", slot: 3, state: { story_hash: "story-1235" }, nowMs: NOW_1240 });
    console.log = origLog;
    restoreFetch();
    check("hook: enforce var -> still shadow verdict, ignored logged", vD.verdict === "verified_posted" && logsD.some((l) => l.includes("backstop_mode_enforce_ignored_shadow_only")), logsD.filter((l) => l.includes("backstop_mode")).join(" | "));
  } finally {
    Date.now = realNow;
  }
}

console.log(`\n# pass ${passed}`);
console.log(`# fail ${failed}`);
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
