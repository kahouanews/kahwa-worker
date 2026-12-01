// kahwa-watchdog periodic() must require a recent SUCCESSFUL run (brief kahwa-worker-wk-watchdog-F04,
// branch fix-everything/w26-wk-watchdog-F04).
// publish-health liveness was judged by recency only: a run that failed/cancelled/timed out still
// counted as alive, so the mutual watch could be broken while the watchdog believed it healthy.
// A recent failed run now triggers a re-dispatch (within the existing max/day cap); a run still
// in progress still waits; a recent successful run still counts as alive.
// Drives the real tick() with stubbed GitHub runs. No live calls.
// Run: node tests/test-fix-w26-watchdog-f04.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { wd, mockEnv, ghFetchStub, withFetch } from "./w26-watchdog-harness.mjs";

const NOW = Date.UTC(2026, 11, 1, 13, 0);
const SEED = { "wd:state": JSON.stringify({ issues: {}, daily: "2026-12-01" }) };

async function tickWithPublishHealthRun(run) {
  const env = mockEnv({ ghPat: true, seed: { ...SEED } });
  let out;
  await withFetch(ghFetchStub({ runsByWf: { "publish-health.yml": run ? [run] : [] } }), async () => {
    out = await wd.tick(env, { now: NOW, dry: false });
  });
  return out;
}

test("recent FAILED publish-health run -> re-dispatch, not counted as alive", async () => {
  const r = await tickWithPublishHealthRun({ id: 201, status: "completed", conclusion: "failure", created_at: "2026-12-01T12:00:00Z" });
  assert.equal(r.st.ghs["publish-health"].n, 1, "failed run must trigger a re-dispatch");
  assert.match(r.ctx.bulletins["publish-health"].dispatch, /^204 stale/);
});

test("recent SUCCESSFUL publish-health run -> alive, no dispatch", async () => {
  const r = await tickWithPublishHealthRun({ id: 202, status: "completed", conclusion: "success", created_at: "2026-12-01T12:00:00Z" });
  assert.equal(r.st.ghs["publish-health"], undefined, "a recent green run needs no dispatch");
  assert.equal(r.ctx.bulletins["publish-health"].last, "2026-12-01T12:00:00Z");
});

test("publish-health run still in progress -> wait, no dispatch", async () => {
  const r = await tickWithPublishHealthRun({ id: 203, status: "in_progress", conclusion: null, created_at: "2026-12-01T12:50:00Z" });
  assert.equal(r.st.ghs["publish-health"], undefined, "a running job is not stale");
});

test("no publish-health run at all -> dispatch as before", async () => {
  const r = await tickWithPublishHealthRun(null);
  assert.equal(r.st.ghs["publish-health"].n, 1);
});
