// test-zernio-v2-gateway-reads-2026-12-10.mjs — Zernio v2 gateway migration,
// reads + DELETE + accounts (G6, G1, G3, G5) with per-call v1 fallback.
// Mock fetch only — no test hits zernio.com. Run: node test-zernio-v2-gateway-reads-2026-12-10.mjs
// GW_SRC env var overrides the gateway file under test (default ./kahwa-bulletin-gw.js).
// Timers are fast-forwarded (sleep delays are recorded, not waited).
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.GW_SRC || "./kahwa-bulletin-gw.js";
const src = readFileSync(resolve(SRC), "utf8");
const dir = mkdtempSync(join(tmpdir(), "zernio-v2-gateway-reads-"));
const file = join(dir, "gw-under-test.mjs");
writeFileSync(file, src + "\nexport { zernioPost, zernioFind, zernioReadPost, zernioCancelPost, zernioAccountsForPtest };\n");
const { zernioPost, zernioFind, zernioReadPost, zernioCancelPost, zernioAccountsForPtest } = await import(pathToFileURL(file).href);

const realSetTimeout = globalThis.setTimeout;
let delays = [];
globalThis.setTimeout = (fn, ms, ...a) => { delays.push(ms); return realSetTimeout(fn, 0, ...a); };

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const SPORTS = "6adfe7ed36dd6c3b8548414a";
const NEWS = "6af364262fd14de716d9b2c9";
const V2 = "https://api.zernio.com/v2";
const V1 = "https://zernio.com/api/v1";

function mkKv(seed = {}) {
  const store = new Map(Object.entries(seed));
  return { store, get: async (k) => (store.has(k) ? store.get(k) : null), put: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } };
}
const ALL_ON = { ZERNIO_V2_POST: "true", ZERNIO_V2_FIND: "true", ZERNIO_V2_GET: "true", ZERNIO_V2_POLL: "true", ZERNIO_V2_DELETE: "true", ZERNIO_V2_ACCOUNTS: "true" };
function mkEnv(flags = {}) { return { ZERNIO_KEY: "zk", KV: mkKv(), ...ALL_ON, ...flags }; }
const H = { "content-type": "application/json", authorization: "Bearer zk", "user-agent": "kahwa-bulletin-gw" };
const resp = (status, body, headers = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: { get: (n) => (headers[String(n).toLowerCase()] ?? null) },
  json: async () => body,
  text: async () => JSON.stringify(body),
});
const barePost = (id, legStatus, content = "TEXT") => ({
  id, status: legStatus === "published" ? "published" : "publishing", title: "", content,
  platforms: [{ id: "leg1", platform: "facebook", accountId: SPORTS, status: legStatus, publishedAt: null, platformPostId: null, platformPostUrl: null, error: null }],
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
});
const realFetch = globalThis.fetch;
function routeFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url), m = opts.method || "GET";
    calls.push({ method: m, url: u });
    for (const [rm, sub, fn] of routes) {
      if (m === rm && u.includes(sub)) return fn(u, opts, calls);
    }
    throw new Error(`unexpected fetch ${m} ${u}`);
  };
  return calls;
}
const done = () => { globalThis.fetch = realFetch; };

