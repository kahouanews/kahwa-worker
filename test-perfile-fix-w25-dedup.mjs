// Regression tests — kahwa-worker-wk-sps-worker-F03 + kahwa-worker-wk-srcpush-F02
// (phase 2, slice w25). The repo-root kahwa-source-push-staging.js must be a
// re-export shim of the canonical source-push-staging/worker.mjs — the same
// module object, not a second copy — so fixes can never drift between copies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  handle as shimHandle, topicFor as shimTopicFor, digest as shimDigest,
  default as shimDefault,
} from './kahwa-source-push-staging.js';
import {
  handle, topicFor, digest,
  default as canonicalDefault,
} from './source-push-staging/worker.mjs';

const CH = 'UC' + 'A'.repeat(22);
function makeDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE capacity(trust TEXT, cap INTEGER);
  CREATE TABLE subscriptions(channel TEXT PRIMARY KEY, topic TEXT, mode TEXT, expires INTEGER, intent_until INTEGER);
  CREATE TABLE inbox(id TEXT PRIMARY KEY, channel TEXT, video TEXT, revision TEXT, trust TEXT, received INTEGER, updated TEXT, payload TEXT, acked INTEGER DEFAULT 0);`);
  db.prepare('INSERT INTO capacity VALUES (?,?)').run('verified', 1000);
  db.prepare('INSERT INTO capacity VALUES (?,?)').run('unverified', 100);
  return db;
}
function shim(db) {
  return {
    prepare(sql) {
      const s = db.prepare(sql);
      return { bind(...args) { return {
        first() { return s.get(...args) ?? null; },
        all() { return { results: s.all(...args) }; },
        run() { s.run(...args); return {}; },
      }; } };
    },
    batch(stmts) { db.exec('BEGIN'); try { for (const s of stmts) s.run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
}
const env = (db) => ({
  NAMESPACE: 'kahwa-sports', DB: shim(db),
  ALLOWED_CHANNEL_IDS: JSON.stringify([CH]),
  PENDING_INTENTS: JSON.stringify([{ channel: CH, mode: 'subscribe', until: Math.floor(Date.now() / 1000) + 1800 }]),
  CALLBACK_TOKEN: 'c'.repeat(40), HUB_SECRET: 'h'.repeat(40),
  READ_TOKEN: 'r'.repeat(40), ACK_TOKEN: 'a'.repeat(40),
  UNSIGNED_POLICY: 'reject',
});

test('shim re-exports the canonical module (same identities, F03/F02)', () => {
  assert.equal(shimHandle, handle);
  assert.equal(shimTopicFor, topicFor);
  assert.equal(shimDigest, digest);
  assert.equal(shimDefault, canonicalDefault);
  assert.equal(shimDefault.fetch, handle);
});

test('shim file is a re-export, not a second implementation (F03/F02)', () => {
  const src = readFileSync(new URL('./kahwa-source-push-staging.js', import.meta.url), 'utf8');
  assert.ok(src.includes('from "./source-push-staging/worker.mjs"'), 'must re-export the canonical file');
  assert.ok(!src.includes('class HttpError'), 'must not contain the old implementation');
  assert.ok(src.trim().split('\n').length < 20, 'shim stays short');
});

test('healthz through the shim behaves like the canonical worker (F03/F02)', async () => {
  const r = await shimHandle(new Request('https://x.example/healthz'), env(makeDb()));
  assert.equal(r.status, 200);
  assert.equal((await r.json()).receiving_enabled, true);
});
