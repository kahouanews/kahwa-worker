// test-perfile-fix-wg-f.mjs — regression tests for per-file fix wave cluster wg-f
// (kahwa-worker goalbot-worker.js, parts wg17–wg19). All 9 briefs implemented:
//   wg17-F01: DO spDecide must not latch st.big on a REJECTED big check (KV parity)
//   wg17-F02: sp_release pinned to the ledger that took the slot (via do/kv)
//   wg18-F01: skip flags mirrored to the DO so a level-2 KV drop cannot lose a cooldown
//   wg18-F02 + wg19-F04 (ONE fix): S.get(k,"json") returns null on corrupt JSON, never throws
//   wg18-F03: dmemSet evicts expired-then-oldest instead of clearing the whole map
//   wg19-F01: woopPost assumes published only on a post-send timeout abort, not any fetch throw
//   wg19-F02: kvFlush keeps the counts for the next flush when the DO call fails
//   wg19-F03: kcPrune pages the whole kc: keyspace (startAfter + resume cursor)
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import {
  spHandle, spDecide, spDO, postStory, wrapState, kvFlush,
  kvCacheClear, kvbReset, kcHandle, woopPost,
} from "./goalbot-worker.js";

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`);
  cond ? pass++ : fail++;
}

const dzDay = (t) => new Date(t + 3600000).toISOString().slice(0, 10);
// Fixed peak-hour Algiers time (20:30 Algiers = 19:30 UTC) so peak/reserve math is deterministic.
const NOW0 = Date.UTC(2026, 10, 30, 19, 30, 0);

// ---------- mocks ----------
class FakeKV {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.has(k) ? this.m.get(k) : null; }
  async put(k, v) { this.m.set(k, String(v)); }
  async delete(k) { this.m.delete(k); }
  async list() { return { keys: [], list_complete: true }; }
}

class MapStore {
  constructor() { this.m = new Map(); }
  async get(k) {
    if (Array.isArray(k)) { const out = new Map(); for (const key of k) if (this.m.has(key)) out.set(key, this.m.get(key)); return out; }
    return this.m.has(k) ? this.m.get(k) : undefined;
  }
  async put(k, v) { if (k && typeof k === "object" && !Array.isArray(k)) { for (const [kk, vv] of Object.entries(k)) this.m.set(kk, vv); return; } this.m.set(k, v); }
  async delete(k) { if (Array.isArray(k)) { for (const key of k) this.m.delete(key); return; } this.m.delete(k); }
  async list({ prefix = "", limit, startAfter } = {}) {
    let ks = [...this.m.keys()].filter((k) => k.startsWith(prefix)).sort();
    if (startAfter) ks = ks.filter((k) => k > startAfter);
    if (limit != null) ks = ks.slice(0, limit);
    return new Map(ks.map((k) => [k, this.m.get(k)]));
  }
}

function seedPlan(store, { n, big, last, day }) {
  store.m.set("sp:plan", { day: day || dzDay(Date.now()), n, big, last, keys: {}, q: [], log: [] });
}

// DO stub routing sp_*/kc_* to the REAL spHandle/kcHandle, with failure injection by call count.
function makeSpEnv({ failFirst = 0, failAfter = Infinity, seedDON = null, seedKVN = null } = {}) {
  const doStore = new MapStore(), kv = new FakeKV();
  if (seedDON != null) seedPlan(doStore, { n: seedDON, big: false, last: 0 });
  if (seedKVN != null) kv.m.set("spfb:" + dzDay(Date.now()), JSON.stringify({ n: seedKVN, last: 0, keys: {}, big: false }));
  let calls = 0;
  const stub = {
    fetch: async (_url, init) => {
      calls++;
      if (calls <= failFirst || calls > failAfter) throw new Error("do down");
      const body = JSON.parse(init.body);
      if (String(body.op || "").startsWith("sp_")) return { json: async () => spHandle(doStore, body) };
      if (String(body.op || "").startsWith("kc_")) return { json: async () => kcHandle(doStore, body) };
      return { json: async () => ({ ok: true }) };
    },
  };
  const env = { STATE: kv, QUOTA: { idFromName: () => "page", get: () => stub } };
  return { env, doStore, kv, calls: () => calls };
}
const doN = (s) => (s.m.get("sp:plan") || {}).n;
const kvN = async (kv) => { const v = await kv.get("spfb:" + dzDay(Date.now())); return v ? JSON.parse(v).n : null; };

// ---------- wg17-F01: rejected big check must not latch st.big ----------
{
  const st = { day: dzDay(NOW0), n: 15, big: false, last: NOW0 - 3600e3, keys: {}, q: [], log: [] };
  const d = spDecide(st, { kind: "scorers", prio: 4, big: true }, NOW0);
  check("wg17-F01a spDecide rejects over-cap big check", d.ok === false && d.why === "day_cap", JSON.stringify(d));
  check("wg17-F01b spDecide is pure: rejected big check leaves st.big false", st.big === false);

  const store = new MapStore();
  seedPlan(store, { n: 15, big: false, last: NOW0 - 3600e3, day: dzDay(NOW0) });
  const r1 = await spHandle(store, { op: "sp_check", kind: "scorers", prio: 4, big: true, now: NOW0 });
  check("wg17-F01c DO path: rejected big check returns day_cap", r1.ok === false && r1.why === "day_cap", JSON.stringify(r1));
  check("wg17-F01d DO path: stored big stays false after rejected big check", store.m.get("sp:plan").big === false);
  await spHandle(store, { op: "sp_release", now: NOW0 });
  const r2 = await spHandle(store, { op: "sp_check", kind: "goal", prio: 1, now: NOW0 });
  check("wg17-F01e after 1 release, normal goal is still capped at 12 (no latch)", r2.ok === false && r2.why === "day_cap", JSON.stringify(r2));

  // Positive control: an ACCEPTED big check latches big, and the big check itself uses cap 15.
  const store2 = new MapStore();
  seedPlan(store2, { n: 13, big: false, last: NOW0 - 3600e3, day: dzDay(NOW0) });
  const r3 = await spHandle(store2, { op: "sp_check", kind: "goal", prio: 1, big: true, now: NOW0 });
  check("wg17-F01f big goal at n=13 accepted under the big cap (15)", r3.ok === true, JSON.stringify(r3));
  check("wg17-F01g accepted big check latches st.big", store2.m.get("sp:plan").big === true);
  const store3 = new MapStore();
  seedPlan(store3, { n: 13, big: false, last: NOW0 - 3600e3, day: dzDay(NOW0) });
  const r4 = await spHandle(store3, { op: "sp_check", kind: "goal", prio: 1, now: NOW0 });
  check("wg17-F01h normal goal at n=13 rejected under the normal cap (12)", r4.ok === false && r4.why === "day_cap");

  // Queued-then-drained big story: no latch while queued, latch on drain-accept.
  const store4 = new MapStore();
  seedPlan(store4, { n: 0, big: false, last: NOW0, day: dzDay(NOW0) });
  const r5 = await spHandle(store4, { op: "sp_check", kind: "scorers", prio: 4, big: true, item: { text: "x" }, now: NOW0 });
  check("wg17-F01i spacing-blocked big story is queued", r5.ok === false && r5.queued === true, JSON.stringify(r5));
  check("wg17-F01j queued big story does not latch big", store4.m.get("sp:plan").big === false);
  const r6 = await spHandle(store4, { op: "sp_next", now: NOW0 + 21 * 60000 });
  check("wg17-F01k drained big story is accepted", r6.ok === true && !!r6.item, JSON.stringify(r6));
  check("wg17-F01l drain-accept latches big", store4.m.get("sp:plan").big === true);
}

// ---------- wg17-F02: release pinned to the ledger that took the slot ----------
{
  // (a) check tags via:"do"; a via:"do" release with the DO down fails visibly, touches neither ledger.
  const { env, doStore, kv } = makeSpEnv({ failAfter: 1 });
  const c1 = await spDO(env, { op: "sp_check", kind: "goal", prio: 1, key: "k-a" });
  check("wg17-F02a DO check tags via do", c1.ok === true && c1.via === "do", JSON.stringify(c1));
  check("wg17-F02b DO slot taken (n=1)", doN(doStore) === 1);
  const rel1 = await spDO(env, { op: "sp_release", key: "k-a", via: "do" });
  check("wg17-F02c via-do release with DO down fails visibly (no silent KV credit)", rel1.ok === false, JSON.stringify(rel1));
  check("wg17-F02d DO slot honestly still held (n=1, leaked not phantom-freed)", doN(doStore) === 1);
  check("wg17-F02e KV ledger untouched by the failed DO release", (await kvN(kv)) === null);

  // (b) reverse direction via postStory: check via KV (DO down), release must go to KV even after the DO recovers.
  const e2 = makeSpEnv({ failFirst: 1, seedDON: 5 });
  const p2 = await postStory(e2.env, { kind: "scorers", prio: 4, key: "k-b" }, "text", "", "");
  check("wg17-F02f postStory with no image releases (no_story_image)", p2.ok === false && p2.why === "no_story_image", JSON.stringify(p2));
  check("wg17-F02g KV slot given back (n=0)", (await kvN(e2.kv)) === 0);
  check("wg17-F02h DO slots of other stories NOT freed (n stays 5)", doN(e2.doStore) === 5);

  // (c) forward direction via postStory: check via DO, DO down at release -> DO slot stays, KV untouched.
  const e3 = makeSpEnv({ failAfter: 1 });
  const p3 = await postStory(e3.env, { kind: "scorers", prio: 4, key: "k-c" }, "text", "", "");
  check("wg17-F02i postStory DO-check then DO-down release", p3.ok === false && p3.why === "no_story_image");
  check("wg17-F02j DO slot still held (n=1)", doN(e3.doStore) === 1);
  check("wg17-F02k KV ledger untouched (no cross-credit)", (await kvN(e3.kv)) === null);

  // (d) no via = legacy behaviour preserved: DO down falls back to KV.
  const e4 = makeSpEnv({ failFirst: 99 });
  const c4 = await spDO(e4.env, { op: "sp_check", kind: "goal", prio: 1, key: "k-d" });
  check("wg17-F02l unpinned check falls back to KV when DO is down", c4.ok === true && c4.fallback === "kv" && c4.via === "kv", JSON.stringify(c4));
  const rel4 = await spDO(e4.env, { op: "sp_release", key: "k-d" });
  check("wg17-F02m unpinned release falls back to KV when DO is down", rel4.ok === true && rel4.fallback === "kv");
  check("wg17-F02n KV slot given back by unpinned release", (await kvN(e4.kv)) === 0);
}

// ---------- wg18-F01: skip flags mirrored to the DO at level 2 ----------
function makeWrapEnv({ lvlSeedW = 0 } = {}) {
  const doStore = new MapStore(), kv = new FakeKV();
  const today = new Date().toISOString().slice(0, 10);
  if (lvlSeedW) doStore.m.set("kvc:" + today, { r: 0, w: lvlSeedW, d: 0, l: 0, err: 0, q: 0 });
  const stub = {
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      if (String(body.op || "").startsWith("kc_")) return { json: async () => kcHandle(doStore, body) };
      return { json: async () => ({ ok: true }) };
    },
  };
  return { env: { STATE: kv, QUOTA: { idFromName: () => "page", get: () => stub } }, doStore, kv };
}
{
  kvCacheClear(); kvbReset();
  const { env, doStore, kv } = makeWrapEnv({ lvlSeedW: 950 }); // w 950 + 150 reserve = 110% -> level 2
  const w1 = wrapState(env);
  await w1.STATE.put("zskip", "429", { expirationTtl: 3600 });
  check("wg18-F01a level-2 zskip put: no durable KV write (throttled, as before)", (await kv.get("zskip")) === null);
  const mir = doStore.m.get("kc:kvm:zskip");
  check("wg18-F01b level-2 zskip put: DO mirror holds the flag", mir && mir.v === "429", JSON.stringify(mir));
  // Fresh isolate (cache cleared): the flag must read back from the mirror, not vanish.
  kvCacheClear();
  const w2 = wrapState(env);
  check("wg18-F01c level-2 zskip put: fresh isolate reads the flag via the mirror", (await w2.STATE.get("zskip")) === "429");
  // Delete at level 2 tombstones the mirror, so a fresh isolate reads null.
  await w2.STATE.delete("zskip");
  kvCacheClear();
  const w3 = wrapState(env);
  check("wg18-F01d level-2 zskip delete: fresh isolate reads null (mirror tombstoned)", (await w3.STATE.get("zskip")) === null);
  // Scope: diagnostics (aptest) are NOT mirrored — only the five skip flags are.
  const w4 = wrapState(env);
  await w4.STATE.put("aptest", "x", { expirationTtl: 3600 });
  check("wg18-F01e level-2 aptest put: still dropped, not mirrored (scope is skip flags only)",
    (await kv.get("aptest")) === null && !doStore.m.has("kc:kvm:aptest"));
  kvCacheClear();
  const w5 = wrapState(env);
  check("wg18-F01f level-2 aptest: fresh isolate reads null", (await w5.STATE.get("aptest")) === null);
  // Control: level 0 still writes straight to KV.
  kvCacheClear(); kvbReset();
  const c = makeWrapEnv({ lvlSeedW: 0 });
  const w6 = wrapState(c.env);
  await w6.STATE.put("zskip", "429", { expirationTtl: 3600 });
  check("wg18-F01g control level-0 zskip put: durable KV write present", (await c.kv.get("zskip")) === "429");
}

// ---------- wg18-F02 + wg19-F04: corrupt cached JSON reads as a miss ----------
{
  kvCacheClear(); kvbReset();
  const mgetMap = {
    "tsdb:2026-11-30": { v: "not-json{" },
    "sb:eng:20261130": { v: "not-json{" },
    "cup:ucl:2026-11-30": { v: "not-json{" },
    "t2sb:eng:2026-11-30": { v: "not-json{" },
    "cxst:eng": { v: "not-json{" },
    "cxwk:abc123": { v: "not-json{" },
    "cxact:12345": { v: "not-json{" },
    "sb:esp:20261130": { v: "[1,2]" },
  };
  const { env } = makeWrapEnv();
  // Route kc_mget through the corrupt map (legacy-migrate shape), everything else via kcHandle.
  const origGet = env.QUOTA.get;
  env.QUOTA.get = () => ({
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.op === "kc_mget") {
        const m = {};
        for (const k of body.keys || []) if (mgetMap[k]) m[k] = mgetMap[k];
        return { json: async () => ({ ok: true, m }) };
      }
      return { json: async () => ({ ok: true, lvl: 0 }) };
    },
  });
  const w = wrapState(env);
  const keys = ["tsdb:2026-11-30", "sb:eng:20261130", "cup:ucl:2026-11-30", "t2sb:eng:2026-11-30", "cxst:eng", "cxwk:abc123", "cxact:12345"];
  for (const k of keys) {
    let v = "THREW", threw = null;
    try { v = await w.STATE.get(k, "json"); } catch (e) { threw = e; }
    check(`wg18-F02/wg19-F04 corrupt ${k} reads as null, no throw`, threw === null && v === null, threw ? String(threw).slice(0, 60) : JSON.stringify(v));
  }
  const good = await w.STATE.get("sb:esp:20261130", "json");
  check("wg18-F02/wg19-F04 valid JSON still parses", Array.isArray(good) && good.length === 2, JSON.stringify(good));
  const raw = await w.STATE.get("sb:eng:20261130");
  check("wg18-F02/wg19-F04 non-json get still returns the raw string", raw === "not-json{", JSON.stringify(raw));
  env.QUOTA.get = origGet;
}

// ---------- wg18-F03: dmemSet evicts oldest, never wipes the map ----------
{
  kvCacheClear(); kvbReset();
  const { env, kv } = makeWrapEnv();
  env.QUOTA.get = () => ({ fetch: async () => { throw new Error("do down"); } });
  const put = async (i) => { const w = wrapState(env); await w.STATE.put("ev:test-" + i, "v" + i); };
  for (let i = 0; i < 4100; i++) await put(i);
  const getFresh = async (k) => { const w = wrapState(env); return w.STATE.get(k); };
  check("wg18-F03a after 4100 DO-down puts: mid-range mark ev:test-1500 SURVIVES (no clear-all)",
    (await getFresh("ev:test-1500")) === "v1500");
  check("wg18-F03b after 4100 DO-down puts: newest mark ev:test-4099 readable",
    (await getFresh("ev:test-4099")) === "v4099");
  check("wg18-F03c after 4100 DO-down puts: oldest DMEM-only marks ARE evicted (bounded memory)",
    (await getFresh("ev:test-500")) === null && (await getFresh("ev:test-999")) === null);
  check("wg18-F03d first-300 budget writes reached KV, so ev:test-0 still reads back",
    (await getFresh("ev:test-0")) === "v0" && (await kv.get("ev:test-0")) === "v0");
}

// ---------- wg19-F02: kvFlush retains counts when the DO call fails ----------
{
  kvCacheClear(); kvbReset();
  const adds = [];
  const doStore = new MapStore(), kv = new FakeKV();
  let failDo = false;
  const stub = {
    fetch: async (_url, init) => {
      if (failDo) throw new Error("do down");
      const body = JSON.parse(init.body);
      if (body.add) adds.push({ ...body.add });
      if (String(body.op || "").startsWith("kc_")) return { json: async () => kcHandle(doStore, body) };
      return { json: async () => ({ ok: true }) };
    },
  };
  const env = { STATE: kv, QUOTA: { idFromName: () => "page", get: () => stub } };
  await kvFlush(env); // drain any counts left by earlier blocks
  adds.length = 0;
  const w = wrapState(env);
  await w.STATE.get("plain:key:1"); await w.STATE.get("plain:key:2"); await w.STATE.get("plain:key:3");
  failDo = true;
  await kvFlush(env); // DO down: must NOT deliver, must NOT drop
  check("wg19-F02a failed flush delivers nothing to the DO", adds.length === 0);
  failDo = false;
  await kvFlush(env); // DO back: the retained counts arrive now
  check("wg19-F02b retained counts delivered on the next flush (r=3)", adds.length === 1 && adds[0].r === 3, JSON.stringify(adds[0]));
  await kvFlush(env); // next flush: nothing retained to re-send
  check("wg19-F02c retained counts delivered exactly once (next flush has r=0)", adds.length === 2 && adds[1].r === 0, JSON.stringify(adds[1]));
}

// ---------- wg19-F03: kcPrune pages past the first 2000 keys ----------
{
  const store = new MapStore();
  const now = Date.now();
  for (let i = 0; i < 2500; i++) store.m.set("kc:k" + String(i).padStart(4, "0"), { v: "x", e: 0 }); // live
  for (let i = 0; i < 5; i++) store.m.set("kc:zz-exp-" + i, { v: "x", e: now - 1000 }); // expired, sort AFTER the first 2000
  let pruned = false;
  for (let i = 0; i < 600 && !pruned; i++) {
    await kcHandle(store, { op: "kc_put", k: "probe:" + i, v: "x" });
    pruned = ![0, 1, 2, 3, 4].some((j) => store.m.has("kc:zz-exp-" + j));
  }
  check("wg19-F03a expired rows past the first 2000 keys are pruned", pruned);
  const liveLeft = [...store.m.keys()].filter((k) => k.startsWith("kc:k")).length;
  check("wg19-F03b live rows are kept (2500)", liveLeft === 2500, String(liveLeft));
  // Second prune with nothing expired is a no-op and resets cleanly.
  for (let i = 0; i < 300; i++) await kcHandle(store, { op: "kc_put", k: "probe2:" + i, v: "x" });
  check("wg19-F03c second prune keeps all live rows", [...store.m.keys()].filter((k) => k.startsWith("kc:k")).length === 2500);
}

// ---------- wg19-F01: woopPost assumes published ONLY on a post-send timeout ----------
{
  const realFetch = globalThis.fetch;
  const baseEnv = () => ({ WOOP_ON: "true", WOOP_KEY: "k-test", WOOP_ACCOUNT: "188444449943060480", WOOP_PROJECT: "188444136934735872", STATE: new FakeKV() });
  try {
    // (a) pre-send failure: DNS/connect throw -> false, werr written, no wok.
    let env = baseEnv();
    globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
    let r = await woopPost(env, "hello", "", "", "post");
    check("wg19-F01a pre-send fetch throw returns false (not assumed)", r === false);
    check("wg19-F01b pre-send fetch throw writes werr, not wok",
      (await env.STATE.get("wok")) === null && (await env.STATE.get("werr")) !== null);

    // (b) timeout abort after send -> assumed published (true, wok note says assumed).
    env = baseEnv();
    globalThis.fetch = async () => { const e = new Error("The operation was aborted"); e.name = "AbortError"; throw e; };
    r = await woopPost(env, "hello", "", "", "post");
    check("wg19-F01c abort after send is assumed published", r === true);
    check("wg19-F01d abort writes wok with the assumed note",
      JSON.parse((await env.STATE.get("wok")) || "{}").note?.includes("assumed (POST sent, no answer)"));

    // (c) TimeoutError name (modern runtimes) -> also assumed.
    env = baseEnv();
    globalThis.fetch = async () => { const e = new Error("The operation timed out"); e.name = "TimeoutError"; throw e; };
    r = await woopPost(env, "hello", "", "", "post");
    check("wg19-F01e TimeoutError after send is assumed published", r === true);

    // (d) HTTP status error -> false (existing exclusion, unchanged).
    env = baseEnv();
    globalThis.fetch = async () => ({ status: 500, json: async () => ({}) });
    r = await woopPost(env, "hello", "", "", "post");
    check("wg19-F01f 500 response returns false", r === false);

    // (e) success control: 201 + PUBLISHED -> true.
    env = baseEnv();
    globalThis.fetch = async () => ({
      status: 201,
      json: async () => ({ id: "p1", socialAccountPosts: [{ socialAccountId: "188444449943060480", platform: "FACEBOOK", deliveryStatus: "PUBLISHED" }] }),
    });
    r = await woopPost(env, "hello", "", "", "post");
    check("wg19-F01g 201 PUBLISHED returns true", r === true);
    check("wg19-F01h success writes wok with the pid",
      JSON.parse((await env.STATE.get("wok")) || "{}").pid === "p1");
  } finally {
    globalThis.fetch = realFetch;
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
