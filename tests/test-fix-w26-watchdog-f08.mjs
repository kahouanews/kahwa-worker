// kahwa-watchdog daily marker must only be set when the daily pass completes
// (brief kahwa-worker-wk-watchdog-F08, branch fix-everything/w26-wk-watchdog-F08).
// step() catches each daily check's throw into ctx.errors, but st.daily was set
// unconditionally afterwards, so a failed daily pass was not retried until tomorrow.
// The marker is now set only when no new error appeared during the daily pass.
// Drives the real tick() with a throwing Make check. No live calls.
// Run: node tests/test-fix-w26-watchdog-f08.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { wd, mockEnv, withFetch } from "./w26-watchdog-harness.mjs";

const NOW = Date.UTC(2026, 11, 1, 13, 0);
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

function envWithMake() {
  return mockEnv({ extra: { MAKE_TOKEN: "mkt", MAKE_CONN: "123" } });
}

test("a throwing daily check leaves the day unmarked so the pass retries later", async () => {
  const env = envWithMake();
  const r = await withFetch(async (url) => {
    if (String(url).includes("make.com")) throw new Error("make down");
    return json({}, 404);
  }, () => wd.tick(env, { now: NOW, dry: false }));
  assert.ok(r.ctx.errors && r.ctx.errors.make, "the Make failure is recorded");
  assert.equal(r.st.daily, undefined, "day must NOT be marked done when a daily check threw");
});

test("a clean daily pass still marks the day done", async () => {
  const env = envWithMake();
  const r = await withFetch(async (url) => {
    if (String(url).includes("make.com")) return json({ connection: { expire: "2027-01-01T00:00:00Z" } });
    return json({}, 404);
  }, () => wd.tick(env, { now: NOW, dry: false }));
  assert.equal(r.ctx.errors, undefined);
  assert.equal(r.st.daily, "2026-12-01");
});

test("a failed pass retries on the next tick the same day", async () => {
  const env = envWithMake();
  const throwing = async (url) => {
    if (String(url).includes("make.com")) throw new Error("make down");
    return json({}, 404);
  };
  const working = async (url) => {
    if (String(url).includes("make.com")) return json({ connection: { expire: "2027-01-01T00:00:00Z" } });
    return json({}, 404);
  };
  const r1 = await withFetch(throwing, () => wd.tick(env, { now: NOW, dry: false }));
  assert.equal(r1.st.daily, undefined);
  const r2 = await withFetch(working, () => wd.tick(env, { now: NOW + 30 * 60e3, dry: false }));
  assert.equal(r2.st.daily, "2026-12-01", "the retry the same day completes the daily pass");
});
