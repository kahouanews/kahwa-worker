// TEXT_ONLY mode tests (owner 2026-11-20 — "no photos until Meta answers"
// the photo-safety question).
//
// Loads the real worker.js source, appends named exports for the
// functions under test, and drives pickFreshItem / postPickedItem
// against a mocked global fetch. No live calls, no publishing, no
// keys: the LLM is a stubbed Gemini leg, the publisher is a stubbed
// Graph API leg, the photo leg is a stubbed Voholabs. The env uses
// fake keys and fake page/channel ids; fetch is fully stubbed and
// returns real Response objects (fetchCappedText reads res.body
// as a stream, so plain {json} stubs would not do).
//
// Run:  node --test tests/test-text-only.mjs
// The --test-file argument selects which worker source to load:
//   WORKER_SRC=../worker.js         (default: the patched worker)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";
const PAGE_ID = "1376897938841799";
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent";
const GRAPH_URL = `https://graph.facebook.com/v26.0/${PAGE_ID}/feed`;
const VOHO_BASE = "https://studio.voholabs.com/api/public/v1";
const VOHO_CHANNEL_SPORTS = "cmwgp6afx0743lmau7nud1ns7";
const PHOTO_URL = "https://example.com/mbappe-photo.jpg";

// Stubbed LLM reply: Arabic headline + body (LLM_SLOT_PROMPT format).
// No banned words, no URL, no CTA — passes validLlmText, the Arabic
// gate and (for breaking) the isTransformed check against the English
// source.
// The LLM's transfer-story draft. Worded so it carries NO scoreless
// result pair: live checkResultHasScore (breaking path, 2026-11-26
// Lille fix) rejects a draft naming two teams without a score, and
// "الاتفاق" IS a team name (Al-Ettifaq) — the earlier wording
// "انتهت بالاتفاق على كل التفاصيل" paired it with باريس سان جيرمان
// and the breaking tests failed result-no-score. "تفاهم" is not a team.
const LLM_TEXT = "ريال مدريد يتعاقد مع مبابي رسمياً\n\nأعلن ريال مدريد رسمياً التعاقد مع المهاجم الفرنسي كيليان مبابي بعقد يمتد حتى عام 2029، بعد مفاوضات طويلة مع باريس سان جيرمان انتهت بتفاهم كامل حول كل التفاصيل.";

function loadWorker() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "textonly-test-"));
  const file = join(dir, "worker-under-test.mjs");
  // The worker file is a single ES module with `export default`.
  // Append named exports for the functions under test — but ONLY the
  // ones the live file does not already export. worker.js already
  // exports postPickedItem, pickFreshItem and LLM_SYSTEM_PROMPT_SPORTS
  // (line 19682), so re-exporting any of them is a SyntaxError
  // (Duplicate export). Scan the live export lists and skip the
  // names that are already there; the rest (isTextOnly,
  // containsBannedSports) still need appending.
  const wanted = ["postPickedItem", "pickFreshItem", "isTextOnly", "LLM_SYSTEM_PROMPT_SPORTS", "containsBannedSports"];
  const already = new Set(
    [...src.matchAll(/export\s*\{([^}]*)\}/g)]
      .flatMap((m) => m[1].split(",").map((s) => s.trim()).filter(Boolean)),
  );
  const missing = wanted.filter((n) => !already.has(n));
  const extra = missing.length ? `\nexport { ${missing.join(", ")} };\n` : "";
  writeFileSync(file, src + extra);
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();

function makeEnv(extra = {}) {
  return {
    PUBLISHING_ENABLED: "true",
    DRY_RUN: "false",
    BREAKING_ENABLED: "true",
    GEMINI_API_KEY: "test-key-123",
    LLM_GEMINI_FLASHLITE_MODEL: "gemini-3.5-flash-lite",
    FB_PAGE_ID_SPORTS: PAGE_ID,
    FB_PAGE_TOKEN_SPORTS: "test-page-token",
    FB_API_VERSION: "v26.0",
    KAHWA_STATE: { get: async () => null, put: async () => {} },
    ...extra,
  };
}

