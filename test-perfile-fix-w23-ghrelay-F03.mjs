// test-perfile-fix-w23-ghrelay-F03.mjs — kahwa-worker/kahwa-ghrelay.js F03 (1 Dec 2026).
// Upstream failure is an unhandled exception -> now a 502 Bad Gateway.
// Run: node test-perfile-fix-w23-ghrelay-F03.mjs (exit 0 = all pass).
// GHRELAY_SRC env var overrides the module under test (default ./kahwa-ghrelay.js).
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const SRC = process.env.GHRELAY_SRC || "./kahwa-ghrelay.js";
const mod = await import(pathToFileURL(resolve(SRC)).href);
const relay = mod.default;
const ENV = { KAHWA_KEY: "SECRET" };
const KEY = { "x-kahwa-key": "SECRET" };

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const realFetch = globalThis.fetch;

// Upstream throws (network error / DNS / GitHub down) -> 502, not a throw.
globalThis.fetch = async () => { throw new Error("upstream down"); };
try {
  const r = await relay.fetch(new Request("https://relay.example/repos/monobb558-pixel/kahwa-worker", { headers: KEY }), ENV);
  check("upstream throw -> 502 Bad Gateway", r.status === 502, "status=" + r.status);
  check("502 body is a plain error, not a stack", (await r.text()) === "bad gateway");
} catch (e) {
  check("upstream throw -> 502 Bad Gateway (threw instead)", false, String(e).slice(0, 120));
} finally { globalThis.fetch = realFetch; }

// Control: a healthy upstream still passes through status + body.
globalThis.fetch = async () => new Response(JSON.stringify({ login: "monobb558-pixel" }), { status: 200, headers: { "content-type": "application/json" } });
try {
  const r = await relay.fetch(new Request("https://relay.example/repos/monobb558-pixel/kahwa-worker", { headers: KEY }), ENV);
  check("healthy upstream still 200", r.status === 200, "status=" + r.status);
  check("healthy upstream body passes through", (await r.json()).login === "monobb558-pixel");
} finally { globalThis.fetch = realFetch; }

// Control: a non-allowlisted path is still 403 without touching upstream.
let upstreamCalls = 0;
globalThis.fetch = async () => { upstreamCalls++; return new Response("{}", { status: 200 }); };
try {
  const r = await relay.fetch(new Request("https://relay.example/other", { headers: KEY }), ENV);
  check("non-allowlisted path still 403", r.status === 403, "status=" + r.status);
  check("non-allowlisted path makes no upstream call", upstreamCalls === 0, "calls=" + upstreamCalls);
} finally { globalThis.fetch = realFetch; }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
