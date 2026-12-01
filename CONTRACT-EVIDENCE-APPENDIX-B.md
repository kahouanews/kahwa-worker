# CONTRACT-EVIDENCE — Appendix B (kahwa-worker)

Extracted from `worker.js` (live main `d33a18744f75b2704c5e8d3a4362cbed9a9c57f4`) + live stores.
Same sections as CONTRACT-EVIDENCE.md. Where a section is empty in
kahwa-worker, the extraction says so explicitly with the probe used.

## D1 tables (from d1All queries)
- env.DB references: 0
- d1All/d1Run/d1Batch calls: 0
- FROM <table>: []
- INSERT INTO: []
- CREATE TABLE: 0
- "d1: no binding": 0

Result: kahwa-worker has NO D1 binding in wrangler.toml, NO env.DB
reference, NO D1 query helper and NO D1 table in worker.js. The 9
goalbot D1 tables do not exist in this repo's live main.

## Claim / KV key formats (key prefixes)
Distinct `"<word>:"` string literals in worker.js:
"bodypart:"
"burst:"
"data:"
"dup:"
"fixture:"
"form:"
"goalless:"
"goals:"
"ht:"
"manager:"
"minute:"
"month:"
"score:"
"shootout:"
"typo:"
"unfinished:"
"unparsed:"
"verb:"
"winner:"
"word:"

Distinct `"<word>:<word>:"` two-level prefixes:
"kahwa:hermoso_probe_done:"
"kahwa:shapeless_probe_done:"
"name:spelling:"

KV key templates (backtick literals — the worker builds keys by
interpolation, not by the goalbot's `"prefix" + id` literals):
`slot:${page}:${date}:${slot}`
`kahwa:seen:${date}`
`kahwa:matches:${page}`
`gender:${m}-masculine`
`kahwa:count:${page}:${date}`
`burst:${page}:${date}:${n}`
`kahwa:desk-count:${page}:${date}`
`brk:count:sports:${date}:b${block}`
`brk:flex:sports:${date}`
`brk:major:sports:${date}`
`brk:sports:${date}:${hash}`
`brk:events:sports:${date}`
`story:events:${page}:${date}`

## DO ops
op: "claim"
op: "refund"

Note: the two `op:` literals above are LOG-detail strings inside
`budgetClaim` / `budgetRefund` (L7453/L7459, KV counter write
failures) — they are NOT Durable Object ops. kahwa-worker has NO
Durable Object binding in wrangler.toml, NO `kc_*` / `sp_*` ops,
and NO DO handler. Its exactly-once guards are KV claims:
`budgetClaim` (L7453), `claimBreakingEvent` (L10147),
`claimStoryEvent` (L10656), all on `env.KAHWA_STATE` (KV id
a9a763a617024e37816560b52c31e12a — DIFFERENT from goalbot STATE
1862b6ee99234e2b961bf6090677069c).

## Publish-leg outcomes
"ap_failed": 0 occurrence(s) as a string literal
"budget": 0 occurrence(s) as a string literal
"disabled": 0 occurrence(s) as a string literal
"dup": 0 occurrence(s) as a string literal
"dup_block": 0 occurrence(s) as a string literal
"guard": 0 occurrence(s) as a string literal
"guard_block": 0 occurrence(s) as a string literal
"make_cap": 0 occurrence(s) as a string literal
"plan_block": 0 occurrence(s) as a string literal
"quota_skip": 0 occurrence(s) as a string literal

## D1 schema notes (CREATE TABLE if present)
(empty — no CREATE TABLE in worker.js; no D1 binding in wrangler.toml.)

## evKey (verbatim, strips +)
evKey function present: False
pattern function evKey: lines []
pattern evKey\s*=: lines []
pattern \bevKey\b: lines []

## claimOnce key construction (claim key formats)
No `claimOnce` / `claimHeld` / `ev:` keys exist in kahwa-worker
(0 occurrences of `ev:`). The worker's claim functions:
7446: async function budgetRead(env, key) {
7453: async function budgetClaim(env, key, ttlS) {
7459: async function budgetRefund(env, key, ttlS) {
10147: async function claimBreakingEvent(env, date, title, hash, nowMs = Date.now(), identityText) {
10656: async function claimStoryEvent(env, page, date, title, hash, identity, nowMs = Date.now()) {

## Shared-store check (OPEN-00 second question)
goalbot STATE KV id 1862b6ee99234e2b961bf6090677069c; worker
KAHWA_STATE KV id a9a763a617024e37816560b52c31e12a — DIFFERENT
namespaces. Goalbot D1 kahwa-goalbot-db ea31a991-fb9f-4f88-bb3f-
829b8488d0fe; worker has NO D1 binding. Goalbot DO QuotaDO;
worker has NO DO binding. CONCLUSION: no CONTRACT.md clause binds
kahwa-worker through a shared D1 database, shared DO namespace or
shared KV namespace — the stores are disjoint. The only shared
surface is the Facebook pages / publish legs both workers call,
which is a product-level overlap, not a store-level one.

## Scope note
This extraction covers live `worker.js` ONLY. The repo also holds
`goalbot-worker.js` (a stale goalbot copy, the dead fork — NOT
extracted here, NOT to be fixed; any fix lands in live worker.js
or goalbot worker.js). The `source-push-staging/` subdir is also
out of scope: its store.mjs/worker.mjs reference a D1 env.DB, but
the repo wrangler.toml deploys only worker.js, which has no D1.
No other file in this repo is the deployed worker entrypoint.
