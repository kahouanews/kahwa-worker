// BrightBean scheduler leg (rank 17, LAST) — tests, 2 Dec 2026.
// Covers: table placement (rank 17, last, unique ranks, existing order
// untouched), dispatch skip when BRIGHTBEAN_ENABLED is off / unconfigured,
// dispatch reach-through when enabled, callBrightBean request building +
// error mapping, bbUploadImage presigned flow (single + multi-part),
// fail-closed photo path, page scoping (Haya only).
// Run: node tests/test-brightbean-leg-2026-12-02.mjs  (from repo root)
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";
const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "bb-leg-"));
const file = join(dir, "worker-under-test.mjs");
writeFileSync(file, src + "\nexport { publishViaScheduler, callBrightBean, bbUploadImage };\n");
// NOTE: schedulerLegs is already exported by worker.js (line 14345:
// export { templateText, schedWebhooks, schedulerLegs }) — re-exporting
// it here caused "Duplicate export of 'schedulerLegs'". It is imported
// below from the module's own exports.
const { schedulerLegs, publishViaScheduler, callBrightBean, bbUploadImage } = await import(pathToFileURL(file).href);

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const BB_BASE = "https://api-platform.brightbean.xyz/api/v1";
const CH = "3f3a9813-419c-4a4b-bec1-58de07284af4";
const DUE = Date.now() + 300000;
const DUE_ISO = new Date(DUE).toISOString();
const realFetch = globalThis.fetch;
async function withFetch(stub, fn) { globalThis.fetch = stub; try { return await fn(); } finally { globalThis.fetch = realFetch; } }

// Stub fetch: handlers are [method, exact-string-or-RegExp, fn(call)].
// Any fetch with no matching handler throws — a surprise network call
// fails the test loudly instead of passing silently.
function stubFetch(handlers) {
  const calls = [];
  const stub = async (url, opts = {}) => {
    const method = (opts.method || "GET").toUpperCase();
    const call = { url: String(url), method, headers: opts.headers || {}, body: opts.body };
    calls.push(call);
    for (const [m, match, fn] of handlers) {
      if (m === method && (typeof match === "string" ? call.url === match : match.test(call.url))) return fn(call);
    }
    throw new Error("unexpected fetch: " + method + " " + url);
  };
  return { calls, stub };
}
const jsonRes = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (n) => headers[String(n).toLowerCase()] ?? null },
  json: async () => body,
});
const imgRes = (bytes, status = 200) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (n) => (String(n).toLowerCase() === "content-type" ? "image/png" : null) },
  arrayBuffer: async () => bytes.buffer,
});
const IMG = new Uint8Array(100).fill(7);

// ---- table placement -------------------------------------------------
const fullEnv = {
  BUFFER_API_KEY: "k", VOHO_API_BASE: "https://example.invalid", VOHO_API_KEY: "k",
  WOOPSOCIAL_API_KEY: "k", SHAPELESS_KEY: "k", HERMOSO_KEY: "k",
  ACTIVEPIECES_WEBHOOK_URL: "https://example.invalid/ap", MAKE_WEBHOOK_URL: "https://example.invalid/make",
  ZAPIER_WEBHOOK_URL: "https://example.invalid/zap", STATUS200_ENDPOINT: "https://example.invalid/s200",
  STATUS200_API_KEY: "k", AMPLI_ENDPOINT: "https://example.invalid/ampli", AMPLI_API_KEY: "k",
  BRIGHTBEAN_API_KEY: "k",
};
{
  const legs = schedulerLegs(fullEnv);
  const ids = legs.map((l) => l.id);
  const bb = legs.find((l) => l.id === "brightbean");
  check("brightbean is rank 17 and last in the table",
    !!bb && bb.rank === 17 && ids[ids.length - 1] === "brightbean", JSON.stringify(ids));
  check("ranks unique", new Set(legs.map((l) => l.rank)).size === legs.length,
    "ranks: " + legs.map((l) => l.rank).join(","));
  check("brightbean entry shape (test-first, kind, flag, endpoint, key)",
    bb.status === "test-first" && bb.kind === "brightbean" && bb.testFlag === "BRIGHTBEAN_ENABLED"
    && bb.endpoint === BB_BASE && bb.key === "k", JSON.stringify(bb));
  check("existing order untouched (ranks 0-16, append-only)",
    JSON.stringify(ids.slice(0, 17)) === JSON.stringify(["graph-api", "buffer", "woopsocial", "voholabs",
      "activepieces", "shapeless", "latenode", "fasthook", "albato", "hermoso", "ifttt", "make",
      "status200", "ampli", "zapier", "metricool", "manual"]), JSON.stringify(ids));
}

