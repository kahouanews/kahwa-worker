  globalThis.fetch = async () => { throw new Error("down"); };
  try {
    const evs = await koFetchDay(mockEnv(), "eng.1", ymd(new Date()));
    assert.deepEqual(evs, []);
  } finally { globalThis.fetch = orig; }
});

// ================= 5. kickoffTick dry: would-fire once, no writes =================
test("kickoffTick dry: pre -> in would fire once; in -> in / pre -> pre / postponed do not", async () => {
  const f = installFetch();
  try {
    const ko101 = KO_AGO;
    const seed = {};
    seed[koKey({ id: 101, date: ko101 })] = "pre"; // the flip
    seed[koKey({ id: 103, date: ko101 })] = "in"; // already in
    seed[koKey({ id: 104, date: ko101 })] = "pre"; // postponed
    const env = mockEnv(seed);
    const before = new Map(env.STATE.store);
    const out = await kickoffTick(env, true);
    const fired = out.filter((o) => o.dry);
    assert.equal(fired.length, 1, JSON.stringify(out, null, 1));
    assert.equal(fired[0].id, "101");
    assert.ok(fired[0].message.startsWith("🔔 انطلاق المباراة: "), fired[0].message);
    assert.ok(fired[0].message.includes("ريال مدريد ضد برشلونة"));
    assert.ok(fired[0].image.startsWith("https://res.cloudinary.com/"), fired[0].image);
    assert.equal(byId(out, 102).skip, "pre");
    assert.equal(byId(out, 103).skip, "already_in");
    assert.equal(byId(out, 104).skip, "dead");
    assert.equal(byId(out, 105).skip, "pre"); // delayed: still pre, no fire yet
    const koBefore = [...before.entries()].filter(([k]) => k.startsWith("ko:"));
    const koAfter = [...env.STATE.store.entries()].filter(([k]) => k.startsWith("ko:"));
    assert.deepEqual(koAfter, koBefore, "dry run must not write ko: state keys (kosb: scoreboard cache writes are expected, like espnEvents)");
  } finally { f.restore(); }
});

// ================= 6. kickoffTick live (publishing disabled): exactly-once via state =================
test("kickoffTick disabled-env: flip claims in, second tick never refires", async () => {
  const f = installFetch();
  try {
    const ko101 = KO_AGO;
    const seed = {};
    seed[koKey({ id: 101, date: ko101 })] = "pre";
    seed[koKey({ id: 104, date: ko101 })] = "pre";
    const env = mockEnv(seed); // ENABLED unset -> publishing disabled
    const out1 = await kickoffTick(env, false);
    assert.equal(byId(out1, 101).skip, "disabled");
    assert.equal(env.STATE.store.get(koKey({ id: 101, date: ko101 })), "in");
    assert.equal(env.STATE.store.get(koKey({ id: 104, date: ko101 })), "dead");
    assert.equal(env.STATE.store.get(koKey({ id: 102, date: KO_AHEAD })), "pre");
    const out2 = await kickoffTick(env, false);
    assert.equal(byId(out2, 101).skip, "already_in");
    assert.equal(byId(out2, 104).skip, "terminal");
    assert.ok(!out2.some((o) => o.posted), "nothing may post while disabled");
  } finally { f.restore(); }
});

// ================= 7. kickoffTick: day cap refuses, KO is dropped not queued =================
test("kickoffTick: capped flip is dropped (state stays in, no retry)", async () => {
  const f = installFetch();
  try {
    const ko101 = KO_AGO;
    const today = new Date().toISOString().slice(0, 10);
    const seed = { ["pday:" + today]: "48" }; // tier B cap = FB_CAP-2 = 48
    seed[koKey({ id: 101, date: ko101 })] = "pre";
    const env = mockEnv(seed, { ENABLED: "true", MAKE_WEBHOOK: "https://example.com/make" });
    const out = await kickoffTick(env, false);
    assert.equal(byId(out, 101).skip, "cap");
    assert.equal(env.STATE.store.get(koKey({ id: 101, date: ko101 })), "in");
    const out2 = await kickoffTick(env, false);
    assert.equal(byId(out2, 101).skip, "already_in");
  } finally { f.restore(); }
});

// ================= 8. kill switch =================
test("kickoffTick: KO_DETECT=false disables the detector entirely", async () => {
  const f = installFetch();
  try {
    const env = mockEnv({}, { KO_DETECT: "false" });
    const out = await kickoffTick(env, false);
    assert.deepEqual(out, []);
    assert.equal(f.calls.length, 0, "no ESPN fetch when disabled");
  } finally { f.restore(); }
});
