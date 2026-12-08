// Q-065-14c (Wave 7 P7-14 follow-up): publish-call idempotency key.
// The trio-adopted spec (P7-14-comparison.md §2.8) is a deterministic
// key `{publisher}:{slot_id}:{content_hash}` on the publish call,
// natively or via a pre-send existence check. It was wired nowhere:
// the slot key was threaded to the call site (opts.slotKey) but never
// formed into the key. This fix wires it at the publishViaScheduler
// call site: pre-send existence check on the key before ANY walk
// (text or photo) + a record write after each successful walk.
// Publisher is the page; slot_id is opts.slotKey; content_hash is the
// story hash. Scope: call-site wiring ONLY — the external-leg
// (BrightBean/Voholabs/Buffer) idempotency question is a separate
// trio-brief item, untouched here.
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import worker, {
  publishIdempotencyKey, recordPublishIdempotency,
  backstopIdempotencyKey,
} from "./worker.js";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// publishViaScheduler is NOT exported from worker.js (the photo tests
// append `export { publishViaScheduler };` to temp copies — exporting
// it twice is a SyntaxError). Load it the same way here.
const { publishViaScheduler } = await (async () => {
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "q065-14c-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { publishViaScheduler };\n");
  return import(pathToFileURL(file).href);
})();

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const ORG = "6ae20e35308b90c0ffb63392";
const HAYA_CH = "6b083dab8541f09ecbb00ffe";
const TEXT = "💻 اختراق مزوّد تقنيات سجون أمريكية\n\nسرقت مجموعة حنظلة بيانات نزلاء في سجون محلية أمريكية بعد اختراق شركة «بروديجي سوليوشنز». وعرضت المجموعة تهديدات بالقنابل على الأجهزة اللوحية الخاصة بالنزلاء نتيجة لهذا الاختراق التقني.\n\n#هايا_تك";
const NODE = { id: "6b12b3e35437d3106072cff9", status: "sent", sentAt: "2026-12-04T12:35:46.000Z", dueAt: "2026-12-04T12:35:46.000Z", externalLink: "https://www.facebook.com/122114146473529208/posts/122116565691529208", text: TEXT, channelId: HAYA_CH, createdAt: "2026-12-04T12:35:46.000Z", updatedAt: "2026-12-04T12:35:46.000Z", metricsUpdatedAt: "2026-12-04T12:36:51.000Z" };
const SLOT = "slot:haya:2026-12-04:3";
const HASH = "12345";
const KEY = `pubidem:haya:${SLOT}:${HASH}`; // the spec key, verbatim

