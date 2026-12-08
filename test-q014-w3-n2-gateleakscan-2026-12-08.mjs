// test-q014-w3-n2-gateleakscan-2026-12-08.mjs — Q-014 / W7-W3-N2
// D1 gate-leak scan: single first:50 page with no sort (W7-W3-N2).
//
// Design (trio brief W7-W3-N2, option (c) SORT + PAGE + FAIL LOUD):
//   - explicit sort createdAt desc (the only newest-first key in
//     PostSortableKey; sentAt is NOT sortable and must never be sent);
//   - page through endCursor until coverage is PROVEN (hasNextPage
//     false, or oldest seen sentAt at/older than the stop — the E1
//     rule), max BACKSTOP_GATE_LEAK_MAX_PAGES pages;
//   - otherwise scanned:false / ledger_ok:false / reason
//     coverage_unproven, throttle NOT advanced, never a clean result.
//   - bufferLedgerRead coverageProven is honest (false on truncation)
//     and its cache key includes sort + cursor.
//
//   node test-q014-w3-n2-gateleakscan-2026-12-08.mjs   (exit 0 = all pass)
//
// The multi-page ledger here is synthetic: page 1 holds pre-stop
// history (the oldest-first vendor order the defect hides behind) and
// the leak sits on page 2 — unpatched main returns a FALSE "clean".
// No live leak is manufactured; no secret is used (BUFFER_API_KEY is
// a dummy — the fetch is fully mocked).
// Dynamic import (not a static import): on UNPATCHED main the new
// export BACKSTOP_GATE_LEAK_MAX_PAGES does not exist, and the test
// must still load and fail on ASSERTIONS — not on an import error.
const worker = await import("./worker.js");
const {
  backstopGateLeakScan, backstopResetLedgerCache, bufferLedgerRead,
  BACKSTOP_GATE_LEAK_STOP_MS,
} = worker;
const BACKSTOP_GATE_LEAK_MAX_PAGES = worker.BACKSTOP_GATE_LEAK_MAX_PAGES ?? null;
const EXPECTED_MAX_PAGES = BACKSTOP_GATE_LEAK_MAX_PAGES ?? 5;

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const ORG = "6ae20e35308b90c0ffb63392";
const SPORTS_CH = "6b083dab8541f09ecbb01000";
const NEWS_CH = "6ae2134d2f1f5ed648fd6f66";
const HAYA_CH = "6b083dab8541f09ecbb00ffe";
const STOP_ISO = "2026-12-04T00:54:00+01:00";
const NOW = Date.parse("2026-12-05T14:00:00Z");
const MIN = 60e3;

function makeKv() {
  const m = new Map();
  return {
    _map: m,
    async get(k, type) {
      const v = m.get(k);
      if (v === undefined) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    async delete(k) { m.delete(k); },
    async list({ prefix } = {}) {
      const keys = [...m.keys()].filter((k) => !prefix || k.startsWith(prefix)).map((name) => ({ name }));
      return { keys, list_complete: true, cursor: undefined };
    },
  };
}

function node(id, channelId, sentAt, text, { status = "sent", createdAt = null } = {}) {
  return { id, status, sentAt, dueAt: sentAt, externalLink: "https://www.facebook.com/1376897938841799/posts/122116008681529208", text, channelId, createdAt: createdAt || sentAt, updatedAt: sentAt, metricsUpdatedAt: sentAt };
}

// Paged mock fetch. `pages` maps after-cursor (null = first page) to
// { nodes, hasNextPage, endCursor }. Records every query string sent.
function makePagedFetch(pages, { rejectSort = false } = {}) {
  let calls = 0;
  const queries = [];
  const fn = async (url, opts) => {
    calls++;
    const body = JSON.parse(opts.body);
    queries.push(body.query);
    if (rejectSort && body.query.includes("sort:")) {
      return { ok: true, headers: { get: () => null }, json: async () => ({ errors: [{ message: "Unknown argument \"sort\" on field \"Query.posts\"" }], data: null }) };
    }
    const m = /after: "([^"]*)"/.exec(body.query);
    const after = m ? m[1] : null;
    const page = typeof pages === "function" ? pages(after, calls) : pages[after === null ? "FIRST" : after];
    if (!page) throw new Error("mock: no page for after=" + after);
    return {
      ok: true,
      headers: { get: () => null },
      json: async () => ({ data: { posts: { edges: page.nodes.map((n) => ({ node: n })), pageInfo: { hasNextPage: page.hasNextPage, endCursor: page.endCursor } } } }),
    };
  };
  fn.calls = () => calls;
  fn.queries = () => queries;
  return fn;
}

