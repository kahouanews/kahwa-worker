// test-perfile-fix-wg-r.mjs — per-file fix cluster wg48–wg50 (30 Nov 2026)
// wg48-F01: diagnostic/test endpoints gated by x-kahwa-key; btest drops the key-length echo
// wg48-F02: ?job= dry runs are read-only (send2 must not guard-log to live KV when dry)
// wg48-F03: ?ztest=2 no longer 500s without ZERNIO_KEY; create/delete failures report
// wg49-F01: namesake guard in teamIn (Barcelona SC / Liverpool FC / ... are NOT TOP)
// wg50-F01: BAN_UAE_NT module global no longer read — isBanned(s, allowUaeNt) is per-call
// Run: node test-perfile-fix-wg-r.mjs   (from the repo root)
// No real network: global fetch is mocked. No real KV: in-memory mock STATE.
import GOALBOT, {
  isBanned, _setBanUae, uaeOk, send2, cxCards, isTopTeam, isPopTeam, isTopMatch, teamKey,
  __foTest,
} from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---- mocks ----
const kvStore = new Map();
const mkEnv = (extra = {}) => ({
  QUOTA_KEY: "K",
  STATE: {
    get: async (k) => (kvStore.has(k) ? kvStore.get(k) : null),
    put: async (k, v) => { kvStore.set(k, v); },
    delete: async (k) => { kvStore.delete(k); },
  },
  ...extra,
});
const fetchReq = (url, key) => new Request(url, key ? { headers: { "x-kahwa-key": key } } : {});
const realFetch = globalThis.fetch;
const setFetch = (fn) => { globalThis.fetch = fn; };
const restoreFetch = () => { globalThis.fetch = realFetch; };

// ================= wg48-F01: gates =================
{
  const env = mkEnv();
  let netCalls = 0;
  setFetch(async () => { netCalls++; return { status: 200, json: async () => ({}) }; });
  for (const q of ["bstat=1", "zstat=1", "wstat=1", "ztest=1", "btest=1", "review=1"]) {
    const r = await GOALBOT.fetch(fetchReq("https://worker.test/?" + q), env, {});
    check(`F01 ${q} without key -> 403`, r.status === 403, "status=" + r.status);
  }
  check("F01 unauthenticated hits spent no third-party calls", netCalls === 0, "calls=" + netCalls);
  // gated path still works with the key
  const ok = await GOALBOT.fetch(fetchReq("https://worker.test/?bstat=1", "K"), env, {});
  check("F01 bstat=1 with key -> 200", ok.status === 200, "status=" + ok.status);
  const okR = await GOALBOT.fetch(fetchReq("https://worker.test/?review=1", "K"), env, {});
  check("F01 review=1 with key -> 200", okR.status === 200, "status=" + okR.status);
  // wrong key is also rejected
  const bad = await GOALBOT.fetch(fetchReq("https://worker.test/?zstat=1", "WRONG"), env, {});
  check("F01 zstat=1 with wrong key -> 403", bad.status === 403, "status=" + bad.status);
  // btest with key: no `len` field in the response (key length must never be disclosed)
  setFetch(async () => ({ status: 200, json: async () => ({ data: { account: { id: "1", email: "a@b.c" } } }) }));
  const bt = await GOALBOT.fetch(fetchReq("https://worker.test/?btest=1", "K"), mkEnv({ BUFFER_KEY: "sekrit-key" }), {});
  const btj = await bt.json();
  check("F01 btest=1 with key -> 200", bt.status === 200, "status=" + bt.status);
  check("F01 btest response has no len field", !("len" in btj), JSON.stringify(btj).slice(0, 120));
  // ztest=1 with key still returns the accounts list (gated, not removed)
  setFetch(async () => ({ status: 200, json: async () => ({ accounts: [{ _id: "1", platform: "facebook", username: "u", isActive: true }] }) }));
  const zt = await GOALBOT.fetch(fetchReq("https://worker.test/?ztest=1", "K"), mkEnv({ ZERNIO_KEY: "zk" }), {});
  const ztj = await zt.json();
  check("F01 ztest=1 with key returns accounts", zt.status === 200 && ztj.accounts?.length === 1, JSON.stringify(ztj).slice(0, 120));
  restoreFetch();
  // foCheck (this file's own liveness probe of the live worker's ?zstat=1) sends the key when set
  let seenHeaders = null;
  setFetch(async (url, opts) => { seenHeaders = opts?.headers || null; return { ok: true, status: 200, json: async () => ({ lastOk: { t: new Date().toISOString() } }) }; });
  const fc = await __foTest.foCheck(mkEnv({ LIVE_URL: "https://live.test" }));
  check("F01 foCheck sends x-kahwa-key when QUOTA_KEY set", seenHeaders?.["x-kahwa-key"] === "K", JSON.stringify(seenHeaders));
  check("F01 foCheck ok with gated live worker", fc.ok === true, JSON.stringify(fc));
  setFetch(async () => ({ ok: false, status: 403, json: async () => ({}) }));
  const fc2 = await __foTest.foCheck(mkEnv({ LIVE_URL: "https://live.test" }));
  check("F01 foCheck 403 is fail-closed (ok:false, no throw)", fc2.ok === false && /403/.test(fc2.err || ""), JSON.stringify(fc2));
  restoreFetch();
}