// Mock fetch: records every call, answers from a per-URL handler map.
// Handlers return { status, body } — body is an object (JSON) or a
// string (RSS/XML). Responses are real Response objects so streaming
// readers (fetchCappedText) work.
function installFetch(handlers) {
  const calls = [];
  const stub = async (url, opts = {}) => {
    const u = String(url);
    const rawBody = opts.body;
    calls.push({ url: u, method: opts.method || "GET", body: typeof rawBody === "string" ? rawBody : (rawBody && typeof rawBody.toString === "function" ? rawBody.toString() : "") });
    const h = handlers[u] || handlers.default;
    const r = typeof h === "function" ? h(u, opts, calls) : h;
    const isText = typeof r.body === "string";
    return new Response(isText ? r.body : JSON.stringify(r.body ?? {}), {
      status: r.status,
      headers: { "Content-Type": isText ? "application/rss+xml" : "application/json", ...(r.headers || {}) },
    });
  };
  globalThis.fetch = stub;
  return calls;
}

function geminiHandler() {
  return { status: 200, body: { candidates: [{ content: { parts: [{ text: LLM_TEXT }] } }] } };
}

function graphHandler(postId) {
  return { status: 200, body: { id: postId } };
}

// F3 (2026-11-21): a Graph leg's acceptance is NOT proof the post is
// on Facebook — live postPickedItem verifies the returned post id
// with GET graph.facebook.com/v26.0/<id>?fields=id right after the
// POST, and fails the slot ("unverified") when that GET does not
// return the id. The harness must stub the verification GET too.
const verifyUrl = (postId) => `https://graph.facebook.com/v26.0/${postId}?fields=id&access_token=test-page-token`;
const verifyHandler = (postId) => ({ status: 200, body: { id: postId } });

// An imageless RSS feed: one fresh, high-scoring soccer item, no
// <media:content>, no <enclosure>, no <img> — so the item carries no
// `image` key at all.
function rssXml(pubDate) {
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Test</title><item><title>Liverpool 2-1 Arsenal</title><link>https://example.com/liv-ars</link><description>Liverpool beat Arsenal 2-1 at Anfield.</description><pubDate>${pubDate}</pubDate><guid>test-liv-ars-1</guid></item></channel></rss>`;
}

const SLOT_PICKED_NO_IMAGE = {
  title: "Real Madrid complete Mbappe signing",
  description: "Real Madrid have completed the signing of Kylian Mbappe on a deal until 2029.",
  link: "https://example.com/rm-mbappe",
  guid: "test-mbappe-slot-1",
  pubDate: new Date(Date.now() - 5 * 60000).toUTCString(),
  sourceName: "BBC",
  hash: "slot-hash-1",
  corroborated: false,
};

const BREAKING_PICKED_WITH_IMAGE = {
  title: "Real Madrid sign Mbappe",
  description: "Real Madrid have signed Kylian Mbappe from Paris Saint-Germain on a deal until 2029.",
  image: PHOTO_URL,
  imageWidth: 1200,
  imageHeight: 800,
  link: "https://example.com/rm-mbappe-breaking",
  guid: "test-mbappe-breaking-1",
  pubDate: new Date(Date.now() - 5 * 60000).toUTCString(),
  sourceName: "BBC",
  hash: "breaking-hash-1",
  corroborated: false,
};

function graphCalls(calls) {
  return calls.filter((c) => c.url === GRAPH_URL);
}

function photoCalls(calls) {
  // Any call that touches a photo: the Voholabs upload endpoint or
  // the photo URL itself. In TEXT_ONLY mode there must be none.
  return calls.filter((c) => c.url.includes("upload-from-url") || c.url.includes("example.com/mbappe-photo"));
}

test("isTextOnly: true only when TEXT_ONLY is exactly \"true\"", () => {
  assert.equal(worker.isTextOnly({}), false);
  assert.equal(worker.isTextOnly({ TEXT_ONLY: "false" }), false);
  assert.equal(worker.isTextOnly({ TEXT_ONLY: "TRUE" }), false);
  assert.equal(worker.isTextOnly({ TEXT_ONLY: "true" }), true);
});