function makeEnv(fetchFn) {
  const kv = makeKv();
  return {
    kv,
    env: {
      KAHWA_STATE: kv,
      BUFFER_API_KEY: "test-key",
      BUFFER_ORG_ID: ORG,
      BUFFER_CHANNEL_ID_SPORTS: SPORTS_CH,
      BUFFER_CHANNEL_ID_NEWS: NEWS_CH,
      BUFFER_CHANNEL_ID_HAYA: HAYA_CH,
      NEWS_POST_ENABLED: "false",
      SPORTS_POST_ENABLED: "false",
      HAYA_POST_ENABLED: "true",
      KAHWA_BACKSTOP_MODE: "shadow",
    },
    fetchFn,
  };
}

// Capture console.log lines (worker log() writes JSON lines) while fn runs.
async function withLogCapture(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => { lines.push(a.join(" ")); };
  try { const result = await fn(); return { result, lines }; }
  finally { console.log = orig; }
}

const PRESTOP_SPORTS = node("pre-sports-1", SPORTS_CH, "2026-11-29T10:00:00Z", "old sports post");
const PRESTOP_NEWS = node("pre-news-1", NEWS_CH, "2026-11-29T11:00:00Z", "old news post");
const LEAK_P2 = node("leak-p2-1", SPORTS_CH, "2026-12-05T10:00:00Z", "leaked sports post on page 2");
const LATE_SEND = node("late-send-1", SPORTS_CH, "2026-12-05T10:00:00Z", "created before stop, sent after", { createdAt: "2026-11-20T09:00:00Z" });

check("stop constant is the 4 Dec 00:54 CET bulletin stop", BACKSTOP_GATE_LEAK_STOP_MS === Date.parse(STOP_ISO), String(BACKSTOP_GATE_LEAK_STOP_MS));
check("page cap constant is 5", BACKSTOP_GATE_LEAK_MAX_PAGES === 5, String(BACKSTOP_GATE_LEAK_MAX_PAGES));

// --- 1. Leak on page 2 (oldest-first vendor order): unpatched returns FALSE clean ---
{
  backstopResetLedgerCache();
  const fetchFn = makePagedFetch({
    FIRST: { nodes: [PRESTOP_SPORTS, PRESTOP_NEWS], hasNextPage: true, endCursor: "c1" },
    c1: { nodes: [LEAK_P2, PRESTOP_SPORTS], hasNextPage: false, endCursor: null },
  });
  const { env } = makeEnv(fetchFn);
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn });
  check("1 leak on page 2 is found", r.leaks.length === 1 && r.leaks[0]?.node_id === "leak-p2-1", JSON.stringify(r.leaks));
  check("1 origin is external", r.leaks[0]?.origin === "external", r.leaks[0]?.origin);
  check("1 scan reason is leaks_found", r.reason === "leaks_found", r.reason);
  check("1 coverage proven", r.coverage_proven === true, String(r.coverage_proven));
  check("1 two pages scanned", r.pages_scanned === 2, String(r.pages_scanned));
  check("1 two ledger reads", fetchFn.calls() === 2, String(fetchFn.calls()));
  check("1 query asks createdAt desc", fetchFn.queries()[0].includes("sort: [{field: createdAt, direction: desc}]"), fetchFn.queries()[0].slice(0, 200));
  check("1 query never sorts by sentAt", !fetchFn.queries().some((q) => q.includes("field: sentAt")), "sentAt in sort");
  check("1 second page carries the cursor", (fetchFn.queries()[1] || "").includes('after: "c1"'), (fetchFn.queries()[1] || "(no second query)").slice(0, 200));
}

