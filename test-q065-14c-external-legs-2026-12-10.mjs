// Q-065-14c (b) — publish-call idempotency key on the EXTERNAL legs.
// Implements the unified design (Q-065-14c-UNIFIED-DESIGN.md, trio 3/3
// for (b), live-adjudicated in Q-065-14c-COMPARISON.md):
//   Status200: "Idempotency-Key": storyHash -> the walk-threaded
//     deterministic key pubidem:{page}:{slotId}:{storyHash}.
//   Hermoso: crypto.randomUUID() -> deterministic keys; post create
//     carries the bare canonical key, media upload carries
//     {key}:media:{sha256(mediaUrl)} (two operations, two namespaces).
//   The other eight legs (Graph, Buffer, Voholabs, BrightBean,
//     WoopSocial, Shapeless, Ampli, Webhook) send NO key — no native
//     idempotency support is documented for any of them (comparison
//     §3.3–§3.6); an ignored header would mask the real guard (the
//     14c-a pre-send check + backstop + sweep). Their requests are
//     asserted byte-identical to the pre-change baseline (golden).
//   Empty storyHash: NO key on any leg, no random/timestamp fill;
//     the leg emits publish_idempotency_unavailable (reason
//     empty_story_hash) and the case is counted.
//   Crash window stays OPEN on all ten legs (comparison §5) — the
//     durable close is Q-062's intent record, not this PR. The
//     crash-window test below is the honest negative.
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import worker, {
  publishIdempotencyKey, backstopIdempotencyKey,
} from "./worker.js";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// The leg functions are NOT exported from worker.js (same convention
// as publishViaScheduler — the 14c-a test appends the export to a
// temp copy). Load them the same way here.
const {
  publishViaScheduler, callStatus200, callHermoso, callBuffer,
  callVoholabs, callBrightBean, callWoopSocial, callShapeless,
  callAmpli, callSchedulerWebhook, postToFacebook,
} = await (async () => {
  const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
  const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), "q065-14c-legs-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src + "\nexport { publishViaScheduler, callStatus200, callHermoso, callBuffer, callVoholabs, callBrightBean, callWoopSocial, callShapeless, callAmpli, callSchedulerWebhook, postToFacebook };\n");
  return import(pathToFileURL(file).href);
})();

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const noIdemHeader = (headers) => !Object.keys(headers || {}).some((k) => k.toLowerCase().includes("idem"));

const ORG = "6ae20e35308b90c0ffb63392";
const HAYA_CH = "6b083dab8541f09ecbb00ffe";
const TEXT = "Q-065-14c external legs probe post";
const HASH = "abc123hash";
const SLOT = "slot:news:2026-12-10:3";
const KEY = `pubidem:news:${SLOT}:${HASH}`;
const DUE = Date.parse("2026-12-10T10:05:00.000Z");
const MEDIA = "https://example.com/photo.jpg";
const MEDIA_SHA = createHash("sha256").update(MEDIA).digest("hex");
const TODAY = new Date().toISOString().slice(0, 10);