// ---- dispatch: flag off / unconfigured -> skip, no fetch ------------
{
  const { calls, stub } = stubFetch([]);
  const env = { BRIGHTBEAN_API_KEY: "k", BRIGHTBEAN_CHANNEL_ID: CH };
  const r = await withFetch(stub, () => publishViaScheduler(env, "haya", "news", "msg", "hash-1"));
  check("dispatch with flag off: all legs skipped, no fetch at all",
    r.ok === false && r.reason === "all scheduler legs skipped (config)" && calls.length === 0, JSON.stringify(r));
}

// ---- dispatch: flag on -> brightbean reached, posts ------------------
{
  const { calls, stub } = stubFetch([
    ["POST", BB_BASE + "/posts/", () => jsonRes(201, { post: { id: "bb-post-9", status: "scheduled" } })],
  ]);
  const env = { BRIGHTBEAN_API_KEY: "k", BRIGHTBEAN_CHANNEL_ID: CH, BRIGHTBEAN_ENABLED: "true" };
  const r = await withFetch(stub, () => publishViaScheduler(env, "haya", "news", "msg", "hash-2"));
  check("dispatch with flag on: brightbean posts after earlier legs skip",
    r.ok === true && r.postId === "bb-post-9" && r.leg === "brightbean" && calls.length === 1,
    JSON.stringify(r) + " calls=" + calls.length);
}

// ---- callBrightBean: config / page scoping ---------------------------
{
  const { calls, stub } = stubFetch([]);
  const r = await withFetch(stub, () => callBrightBean({}, "haya", "msg", DUE));
  check("no key -> not_configured, no fetch",
    r.ok === false && r.code === "not_configured" && calls.length === 0, JSON.stringify(r));
}
{
  const { calls, stub } = stubFetch([]);
  const r = await withFetch(stub, () => callBrightBean({ BRIGHTBEAN_API_KEY: "k", BRIGHTBEAN_CHANNEL_ID: CH }, "news", "msg", DUE));
  check("news page -> missing_page_binding, no fetch",
    r.ok === false && r.code === "missing_page_binding" && calls.length === 0, JSON.stringify(r));
}
{
  const { calls, stub } = stubFetch([]);
  const r = await withFetch(stub, () => callBrightBean({ BRIGHTBEAN_API_KEY: "k", BRIGHTBEAN_CHANNEL_ID: CH }, "sports", "msg", DUE));
  check("sports page -> missing_page_binding, no fetch",
    r.ok === false && r.code === "missing_page_binding" && calls.length === 0, JSON.stringify(r));
}
{
  const { calls, stub } = stubFetch([]);
  const r = await withFetch(stub, () => callBrightBean({ BRIGHTBEAN_API_KEY: "k" }, "haya", "msg", DUE));
  check("haya with no channel -> missing_page_binding, no fetch",
    r.ok === false && r.code === "missing_page_binding" && calls.length === 0, JSON.stringify(r));
}

