// kahwa-voice /tts self-heal (brief kahwa-worker-wk-voice-F01, branch fix-everything/w26-wk-voice-F01).
// Drives the real kahwa-voice.js default export with a stubbed global fetch. No live calls.
// Run: node tests/test-fix-w26-voice-f01.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import voice from "../kahwa-voice.js";

const ENV = { TOKEN: "tok", GEMINI_KEY: "key" };
const G = "https://generativelanguage.googleapis.com/v1beta";
const MODELS = [
  { name: "models/gemini-3.8-flash-tts", supportedGenerationMethods: ["generateContent"] },
  { name: "models/gemini-4.0-flash-tts", supportedGenerationMethods: ["generateContent"] },
  { name: "models/gemini-4.1-flash-tts", supportedGenerationMethods: ["generateContent"] },
  { name: "models/gemini-4.2-flash-tts-preview", supportedGenerationMethods: ["generateContent"] },
];
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

function ttsReq(body) {
  return new Request("https://voice/tts?t=tok", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

// NOTE: test order matters — kahwa-voice.js caches the model list module-wide for 6 h.
// The lookup-throws test runs FIRST, while the cache is still empty.
test("retired model + listModels throw -> original 404 passthrough, no 500", async () => {
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes(":generateContent")) return json({ error: { message: "Model gemini-3.8-flash-tts is not found" } }, 404);
      throw new Error("network down");
    };
    const r = await voice.fetch(ttsReq({ text: "hello" }), ENV);
    assert.equal(r.status, 404);
    assert.equal(r.headers.get("x-kahwa-model"), "gemini-3.8-flash-tts");
    assert.match(await r.text(), /not found/);
  } finally { globalThis.fetch = real; }
});

test("retired default tts model -> one retry on newest stable tts model, x-kahwa-model set", async () => {
  const real = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = async (url, init) => {
      calls.push(String(url));
      if (String(url).includes("/models?pageSize=")) return json({ models: MODELS });
      if (String(url).includes("gemini-3.8-flash-tts:generateContent")) return json({ error: { message: "Model gemini-3.8-flash-tts is not found" } }, 404);
      if (String(url).includes("gemini-4.1-flash-tts:generateContent")) return json({ candidates: [{ content: { parts: [{ inlineData: { data: "AAA" } }] } }] }, 200);
      return json({ error: { message: "unexpected " + url } }, 500);
    };
    const r = await voice.fetch(ttsReq({ text: "hello" }), ENV);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-kahwa-model"), "gemini-4.1-flash-tts"); // newest stable; preview excluded
    assert.match(await r.text(), /AAA/);
    assert.equal(calls.filter((u) => u.includes(":generateContent")).length, 2);
  } finally { globalThis.fetch = real; }
});

test("429 (quota) is NEVER remapped: no retry, 429 passthrough", async () => {
  const real = globalThis.fetch;
  let genCalls = 0;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes(":generateContent")) { genCalls++; return json({ error: { message: "quota" } }, 429); }
      return json({ models: MODELS });
    };
    const r = await voice.fetch(ttsReq({ text: "hello" }), ENV);
    assert.equal(r.status, 429);
    assert.equal(r.headers.get("x-kahwa-model"), "gemini-3.8-flash-tts");
    assert.equal(genCalls, 1);
  } finally { globalThis.fetch = real; }
});

test("live model -> single call, x-kahwa-model is the requested model", async () => {
  const real = globalThis.fetch;
  let genCalls = 0;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes(":generateContent")) { genCalls++; return json({ candidates: [{ content: { parts: [{ inlineData: { data: "BBB" } }] } }] }, 200); }
      return json({ models: MODELS });
    };
    const r = await voice.fetch(ttsReq({ text: "hello", model: "gemini-4.1-flash-tts", voice: "Charon" }), ENV);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-kahwa-model"), "gemini-4.1-flash-tts");
    assert.equal(genCalls, 1);
    assert.match(await r.text(), /BBB/);
  } finally { globalThis.fetch = real; }
});
