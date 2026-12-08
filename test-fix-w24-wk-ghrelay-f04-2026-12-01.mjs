// test-fix-w24-wk-ghrelay-f04-2026-12-01.mjs — kahwa-ghrelay.js F04 regression test.
// The relay used to drop GitHub rate-limit / retry / etag response headers, so a
// client behind it could not see quota state. The fix forwards
// x-ratelimit-remaining, x-ratelimit-reset, retry-after and etag (plus the three
// headers forwarded before: content-type, x-oauth-scopes, location).
// Run: node test-fix-w24-wk-ghrelay-f04-2026-12-01.mjs
import relay from './kahwa-ghrelay.js';

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS' : 'FAIL') + ' — ' + name + (cond ? '' : ' ' + extra)); cond ? pass++ : fail++; };

// Upstream stub returns every header the brief cares about, plus one that must
// still be dropped (x-github-request-id is not on the forward list).
globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), {
  status: 200,
  headers: {
    'content-type': 'application/json',
    'x-oauth-scopes': 'repo',
    'location': 'https://api.github.com/repos/monobb558-pixel/x',
    'x-ratelimit-remaining': '59',
    'x-ratelimit-reset': '1796120505',
    'retry-after': '60',
    'etag': 'W/"abc123"',
    'x-github-request-id': 'req-1',
  },
});

// Test calls relay.fetch(req) with an env carrying the F01 shared
// secret and the matching x-kahwa-key header (kahwa-ghrelay.js:8:
// unauthenticated callers get 403 'forbidden' — fail-closed, an
// unset KAHWA_KEY denies every caller). The key below is a
// clearly-fake test-only value, never a real secret.
const TEST_KEY = "test-only-fake-kahwa-key";
const ENV = { KAHWA_KEY: TEST_KEY };
const authed = (url) => new Request(url, { headers: { "x-kahwa-key": TEST_KEY } });

const r = await relay.fetch(authed('https://relay.example/repos/monobb558-pixel/x'), ENV);
check('status passes through', r.status === 200);
check('x-ratelimit-remaining forwarded', r.headers.get('x-ratelimit-remaining') === '59');
check('x-ratelimit-reset forwarded', r.headers.get('x-ratelimit-reset') === '1796120505');
check('retry-after forwarded', r.headers.get('retry-after') === '60');
check('etag forwarded', r.headers.get('etag') === 'W/"abc123"');
check('content-type still forwarded', r.headers.get('content-type') === 'application/json');
check('x-oauth-scopes still forwarded', r.headers.get('x-oauth-scopes') === 'repo');
check('location still forwarded', r.headers.get('location') === 'https://api.github.com/repos/monobb558-pixel/x');
check('unlisted header still dropped', r.headers.get('x-github-request-id') === null);
check('body still passes through', (await r.json()).ok === true);

// Upstream without the new headers: no phantom values appear.
// (Path stays under /repos/monobb558-pixel/ so the F02 path gate
// lets it reach the upstream stub.)
globalThis.fetch = async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
const r2 = await relay.fetch(authed('https://relay.example/repos/monobb558-pixel/x'), ENV);
check('absent ratelimit headers stay absent', r2.headers.get('x-ratelimit-remaining') === null && r2.headers.get('retry-after') === null && r2.headers.get('etag') === null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
