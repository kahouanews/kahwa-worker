// kahwa-voice /raw missing m param (brief kahwa-worker-wk-voice-F04, branch fix-everything/w26-wk-voice-F04).
// Missing/empty ?m= -> 400 before any Google call (was: /models/null:generateContent -> 404
// -> silent fallback to a text model, returning 200 for a model the caller never asked for).
// Drives the real kahwa-voice.js default export with a stubbed global fetch. No live calls.
// Run: node tests/test-fix-w26-voice-f04.mjs   (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import voice from "../kahwa-voice.js";

const ENV = { TOKEN: "tok", GEMINI_KEY: "key" };
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

test("POST /raw without m -> 400 kahwa error, Google never called", async () => {
  const real = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async () => { calls++; return json({}); };
    for (const url of ["https://voice/raw?t=tok", "https://voice/raw?t=tok&m="]) {
      const r = await voice.fetch(new Request(url, { method: "POST", body: "{}" }), ENV);
      assert.equal(r.status, 400);
      assert.deepEqual(await r.json(), { error: "missing model param m" });
    }
    assert.equal(calls, 0);
  } finally { globalThis.fetch = real; }
});

test("POST /raw with m -> Google called with that model, no silent substitution", async () => {
  const real = globalThis.fetch;
  let seen = null;
  try {
    globalThis.fetch = async (url) => { seen = String(url); return json({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }, 200); };
    const r = await voice.fetch(new Request("https://voice/raw?t=tok&m=gemini-3.0-flash", { method: "POST", body: "{}" }), ENV);
    assert.equal(r.status, 200);
    assert.match(seen, /gemini-3\.0-flash:generateContent/);
    assert.doesNotMatch(seen, /null/);
    assert.equal(r.headers.get("x-kahwa-model"), "gemini-3.0-flash");
  } finally { globalThis.fetch = real; }
});
