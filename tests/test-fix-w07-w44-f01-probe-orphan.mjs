// Regression tests: w44-F01 — shapelessDryRunProbe orphan can publish
// "[TEST — Kahwa]" to the live Page (fix-everything w07, 1 Dec 2026).
// Fixes: (1) Shapeless create now sends visibility:"draft" (mirrors the
// Hermoso twin); (2) the marker is set on create, not on delete, so a
// failed DELETE no longer guarantees a re-probe that creates another
// orphan; (3) a failed DELETE logs <leg>_probe_orphan with the post id.
// Run: node tests/test-fix-w07-w44-f01-probe-orphan.mjs  (from repo root)
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";
const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "w07-w44-f01-"));
const file = join(dir, "worker-under-test.mjs");
writeFileSync(file, src + "\nexport { shapelessDryRunProbe, hermosoDryRunProbe };\n");
const { shapelessDryRunProbe, hermosoDryRunProbe } = await import(pathToFileURL(file).href);

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function kvMock() {
  const m = new Map();
  return { store: m, async get(k) { return m.has(k) ? m.get(k) : null; }, async put(k, v) { m.set(k, v); }, async delete(k) { m.delete(k); } };
}
const realFetch = globalThis.fetch;
const realLog = console.log;
function captureLogs() { const logs = []; console.log = (...a) => { logs.push(a.join(" ")); }; return { logs, restore() { console.log = realLog; } }; }

// Stub fetch: create -> {id}, read-back -> {}, DELETE -> ok per flag.
function probeFetch({ deleteOk, bodies }) {
  return async (url, init = {}) => {
    const method = (init.method || "GET").toUpperCase();
    if (method === "POST") { bodies.push(String(init.body || "")); return { ok: true, status: 201, json: async () => ({ id: "probe-post-1" }) }; }
    if (method === "DELETE") return { ok: deleteOk, status: deleteOk ? 200 : 502, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ post: { status: "scheduled" } }) };
  };
}

{
  // Shapeless, DELETE fails: marker set on create + orphan logged.
  const kv = kvMock(); const bodies = [];
  globalThis.fetch = probeFetch({ deleteOk: false, bodies });
  const c = captureLogs();
  try { await shapelessDryRunProbe({ KAHWA_STATE: kv, SHAPELESS_KEY: "k", SHAPELESS_CONN_NEWS: "conn-news" }, "news"); } finally { c.restore(); globalThis.fetch = realFetch; }
  check("shapeless create sends visibility:draft (was missing)",
    bodies.length === 1 && bodies[0].includes('"visibility":"draft"'), bodies[0] || "(no body)");
  check("shapeless marker set even though DELETE failed (was only on x.ok)",
    (await kv.get("kahwa:shapeless_probe_done:news")) === "1" || (await kv.get("kahwa:shapeless_probe_done")) === "1",
    [...kv.store.keys()].join(","));
  check("shapeless failed DELETE logs shapeless_probe_orphan with the post id",
    c.logs.some((l) => l.includes("shapeless_probe_orphan") && l.includes("probe-post-1")), c.logs.join(" | ").slice(0, 300));
}
{
  // Shapeless, DELETE ok: marker set, no orphan log.
  const kv = kvMock(); const bodies = [];
  globalThis.fetch = probeFetch({ deleteOk: true, bodies });
  const c = captureLogs();
  try { await shapelessDryRunProbe({ KAHWA_STATE: kv, SHAPELESS_KEY: "k", SHAPELESS_CONN_NEWS: "conn-news" }, "news"); } finally { c.restore(); globalThis.fetch = realFetch; }
  check("shapeless DELETE-ok still sets the marker",
    [...kv.store.keys()].some((k) => k.startsWith("kahwa:shapeless_probe_done")), [...kv.store.keys()].join(","));
  check("shapeless DELETE-ok logs no orphan",
    !c.logs.some((l) => l.includes("shapeless_probe_orphan")), c.logs.join(" | ").slice(0, 200));
}
{
  // Hermoso, DELETE fails: marker set on create + orphan logged.
  const kv = kvMock(); const bodies = [];
  globalThis.fetch = probeFetch({ deleteOk: false, bodies });
  const c = captureLogs();
  try { await hermosoDryRunProbe({ KAHWA_STATE: kv, HERMOSO_KEY: "k", FB_PAGE_ID_NEWS: "111" }, "news"); } finally { c.restore(); globalThis.fetch = realFetch; }
  check("hermoso create keeps visibility:draft",
    bodies.length === 1 && bodies[0].includes('"visibility":"draft"'), bodies[0] || "(no body)");
  check("hermoso marker set even though DELETE failed",
    [...kv.store.keys()].some((k) => k.startsWith("kahwa:hermoso_probe_done")), [...kv.store.keys()].join(","));
  check("hermoso failed DELETE logs hermoso_probe_orphan with the post id",
    c.logs.some((l) => l.includes("hermoso_probe_orphan") && l.includes("probe-post-1")), c.logs.join(" | ").slice(0, 300));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
