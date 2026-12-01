// Regression tests — kahwa-worker-wk-sps-worker-F04 (phase 2, slice w25).
// /v1/ack must accept `application/json` with parameters (e.g. `; charset=utf-8`),
// the same parameter-tolerant check the WebSub POST route already uses.
// On unpatched code the charset variants return 415.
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
const env = (db) => ({
  NAMESPACE: 'kahwa-sports', DB: shim(db),
  ALLOWED_CHANNEL_IDS: JSON.stringify([CH]),
  PENDING_INTENTS: JSON.stringify([{ channel: CH, mode: 'subscribe', until: Math.floor(Date.now() / 1000) + 1800 }]),
  CALLBACK_TOKEN: 'c'.repeat(40), HUB_SECRET: 'h'.repeat(40),
  READ_TOKEN: 'r'.repeat(40), ACK_TOKEN: 'a'.repeat(40),
  UNSIGNED_POLICY: 'reject',
});
function seedRow(db, id) {
  db.prepare('INSERT INTO inbox(id,channel,video,revision,trust,received,updated,payload) VALUES(?,?,?,?,?,?,?,?)')
    .run(id, CH, 'dQw4w9WgXcQ', 'r'.repeat(64), 'verified', 1000, '2026-11-30T10:00:00Z', '{}');
}
async function ack(db, id, contentType) {
  const r = await handle(new Request('https://x.example/v1/ack', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + 'a'.repeat(40), 'content-type': contentType },
    body: JSON.stringify({ id }),
  }), env(db));
  return r;
}

test('ack accepts application/json; charset=utf-8 (F04)', async () => {
  const db = makeDb(); const id = 'a'.repeat(64); seedRow(db, id);
  const r = await ack(db, id, 'application/json; charset=utf-8');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).receipt_acked, true);
});

test('ack accepts application/json;charset=utf-8 without space (F04)', async () => {
  const db = makeDb(); const id = 'b'.repeat(64); seedRow(db, id);
  const r = await ack(db, id, 'application/json;charset=utf-8');
  assert.equal(r.status, 200);
});

test('ack accepts Application/JSON with mixed case (F04)', async () => {
  const db = makeDb(); const id = 'c'.repeat(64); seedRow(db, id);
  const r = await ack(db, id, 'Application/JSON; Charset=UTF-8');
  assert.equal(r.status, 200);
});

test('ack still accepts bare application/json (F04 control)', async () => {
  const db = makeDb(); const id = 'd'.repeat(64); seedRow(db, id);
  const r = await ack(db, id, 'application/json');
  assert.equal(r.status, 200);
});

test('ack still rejects a non-JSON content-type with 415 (F04 control)', async () => {
  const db = makeDb(); const id = 'e'.repeat(64); seedRow(db, id);
  const r = await ack(db, id, 'text/plain');
  assert.equal(r.status, 415);
});
