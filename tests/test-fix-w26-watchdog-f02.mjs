// kahwa-watchdog publisher-health retry failure must fail closed (brief kahwa-worker-wk-watchdog-F02,
// branch fix-everything/w26-wk-watchdog-F02).
// First /health read finds a real issue, the confirmation re-read throws: the first read's issues
// must be kept (and goalbot_unreachable recorded), not discarded as F = {}.
// Drives the real tick() with stubbed GOAL.fetch. No live calls. Each test waits out the real
// 8 s confirmation-retry delay.
// Run: node tests/test-fix-w26-watchdog-f02.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { wd, mockEnv } from "./w26-watchdog-harness.mjs";

const NOW = Date.UTC(2026, 11, 1, 13, 0);
const BAD = { kv: {}, buffer: { ch: { isDisconnected: true } } };
const GOOD = { kv: {} };

function envWithHealth(reads) {
  let n = 0;
  return mockEnv({
    seed: { "wd:state": JSON.stringify({ issues: {}, daily: "2026-12-01" }) },
    extra: {
      GOAL: {
        fetch: async () => {
          const r = reads[n++];
          if (r instanceof Error) throw r;
          return new Response(JSON.stringify(r), { status: 200, headers: { "content-type": "application/json" } });
        },
      },
    },
  });
}

test("confirmation re-read throws -> first-read issues kept + goalbot_unreachable recorded", async () => {
  const env = envWithHealth([BAD, new Error("goalbot down")]);
  const r = await wd.tick(env, { now: NOW, dry: false });
  assert.equal(r.ctx.retried, "failed");
  assert.ok(r.st.issues.buffer_reconnect, "first-read Buffer issue must survive a failed confirmation read");
  assert.ok(r.st.issues.goalbot_unreachable, "failed confirmation read must be recorded");
  assert.equal(r.st.issues.buffer_reconnect.seen, 1);
});

test("confirmation re-read healthy -> transient issue cleared (retry path still works)", async () => {
  const env = envWithHealth([BAD, GOOD]);
  const r = await wd.tick(env, { now: NOW, dry: false });
  assert.equal(r.ctx.retried, true);
  assert.equal(r.st.issues.buffer_reconnect, undefined, "issue gone on the second read is a transient, cleared as before");
  assert.equal(r.st.issues.goalbot_unreachable, undefined);
});
