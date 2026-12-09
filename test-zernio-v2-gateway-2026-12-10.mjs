// test-zernio-v2-gateway-2026-12-10.mjs — Zernio v2 gateway migration, §14.1
// Proof 1 (202 handling) + Proof 2 (idempotency + 409 split), gateway scope.
// Mock fetch only — no test hits zernio.com. Run: node test-zernio-v2-gateway-2026-12-10.mjs
// GW_SRC env var overrides the gateway file under test (default ./kahwa-bulletin-gw.js).
// Timers are fast-forwarded (sleep delays are recorded and asserted, not waited).
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.GW_SRC || "./kahwa-bulletin-gw.js";
const src = readFileSync(resolve(SRC), "utf8");
const dir = mkdtempSync(join(tmpdir(), "zernio-v2-gateway-"));
const file = join(dir, "gw-under-test.mjs");
writeFileSync(file, src + "\nexport { zernioPost, zernioFind };\n");
const { zernioPost } = await import(pathToFileURL(file).href);

// Fast-forward timers: record every requested delay, fire immediately.
const realSetTimeout = globalThis.setTimeout;
let delays = [];
globalThis.setTimeout = (fn, ms, ...a) => { delays.push(ms); return realSetTimeout(fn, 0, ...a); };

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const TODAY = new Date(Date.now() + 3600000).toISOString().slice(0, 10); // Algiers day, same formula as today()
const SPORTS = "6adfe7ed36dd6c3b8548414a";
const V2 = "https://api.zernio.com/v2";
const V1 = "https://zernio.com/api/v1";

function mkKv(seed = {}) {
  const store = new Map(Object.entries(seed));
  return {
    store,
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
  };
}
function mkEnv(flags = {}) {
  return { ZERNIO_KEY: "zk", KV: mkKv(), ZERNIO_V2_POST: "true", ZERNIO_V2_FIND: "true", ZERNIO_V2_GET: "true", ZERNIO_V2_POLL: "true", ZERNIO_V2_DELETE: "true", ZERNIO_V2_ACCOUNTS: "true", ...flags };
}
const resp = (status, body, headers = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: { get: (n) => (headers[String(n).toLowerCase()] ?? null) },
  json: async () => body,
  text: async () => JSON.stringify(body),
});
const barePost = (id, legStatus, extra = {}) => ({
  id, status: legStatus === "published" ? "published" : "publishing", title: "", content: "TEXT",
  platforms: [{ id: "leg1", platform: "facebook", accountId: SPORTS, status: legStatus, publishedAt: null, platformPostId: null, platformPostUrl: legStatus === "published" ? "https://www.facebook.com/123" : null, error: null }],
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...extra,
});
const realFetch = globalThis.fetch;

// Router: routes are [method, substring, handler] tried in order; unmatched throws.
function routeFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url), m = opts.method || "GET";
    calls.push({ method: m, url: u, headers: opts.headers || {}, body: opts.body || null });
    for (const [rm, sub, fn] of routes) {
      if (m === rm && u.includes(sub)) return fn(u, opts, calls);
    }
    throw new Error(`unexpected fetch ${m} ${u}`);
  };
  return calls;
}
const done = () => { globalThis.fetch = realFetch; };

