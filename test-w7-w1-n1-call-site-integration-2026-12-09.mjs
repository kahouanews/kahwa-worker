// test-w7-w1-n1-call-site-integration-2026-12-09.mjs — Q-044 (W7-W1-N1)
// Call-site integration (unified design §6 V7): stub env to each of the
// 8 var states for each page and exercise every §3 call site offline —
// runSlot gates, runBurst gates, runDeskPost gate, breaking gate, D1 scan,
// /slot-state. For every call site the page-enabled decision must equal
// the §2.2 matrix. A single disagreement means a hidden reader exists.
//
// Enabled cells are proven by gate-passage: global fetch is stubbed to
// throw STUB_FETCH_REACHED, so a call that reaches the pick/fetch phase
// either returns a non-gate reason or throws the stub error — either way
// it demonstrably passed the gate. Stopped cells return the gate-skip
// reason before any fetch. No network is touched.
//
//   node test-w7-w1-n1-call-site-integration-2026-12-09.mjs
//   (exit 0 = all pass)
import { pagePostEnabled, runSlot, runBurst, runDeskPost, runBreaking, backstopGateLeakScan } from "./worker.js";
import worker from "./worker.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const GLUE_KEY = "test-glue-key";
const DATE = "2026-12-09";
const VAR = { haya: "HAYA_POST_ENABLED", news: "NEWS_POST_ENABLED", sports: "SPORTS_POST_ENABLED" };
const STATES = [undefined, "", "true", "false", "1", "yes", "TRUE", " true"];
const EXPECTED_ENABLED = {
  haya:   { missing: false, "": false, "true": true, "false": false, "1": false, yes: false, TRUE: false, " true": false },
  news:   { missing: false, "": false, "true": true, "false": false, "1": false, yes: false, TRUE: false, " true": false },
  sports: { missing: false, "": false, "true": true, "false": false, "1": false, yes: false, TRUE: false, " true": false },
};
const key = (v) => (v === undefined ? "missing" : v);
const SKIP_REASON = { haya: "haya-no-publish", news: "news-no-publish", sports: "sports-no-publish" };

// The gate sits BEFORE any fetch on every path under test: a throw from
// this stub proves the call passed its gate.
globalThis.fetch = async () => { throw new Error("STUB_FETCH_REACHED"); };

function mockEnv(vars = {}) {
  const store = new Map();
  return {
    store,
    KAHWA_GLUE_TRIGGER_KEY: GLUE_KEY,
    KAHWA_STATE: {
      async get(k, type) {
        const v = store.get(k);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(k, value) { store.set(k, String(value)); },
      async delete(k) { store.delete(k); },
      async list() { return { keys: [], list_complete: true }; },
    },
    ...vars,
  };
}

const ctx = { waitUntil(p) { if (p && typeof p.catch === "function") p.catch(() => {}); } };

// Gate-passage probe: `fn` either returns a non-gate result or throws
// past the gate (the fetch stub). A gate-skip return is a failure when
// the page is enabled; a non-skip return/throw is a failure when stopped.
async function expectGate(page, v, label, fn, skipPred) {
  const wantEnabled = EXPECTED_ENABLED[page][key(v)];
  try {
    const r = await fn();
    const skipped = skipPred(r);
    check(`${label} ${page} var=${JSON.stringify(v)} -> ${wantEnabled ? "gate passed" : "gate skipped"}`,
      wantEnabled ? !skipped : skipped, JSON.stringify(r)?.slice(0, 300));
  } catch (e) {
    check(`${label} ${page} var=${JSON.stringify(v)} -> ${wantEnabled ? "gate passed (threw past gate)" : "gate skipped"}`,
      wantEnabled, `threw ${String(e && e.message).slice(0, 120)}`);
  }
}

for (const page of ["haya", "news", "sports"]) {
  for (const v of STATES) {
    const vars = {};
    if (v !== undefined) vars[VAR[page]] = v;
    // runSlot gates (3b/3c/3d)
    await expectGate(page, v, "runSlot", () => runSlot(mockEnv(vars), page, 1, 1, DATE),
      (r) => r && r.reason === SKIP_REASON[page]);
    // runBurst gates
    await expectGate(page, v, "runBurst", () => runBurst(mockEnv(vars), page, DATE, 1),
      (r) => r && r.reason === SKIP_REASON[page]);
  }
}

// runDeskPost gate (news only)
for (const v of STATES) {
  const vars = {};
  if (v !== undefined) vars.NEWS_POST_ENABLED = v;
  await expectGate("news", v, "runDeskPost",
    () => runDeskPost(mockEnv(vars), "news", DATE, "desk", "msg", "https://example.test/x", "idem-1", DATE, "story-1"),
    (r) => r && r.body && r.body.reason === "news-no-publish");
}

// runBreaking gate (sports only; BREAKING_ENABLED must be on to reach it)
for (const v of STATES) {
  const vars = { BREAKING_ENABLED: "true" };
  if (v !== undefined) vars.SPORTS_POST_ENABLED = v;
  await expectGate("sports", v, "runBreaking",
    () => runBreaking(mockEnv(vars), { preview: false }),
    (r) => r && r.reason === "sports-no-publish");
}

// D1 scan: pages list + var_absent marker. The other two pages are pinned
// to explicit "false" so only the page under test varies.
for (const page of ["haya", "news", "sports"]) {
  for (const v of STATES) {
    const vars = {};
    for (const p of ["haya", "news", "sports"]) vars[VAR[p]] = "false";
    if (v === undefined) delete vars[VAR[page]];
    else vars[VAR[page]] = v;
    const env = mockEnv(vars);
    const res = await backstopGateLeakScan(env, { nowMs: Date.now(), force: true });
    const wantEnabled = EXPECTED_ENABLED[page][key(v)];
    const inStopped = res.pages.includes(page);
    check(`D1 scan ${page} var=${JSON.stringify(v)} -> ${wantEnabled ? "not stopped" : "stopped"}`,
      inStopped === !wantEnabled, JSON.stringify({ pages: res.pages, var_absent: res.var_absent }));
    const wantAbsent = v === undefined || v === "";
    check(`D1 scan ${page} var=${JSON.stringify(v)} -> var_absent ${wantAbsent ? "lists page" : "omits page"}`,
      res.var_absent.includes(page) === wantAbsent, JSON.stringify(res.var_absent));
  }
}

// /slot-state: post_enabled + var_state over all 24 cells (mirrors V8's
// field checks; here the point is the call-site decision agrees).
for (const page of ["haya", "news", "sports"]) {
  for (const v of STATES) {
    const vars = {};
    if (v !== undefined) vars[VAR[page]] = v;
    const env = mockEnv(vars);
    const req = new Request(`https://worker.test/slot-state?date=${DATE}&slot=1&page=${page}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${GLUE_KEY}` },
    });
    const res = await worker.fetch(req, env, ctx);
    const body = await res.json().catch(() => null);
    const wantEnabled = EXPECTED_ENABLED[page][key(v)];
    check(`/slot-state ${page} var=${JSON.stringify(v)} -> post_enabled ${wantEnabled}`,
      body?.post_enabled === wantEnabled && body?.post_enabled === pagePostEnabled(env, page),
      JSON.stringify(body));
  }
}

console.log(`\n# pass ${passed}`);
console.log(`# fail ${failed}`);
process.exit(failed > 0 ? 1 : 0);
