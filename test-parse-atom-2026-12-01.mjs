// test-parse-atom-2026-12-01.mjs — source-push-staging/atom.mjs regression test
// (wk-sps-atom-F01). parseAtom is the sole trust boundary for inbound YouTube
// PubSubHubbub deliveries and had zero test coverage. This file pins its
// accept/reject table so a future edit cannot silently widen acceptance
// (e.g. accept a wrong-channel feed) or break legitimate feeds.
//
// Cases marked CURRENT-BEHAVIOR pin what the parser does today; the trio
// still owns the contract questions in wk-sps-atom-F02 (future/inverted
// stamps, un-normalized offset strings) and -F03 (over-strict corners) —
// those cases assert today's behavior, they do not decide the contract.
// Run: node test-parse-atom-2026-12-01.mjs
import { parseAtom } from './source-push-staging/atom.mjs';

const CH = 'UC1234567890abcdefghijkl'; // UC + 22
const TOPIC = 'https://www.youtube.com/xml/feeds/videos.xml?channel_id=' + CH;
const VID = 'dQw4w9WgXcQ';
const enc = (s) => new TextEncoder().encode(s);

function feed({ self = TOPIC, video = VID, channel = CH, id = 'yt:video:' + VID,
  published = '2026-11-30T10:00:00Z', updated = '2026-11-30T10:05:00Z',
  title = 'Test title', extra = '', decl = '<?xml version="1.0" encoding="UTF-8"?>',
  desc = '<media:description>Desc text</media:description>' } = {}) {
  return decl + `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/"><link rel="self" href="${self}"/><id>yt:channel:${channel}</id><title>Ch</title>${extra}<entry><id>${id}</id><yt:videoId>${video}</yt:videoId><yt:channelId>${channel}</yt:channelId><title>${title}</title><published>${published}</published><updated>${updated}</updated><media:group>${desc}</media:group></entry></feed>`;
}
const entryOf = () => feed().match(/<entry>[\s\S]*<\/entry>/)[0];