try {
  // ---- Proof 1a: 202 -> job queued->running->succeeded -> getPost published ----
  {
    delays = [];
    const env = mkEnv();
    const jobStates = [{ status: "queued" }, { status: "running" }, { status: "succeeded", result: { postId: "p1" } }];
    let jobIdx = 0;
    const calls = routeFetch([
      ["POST", V2 + "/posts", (u, o) => resp(202, barePost("p1", "pending"), { location: "/v2/jobs/job_post_p1" })],
      ["GET", V2 + "/jobs/job_post_p1", () => resp(200, { id: "job_post_p1", ...jobStates[jobIdx++] })],
      ["GET", V2 + "/posts/p1", () => resp(200, barePost("p1", "published"))],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P1a 202->succeeded: ok", r.ok === true, JSON.stringify(r));
    check("P1a zday incremented on the 202 (attempt)", env.KV.store.get("zday:" + TODAY) === "1", "zday=" + env.KV.store.get("zday:" + TODAY));
    check("P1a gw:zok logged (confirmed success)", env.KV.store.has("gw:zok"), "keys=" + [...env.KV.store.keys()].join(","));
    check("P1a gw:zerr NOT logged", !env.KV.store.has("gw:zerr"));
    check("P1a no v1 call, no fall-through (all calls v2)", calls.every((c) => c.url.startsWith(V2)), calls.map((c) => c.url).join(" | "));
    check("P1a poll sleeps 5s x3", JSON.stringify(delays) === JSON.stringify([5000, 5000, 5000]), "delays=" + delays.join(","));
    check("P1a pid is the bare-Post id", r.pid === "p1", "pid=" + r.pid);
    done();
  }
  // ---- Proof 1b: job failed -> leg failure, per-leg error.message, chain continues ----
  {
    delays = [];
    const env = mkEnv();
    routeFetch([
      ["POST", V2 + "/posts", () => resp(202, barePost("p1", "pending"), { location: "/v2/jobs/job_post_p1" })],
      ["GET", V2 + "/jobs/job_post_p1", () => resp(200, { id: "job_post_p1", status: "failed", errors: [{ legId: "leg1", platform: "facebook", message: "Media upload failed" }] })],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P1b job failed: NOT ok (chain continues)", r.ok === false, JSON.stringify(r));
    check("P1b why carries the per-leg error.message", /Media upload failed/.test(r.why || ""), r.why || "");
    check("P1b gw:zerr logged, gw:zok NOT logged", env.KV.store.has("gw:zerr") && !env.KV.store.has("gw:zok"));
    check("P1b zday still incremented (attempt)", env.KV.store.get("zday:" + TODAY) === "1");
    done();
  }
  // ---- Proof 1c: job partial -> leg failure ----
  {
    const env = mkEnv();
    routeFetch([
      ["POST", V2 + "/posts", () => resp(202, barePost("p1", "pending"), { location: "/v2/jobs/job_post_p1" })],
      ["GET", V2 + "/jobs/job_post_p1", () => resp(200, { id: "job_post_p1", status: "partial", errors: [{ legId: "leg1", platform: "facebook", message: "Partial failure" }] })],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P1c job partial: NOT ok", r.ok === false, JSON.stringify(r));
    check("P1c why names partial + message", /partial/.test(r.why || "") && /Partial failure/.test(r.why || ""), r.why || "");
    check("P1c gw:zok NOT logged", !env.KV.store.has("gw:zok"));
    done();
  }
  // ---- Proof 1d: budget exhaustion -> DELETE then re-read cancelled -> safe ----
  {
    delays = [];
    const env = mkEnv();
    let jobGets = 0, deletes = 0, rereads = 0;
    routeFetch([
      ["POST", V2 + "/posts", () => resp(202, barePost("p1", "pending"), { location: "/v2/jobs/job_post_p1" })],
      ["GET", V2 + "/jobs/job_post_p1", () => { jobGets++; return resp(200, { id: "job_post_p1", status: "running" }); }],
      ["DELETE", V2 + "/posts/p1", () => { deletes++; return resp(200, { id: "p1", deleted: true }); }],
      ["GET", V2 + "/posts/p1", () => { rereads++; return resp(200, barePost("p1", "cancelled")); }],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P1d exhaustion: 14 job polls (5s budget)", jobGets === 14, "jobGets=" + jobGets);
    check("P1d exhaustion: DELETE called once", deletes === 1, "deletes=" + deletes);
    check("P1d exhaustion: re-read after delete before returning", rereads === 1, "rereads=" + rereads);
    check("P1d exhaustion + cancelled re-read: NOT ok (safe to fall through)", r.ok === false, JSON.stringify(r));
    check("P1d exhaustion: gw:zok NOT logged", !env.KV.store.has("gw:zok"));
    check("P1d exhaustion: 14 poll sleeps of 5s", delays.filter((d) => d === 5000).length === 14, "delays=" + delays.join(","));
    done();
  }
  // ---- Proof 1d2: budget exhaustion -> DELETE -> re-read still publishing -> race accepted ----
  {
    const env = mkEnv();
    routeFetch([
      ["POST", V2 + "/posts", () => resp(202, barePost("p1", "pending"), { location: "/v2/jobs/job_post_p1" })],
      ["GET", V2 + "/jobs/job_post_p1", () => resp(200, { id: "job_post_p1", status: "running" })],
      ["DELETE", V2 + "/posts/p1", () => resp(200, { id: "p1", deleted: true })],
      ["GET", V2 + "/posts/p1", () => resp(200, barePost("p1", "pending"))],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P1d2 race accepted: ok (stop chain, never duplicate)", r.ok === true, JSON.stringify(r));
    check("P1d2 why names race accepted", /race accepted/.test(r.why || ""), r.why || "");
    check("P1d2 zernio_race_accepted logged", env.KV.store.has("zernio_race_accepted"));
    check("P1d2 gw:zok NOT logged (not a confirmed success)", !env.KV.store.has("gw:zok"));
    done();
  }
  // ---- Proof 1e: 201 on a publishNow body -> draft-trap failure ----
  {
    const env = mkEnv();
    let posts = 0, gets = 0, deletes = 0;
    const calls = routeFetch([
      ["POST", V2 + "/posts", () => { posts++; return resp(201, barePost("p1", "scheduled"), { location: "/v2/posts/p1" }); }],
      ["GET", V2 + "/jobs/", () => { gets++; return resp(200, {}); }],
      ["DELETE", V2 + "/posts/", () => { deletes++; return resp(200, {}); }],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P1e 201 on publishNow: NOT ok (draft-trap)", r.ok === false, JSON.stringify(r));
    check("P1e why names the draft-trap", /draft-trap/.test(r.why || "") && /expected 202/.test(r.why || ""), r.why || "");
    check("P1e gw:zok NOT logged", !env.KV.store.has("gw:zok"));
    check("P1e no job poll, no delete after a 201", gets === 0 && deletes === 0 && posts === 1, `posts=${posts} gets=${gets} deletes=${deletes}`);
    void calls;
    done();
  }
  // ---- Proof 1f: body construction — publishNow, platformOptions, Idempotency-Key ----
  {
    const env = mkEnv();
    let captured = null;
    routeFetch([
      ["POST", V2 + "/posts", (u, o) => { captured = { body: JSON.parse(o.body), key: o.headers["Idempotency-Key"] }; return resp(202, barePost("p9", "pending"), { location: "/v2/jobs/job_post_p9" }); }],
      ["GET", V2 + "/jobs/job_post_p9", () => resp(200, { id: "job_post_p9", status: "succeeded", result: { postId: "p9" } })],
      ["GET", V2 + "/posts/p9", () => resp(200, barePost("p9", "published"))],
    ]);
    const r = await zernioPost(env, "STORY TEXT", "https://example.com/img.jpg", "", "story");
    check("P1f story post succeeds", r.ok === true, JSON.stringify(r));
    check("P1f body has publishNow:true", captured.body.publishNow === true, JSON.stringify(captured.body));
    check("P1f body uses platformOptions (not platformSpecificData)", captured.body.platforms[0].platformOptions?.contentType === "story" && !("platformSpecificData" in captured.body.platforms[0]), JSON.stringify(captured.body.platforms[0]));
    check("P1f Idempotency-Key header present", typeof captured.key === "string" && captured.key.length > 0, "key=" + captured.key);
    check("P1f story mediaItems image", captured.body.mediaItems?.[0]?.type === "image", JSON.stringify(captured.body.mediaItems));
    check("P1f no conflicting draft fields", !("isDraft" in captured.body) && !("requiresApproval" in captured.body) && !("scheduledFor" in captured.body), JSON.stringify(captured.body));
    done();
  }
  // ---- Proof 1f2: plain text post sends NO platformOptions container ----
  {
    const env = mkEnv();
    let captured = null;
    routeFetch([
      ["POST", V2 + "/posts", (u, o) => { captured = JSON.parse(o.body); return resp(200, barePost("p9", "published")); }],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P1f2 text post sync 200 published: ok + zok", r.ok === true && env.KV.store.has("gw:zok"), JSON.stringify(r));
    check("P1f2 text post has no platformOptions key", !("platformOptions" in captured.platforms[0]) && !("platformSpecificData" in captured.platforms[0]), JSON.stringify(captured.platforms[0]));
    done();
  }
  // ---- Proof 1g: sync 207 partial = failure ----
  {
    const env = mkEnv();
    routeFetch([
      ["POST", V2 + "/posts", () => resp(207, barePost("p9", "pending"))],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P1g sync 207 leg pending: NOT ok (partial = failure)", r.ok === false, JSON.stringify(r));
    check("P1g why names partial", /partial/.test(r.why || ""), r.why || "");
    check("P1g gw:zok NOT logged", !env.KV.store.has("gw:zok"));
    done();
  }
  // ---- Proof 2a: 409 idempotency_conflict -> wait + retry SAME key ----
  {
    delays = [];
    const env = mkEnv();
    let posts = 0;
    const keys = [];
    routeFetch([
      ["POST", V2 + "/posts", (u, o) => {
        posts++; keys.push(o.headers["Idempotency-Key"]);
        if (posts === 1) return resp(409, { error: { code: "idempotency_conflict", type: "conflict", message: "same key in flight", retryable: true, requestId: "rq1" } }, { "retry-after": "2" });
        return resp(202, barePost("p1", "pending"), { location: "/v2/jobs/job_post_p1" });
      }],
      ["GET", V2 + "/jobs/job_post_p1", () => resp(200, { id: "job_post_p1", status: "succeeded", result: { postId: "p1" } })],
      ["GET", V2 + "/posts/p1", () => resp(200, barePost("p1", "published"))],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P2a idempotency_conflict retried, then ok", r.ok === true && posts === 2, JSON.stringify(r) + " posts=" + posts);
    check("P2a SAME Idempotency-Key on the retry", keys[0] === keys[1] && !!keys[0], keys.join(" / "));
    check("P2a retry waited Retry-After (2s, bounded)", delays.includes(2000), "delays=" + delays.join(","));
    check("P2a gw:zok logged", env.KV.store.has("gw:zok"));
    done();
  }
  // ---- Proof 2b: 409 duplicate_content + existingPostId -> read back published, NO re-post ----
  {
    const env = mkEnv();
    let posts = 0, reads = 0;
    routeFetch([
      ["POST", V2 + "/posts", () => { posts++; return resp(409, { error: { code: "duplicate_content", type: "conflict", message: "dup", details: { existingPostId: "ex1" }, retryable: false, requestId: "rq2" } }); }],
      ["GET", V2 + "/posts/ex1", () => { reads++; return resp(200, barePost("ex1", "published")); }],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P2b 409 dup + published read-back: ok", r.ok === true, JSON.stringify(r));
    check("P2b exactly ONE create POST (never re-posted)", posts === 1, "posts=" + posts);
    check("P2b existing post read back once", reads === 1, "reads=" + reads);
    check("P2b pid is the existing post", r.pid === "ex1", "pid=" + r.pid);
    check("P2b gw:zok logged (sync all-published read)", env.KV.store.has("gw:zok"));
    done();
  }
  // ---- Proof 2c: 409 duplicate_content, NO existingPostId -> zernioFind fallback ----
  {
    const env = mkEnv();
    let lists = 0;
    routeFetch([
      ["POST", V2 + "/posts", () => resp(409, { error: { code: "duplicate_content", type: "conflict", message: "dup", details: {}, retryable: false, requestId: "rq3" } })],
      ["GET", V2 + "/posts?limit=10", () => { lists++; return resp(200, { data: [barePost("ex9", "published")], pagination: { nextCursor: null, hasMore: false } }); }],
    ]);
    // The find matches on exact content + recent createdAt: barePost content is "TEXT".
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P2c 409 dup without id: find fallback ran", lists === 1, "lists=" + lists);
    check("P2c find hit published: ok + zok", r.ok === true && env.KV.store.has("gw:zok"), JSON.stringify(r));
    done();
  }
  // ---- Proof 2d: 409 dup + existing read-back failed -> NOT ok ----
  {
    const env = mkEnv();
    routeFetch([
      ["POST", V2 + "/posts", () => resp(409, { error: { code: "duplicate_content", type: "conflict", message: "dup", details: { existingPostId: "ex1" }, retryable: false, requestId: "rq4" } })],
      ["GET", V2 + "/posts/ex1", () => resp(200, barePost("ex1", "failed"))],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P2d 409 dup + read-back failed: NOT ok", r.ok === false, JSON.stringify(r));
    check("P2d gw:zok NOT logged", !env.KV.store.has("gw:zok"));
    done();
  }
  // ---- Proof 2e: 409 dup + existing read-back 404 post_not_found -> NOT ok ----
  {
    const env = mkEnv();
    routeFetch([
      ["POST", V2 + "/posts", () => resp(409, { error: { code: "duplicate_content", type: "conflict", message: "dup", details: { existingPostId: "ex1" }, retryable: false, requestId: "rq5" } })],
      ["GET", V2 + "/posts/ex1", () => resp(404, { error: { code: "post_not_found", type: "not_found", message: "no such post", retryable: false, requestId: "rq6" } })],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P2e 409 dup + read-back 404: NOT ok (dup is gone)", r.ok === false, JSON.stringify(r));
    check("P2e why names post_not_found", /post_not_found/.test(r.why || ""), r.why || "");
    done();
  }
  // ---- Proof 2f: 429 without Retry-After -> fixed 5s backoff + retry SAME key ----
  {
    delays = [];
    const env = mkEnv();
    let posts = 0;
    const keys = [];
    routeFetch([
      ["POST", V2 + "/posts", (u, o) => {
        posts++; keys.push(o.headers["Idempotency-Key"]);
        if (posts === 1) return resp(429, { error: { code: "rate_limited", type: "rate_limit", message: "slow down", retryable: true, requestId: "rq7" } });
        return resp(202, barePost("p1", "pending"), { location: "/v2/jobs/job_post_p1" });
      }],
      ["GET", V2 + "/jobs/job_post_p1", () => resp(200, { id: "job_post_p1", status: "succeeded", result: { postId: "p1" } })],
      ["GET", V2 + "/posts/p1", () => resp(200, barePost("p1", "published"))],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P2f 429 no-header retried once, then ok", r.ok === true && posts === 2, JSON.stringify(r) + " posts=" + posts);
    check("P2f SAME key on the 429 retry", keys[0] === keys[1] && !!keys[0], keys.join(" / "));
    check("P2f fixed 5s backoff recorded", delays.includes(5000), "delays=" + delays.join(","));
    check("P2f no zskip set (retried, not skipped)", !env.KV.store.has("zskip"));
    done();
  }
  // ---- Proof 2g: 429 WITH Retry-After -> zskip, no retry ----
  {
    const env = mkEnv();
    let posts = 0;
    routeFetch([
      ["POST", V2 + "/posts", () => { posts++; return resp(429, { error: { code: "rate_limited", type: "rate_limit", message: "slow down", retryable: true, requestId: "rq8" } }, { "retry-after": "300" }); }],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P2g 429 with Retry-After: NOT ok, exactly one POST", r.ok === false && posts === 1, JSON.stringify(r) + " posts=" + posts);
    check("P2g zskip set", env.KV.store.get("zskip") === "429", "zskip=" + env.KV.store.get("zskip"));
    done();
  }
  // ---- Proof 2h: 5xx -> reconcile first, never blind re-post ----
  {
    const env = mkEnv();
    let posts = 0, lists = 0;
    routeFetch([
      ["POST", V2 + "/posts", () => { posts++; return resp(500, { error: { code: "internal_error", type: "server", message: "boom", retryable: true, requestId: "rq9" } }); }],
      ["GET", V2 + "/posts?limit=10", () => { lists++; return resp(200, { data: [], pagination: { nextCursor: null, hasMore: false } }); }],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P2h 5xx + reconcile not found: NOT ok", r.ok === false, JSON.stringify(r));
    check("P2h why names reconcile", /reconciled not found/.test(r.why || ""), r.why || "");
    check("P2h reconcile list ran", lists === 1, "lists=" + lists);
    check("P2h NO second create POST (no blind re-post)", posts === 1, "posts=" + posts);
    done();
  }
  // ---- Proof 2h2: 5xx -> reconcile FINDS the post -> ok, counted only if published ----
  {
    const env = mkEnv();
    routeFetch([
      ["POST", V2 + "/posts", () => resp(500, { error: { code: "internal_error", type: "server", message: "boom", retryable: true, requestId: "rq10" } })],
      ["GET", V2 + "/posts?limit=10", () => resp(200, { data: [barePost("ex9", "published")], pagination: { nextCursor: null, hasMore: false } })],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P2h2 5xx + reconcile found published: ok + zok", r.ok === true && env.KV.store.has("gw:zok"), JSON.stringify(r));
    done();
  }
  // ---- Proof 2i: 402 workspace_billing_required -> STOP the leg, no retry/poll ----
  {
    const env = mkEnv();
    let posts = 0, lists = 0;
    routeFetch([
      ["POST", V2 + "/posts", () => { posts++; return resp(402, { error: { code: "workspace_billing_required", type: "billing", message: "free workspace blocks writes", retryable: false, requestId: "rq11" } }); }],
      ["GET", V2 + "/posts", () => { lists++; return resp(200, { data: [], pagination: {} }); }],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P2i 402: NOT ok", r.ok === false, JSON.stringify(r));
    check("P2i why names workspace_billing_required", /workspace_billing_required/.test(r.why || ""), r.why || "");
    check("P2i no retry, no reconcile list", posts === 1 && lists === 0, `posts=${posts} lists=${lists}`);
    done();
  }
  // ---- Proof 2j: 400 unknown_field -> caller bug, no fall-through ----
  {
    const env = mkEnv();
    let posts = 0, lists = 0;
    routeFetch([
      ["POST", V2 + "/posts", () => { posts++; return resp(400, { error: { code: "unknown_field", type: "validation", message: "unknown field: platformSpecificData", param: "platformSpecificData", retryable: false, requestId: "rq12" } }); }],
      ["GET", V2 + "/posts", () => { lists++; return resp(200, { data: [], pagination: {} }); }],
    ]);
    const r = await zernioPost(env, "TEXT", "", "", "post");
    check("P2j 400 unknown_field: NOT ok", r.ok === false, JSON.stringify(r));
    check("P2j why names unknown_field", /unknown_field/.test(r.why || ""), r.why || "");
    check("P2j no retry, no reconcile list (caller bug, no fall-through)", posts === 1 && lists === 0, `posts=${posts} lists=${lists}`);
    done();
  }
} finally {
  globalThis.fetch = realFetch;
  globalThis.setTimeout = realSetTimeout;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
