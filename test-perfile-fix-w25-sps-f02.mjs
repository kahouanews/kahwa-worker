// Regression tests — kahwa-worker-wk-sps-worker-F02 (phase 2, slice w25).
// source-push-staging/schema.sql must create exactly the three tables the
// worker's SQL needs (capacity, subscriptions, inbox, incl. the /healthz seed
// rows), and the worker must run end-to-end against a database created from
// that schema alone: verify -> notify -> quarantine -> ack.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handle } from './source-push-staging/worker.mjs';

const CH = 'UC' + 'A'.repeat(22);
const TOK = 'c'.repeat(40);
const TOPIC = `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${CH}`;
function schemaDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./source-push-staging/schema.sql', import.meta.url), 'utf8'));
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
const env = (db, over = {}) => ({
  NAMESPACE: 'kahwa-sports', DB: shim(db),
  ALLOWED_CHANNEL_IDS: JSON.stringify([CH]),
  PENDING_INTENTS: JSON.stringify([{ channel: CH, mode: 'subscribe', until: Math.floor(Date.now() / 1000) + 1800 }]),
  CALLBACK_TOKEN: TOK, HUB_SECRET: 'h'.repeat(40),
  READ_TOKEN: 'r'.repeat(40), ACK_TOKEN: 'a'.repeat(40),
  UNSIGNED_POLICY: 'quarantine', ...over,
});
const feed = (vid = 'dQw4w9WgXcQ') => `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/"><link rel="self" href="${TOPIC}"/><entry><yt:videoId>${vid}</yt:videoId><yt:channelId>${CH}</yt:channelId><id>yt:video:${vid}</id><title>Test</title><published>2026-11-30T10:00:00Z</published><updated>2026-11-30T10:00:00Z</updated></entry></feed>`;

test('schema.sql creates capacity, subscriptions, inbox (F02)', () => {
  const db = schemaDb();
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
  assert.ok(tables.includes('capacity'), 'capacity table exists');
  assert.ok(tables.includes('subscriptions'), 'subscriptions table exists');
  assert.ok(tables.includes('inbox'), 'inbox table exists');
});

test('schema.sql seeds the /healthz capacity rows (F02)', () => {
  const db = schemaDb();
  const n = db.prepare('SELECT COUNT(*) AS n FROM capacity WHERE (trust=? AND cap=1000) OR (trust=? AND cap=100)').get('verified', 'unverified').n;
  assert.equal(n, 2);
});

test('worker runs end-to-end on a schema.sql-only database (F02)', async () => {
  const db = schemaDb();
  const e = env(db);
  let r = await handle(new Request('https://x.example/healthz'), e);
  assert.equal(r.status, 200, 'healthz ready from schema seed rows');
  assert.equal((await r.json()).receiving_enabled, true);
  r = await handle(new Request(
    `https://x.example/websub/${CH}/${TOK}?hub.mode=subscribe&hub.topic=${encodeURIComponent(TOPIC)}&hub.challenge=CHALL123&hub.lease_seconds=3600`,
  ), e);
  assert.equal(r.status, 200, 'verify subscribes');
  assert.equal(await r.text(), 'CHALL123');
  r = await handle(new Request(`https://x.example/websub/${CH}/${TOK}`, {
    method: 'POST', headers: { 'content-type': 'application/atom+xml' }, body: feed(),
  }), e);
  assert.equal(r.status, 202, 'unsigned notify quarantined');
  assert.equal((await r.json()).trust, 'unverified');
  r = await handle(new Request('https://x.example/v1/quarantine', {
    headers: { authorization: 'Bearer ' + 'r'.repeat(40) },
  }), e);
  const items = (await r.json()).items;
  assert.equal(items.length, 1, 'one quarantined item');
  assert.equal(items[0].video, 'dQw4w9WgXcQ');
  r = await handle(new Request('https://x.example/v1/ack', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + 'a'.repeat(40), 'content-type': 'application/json' },
    body: JSON.stringify({ id: items[0].id }),
  }), e);
  assert.equal(r.status, 200, 'ack succeeds');
  assert.equal((await r.json()).receipt_acked, true);
});
