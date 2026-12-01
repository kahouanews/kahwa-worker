// test-fix-w08-w52-failed-records.mjs — Round-3 w08 regression test for
// w52-F01 (postPickedItem's two `failed`-record writes end in a silent
// `.catch(() => {})` — a lost write leaves a fresh `claimed` record
// blocking the retry for up to 15 min, with no log at all).
// A lost `failed`-record write must now be surfaced via log
// `slot_failed_record_fail` (same pattern as the sibling
// `story_event_record_fail`). Run: node test-fix-w08-w52-failed-records.mjs
import { postPickedItem } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { realLog((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
const realLog = console.log;
let captured = [];
// NB: check() below writes via realLog — the capture only swallows the
// worker's own log() lines, never the test's PASS/FAIL lines.
console.log = (...a) => { captured.push(a.join(" ")); };

// KV mock whose put REJECTS every `failed`-status record write (a KV
// blip at exactly the two briefed puts); all other writes succeed.
function kvFailingFailed() {
  const m = new Map();
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) {
      let status = "";
      try { status = JSON.parse(v).status || ""; } catch { /* non-JSON value */ }
      if (status === "failed") throw new Error("KV down on failed-record put");
      m.set(k, v);
    },
    async delete(k) { m.delete(k); },
  };
}

const ITEM = {
  title: "Coach says the squad keeps working hard ahead of the next match",
  description: "The coach said the squad keeps working hard ahead of the next match in a positive atmosphere.",
  pubDate: new Date(Date.now() - 10 * 60000).toISOString(),
};
// Minimal Arabic draft: no numbers, no months, no scores — passes
// checkSlotFacts + checkWriterMeaning on current main (the older F1
// fixture now trips the N1 bare-month gate).
const LLM_MIN = "المدرب يؤكد مواصلة العمل بجدية\n\nأكد المدرب أن الفريق يواصل العمل بجدية استعدادا للمباراة المقبلة وسط أجواء إيجابية داخل المجموعة.";

function installFetch({ graphOk = false, verifyOk = false } = {}) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com")) {
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: LLM_MIN }] } }] }) };
    }
    if (u.includes("/api/data/matches?date=")) return { ok: true, json: async () => ({ leagues: [] }) };
    if (u.includes("/api/data/matchDetails?matchId=")) return { ok: false, json: async () => ({}) };
    if (u.includes("graph.facebook.com") && u.includes("/feed")) {
      if (!graphOk) return { ok: false, status: 400, json: async () => ({ error: { code: 190, message: "bad token" } }) };
      return { ok: true, status: 200, json: async () => ({ id: "123456789" }) };
    }
    if (u.includes("graph.facebook.com") && u.includes("fields=id")) {
      return { ok: verifyOk, status: verifyOk ? 200 : 404, json: async () => (verifyOk ? { id: "123456789" } : {}) };
    }
    throw new Error("unexpected fetch url in test: " + u);
  };
}

// (1) Facebook-error path: publish fails, the `failed` record put is
// lost — the slot must still return the facebook error AND log the
// lost record write; the KV record stays `claimed` (the consequence
// the log now makes visible).
{
  captured = [];
  const kv = kvFailingFailed();
  const env = { KAHWA_STATE: kv, GEMINI_API_KEY: "stub-key", PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true" };
  installFetch();
  const recordKey = "slot:news:2026-12-01:1";
  const r = await postPickedItem(env, "news", "2026-12-01", { ...ITEM, hash: "testhash-w52a" }, new Set(), recordKey, { page: "news", slot: 1 }, 1, {});
  check("F01 facebook-error: returns facebook error", r.ok === false && String(r.reason || "").startsWith("facebook error"), "got=" + JSON.stringify(r));
  check("F01 facebook-error: lost failed-record write is logged",
    captured.some((l) => l.includes("slot_failed_record_fail")), "logs=" + captured.filter((l) => l.includes("slot_failed")).join(" | "));
  const rec = JSON.parse(kv.store.get(recordKey) || "{}");
  check("F01 facebook-error: record stays claimed (lost write visible, not hidden)", rec.status === "claimed", "record=" + (kv.store.get(recordKey) || "none"));
}

// (2) Unverified-Graph-post path: Graph accepts the post id but the id
// does not verify — same surfacing requirement on the second put.
{
  captured = [];
  const kv = kvFailingFailed();
  const env = { KAHWA_STATE: kv, GEMINI_API_KEY: "stub-key", PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true", FB_PAGE_ID_NEWS: "111", FB_PAGE_TOKEN_NEWS: "stub-token" };
  installFetch({ graphOk: true, verifyOk: false });
  const recordKey = "slot:news:2026-12-01:2";
  const r = await postPickedItem(env, "news", "2026-12-01", { ...ITEM, hash: "testhash-w52b" }, new Set(), recordKey, { page: "news", slot: 1 }, 1, {});
  check("F01 unverified: returns unverified", r.ok === false && r.reason === "unverified", "got=" + JSON.stringify(r));
  check("F01 unverified: lost failed-record write is logged",
    captured.some((l) => l.includes("slot_failed_record_fail") && l.includes("unverified")), "logs=" + captured.filter((l) => l.includes("slot_failed")).join(" | "));
}

// (3) Control: when the `failed` put succeeds, no surfacing log fires
// and the record is `failed`.
{
  captured = [];
  const m = new Map();
  const kv = { store: m, async get(k) { return m.has(k) ? m.get(k) : null; }, async put(k, v) { m.set(k, v); }, async delete(k) { m.delete(k); } };
  const env = { KAHWA_STATE: kv, GEMINI_API_KEY: "stub-key", PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true" };
  installFetch();
  const recordKey = "slot:news:2026-12-01:3";
  const r = await postPickedItem(env, "news", "2026-12-01", { ...ITEM, hash: "testhash-w52c" }, new Set(), recordKey, { page: "news", slot: 1 }, 1, {});
  const rec = JSON.parse(kv.store.get(recordKey) || "{}");
  check("control failed put succeeds: record is failed, no surfacing log",
    r.ok === false && rec.status === "failed" && !captured.some((l) => l.includes("slot_failed_record_fail")),
    "got=" + JSON.stringify(r) + " record=" + (kv.store.get(recordKey) || "none"));
}

globalThis.fetch = realFetch;
console.log = realLog;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
