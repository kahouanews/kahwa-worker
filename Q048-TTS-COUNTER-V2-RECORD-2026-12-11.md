# Q-048 TTS counter v2 — implementation record (11 Dec 2026)

Scope: `kahwa-bulletin-gw.js` TtsCapDO + `/status` + `/gemini` + `/dostats`, tests
`test-perfile-fix-w23-bulletin-Q048.mjs` and `test-perfile-fix-w23-bulletin-F04.mjs`.
Base: kahwa-worker main `951ea7cf` (gateway 83,324 B, sha256 `9ae87eeb…`).
One PR, NO deploy in this change — deploy on Momo's order only. This change also
discharges the 17 Dec mirror-sunset obligation (sunset lands with v2, not split).

## Why

Deep analysis of the Q48 proof failures proved admission logic correct; the FAILs were
proof-script expectation bugs (assumed start state 7, never read; voice-fail
misclassified). The real defects fixed here:

1. Confirmed + pending were conflated in the exposed `tts_today` (it could go backwards).
2. Confirm after the 60 s lease expiry was a noop — a real success went un-counted.
3. The KV mirror fallback was indistinguishable from a DO read (no source marker).
4. No timeout on the VOICE fetch (a stuck voice call held the lease to expiry).
5. No idempotency (a retried request double-debited).
6. No confirm-latency data for Q48-5.

## Design as implemented

1. Blob v2 `{v:2, day, confirmed:{m:n}, totalConfirmed, pending:{id:{m,at,exp}},
   expired:{id:{m,at}}, seeded, latency:{n,sumMs,maxMs,buckets}}`. Admission:
   `confirmed[m] + livePending(m) >= cap`. Claim adds pending only; confirm moves
   pending → confirmed++; release drops pending; prune moves pending → expired
   tombstone, kept to day end (per-day DO instance).
2. Confirm on a tombstone re-debits `confirmed++` (truth over cap) and answers
   `late:true`; release on a tombstone deletes it. Unknown id stays an idempotent noop.
3. DO read returns `{confirmed, pending, used, totalConfirmed, totalPending, total,
   source:"do", latency, writes, cap}` (`used = confirmed + pending`, per-model with
   `?m`, maps without). `/status` `tts_today`/`tts_model` are confirmed (monotonic),
   plus `tts_pending`/`tts_model_pending`. A failed DO read answers nulls — honest
   unknown, never a stale mirror value.
4. `AbortSignal.timeout(50000)` on the VOICE fetch; lease stays 60 s. A timeout
   rejection releases the claim and propagates (existing release-then-rethrow path).
5. Mirror sunset now: mirror writes, `/status` KV fallback and seed KV reads removed.
   The DO is the only store; a pre-populated mirror is ignored and untouched.
6. `blockConcurrencyWhile` around load → mutate → put per op (fetch and alarm), with a
   direct-execution fallback for test doubles that lack it.
7. Optional `x-idempotency-key` on `/gemini`: `claimId = SHA-256(day + key)` hex. A
   duplicate claim (pending or tombstone) returns the existing claim
   `{ok:true, claimId, dup:true}` with no re-debit. After a confirm consumed the id, a
   later same-key request is a fresh claim (no response is cached — counting stays exact,
   a voice re-call is the caller's retry choice).
8. Latency stats: `pending.at` recorded at claim; confirm latency (including late
   tombstone confirms) folded into `{n, sumMs, maxMs, buckets:[<5s,<15s,<30s,<45s,>=45s]}`,
   exposed via DO read, `wc`, and `/dostats` as `tts_latency`.

Migration v1 → v2 on first load: `confirmed[m] = perModel[m] − pendingCount(m)`
(perModel included pending debits), pending carried (`at = exp − 60000`), dead pending
tombstones on first prune, `totalConfirmed = total − pending count` (computed as the
confirmed sum, identical under the v1 invariant). Admission is unchanged across the
migration, so a mid-day deploy is safe. Cap value, fail-closed behaviour, error
messages and bindings unchanged; no new env vars.

Test doubles now wrap the REAL `TtsCapDO` class (in-memory storage,
`blockConcurrencyWhile` emulated as a serialising chain) instead of mirroring its
semantics by hand, so gateway tests can never drift from the shipped class.

## Tests

- Q048: 129 passed / 0 failed on v2 bytes. Negative control vs the pre-change gateway
  bytes (`GW_SRC`): 57 passed / 72 failed — failures across read semantics, monotonic
  confirmed, tombstone re-debit, cap-with-tombstone, voice timeout, sunset,
  idempotency, latency buckets, migration and `blockConcurrencyWhile`.
- F04: 18 passed / 0 failed on v2 bytes; 9 passed / 9 failed on pre-change bytes
  (mirror assertions replaced with DO confirmed + no-mirror-written assertions).
- Full suite A/B (all `test-*.mjs`, root + `tests/`): see PR body for counts; zero new
  failures required.

New coverage: read shape + confirmed-monotonic property loop (200 mixed ops),
confirm-after-expiry re-debit (op-level and through the gateway with a slow voice),
cap with tombstone (admit → tombstone confirm → cap+1 → next claim cap-429), voice
timeout signal + release, sunset (zero `tts:` KV reads/writes on claim/read/status/
dostats paths; fresh day 0 despite pre-populated mirror), idempotency (op-level and
gateway-level, concurrent same-key confirms exactly 1), latency buckets exact,
v1 → v2 migration.

## Proof re-run plan (NOT run here — no KAHWA_KEY by design)

Staging first, live only inside a rotation process holding a fresh key:

1. Deploy v2 bytes to staging worker `kahwa-bulletin-gw-q48-3-staging` with a voice
   stub supporting modes: `success`, `fail-400`, `slow-65s` (answers 2xx after 65 s,
   past the 60 s lease; note the gateway's own 50 s VOICE timeout will abort it first —
   expect release + propagated timeout, then verify a manual tombstone confirm
   re-debits; use a `slow-55s` variant to exercise confirm-after-expiry through the
   gateway if the timeout is raised, otherwise op-level only).
2. Settle rule: before every assertion, poll `/status` until `tts_pending = 0`
   (never assume the start state — read it; the Q48 FAILs came from assuming 7).
   Record the read start state in the proof log.
3. Staging assertions: confirmed monotonic across claim/confirm/release/expiry;
   `fail-400` leaves confirmed unchanged and pending 0; cap boundary admits exactly
   cap-many successes; same `x-idempotency-key` twice confirms exactly 1;
   `/dostats` `tts_latency` buckets move as expected; `/status` during an in-flight
   claim shows pending separately and `tts_today` unmoved; no `tts:` KV keys written.
4. Live re-run only inside a KAHWA_KEY rotation process that already holds the fresh
   key in-process (value never printed, never sought outside rotation): read start
   state first, settle-poll `tts_pending = 0`, one success + one forced-fail probe,
   verify confirmed moved exactly as read, latency stats present. No cap-boundary
   burn on the live counter.
