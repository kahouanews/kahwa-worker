// test-page-post-var-absent-report-2026-12-09.mjs — Q-044 (W7-W1-N1)
// Var-absent reporting test (unified design §6 V6) + /slot-state var_state
// field test (V8).
//
// - `pagePostVarState(raw)` maps every raw value to the 5-state vocabulary:
//   absent / empty / present_true / present_false / present_other.
// - /slot-state reports `var_state` + `varAbsent` per page, and `enabled`
//   (post_enabled) still equals the §2.2 matrix for every var state.
// - /health reports `anyPostVarAbsent` + the absent-page list, keyed off
//   var_state in {absent, empty} (§4 row 4 note).
//
//   node test-page-post-var-absent-report-2026-12-09.mjs   (exit 0 = all pass)
import { pagePostEnabled, pagePostVarState } from "./worker.js";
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
const VAR_STATE = {
  missing: "absent", "": "empty", "true": "present_true", "false": "present_false",
  "1": "present_other", yes: "present_other", TRUE: "present_other", " true": "present_other",
};
const EXPECTED_ENABLED = {
  haya:   { missing: false, "": false, "true": true, "false": false, "1": false, yes: false, TRUE: false, " true": false },
  news:   { missing: false, "": false, "true": true, "false": false, "1": false, yes: false, TRUE: false, " true": false },
  sports: { missing: false, "": false, "true": true, "false": false, "1": false, yes: false, TRUE: false, " true": false },
};
const key = (v) => (v === undefined ? "missing" : v);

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
    },
    ...vars,
  };
}

const ctx = { waitUntil(p) { if (p && typeof p.catch === "function") p.catch(() => {}); } };

async function callPath(env, path) {
  const req = new Request(`https://worker.test${path}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${GLUE_KEY}` },
  });
  const res = await worker.fetch(req, env, ctx);
  return { status: res.status, body: await res.json().catch(() => null) };
}

// ---- V6: the pure helper mapping ----
for (const v of STATES) {
  check(`pagePostVarState(${JSON.stringify(v)}) -> ${VAR_STATE[key(v)]}`,
    pagePostVarState(v) === VAR_STATE[key(v)]);
}
check('pagePostVarState("False") -> present_other', pagePostVarState("False") === "present_other");
check('pagePostVarState(" false ") -> present_other', pagePostVarState(" false ") === "present_other");

// ---- V8: /slot-state var_state + post_enabled over all 24 cells ----
for (const page of ["haya", "news", "sports"]) {
  for (const v of STATES) {
    const env = mockEnv();
    if (v !== undefined) env[VAR[page]] = v;
    const r = await callPath(env, `/slot-state?date=${DATE}&slot=1&page=${page}`);
    check(`/slot-state ${page} var=${JSON.stringify(v)} -> var_state ${VAR_STATE[key(v)]}`,
      r.body?.var_state === VAR_STATE[key(v)], JSON.stringify(r.body));
    check(`/slot-state ${page} var=${JSON.stringify(v)} -> varAbsent ${VAR_STATE[key(v)] === "absent"}`,
      r.body?.varAbsent === (VAR_STATE[key(v)] === "absent"), JSON.stringify(r.body));
    check(`/slot-state ${page} var=${JSON.stringify(v)} -> post_enabled ${EXPECTED_ENABLED[page][key(v)]}`,
      r.body?.post_enabled === EXPECTED_ENABLED[page][key(v)] && r.body?.post_enabled === pagePostEnabled(env, page),
      JSON.stringify(r.body));
  }
}

// ---- V6: /health roll-up ----
// NEWS absent, the other two present -> flagged, lists ["news"] only.
{
  const env = mockEnv({ HAYA_POST_ENABLED: "true", SPORTS_POST_ENABLED: "false" });
  const r = await callPath(env, "/health");
  check("/health NEWS absent -> anyPostVarAbsent true",
    r.body?.anyPostVarAbsent === true, JSON.stringify(r.body));
  check('/health NEWS absent -> postVarAbsentPages ["news"]',
    JSON.stringify(r.body?.postVarAbsentPages) === JSON.stringify(["news"]), JSON.stringify(r.body));
}
// All three present -> no flag, empty list.
{
  const env = mockEnv({ HAYA_POST_ENABLED: "true", NEWS_POST_ENABLED: "false", SPORTS_POST_ENABLED: "false" });
  const r = await callPath(env, "/health");
  check("/health all vars present -> anyPostVarAbsent false",
    r.body?.anyPostVarAbsent === false, JSON.stringify(r.body));
  check("/health all vars present -> postVarAbsentPages []",
    JSON.stringify(r.body?.postVarAbsentPages) === JSON.stringify([]), JSON.stringify(r.body));
}
// Blanked var counts as absent for alarming (§4 row 4 note).
{
  const env = mockEnv({ HAYA_POST_ENABLED: "", NEWS_POST_ENABLED: "false", SPORTS_POST_ENABLED: "false" });
  const r = await callPath(env, "/health");
  check("/health HAYA blanked -> anyPostVarAbsent true",
    r.body?.anyPostVarAbsent === true, JSON.stringify(r.body));
  check('/health HAYA blanked -> postVarAbsentPages ["haya"]',
    JSON.stringify(r.body?.postVarAbsentPages) === JSON.stringify(["haya"]), JSON.stringify(r.body));
  const s = await callPath(env, `/slot-state?date=${DATE}&slot=1&page=haya`);
  check("/slot-state HAYA blanked -> var_state empty (distinct from absent), varAbsent false",
    s.body?.var_state === "empty" && s.body?.varAbsent === false, JSON.stringify(s.body));
}
// All three deleted -> all three listed.
{
  const env = mockEnv();
  const r = await callPath(env, "/health");
  check("/health all vars absent -> anyPostVarAbsent true",
    r.body?.anyPostVarAbsent === true, JSON.stringify(r.body));
  check('/health all vars absent -> postVarAbsentPages ["news","sports","haya"] (PAGES order)',
    JSON.stringify(r.body?.postVarAbsentPages) === JSON.stringify(["news", "sports", "haya"]), JSON.stringify(r.body));
}

console.log(`\n# pass ${passed}`);
console.log(`# fail ${failed}`);
process.exit(failed > 0 ? 1 : 0);