// ================= wg48-F02: dry runs write no live KV =================
{
  const puts = [];
  const env = { STATE: { get: async () => null, put: async (k, v) => { puts.push(k); } } };
  const noClock = "المباراة الساعة 20:00"; // fails threeClockOk: a time is present but the three clocks (الجزائر/غرينتش/السعودية) are not all labelled — a time-less message passes by design
  const outDry = [];
  await send2(env, "fixtures", noClock, true, outDry);
  check("F02 dry send2 still returns the item", outDry.length === 1, "out=" + outDry.length);
  check("F02 dry send2 writes no live KV (guard:log untouched)", puts.length === 0, "puts=" + puts.join(","));
  const outLive = [];
  await send2(env, "fixtures", noClock, false, outLive);
  check("F02 non-dry send2 still guard-logs", puts.includes("guard:log"), "puts=" + puts.join(","));
  check("F02 non-dry send2 still refuses the item", outLive.length === 0, "out=" + outLive.length);
}

// ================= wg48-F03: ztest=2 =================
{
  // no ZERNIO_KEY at all -> clean {err} instead of a TypeError 500
  const r1 = await GOALBOT.fetch(fetchReq("https://worker.test/?ztest=2", "K"), mkEnv(), {});
  const j1 = await r1.json().catch(() => null);
  check("F03 ztest=2 without ZERNIO_KEY -> {err} not 500", r1.status === 200 && j1?.err === "no ZERNIO_KEY", "status=" + r1.status + " " + JSON.stringify(j1));
  // no key at all -> 403
  const r0 = await GOALBOT.fetch(fetchReq("https://worker.test/?ztest=2"), mkEnv({ ZERNIO_KEY: "zk" }), {});
  check("F03 ztest=2 without x-kahwa-key -> 403", r0.status === 403, "status=" + r0.status);
  // create succeeds, delete succeeds
  setFetch(async (url, opts) => {
    if (opts?.method === "DELETE") return { status: 200, json: async () => ({}) };
    return { status: 201, json: async () => ({ post: { _id: "p1", status: "scheduled" } }) };
  });
  const r2 = await GOALBOT.fetch(fetchReq("https://worker.test/?ztest=2", "K"), mkEnv({ ZERNIO_KEY: "zk", ZERNIO_ACCOUNT: "a1" }), {});
  const j2 = await r2.json();
  check("F03 ztest=2 happy path reports create/delete", r2.status === 200 && j2.create === 201 && j2.id === "p1" && j2.delete === 200 && !("deleteErr" in j2), JSON.stringify(j2));
  // create succeeds, delete throws -> orphan is reported, not a 500
  setFetch(async (url, opts) => {
    if (opts?.method === "DELETE") throw new Error("boom");
    return { status: 201, json: async () => ({ post: { _id: "p2", status: "scheduled" } }) };
  });
  const r3 = await GOALBOT.fetch(fetchReq("https://worker.test/?ztest=2", "K"), mkEnv({ ZERNIO_KEY: "zk", ZERNIO_ACCOUNT: "a1" }), {});
  const j3 = await r3.json();
  check("F03 ztest=2 delete failure reports deleteErr (no orphan silence)", r3.status === 200 && j3.id === "p2" && typeof j3.deleteErr === "string" && /boom/.test(j3.deleteErr), JSON.stringify(j3));
  // create itself throws -> clean {err}, not a 500
  setFetch(async () => { throw new Error("net down"); });
  const r4 = await GOALBOT.fetch(fetchReq("https://worker.test/?ztest=2", "K"), mkEnv({ ZERNIO_KEY: "zk" }), {});
  const j4 = await r4.json();
  check("F03 ztest=2 create failure reports {err}", r4.status === 200 && /net down/.test(j4?.err || ""), JSON.stringify(j4));
  restoreFetch();
}

