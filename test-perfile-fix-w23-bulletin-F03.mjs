// test-perfile-fix-w23-bulletin-F03.mjs — kahwa-worker/kahwa-bulletin-gw.js F03 (1 Dec 2026).
// Publisher daily counters used the UTC day while everything else uses the
// Algiers day (today()). Now bday:/zday: are keyed by today() too.
// Time is frozen at 2026-12-01T23:30:00Z: UTC day 2026-12-01, Algiers day 2026-12-02.
// Run: node test-perfile-fix-w23-bulletin-F03.mjs (exit 0 = all pass).
// GW_SRC env var overrides the gateway file under test (default ./kahwa-bulletin-gw.js).
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Freeze time BEFORE importing the module under test.
const FIXED = Date.UTC(2026, 11, 1, 23, 30, 0); // 23:30 UTC = 00:30 Algiers next day
const RealDate = Date;
class FixedDate extends RealDate {
  constructor(...a) { super(...(a.length ? a : [FIXED])); }
  static now() { return FIXED; }
}
globalThis.Date = FixedDate;

const SRC = process.env.GW_SRC || "./kahwa-bulletin-gw.js";
const src = readFileSync(resolve(SRC), "utf8");
const dir = mkdtempSync(join(tmpdir(), "w23-bulletin-f03-"));
const file = join(dir, "gw-under-test.mjs");
writeFileSync(file, src + "\nexport { bufferPost, zernioPost };\n");
const { bufferPost, zernioPost } = await import(pathToFileURL(file).href);

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function mkKv(seed = {}) {
  const store = new Map(Object.entries(seed));
  return {
    store,
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
  };
}
const realFetch = globalThis.fetch;

try {
  // --- bufferPost writes its counter under the Algiers day ---
  {
    const kv = mkKv();
    globalThis.fetch = async () => ({ status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "p1", status: "sent" } } } }) });
    const r = await bufferPost({ BUFFER_KEY: "bk", KV: kv }, "TEXT", "", "", "post");
    check("bufferPost succeeds", r.ok === true, JSON.stringify(r));
    check("buffer counter written to bday:2026-12-02 (Algiers)", kv.store.get("bday:2026-12-02") === "1", "bday:2026-12-02=" + kv.store.get("bday:2026-12-02"));
    check("no counter written to bday:2026-12-01 (UTC)", !kv.store.has("bday:2026-12-01"), "keys=" + [...kv.store.keys()].join(","));
  }
  // --- a full UTC-day counter does NOT block the fresh Algiers day ---
  {
    const kv = mkKv({ "bday:2026-12-01": "230" });
    globalThis.fetch = async () => ({ status: 200, headers: { get: () => null }, json: async () => ({ data: { createPost: { post: { id: "p1", status: "sent" } } } }) });
    const r = await bufferPost({ BUFFER_KEY: "bk", KV: kv }, "TEXT", "", "", "post");
    check("230 on the UTC day does not cap the Algiers day", r.ok === true, JSON.stringify(r));
  }
  // --- a full Algiers-day counter DOES cap ---
  {
    const kv = mkKv({ "bday:2026-12-02": "230" });
    let calls = 0;
    globalThis.fetch = async () => { calls++; return { status: 200, headers: { get: () => null }, json: async () => ({}) }; };
    const r = await bufferPost({ BUFFER_KEY: "bk", KV: kv }, "TEXT", "", "", "post");
    check("230 on the Algiers day caps", r.ok === false && r.why === "daily cap", JSON.stringify(r));
    check("capped call makes no provider call", calls === 0, "calls=" + calls);
  }
  // --- zernioPost: same day-key fix ---
  {
    const kv = mkKv();
    globalThis.fetch = async () => ({ status: 201, headers: { get: () => null }, json: async () => ({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }) });
    const r = await zernioPost({ ZERNIO_KEY: "zk", KV: kv }, "TEXT", "", "", "post");
    check("zernioPost succeeds", r.ok === true, JSON.stringify(r));
    check("zernio counter written to zday:2026-12-02 (Algiers)", kv.store.get("zday:2026-12-02") === "1", "zday:2026-12-02=" + kv.store.get("zday:2026-12-02"));
    check("no counter written to zday:2026-12-01 (UTC)", !kv.store.has("zday:2026-12-01"), "keys=" + [...kv.store.keys()].join(","));
  }
  {
    const kv = mkKv({ "zday:2026-12-01": "95" });
    globalThis.fetch = async () => ({ status: 201, headers: { get: () => null }, json: async () => ({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }) });
    const r = await zernioPost({ ZERNIO_KEY: "zk", KV: kv }, "TEXT", "", "", "post");
    check("95 on the UTC day does not cap the Algiers day (zernio)", r.ok === true, JSON.stringify(r));
  }
} finally {
  globalThis.fetch = realFetch;
  globalThis.Date = RealDate;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
