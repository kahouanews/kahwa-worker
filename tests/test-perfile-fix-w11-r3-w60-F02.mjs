// Regression tests: w60-F02 — record/claimStoryEvent write path destroys
// the dedupe set when the lenient read fails or the stored value is corrupt
// (fix-everything round-5 w11, 2 Dec 2026 — applied after Momo's fresh
// plain-words go-ahead 12:23 CET; banked twice before on execution-risk
// trips. Run on the patched branch AND on pristine main before the PR.)
//
// Defect: both write paths did read-modify-write through the lenient
// `readStoryEvents` (KV get rejection AND corrupt JSON / non-array both
// collapse to `[]`), then `put` the single-entry set back — wiping the
// whole day's per-page dedupe set, so already-posted stories could re-post.
// Fix: the write paths read through the new `readStoryEventsForWrite`
// (get rejection OR corrupt/non-array value THROWS; missing key still [])
// and return false WITHOUT putting when the read throws. Callers already
// treat false as log-only, so this is the established contract.
// `readStoryEvents` (lenient, read paths) and `readStoryEventsStrict` are
// NOT changed by this fix. NOTE: w60-F03 has since MERGED, so Strict now
// THROWS on corrupt/non-array too (it no longer returns []); the scope
// guard below expects that throw. The new readStoryEventsForWrite reader
// pins the write path's fail-closed contract explicitly.
//
// Expected: all checks PASS on the patched branch. On pristine main the
// corrupt / non-array / throwing-get record+claim checks FAIL (pristine
// returns true and wipes the set to [C]), and `readStoryEventsForWrite`
// is not exported at all.
// Run: node tests/test-perfile-fix-w11-r3-w60-F02.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function loadWorker() {
  const src = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "w60f02-test-"));
  const file = join(dir, "worker-under-test.mjs");
  writeFileSync(file, src);
  return import(pathToFileURL(file).href);
}
const W = await loadWorker();

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const NOW = Date.now();
const PAGE = "sports";
const DATE = "2026-12-01";
const KEY = `story:events:${PAGE}:${DATE}`;
const rec = (title, hash, extra = {}) => ({
  title, hash, identity: "ent|" + title.toLowerCase().replace(/[^a-z]+/g, "-"),
  at: new Date(NOW).toISOString(), firstPostedMs: NOW, ...extra,
});
function stubKV(seed, opts = {}) {
  const store = new Map(Object.entries(seed || {}));
  let puts = 0;
  return {
    store, puts: () => puts,
    env: {
      KAHWA_STATE: {
        get: async (k) => {
          if (opts.getThrows) throw new Error("KV read boom");
          return store.has(k) ? store.get(k) : null;
        },
        put: async (k, v) => {
          if (opts.putThrows) throw new Error("KV write boom");
          puts++;
          store.set(k, v);
        },
      },
    },
  };
}
const titles = (s) => JSON.parse(s.store.get(KEY) || "[]").map((e) => e.title);
const rawOf = (s) => s.store.get(KEY);

// The new reader must exist on the patched branch (absent on pristine).
const hasForWrite = typeof W.readStoryEventsForWrite === "function";
check("readStoryEventsForWrite is exported", hasForWrite);

// --- Direct reader behaviour (guarded: FAIL on pristine where it is absent).
if (hasForWrite) {
  const s = stubKV({ [KEY]: "{not json" });
  let threw = false; try { await W.readStoryEventsForWrite(s.env, PAGE, DATE, NOW); } catch { threw = true; }
  check("forWrite throws on corrupt JSON", threw);
  const s2 = stubKV({ [KEY]: '"just a string"' });
  threw = false; try { await W.readStoryEventsForWrite(s2.env, PAGE, DATE, NOW); } catch { threw = true; }
  check("forWrite throws on non-array value", threw);
  const s3 = stubKV({}, { getThrows: true });
  threw = false; try { await W.readStoryEventsForWrite(s3.env, PAGE, DATE, NOW); } catch { threw = true; }
  check("forWrite throws on KV get rejection", threw);
  const s4 = stubKV({});
  check("forWrite returns [] on missing key", JSON.stringify(await W.readStoryEventsForWrite(s4.env, PAGE, DATE, NOW)) === "[]");
  const s5 = stubKV({ [KEY]: JSON.stringify([rec("A", "h1"), rec("B", "h2")]) });
  check("forWrite returns live set on healthy value", JSON.stringify((await W.readStoryEventsForWrite(s5.env, PAGE, DATE, NOW)).map((e) => e.title)) === JSON.stringify(["A", "B"]));
} else {
  check("forWrite throws on corrupt JSON (missing export)", false, "readStoryEventsForWrite not exported");
  check("forWrite throws on non-array value (missing export)", false, "readStoryEventsForWrite not exported");
  check("forWrite throws on KV get rejection (missing export)", false, "readStoryEventsForWrite not exported");
  check("forWrite returns [] on missing key (missing export)", false, "readStoryEventsForWrite not exported");
  check("forWrite returns live set on healthy value (missing export)", false, "readStoryEventsForWrite not exported");
}

