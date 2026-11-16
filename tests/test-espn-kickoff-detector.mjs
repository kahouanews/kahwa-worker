// ESPN direct kickoff detector tests (branch fix/espn-kickoff-detector).
//
// Drives the real goalbot-worker.js exports (koDecide / koGatePass / koCaption /
// koFetchDay / koKey / kickoffTick) against inline ESPN scoreboard fixtures.
// No live calls, no publishing, no keys: fetch is fully stubbed, STATE is an
// in-memory Map, and the live tick is exercised in dry mode + with publishing
// disabled (ENABLED unset) so bufferPost / Make are never reached.
//
// Run:  node tests/test-espn-kickoff-detector.mjs        (from the repo root)
//   or: node test-espn-kickoff-detector.mjs               (from tests/)
import { test } from "node:test";
import assert from "node:assert/strict";
import { kickoffTick, koDecide, koGatePass, koCaption, koFetchDay, koKey } from "../goalbot-worker.js";

const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
// Fixed once at import: every fetch + every seed uses the SAME instants, so a
// minute boundary mid-run can never split one match into two koKeys.
const T0 = Date.now();
const KO_AGO = new Date(T0 - 60000).toISOString(); // kicked off 1 min ago
const KO_AHEAD = new Date(T0 + 3600000).toISOString(); // kicks off in 60 min

// ---- mock STATE (plain KV shape: get/put/delete; "json" parses like wrapState) ----
function mockState(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k, type) {
      const v = m.has(k) ? m.get(k) : null;
      if (v == null) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    async delete(k) { m.delete(k); },
  };
}
function mockEnv(seed = {}, extra = {}) {
  return {
    STATE: mockState(seed),
    SELF_URL: "https://example.com",
    DAILY_CAP: "45", FB_CAP: "50", CAP_TIERS: "true",
    ...extra,
  };
}

// ---- ESPN scoreboard fixture builders ----
function sbEvent({ id, date, st, stName = "", stDetail = "", home, away }) {
  return {
    id: String(id), date,
    status: { type: { state: st, name: stName, detail: stDetail } },
    competitions: [{ competitors: [
      { homeAway: "home", team: { displayName: home } },
      { homeAway: "away", team: { displayName: away } },
    ] }],
  };
}
const sbPayload = (events, lgName = "English Premier League") => ({ leagues: [{ name: lgName }], events });

// Fixture set (all times relative to now, so the suite is time-independent):
//   101 Real Madrid-Barcelona, kicked off 1 min ago, state "in" (the flip)
//   102 Getafe-Osasuna, kicks off in 60 min, state "pre"
//   103 Liverpool-Arsenal, kicked off 1 min ago but already "in" with no prior state
//   104 Chelsea-Tottenham, kicked off 1 min ago, state "pre" + STATUS_POSTPONED
//   105 Man City-Man United, kicked off 1 min ago, state "pre" + "Delayed" detail
function fixtureEvents() {
  return [
    sbEvent({ id: 101, date: KO_AGO, st: "in", home: "Real Madrid", away: "Barcelona" }),
    sbEvent({ id: 102, date: KO_AHEAD, st: "pre", home: "Getafe", away: "Osasuna" }),
    sbEvent({ id: 103, date: KO_AGO, st: "in", home: "Liverpool", away: "Arsenal" }),
    sbEvent({ id: 104, date: KO_AGO, st: "pre", stName: "STATUS_POSTPONED", home: "Chelsea", away: "Tottenham" }),
    sbEvent({ id: 105, date: KO_AGO, st: "pre", stDetail: "Delayed", home: "Manchester City", away: "Manchester United" }),
  ];
}
// Every scoreboard fetch (any league, either day) returns the same fixture set;
// koFetchDay caches per league+day, kickoffTick dedupes by koKey.
function installFetch() {
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes("site.api.espn.com") && String(url).includes("/scoreboard?")) {
      return { ok: true, json: async () => sbPayload(fixtureEvents()) };
    }
    if (String(url).includes("site.api.espn.com") && String(url).includes("/teams")) {
      return { ok: true, json: async () => ({ teams: [] }) };
    }
    throw new Error("unexpected fetch in test: " + url);
  };
  return { calls, restore: () => { globalThis.fetch = orig; } };
}
const byId = (out, id) => out.find((o) => String(o.id) === String(id));

