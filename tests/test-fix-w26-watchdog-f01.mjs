// kahwa-watchdog slot-closure human alerts must survive past one tick (brief kahwa-worker-wk-watchdog-F01,
// branch fix-everything/w26-wk-watchdog-F01).
// Drives the real tick() with stubbed fetch + in-memory KV. No live calls.
// Run: node tests/test-fix-w26-watchdog-f01.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { wd, mockEnv, readState, ghFetchStub, withFetch } from "./w26-watchdog-harness.mjs";

const T1 = Date.UTC(2026, 11, 1, 13, 0); // Tue 1 Dec 2026 13:00 UTC: past the morning (11:00) + fixtures (12:30) cut-offs
const T2 = T1 + 30 * 60e3;

// Alert channel fails (alert.yml dispatch 500, no Resend key), so `notified` is never set.
test("slot-closure human alerts stay in state on the next tick and are re-alerted", async () => {
  const env = mockEnv({ ghPat: true, seed: { "wd:state": JSON.stringify({ issues: {}, daily: "2026-12-01" }) } });
  const fetchStub = ghFetchStub({ alertStatus: 500 });
  let first1;
  await withFetch(fetchStub, async () => {
    const r1 = await wd.tick(env, { now: T1, dry: false });
    assert.ok(r1.st.issues.bulletin_morning_failed, "morning failure raised on the closing tick");
    assert.ok(r1.st.issues.bulletin_fixtures_failed, "fixtures failure raised on the closing tick");
    assert.equal(r1.st.issues.bulletin_fixtures_failed.human, true);
    assert.equal(r1.st.issues.bulletin_fixtures_failed.notified, null, "failed alert dispatch sets no notified");
    first1 = r1.st.issues.bulletin_fixtures_failed.first;
    // Persisted state (tick writes wd:state) must hold the issues too.
    assert.ok(readState(env).issues.bulletin_fixtures_failed);
  });
  await withFetch(fetchStub, async () => {
    const r2 = await wd.tick(env, { now: T2, dry: false });
    // The slot is closed now (slotDay returns early), so without the fix the issue evaporates.
    assert.ok(r2.st.issues.bulletin_fixtures_failed, "fixtures failure still visible one tick later");
    assert.ok(r2.st.issues.bulletin_morning_failed, "morning failure still visible one tick later");
    assert.equal(r2.st.issues.bulletin_fixtures_failed.first, first1, "first-seen timestamp preserved");
    assert.equal(r2.st.issues.bulletin_fixtures_failed.notified, null, "still undelivered, still due for retry");
    assert.ok(readState(env).issues.bulletin_fixtures_failed);
  });
});

test("once the alert is delivered, the issue may leave the state", async () => {
  const env = mockEnv({ ghPat: true, seed: { "wd:state": JSON.stringify({ issues: {}, daily: "2026-12-01" }) } });
  await withFetch(ghFetchStub({ alertStatus: 204 }), async () => {
    const r1 = await wd.tick(env, { now: T1, dry: false });
    assert.ok(r1.st.issues.bulletin_fixtures_failed.notified, "successful dispatch marks notified");
  });
  await withFetch(ghFetchStub({ alertStatus: 204 }), async () => {
    const r2 = await wd.tick(env, { now: T2, dry: false });
    assert.equal(r2.st.issues.bulletin_fixtures_failed, undefined, "delivered alert does not linger forever");
  });
});
