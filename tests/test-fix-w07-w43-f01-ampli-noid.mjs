// Regression tests: w43-F01 — callAmpli returns ok:true with postId null
// (fix-everything w07, 1 Dec 2026). A 2xx with no post id is now a failure
// ("ampli: no post id returned"), like WoopSocial / Shapeless / Hermoso.
// Run: node tests/test-fix-w07-w43-f01-ampli-noid.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";
const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "w07-w43-f01-"));
const file = join(dir, "worker-under-test.mjs");
writeFileSync(file, src + "\nexport { callAmpli };\n");
const { callAmpli } = await import(pathToFileURL(file).href);

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const env = { AMPLI_ENDPOINT: "https://example.invalid/api/v1/posts", AMPLI_API_KEY: "k" };
const realFetch = globalThis.fetch;
async function withFetch(stub, fn) { globalThis.fetch = stub; try { return await fn(); } finally { globalThis.fetch = realFetch; } }
const res200 = (body) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => body });

{
  const r = await withFetch(async () => res200({}), () => callAmpli(env, "news", "msg", "hash", Date.now() + 300000));
  check("200 with no id fails closed (was ok:true postId:null)",
    r.ok === false && r.status === 200 && r.detail === "ampli: no post id returned", JSON.stringify(r));
}
{
  const r = await withFetch(async () => res200(null), () => callAmpli(env, "news", "msg", "hash", Date.now() + 300000));
  check("200 with non-JSON body fails closed",
    r.ok === false && r.detail === "ampli: no post id returned", JSON.stringify(r));
}
{
  const r = await withFetch(async () => res200({ id: "a-1" }), () => callAmpli(env, "news", "msg", "hash", Date.now() + 300000));
  check("200 with id still succeeds",
    r.ok === true && r.postId === "a-1", JSON.stringify(r));
}
{
  const r = await withFetch(async () => res200({ data: { id: "a-2" } }), () => callAmpli(env, "haya", "msg", "hash", Date.now() + 300000));
  check("200 with data.id still succeeds (Haya page)",
    r.ok === true && r.postId === "a-2", JSON.stringify(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
