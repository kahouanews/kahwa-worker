// kahwa-watchdog stale cut-off must alert when dispatches were accepted but no run ever
// materialized (brief kahwa-worker-wk-watchdog-F06, branch fix-everything/w26-wk-watchdog-F06).
// `never` was true only when no dispatch was ever attempted (rec.n === 0). If the watchdog
// dispatched (204) one or more times but GitHub never started a run, the slot closed as
// "cutoff" with the misleading reason "runs finished without a post" and NO human alert.
// That third case must raise the same human alert as the other two.
// Drives the real tick() over two ticks with stubbed GitHub runs. No live calls.
// Run: node tests/test-fix-w26-watchdog-f06.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { wd, mockEnv, ghFetchStub, withFetch } from "./w26-watchdog-harness.mjs";

const T1 = Date.UTC(2026, 11, 1, 11, 0); // inside the fixtures window (10:45-12:30 UTC): dispatch happens
const T2 = Date.UTC(2026, 11, 1, 13, 0); // past the fixtures + morning cut-offs
const SEED = { "wd:state": JSON.stringify({ issues: {}, daily: "2026-12-01" }) };

test("dispatched but no run ever started -> human alert at the cut-off, honest reason", async () => {
  const env = mockEnv({ ghPat: true, seed: { ...SEED } });
  const stub = ghFetchStub({}); // every runs list is empty; every dispatch is accepted (204)
  await withFetch(stub, async () => {
    const r1 = await wd.tick(env, { now: T1, dry: false });
    assert.equal(r1.st.ghs.fixtures.n, 1, "tick 1 dispatches the fixtures slot");
  });
  await withFetch(stub, async () => {
    const r2 = await wd.tick(env, { now: T2, dry: false });
    assert.equal(r2.st.ghs.fixtures.closed, "cutoff");
    const issue = r2.st.issues.bulletin_fixtures_failed;
    assert.ok(issue, "a dispatch-accepted-but-no-run slot must raise a human alert");
    assert.equal(issue.human, true);
    assert.match(issue.msg, /dispatched 1 time\(s\) but GitHub never started a run/);
    assert.doesNotMatch(issue.msg, /runs finished without a post/);
    assert.ok(r2.st.issues.bulletin_morning_failed, "same for the morning slot");
  });
});

test("never dispatched at all -> alert keeps the original wording", async () => {
  const env = mockEnv({ ghPat: true, seed: { ...SEED } });
  const r = await withFetch(ghFetchStub({}), () => wd.tick(env, { now: T2, dry: false }));
  const issue = r.st.issues.bulletin_fixtures_failed;
  assert.ok(issue, "no dispatch ever attempted still alerts");
  assert.match(issue.msg, /GitHub never started a run \(schedule \+ dispatches\)/);
});
