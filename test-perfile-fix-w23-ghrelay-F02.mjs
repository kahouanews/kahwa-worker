// test-perfile-fix-w23-ghrelay-F02.mjs — kahwa-worker/kahwa-ghrelay.js F02 (1 Dec 2026).
// /user and /user/repos served any token-holder's identity/repos, not
// monobb558-pixel's — the allowlist is now only /repos/monobb558-pixel/*.
// Run: node test-perfile-fix-w23-ghrelay-F02.mjs (exit 0 = all pass).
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
let lastUrl = "";
globalThis.fetch = async (url) => { lastUrl = String(url); return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } }); };
try {
  // Account-agnostic paths must no longer be relayed, even with a token.
  for (const p of ["/user", "/user/repos"]) {
    lastUrl = "";
    const r = await relay.fetch(new Request("https://relay.example" + p, { headers: { authorization: "Bearer someone-elses-token", ...KEY } }), ENV);
    check(`${p} -> 403 (not relayed)`, r.status === 403, "status=" + r.status);
    check(`${p} makes no upstream call`, lastUrl === "", "upstream=" + lastUrl);
  }
  // The scoped path still works.
  const r = await relay.fetch(new Request("https://relay.example/repos/monobb558-pixel/kahwa-worker", { headers: KEY }), ENV);
  check("/repos/monobb558-pixel/* still 200", r.status === 200, "status=" + r.status);
  check("scoped path reaches api.github.com", lastUrl === "https://api.github.com/repos/monobb558-pixel/kahwa-worker", lastUrl);
  // A different account's repo path is still forbidden.
  lastUrl = "";
  const r2 = await relay.fetch(new Request("https://relay.example/repos/other-user/repo", { headers: KEY }), ENV);
  check("/repos/other-user/* -> 403", r2.status === 403, "status=" + r2.status);
  check("other-user path makes no upstream call", lastUrl === "", "upstream=" + lastUrl);
} finally { globalThis.fetch = realFetch; }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
