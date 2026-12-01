// test-perfile-fix-w23-bulletin-F02.mjs — kahwa-worker/kahwa-bulletin-gw.js F02 (1 Dec 2026).
// Zernio 409-dup with a still-processing post fell through to Buffer (duplicate
// risk). Now only terminal states (failed/cancelled) fail; anything else is
// assumed published, the same rule zernioFind already uses.
// Run: node test-perfile-fix-w23-bulletin-F02.mjs (exit 0 = all pass).
// GW_SRC env var overrides the gateway file under test (default ./kahwa-bulletin-gw.js).
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.GW_SRC || "./kahwa-bulletin-gw.js";
const src = readFileSync(resolve(SRC), "utf8");
const dir = mkdtempSync(join(tmpdir(), "w23-bulletin-f02-"));
const file = join(dir, "gw-under-test.mjs");
writeFileSync(file, src + "\nexport { zernioPost, chain };\n");
const { zernioPost } = await import(pathToFileURL(file).href);

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function mkEnv() {
  const store = new Map();
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
  };
  return { ZERNIO_KEY: "zk", KV: kv, _store: store };
}
const realFetch = globalThis.fetch;

// Drive zernioPost with: POST -> 409 + existingPostId, GET existing -> given fb status.
async function run409(env, fbStatus) {
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if ((opts.method || "GET") === "POST" && u === "https://zernio.com/api/v1/posts") {
      return { status: 409, headers: { get: () => null }, json: async () => ({ details: { existingPostId: "ex1" } }) };
    }
    if (u === "https://zernio.com/api/v1/posts/ex1") {
      const post = fbStatus === undefined ? { platforms: [{ platform: "facebook" }] } : { platforms: [{ platform: "facebook", status: fbStatus }] };
      return { status: 200, headers: { get: () => null }, json: async () => ({ post }) };
    }
    throw new Error("unexpected fetch " + u);
  };
  try {
    return await zernioPost(env, "TEXT", "", "", "post");
  } finally { globalThis.fetch = realFetch; }
}

for (const st of ["processing", "scheduled", "queued", "publishing", undefined]) {
  const r = await run409(mkEnv(), st);
  check(`409 + existing ${String(st)} -> ok (assumed, no Buffer fallthrough)`, r.ok === true, JSON.stringify(r));
  check(`409 + existing ${String(st)} why names the dup`, /409 dup/.test(r.why || ""), r.why || "");
}
for (const st of ["failed", "cancelled"]) {
  const r = await run409(mkEnv(), st);
  check(`409 + existing ${st} -> NOT ok (terminal, may retry)`, r.ok === false, JSON.stringify(r));
}
{
  const r = await run409(mkEnv(), "published");
  check("409 + existing published -> ok (control)", r.ok === true, JSON.stringify(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
