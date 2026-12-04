// test-k1-f05-story-media-2026-12-03.mjs — kahwa-worker/kahwa-bulletin-gw.js K1-F05.
// Story media (story_video/cover) must be Cloudinary-validated the same
// way postItem validates main media. Before the fix an unvalidated URL
// was handed to zernioPost/bufferPost as a provider fetch target.
// Drives the real /post route (default export) with a stubbed GOAL
// binding and a recording global fetch. No real network, no keys.
// Run: node test-k1-f05-story-media-2026-12-03.mjs (exit 0 = all pass).
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const SRC = process.env.GW_SRC || "./kahwa-bulletin-gw.js";
const mod = await import(pathToFileURL(resolve(SRC)).href);
const gw = mod.default;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const CLOUD_VIDEO = "https://res.cloudinary.com/demo/video/upload/v1/story.mp4";
const CLOUD_COVER = "https://res.cloudinary.com/demo/image/upload/v1/cover.jpg";
const EVIL_VIDEO = "https://evil.example/x.mp4";
const EVIL_COVER = "https://evil.example/cover.jpg";

function mkEnv() {
  const store = new Map();
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
  };
  return {
    KAHWA_KEY: "K",
    BUL_TOKEN: "B",
    ZERNIO_KEY: "z",
    STORY_PLAN: "false",
    KV: kv,
    _store: store,
    GOAL: {
      // Layer 2 (2026-12-04): postItem() consults the goalbot gate first — answer /ping
      // with the gate OPEN so this test exercises the story paths with Sports on.
      fetch: async (url) => ({
        status: 200,
        json: async () => (String(url).includes("/ping") ? { ok: true, enabled: true } : String(url).includes("/quota") ? { ok: true, ts: 123 } : { via: "buffer" }),
      }),
    },
  };
}

function installFetch(calls) {
  globalThis.fetch = async (url, init = {}) => {
    const body = typeof init.body === "string" ? init.body : "";
    calls.push({ url: String(url), body });
    return {
      status: 201,
      headers: { get: () => null },
      json: async () => ({ post: { _id: "z1", platforms: [{ platform: "facebook", status: "published" }] } }),
    };
  };
}

async function post(env, body) {
  const r = await gw.fetch(new Request("https://gw.test/post", {
    method: "POST",
    headers: { "x-kahwa-key": "K", "content-type": "application/json" },
    body: JSON.stringify(body),
  }), env);
  return { status: r.status, body: await r.json() };
}

const base = (over) => ({
  date: "2026-12-01-video", kind: "video",
  video: "https://res.cloudinary.com/demo/video/upload/v1/main.mp4",
  title: "t", message: "m", ...over,
});

// --- 1) non-Cloudinary story_video: story skipped, URL never handed out ---
{
  const env = mkEnv(); const calls = []; installFetch(calls);
  const r = await post(env, base({ story_video: EVIL_VIDEO, cover: CLOUD_COVER }));
  check("evil story_video -> main post still 200", r.status === 200, "status=" + r.status);
  check("evil story_video -> story skipped as non-Cloudinary", r.body.story && r.body.story.skipped === "story media must be a Cloudinary https url", JSON.stringify(r.body.story));
  check("evil story_video -> URL never sent to any provider", !calls.some((c) => (c.url + c.body).includes("evil.example")), JSON.stringify(calls.map((c) => c.url)));
  check("evil story_video -> no story claim/quota consumed", !env._store.has("claim:story:2026-12-01-video") && !env._store.has("story:2026-12-01-video"), [...env._store.keys()].join(","));
}

// --- 2) non-Cloudinary cover (video fallback path): also skipped ---
{
  const env = mkEnv(); const calls = []; installFetch(calls);
  const r = await post(env, base({ story_video: CLOUD_VIDEO, cover: EVIL_COVER }));
  check("evil cover -> story skipped as non-Cloudinary", r.body.story && r.body.story.skipped === "story media must be a Cloudinary https url", JSON.stringify(r.body.story));
  check("evil cover -> URL never sent to any provider", !calls.some((c) => (c.url + c.body).includes("evil.example")), JSON.stringify(calls.map((c) => c.url)));
}

// --- 3) control: Cloudinary story media still publishes the story ---
{
  const env = mkEnv(); const calls = []; installFetch(calls);
  const r = await post(env, base({ story_video: CLOUD_VIDEO, cover: CLOUD_COVER }));
  check("cloudinary story -> story ok via zernio", r.body.story && r.body.story.ok === true && r.body.story.via === "zernio", JSON.stringify(r.body.story));
  check("cloudinary story -> provider got the Cloudinary URL", calls.some((c) => c.body.includes(CLOUD_VIDEO)), JSON.stringify(calls.map((c) => c.body.slice(0, 120))));
}

// --- 4) control: no story fields -> no story attempted ---
{
  const env = mkEnv(); const calls = []; installFetch(calls);
  const r = await post(env, base({}));
  check("no story media -> no story key on the result", r.body.story === undefined, JSON.stringify(r.body.story));
}

delete globalThis.fetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
