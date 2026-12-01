// kahwa-watchdog runSlot must not close on a FAILED run (brief kahwa-worker-wk-watchdog-F03,
// branch fix-everything/w26-wk-watchdog-F03).
// hermes.yml is a run-only slot with any:true: a completed run with conclusion "failure" counted
// as good and closed the slot as "ran". Only a genuinely successful run may close it; a failed
// run falls through to re-dispatch (and a human issue at the cut-off).
// Drives the real tick() with stubbed GitHub runs. No live calls.
// Run: node tests/test-fix-w26-watchdog-f03.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { wd, mockEnv, ghFetchStub, withFetch } from "./w26-watchdog-harness.mjs";

const NOW = Date.UTC(2026, 11, 1, 13, 0); // inside the hermes window (03:30-20:00 UTC)
const SEED = { "wd:state": JSON.stringify({ issues: {}, daily: "2026-12-01" }) };

async function tickWithHermesRun(conclusion) {
  const env = mockEnv({ ghPat: true, seed: { ...SEED } });
  const run = { id: 101, status: "completed", conclusion, created_at: "2026-12-01T11:00:00Z", html_url: "https://example.com/101" };
  let out;
  await withFetch(ghFetchStub({ runsByWf: { "hermes.yml": [run] } }), async () => {
    out = await wd.tick(env, { now: NOW, dry: false });
  });
  return out;
}

test("failed hermes run does NOT close the slot; it re-dispatches instead", async () => {
  const r = await tickWithHermesRun("failure");
  assert.equal(r.st.ghs.hermes.closed, undefined, "a failed run must not close the slot as ran");
  assert.equal(r.st.ghs.hermes.n, 1, "watchdog re-dispatches after a failed run");
  assert.match(r.ctx.bulletins.hermes.dispatch, /^204/, "re-dispatch accepted");
  assert.equal(r.ctx.bulletins.hermes.ok, undefined);
});

test("successful hermes run still closes the slot as ran", async () => {
  const r = await tickWithHermesRun("success");
  assert.equal(r.st.ghs.hermes.closed, "ran");
  assert.equal(r.ctx.bulletins.hermes.ok, 101);
});

test("cancelled hermes run does NOT close the slot either", async () => {
  const r = await tickWithHermesRun("cancelled");
  assert.equal(r.st.ghs.hermes.closed, undefined);
});