let pass = 0, fail = 0;
const check = (name, fn, want) => { // want: 'ok' | 'throw'
  try {
    const r = fn();
    if (want === 'ok') { pass++; console.log('PASS  ' + name); }
    else { fail++; console.log('FAIL  ' + name + ' -> expected throw, got ' + JSON.stringify(r).slice(0, 120)); }
  } catch (e) {
    if (want === 'throw') { pass++; console.log('PASS  ' + name + ' -> threw: ' + e.message); }
    else { fail++; console.log('FAIL  ' + name + ' -> unexpected throw: ' + e.message); }
  }
};
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (ok) { pass++; console.log('PASS  ' + name); } else { fail++; console.log('FAIL  ' + name + ' -> got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want)); } };

// --- Happy path + returned shape ---
check('valid YouTube-style feed parses', () => parseAtom(enc(feed()), CH, TOPIC), 'ok');
eq('returned entry shape', parseAtom(enc(feed()), CH, TOPIC)[0], { channel: CH, video: VID, title: 'Test title', description: 'Desc text', published: '2026-11-30T10:00:00Z', updated: '2026-11-30T10:05:00Z', source_url: 'https://www.youtube.com/watch?v=' + VID });
eq('missing media:description -> null', parseAtom(enc(feed({ desc: '' })), CH, TOPIC)[0].description, null);
check('no XML declaration parses', () => parseAtom(enc(feed({ decl: '' })), CH, TOPIC), 'ok');
check('fractional seconds parse', () => parseAtom(enc(feed({ published: '2026-11-30T10:00:00.123456789Z', updated: '2026-11-30T10:05:00.5Z' })), CH, TOPIC), 'ok');
check('10 entries parse (max)', () => parseAtom(enc(feed().replace(/<entry>[\s\S]*<\/entry>/, entryOf().repeat(10))), CH, TOPIC), 'ok');
check('duplicate video twice in one feed returns both', () => parseAtom(enc(feed().replace(/<entry>[\s\S]*<\/entry>/, entryOf() + entryOf())), CH, TOPIC), 'ok');

// --- Trust boundary: rejections ---
check('self link mismatch rejected', () => parseAtom(enc(feed({ self: TOPIC + '&x=1' })), CH, TOPIC), 'throw');
check('wrong channel rejected', () => parseAtom(enc(feed({ channel: 'UC0000000000000000000000' })), CH, TOPIC), 'throw');
check('bad video id rejected', () => parseAtom(enc(feed({ video: 'short' })), CH, TOPIC), 'throw');
check('id/video mismatch rejected', () => parseAtom(enc(feed({ id: 'yt:video:AAAAAAAAAAA' })), CH, TOPIC), 'throw');
check('tombstone rejected', () => parseAtom(enc(feed({ extra: '<at:deleted-entry xmlns:at="http://purl.org/atompub/tombstones/1.0" ref="yt:video:' + VID + '"/>' })), CH, TOPIC), 'throw');
check('invalid date rejected (Feb 30)', () => parseAtom(enc(feed({ published: '2026-02-30T10:00:00Z' })), CH, TOPIC), 'throw');
check('unknown entity rejected', () => parseAtom(enc(feed({ title: 'A &nbsp; B' })), CH, TOPIC), 'throw');
check('11 entries rejected', () => parseAtom(enc(feed().replace(/<entry>[\s\S]*<\/entry>/, entryOf().repeat(11))), CH, TOPIC), 'throw');
check('0 entries rejected', () => parseAtom(enc(feed().replace(/<entry>[\s\S]*<\/entry>/, '')), CH, TOPIC), 'throw');
check('out-of-range char ref rejected', () => parseAtom(enc(feed({ title: 'A &#xD800; B' })), CH, TOPIC), 'throw');

// --- Entities ---
eq('named entity decoded in title', parseAtom(enc(feed({ title: 'A &amp; B' })), CH, TOPIC)[0].title, 'A & B');
eq('numeric char ref decoded', parseAtom(enc(feed({ title: 'A &#65; B' })), CH, TOPIC)[0].title, 'A A B');

// --- CURRENT BEHAVIOR (F02: trio owns the contract; pin today, do not decide) ---
check('CURRENT-BEHAVIOR: future published accepted', () => parseAtom(enc(feed({ published: '2030-01-01T00:00:00Z', updated: '2030-01-01T00:00:00Z' })), CH, TOPIC), 'ok');
check('CURRENT-BEHAVIOR: updated earlier than published accepted', () => parseAtom(enc(feed({ published: '2026-11-30T10:00:00Z', updated: '2026-11-29T10:00:00Z' })), CH, TOPIC), 'ok');
eq('CURRENT-BEHAVIOR: offset stamp accepted, raw string kept verbatim', parseAtom(enc(feed({ published: '2026-11-30T12:00:00+02:00', updated: '2026-11-30T12:05:00+02:00' })), CH, TOPIC)[0].published, '2026-11-30T12:00:00+02:00');

// --- CURRENT BEHAVIOR (F03: trio owns strictness; pin today, do not decide) ---
check('CURRENT-BEHAVIOR: standalone decl rejected', () => parseAtom(enc(feed({ decl: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' })), CH, TOPIC), 'throw');
check('CURRENT-BEHAVIOR: single-quote decl rejected', () => parseAtom(enc(feed({ decl: "<?xml version='1.0' encoding='UTF-8'?>" })), CH, TOPIC), 'throw');
check('CURRENT-BEHAVIOR: version 1.1 rejected', () => parseAtom(enc(feed({ decl: '<?xml version="1.1" encoding="UTF-8"?>' })), CH, TOPIC), 'throw');
check('CURRENT-BEHAVIOR: lowercase t/z rejected', () => parseAtom(enc(feed({ published: '2026-11-30t10:00:00z', updated: '2026-11-30t10:00:00z' })), CH, TOPIC), 'throw');
check('CURRENT-BEHAVIOR: leap second rejected', () => parseAtom(enc(feed({ published: '2026-06-30T23:59:60Z', updated: '2026-06-30T23:59:60Z' })), CH, TOPIC), 'throw');
check('lowercase utf-8 encoding ACCEPTED (regex /i flag)', () => parseAtom(enc(feed({ decl: '<?xml version="1.0" encoding="utf-8"?>' })), CH, TOPIC), 'ok');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
