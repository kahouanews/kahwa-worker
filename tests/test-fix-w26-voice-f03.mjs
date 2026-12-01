// kahwa-voice /tts body validation (brief kahwa-worker-wk-voice-F03, branch fix-everything/w26-wk-voice-F03).
// Malformed JSON -> 400 kahwa error (was an unhandled 500); missing text -> 400 before any Google call.
// Drives the real kahwa-voice.js default export with a stubbed global fetch. No live calls.
// Run: node tests/test-fix-w26-voice-f03.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import voice from "../kahwa-voice.js";

const ENV = { TOKEN: "tok", GEMINI_KEY: "key" };
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

test("malformed JSON body -> 400 kahwa JSON error, Google never called", async () => {
  const real = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => { calls++; return json({}); };
    const r = await voice.fetch(new Request("https://voice/tts?t=tok", { method: "POST", headers: { "content-type": "application/json" }, body: "{not json" }), ENV);
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { error: "invalid JSON body" });
    assert.equal(calls, 0);
  } finally { globalThis.fetch = real; }
});

test("missing text -> 400 kahwa JSON error, Google never called", async () => {
  const real = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => { calls++; return json({}); };
    for (const body of [{}, { text: "" }, { text: "   " }, { text: 42 }, { voice: "Charon" }]) {
      const r = await voice.fetch(new Request("https://voice/tts?t=tok", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), ENV);
      assert.equal(r.status, 400);
      assert.deepEqual(await r.json(), { error: "missing text" });
    }
    assert.equal(calls, 0);
  } finally { globalThis.fetch = real; }
});

test("valid body -> Google called once with the text and voice", async () => {
  const real = globalThis.fetch;
  let seen = null;
  try {
    globalThis.fetch = async (url, init) => { seen = { url: String(url), body: JSON.parse(init.body) }; return json({ candidates: [{ content: { parts: [{ inlineData: { data: "CCC" } }] } }] }, 200); };
    const r = await voice.fetch(new Request("https://voice/tts?t=tok", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "hello", voice: "Aoede" }) }), ENV);
    assert.equal(r.status, 200);
    assert.match(seen.url, /gemini-3\.8-flash-tts:generateContent/);
    assert.equal(seen.body.contents[0].parts[0].text, "hello");
    assert.equal(seen.body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, "Aoede");
  } finally { globalThis.fetch = real; }
});
