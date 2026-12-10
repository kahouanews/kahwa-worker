// test-o-new2-worker-post-enabled-2026-12-06.mjs — O-NEW2 worker follow-up:
// GET /slot-state carries `post_enabled` (bool) on BOTH response objects
// (missing slot + slot with a record), computed with runSlot steps
// 3b/3c/3d per-page defaults: haya false / news false / sports false.
// Q-044 (W7-W1-N1, 9 Dec 2026): the News default flipped "true" -> "false",
// so a missing/blanked NEWS_POST_ENABLED now reports post_enabled false.
// This test pinned the old news default in two checks; both are updated
// here (the design's V3 list named only the truth-table test — this file
// is the third shipped pin of the old default, found at implementation time).
// Deliberately computed via pagePostEnabled() (BACKSTOP-D1-ALIGN: the
// single source of truth). The old backstopPageStopped() treated a
// missing var as enabled for every page, which disagreed with step 3b
// for haya/sports; it was deleted by that fix.
// Run: node test-o-new2-worker-post-enabled-2026-12-06.mjs (exit 0 = all pass)
import worker from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const GLUE_KEY = "test-glue-key";
const DATE = "2026-12-06";
const slotKey = (page, date, slot) => `slot:${page}:${date}:${slot}`;

// Legacy KV path only (no SLOT_CLAIM_DO binding): the field is computed
// before the state branch, so both response objects are exercised here;
// the DO path only changes `state`, never the computation.
function mockEnv(vars = {}) {
  const store = new Map();
  return {
    store,
    KAHWA_GLUE_TRIGGER_KEY: GLUE_KEY,
    KAHWA_STATE: {
      async get(key, type) {
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) { store.set(key, String(value)); },
      async delete(key) { store.delete(key); },
    },
    ...vars,
  };
}

const ctx = { waitUntil(p) { if (p && typeof p.catch === "function") p.catch(() => {}); } };

async function call(env, path, opts = {}) {
  const req = new Request(`https://worker.test${path}`, {
    method: opts.method || "GET",
    headers: { Authorization: `Bearer ${GLUE_KEY}`, ...(opts.headers || {}) },
    body: opts.body,
  });
  const res = await worker.fetch(req, env, ctx);
  return { status: res.status, body: await res.json().catch(() => null) };
}

// ============ Missing branch: step-3b defaults (var absent) ============
{
  const env = mockEnv();
  const haya = await call(env, `/slot-state?date=${DATE}&slot=1&page=haya`);
  check("missing + haya + var absent -> post_enabled false (step 3b default)", haya.body?.status === "missing" && haya.body?.post_enabled === false, JSON.stringify(haya.body));
  const news = await call(env, `/slot-state?date=${DATE}&slot=1&page=news`);
  check("missing + news + var absent -> post_enabled false (Q-044 step 3c default)", news.body?.status === "missing" && news.body?.post_enabled === false, JSON.stringify(news.body));
  const sports = await call(env, `/slot-state?date=${DATE}&slot=1&page=sports`);
  check("missing + sports + var absent -> post_enabled false (step 3d default)", sports.body?.status === "missing" && sports.body?.post_enabled === false, JSON.stringify(sports.body));
}

// ============ Missing branch: var overrides ============
{
  const env = mockEnv({ HAYA_POST_ENABLED: "true", NEWS_POST_ENABLED: "false", SPORTS_POST_ENABLED: "true" });
  const haya = await call(env, `/slot-state?date=${DATE}&slot=2&page=haya`);
  check("missing + haya + var true -> post_enabled true", haya.body?.post_enabled === true, JSON.stringify(haya.body));
  const news = await call(env, `/slot-state?date=${DATE}&slot=2&page=news`);
  check("missing + news + var false -> post_enabled false", news.body?.post_enabled === false, JSON.stringify(news.body));
  const sports = await call(env, `/slot-state?date=${DATE}&slot=2&page=sports`);
  check("missing + sports + var true -> post_enabled true", sports.body?.post_enabled === true, JSON.stringify(sports.body));
}

// ============ Missing branch: non-"true" values are not enabled ============
{
  const env = mockEnv({ HAYA_POST_ENABLED: "1", NEWS_POST_ENABLED: "yes" });
  const haya = await call(env, `/slot-state?date=${DATE}&slot=3&page=haya`);
  check("missing + haya + var '1' -> post_enabled false (strict 'true')", haya.body?.post_enabled === false, JSON.stringify(haya.body));
  const news = await call(env, `/slot-state?date=${DATE}&slot=3&page=news`);
  check("missing + news + var 'yes' -> post_enabled false (strict 'true')", news.body?.post_enabled === false, JSON.stringify(news.body));
}

// ============ State branch: field rides alongside the record ============
{
  const env = mockEnv();
  env.store.set(slotKey("haya", DATE, 4), JSON.stringify({ page: "haya", status: "claimed", leg: "worker", updated_utc: Date.now() - 5 * 60 * 1000 }));
  const haya = await call(env, `/slot-state?date=${DATE}&slot=4&page=haya`);
  check("claimed + haya + var absent -> post_enabled false, record intact", haya.body?.status === "claimed" && haya.body?.post_enabled === false && haya.body?.leg === "worker", JSON.stringify(haya.body));

  env.store.set(slotKey("news", DATE, 4), JSON.stringify({ page: "news", status: "claimed", leg: "worker", updated_utc: Date.now() - 5 * 60 * 1000 }));
  const news = await call(env, `/slot-state?date=${DATE}&slot=4&page=news`);
  check("claimed + news + var absent -> post_enabled false, record intact (Q-044)", news.body?.status === "claimed" && news.body?.post_enabled === false && news.body?.leg === "worker", JSON.stringify(news.body));

  env.store.set(slotKey("sports", DATE, 4), JSON.stringify({ page: "sports", status: "claimed", leg: "worker", updated_utc: Date.now() - 5 * 60 * 1000 }));
  const sports = await call(env, `/slot-state?date=${DATE}&slot=4&page=sports`);
  check("claimed + sports + var absent -> post_enabled false, record intact", sports.body?.status === "claimed" && sports.body?.post_enabled === false && sports.body?.leg === "worker", JSON.stringify(sports.body));
}
{
  const env = mockEnv({ HAYA_POST_ENABLED: "true" });
  env.store.set(slotKey("haya", DATE, 5), JSON.stringify({ page: "haya", status: "claimed", leg: "worker", updated_utc: Date.now() - 5 * 60 * 1000 }));
  const haya = await call(env, `/slot-state?date=${DATE}&slot=5&page=haya`);
  check("claimed + haya + var true -> post_enabled true", haya.body?.status === "claimed" && haya.body?.post_enabled === true, JSON.stringify(haya.body));
}

// ============ Type: always a real boolean (the haya gate treats a
// non-bool post_enabled as dormant, never as stopped) ============
{
  const env = mockEnv({ HAYA_POST_ENABLED: "true", NEWS_POST_ENABLED: "false", SPORTS_POST_ENABLED: "false" });
  for (const page of ["haya", "news", "sports"]) {
    const r = await call(env, `/slot-state?date=${DATE}&slot=6&page=${page}`);
    check(`post_enabled is boolean for ${page}`, typeof r.body?.post_enabled === "boolean", JSON.stringify(r.body));
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