try {
  // ---- G6: listAccounts cursor walk, _id->id, active/st mapping, shape unchanged ----
  {
    const env = mkEnv();
    const calls = routeFetch([
      ["GET", V2 + "/accounts", (u) => {
        if (u.includes("cursor=c1")) return resp(200, { data: [{ id: NEWS, platform: "facebook", status: "connected", platformStatus: "active", username: "Kahwa news" }], pagination: { nextCursor: null, hasMore: false } });
        return resp(200, { data: [{ id: SPORTS, platform: "facebook", status: "connected", platformStatus: "active", username: "Kahwa sports" }], pagination: { nextCursor: "c1", hasMore: true } });
      }],
    ]);
    const o = await zernioAccountsForPtest(env);
    check("G6 cursor walk returns both accounts (n:2)", o.http === 200 && o.n === 2, JSON.stringify(o));
    check("G6 /ptest output shape unchanged", Array.isArray(o.fb) && o.fb.length === 2 && o.fb[0].id === SPORTS && o.fb[1].id === NEWS, JSON.stringify(o.fb));
    check("G6 active from status==='connected'", o.fb.every((a) => a.active === true), JSON.stringify(o.fb));
    check("G6 st from platformStatus", o.fb.every((a) => a.st === "active"), JSON.stringify(o.fb));
    check("G6 second page fetched with cursor", calls.some((c) => c.url.includes("cursor=c1")), calls.map((c) => c.url).join(" | "));
    check("G6 no v1 accounts call", calls.every((c) => !c.url.startsWith(V1)), calls.map((c) => c.url).join(" | "));
    done();
  }
  // ---- G6: disconnected account maps active:false ----
  {
    const env = mkEnv();
    routeFetch([
      ["GET", V2 + "/accounts", () => resp(200, { data: [
        { id: SPORTS, platform: "facebook", status: "connected", platformStatus: "active" },
        { id: NEWS, platform: "facebook", status: "disconnected", platformStatus: "restricted" },
      ], pagination: { nextCursor: null, hasMore: false } })],
    ]);
    const o = await zernioAccountsForPtest(env);
    check("G6 disconnected maps active:false, st:restricted", o.fb[1].active === false && o.fb[1].st === "restricted", JSON.stringify(o.fb));
    done();
  }
  // ---- G6: v2 shape mismatch -> retained v1 list ----
  {
    const env = mkEnv();
    const calls = routeFetch([
      ["GET", V2 + "/accounts", () => resp(200, { accounts: [{ _id: SPORTS }] })], // v1 shape on the v2 endpoint
      ["GET", V1 + "/accounts", () => resp(200, { accounts: [
        { _id: SPORTS, platform: "facebook", isActive: true, platformStatus: "active" },
        { _id: NEWS, platform: "facebook", isActive: true, platformStatus: "active" },
      ] })],
    ]);
    const o = await zernioAccountsForPtest(env);
    check("G6 v2 shape mismatch falls back to v1", o.http === 200 && o.n === 2 && o.fb[0].id === SPORTS, JSON.stringify(o));
    check("G6 mismatch logged", env.KV.store.has("zernio_v2_shape_mismatch"), "keys=" + [...env.KV.store.keys()].join(","));
    check("G6 v1 list was called", calls.some((c) => c.url === V1 + "/accounts"), calls.map((c) => c.url).join(" | "));
    done();
  }
  // ---- G6: flags OFF -> v1 list directly, no v2 call ----
  {
    const env = mkEnv({ ZERNIO_V2_ACCOUNTS: "false" });
    const calls = routeFetch([
      ["GET", V1 + "/accounts", () => resp(200, { accounts: [{ _id: SPORTS, platform: "facebook", isActive: true, platformStatus: "active" }] })],
    ]);
    const o = await zernioAccountsForPtest(env);
    check("G6 flag OFF: v1 list, shape unchanged", o.http === 200 && o.n === 1 && o.fb[0].id === SPORTS && o.fb[0].active === true, JSON.stringify(o));
    check("G6 flag OFF: no v2 call", calls.every((c) => !c.url.startsWith(V2)));
    check("G6 flag OFF: no mismatch logged", !env.KV.store.has("zernio_v2_shape_mismatch"));
    done();
  }
  // ---- G1: listPosts cursor page-2 walk finds the burst post ----
  {
    const env = mkEnv();
    const calls = routeFetch([
      ["GET", V2 + "/posts?limit=10", (u) => {
        if (u.includes("cursor=c9")) return resp(200, { data: [barePost("p2", "failed")], pagination: { nextCursor: null, hasMore: false } });
        return resp(200, { data: [barePost("other", "published", "OTHER")], pagination: { nextCursor: "c9", hasMore: true } });
      }],
    ]);
    const r = await zernioFind(env, H, "TEXT", "burst");
    check("G1 page-2 walk finds the burst post", r.ok === false && r.pid === "p2", JSON.stringify(r));
    check("G1 terminal leg status fails (not assumed)", r.ok === false, JSON.stringify(r));
    check("G1 page 2 fetched with cursor", calls.some((c) => c.url.includes("cursor=c9")), calls.map((c) => c.url).join(" | "));
    done();
  }
  // ---- G1: no cursor -> single page, no page-2 synthesis, singlepage logged ----
  {
    const env = mkEnv();
    const calls = routeFetch([
      ["GET", V2 + "/posts?limit=10", () => resp(200, { data: [barePost("p1", "published")], pagination: { nextCursor: null, hasMore: false } })],
    ]);
    const r = await zernioFind(env, H, "TEXT", "single");
    check("G1 single page hit published", r.ok === true && r.pid === "p1" && r.published === true, JSON.stringify(r));
    check("G1 no page-2 fetch without a cursor", calls.length === 1, calls.map((c) => c.url).join(" | "));
    check("G1 zernio_find_singlepage logged", env.KV.store.has("zernio_find_singlepage"));
    check("G1 no page= param in the URL", calls.every((c) => !c.url.includes("page=")), calls.map((c) => c.url).join(" | "));
    done();
  }
  // ---- G1: v2 shape mismatch -> retained v1 list ----
  {
    const env = mkEnv();
    const calls = routeFetch([
      ["GET", V2 + "/posts?limit=10", () => resp(200, { posts: [] })], // v1 shape on the v2 endpoint
      ["GET", V1 + "/posts?limit=10", () => resp(200, { posts: [{ _id: "v1p", content: "TEXT", createdAt: new Date().toISOString(), platforms: [{ platform: "facebook", status: "published" }] }] })],
    ]);
    const r = await zernioFind(env, H, "TEXT", "fallback");
    check("G1 v2 shape mismatch falls back to v1 list", r.ok === true && r.pid === "v1p", JSON.stringify(r));
    check("G1 mismatch logged", env.KV.store.has("zernio_v2_shape_mismatch"));
    check("G1 v1 list was called", calls.some((c) => c.url === V1 + "/posts?limit=10"));
    done();
  }
  // ---- G1: both lists fail -> assumed published (never risk a duplicate) ----
  {
    const env = mkEnv();
    routeFetch([
      ["GET", V2 + "/posts?limit=10", () => resp(500, { error: { code: "internal_error", message: "boom" } })],
      ["GET", V1 + "/posts?limit=10", () => resp(500, { error: "boom" })],
    ]);
    const r = await zernioFind(env, H, "TEXT", "both-down");
    check("G1 both lists down: assumed published", r.ok === true && /assumed/.test(r.why || ""), JSON.stringify(r));
    done();
  }
  // ---- G3: getPost bare Post + 404 post_not_found + v1 fallback ----
  {
    const env = mkEnv();
    const calls = routeFetch([
      ["GET", V2 + "/posts/p1", () => resp(200, barePost("p1", "published"))],
      ["GET", V2 + "/posts/gone", () => resp(404, { error: { code: "post_not_found", type: "not_found", message: "no such post", retryable: false, requestId: "rq" } })],
      ["GET", V2 + "/posts/shape", () => resp(200, { post: { _id: "shape" } })], // wrapped shape on v2
      ["GET", V1 + "/posts/shape", () => resp(200, { post: { _id: "shape", platforms: [{ platform: "facebook", status: "published" }] } })],
    ]);
    const a = await zernioReadPost(env, H, "p1");
    check("G3 bare Post read: leg published", a.st === "published" && a.notFound === false, JSON.stringify(a));
    const b = await zernioReadPost(env, H, "gone");
    check("G3 404 post_not_found surfaced", b.notFound === true, JSON.stringify(b));
    const c = await zernioReadPost(env, H, "shape");
    check("G3 wrapped shape falls back to v1 GET", c.st === "published", JSON.stringify(c));
    check("G3 v1 GET was called for the shape fallback", calls.some((x) => x.url === V1 + "/posts/shape"));
    check("G3 mismatch logged", env.KV.store.has("zernio_v2_shape_mismatch"));
    done();
  }
  // ---- G3: flag OFF -> v1 GET directly ----
  {
    const env = mkEnv({ ZERNIO_V2_GET: "false" });
    const calls = routeFetch([
      ["GET", V1 + "/posts/p1", () => resp(200, { post: { _id: "p1", platforms: [{ platform: "facebook", status: "failed", errorMessage: "bad media" }] } })],
    ]);
    const a = await zernioReadPost(env, H, "p1");
    check("G3 flag OFF: v1 GET, leg failed + errorMessage", a.st === "failed" && a.err === "bad media", JSON.stringify(a));
    check("G3 flag OFF: no v2 call", calls.every((c) => !c.url.startsWith(V2)));
    done();
  }
  // ---- G5: deletePost 200 {deleted:true} / 404 gone / v2 500 -> v1 DELETE ----
  {
    const env = mkEnv();
    const calls = routeFetch([
      ["DELETE", V2 + "/posts/p1", () => resp(200, { id: "p1", deleted: true })],
      ["DELETE", V2 + "/posts/gone", () => resp(404, { error: { code: "post_not_found", type: "not_found", message: "gone", retryable: false, requestId: "rq" } })],
      ["DELETE", V2 + "/posts/err", () => resp(500, { error: { code: "internal_error", message: "boom" } })],
      ["DELETE", V1 + "/posts/err", () => resp(200, {})],
    ]);
    const a = await zernioCancelPost(env, H, "p1");
    check("G5 200 {deleted:true} -> deleted", a.deleted === true && a.gone === false, JSON.stringify(a));
    const b = await zernioCancelPost(env, H, "gone");
    check("G5 404 post_not_found -> deleted+gone", b.deleted === true && b.gone === true, JSON.stringify(b));
    const c = await zernioCancelPost(env, H, "err");
    check("G5 v2 500 falls back to v1 DELETE", c.deleted === true, JSON.stringify(c));
    check("G5 v1 DELETE was called for the fallback", calls.some((x) => x.url === V1 + "/posts/err"));
    done();
  }
  // ---- G5: flag OFF -> v1 DELETE directly ----
  {
    const env = mkEnv({ ZERNIO_V2_DELETE: "false" });
    const calls = routeFetch([
      ["DELETE", V1 + "/posts/p1", () => resp(204, {})],
    ]);
    const a = await zernioCancelPost(env, H, "p1");
    check("G5 flag OFF: v1 DELETE 204 -> deleted", a.deleted === true, JSON.stringify(a));
    check("G5 flag OFF: no v2 call", calls.every((c) => !c.url.startsWith(V2)));
    done();
  }
  // ---- Mixed flags: POST on v2, GET off -> job succeeded but v1 read unreadable ----
  {
    const env = mkEnv({ ZERNIO_V2_GET: "false" });
    routeFetch([
      ["POST", V2 + "/posts", () => resp(202, barePost("p1", "pending"), { location: "/v2/jobs/job_post_p1" })],
      ["GET", V2 + "/jobs/job_post_p1", () => resp(200, { id: "job_post_p1", status: "succeeded", result: { postId: "p1" } })],
      ["GET", V1 + "/posts/p1", () => resp(200, {})], // v1 cannot see the v2 post
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("Mixed flags: job succeeded + unreadable v1 read -> NOT ok, no zok", r.ok === false && !env.KV.store.has("gw:zok"), JSON.stringify(r));
    done();
  }
  // ---- Flags OFF (default): v1 create path untouched (201 published) ----
  {
    const env = { ZERNIO_KEY: "zk", KV: mkKv() };
    const calls = routeFetch([
      ["POST", V1 + "/posts", () => resp(201, { post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } })],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("Flags OFF: v1 create still works (201 published)", r.ok === true && r.pid === "z1", JSON.stringify(r));
    check("Flags OFF: no v2 call at all", calls.every((c) => !c.url.startsWith(V2)), calls.map((c) => c.url).join(" | "));
    done();
  }
} finally {
  globalThis.fetch = realFetch;
  globalThis.setTimeout = realSetTimeout;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