// --- Corrupt / throwing-get writes must fail closed: false, NO put, set preserved.
{
  const seed = JSON.stringify([rec("A", "h1"), rec("B", "h2")]);
  const s = stubKV({ [KEY]: seed }); s.store.set(KEY, "{not json");
  const ok = await W.recordStoryEvent(s.env, PAGE, DATE, { title: "C", hash: "h3", identity: "ent|c", nowMs: NOW, firstPostedMs: NOW });
  check("corrupt+record returns false", ok === false, JSON.stringify(ok));
  check("corrupt+record makes NO put", s.puts() === 0, `puts=${s.puts()}`);
  check("corrupt+record preserves stored bytes", s.store.get(KEY) === "{not json");
}
{
  const s = stubKV({ [KEY]: JSON.stringify([rec("A", "h1"), rec("B", "h2")]) }); s.store.set(KEY, "{not json");
  const ok = await W.claimStoryEvent(s.env, PAGE, DATE, "C", "h3", "ent|c", NOW);
  check("corrupt+claim returns false", ok === false, JSON.stringify(ok));
  check("corrupt+claim makes NO put", s.puts() === 0, `puts=${s.puts()}`);
  check("corrupt+claim preserves stored bytes", s.store.get(KEY) === "{not json");
}
{
  const s = stubKV({ [KEY]: JSON.stringify([rec("A", "h1"), rec("B", "h2")]) }); s.store.set(KEY, '"just a string"');
  const ok = await W.recordStoryEvent(s.env, PAGE, DATE, { title: "C", hash: "h3", identity: "ent|c", nowMs: NOW, firstPostedMs: NOW });
  check("non-array+record returns false, no put, preserved", ok === false && s.puts() === 0 && s.store.get(KEY) === '"just a string"', `ok=${ok} puts=${s.puts()}`);
}
{
  const s = stubKV({ [KEY]: JSON.stringify([rec("A", "h1"), rec("B", "h2")]) }); s.store.set(KEY, "42");
  const ok = await W.claimStoryEvent(s.env, PAGE, DATE, "C", "h3", "ent|c", NOW);
  check("non-array-number+claim returns false, no put, preserved", ok === false && s.puts() === 0 && s.store.get(KEY) === "42", `ok=${ok} puts=${s.puts()}`);
}
{
  const s = stubKV({ [KEY]: JSON.stringify([rec("A", "h1"), rec("B", "h2")]) }, { getThrows: true });
  const ok = await W.recordStoryEvent(s.env, PAGE, DATE, { title: "C", hash: "h3", identity: "ent|c", nowMs: NOW, firstPostedMs: NOW });
  check("throwing-get+record returns false, no put, preserved", ok === false && s.puts() === 0 && JSON.parse(s.store.get(KEY)).length === 2, `ok=${ok} puts=${s.puts()}`);
}
{
  const s = stubKV({ [KEY]: JSON.stringify([rec("A", "h1"), rec("B", "h2")]) }, { getThrows: true });
  const ok = await W.claimStoryEvent(s.env, PAGE, DATE, "C", "h3", "ent|c", NOW);
  check("throwing-get+claim returns false, no put, preserved", ok === false && s.puts() === 0 && JSON.parse(s.store.get(KEY)).length === 2, `ok=${ok} puts=${s.puts()}`);
}

