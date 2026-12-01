// test-perfile-fix-w23-ghrelay-F01.mjs — kahwa-worker/kahwa-ghrelay.js F01 (1 Dec 2026).
// Open unauthenticated relay -> caller must present x-kahwa-key == env.KAHWA_KEY
// (same shared secret as the bulletin gateway); fail-closed when unset.
// Run: node test-perfile-fix-w23-ghrelay-F01.mjs (exit 0 = all pass).
// GHRELAY_SRC env var overrides the module under test (default ./kahwa-ghrelay.js).
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const SRC = process.env.GHRELAY_SRC || "./kahwa-ghrelay.js";
const mod = await import(pathToFileURL(resolve(SRC)).href);
const relay = mod.default;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;
let upstreamCalls = 0;
globalThis.fetch = async () => { upstreamCalls++; return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } }); };
try {
  const ENV = { KAHWA_KEY: "SECRET" };
  const req = (headers) => new Request("https://relay.example/repos/monobb558-pixel/kahwa-worker", { headers });

  // No key at all -> 403, no upstream call.
  upstreamCalls = 0;
  let r = await relay.fetch(req(), ENV);
  check("no x-kahwa-key -> 403", r.status === 403, "status=" + r.status);
  check("no x-kahwa-key spends no upstream call", upstreamCalls === 0, "calls=" + upstreamCalls);

  // Wrong key -> 403, no upstream call.
  upstreamCalls = 0;
  r = await relay.fetch(req({ "x-kahwa-key": "WRONG" }), ENV);
  check("wrong x-kahwa-key -> 403", r.status === 403, "status=" + r.status);
  check("wrong key spends no upstream call", upstreamCalls === 0, "calls=" + upstreamCalls);

  // Unset secret on the worker side -> fail-closed 403 even with a key presented.
  upstreamCalls = 0;
  r = await relay.fetch(req({ "x-kahwa-key": "SECRET" }), {});
  check("unset KAHWA_KEY -> 403 (fail-closed)", r.status === 403, "status=" + r.status);
  check("unset KAHWA_KEY spends no upstream call", upstreamCalls === 0, "calls=" + upstreamCalls);

  // Correct key -> relayed (control uses a scoped path: F02 removed /user from the allowlist).
  upstreamCalls = 0;
  r = await relay.fetch(req({ "x-kahwa-key": "SECRET" }), ENV);
  check("correct x-kahwa-key -> 200", r.status === 200, "status=" + r.status);
  check("correct key reaches upstream once", upstreamCalls === 1, "calls=" + upstreamCalls);
} finally { globalThis.fetch = realFetch; }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
