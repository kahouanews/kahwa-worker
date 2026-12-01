-- D1 schema for the source-push staging worker (source-push-staging/worker.mjs).
-- Derived from the SQL strings in live worker.mjs / store.mjs (main, Dec 2026);
-- no column exists here that the code does not read or write.
-- Apply once per D1 database, e.g.:
--   npx wrangler d1 execute <DATABASE> --file=source-push-staging/schema.sql
-- The database itself is NOT in this repo: create it and bind it as `DB`
-- (see README.md in this directory) before the worker can receive anything.
-- `updated` is TEXT (ISO-8601): atom.mjs `stamp()` returns the raw validated
-- timestamp string, while `received` is INTEGER unix seconds (see
-- kahwa-worker-wk-srcpush-F03 — the mixed units are intentional here until
-- the trio rules otherwise; the payload JSON carries the same string).

CREATE TABLE IF NOT EXISTS capacity (
  trust TEXT NOT NULL,
  cap INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_capacity_trust ON capacity(trust);

CREATE TABLE IF NOT EXISTS subscriptions (
  channel TEXT PRIMARY KEY,
  topic TEXT NOT NULL,
  mode TEXT NOT NULL,
  expires INTEGER NOT NULL,
  intent_until INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS inbox (
  id TEXT PRIMARY KEY,
  channel TEXT NOT NULL,
  video TEXT NOT NULL,
  revision TEXT NOT NULL,
  trust TEXT NOT NULL,
  received INTEGER NOT NULL,
  updated TEXT NOT NULL,
  payload TEXT NOT NULL,
  acked INTEGER NOT NULL DEFAULT 0
);

-- /healthz reports database_ready only when BOTH rows below exist
-- (worker.mjs: SELECT COUNT(*) ... WHERE (trust='verified' AND cap=1000)
-- OR (trust='unverified' AND cap=100) must return 2).
INSERT OR IGNORE INTO capacity(trust, cap) VALUES('verified', 1000);
INSERT OR IGNORE INTO capacity(trust, cap) VALUES('unverified', 100);
