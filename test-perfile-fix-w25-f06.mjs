// Regression tests — kahwa-worker-wk-sps-worker-F06 (phase 2, slice w25).
// The /websub route must run the constant-time token comparison unconditionally:
// an unlisted channel and a listed channel with a bad token must both cost the
// same digest work (no channel-membership timing oracle). Timing itself is not
// measurable in-process, so the fix is pinned by a source-shape assertion plus
// behavioural guards: the 404 outcomes are unchanged, and a good token still
// verifies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handle } from './source-push-staging/worker.mjs';

const CH = 'UC' + 'A'.repeat(22);
const UNLISTED = 'UC' + 'B'.repeat(22);
const TOK = 'c'.repeat(40);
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
  CALLBACK_TOKEN: TOK, HUB_SECRET: 'h'.repeat(40),
  READ_TOKEN: 'r'.repeat(40), ACK_TOKEN: 'a'.repeat(40),
  UNSIGNED_POLICY: 'reject',
});
const topic = `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${CH}`;

test('token comparison runs before the channel check (F06 source shape)', () => {
  const src = readFileSync(new URL('./source-push-staging/worker.mjs', import.meta.url), 'utf8');
  assert.ok(
    src.includes('const tokenOk=await equal(match[2],env.CALLBACK_TOKEN);need(cfg.channels.includes(channel)&&tokenOk,404);'),
    'expected the unconditional equal() + combined 404',
  );
  assert.ok(
    !src.includes('need(cfg.channels.includes(channel),404);need(await equal(match[2],env.CALLBACK_TOKEN),404);'),
    'the old short-circuit form must be gone',
  );
});

test('unlisted channel + valid token still 404 (F06 behaviour)', async () => {
  const db = makeDb();
  const r = await handle(new Request(
    `https://x.example/websub/${UNLISTED}/${TOK}?hub.mode=subscribe&hub.topic=${encodeURIComponent(topic)}&hub.challenge=X&hub.lease_seconds=3600`,
  ), env(db));
  assert.equal(r.status, 404);
});

test('listed channel + bad token still 404 (F06 behaviour)', async () => {
  const db = makeDb();
  const r = await handle(new Request(
    `https://x.example/websub/${CH}/${'z'.repeat(40)}?hub.mode=subscribe&hub.topic=${encodeURIComponent(topic)}&hub.challenge=X&hub.lease_seconds=3600`,
  ), env(db));
  assert.equal(r.status, 404);
});

test('listed channel + valid token still verifies (F06 behaviour)', async () => {
  const db = makeDb();
  const r = await handle(new Request(
    `https://x.example/websub/${CH}/${TOK}?hub.mode=subscribe&hub.topic=${encodeURIComponent(topic)}&hub.challenge=CHALL123&hub.lease_seconds=3600`,
  ), env(db));
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'CHALL123');
});
