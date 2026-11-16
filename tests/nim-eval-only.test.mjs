// NIM demotion 2026-11-15 — tests/nim-eval-only.test.mjs
//
// The free NVIDIA NIM API (build.nvidia.com) is licensed for prototyping /
// testing / evaluation ONLY (NVIDIA API Trial Terms §1.2/§1.4: access "for
// limited trial purposes only" and "may only use the API Service for internal
// testing and evaluation purposes, not in production"). Production use needs
// an NVIDIA AI Enterprise licence, which Kahwa (free-only) will never buy.
// So the NIM leg (rank 26, last-resort, deepseek-ai/deepseek-v4.1-flash)
// never fires on live traffic: it is marked evalOnly and both walkers
// (callLLM and callLLMChat) skip it unless NIM_EVAL_ONLY=true, and the
// health check no longer counts it as configured production capacity.
// The key stays stored and the leg code stays — only the production route
// is closed. No network: global fetch is stubbed; only NIM would answer.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const NIM_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
const NIM_MODEL = "deepseek-ai/deepseek-v4.1-flash";
// Long enough for validChatText (>= 10 chars); Arabic, as live posts are.
const ARABIC =
  "هذا نص عربي طويل بما يكفي ليتجاوز الحد الأدنى لطول النص الصالح في اختبار الدردشة";

let worker;
let fetched = [];

test.before(async () => {
  // worker.js has no package.json type:module, so import it as a temp .mjs copy.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kahwa-nim-test-"));
  const mjs = path.join(dir, "worker.mjs");
  fs.copyFileSync(new URL("../worker.js", import.meta.url), mjs);
  worker = (await import(pathToFileURL(mjs).href)).default;
});

function installFetchStub() {
  fetched = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    fetched.push(u);
    if (u === NIM_URL) {
      return new Response(
        JSON.stringify({ choices: [{ message: { role: "assistant", content: ARABIC } }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ error: "down" }), {
      status: 500,
      headers: { "content-type": "application/json" },
    });
  };
}

function env(extra = {}) {
  return {
    KAHWA_GLUE_TRIGGER_KEY: "test-glue-key",
    NIM_API_KEY: "test-nim-key",
    LLM_NIM_ENDPOINT: NIM_URL,
    LLM_NIM_MODEL: NIM_MODEL,
    ...extra,
  };
}

async function postChat(e) {
  const req = new Request("https://worker.test/chat", {
    method: "POST",
    headers: { authorization: "Bearer test-glue-key", "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "اكتب خبرا قصيرا عن المباراة" }] }),
  });
  const res = await worker.fetch(req, e, {});
  return { status: res.status, body: await res.json() };
}

test("production /chat never fetches NIM, even with the key set", async () => {
  installFetchStub();
  const { status, body } = await postChat(env());
  assert.equal(status, 502); // every other leg is unkeyed; NIM is skipped, not tried
  assert.ok(!fetched.includes(NIM_URL), `NIM was fetched: ${fetched.join(", ")}`);
  const nim = body.legs.find((a) => a.id === "nim");
  assert.ok(nim, "the 502 legs list must name nim");
  assert.equal(nim.reason, "eval-only leg");
});

test("production /chat with LLM_START_LEG=nim still never fetches NIM", async () => {
  installFetchStub();
  const { status, body } = await postChat(env({ LLM_START_LEG: "nim" }));
  assert.equal(status, 502);
  assert.ok(!fetched.includes(NIM_URL), `NIM was fetched: ${fetched.join(", ")}`);
  assert.equal(body.legs[0].id, "nim");
  assert.equal(body.legs[0].reason, "eval-only leg");
});

test("eval mode (NIM_EVAL_ONLY=1) /chat can still use NIM", async () => {
  installFetchStub();
  const { status, body } = await postChat(env({ NIM_EVAL_ONLY: "true" }));
  assert.equal(status, 200);
  assert.equal(body.leg, "nim");
  assert.equal(body.text, ARABIC);
  assert.ok(fetched.includes(NIM_URL));
});

test("eval mode with LLM_START_LEG=nim answers from NIM first", async () => {
  installFetchStub();
  const { status, body } = await postChat(env({ NIM_EVAL_ONLY: "true", LLM_START_LEG: "nim" }));
  assert.equal(status, 200);
  assert.equal(body.leg, "nim");
  assert.deepEqual(fetched, [NIM_URL]);
});

test("source: the evalOnly gate is in both walkers and the health filter", () => {
  const src = fs.readFileSync(new URL("../worker.js", import.meta.url), "utf8");
  assert.ok(src.includes('{ id: "nim", rank: 26, status: "legacy", kind: "openai", evalOnly: true,'));
  // callLLM + callLLMChat each skip evalOnly legs (leg.evalOnly), and the
  // health check excludes them from configured capacity (l.evalOnly).
  assert.equal((src.match(/leg\.evalOnly/g) || []).length, 2);
  assert.equal((src.match(/l\.evalOnly/g) || []).length, 1);
});
