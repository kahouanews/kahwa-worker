// kahwa-voice fallback-lookup guards (brief kahwa-worker-wk-voice-F02, branch fix-everything/w26-wk-voice-F02).
// A failed listModels() lookup must fall through to the original error response, never a 500.
// Drives the real kahwa-voice.js default export with a stubbed global fetch. No live calls.
// Run: node tests/test-fix-w26-voice-f02.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import voice from "../kahwa-voice.js";

const ENV = { TOKEN: "tok", GEMINI_KEY: "key" };
const MODELS = [
  { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] },
  { name: "models/gemini-3.0-flash", supportedGenerationMethods: ["generateContent"] },
];
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

// NOTE: test order matters — kahwa-voice.js caches the model list module-wide for 6 h.
// The two lookup-throws tests run FIRST, while the cache is still empty.
test("/raw retired model + listModels throw -> original 404 passthrough with x-kahwa-model", async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes(":generateContent")) return json({ error: { message: "Model gemini-2.5-flash is not found" } }, 404);
      throw new Error("network down");
    };
    const r = await voice.fetch(new Request("https://voice/raw?t=tok&m=gemini-2.5-flash", { method: "POST", body: "{}" }), ENV);
    assert.equal(r.status, 404);
    assert.equal(r.headers.get("x-kahwa-model"), "gemini-2.5-flash");
    assert.match(await r.text(), /not found/);
  } finally { globalThis.fetch = real; }
});

test("/pick + listModels throw -> 200 JSON with error field, not a 500", async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new Error("network down"); };
    const r = await voice.fetch(new Request("https://voice/pick?t=tok&m=gemini-2.5-flash"), ENV);
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.want, "gemini-2.5-flash");
    assert.equal(j.exists, false);
    assert.equal(j.fallback, null);
    assert.equal(j.error, "model list unavailable");
  } finally { globalThis.fetch = real; }
});

test("/raw retired model + healthy lookup -> still heals to the newest stable model", async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes("/models?pageSize=")) return json({ models: MODELS });
      if (String(url).includes("gemini-2.5-flash:generateContent")) return json({ error: { message: "not found" } }, 404);
      if (String(url).includes("gemini-3.0-flash:generateContent")) return json({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }, 200);
      return json({ error: { message: "unexpected " + url } }, 500);
    };
    const r = await voice.fetch(new Request("https://voice/raw?t=tok&m=gemini-2.5-flash", { method: "POST", body: "{}" }), ENV);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-kahwa-model"), "gemini-3.0-flash");
  } finally { globalThis.fetch = real; }
});

test("/models with a non-JSON error body -> 200 with an empty list, not a 500", async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response("<html>proxy error</html>", { status: 502, headers: { "content-type": "text/html" } });
    const r = await voice.fetch(new Request("https://voice/models?t=tok"), ENV);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), []);
  } finally { globalThis.fetch = real; }
});