// --- 2. Created-before-stop, sent-after leak on page 2 (sort orders by creation, not send) ---
{
  backstopResetLedgerCache();
  const fetchFn = makePagedFetch({
    FIRST: { nodes: [PRESTOP_SPORTS, PRESTOP_NEWS], hasNextPage: true, endCursor: "c1" },
    c1: { nodes: [LATE_SEND], hasNextPage: false, endCursor: null },
  });
  const { env } = makeEnv(fetchFn);
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn });
  check("2 created-before-stop sent-after leak is found", r.leaks.length === 1 && r.leaks[0]?.node_id === "late-send-1", JSON.stringify(r.leaks));
  check("2 scan covered (paging to exhaustion saved it)", r.coverage_proven === true && r.scanned === true, JSON.stringify({ cov: r.coverage_proven, scanned: r.scanned }));
}

// --- 3. Truncated page 1 with no cursor: fail loud, throttle NOT advanced, never clean ---
{
  backstopResetLedgerCache();
  const fetchFn = makePagedFetch({
    FIRST: { nodes: [PRESTOP_SPORTS, PRESTOP_NEWS], hasNextPage: true, endCursor: null },
  });
  const { env, kv } = makeEnv(fetchFn);
  const { result: r, lines } = await withLogCapture(() => backstopGateLeakScan(env, { nowMs: NOW, fetchFn }));
  check("3 truncated + no cursor: not scanned", r.scanned === false, String(r.scanned));
  check("3 reason is coverage_unproven", r.reason === "coverage_unproven", r.reason);
  check("3 detail names the cause", String(r.detail || "").includes("has_next_page_without_cursor"), String(r.detail));
  check("3 ledger_ok is false", r.ledger_ok === false, String(r.ledger_ok));
  check("3 no clean log line", !lines.some((l) => l.includes('"event":"gate_leak_scan"') && l.includes('"reason":"clean"')), lines.filter((l) => l.includes("gate_leak_scan")).join(" | "));
  check("3 scan log says coverage_unproven", lines.some((l) => l.includes('"event":"gate_leak_scan"') && l.includes('"reason":"coverage_unproven"')), lines.filter((l) => l.includes("gate_leak_scan")).join(" | "));
  const lastScan = await kv.get("backstop:gate_leak:last_scan", "json");
  check("3 throttle NOT advanced (no last-scan key)", lastScan === null, JSON.stringify(lastScan));
  backstopResetLedgerCache();
  const r2 = await backstopGateLeakScan(env, { nowMs: NOW + 5 * MIN, fetchFn });
  check("3 immediate re-scan is NOT throttled (retries)", r2.throttled === false, JSON.stringify({ throttled: r2.throttled }));
  check("3 re-scan re-reads the ledger", fetchFn.calls() === 2, String(fetchFn.calls()));
}

// --- 4. Schema rejects the sort: fail loud, NEVER silently retry unsorted ---
{
  backstopResetLedgerCache();
  const fetchFn = makePagedFetch({
    FIRST: { nodes: [PRESTOP_SPORTS], hasNextPage: false, endCursor: null },
  }, { rejectSort: true });
  const { env } = makeEnv(fetchFn);
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn });
  check("4 sort rejected: not scanned", r.scanned === false, String(r.scanned));
  check("4 sort rejected: reason coverage_unproven", r.reason === "coverage_unproven", r.reason);
  check("4 sort rejected: ledger_ok false", r.ledger_ok === false, String(r.ledger_ok));
  check("4 exactly one read (no unsorted retry)", fetchFn.calls() === 1, String(fetchFn.calls()));
}

