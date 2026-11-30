    [BASE + "/posts"]: { status: 201, body: [{ postId: "cm-post-5", integration: CHANNEL }] },
    default: { status: 404, body: {} },
  });
  const photo = await worker.publishViaScheduler(makeEnv(), "haya", "tech", MSG, "hash-photo", MEDIA_URL);
  assert.equal(photo.ok, true);
  assert.equal(photo.leg, "voholabs");
  const postCall = calls.find((c) => c.url === BASE + "/posts");
  assert.ok(postCall, "scheduler must reach the Voholabs post call");
  assert.equal(postCall.body.type, "schedule");
  assert.equal(postCall.body.posts[0].settings.__type, "facebook");
  assert.equal(postCall.body.posts[0].value[0].content, MSG);
  assert.deepEqual(postCall.body.posts[0].value[0].image, [media]);
  const dueMs = Date.parse(postCall.body.date);
  assert.ok(dueMs > Date.now() && dueMs < Date.now() + 10 * 60 * 1000, "due date ~5 min out");

  // Text run through the scheduler: legacy body, no upload call.
  calls = installFetch({
    [BASE + "/posts"]: { status: 201, body: [{ postId: "cm-post-6", integration: CHANNEL }] },
    default: { status: 404, body: {} },
  });
  const text = await worker.publishViaScheduler(makeEnv(), "haya", "tech", MSG, "hash-text");
  assert.equal(text.ok, true);
  assert.equal(text.leg, "voholabs");
  assert.equal(calls.filter((c) => c.url.includes("upload-from-url")).length, 0);
  assert.deepEqual(calls.find((c) => c.url === BASE + "/posts").body.posts[0].value[0].image, []);
});

test("photo success: /posts object shapes still yield a postId", async () => {
  // Regression guard for the shapes the old extraction handled
  // ({id}, {data:{id}}, {postId}); the live shape is the array above.
  for (const [name, body, expected] of [
    ["object id", { id: "post-obj" }, "post-obj"],
    ["data.id", { data: { id: "post-data" } }, "post-data"],
    ["object postId", { postId: "post-plain" }, "post-plain"],
    ["array element id", [{ id: "post-arr-id", integration: CHANNEL }], "post-arr-id"],
    ["empty array", [], null],
  ]) {
    const calls = installFetch({
      [BASE + "/upload-from-url"]: { status: 201, body: { id: "media-1", path: "https://pub.example.dev/img.jpg", status: "ready" } },
      [BASE + "/posts"]: { status: 201, body },
      default: { status: 404, body: {} },
    });
    const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE, MEDIA_URL);
    assert.equal(res.ok, true, name);
    assert.equal(res.postId, expected, name);
    assert.equal(calls.length, 2, name);
  }
});

test("photo upload 429: retryAfter propagates, /posts never called", async () => {
  const calls = installFetch({
    [BASE + "/upload-from-url"]: { status: 429, body: { msg: "rate limited" }, headers: { "retry-after": "120" } },
    [BASE + "/posts"]: { status: 201, body: [{ postId: "must-not-happen", integration: CHANNEL }] },
    default: { status: 404, body: {} },
  });
  const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE, MEDIA_URL);
  assert.equal(res.ok, false);
  assert.equal(res.status, 429);
  assert.equal(res.retryAfter, 120);
  assert.equal(calls.length, 1, "/posts must never be called after a 429 upload");
});

test("photo /posts 429: retryAfter propagates with resetAt", async () => {
  const before = Date.now();
  const calls = installFetch({
    [BASE + "/upload-from-url"]: { status: 201, body: { id: "media-1", path: "https://pub.example.dev/img.jpg", status: "ready" } },
    [BASE + "/posts"]: { status: 429, body: { msg: "rate limited" }, headers: { "retry-after": "60" } },
    default: { status: 404, body: {} },
  });
  const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE, MEDIA_URL);
  assert.equal(res.ok, false);
  assert.equal(res.status, 429);
  assert.equal(res.retryAfter, 60);
  assert.ok(res.resetAt >= before + 60 * 1000, "resetAt must be retryAfter seconds out");
  assert.equal(calls.length, 2);
});

test("photo /posts 401: authFailed propagates", async () => {
  const calls = installFetch({
    [BASE + "/upload-from-url"]: { status: 201, body: { id: "media-1", path: "https://pub.example.dev/img.jpg", status: "ready" } },
    [BASE + "/posts"]: { status: 401, body: { msg: "Invalid API key" } },
    default: { status: 404, body: {} },
  });
  const res = await worker.callVoholabs(makeEnv(), "haya", MSG, DUE, MEDIA_URL);
  assert.equal(res.ok, false);
  assert.equal(res.authFailed, true);
  assert.equal(calls.length, 2);
});

test("missing channel (news): missing_page_binding, zero fetches", async () => {
  const calls = installFetch({ default: { status: 404, body: {} } });
  const res = await worker.callVoholabs(makeEnv(), "news", MSG, DUE, MEDIA_URL);
  assert.equal(res.ok, false);
  assert.equal(res.code, "missing_page_binding");
  assert.equal(calls.length, 0, "no fetch at all without a channel binding");
});
