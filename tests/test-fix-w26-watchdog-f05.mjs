// kahwa-watchdog Bluesky silence alert needs the same 2-day debounce as the other sources
// (brief kahwa-worker-wk-watchdog-F05, branch fix-everything/w26-wk-watchdog-F05).
// ESPN/TheSportsDB/YouTube alert only after 2 consecutive days of probe failures; Bluesky
// alerted on a single silent daily pass (a one-day API blip paged a human). Give Bluesky the
// same consecutive-days counter in st.src.
// Drives the real tick() over two daily passes with stubbed source probes. No live calls.
// Run: node tests/test-fix-w26-watchdog-f05.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { wd, mockEnv, readState, sourcesFetchStub, withFetch } from "./w26-watchdog-harness.mjs";

const DAY1 = Date.UTC(2026, 11, 1, 13, 0);
const DAY2 = DAY1 + 86400e3;

test("one silent Bluesky day -> counter 1, no human alert", async () => {
  const env = mockEnv({});
  const r = await withFetch(sourcesFetchStub({ bskyFeed: [] }), () => wd.tick(env, { now: DAY1, dry: false }));
  assert.equal(r.st.issues.source_bsky, undefined, "a single blip day must not page a human");
  assert.equal(r.st.src.bsky, 1);
});

test("two silent Bluesky days in a row -> human alert, same as the other sources", async () => {
  const env = mockEnv({});
  await withFetch(sourcesFetchStub({ bskyFeed: [] }), () => wd.tick(env, { now: DAY1, dry: false }));
  const r = await withFetch(sourcesFetchStub({ bskyFeed: [] }), () => wd.tick(env, { now: DAY2, dry: false }));
  assert.ok(r.st.issues.source_bsky, "two consecutive silent days raise the alert");
  assert.equal(r.st.src.bsky, 2);
  assert.equal(r.st.issues.source_bsky.human, true);
  assert.match(r.st.issues.source_bsky.msg, /Bluesky bots silent/);
  assert.ok(readState(env).issues.source_bsky);
});

test("Bluesky posting again resets the counter and clears the alert", async () => {
  const env = mockEnv({});
  await withFetch(sourcesFetchStub({ bskyFeed: [] }), () => wd.tick(env, { now: DAY1, dry: false }));
  const recent = [{ post: { indexedAt: "2026-12-02T12:00:00Z" } }];
  const r = await withFetch(sourcesFetchStub({ bskyFeed: recent }), () => wd.tick(env, { now: DAY2, dry: false }));
  assert.equal(r.st.issues.source_bsky, undefined);
  assert.equal(r.st.src.bsky, 0, "a fresh post resets the silence counter");
});
