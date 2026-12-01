// test-fix-w24-wk-sps-store-f05-2026-12-01.mjs — source-push-staging/store.mjs F05.
// list() parsed every payload with a bare JSON.parse inside .map(), so one
// corrupt (non-JSON) payload threw and failed the whole /v1/candidates and
// /v1/quarantine response (mapped to 503 upstream). Unparsable rows are now
// skipped so healthy candidates still list.
// Run: node test-fix-w24-wk-sps-store-f05-2026-12-01.mjs
import { Store } from './source-push-staging/store.mjs';

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { console.log((cond ? 'PASS' : 'FAIL') + ' — ' + name + (cond ? '' : ' ' + extra)); cond ? pass++ : fail++; };

// Minimal D1-shaped fake: prepare().bind().all() returns canned rows.
const fakeDb = (rows) => ({ prepare: () => ({ bind: () => ({ all: async () => ({ results: rows }) }) }) });
const good = (id) => ({ payload: JSON.stringify({ id, video: 'dQw4w9WgXcQ' }) });

let items = await new Store(fakeDb([good('a'), good('b')])).list('verified');
check('all-good rows list unchanged', items.length === 2 && items[0].id === 'a' && items[1].id === 'b', JSON.stringify(items));

items = await new Store(fakeDb([good('a'), { payload: '{not json' }, good('c')])).list('verified');
check('one corrupt row in the middle is skipped, healthy rows list', items.length === 2 && items[0].id === 'a' && items[1].id === 'c', JSON.stringify(items));

items = await new Store(fakeDb([{ payload: 'garbage' }, good('b')])).list('verified');
check('corrupt first row is skipped', items.length === 1 && items[0].id === 'b', JSON.stringify(items));

items = await new Store(fakeDb([{ payload: '{bad' }, { payload: '[1,2' }])).list('verified');
check('all-corrupt rows -> empty list, no throw', Array.isArray(items) && items.length === 0, JSON.stringify(items));

items = await new Store(fakeDb([])).list('verified');
check('empty inbox -> empty list', Array.isArray(items) && items.length === 0);

items = await new Store(fakeDb([{ payload: 'null' }, good('b')])).list('verified');
check('JSON null payload parses (kept, as before)', items.length === 2 && items[0] === null && items[1].id === 'b', JSON.stringify(items));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