// --- 5. Page-boundary node seen twice (cursor overlap): alarmed exactly once ---
{
  backstopResetLedgerCache();
  const fetchFn = makePagedFetch({
    FIRST: { nodes: [LEAK_P2], hasNextPage: true, endCursor: "c1" },
    c1: { nodes: [LEAK_P2, PRESTOP_SPORTS], hasNextPage: false, endCursor: null },
  });
  const { env } = makeEnv(fetchFn);
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn });
  check("5 boundary duplicate: exactly one alarm", r.leaks.length === 1, JSON.stringify(r.leaks.map((l) => l.node_id)));
  check("5 boundary duplicate: scanned + covered", r.scanned === true && r.coverage_proven === true, JSON.stringify({ scanned: r.scanned, cov: r.coverage_proven }));
}

// --- 6. Rate cap hit mid-scan (79/80 used): page-1 leak still alarms, scan reports unproven ---
{
  backstopResetLedgerCache();
  const fetchFn = makePagedFetch({
    FIRST: { nodes: [LEAK_P2, PRESTOP_SPORTS], hasNextPage: true, endCursor: "c1" },
    c1: { nodes: [PRESTOP_NEWS], hasNextPage: false, endCursor: null },
  });
  const { env, kv } = makeEnv(fetchFn);
  const today = new Date(Date.now() + 3600e3).toISOString().slice(0, 10); // Algiers date, same as worker's algiersDate()
  await kv.put("backstop:rate:" + today, "79");
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn });
  check("6 cap hit mid-scan: page-1 leak still alarmed", r.leaks.length === 1 && r.leaks[0]?.node_id === "leak-p2-1", JSON.stringify(r.leaks));
  check("6 cap hit mid-scan: not scanned", r.scanned === false, String(r.scanned));
  check("6 cap hit mid-scan: reason coverage_unproven", r.reason === "coverage_unproven", r.reason);
  check("6 cap hit mid-scan: detail names budget_exhausted", String(r.detail || "").includes("budget_exhausted"), String(r.detail));
  check("6 cap hit mid-scan: only one fetch (page 2 never read)", fetchFn.calls() === 1, String(fetchFn.calls()));
  const lastScan = await kv.get("backstop:gate_leak:last_scan", "json");
  check("6 cap hit mid-scan: throttle NOT advanced", lastScan === null, JSON.stringify(lastScan));
}

// --- 7. bufferLedgerRead coverageProven is honest ---
{
  backstopResetLedgerCache();
  const { env } = makeEnv(makePagedFetch({ FIRST: { nodes: [PRESTOP_SPORTS], hasNextPage: true, endCursor: "c1" } }));
  const trunc = await bufferLedgerRead(env, { channelIds: [SPORTS_CH], fetchFn: makePagedFetch({ FIRST: { nodes: [PRESTOP_SPORTS], hasNextPage: true, endCursor: "c1" } }) });
  check("7 truncated page: coverageProven is false", trunc.coverageProven === false, String(trunc.coverageProven));
  backstopResetLedgerCache();
  const full = await bufferLedgerRead(env, { channelIds: [SPORTS_CH], fetchFn: makePagedFetch({ FIRST: { nodes: [PRESTOP_SPORTS], hasNextPage: false, endCursor: null } }) });
  check("7 exhausted page: coverageProven is true", full.coverageProven === true, String(full.coverageProven));
}