// ---- callBrightBean: text post ---------------------------------------
const bbEnv = { BRIGHTBEAN_API_KEY: "k", BRIGHTBEAN_CHANNEL_ID: CH };
{
  const { calls, stub } = stubFetch([
    ["POST", BB_BASE + "/posts/", () => jsonRes(201, { post: { id: "bb-post-1", status: "scheduled" } })],
  ]);
  const r = await withFetch(stub, () => callBrightBean(bbEnv, "haya", "hello Haya", DUE));
  const body = JSON.parse(calls[0]?.body || "{}");
  check("text post succeeds with the id",
    r.ok === true && r.postId === "bb-post-1", JSON.stringify(r));
  check("text post request shape (Bearer, UA, accounts, caption, delivery at)",
    calls.length === 1 && calls[0].url === BB_BASE + "/posts/"
    && calls[0].headers.Authorization === "Bearer k"
    && calls[0].headers["User-Agent"] === "kahwa-worker/1.0"
    && JSON.stringify(body.accounts) === JSON.stringify([CH])
    && body.caption === "hello Haya"
    && body.delivery && body.delivery.mode === "at" && body.delivery.at === DUE_ISO
    && !("mediaAssetIds" in body), JSON.stringify(calls[0]));
}
{
  const { stub } = stubFetch([
    ["POST", BB_BASE + "/posts/", () => jsonRes(201, { post: {} })],
  ]);
  const r = await withFetch(stub, () => callBrightBean(bbEnv, "haya", "msg", DUE));
  check("201 with no post id fails closed (no_post_id)",
    r.ok === false && r.status === 200 && r.code === "no_post_id", JSON.stringify(r));
}
{
  const { stub } = stubFetch([
    ["POST", BB_BASE + "/posts/", () => jsonRes(201, {})],
  ]);
  const r = await withFetch(stub, () => callBrightBean(bbEnv, "haya", "msg", DUE));
  check("201 with empty body fails closed (no_post_id)",
    r.ok === false && r.code === "no_post_id", JSON.stringify(r));
}
{
  const { stub } = stubFetch([
    ["POST", BB_BASE + "/posts/", () => jsonRes(401, { error: "unauthorized", detail: "bad key" })],
  ]);
  const r = await withFetch(stub, () => callBrightBean(bbEnv, "haya", "msg", DUE));
  check("401 -> authFailed",
    r.ok === false && r.status === 401 && r.authFailed === true, JSON.stringify(r));
}
{
  const { stub } = stubFetch([
    ["POST", BB_BASE + "/posts/", () => jsonRes(429, { error: "rate_limited", detail: "slow down" }, { "retry-after": "120" })],
  ]);
  const t0 = Date.now();
  const r = await withFetch(stub, () => callBrightBean(bbEnv, "haya", "msg", DUE));
  check("429 -> retryAfter seconds + resetAt, not daily-exhausted",
    r.ok === false && r.status === 429 && r.retryAfter === 120 && r.dailyExhausted === false
    && Math.abs(r.resetAt - (t0 + 120000)) < 5000, JSON.stringify(r));
}
{
  const { stub } = stubFetch([
    ["POST", BB_BASE + "/posts/", () => jsonRes(402, { error: "chat_limit", detail: "paywall" })],
  ]);
  const r = await withFetch(stub, () => callBrightBean(bbEnv, "haya", "msg", DUE));
  check("402 -> paid_gate code",
    r.ok === false && r.status === 402 && r.code === "paid_gate", JSON.stringify(r));
}
{
  const { stub } = stubFetch([
    ["POST", BB_BASE + "/posts/", () => jsonRes(500, { error: "internal", detail: "boom" })],
  ]);
  const r = await withFetch(stub, () => callBrightBean(bbEnv, "haya", "msg", DUE));
  check("500 -> plain failure with status",
    r.ok === false && r.status === 500 && !r.authFailed, JSON.stringify(r));
}
{
  const { stub } = stubFetch([]);
  const r = await withFetch(async () => { throw new Error("boom"); }, () => callBrightBean(bbEnv, "haya", "msg", DUE));
  check("fetch throw -> network code",
    r.ok === false && r.code === "network", JSON.stringify(r));
}
{
  const { calls, stub } = stubFetch([]);
  const r = await withFetch(stub, () => callBrightBean(bbEnv, "haya", "msg", DUE, "http://example.invalid/x.png"));
  check("non-https media URL -> invalid_media_url, no fetch",
    r.ok === false && r.code === "invalid_media_url" && calls.length === 0, JSON.stringify(r));
}
{
  const { calls, stub } = stubFetch([]);
  const r = await withFetch(stub, () => callBrightBean(bbEnv, "haya", "msg", DUE, "https://example.invalid/" + "a".repeat(2048)));
  check("over-long media URL -> invalid_media_url, no fetch",
    r.ok === false && r.code === "invalid_media_url" && calls.length === 0, JSON.stringify(r));
}

