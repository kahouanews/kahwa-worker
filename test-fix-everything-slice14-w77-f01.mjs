// test-fix-everything-slice14-w77-f01.mjs — w77-F01: /desk-post idempotency
// short-circuit only honours "done": a retry after "failed" re-posts and
// "claimed" is never read, and a KV read error silently disables the dedup.
// Fix: fail closed on a KV read error; honour a FRESH "claimed" (a stale
// claim is a crashed attempt and may proceed). A retry after a recorded
// "failed" still posts: that is the legitimate retry path — the false-502
// misclassification lives upstream in postToFacebook (Q-003 P0-1), which
// this route cannot distinguish from a real failure.
// Run: node test-fix-everything-slice14-w77-f01.mjs (exit 0 = all pass)
import worker from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const GLUE_KEY = "test-glue-key";
const IDEM = "desk-" + "a".repeat(20);
const deskKey = (k) => `desk:${k}`;
const fetchCalls = [];
globalThis.fetch = async (url) => {
  fetchCalls.push(String(url));
  return { ok: true, status: 200, json: async () => ({ id: "999" }) };
};

function mockEnv({ rejectGet = false } = {}) {
  const store = new Map();
  return {
    store,
    KAHWA_GLUE_TRIGGER_KEY: GLUE_KEY,
    PUBLISHING_ENABLED: "true",
    DRY_RUN: "false",
    NEWS_POST_ENABLED: "true",
    WORKER_ENABLED: "true",
    FB_PAGE_ID_NEWS: "123",
    FB_PAGE_TOKEN_NEWS: "tok",
    KAHWA_STATE: {
      async get(key, type) {
        if (rejectGet) throw new Error("kv down");
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) { store.set(key, String(value)); },
      async delete(key) { store.delete(key); },
    },
  };
}

const ctx = { waitUntil(p) { if (p && typeof p.catch === "function") p.catch(() => {}); } };

async function deskPost(env) {
  const req = new Request("https://worker.test/desk-post", {
    method: "POST",
    headers: { Authorization: `Bearer ${GLUE_KEY}` },
    body: JSON.stringify({
      page: "news", date: "2026-12-02", desk: "us",
      message: "خبر عاجل من المصدر الرسمي حول الاجتماع",
      link: "https://www.whitehouse.gov/briefing/",
      idempotency_key: IDEM,
    }),
  });
  const res = await worker.fetch(req, env, ctx);
  return { status: res.status, body: await res.json().catch(() => null) };
}

// 1. Fresh "claimed": no second post, no Facebook call.
{
  fetchCalls.length = 0;
  const env = mockEnv();
  env.store.set(deskKey(IDEM), JSON.stringify({ page: "news", status: "claimed", updated_utc: Date.now() }));
  const r = await deskPost(env);
  check("fresh claimed -> already-claimed", r.status === 200 && r.body?.status === "already-claimed", JSON.stringify(r.body));
  check("fresh claimed posts nothing", fetchCalls.length === 0, `fetch=${fetchCalls.length}`);
}
// 2. KV read error: 503, nothing posted.
{
  fetchCalls.length = 0;
  const env = mockEnv({ rejectGet: true });
  const r = await deskPost(env);
  check("KV read error -> 503", r.status === 503 && /idempotency KV read failed/.test(r.body?.error || ""), JSON.stringify(r.body));
  check("KV read error posts nothing", fetchCalls.length === 0, `fetch=${fetchCalls.length}`);
}
// 3. Stale "claimed" (older than CLAIM_STALE_MS): proceeds and posts.
{
  fetchCalls.length = 0;
  const env = mockEnv();
  env.store.set(deskKey(IDEM), JSON.stringify({ page: "news", status: "claimed", updated_utc: Date.now() - 20 * 60 * 1000 }));
  const r = await deskPost(env);
  check("stale claimed proceeds -> posted", r.status === 200 && r.body?.status === "posted" && r.body?.post_id === "999", JSON.stringify(r.body));
  check("stale claimed reaches Facebook once", fetchCalls.length === 1, `fetch=${fetchCalls.length}`);
}
// 4. Control: "done" still short-circuits with the original post_id.
{
  fetchCalls.length = 0;
  const env = mockEnv();
  env.store.set(deskKey(IDEM), JSON.stringify({ page: "news", status: "done", post_id: "555", updated_utc: Date.now() }));
  const r = await deskPost(env);
  check("done -> already-posted with original id", r.status === 200 && r.body?.status === "already-posted" && r.body?.post_id === "555", JSON.stringify(r.body));
  check("done posts nothing", fetchCalls.length === 0, `fetch=${fetchCalls.length}`);
}
// 5. Documented retry path: a recorded "failed" still retries (and posts).
{
  fetchCalls.length = 0;
  const env = mockEnv();
  env.store.set(deskKey(IDEM), JSON.stringify({ page: "news", status: "failed", updated_utc: Date.now() }));
  const r = await deskPost(env);
  check("failed record retries -> posted", r.status === 200 && r.body?.status === "posted", JSON.stringify(r.body));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