// --- 8. Ledger cache key includes sort + cursor (page 2 is never served page 1) ---
{
  backstopResetLedgerCache();
  const fetchFn = makePagedFetch({
    FIRST: { nodes: [PRESTOP_SPORTS], hasNextPage: false, endCursor: null },
    c1: { nodes: [PRESTOP_SPORTS], hasNextPage: false, endCursor: null },
    c2: { nodes: [PRESTOP_SPORTS], hasNextPage: false, endCursor: null },
  });
  const { env } = makeEnv(fetchFn);
  await bufferLedgerRead(env, { channelIds: [SPORTS_CH], after: "c1", fetchFn });
  await bufferLedgerRead(env, { channelIds: [SPORTS_CH], after: "c2", fetchFn });
  check("8 different cursors: two real reads", fetchFn.calls() === 2, String(fetchFn.calls()));
  await bufferLedgerRead(env, { channelIds: [SPORTS_CH], after: "c1", fetchFn });
  check("8 same cursor within 60 s: served from cache", fetchFn.calls() === 2, String(fetchFn.calls()));
  await bufferLedgerRead(env, { channelIds: [SPORTS_CH], after: "c1", sort: [{ field: "createdAt", direction: "desc" }], fetchFn });
  check("8 different sort: a real read, not the cached page", fetchFn.calls() === 3, String(fetchFn.calls()));
}

// --- 9. Clean ONLY when covered: single exhausted page, all pre-stop ---
{
  backstopResetLedgerCache();
  const fetchFn = makePagedFetch({
    FIRST: { nodes: [PRESTOP_SPORTS, PRESTOP_NEWS], hasNextPage: false, endCursor: null },
  });
  const { env } = makeEnv(fetchFn);
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn });
  check("9 covered clean: scanned + reason clean", r.scanned === true && r.reason === "clean", JSON.stringify({ scanned: r.scanned, reason: r.reason }));
  check("9 covered clean: coverage_proven true, 1 page", r.coverage_proven === true && r.pages_scanned === 1, JSON.stringify({ cov: r.coverage_proven, pages: r.pages_scanned }));
  check("9 covered clean: one ledger read", fetchFn.calls() === 1, String(fetchFn.calls()));
}

// --- 10. Page cap: endless post-stop pages fail loud at exactly MAX_PAGES reads ---
{
  backstopResetLedgerCache();
  let n = 0;
  const fetchFn = makePagedFetch((after) => {
    n++;
    const errNode = node(`err-${n}`, SPORTS_CH, "2026-12-05T10:00:00Z", "errored post", { status: "error" });
    return { nodes: [errNode], hasNextPage: true, endCursor: `c${n}` };
  });
  const { env } = makeEnv(fetchFn);
  const r = await backstopGateLeakScan(env, { nowMs: NOW, fetchFn });
  check("10 endless pages: not scanned", r.scanned === false, String(r.scanned));
  check("10 endless pages: reason coverage_unproven", r.reason === "coverage_unproven", r.reason);
  check("10 endless pages: detail names the page cap", String(r.detail || "").includes(`page_cap_${EXPECTED_MAX_PAGES}`), String(r.detail));
  check("10 endless pages: exactly MAX_PAGES reads", fetchFn.calls() === EXPECTED_MAX_PAGES, String(fetchFn.calls()));
}

// --- 11. Sort validation: sentAt is rejected before any fetch ---
{
  backstopResetLedgerCache();
  const fetchFn = makePagedFetch({ FIRST: { nodes: [PRESTOP_SPORTS], hasNextPage: false, endCursor: null } });
  const { env } = makeEnv(fetchFn);
  const bad = await bufferLedgerRead(env, { channelIds: [SPORTS_CH], sort: [{ field: "sentAt", direction: "desc" }], fetchFn });
  check("11 sentAt sort: not ok", bad.ok === false, String(bad.ok));
  check("11 sentAt sort: detail names sort_rejected", String(bad.detail || "").startsWith("sort_rejected:sentAt"), String(bad.detail));
  check("11 sentAt sort: zero fetches", fetchFn.calls() === 0, String(fetchFn.calls()));
}

console.log(`\n=== DONE: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);