// ---- callBrightBean: photo path --------------------------------------
{
  const { calls, stub } = stubFetch([
    ["GET", "https://example.invalid/photo.png", () => imgRes(IMG)],
    ["POST", BB_BASE + "/media/uploads", () => jsonRes(201, { mediaAssetId: "up-1", partSize: 1048576, partCount: 1, urls: [{ partNumber: 1, url: "https://presigned.invalid/p1" }] })],
    ["PUT", "https://presigned.invalid/p1", () => jsonRes(200, {}, { etag: '"etag-1"' })],
    ["POST", BB_BASE + "/media/uploads/up-1/complete", () => jsonRes(200, { id: "asset-1", mediaType: "image", processingStatus: "pending" })],
    ["POST", BB_BASE + "/posts/", () => jsonRes(201, { post: { id: "bb-post-2", status: "scheduled" } })],
  ]);
  const r = await withFetch(stub, () => callBrightBean(bbEnv, "haya", "photo post", DUE, "https://example.invalid/photo.png"));
  const put = calls.find((c) => c.method === "PUT");
  const complete = calls.find((c) => c.url.endsWith("/complete"));
  const post = calls.find((c) => c.url === BB_BASE + "/posts/");
  check("photo post succeeds end to end",
    r.ok === true && r.postId === "bb-post-2", JSON.stringify(r));
  check("photo call order is image GET, initiate, PUT, complete, post",
    JSON.stringify(calls.map((c) => c.method + " " + c.url)) === JSON.stringify([
      "GET https://example.invalid/photo.png",
      "POST " + BB_BASE + "/media/uploads",
      "PUT https://presigned.invalid/p1",
      "POST " + BB_BASE + "/media/uploads/up-1/complete",
      "POST " + BB_BASE + "/posts/",
    ]), JSON.stringify(calls.map((c) => c.method + " " + c.url)));
  check("PUT carries the image bytes, no Authorization, image content-type",
    !!put && !("Authorization" in put.headers) && put.headers["Content-Type"] === "image/png"
    && Buffer.from(put.body).equals(Buffer.from(IMG)), JSON.stringify({ h: put?.headers, len: put?.body?.byteLength }));
  check("complete carries the part etag; post carries mediaAssetIds",
    JSON.parse(complete.body).parts.length === 1
    && JSON.parse(complete.body).parts[0].partNumber === 1
    && JSON.parse(complete.body).parts[0].etag === '"etag-1"'
    && JSON.stringify(JSON.parse(post.body).mediaAssetIds) === JSON.stringify(["asset-1"]),
    JSON.stringify({ complete: complete?.body, post: post?.body }));
}
{
  const { calls, stub } = stubFetch([
    ["GET", "https://example.invalid/photo.png", () => imgRes(IMG)],
    ["POST", BB_BASE + "/media/uploads", () => jsonRes(500, { error: "internal", detail: "boom" })],
  ]);
  const r = await withFetch(stub, () => callBrightBean(bbEnv, "haya", "photo post", DUE, "https://example.invalid/photo.png"));
  check("photo upload failure fails closed (no text downgrade, no /posts/ call)",
    r.ok === false && !calls.some((c) => c.url === BB_BASE + "/posts/"), JSON.stringify(r));
}
{
  const { calls, stub } = stubFetch([
    ["GET", "https://example.invalid/photo.png", () => jsonRes(404, { error: "not_found", detail: "gone" })],
  ]);
  const r = await withFetch(stub, () => callBrightBean(bbEnv, "haya", "photo post", DUE, "https://example.invalid/photo.png"));
  check("image GET 404 fails closed before any upload call",
    r.ok === false && r.status === 404 && !calls.some((c) => c.url.includes("/media/uploads")), JSON.stringify(r));
}