// ================= 1. koDecide: the state machine =================
test("koDecide: pre -> in fires once", () => {
  const d = koDecide("pre", { home: "Real Madrid", away: "Barcelona", st: "in" });
  assert.equal(d.fire, true);
  assert.equal(d.next, "in");
  assert.equal(d.why, "flip");
});
test("koDecide: in -> in does not refire", () => {
  const d = koDecide("in", { home: "Real Madrid", away: "Barcelona", st: "in" });
  assert.equal(d.fire, false);
  assert.equal(d.why, "already_in");
});
test("koDecide: pre -> pre does not fire", () => {
  const d = koDecide("pre", { home: "Real Madrid", away: "Barcelona", st: "pre" });
  assert.equal(d.fire, false);
  assert.equal(d.next, "pre");
});
test("koDecide: first seen already in does not fire (no proof it just started)", () => {
  const d = koDecide(null, { home: "Real Madrid", away: "Barcelona", st: "in" });
  assert.equal(d.fire, false);
  assert.equal(d.next, "in");
  assert.equal(d.why, "first_seen_in");
});
test("koDecide: post is terminal, never refires", () => {
  const d = koDecide("post", { home: "Real Madrid", away: "Barcelona", st: "in" });
  assert.equal(d.fire, false);
  assert.equal(d.next, "post");
  assert.equal(d.why, "terminal");
});
test("koDecide: pre -> post parks as post, no fire", () => {
  const d = koDecide("pre", { home: "Real Madrid", away: "Barcelona", st: "post" });
  assert.equal(d.fire, false);
  assert.equal(d.next, "post");
});
test("koDecide: postponed parks as dead, never fires", () => {
  const d = koDecide("pre", { home: "Chelsea", away: "Tottenham", st: "pre", stName: "STATUS_POSTPONED" });
  assert.equal(d.fire, false);
  assert.equal(d.next, "dead");
  assert.equal(d.why, "dead");
});
test("koDecide: cancelled parks as dead", () => {
  const d = koDecide("pre", { home: "Chelsea", away: "Tottenham", st: "pre", stName: "STATUS_CANCELLED" });
  assert.equal(d.fire, false);
  assert.equal(d.next, "dead");
});
test("koDecide: dead is terminal, never fires even if it later flips to in", () => {
  const d = koDecide("dead", { home: "Chelsea", away: "Tottenham", st: "in" });
  assert.equal(d.fire, false);
  assert.equal(d.next, "dead");
});
test("koDecide: delayed stays pre (fires when it actually starts)", () => {
  const d = koDecide("pre", { home: "Manchester City", away: "Manchester United", st: "pre", stDetail: "Delayed" });
  assert.equal(d.fire, false);
  assert.equal(d.next, "pre");
  assert.equal(d.why, "pre");
});
test("koDecide: unknown state never fires and never overwrites", () => {
  const d = koDecide("pre", { home: "Real Madrid", away: "Barcelona", st: "halftime" });
  assert.equal(d.fire, false);
  assert.equal(d.next, "pre");
  assert.equal(d.why, "unknown_state");
});
test("koKey: date-scoped per match", () => {
  assert.equal(koKey({ id: 12345, date: "2026-11-15T19:00:00Z" }), "ko:20261115:12345");
});

// ================= 2. koGatePass: the toArabic gates =================
test("koGatePass: TOP match passes", () => {
  assert.equal(koGatePass({ home: "Real Madrid", away: "Barcelona" }, "English Premier League"), "");
});
test("koGatePass: Arab national teams pass", () => {
  assert.equal(koGatePass({ home: "Algeria", away: "Egypt" }, "Africa Cup of Nations - Qualification"), "");
});
test("koGatePass: banned team (Israel) is dropped", () => {
  assert.equal(koGatePass({ home: "Maccabi Haifa", away: "Real Madrid" }, "UEFA Champions League"), "banned");
});
test("koGatePass: banned team (UAE club) is dropped", () => {
  assert.equal(koGatePass({ home: "Al Ain", away: "Barcelona" }, "UEFA Champions League"), "banned");
});
test("koGatePass: small match (no big team, no Arab NT) is dropped", () => {
  assert.equal(koGatePass({ home: "Getafe", away: "Osasuna" }, "Spanish La Liga"), "small");
});
test("koGatePass: 2nd-division match is dropped whatever the teams", () => {
  assert.equal(koGatePass({ home: "Real Madrid", away: "Barcelona" }, "EFL Championship"), "div2");
});
test("koGatePass: CONCACAF match with no big team is dropped", () => {
  assert.equal(koGatePass({ home: "Grenada", away: "Barbados" }, "CONCACAF Nations League"), "concacaf");
});
test("koGatePass: CONCACAF match with a big team passes", () => {
  assert.equal(koGatePass({ home: "Jamaica", away: "Mexico" }, "CONCACAF Nations League"), "");
});

// ================= 3. koCaption: the toArabic KO line =================
test("koCaption: same style as the feed kickoff post", () => {
  const cap = koCaption({ home: "Real Madrid", away: "Barcelona" }, "الدوري الإنجليزي");
  assert.ok(cap.startsWith("🔔 انطلاق المباراة: "), cap);
  assert.ok(cap.includes("ريال مدريد ضد برشلونة"), cap);
  assert.ok(cap.includes("🏆 الدوري الإنجليزي"), cap);
  assert.ok(!/^[🔔 ]*انطلاق المباراة: [^\n]*[A-Za-z]/.test(cap.split("\n")[0]), "first line must be Arabic-only: " + cap.split("\n")[0]);
});

// ================= 4. koFetchDay: mapping + 60 s cache =================
test("koFetchDay: maps ESPN state/teams and caches 60 s", async () => {
  const f = installFetch();
  try {
    const env = mockEnv();
    const day = ymd(new Date());
    const evs = await koFetchDay(env, "eng.1", day);
    assert.equal(evs.length, 5);
    assert.equal(evs[0].st, "in");
    assert.equal(evs[0].stName, "");
    assert.equal(evs[0].home, "Real Madrid");
    assert.equal(evs[3].stName, "STATUS_POSTPONED");
    const n0 = f.calls.length;
    const evs2 = await koFetchDay(env, "eng.1", day);
    assert.equal(evs2.length, 5);
    assert.equal(f.calls.length, n0, "second call must be a cache hit, no new fetch");
  } finally { f.restore(); }
});
test("koFetchDay: fetch failure returns [] and never throws", async () => {
  const orig = globalThis.fetch;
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
