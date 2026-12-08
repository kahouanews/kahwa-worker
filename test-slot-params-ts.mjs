// test-slot-params-ts.mjs — parseSlotParams: `ts` + default-date tests.
//
// What it proves (GLUE.md §3.3): cron-job.org offers NO date variable —
// only %cjo:unixtime% and %cjo:uuid4% — so the 24 /slot-check jobs cannot
// pass a hardcoded date. After this change a check job can call
//   GET /slot-check?ts=%cjo:unixtime%&slot=N&page=<page>
// or omit the date entirely (today's Algiers date is used).
//
// Runs against the real fetch() handler with a mock KV + mock glue key:
// no network, no real secrets, nothing is posted (/slot-state is
// read-only; /slot-check runs DRY_RUN=true, so the backup it starts
// is a dry-run — the per-page Haya refusal was removed, runSlot
// step 3b is the single gate).
//   node test-slot-params-ts.mjs   (exit 0 = all pass)
import worker from "./worker.js";

const GLUE_KEY = "test-glue-key";

function mockEnv() {
  const store = new Map();
  return {
    KAHWA_GLUE_TRIGGER_KEY: GLUE_KEY,
    PUBLISHING_ENABLED: "false",
    DRY_RUN: "true",
    WORKER_ENABLED: "true",
    KAHWA_STATE: {
      async get(key, type) {
        const v = store.get(key);
        if (v === undefined) return null;
        return type === "json" ? JSON.parse(v) : v;
      },
      async put(key, value) { store.set(key, value); },
      async delete(key) { store.delete(key); },
    },
  };
}

const ctx = { waitUntil(p) { if (p && typeof p.catch === "function") p.catch(() => {}); } };
const env = mockEnv();

async function call(path, auth = true) {
  const req = new Request(`https://worker.test${path}`, {
    headers: auth ? { Authorization: `Bearer ${GLUE_KEY}` } : {},
  });
  const res = await worker.fetch(req, env, ctx);
  return { status: res.status, body: await res.json().catch(() => null) };
}

const algiersToday = () => new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 10);

// %cjo:unixtime% is seconds. 2026-11-13 08:30 CET = 07:30 UTC.
const TS_2026_11_13_0830_CET = Date.UTC(2026, 10, 13, 7, 30, 0) / 1000;
// 2026-11-13 00:30 CET = 2026-11-12 23:30 UTC: UTC date is the 12th,
// Algiers date is the 13th — the timezone edge the contract cares about.
const TS_2026_11_13_0030_CET = Date.UTC(2026, 10, 12, 23, 30, 0) / 1000;

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

// 1. Explicit date still works (pre-existing behaviour).
{
  const r = await call("/slot-state?date=2026-11-08&slot=3&page=news");
  check("explicit date kept", r.status === 200 && r.body.date === "2026-11-08" && r.body.slot === 3, JSON.stringify(r));
}
// 2. ts (seconds) resolves to the Algiers date of that instant.
{
  const r = await call(`/slot-state?ts=${TS_2026_11_13_0830_CET}&slot=3&page=news`);
  check("ts seconds -> Algiers date", r.status === 200 && r.body.date === "2026-11-13", JSON.stringify(r));
}
// 3. ts in milliseconds is accepted too.
{
  const r = await call(`/slot-state?ts=${TS_2026_11_13_0830_CET * 1000}&slot=3&page=sports`);
  check("ts milliseconds -> Algiers date", r.status === 200 && r.body.date === "2026-11-13", JSON.stringify(r));
}
// 4. No date and no ts defaults to today's Algiers date.
{
  const r = await call("/slot-state?slot=3&page=news");
  check("no date/ts -> today (Algiers)", r.status === 200 && r.body.date === algiersToday(), JSON.stringify(r));
}
// 5. Explicit date wins over ts.
{
  const r = await call(`/slot-state?date=2026-11-08&ts=${TS_2026_11_13_0830_CET}&slot=3&page=news`);
  check("date wins over ts", r.status === 200 && r.body.date === "2026-11-08", JSON.stringify(r));
}
// 6. Bad ts fails loudly (400), never silently resolves to a wrong slot.
{
  const r = await call("/slot-state?ts=abc&slot=3&page=news");
  check("bad ts -> 400", r.status === 400 && /ts/.test(r.body?.error || ""), JSON.stringify(r));
}
{
  const r = await call("/slot-state?ts=0&slot=3&page=news");
  check("ts=0 -> 400", r.status === 400, JSON.stringify(r));
}
// 7. Timezone edge: 00:30 CET is the previous UTC day but the same Algiers day.
{
  const r = await call(`/slot-state?ts=${TS_2026_11_13_0030_CET}&slot=3&page=news`);
  check("ts 00:30 CET -> Algiers date (not UTC date)", r.status === 200 && r.body.date === "2026-11-13", JSON.stringify(r));
}
// 8. Bad explicit date is still rejected.
{
  const r = await call("/slot-state?date=11-08-2026&slot=3&page=news");
  check("bad date format -> 400", r.status === 400, JSON.stringify(r));
}
// 9. Slot/page validation is unchanged. SLOT_COUNT is 12 live
// (worker.js:92), so slot 9 is valid — the boundary is now 13.
{
  const r = await call("/slot-state?date=2026-11-08&slot=9&page=news");
  check("slot 9 valid (SLOT_COUNT=12)", r.status === 200 && r.body.slot === 9, JSON.stringify(r));
}
{
  const r = await call("/slot-state?date=2026-11-08&slot=13&page=news");
  check("slot 13 -> 400", r.status === 400, JSON.stringify(r));
}
{
  const r = await call("/slot-state?date=2026-11-08&slot=3&page=foo");
  check("bad page -> 400", r.status === 400, JSON.stringify(r));
}
// 10. The check-job path itself: /slot-check with ts only (Haya).
// The Haya refusal was removed (worker.js:18660-18673: "No per-page
// skip here: runSlot step 3b (HAYA_POST_ENABLED) is the single
// gate"), so with DRY_RUN=true the check starts a backup dry-run
// instead of returning backup-skipped-haya-no-publish.
{
  const r = await call(`/slot-check?ts=${TS_2026_11_13_0830_CET}&slot=3&page=haya`);
  check("slot-check ts-only (haya)", r.status === 200 && r.body.date === "2026-11-13" && r.body.status === "backup-dry-run-started", JSON.stringify(r));
}
// 11. The check-job path with no date at all defaults to today.
{
  const r = await call("/slot-check?slot=3&page=haya");
  check("slot-check no date (haya) -> today", r.status === 200 && r.body.date === algiersToday(), JSON.stringify(r));
}
// 12. Auth still enforced on the touched endpoints.
{
  const r = await call("/slot-state?slot=3&page=news", false);
  check("no auth -> 401", r.status === 401, JSON.stringify(r));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
