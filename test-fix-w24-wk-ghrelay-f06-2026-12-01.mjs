// test-fix-w24-wk-ghrelay-f06-2026-12-01.mjs — kahwa-ghrelay.js F06 regression test.
// Non-GET/HEAD request bodies used to be buffered with no size limit
// (await req.arrayBuffer() before the upstream call). Bodies over 1 MiB are now
// rejected with 413 before (declared Content-Length) or after (actual bytes)
// buffering, and the upstream is never called for them.
// Run: node test-fix-w24-wk-ghrelay-f06-2026-12-01.mjs
import relay from './kahwa-ghrelay.js';

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS' : 'FAIL') + ' — ' + name + (cond ? '' : ' ' + extra)); cond ? pass++ : fail++; };

// F01 auth gate (kahwa-ghrelay.js:8): header x-kahwa-key must equal
// env.KAHWA_KEY, fail-closed (an unset key denies every caller).
// The key below is a clearly-fake test-only value, never a real secret.
const TEST_KEY = "test-only-fake-kahwa-key";
const ENV = { KAHWA_KEY: TEST_KEY };
const authed = (url) => new Request(url, { headers: { "x-kahwa-key": TEST_KEY } });

let upstreamCalls = 0;
globalThis.fetch = async () => { upstreamCalls++; return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } }); };

const post = (body, extraHeaders = {}) => relay.fetch(new Request('https://relay.example/repos/monobb558-pixel/x/issues', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-kahwa-key': TEST_KEY, ...extraHeaders }, body,
}), ENV);

// Small body: relayed as before.
upstreamCalls = 0;
let r = await post(JSON.stringify({ title: 't' }));
check('small POST relays (200)', r.status === 200 && upstreamCalls === 1);

// Declared Content-Length over the cap: 413, upstream never called.
// (Undici sets content-length automatically from a string body; the explicit
// header here overrides it for the test.)
upstreamCalls = 0;
r = await post('x'.repeat(100), { 'content-length': String(1048577) });
check('content-length 1 MiB+1 -> 413, no upstream call', r.status === 413 && upstreamCalls === 0, 'status=' + r.status);

// Actual body over the cap with no usable declared length: 413, no upstream.
// A Request built from a stream has no content-length; node sets it from the
// string body when known, so use a ReadableStream body to force chunked read.
upstreamCalls = 0;
const big = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('x'.repeat(1048577))); c.close(); } });
r = await relay.fetch(new Request('https://relay.example/repos/monobb558-pixel/x/issues', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-kahwa-key': TEST_KEY }, body: big, duplex: 'half',
}), ENV);
check('streamed body 1 MiB+1 -> 413, no upstream call', r.status === 413 && upstreamCalls === 0, 'status=' + r.status);

// Exactly at the cap: relayed.
upstreamCalls = 0;
r = await post('x'.repeat(1048576));
check('body exactly 1 MiB relays (200)', r.status === 200 && upstreamCalls === 1, 'status=' + r.status);

// GET is unaffected by the cap logic.
upstreamCalls = 0;
r = await relay.fetch(authed('https://relay.example/repos/monobb558-pixel/x'), ENV);
check('GET still relays (200)', r.status === 200 && upstreamCalls === 1, 'status=' + r.status);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