test("pick: imageless sports item is picked in TEXT_ONLY, skipped otherwise", async () => {
  const pubDate = new Date(Date.now() - 5 * 60000).toUTCString();
  const feedHandlers = {
    "https://feeds.bbci.co.uk/sport/football/rss.xml": { status: 200, body: rssXml(pubDate) },
    "https://www.theguardian.com/football/rss": { status: 200, body: rssXml(pubDate) },
    "https://news.google.com/rss/search?q=when:24h+site:uefa.com&hl=en-US&gl=US&ceid=US:en": { status: 200, body: rssXml(pubDate) },
    default: { status: 404, body: {} },
  };

  // TEXT_ONLY off: the only candidate has no photo, so the slot
  // finds nothing (the pick-side photo filter skips it).
  installFetch(feedHandlers);
  const off = await worker.pickFreshItem(makeEnv(), "sports", "2026-11-20");
  assert.equal(off.picked, null);

  // TEXT_ONLY on: the same imageless item wins the pick.
  installFetch(feedHandlers);
  const on = await worker.pickFreshItem(makeEnv({ TEXT_ONLY: "true" }), "sports", "2026-11-20");
  assert.ok(on.picked, "imageless item must be picked in TEXT_ONLY mode");
  assert.equal(on.picked.image, undefined);
  assert.match(on.picked.title, /Liverpool 2-1 Arsenal/);
});

test("slot: no-image story posts text-only in TEXT_ONLY (Graph, no photo calls)", async () => {
  const calls = installFetch({
    [GEMINI_URL]: geminiHandler(),
    [GRAPH_URL]: graphHandler("fb-post-1"),
    [verifyUrl("fb-post-1")]: verifyHandler("fb-post-1"),
    default: { status: 404, body: {} },
  });
  const res = await worker.postPickedItem(
    makeEnv({ TEXT_ONLY: "true" }), "sports", "2026-11-20",
    { ...SLOT_PICKED_NO_IMAGE }, new Set(), "slot:sports:2026-11-20:1", { slot: 1 }, 1, {},
  );
  assert.equal(res.ok, true);
  assert.equal(res.postId, "fb-post-1");
  assert.equal(graphCalls(calls).length, 1, "exactly one Graph post");
  assert.equal(photoCalls(calls).length, 0, "no photo fetch/upload anywhere");
  // URLSearchParams encodes spaces as "+" — decode those too.
  const posted = decodeURIComponent(graphCalls(calls)[0].body.replace(/\+/g, "%20"));
  assert.match(posted, /ريال مدريد يتعاقد مع مبابي رسمياً/, "Arabic headline must be in the posted message");
  assert.ok(!posted.includes("attached_media"), "Graph body must carry no photo attachment");
});

test("slot: no-image story is refused with TEXT_ONLY off (control)", async () => {
  const calls = installFetch({
    [GEMINI_URL]: geminiHandler(),
    [GRAPH_URL]: graphHandler("fb-post-must-not-happen"),
    default: { status: 404, body: {} },
  });
  const res = await worker.postPickedItem(
    makeEnv(), "sports", "2026-11-20",
    { ...SLOT_PICKED_NO_IMAGE }, new Set(), "slot:sports:2026-11-20:1", { slot: 1 }, 1, {},
  );
  assert.equal(res.ok, false);
  assert.equal(res.reason, "no photo");
  assert.equal(graphCalls(calls).length, 0, "nothing may be posted when the photo gate refuses");
});

test("slot: story WITH a photo still posts text-only in TEXT_ONLY (photo ignored)", async () => {
  const calls = installFetch({
    [GEMINI_URL]: geminiHandler(),
    [GRAPH_URL]: graphHandler("fb-post-2"),
    [verifyUrl("fb-post-2")]: verifyHandler("fb-post-2"),
    [VOHO_BASE + "/upload-from-url"]: { status: 201, body: { id: "media-1", path: "https://pub.example.dev/img.jpg", status: "ready" } },
    [VOHO_BASE + "/posts"]: { status: 201, body: [{ postId: "cm-post-must-not-happen", integration: VOHO_CHANNEL_SPORTS }] },
    default: { status: 404, body: {} },
  });
  const picked = { ...SLOT_PICKED_NO_IMAGE, image: PHOTO_URL, imageWidth: 1200, imageHeight: 800, hash: "slot-hash-2" };
  const res = await worker.postPickedItem(
    makeEnv({ TEXT_ONLY: "true" }), "sports", "2026-11-20",
    picked, new Set(), "slot:sports:2026-11-20:1", { slot: 1 }, 1, {},
  );
  assert.equal(res.ok, true);
  assert.equal(res.postId, "fb-post-2");
  assert.equal(graphCalls(calls).length, 1);
  assert.equal(photoCalls(calls).length, 0, "the carried photo must never be uploaded or fetched");
  assert.ok(!calls.some((c) => c.body.includes("example.com/mbappe-photo")), "photo URL must not appear in any call body");
});

