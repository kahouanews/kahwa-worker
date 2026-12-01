// Shared harness for the w26 watchdog regression tests (briefs kahwa-worker-wk-watchdog-F01..F09).
// Loads the real kahwa-watchdog.js source, appends named exports for its internals (same pattern
// as tests/test-feed-images.mjs), and provides in-memory KV + service-mock env builders.
// No live calls: every test stubs globalThis.fetch. Identical bytes on every w26 watchdog branch
// (add/add of an identical file merges cleanly).
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = new URL("../kahwa-watchdog.js", import.meta.url);
const dir = mkdtempSync(join(tmpdir(), "wd-w26-"));
const file = join(dir, "kahwa-watchdog.instrumented.mjs");
writeFileSync(
  file,
  readFileSync(SRC, "utf8") +
    "\nexport { tick, fbClass, evalHealth, checkPublishers, checkSources, slotDay, runSlot, periodic, checkGithub, bulletinSlots };\n"
);
export const wd = await import(pathToFileURL(file).href);

export const WFS = ["daily.yml", "fixtures.yml", "night.yml", "otd.yml", "calendar.yml", "canary.yml"];

export function mockKV(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    async delete(k) { m.delete(k); },
  };
}

export function readState(env) {
  const raw = env.STATE.store.get("wd:state");
  return raw ? JSON.parse(raw) : null;
}

// health: what env.GOAL.fetch returns for /health. gwStatus: {posted, skipped} for gateway /status.
// ghPat: set env.GH_PAT (checkGithub runs; global fetch must then stub api.github.com).
export function mockEnv(over = {}) {
  const env = {
    STATE: mockKV(over.seed || {}),
    WD_KEY: "wdkey",
    GOAL: {
      fetch: async () => new Response(JSON.stringify(over.health || { kv: {} }), { status: 200, headers: { "content-type": "application/json" } }),
    },
    GW: {
      fetch: async (url) => {
        const u = String(url);
        if (u.includes("/dostats")) return { json: async () => ({ err: true }) };
        if (u.includes("/skip")) return { json: async () => ({}), status: 200 };
        return { json: async () => (over.gwStatus ? over.gwStatus(u) : { posted: false, skipped: false }) };
      },
    },
    ...(over.ghPat ? { GH_PAT: "ghpat" } : {}),
    ...(over.extra || {}),
  };
  return env;
}

// Global-fetch stub for the GitHub API surface the watchdog uses.
// runsByWf: { "<wf>.yml": [workflow_run, ...] } (created_at/status/conclusion/id/html_url).
// dispatchStatus: HTTP for workflow dispatches; alertStatus: HTTP for alert.yml dispatches.
export function ghFetchStub({ runsByWf = {}, dispatchStatus = 204, alertStatus = 204 } = {}) {
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
  return async (url, init = {}) => {
    const u = String(url);
    if (u.includes("api.github.com")) {
      if (u.includes("/actions/workflows?per_page=50")) {
        return json({ workflows: [...WFS, "hermes.yml", "publish-health.yml", "alert.yml"].map((f) => ({ path: ".github/workflows/" + f, state: "active" })) });
      }
      const m = u.match(/\/actions\/workflows\/([^/]+)\/runs\?/);
      if (m) return json({ workflow_runs: runsByWf[m[1]] || [] });
      if (u.includes("/actions/runs/") && u.includes("/jobs")) return json({ jobs: [] });
      if (u.includes("/dispatches")) {
        const s = u.includes("alert.yml") ? alertStatus : dispatchStatus;
        return s === 204 ? new Response(null, { status: 204 }) : json({ message: "boom" }, s);
      }
      if (u.includes("/contents/kahwa-state/")) return json({}, 404);
      return json({}, 404);
    }
    if (u.includes("huggingface.co")) return json({}, 404);
    return json({}, 404);
  };
}

// Global-fetch stub for the daily source probes (checkSources).
// bskyFeed: array of feed entries (empty = silent bots); others default to healthy.
export function sourcesFetchStub({ bskyFeed = [], espnOk = true } = {}) {
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
  return async (url) => {
    const u = String(url);
    if (u.includes("bsky.app")) return json({ feed: bskyFeed });
    if (u.includes("espn.com")) return espnOk ? json({ events: [] }) : json({ error: "x" }, 500);
    if (u.includes("thesportsdb.com")) return json({ leagues: [] });
    if (u.includes("youtube.com")) return new Response("<feed/>", { status: 200 });
    return json({}, 404);
  };
}

// Run fn with globalThis.fetch stubbed, restoring it afterwards.
export async function withFetch(fn, run) {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = fn;
    return await run();
  } finally {
    globalThis.fetch = real;
  }
}
