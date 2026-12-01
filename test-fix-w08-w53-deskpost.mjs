// test-fix-w08-w53-deskpost.mjs — Round-3 w08 regression test for
// w53-F03 (runDeskPost idempotency holes — the two parts this PR fixes:
// the swallowed `done` write and the swallowed `failed` write).
// - Done write: the post is already on Facebook, so a lost `done`
//   record must be logged loudly (desk_done_record_fail) AND the call
//   must still return posted with the post_id — a 502 would make the
//   desks caller retry into a DUPLICATE post.
// - Failed write: a lost `failed` record must be logged
//   (desk_failed_record_fail) instead of swallowed.
// NOT fixed here (banked, see PR body): the blind claim's concurrent
// caller (open PR #162, w77-F01, covers it at the route) and the
// false-502 retry (needs a verify-before-repost design in
// postToFacebook, upstream of this function).
// Run: node test-fix-w08-w53-deskpost.mjs
// Dynamic import: runDeskPost is a NEW test-only export added by the
// fix — a static import would fail to LOAD on pristine instead of
// failing the checks. On pristine the checks below fail with
// "not exported", which is the correct baseline signal.
const mod = await import("./worker.js");
const { runDeskPost } = mod;

let pass = 0, fail = 0;
const realLog = console.log;
const check = (name, cond, extra = "") => { realLog((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
check("F03 runDeskPost is exported", typeof runDeskPost === "function", "typeof=" + typeof runDeskPost);
const desk = typeof runDeskPost === "function" ? runDeskPost : async () => ({ http: -1, body: {} });

const realFetch = globalThis.fetch;
let captured = [];
console.log = (...a) => { captured.push(a.join(" ")); };

const MESSAGE = "أعلنت الحكومة عن خطة جديدة لدعم التعليم العام في جميع الولايات وتوسيع برامج المنح الدراسية للطلاب خلال العام المقبل";
const LINK = "https://www.whitehouse.gov/briefing-room/";
const IDEM = "desk-0123456789abcdef0123";

function kvMock(rejectStatus = null) {
  const m = new Map();
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) {
      let status = "";
      try { status = JSON.parse(v).status || ""; } catch { /* plain counter value */ }
      if (rejectStatus && status === rejectStatus) throw new Error("KV down on " + status + " put");
      m.set(k, v);
    },
    async delete(k) { m.delete(k); },
  };
}
function baseEnv(kv) {
  return {
    KAHWA_STATE: kv, WORKER_ENABLED: "true", NEWS_POST_ENABLED: "true",
    PUBLISHING_ENABLED: "true", DRY_RUN: "false",
    FB_PAGE_ID_NEWS: "111", FB_PAGE_TOKEN_NEWS: "stub-token",
  };
}
function installFetch(ok, code = 190) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("graph.facebook.com") && u.includes("/feed")) {
      if (ok) return { ok: true, status: 200, json: async () => ({ id: "999" }) };
      return { ok: false, status: 400, json: async () => ({ error: { code, message: "bad token" } }) };
    }
    throw new Error("unexpected fetch url in test: " + u);
  };
}

// (1) Done-write fails: still 200 posted with the post_id (never a
// retry-triggering 502), and the loss is logged.
{
  captured = [];
  const kv = kvMock("done");
  installFetch(true);
  const r = await desk(baseEnv(kv), "news", "2026-12-01", "us", MESSAGE, LINK, IDEM, "2026-12-01", "story-1");
  check("F03 done-write fails: still returns posted with post_id",
    r.http === 200 && r.body.status === "posted" && r.body.post_id === "999",
    "got=" + JSON.stringify(r));
  check("F03 done-write fails: loss is logged",
    captured.some((l) => l.includes("desk_done_record_fail")),
    "logs=" + captured.filter((l) => l.includes("desk_")).join(" | "));
  const rec = JSON.parse(kv.store.get("desk:" + IDEM) || "{}");
  check("F03 done-write fails: record stays claimed (no silent done)", rec.status === "claimed", "record=" + (kv.store.get("desk:" + IDEM) || "none"));
}

// (2) Failed-write fails: the 502 stands, and the loss is logged.
{
  captured = [];
  const kv = kvMock("failed");
  installFetch(false);
  const r = await desk(baseEnv(kv), "news", "2026-12-01", "us", MESSAGE, LINK, IDEM, "2026-12-01", "story-2");
  check("F03 failed-write fails: still returns 502 failed",
    r.http === 502 && r.body.status === "failed", "got=" + JSON.stringify(r));
  check("F03 failed-write fails: loss is logged",
    captured.some((l) => l.includes("desk_failed_record_fail")),
    "logs=" + captured.filter((l) => l.includes("desk_")).join(" | "));
}

// (3) Control: both writes succeed — done record stored, no failure logs.
{
  captured = [];
  const kv = kvMock(null);
  installFetch(true);
  const r = await desk(baseEnv(kv), "news", "2026-12-01", "us", MESSAGE, LINK, IDEM, "2026-12-01", "story-3");
  const rec = JSON.parse(kv.store.get("desk:" + IDEM) || "{}");
  check("control happy path: posted, record done, no failure logs",
    r.http === 200 && r.body.status === "posted" && r.body.post_id === "999" && rec.status === "done" && rec.post_id === "999"
    && !captured.some((l) => l.includes("desk_done_record_fail") || l.includes("desk_failed_record_fail")),
    "got=" + JSON.stringify(r) + " record=" + (kv.store.get("desk:" + IDEM) || "none"));
}

globalThis.fetch = realFetch;
console.log = realLog;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
