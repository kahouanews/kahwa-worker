// wg27-TAGSV2-F01 (fix-everything w19): the TAGS_V2=false old-rule tagify path must
// apply the same ban the v2 path applies, and the /bulletin handler — the one tagify
// call site with no downstream isBanned check — must refuse a banned message.
// (Variant spellings that evade the raw-text ban itself are wg24-F01's scope, not this fix.)
// Run: node --test tests/test-w19-wg27-tagsv2-f01.mjs (from the repo root)
import { test } from "node:test";
import assert from "node:assert/strict";
import GOALBOT, { tagify, tagsLoad } from "../goalbot-worker.js";

function mockState(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k, type) { const v = m.has(k) ? m.get(k) : null; if (v == null) return null; return type === "json" ? JSON.parse(v) : v; },
    async put(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
    async list() { return { keys: [] }; },
  };
}

test("old-rule tagify (TAGS_V2=false) drops a banned trailing tag, keeps a clean one", async () => {
  await tagsLoad({ TAGS_V2: "false", STATE: mockState() }, true);
  try {
    const out = tagify("نص الخبر\n\n#إسرائيل #ريال_مدريد", [], "post");
    assert.ok(!out.includes("#إسرائيل"), "banned tag must not survive: " + out);
    assert.ok(out.includes("#ريال_مدريد"), "clean tag kept: " + out);
    const uae = tagify("نص الخبر\n\n#الإمارات #ريال_مدريد", [], "post");
    assert.ok(!uae.includes("#الإمارات"), "UAE tag must not survive: " + uae);
  } finally { await tagsLoad({ STATE: mockState() }, true); } // restore V2 on
});

test("v2 tagify still drops banned tags (no regression)", async () => {
  await tagsLoad({ STATE: mockState() }, true);
  const out = tagify("نص الخبر\n\n#إسرائيل #ريال_مدريد", [], "post");
  assert.ok(!out.includes("#إسرائيل"), out);
  assert.ok(out.includes("#ريال_مدريد"), out);
});

async function bulletin(message, dry = true) {
  const env = { STATE: mockState(), BULLETIN_TOKEN: "tok" };
  const req = new Request("https://x/bulletin?t=tok", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ date: "2026-12-01", message, dry }),
  });
  const res = await GOALBOT.fetch(req, env);
  return { status: res.status, body: await res.json(), env };
}

test("/bulletin refuses a message carrying a banned term in the body", async () => {
  const { body } = await bulletin("خبر عن إسرائيل اليوم");
  assert.equal(body.via, "banned");
});

test("/bulletin dry-run of a clean message still returns dry, nothing recorded", async () => {
  const { body, env } = await bulletin("نشرة اليوم\n\n#ريال_مدريد");
  assert.equal(body.via, "dry");
  assert.equal(env.STATE.store.has("bul:2026-12-01"), false);
});