function mockKV(failGetKeys = null) {
  const store = new Map();
  return {
    store,
    async get(k, type) {
      if (failGetKeys && failGetKeys.some((p) => k.startsWith(p))) throw new Error("kv down");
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
    BUFFER_API_KEY: "fake",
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
function bufferFetch(nodes, { calls = null } = {}) {
  return async (url, opts) => {
    if (calls) calls.push({ url, body: opts?.body });
    if (url !== "https://api.buffer.com") return jsonResp({}, { status: 404 });
    const body = JSON.parse(String(opts?.body || "{}"));
    if (typeof body.query === "string" && body.query.includes("createPost")) {
      return jsonResp({ data: { createPost: { id: "6bTESTBUFFERID00000000001" } } });
    }
    if (typeof body.query === "string" && body.query.includes("posts(")) {
      return jsonResp({ data: { posts: { edges: nodes.map((node) => ({ node })), pageInfo: { hasNextPage: false, endCursor: null } } } });
    }
    return jsonResp({ errors: [{ message: "unexpected query" }] });
  };
}
async function captureLogs(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => { lines.push(a.join(" ")); };
  try { const ret = await fn(); return { ret, lines }; }
  finally { console.log = orig; }
}

// --- (1) key shape: the spec key, verbatim ---
check("key shape is {publisher}:{slot_id}:{content_hash} under pubidem:",
  publishIdempotencyKey("haya", SLOT, HASH) === KEY, publishIdempotencyKey("haya", SLOT, HASH));
check("key: missing page -> null", publishIdempotencyKey("", SLOT, HASH) === null);
check("key: missing slot -> null", publishIdempotencyKey("haya", "", HASH) === null);
check("key: missing hash -> null", publishIdempotencyKey("haya", SLOT, "") === null);
check("key: non-string parts -> null", publishIdempotencyKey("haya", SLOT, 12345) === null);

// --- (2) clean text dispatch writes the P7-14c record ---
{
  const env = mockEnv();
  const calls = [];
  setFetch(bufferFetch([NODE], { calls }));
  const res = await publishViaScheduler(env, "haya", "tech", TEXT, HASH, undefined, { slotKey: SLOT });
  restoreFetch();
  check("clean dispatch -> ok via buffer", res.ok === true && res.leg === "buffer" && res.postId === "6bTESTBUFFERID00000000001", JSON.stringify(res));
  const rec = await env.KAHWA_STATE.get(KEY, "json");
  check("P7-14c record written under the spec key", !!rec && rec.postId === "6bTESTBUFFERID00000000001" && rec.leg === "buffer" && typeof rec.at === "number", JSON.stringify(rec));
  const backstopKey = `backstop:haya:2026-12-04:${await backstopIdempotencyKey(HASH, "haya", "2026-12-04")}`;
  const backstopRec = await env.KAHWA_STATE.get(backstopKey, "json");
  check("backstop record still written alongside (unchanged)", !!backstopRec && backstopRec.leg_post_id === "6bTESTBUFFERID00000000001", JSON.stringify(backstopRec && { leg_post_id: backstopRec.leg_post_id }));
}

// --- (3) second identical dispatch reconciles, zero leg calls ---
{
  const env = mockEnv();
  await env.KAHWA_STATE.put(KEY, JSON.stringify({ postId: "6bTESTBUFFERID00000000001", leg: "buffer", at: Date.now() }));
  const calls = [];
  setFetch(bufferFetch([NODE], { calls }));
  const { ret: res, lines } = await captureLogs(() =>
    publishViaScheduler(env, "haya", "tech", TEXT, HASH, undefined, { slotKey: SLOT }));
  restoreFetch();
  check("seeded record -> reconciled ok, same post id", res.ok === true && res.reconciled === true && res.postId === "6bTESTBUFFERID00000000001" && res.leg === "buffer", JSON.stringify(res));
  check("reconcile -> zero leg calls (no second publish)", calls.length === 0, JSON.stringify({ calls: calls.length }));
  check("reconcile logs publish_idem_hit", lines.some((l) => l.includes("publish_idem_hit")), lines.filter((l) => l.includes("publish_idem")).join(" | "));
}

// --- (4) KV read failure on the P7-14c key fails CLOSED ---
{
  const env = mockEnv();
  env.KAHWA_STATE = mockKV(["pubidem:"]); // backstop read passes, pubidem read throws
  const calls = [];
  setFetch(bufferFetch([NODE], { calls }));
  const res = await publishViaScheduler(env, "haya", "tech", TEXT, HASH, undefined, { slotKey: SLOT });
  restoreFetch();
  check("pubidem KV read failure -> refused, zero leg calls", res.ok === false && res.reason === "publish idempotency check unavailable" && calls.length === 0, JSON.stringify({ ok: res.ok, reason: res.reason, calls: calls.length }));
}

// --- (5) same story, different slot -> NOT reconciled (slot_id is in the key) ---
{
  const env = mockEnv();
  await env.KAHWA_STATE.put(KEY, JSON.stringify({ postId: "6bTESTBUFFERID00000000001", leg: "buffer", at: Date.now() }));
  const calls = [];
  setFetch(bufferFetch([NODE], { calls }));
  const res = await publishViaScheduler(env, "haya", "tech", TEXT, HASH, undefined, { slotKey: "slot:haya:2026-12-04:4" });
  restoreFetch();
  check("different slot, same story -> fresh dispatch", res.ok === true && res.reconciled !== true && calls.length > 0, JSON.stringify({ ok: res.ok, reconciled: res.reconciled, calls: calls.length }));
  const rec4 = await env.KAHWA_STATE.get("pubidem:haya:slot:haya:2026-12-04:4:12345", "json");
  check("different slot -> own record written", !!rec4 && rec4.postId === "6bTESTBUFFERID00000000001", JSON.stringify(rec4));
}

// --- (6) same slot, different story -> NOT reconciled (content_hash is in the key) ---
{
  const env = mockEnv();
  await env.KAHWA_STATE.put(KEY, JSON.stringify({ postId: "6bTESTBUFFERID00000000001", leg: "buffer", at: Date.now() }));
  const calls = [];
  setFetch(bufferFetch([NODE], { calls }));
  const res = await publishViaScheduler(env, "haya", "tech", TEXT, "99999", undefined, { slotKey: SLOT });
  restoreFetch();
  check("different story, same slot -> fresh dispatch", res.ok === true && res.reconciled !== true && calls.length > 0, JSON.stringify({ ok: res.ok, reconciled: res.reconciled, calls: calls.length }));
}

// --- (7) no hash -> check skipped, dispatch proceeds, no record ---
{
  const env = mockEnv();
  const calls = [];
  setFetch(bufferFetch([NODE], { calls }));
  const res = await publishViaScheduler(env, "haya", "tech", TEXT, "", undefined, { slotKey: SLOT });
  restoreFetch();
  check("empty hash -> dispatch proceeds", res.ok === true && res.leg === "buffer", JSON.stringify(res));
  check("empty hash -> no pubidem record written", ![...env.KAHWA_STATE.store.keys()].some((k) => k.startsWith("pubidem:")), JSON.stringify([...env.KAHWA_STATE.store.keys()]));
}

// --- (8) photo path: seeded record reconciles BEFORE the photo walk ---
{
  const env = mockEnv();
  await env.KAHWA_STATE.put(KEY, JSON.stringify({ postId: "6bTESTBUFFERID00000000001", leg: "buffer", at: Date.now() }));
  const calls = [];
  setFetch(bufferFetch([NODE], { calls }));
  const res = await publishViaScheduler(env, "haya", "tech", TEXT, HASH, "https://example.com/photo.jpg", { slotKey: SLOT });
  restoreFetch();
  check("photo path, seeded record -> reconciled ok", res.ok === true && res.reconciled === true && res.postId === "6bTESTBUFFERID00000000001", JSON.stringify(res));
  check("photo path reconcile -> zero leg calls", calls.length === 0, JSON.stringify({ calls: calls.length }));
}

// --- (9) record helper: write failure is logged, never throws ---
{
  const env = mockEnv();
  env.KAHWA_STATE.put = async () => { throw new Error("kv down"); };
  const { lines } = await captureLogs(() => recordPublishIdempotency(env, "haya", KEY, "6bX", "buffer"));
  check("record write failure -> logged publish_idem_write_fail, no throw", lines.some((l) => l.includes("publish_idem_write_fail")), lines.filter((l) => l.includes("publish_idem")).join(" | "));
  const env2 = mockEnv();
  await recordPublishIdempotency(env2, "haya", KEY, "6bX", "buffer");
  const rec = await env2.KAHWA_STATE.get(KEY, "json");
  check("record helper writes {postId, leg, at}", !!rec && rec.postId === "6bX" && rec.leg === "buffer" && typeof rec.at === "number", JSON.stringify(rec));
  check("record helper: no KV -> no-op", (await recordPublishIdempotency({ }, "haya", KEY, "6bX", "buffer")) === undefined);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