test("breaking: story with a photo posts text-only in TEXT_ONLY (no upload)", async () => {
  const calls = installFetch({
    [GEMINI_URL]: geminiHandler(),
    [GRAPH_URL]: graphHandler("fb-post-3"),
    [verifyUrl("fb-post-3")]: verifyHandler("fb-post-3"),
    [VOHO_BASE + "/upload-from-url"]: { status: 201, body: { id: "media-1", path: "https://pub.example.dev/img.jpg", status: "ready" } },
    [VOHO_BASE + "/posts"]: { status: 201, body: [{ postId: "cm-post-must-not-happen", integration: VOHO_CHANNEL_SPORTS }] },
    default: { status: 404, body: {} },
  });
  const res = await worker.postPickedItem(
    makeEnv({ TEXT_ONLY: "true" }), "sports", "2026-11-20",
    { ...BREAKING_PICKED_WITH_IMAGE }, new Set(), "breaking:sports:2026-11-20:breaking-hash-1", { breaking: true }, 1,
    { systemPrompt: worker.LLM_SYSTEM_PROMPT_SPORTS, bannedCheck: worker.containsBannedSports, breakingRewrite: true },
  );
  assert.equal(res.ok, true);
  assert.equal(res.postId, "fb-post-3");
  assert.equal(graphCalls(calls).length, 1, "breaking must post via Graph in TEXT_ONLY mode");
  assert.equal(photoCalls(calls).length, 0, "breaking must not touch the photo in TEXT_ONLY mode");
});

test("breaking: story with a photo takes the photo path with TEXT_ONLY off (control)", async () => {
  const calls = installFetch({
    [GEMINI_URL]: geminiHandler(),
    [VOHO_BASE + "/upload-from-url"]: { status: 201, body: { id: "media-1", path: "https://pub.example.dev/img.jpg", status: "ready" } },
    [VOHO_BASE + "/posts"]: { status: 201, body: [{ postId: "cm-post-1", integration: VOHO_CHANNEL_SPORTS }] },
    [GRAPH_URL]: graphHandler("fb-post-must-not-happen"),
    default: { status: 404, body: {} },
  });
  const res = await worker.postPickedItem(
    makeEnv({ VOHO_TEST_ENABLED: "true", VOHO_API_KEY: "test-key-123", VOHO_CHANNEL_ID_SPORTS: VOHO_CHANNEL_SPORTS, VOHO_API_BASE: VOHO_BASE }),
    "sports", "2026-11-20",
    { ...BREAKING_PICKED_WITH_IMAGE }, new Set(), "breaking:sports:2026-11-20:breaking-hash-1", { breaking: true }, 1,
    { systemPrompt: worker.LLM_SYSTEM_PROMPT_SPORTS, bannedCheck: worker.containsBannedSports, breakingRewrite: true },
  );
  assert.equal(res.ok, true);
  assert.ok(calls.some((c) => c.url === VOHO_BASE + "/upload-from-url"), "photo must be uploaded when TEXT_ONLY is off");
  assert.equal(graphCalls(calls).length, 0, "Graph must not be reached once the photo leg succeeds");
});

test("dry-run: photo probe is skipped in TEXT_ONLY (no upload call)", async () => {
  const calls = installFetch({
    [GEMINI_URL]: geminiHandler(),
    [VOHO_BASE + "/upload-from-url"]: { status: 201, body: { id: "media-1", path: "https://pub.example.dev/img.jpg", status: "ready" } },
    [VOHO_BASE + "/posts"]: { status: 201, body: [{ postId: "cm-post-must-not-happen", integration: VOHO_CHANNEL_SPORTS }] },
    default: { status: 404, body: {} },
  });
  const picked = { ...SLOT_PICKED_NO_IMAGE, image: PHOTO_URL, imageWidth: 1200, imageHeight: 800, hash: "slot-hash-3" };
  const res = await worker.postPickedItem(
    makeEnv({ TEXT_ONLY: "true", DRY_RUN: "true", VOHO_TEST_ENABLED: "true", VOHO_API_KEY: "test-key-123", VOHO_CHANNEL_ID_SPORTS: VOHO_CHANNEL_SPORTS, VOHO_API_BASE: VOHO_BASE }),
    "sports", "2026-11-20",
    picked, new Set(), "slot:sports:2026-11-20:1", { slot: 1 }, 1, {},
  );
  assert.equal(res.ok, true);
  assert.equal(res.reason, "dry-run");
  assert.equal(photoCalls(calls).length, 0, "the dry-run photo probe must not fire in TEXT_ONLY mode");
});
