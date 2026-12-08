// Regression test: kahwa-worker Q-013 / W7-W3-N1 — decidePhotoOutcome
// must NOT kill a photo terminally when every photo leg is only cooling
// down. A breaker-open skip (15-min cooldown) or a queue_full skip
// (drains as posts publish) is TRANSIENT, not a config fault: while any
// leg is transiently skipped the photo HOLDS (held_photo_pending) for
// the 3-attempt / 60-min retry budget, and only goes terminal at budget
// exhaustion (photo_undeliverable — distinct from blocked_no_photo_leg,
// which keeps meaning "no leg exists / can ever serve"). Purely
// permanent skips (flag_off, manual, no_key, no_channel,
// page_unsupported, unhandled_kind) and fail_terminal caps (e.g.
// daily-exhausted) stay terminal on pass 1, exactly as before.
// Loads the real worker.js and calls the real decidePhotoOutcome.
// Run: node --test tests/test-fix-w7-w3-n1-decidphotooutcome-2026-12-08.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decidePhotoOutcome, PHOTO_MAX_ATTEMPTS, PHOTO_FRESHNESS_MS,
} from "../worker.js";

const NOW = Date.now();
const LEGS = ["voholabs", "shapeless", "hermoso", "brightbean"];
const skip = (leg, reason) => ({ leg, verdict: "skipped_config", reason });
const fail = (leg, verdict, reason) => ({ leg, verdict, reason });
const HELD = { state: "held_photo_pending", decision: null };

test("Q-013: all four legs breaker_open holds on attempt 1 (was terminal)", () => {
  assert.equal(PHOTO_MAX_ATTEMPTS, 3, "retry budget is 3 attempts");
  assert.equal(PHOTO_FRESHNESS_MS, 3600000, "freshness deadline is 60 minutes");
  assert.deepEqual(
    decidePhotoOutcome(LEGS.map((l) => skip(l, "breaker_open")), 1, NOW, NOW), HELD);
  assert.deepEqual(
    decidePhotoOutcome(LEGS.map((l) => skip(l, "breaker_open")), 2, NOW, NOW), HELD);
});

test("Q-013: all four legs queue_full holds on attempt 1 (transient, drains)", () => {
  assert.deepEqual(
    decidePhotoOutcome(LEGS.map((l) => skip(l, "queue_full")), 1, NOW, NOW), HELD);
});

test("Q-013: mixed transient skip + genuine fail_terminal holds (cooling leg is the live chance)", () => {
  // One leg daily-exhausted (fail_terminal, cap until reset) + three cooling down.
  assert.deepEqual(decidePhotoOutcome([
    skip("voholabs", "breaker_open"), skip("hermoso", "breaker_open"),
    skip("brightbean", "breaker_open"), fail("shapeless", "fail_terminal", "402"),
  ], 1, NOW, NOW), HELD);
});

test("Q-013: mixed transient skip + permanent config skip holds", () => {
  assert.deepEqual(decidePhotoOutcome([
    skip("voholabs", "breaker_open"), skip("hermoso", "breaker_open"),
    skip("brightbean", "breaker_open"), skip("shapeless", "flag_off"),
  ], 1, NOW, NOW), HELD);
});

test("Q-013: transient skips go terminal only at budget exhaustion, as photo_undeliverable", () => {
  assert.deepEqual(
    decidePhotoOutcome(LEGS.map((l) => skip(l, "breaker_open")), 3, NOW, NOW),
    { state: "failed_photo", decision: "photo_undeliverable" });
  assert.deepEqual(
    decidePhotoOutcome(LEGS.map((l) => skip(l, "breaker_open")), 1, NOW - 61 * 60 * 1000, NOW),
    { state: "failed_photo", decision: "photo_undeliverable" });
  // Mixed transient + fail_terminal exhausts the same way, not as blocked_no_photo_leg.
  assert.deepEqual(decidePhotoOutcome([
    skip("voholabs", "breaker_open"), skip("hermoso", "breaker_open"),
    skip("brightbean", "breaker_open"), fail("shapeless", "fail_terminal", "402"),
  ], 3, NOW, NOW), { state: "failed_photo", decision: "photo_undeliverable" });
});

test("Q-013: purely permanent skips stay terminal on pass 1 (unchanged)", () => {
  const TERMINAL = { state: "failed_photo", decision: "blocked_no_photo_leg" };
  assert.deepEqual(
    decidePhotoOutcome(LEGS.map((l) => skip(l, "flag_off")), 1, NOW, NOW), TERMINAL);
  assert.deepEqual(decidePhotoOutcome([
    skip("voholabs", "no_key"), skip("shapeless", "no_channel"),
    skip("hermoso", "page_unsupported"), skip("brightbean", "manual"),
  ], 1, NOW, NOW), TERMINAL);
  assert.deepEqual(decidePhotoOutcome([
    skip("voholabs", "unhandled_kind"), skip("shapeless", "flag_off"),
    skip("hermoso", "no_key"), skip("brightbean", "page_unsupported"),
  ], 1, NOW, NOW), TERMINAL);
  // Unknown skip reason defaults to permanent (fail-closed, today's behaviour).
  assert.deepEqual(decidePhotoOutcome([
    skip("voholabs", "some_future_reason"), skip("shapeless", "flag_off"),
    skip("hermoso", "flag_off"), skip("brightbean", "flag_off"),
  ], 1, NOW, NOW), TERMINAL);
});

test("Q-013: fail_terminal caps with no transient leg stay terminal on pass 1 (unchanged)", () => {
  assert.deepEqual(decidePhotoOutcome([
    fail("voholabs", "fail_terminal", "http_401"), fail("shapeless", "fail_terminal", "402"),
    fail("hermoso", "fail_terminal", "http_403"), skip("brightbean", "flag_off"),
  ], 1, NOW, NOW), { state: "failed_photo", decision: "blocked_no_photo_leg" });
});

test("Q-013: fail_media / ambiguous still beat a transient skip (unchanged precedence)", () => {
  assert.deepEqual(decidePhotoOutcome([
    fail("shapeless", "fail_media", "media_fetch_failed"), skip("voholabs", "breaker_open"),
  ], 1, NOW, NOW), { state: "failed_photo", decision: "blocked_bad_media" });
  assert.deepEqual(decidePhotoOutcome([
    fail("shapeless", "ambiguous", "AbortError"), skip("voholabs", "breaker_open"),
  ], 1, NOW, NOW), { state: "failed_photo", decision: "blocked_ambiguous" });
  assert.deepEqual(decidePhotoOutcome([], 1, NOW, NOW),
    { state: "failed_photo", decision: "photo_capability_absent" });
});
