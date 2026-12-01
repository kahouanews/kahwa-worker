// kahwa-watchdog fbClass must not classify a bare standalone "190" as a dead token
// (brief kahwa-worker-wk-watchdog-F09, branch fix-everything/w26-wk-watchdog-F09).
// The 190 branch contained a bare \b190\b alternative with no context, so any error
// string holding a standalone 190 (a count, a byte size, a retry count) raised a
// human "Facebook token is dead (Graph 190)" alert plus a 3-hour skip flag for a
// healthy publisher. The first alternative already covers the real Graph shape
// (code/# /error 190) and the other alternatives cover the real token messages,
// so the bare alternative is dropped.
// Tests the real fbClass + evalHealth directly. No live calls.
// Run: node tests/test-fix-w26-watchdog-f09.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import { wd } from "./w26-watchdog-harness.mjs";

const NOW = Date.UTC(2026, 11, 1, 13, 0);

test("bare 190 with no token context is NOT a dead token", () => {
  for (const s of ["190 posts failed", "190", "retry 190 of 200", "size 190 bytes", "190 errors in the last hour"]) {
    assert.equal(wd.fbClass(s), "", JSON.stringify(s) + " must not classify as dead_token_190");
  }
});

test("genuine Graph-190 token failures still classify as dead tokens", () => {
  for (const s of [
    "code 190",
    "#190",
    "error 190: Invalid OAuth access token",
    "OAuthException: Error validating access token",
    "session has expired",
    "access token expired",
    "token revoked",
  ]) {
    assert.equal(wd.fbClass(s), "dead_token_190", JSON.stringify(s));
  }
});

test("other classes are untouched", () => {
  assert.equal(wd.fbClass("temporarily blocked"), "checkpoint_368");
  assert.equal(wd.fbClass("error 368 checkpoint"), "checkpoint_368");
  assert.equal(wd.fbClass("API access blocked"), "api_blocked");
  assert.equal(wd.fbClass("all fine"), "");
});

test("evalHealth: a publish refusal mentioning a bare 190 raises no dead-token issue", () => {
  const h = { kv: { berr: { t: "2026-12-01T12:00:00Z", why: "190 posts failed" } } };
  const out = wd.evalHealth(h, NOW);
  assert.equal(out.buffer_fb_dead_token_190, undefined);
  const h2 = { kv: { berr: { t: "2026-12-01T12:00:00Z", why: "Error validating access token: session has expired" } } };
  const out2 = wd.evalHealth(h2, NOW);
  assert.ok(out2.buffer_fb_dead_token_190, "a real token failure still raises the issue");
  assert.equal(out2.buffer_fb_dead_token_190.human, true);
});
