// test-fix-w24-wk-sps-worker-f01-2026-12-01.mjs — source-push-staging/worker.mjs F01.
// /healthz used COUNT(*) over both capacity tiers and accepted any total of 2,
// so two verified/1000 rows and zero unverified/100 rows reported
// database_ready:true. Readiness now requires exactly one row per tier
// (verified/1000 AND unverified/100), each checked separately.
// Same one-line fix applied to the byte-identical twin kahwa-source-push-staging.js.
// (That twin is now a re-export shim for this canonical file — w25 F03 +
// srcpush-F02 — so the twin checks at the end of this file assert the
// canonical check + the shim, not byte-identity.)
// Run: node test-fix-w24-wk-sps-worker-f01-2026-12-01.mjs
import { DatabaseSync } from 'node:sqlite';
import { handle } from './source-push-staging/worker.mjs';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS' : 'FAIL') + ' — ' + name + (cond ? '' : ' ' + extra)); cond ? pass++ : fail++; };

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE capacity(trust TEXT, cap INTEGER);
CREATE TABLE subscriptions(channel TEXT PRIMARY KEY, topic TEXT, mode TEXT, expires INTEGER, intent_until INTEGER);
CREATE TABLE inbox(id TEXT PRIMARY KEY, channel TEXT, video TEXT, revision TEXT, trust TEXT, received INTEGER, updated TEXT, payload TEXT, acked INTEGER DEFAULT 0);`);
function shim(sql) {
  const st = db.prepare(sql);
  return { bind(...args) { return { first() { return st.get(...args) ?? null; }, all() { return { results: st.all(...args) }; }, run() { st.run(...args); return {}; } }; } };
}
const DB = { prepare: shim, batch(stmts) { db.exec('BEGIN'); try { for (const s of stmts) s.run(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } } };
const env = { NAMESPACE: 'kahwa-sports', DB, ALLOWED_CHANNEL_IDS: JSON.stringify(['UC' + 'A'.repeat(22)]), PENDING_INTENTS: '[]', CALLBACK_TOKEN: 'c'.repeat(40), HUB_SECRET: 'h'.repeat(40), READ_TOKEN: 'r'.repeat(40), ACK_TOKEN: 'a'.repeat(40), UNSIGNED_POLICY: 'reject' };
const seed = (rows) => { db.exec('DELETE FROM capacity'); const ins = db.prepare('INSERT INTO capacity VALUES (?,?)'); for (const [t, c] of rows) ins.run(t, c); };
const healthz = async () => { const r = await handle(new Request('https://x.example/healthz'), env); return { status: r.status, body: await r.json() }; };

let h = await healthz();
check('no capacity rows -> 503 not ready', h.status === 503 && h.body.database_ready === false);

seed([['verified', 1000], ['unverified', 100]]);
h = await healthz();
check('1 verified/1000 + 1 unverified/100 -> 200 ready', h.status === 200 && h.body.database_ready === true && h.body.receiving_enabled === true, 'status=' + h.status);

seed([['verified', 1000], ['verified', 1000]]);
h = await healthz();
check('2x verified/1000 + 0 unverified -> 503 NOT ready (was 200)', h.status === 503 && h.body.database_ready === false, 'status=' + h.status);

seed([['unverified', 100], ['unverified', 100]]);
h = await healthz();
check('0 verified + 2x unverified/100 -> 503 NOT ready', h.status === 503 && h.body.database_ready === false, 'status=' + h.status);

seed([['verified', 1000]]);
h = await healthz();
check('only verified tier -> 503 NOT ready', h.status === 503 && h.body.database_ready === false, 'status=' + h.status);

seed([['verified', 999], ['unverified', 100]]);
h = await healthz();
check('verified with wrong cap 999 -> 503 NOT ready', h.status === 503 && h.body.database_ready === false, 'status=' + h.status);

seed([['verified', 1000], ['unverified', 100], ['verified', 1000]]);
h = await healthz();
check('extra duplicate verified row does not break readiness', h.status === 200 && h.body.database_ready === true, 'status=' + h.status);

// Twin file keeps the same fix (the two files were byte-identical before).
// 8 Dec 2026 (w25 F03 + srcpush-F02): the twin is now a 542-byte
// re-export shim — "every fix lands in the canonical file so the
// copies cannot drift" — so the per-tier check is asserted against
// the CANONICAL source-push-staging/worker.mjs, and the shim is
// asserted to re-export it (not to be byte-identical: the old root
// copy imported ./atom.mjs and ./store.mjs, which do not exist at
// the repo root — only the canonical file is deployable as written).
const twin = readFileSync('./kahwa-source-push-staging.js', 'utf8');
const main = readFileSync('./source-push-staging/worker.mjs', 'utf8');
check('canonical file carries the same per-tier check', main.includes("bind('verified',1000)") && main.includes("bind('unverified',100)") && !main.includes('COUNT(*) AS n FROM capacity'));
check('twin file is a re-export shim for the canonical file', twin.includes('export { topicFor, digest, handle, default } from "./source-push-staging/worker.mjs"'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
