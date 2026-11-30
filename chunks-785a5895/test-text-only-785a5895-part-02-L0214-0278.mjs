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
