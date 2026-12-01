// Regression tests: w44-F03 — dry-run probe markers are global, so only
// the first page's connection is ever probed (fix-everything w07, 1 Dec 2026).
// Markers are now per page (kahwa:<leg>_probe_done:<page>): probing news
// must not skip sports/haya, and the old global key is never read/written.
// Run: node tests/test-fix-w07-w44-f03-probe-per-page.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";
const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "w07-w44-f03-"));
const file = join(dir, "worker-under-test.mjs");
writeFileSync(file, src + "\nexport { shapelessDryRunProbe, hermosoDryRunProbe };\n");
const { shapelessDryRunProbe, hermosoDryRunProbe } = await import(pathToFileURL(file).href);

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function kvMock() {
  const m = new Map(); const seen = [];
  return {
    store: m, seen,
    async get(k) { seen.push("get:" + k); return m.has(k) ? m.get(k) : null; },
    async put(k, v) { seen.push("put:" + k); m.set(k, v); },
    async delete(k) { m.delete(k); },
  };
}
const realFetch = globalThis.fetch;
const realLog = console.log;
function probeFetch(counter) {
  return async (url, init = {}) => {
    const method = (init.method || "GET").toUpperCase();
    if (method === "POST") { counter.posts++; return { ok: true, status: 201, json: async () => ({ id: "probe-" + counter.posts }) }; }
    if (method === "DELETE") return { ok: true, status: 200, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ post: { status: "scheduled" } }) };
  };
}

{
  const kv = kvMock(); const counter = { posts: 0 };
  globalThis.fetch = probeFetch(counter);
  console.log = () => {};
  try {
    await shapelessDryRunProbe({ KAHWA_STATE: kv, SHAPELESS_KEY: "k", SHAPELESS_CONN_NEWS: "c-news", SHAPELESS_CONN_SPORTS: "c-sports" }, "news");
    await shapelessDryRunProbe({ KAHWA_STATE: kv, SHAPELESS_KEY: "k", SHAPELESS_CONN_NEWS: "c-news", SHAPELESS_CONN_SPORTS: "c-sports" }, "sports");
    await shapelessDryRunProbe({ KAHWA_STATE: kv, SHAPELESS_KEY: "k", SHAPELESS_CONN_NEWS: "c-news", SHAPELESS_CONN_SPORTS: "c-sports" }, "news");
  } finally { console.log = realLog; globalThis.fetch = realFetch; }
  check("shapeless probes news AND sports (was news only, then early-return)",
    counter.posts === 2, `posts=${counter.posts}`);
  check("shapeless markers are per page",
    (await kv.get("kahwa:shapeless_probe_done:news")) === "1" && (await kv.get("kahwa:shapeless_probe_done:sports")) === "1",
    [...kv.store.keys()].join(","));
  check("shapeless re-probe of news is skipped by its own marker (no 3rd post)",
    counter.posts === 2, `posts=${counter.posts}`);
  check("shapeless never touches the old global marker key",
    !kv.seen.some((s) => s === "get:kahwa:shapeless_probe_done" || s === "put:kahwa:shapeless_probe_done"),
    kv.seen.join(","));
}
{
  const kv = kvMock(); const counter = { posts: 0 };
  globalThis.fetch = probeFetch(counter);
  console.log = () => {};
  try {
    await hermosoDryRunProbe({ KAHWA_STATE: kv, HERMOSO_KEY: "k", FB_PAGE_ID_NEWS: "111", FB_PAGE_ID_SPORTS: "222" }, "news");
    await hermosoDryRunProbe({ KAHWA_STATE: kv, HERMOSO_KEY: "k", FB_PAGE_ID_NEWS: "111", FB_PAGE_ID_SPORTS: "222" }, "sports");
  } finally { console.log = realLog; globalThis.fetch = realFetch; }
  check("hermoso probes news AND sports",
    counter.posts === 2, `posts=${counter.posts}`);
  check("hermoso markers are per page",
    (await kv.get("kahwa:hermoso_probe_done:news")) === "1" && (await kv.get("kahwa:hermoso_probe_done:sports")) === "1",
    [...kv.store.keys()].join(","));
  check("hermoso never touches the old global marker key",
    !kv.seen.some((s) => s === "get:kahwa:hermoso_probe_done" || s === "put:kahwa:hermoso_probe_done"),
    kv.seen.join(","));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
