// Regression tests: w42-F03 — callVoholabs returns ok:true with postId null
// (fix-everything w07, 1 Dec 2026). A 2xx with no post id is now a failure
// ("voholabs: no post id returned"), like WoopSocial / Shapeless / Hermoso.
// The array shape ([{postId}]) stays a success.
// Run: node tests/test-fix-w07-w42-f03-voho-noid.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";
const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "w07-w42-f03-"));
const file = join(dir, "worker-under-test.mjs");
writeFileSync(file, src + "\nexport { callVoholabs };\n");
const { callVoholabs } = await import(pathToFileURL(file).href);

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const env = { VOHO_API_BASE: "https://example.invalid", VOHO_API_KEY: "k", VOHO_CHANNEL_ID_NEWS: "ch1" };
const realFetch = globalThis.fetch;
async function withFetch(stub, fn) { globalThis.fetch = stub; try { return await fn(); } finally { globalThis.fetch = realFetch; } }
const res201 = (body) => ({ ok: true, status: 201, headers: { get: () => null }, json: async () => body });

{
  const r = await withFetch(async () => res201({}), () => callVoholabs(env, "news", "msg", Date.now() + 300000));
  check("201 with no id fails closed (was ok:true postId:null)",
    r.ok === false && r.status === 200 && r.code === "no_post_id" && r.detail === "voholabs: no post id returned", JSON.stringify(r));
}
{
  const r = await withFetch(async () => res201(null), () => callVoholabs(env, "news", "msg", Date.now() + 300000));
  check("201 with non-JSON body fails closed",
    r.ok === false && r.code === "no_post_id" && r.detail === "voholabs: no post id returned", JSON.stringify(r));
}
{
  const r = await withFetch(async () => res201([{ postId: "p-1", integration: {} }]),
    () => callVoholabs(env, "news", "msg", Date.now() + 300000));
  check("201 array shape still succeeds with the id",
    r.ok === true && r.postId === "p-1", JSON.stringify(r));
}
{
  const r = await withFetch(async () => res201({ id: "p-2" }), () => callVoholabs(env, "news", "msg", Date.now() + 300000));
  check("201 object shape still succeeds with the id",
    r.ok === true && r.postId === "p-2", JSON.stringify(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
