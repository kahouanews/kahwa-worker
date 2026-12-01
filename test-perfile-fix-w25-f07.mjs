// Regression tests — kahwa-worker-wk-sps-worker-F07 (phase 2, slice w25).
// config() must validate each PENDING_INTENTS entry's shape before
// dereferencing it: a non-object entry (null, string, number) must yield the
// intended HttpError(503) validation rejection, not a TypeError.
// Observable difference: on a non-healthz route the patched worker answers
// 503 with error 'request rejected' (HttpError); unpatched answers 503 with
// 'staging storage or configuration unavailable' (TypeError misclassified).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handle } from './source-push-staging/worker.mjs';

const CH = 'UC' + 'A'.repeat(22);
function makeDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE capacity(trust TEXT, cap INTEGER);
  CREATE TABLE subscriptions(channel TEXT PRIMARY KEY, topic TEXT, mode TEXT, expires INTEGER, intent_until INTEGER);
  CREATE TABLE inbox(id TEXT PRIMARY KEY, channel TEXT, video TEXT, revision TEXT, trust TEXT, received INTEGER, updated TEXT, payload TEXT, acked INTEGER DEFAULT 0);`);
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
const baseEnv = (db, pendingJson) => ({
  NAMESPACE: 'kahwa-sports', DB: shim(db),
  ALLOWED_CHANNEL_IDS: JSON.stringify([CH]),
  PENDING_INTENTS: pendingJson,
  CALLBACK_TOKEN: 'c'.repeat(40), HUB_SECRET: 'h'.repeat(40),
  READ_TOKEN: 'r'.repeat(40), ACK_TOKEN: 'a'.repeat(40),
  UNSIGNED_POLICY: 'reject',
});
async function candidates(db, pendingJson) {
  const r = await handle(new Request('https://x.example/v1/candidates', {
    headers: { authorization: 'Bearer ' + 'r'.repeat(40) },
  }), baseEnv(db, pendingJson));
  return { status: r.status, body: await r.json() };
}

test('PENDING_INTENTS [null] -> 503 request rejected, not a TypeError (F07)', async () => {
  const { status, body } = await candidates(makeDb(), '[null]');
  assert.equal(status, 503);
  assert.equal(body.error, 'request rejected');
});

test('PENDING_INTENTS ["x"] -> 503 request rejected (F07)', async () => {
  const { status, body } = await candidates(makeDb(), '["x"]');
  assert.equal(status, 503);
  assert.equal(body.error, 'request rejected');
});

test('PENDING_INTENTS [42] -> 503 request rejected (F07)', async () => {
  const { status, body } = await candidates(makeDb(), '[42]');
  assert.equal(status, 503);
  assert.equal(body.error, 'request rejected');
});

test('PENDING_INTENTS [null, valid entry] -> 503 request rejected (F07)', async () => {
  const mixed = JSON.stringify([null, { channel: CH, mode: 'subscribe', until: Math.floor(Date.now() / 1000) + 1800 }]);
  const { status, body } = await candidates(makeDb(), mixed);
  assert.equal(status, 503);
  assert.equal(body.error, 'request rejected');
});

test('PENDING_INTENTS with non-string channel -> 503 request rejected (F07)', async () => {
  const { status, body } = await candidates(makeDb(), JSON.stringify([{ channel: 123, mode: 'subscribe', until: 9999999999 }]));
  assert.equal(status, 503);
  assert.equal(body.error, 'request rejected');
});

test('valid PENDING_INTENTS still works (F07 control)', async () => {
  const { status, body } = await candidates(makeDb(), JSON.stringify([{ channel: CH, mode: 'subscribe', until: Math.floor(Date.now() / 1000) + 1800 }]));
  assert.equal(status, 200);
  assert.deepEqual(body.items, []);
});

test('healthz with [null] pending still reports configuration_ready:false (F07 control)', async () => {
  const db = makeDb();
  db.prepare('INSERT INTO capacity VALUES (?,?)').run('verified', 1000);
  db.prepare('INSERT INTO capacity VALUES (?,?)').run('unverified', 100);
  const r = await handle(new Request('https://x.example/healthz'), baseEnv(db, '[null]'));
  assert.equal(r.status, 503);
  assert.equal((await r.json()).configuration_ready, false);
});