function mockKV(failPutPrefixes = null) {
  const store = new Map();
  return {
    store,
    async get(k, type) {
      const v = store.get(k);
      if (v === undefined) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) {
      if (failPutPrefixes && failPutPrefixes.some((p) => String(k).startsWith(p))) throw new Error("kv put down for " + k);
      store.set(k, String(v));
    },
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
// Status200-only dispatch env: Buffer (rank 1) is unconfigured so the
// walk reaches Status200 (rank 12). mockEnv's default Buffer creds
// would otherwise win every dispatch before Status200 is tried.
function s200Env(extra = {}) {
  return mockEnv({
    STATUS200_ENDPOINT: "https://s200.example/api/v2/posts",
    STATUS200_API_KEY: "k",
    BUFFER_API_KEY: undefined,
    BUFFER_CHANNEL_ID_NEWS: undefined,
    BUFFER_CHANNEL_ID_SPORTS: undefined,
    BUFFER_CHANNEL_ID_HAYA: undefined,
    ...extra,
  });
}
function jsonResp(body, { status = 200, headers = {} } = {}) {
  const lower = {};
  for (const [k, v] of Object.entries(headers)) lower[k.toLowerCase()] = v;
  return { ok: status >= 200 && status < 300, status, json: async () => body, headers: { get: (n) => lower[String(n).toLowerCase()] ?? null }, arrayBuffer: async () => new TextEncoder().encode(JSON.stringify(body)).buffer };
}
// Recording router stub: every leg hits a distinct URL, so one stub
// serves all direct-leg and dispatch tests. `calls` records the
// exact outgoing request (url, method, headers, body) for the
// golden-file assertions; `signal` is excluded (non-deterministic).
function routerStub(calls) {
  return async (url, opts = {}) => {
    const u = String(url);
    calls.push({ url: u, method: opts.method || "GET", headers: opts.headers || {}, body: opts.body === undefined ? undefined : String(opts.body) });
    if (u === "https://s200.example/api/v2/posts") return jsonResp({ data: { id: "s200-post-1" } });
    if (u.startsWith("https://app.hermoso.ai/v1/media?url=")) return jsonResp({ url: "https://hosted.example/m.jpg" });
    if (u === "https://app.hermoso.ai/v1/posts") return jsonResp({ id: "herm-post-1" });
    if (u === "https://api.buffer.com") {
      const body = JSON.parse(String(opts.body || "{}"));
      if (typeof body.query === "string" && body.query.includes("createPost")) return jsonResp({ data: { createPost: { id: "buf-1" } } });
      if (typeof body.query === "string" && body.query.includes("posts(")) return jsonResp({ data: { posts: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } } });
      return jsonResp({ errors: [{ message: "unexpected query" }] });
    }
    if (u === "https://voho.example/posts") return jsonResp([{ postId: "voho-1" }], { status: 201 });
    if (u === "https://api-platform.brightbean.xyz/api/v1/posts/") return jsonResp({ post: { id: "bb-1", status: "scheduled" } }, { status: 201 });
    if (u === "https://api.woopsocial.com/v1/posts") return jsonResp({ id: "woop-1" });
    if (u === "https://shapelessai.com/api/posts") return jsonResp({ id: "shape-1" });
    if (u === "https://ampli.example/api/v1/posts") return jsonResp({ id: "ampli-1" });
    if (u === "https://hook.example/flow") return jsonResp({});
    if (u.startsWith("https://graph.facebook.com/")) return jsonResp({ id: "graph-1" });
    return jsonResp({}, { status: 404 });
  };
}
const realFetch = globalThis.fetch;
function setFetch(fn) { globalThis.fetch = fn; }
function restoreFetch() { globalThis.fetch = realFetch; }
async function captureLogs(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => { lines.push(a.join(" ")); };
  try { const ret = await fn(); return { ret, lines }; }
  finally { console.log = orig; }
}

// --- §8.1 per-leg header capture: the two changed legs ---
{
  const env = mockEnv({ STATUS200_ENDPOINT: "https://s200.example/api/v2/posts", STATUS200_API_KEY: "k" });
  const calls = [];
  setFetch(routerStub(calls));
  const r = await callStatus200(env, "news", TEXT, HASH, DUE, KEY, SLOT);
  restoreFetch();
  check("s200 header is the full deterministic key", r.ok === true && calls.length === 1 && calls[0].headers["Idempotency-Key"] === KEY, JSON.stringify({ r, h: calls[0]?.headers }));
  check("s200 other headers unchanged (Content-Type + Bearer only)", eq(calls[0].headers, { "Content-Type": "application/json", Authorization: "Bearer k", "Idempotency-Key": KEY }), JSON.stringify(calls[0].headers));
  check("s200 body unchanged (scheduledFor = dueAt)", eq(JSON.parse(calls[0].body), { post: { accountId: "@salsalo", platform: "facebook", content: { text: TEXT }, scheduledFor: new Date(DUE).toISOString() } }), calls[0].body);
}
{
  // Determinism: a retry of the same attempt re-sends the identical
  // key — this is the regression that kills randomUUID (design §4).
  const env = mockEnv({ STATUS200_ENDPOINT: "https://s200.example/api/v2/posts", STATUS200_API_KEY: "k" });
  const calls = [];
  setFetch(routerStub(calls));
  await callStatus200(env, "news", TEXT, HASH, DUE, KEY, SLOT);
  await callStatus200(env, "news", TEXT, HASH, DUE, KEY, SLOT);
  restoreFetch();
  check("s200 retry carries a byte-identical key", calls.length === 2 && calls[0].headers["Idempotency-Key"] === calls[1].headers["Idempotency-Key"] && calls[0].headers["Idempotency-Key"] === KEY, JSON.stringify(calls.map((c) => c.headers["Idempotency-Key"])));
}
{
  const env = mockEnv({ HERMOSO_KEY: "hk" });
  const calls = [];
  setFetch(routerStub(calls));
  const r = await callHermoso(env, "news", TEXT, DUE, MEDIA, KEY, SLOT);
  restoreFetch();
  const mediaCall = calls.find((c) => c.url.startsWith("https://app.hermoso.ai/v1/media"));
  const postCall = calls.find((c) => c.url === "https://app.hermoso.ai/v1/posts");
  check("hermoso dispatch ok (media + post)", r.ok === true && r.postId === "herm-post-1" && !!mediaCall && !!postCall, JSON.stringify({ r, n: calls.length }));
  check("hermoso media header is {key}:media:{sha256(mediaUrl)}", !!mediaCall && mediaCall.headers["idempotency-key"] === `${KEY}:media:${MEDIA_SHA}`, JSON.stringify(mediaCall?.headers));
  check("hermoso post header is the bare canonical key", !!postCall && postCall.headers["idempotency-key"] === KEY, JSON.stringify(postCall?.headers));
  check("hermoso media/post keys differ (two namespaces)", !!mediaCall && !!postCall && mediaCall.headers["idempotency-key"] !== postCall.headers["idempotency-key"], "");
}
{
  const env = mockEnv({ HERMOSO_KEY: "hk" });
  const calls = [];
  setFetch(routerStub(calls));
  await callHermoso(env, "news", TEXT, DUE, MEDIA, KEY, SLOT);
  await callHermoso(env, "news", TEXT, DUE, MEDIA, KEY, SLOT);
  restoreFetch();
  const mediaKeys = calls.filter((c) => c.url.startsWith("https://app.hermoso.ai/v1/media")).map((c) => c.headers["idempotency-key"]);
  const postKeys = calls.filter((c) => c.url === "https://app.hermoso.ai/v1/posts").map((c) => c.headers["idempotency-key"]);
  check("hermoso retry carries byte-identical keys on both sites", mediaKeys.length === 2 && mediaKeys[0] === mediaKeys[1] && postKeys.length === 2 && postKeys[0] === postKeys[1] && postKeys[0] === KEY, JSON.stringify({ mediaKeys, postKeys }));
}
{
  // Text-only Hermoso (no media): only the post site fires, with the
  // bare key; no media fetch happens at all.
  const env = mockEnv({ HERMOSO_KEY: "hk" });
  const calls = [];
  setFetch(routerStub(calls));
  const r = await callHermoso(env, "news", TEXT, DUE, undefined, KEY, SLOT);
  restoreFetch();
  const postCall = calls.find((c) => c.url === "https://app.hermoso.ai/v1/posts");
  check("hermoso text-only: post header is the bare key, no media call", r.ok === true && calls.length === 1 && !!postCall && postCall.headers["idempotency-key"] === KEY, JSON.stringify({ r, n: calls.length, h: postCall?.headers }));
}

// --- §8.1 golden: the eight unchanged legs, byte-identical to baseline ---
{
  const env = mockEnv();
  const calls = [];
  setFetch(routerStub(calls));
  const r = await callBuffer(env, "haya", TEXT, DUE);
  restoreFetch();
  const c = calls[0];
  check("buffer golden: exact request, no idempotency header/field", r.ok === true && r.postId === "buf-1" && calls.length === 1
    && c.url === "https://api.buffer.com" && c.method === "POST"
    && eq(c.headers, { "Content-Type": "application/json", Authorization: "Bearer fake" })
    && eq(JSON.parse(c.body), { query: "mutation($input: CreatePostInput!) { createPost(input: $input) { id } }", variables: { input: { channelId: HAYA_CH, text: TEXT, dueAt: new Date(DUE).toISOString(), schedulingType: "scheduled" } } }), JSON.stringify({ r, c }));
}
{
  const env = mockEnv({ VOHO_API_BASE: "https://voho.example", VOHO_API_KEY: "vk", VOHO_CHANNEL_ID_NEWS: "voho-ch-1" });
  const calls = [];
  setFetch(routerStub(calls));
  const r = await callVoholabs(env, "news", TEXT, DUE);
  restoreFetch();
  const c = calls[0];
  check("voholabs golden: exact request, no idempotency header/field", r.ok === true && r.postId === "voho-1" && calls.length === 1
    && c.url === "https://voho.example/posts" && c.method === "POST"
    && eq(c.headers, { "Content-Type": "application/json", Authorization: "vk" })
    && eq(JSON.parse(c.body), { type: "schedule", date: new Date(DUE).toISOString(), shortLink: false, tags: [], posts: [{ integration: { id: "voho-ch-1" }, settings: { post_type: "post", url: "", title: "", text_format_preset_id: "" }, value: [{ content: `<p dir="auto">${TEXT}</p>`, image: [] }] }] }), JSON.stringify({ r, c }));
}
{
  const env = mockEnv({ BRIGHTBEAN_API_KEY: "bk", BRIGHTBEAN_CHANNEL_ID: "bb-ch-1" });
  const calls = [];
  setFetch(routerStub(calls));
  const r = await callBrightBean(env, "haya", TEXT, DUE);
  restoreFetch();
  const c = calls[0];
  check("brightbean golden: exact request, no idempotency header/field", r.ok === true && r.postId === "bb-1" && calls.length === 1
    && c.url === "https://api-platform.brightbean.xyz/api/v1/posts/" && c.method === "POST"
    && eq(c.headers, { "Content-Type": "application/json", Authorization: "Bearer bk", "User-Agent": "kahwa-worker/1.0" })
    && eq(JSON.parse(c.body), { accounts: ["bb-ch-1"], caption: TEXT, delivery: { mode: "at", at: new Date(DUE).toISOString() } }), JSON.stringify({ r, c }));
}
{
  const env = mockEnv({ WOOPSOCIAL_API_KEY: "wk", WOOPSOCIAL_ACCOUNT_ID_SPORTS: "193159089465851904" });
  const calls = [];
  setFetch(routerStub(calls));
  const r = await callWoopSocial(env, "sports", TEXT, DUE);
  restoreFetch();
  const c = calls[0];
  check("woopsocial golden: exact request, no idempotency header/field", r.ok === true && r.postId === "woop-1" && calls.length === 1
    && c.url === "https://api.woopsocial.com/v1/posts" && c.method === "POST"
    && eq(c.headers, { "Content-Type": "application/json", Authorization: "Bearer wk" })
    && eq(JSON.parse(c.body), { content: [{ text: TEXT }], schedule: { type: "SCHEDULE_FOR_LATER", scheduledFor: new Date(DUE).toISOString() }, socialAccounts: [{ platform: "FACEBOOK", socialAccountId: "193159089465851904", postType: "TEXT_ONLY" }] }), JSON.stringify({ r, c }));
}
{
  const env = mockEnv({ SHAPELESS_KEY: "sk" });
  const calls = [];
  setFetch(routerStub(calls));
  const r = await callShapeless(env, "news", TEXT, DUE);
  restoreFetch();
  const c = calls[0];
  check("shapeless golden: exact request, no idempotency header/field", r.ok === true && r.postId === "shape-1" && calls.length === 1
    && c.url === "https://shapelessai.com/api/posts" && c.method === "POST"
    && eq(c.headers, { authorization: "Bearer sk", "user-agent": "kahwa-worker", "content-type": "application/json" })
    && eq(JSON.parse(c.body), { connectionId: "c27c9864-3383-4e89-8ee1-0d964eb0660f", postText: TEXT }), JSON.stringify({ r, c }));
}
{
  const env = mockEnv({ AMPLI_ENDPOINT: "https://ampli.example/api/v1/posts", AMPLI_API_KEY: "ak" });
  const calls = [];
  setFetch(routerStub(calls));
  const r = await callAmpli(env, "news", TEXT, HASH, DUE);
  restoreFetch();
  const c = calls[0];
  check("ampli golden: exact request, no idempotency header/field", r.ok === true && r.postId === "ampli-1" && calls.length === 1
    && c.url === "https://ampli.example/api/v1/posts" && c.method === "POST"
    && eq(c.headers, { "Content-Type": "application/json", Authorization: "Bearer ak" })
    && eq(JSON.parse(c.body), { socialAccountIds: ["1986"], caption: TEXT, publishNow: true, timezone: "Africa/Algiers" }), JSON.stringify({ r, c }));
}
{
  const env = mockEnv();
  const calls = [];
  setFetch(routerStub(calls));
  const r = await callSchedulerWebhook(env, "https://hook.example/flow", "news", "news", TEXT, HASH, "legacy");
  restoreFetch();
  const c = calls[0];
  check("webhook golden: legacy payload + Content-Type only, byte-identical", r.ok === true && calls.length === 1
    && c.url === "https://hook.example/flow" && c.method === "POST"
    && eq(c.headers, { "Content-Type": "application/json" })
    && c.body === JSON.stringify({ page: "news", message: TEXT, story_hash: HASH }), JSON.stringify({ r, c }));
}
{
  // Graph direct: form-encoded /feed POST, no idempotency mechanism
  // (comparison §3.4). Golden on url/method/headers/params.
  const env = mockEnv({ FB_PAGE_ID_NEWS: "1421674611030655", FB_PAGE_TOKEN_NEWS: "tok-news" });
  const calls = [];
  setFetch(routerStub(calls));
  const r = await postToFacebook(env, "news", TEXT);
  restoreFetch();
  const c = calls[0];
  const params = new URLSearchParams(c?.body || "");
  check("graph golden: exact form-encoded request, no idempotency header", r.ok === true && r.postId === "graph-1" && calls.length === 1
    && c.url === "https://graph.facebook.com/v26.0/1421674611030655/feed" && c.method === "POST"
    && eq(c.headers, { "Content-Type": "application/x-www-form-urlencoded" })
    && params.get("message") === TEXT && params.get("access_token") === "tok-news", JSON.stringify({ r, c }));
}

// --- §8.2 retry: acceptance then re-run reconciles on the pubidem record ---
{
  const env = s200Env();
  const calls = [];
  setFetch(routerStub(calls));
  const r1 = await publishViaScheduler(env, "news", "news", TEXT, HASH, undefined, { slotKey: SLOT });
  const rec = await env.KAHWA_STATE.get(KEY, "json");
  check("retry s200 dispatch #1 ok + pubidem record written", r1.ok === true && r1.leg === "status200" && !!rec && rec.postId === "s200-post-1" && rec.leg === "status200", JSON.stringify({ r1, rec }));
  const n1 = calls.length;
  const r2 = await publishViaScheduler(env, "news", "news", TEXT, HASH, undefined, { slotKey: SLOT });
  restoreFetch();
  check("retry s200 dispatch #2 reconciles, zero second publish", r2.ok === true && r2.reconciled === true && r2.postId === "s200-post-1" && calls.length === n1, JSON.stringify({ r2, calls: calls.length - n1 }));
}
{
  const env = mockEnv({ HERMOSO_KEY: "hk", HERMOSO_TEST_ENABLED: "true" });
  const calls = [];
  setFetch(routerStub(calls));
  const r1 = await publishViaScheduler(env, "news", "news", TEXT, HASH, MEDIA, { slotKey: SLOT });
  const rec = await env.KAHWA_STATE.get(KEY, "json");
  check("retry hermoso photo dispatch #1 ok + pubidem record written", r1.ok === true && r1.leg === "hermoso" && !!rec && rec.postId === "herm-post-1" && rec.leg === "hermoso", JSON.stringify({ r1, rec }));
  const n1 = calls.length;
  const r2 = await publishViaScheduler(env, "news", "news", TEXT, HASH, MEDIA, { slotKey: SLOT });
  restoreFetch();
  check("retry hermoso photo dispatch #2 reconciles, zero second publish", r2.ok === true && r2.reconciled === true && r2.postId === "herm-post-1" && calls.length === n1, JSON.stringify({ r2, calls: calls.length - n1 }));
}

// --- §8.3 crash window: the honest negative (comparison §5) ---
// Leg succeeds, NO pubidem record and NO backstop record is written
// (KV put fails for those prefixes — the crash), the next invocation
// re-walks: the pre-send check does NOT fire, the hole is real and
// NOT closed by the external-leg key. The durable close is Q-062's
// intent record (sweep-side), not this PR.
{
  const env = s200Env();
  env.KAHWA_STATE = mockKV(["pubidem:", "backstop:"]);
  const calls = [];
  setFetch(routerStub(calls));
  const r1 = await publishViaScheduler(env, "news", "news", TEXT, HASH, undefined, { slotKey: SLOT });
  const rec1 = await env.KAHWA_STATE.get(KEY, "json");
  const backstopKey = `backstop:news:2026-12-10:${await backstopIdempotencyKey(HASH, "news", "2026-12-10")}`;
  const bs1 = await env.KAHWA_STATE.get(backstopKey, "json");
  check("crash dispatch #1 ok via status200, no pubidem/backstop record", r1.ok === true && r1.leg === "status200" && rec1 === null && bs1 === null, JSON.stringify({ r1, rec1, bs1 }));
  const s200calls1 = calls.filter((c) => c.url === "https://s200.example/api/v2/posts").length;
  const r2 = await publishViaScheduler(env, "news", "news", TEXT, HASH, undefined, { slotKey: SLOT });
  restoreFetch();
  const s200calls2 = calls.filter((c) => c.url === "https://s200.example/api/v2/posts").length;
  check("crash dispatch #2 re-walks (pre-send check does not fire)", r2.ok === true && r2.leg === "status200" && r2.reconciled !== true && s200calls2 === s200calls1 + 1, JSON.stringify({ r2, s200calls1, s200calls2 }));
  check("crash dispatch #2 outcome equals a fresh dispatch (hole, not closed)", r2.ok === true && r2.postId === "s200-post-1", JSON.stringify(r2));
}

// --- §8.4 seam: the walk hands the leg the composed value, verbatim ---
for (const slotId of [SLOT, "burst:news:2026-12-10:3", "brk:news:2026-12-10:2"]) {
  const key = `pubidem:news:${slotId}:${HASH}`;
  const env = s200Env();
  const calls = [];
  setFetch(routerStub(calls));
  const r = await publishViaScheduler(env, "news", "news", TEXT, HASH, undefined, { slotKey: slotId });
  restoreFetch();
  const s200 = calls.find((c) => c.url === "https://s200.example/api/v2/posts");
  const rec = await env.KAHWA_STATE.get(key, "json");
  check(`seam ${slotId}: walk header == composed key == record key`, r.ok === true && !!s200 && s200.headers["Idempotency-Key"] === key && !!rec && rec.postId === "s200-post-1", JSON.stringify({ r, h: s200?.headers["Idempotency-Key"], key }));
}
{
  const env = mockEnv({ HERMOSO_KEY: "hk", HERMOSO_TEST_ENABLED: "true" });
  const calls = [];
  setFetch(routerStub(calls));
  const r = await publishViaScheduler(env, "news", "news", TEXT, HASH, MEDIA, { slotKey: SLOT });
  restoreFetch();
  const mediaCall = calls.find((c) => c.url.startsWith("https://app.hermoso.ai/v1/media"));
  const postCall = calls.find((c) => c.url === "https://app.hermoso.ai/v1/posts");
  check("seam hermoso photo: media + post headers are the composed key forms", r.ok === true && !!mediaCall && mediaCall.headers["idempotency-key"] === `${KEY}:media:${MEDIA_SHA}` && !!postCall && postCall.headers["idempotency-key"] === KEY, JSON.stringify({ r, m: mediaCall?.headers, p: postCall?.headers }));
}

// --- §8.5 fail-open / empty hash: no key, diagnostic + count, walk on ---
{
  const env = s200Env();
  const calls = [];
  setFetch(routerStub(calls));
  const { ret: r, lines } = await captureLogs(() =>
    publishViaScheduler(env, "news", "news", TEXT, "", undefined, { slotKey: SLOT }));
  restoreFetch();
  const s200 = calls.find((c) => c.url === "https://s200.example/api/v2/posts");
  const diag = lines.find((l) => l.includes("publish_idempotency_unavailable"));
  const count = await env.KAHWA_STATE.get(`kahwa:publish-idem-unavailable:${TODAY}`);
  const anyPubidem = [...env.KAHWA_STATE.store.keys()].some((k) => k.startsWith("pubidem:"));
  check("empty hash s200: no Idempotency-Key header, dispatch proceeds", r.ok === true && r.leg === "status200" && !!s200 && !("Idempotency-Key" in s200.headers), JSON.stringify({ r, h: s200?.headers }));
  check("empty hash s200: diagnostic emitted (leg + reason + slot)", !!diag && diag.includes('"leg":"status200"') && diag.includes('"reason":"empty_story_hash"') && diag.includes(SLOT), diag || "");
  check("empty hash s200: case counted, no pubidem record", count === "1" && anyPubidem === false, JSON.stringify({ count, anyPubidem }));
}
{
  const env = mockEnv({ HERMOSO_KEY: "hk", HERMOSO_TEST_ENABLED: "true" });
  const calls = [];
  setFetch(routerStub(calls));
  const { ret: r, lines } = await captureLogs(() =>
    publishViaScheduler(env, "news", "news", TEXT, "", MEDIA, { slotKey: SLOT }));
  restoreFetch();
  const diags = lines.filter((l) => l.includes("publish_idempotency_unavailable"));
  const count = await env.KAHWA_STATE.get(`kahwa:publish-idem-unavailable:${TODAY}`);
  const noKey = calls.every((c) => noIdemHeader(c.headers));
  check("empty hash hermoso: no idempotency-key on either site, dispatch proceeds", r.ok === true && r.leg === "hermoso" && noKey, JSON.stringify({ r, calls: calls.map((c) => c.headers) }));
  check("empty hash hermoso: diagnostic emitted once (leg hermoso)", diags.length === 1 && diags[0].includes('"leg":"hermoso"') && diags[0].includes('"reason":"empty_story_hash"'), JSON.stringify(diags));
  check("empty hash hermoso: case counted once", count === "1", JSON.stringify({ count }));
}

// --- §8.6 slot variants: the key changes with slot/story/page, verbatim ---
{
  const env = mockEnv({ STATUS200_ENDPOINT: "https://s200.example/api/v2/posts", STATUS200_API_KEY: "k" });
  const calls = [];
  setFetch(routerStub(calls));
  const r1 = await callStatus200(env, "news", TEXT, HASH, DUE, KEY, SLOT);
  const r2 = await callStatus200(env, "news", TEXT, "different-hash", DUE, `pubidem:news:${SLOT}:different-hash`, SLOT);
  const r3 = await callStatus200(env, "news", TEXT, HASH, DUE, `pubidem:news:slot:news:2026-12-10:4:${HASH}`, "slot:news:2026-12-10:4");
  const r4 = await callStatus200(env, "sports", TEXT, HASH, DUE, `pubidem:sports:${SLOT}:${HASH}`, SLOT);
  restoreFetch();
  const keys = calls.map((c) => c.headers["Idempotency-Key"]);
  check("slot variants: different story -> different key", r1.ok && r2.ok && keys[0] !== keys[1], JSON.stringify(keys));
  check("slot variants: different slot -> different key", r3.ok && keys[0] !== keys[2], JSON.stringify(keys));
  check("slot variants: different page -> different key", r4.ok && keys[0] !== keys[3], JSON.stringify(keys));
  check("slot variants: full slot key preserved verbatim", keys[0] === KEY && keys[0].includes("slot:news:2026-12-10:3"), JSON.stringify(keys));
}

// --- §8.7 false-suppression guard: the hole is documented, not hidden ---
{
  // The leg itself has no dedupe: two identical Buffer calls post twice.
  const env = mockEnv();
  const calls = [];
  setFetch(routerStub(calls));
  const r1 = await callBuffer(env, "haya", TEXT, DUE);
  const r2 = await callBuffer(env, "haya", TEXT, DUE);
  restoreFetch();
  const creates = calls.filter((c) => { try { return JSON.parse(c.body).query.includes("createPost"); } catch { return false; } }).length;
  check("false-suppression: Buffer posts twice on retry-after-acceptance", r1.ok === true && r2.ok === true && creates === 2, JSON.stringify({ r1, r2, creates }));
}
{
  // ...and the backstop record is what suppresses the next cycle:
  // seed a verified backstop record (no pubidem record) and the
  // dispatch is refused duplicate_suppressed with zero leg calls.
  const env = mockEnv();
  const keyHex = await backstopIdempotencyKey(HASH, "haya", "2026-12-04");
  await env.KAHWA_STATE.put(`backstop:haya:2026-12-04:${keyHex}`, JSON.stringify({ verdict: "verified_posted", platform_post_id: "fb-1", leg_post_id: "buf-1", leg: "buffer", at: Date.now() }));
  const calls = [];
  setFetch(routerStub(calls));
  const r = await publishViaScheduler(env, "haya", "tech", TEXT, HASH, undefined, { slotKey: "slot:haya:2026-12-04:3" });
  restoreFetch();
  check("false-suppression: seeded backstop record suppresses, zero leg calls", r.ok === false && r.reason === "duplicate_suppressed" && calls.length === 0, JSON.stringify({ r, calls: calls.length }));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