// ---- bbUploadImage: multi-part + error mapping -----------------------
{
  const big = new Uint8Array(2500).fill(3);
  const { calls, stub } = stubFetch([
    ["GET", "https://example.invalid/big.png", () => imgRes(big)],
    ["POST", BB_BASE + "/media/uploads", () => jsonRes(201, { mediaAssetId: "up-2", partSize: 1000, partCount: 3, urls: [{ partNumber: 1, url: "https://presigned.invalid/m1" }] })],
    ["PUT", "https://presigned.invalid/m1", () => jsonRes(200, {}, { etag: '"e1"' })],
    ["POST", BB_BASE + "/media/uploads/up-2/parts", () => jsonRes(200, { urls: [{ partNumber: 2, url: "https://presigned.invalid/m2" }, { partNumber: 3, url: "https://presigned.invalid/m3" }] })],
    ["PUT", "https://presigned.invalid/m2", () => jsonRes(200, {}, { etag: '"e2"' })],
    ["PUT", "https://presigned.invalid/m3", () => jsonRes(200, {}, { etag: '"e3"' })],
    ["POST", BB_BASE + "/media/uploads/up-2/complete", () => jsonRes(200, { id: "asset-2", mediaType: "image" })],
  ]);
  const r = await withFetch(stub, () => bbUploadImage(BB_BASE, "k", "https://example.invalid/big.png"));
  const puts = calls.filter((c) => c.method === "PUT");
  const complete = calls.find((c) => c.url.endsWith("/complete"));
  const partsCall = calls.find((c) => c.url.endsWith("/parts"));
  check("multi-part upload succeeds with all 3 etags",
    r.ok === true && r.id === "asset-2", JSON.stringify(r));
  check("multi-part signs the missing parts (fromPart 2, count 2)",
    !!partsCall && JSON.parse(partsCall.body).fromPart === 2 && JSON.parse(partsCall.body).count === 2,
    JSON.stringify(partsCall?.body));
  check("multi-part chunks are 1000/1000/500 bytes in order",
    puts.length === 3 && puts[0].body.byteLength === 1000 && puts[1].body.byteLength === 1000
    && puts[2].body.byteLength === 500
    && Buffer.from(puts[0].body).equals(Buffer.from(big.slice(0, 1000)))
    && Buffer.from(puts[2].body).equals(Buffer.from(big.slice(2000))),
    JSON.stringify(puts.map((p) => p.body.byteLength)));
  check("complete carries all 3 parts with etags",
    JSON.stringify(JSON.parse(complete.body).parts) === JSON.stringify([
      { partNumber: 1, etag: '"e1"' }, { partNumber: 2, etag: '"e2"' }, { partNumber: 3, etag: '"e3"' },
    ]), JSON.stringify(complete?.body));
}
{
  const { stub } = stubFetch([
    ["GET", "https://example.invalid/x.png", () => imgRes(IMG)],
    ["POST", BB_BASE + "/media/uploads", () => jsonRes(401, { error: "unauthorized", detail: "bad key" })],
  ]);
  const r = await withFetch(stub, () => bbUploadImage(BB_BASE, "k", "https://example.invalid/x.png"));
  check("upload initiate 401 -> authFailed",
    r.ok === false && r.status === 401 && r.authFailed === true, JSON.stringify(r));
}
{
  const { stub } = stubFetch([
    ["GET", "https://example.invalid/x.png", () => imgRes(IMG)],
    ["POST", BB_BASE + "/media/uploads", () => jsonRes(429, { error: "rate_limited", detail: "slow" }, { "retry-after": "60" })],
  ]);
  const r = await withFetch(stub, () => bbUploadImage(BB_BASE, "k", "https://example.invalid/x.png"));
  check("upload initiate 429 -> retryAfter 60",
    r.ok === false && r.status === 429 && r.retryAfter === 60, JSON.stringify(r));
}
{
  const { stub } = stubFetch([
    ["GET", "https://example.invalid/x.png", () => imgRes(IMG)],
    ["POST", BB_BASE + "/media/uploads", () => jsonRes(201, { mediaAssetId: "up-3", partSize: 1048576, partCount: 1, urls: [{ partNumber: 1, url: "https://presigned.invalid/q1" }] })],
    ["PUT", "https://presigned.invalid/q1", () => jsonRes(200, {}, { etag: '"eq"' })],
    ["POST", BB_BASE + "/media/uploads/up-3/complete", () => jsonRes(200, { mediaType: "image" })],
  ]);
  const r = await withFetch(stub, () => bbUploadImage(BB_BASE, "k", "https://example.invalid/x.png"));
  check("complete with no id -> bad_upload_shape",
    r.ok === false && r.code === "bad_upload_shape", JSON.stringify(r));
}
{
  const { stub } = stubFetch([
    ["GET", "https://example.invalid/x.png", () => imgRes(IMG)],
    ["POST", BB_BASE + "/media/uploads", () => jsonRes(201, { mediaAssetId: "up-4", partSize: 1048576, partCount: 1, urls: [] })],
  ]);
  const r = await withFetch(stub, () => bbUploadImage(BB_BASE, "k", "https://example.invalid/x.png"));
  check("initiate with no part URLs -> bad_upload_shape",
    r.ok === false && r.code === "bad_upload_shape", JSON.stringify(r));
}
{
  const { stub } = stubFetch([
    ["GET", "https://example.invalid/x.png", () => imgRes(IMG)],
    ["POST", BB_BASE + "/media/uploads", () => jsonRes(201, { mediaAssetId: "up-5", partSize: 1048576, partCount: 1, urls: [{ partNumber: 1, url: "https://presigned.invalid/r1" }] })],
    ["PUT", "https://presigned.invalid/r1", () => jsonRes(500, { error: "internal", detail: "boom" })],
  ]);
  const r = await withFetch(stub, () => bbUploadImage(BB_BASE, "k", "https://example.invalid/x.png"));
  check("PUT part 500 -> failure with status",
    r.ok === false && r.status === 500, JSON.stringify(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