// ================= wg49-F01: namesakes are NOT top/pop =================
{
  const topNo = ["Barcelona SC", "Liverpool FC", "Liverpool Fútbol Club", "Arsenal FC", "Chelsea FC", "Inter FC", "Napoli FC", "Juventus FC", "Dortmund SC", "Bayern SC", "Milan FC", "FC Liverpool"];
  for (const n of topNo) check(`F04 isTopTeam(${JSON.stringify(n)}) is false`, isTopTeam(n) === false, "got true");
  const topYes = ["FC Barcelona", "Barcelona", "Liverpool", "Real Madrid", "SSC Napoli", "AC Milan", "FC Bayern", "Atlético de Madrid", "CR Belouizdad", "Paris Saint-Germain", "Inter Milan", "Bayern Munich"];
  for (const n of topYes) check(`F04 isTopTeam(${JSON.stringify(n)}) stays true`, isTopTeam(n) === true, "got false");
  const popNo = ["Roma FC", "Marseille SC", "Tottenham FC", "Newcastle FC"];
  for (const n of popNo) check(`F04 isPopTeam(${JSON.stringify(n)}) is false`, isPopTeam(n) === false, "got true");
  const popYes = ["AS Roma", "Roma", "Marseille", "Tottenham", "Newcastle"];
  for (const n of popYes) check(`F04 isPopTeam(${JSON.stringify(n)}) stays true`, isPopTeam(n) === true, "got false");
  check("F04 isTopMatch(Barcelona SC, Emelec) is false", isTopMatch("Barcelona SC", "Emelec") === false);
  check("F04 isTopMatch(Barcelona, Real Madrid) stays true", isTopMatch("Barcelona", "Real Madrid") === true);
  check("F04 reserve/women sides still excluded", isTopTeam("Barcelona B") === false && isTopTeam("Arsenal Women") === false && isTopTeam("Real Madrid Castilla") === false);
  check("F04 teamKey exposes the pre-drop raw tokens", teamKey("Barcelona SC").raw === "barcelona sc" && teamKey("FC Bayern").raw === "fc bayern");
}

// ================= wg50-F01: ban flag is per-call, never shared =================
{
  const uae = "منتخب الإمارات يفوز"; // matches BANNED via الإمارات
  check("F05 isBanned strict by default", isBanned(uae) === true);
  check("F05 isBanned relaxed only with the explicit flag", isBanned(uae, true) === false);
  check("F05 relaxation covers UAE only, not Israel", isBanned("Israel", true) === true && isBanned("إسرائيل", true) === true);
  check("F05 clean text is never banned", isBanned("Real Madrid vs Barcelona", false) === false && isBanned("Real Madrid vs Barcelona", true) === false);
  // the legacy module global must no longer affect anything (the leak is gone)
  _setBanUae(true);
  check("F05 _setBanUae(true) no longer relaxes isBanned", isBanned(uae) === true, "legacy global still read!");
  _setBanUae(false);
  check("F05 uaeOk gates the relaxation on the competition", uaeOk({ ASIAN_CUP_UAE: "true" }, "afc.asian.cup") === true && uaeOk({ ASIAN_CUP_UAE: "true" }, "eng.1") === false && uaeOk({}, "afc.asian.cup") === false);
  // end-to-end through send2: the flag travels as an argument, per call
  const threeClock = (t) => `${t}\nالجزائر 20:00 | غرينتش 19:00 | السعودية 22:00`;
  const env = { STATE: { get: async () => null, put: async () => {} } };
  const outStrict = [];
  await send2(env, "cup", threeClock(uae), true, outStrict); // default: strict
  check("F05 send2 blocks UAE content by default", outStrict.length === 0, "out=" + outStrict.length);
  const outRelaxed = [];
  await send2(env, "cup", threeClock(uae), true, outRelaxed, "", true); // explicit per-call flag
  check("F05 send2 passes UAE content only with the explicit flag", outRelaxed.length === 1, "out=" + outRelaxed.length);
  // two "concurrent" calls with opposite flags must not observe each other
  const a = [], b = [];
  await Promise.all([
    send2(env, "cup", threeClock(uae), true, a, "", true),
    send2(env, "cup", threeClock(uae), true, b, "", false),
  ]);
  check("F05 interleaved send2 calls keep their own flag", a.length === 1 && b.length === 0, `a=${a.length} b=${b.length}`);
  // cxCards: a whole group containing a UAE side is dropped strictly, kept when relaxed
  const groups = [{ letter: "A", name: "g", rows: [{ en: "United Arab Emirates" }, { en: "Qatar" }] }];
  check("F05 cxCards drops a UAE group by default", cxCards({}, groups).length === 0);
  check("F05 cxCards keeps the group with the explicit flag", cxCards({}, groups, true).length === 1);
}

console.log(`\nTOTAL pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