// --- Healthy / missing-key behaviour is unchanged.
{
  const s = stubKV({ [KEY]: JSON.stringify([rec("A", "h1"), rec("B", "h2")]) });
  const ok = await W.recordStoryEvent(s.env, PAGE, DATE, { title: "C", hash: "h3", identity: "ent|c", nowMs: NOW, firstPostedMs: NOW });
  check("healthy+record returns true and keeps [A,B,C]", ok === true && JSON.stringify(titles(s)) === JSON.stringify(["A", "B", "C"]), JSON.stringify(titles(s)));
}
{
  const s = stubKV({ [KEY]: JSON.stringify([rec("A", "h1"), rec("B", "h2")]) });
  const ok = await W.claimStoryEvent(s.env, PAGE, DATE, "C", "h3", "ent|c", NOW);
  check("healthy+claim returns true and appends claim", ok === true && titles(s).length === 3 && titles(s)[2] === "C" && JSON.parse(rawOf(s))[2].claimed === true, JSON.stringify(titles(s)));
}
{
  const s = stubKV({});
  const ok = await W.recordStoryEvent(s.env, PAGE, DATE, { title: "C", hash: "h3", identity: "ent|c", nowMs: NOW, firstPostedMs: NOW });
  check("missing-key+record returns true and writes [C]", ok === true && JSON.stringify(titles(s)) === JSON.stringify(["C"]), JSON.stringify(titles(s)));
}
{
  const s = stubKV({});
  const ok = await W.claimStoryEvent(s.env, PAGE, DATE, "C", "h3", "ent|c", NOW);
  check("missing-key+claim returns true and writes claim", ok === true && titles(s).length === 1 && JSON.parse(rawOf(s))[0].claimed === true, JSON.stringify(titles(s)));
}
{
  // Already-recorded identity: still a no-op with NO put (anchor never moves).
  const s = stubKV({ [KEY]: JSON.stringify([rec("A", "h1", { identity: "ent|c" })]) });
  const ok = await W.recordStoryEvent(s.env, PAGE, DATE, { title: "C", hash: "h9", identity: "ent|c", nowMs: NOW, firstPostedMs: NOW + 60000 });
  check("already-recorded identity: true, no put, anchor kept", ok === true && s.puts() === 0 && JSON.parse(rawOf(s))[0].firstPostedMs === NOW, `puts=${s.puts()}`);
}
{
  // Already-claimed identity: still true with NO put.
  const s = stubKV({ [KEY]: JSON.stringify([rec("A", "h1", { identity: "ent|c", claimed: true, until: NOW + 300000 })]) });
  const ok = await W.claimStoryEvent(s.env, PAGE, DATE, "A", "h1", "ent|c", NOW);
  check("already-claimed identity: true, no put", ok === true && s.puts() === 0, `puts=${s.puts()}`);
}
{
  // Same-hash claim replaced by the real record, firstSeenMs kept.
  const s = stubKV({ [KEY]: JSON.stringify([rec("A", "h1", { claimed: true, until: NOW + 300000, firstSeenMs: NOW - 120000 })]) });
  const ok = await W.recordStoryEvent(s.env, PAGE, DATE, { title: "A", hash: "h1", identity: "ent|a", nowMs: NOW, firstPostedMs: NOW });
  const back = JSON.parse(rawOf(s))[0];
  check("claim replaced by record, firstSeenMs kept", ok === true && back.claimed === undefined && back.firstSeenMs === NOW - 120000, JSON.stringify(back));
}
{
  // Put failure on a healthy read still returns false (existing contract).
  const s = stubKV({ [KEY]: JSON.stringify([rec("A", "h1")]) }, { putThrows: true });
  const ok = await W.recordStoryEvent(s.env, PAGE, DATE, { title: "C", hash: "h3", identity: "ent|c", nowMs: NOW, firstPostedMs: NOW });
  check("put-failure+record returns false", ok === false, JSON.stringify(ok));
}

// --- Scope guards: the lenient read and the strict read are untouched.
{
  const s = stubKV({ [KEY]: "{not json" });
  check("readStoryEvents (lenient) still returns [] on corrupt", JSON.stringify(await W.readStoryEvents(s.env, PAGE, DATE, NOW)) === "[]");
  // w60-F03 MERGED: Strict now throws on corrupt (no longer returns []).
  let strictThrew = false;
  try { await W.readStoryEventsStrict(s.env, PAGE, DATE, NOW); } catch { strictThrew = true; }
  check("readStoryEventsStrict throws on corrupt (w60-F03 merged)", strictThrew);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
