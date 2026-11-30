// test-perfile-fix-wg-q.mjs — per-file fixes wg45–wg47 (kahwa-worker goalbot-worker.js).
// Base: live main d4797002. Run: node test-perfile-fix-wg-q.mjs
// Covers: wg45-F01 cap-tier comment/code agreement, wg45-F02 CAP_TIER try/finally,
// wg45-F03 cupsTick crest-prep fallback, wg46-F01 header-only QUOTA_KEY, wg46-F02
// scorers:"missing" marker, wg47-F01 /bulletin guarded json + Make fallback,
// wg47-F02 /ranking seed one-time guard, wg47-F03 sstat/hstat auth gate,
// wg47-F04 ptest=album auth-inside-try + image/mediaKey guards.
import { readFileSync } from "node:fs";
import GOALBOT, {
  capAllowed, dayCap, publishAlbum, albDrain, cupsTick, rankingSeed,
} from "./goalbot-worker.js";

const SRC = readFileSync(new URL("./goalbot-worker.js", import.meta.url), "utf8");
let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const mkState = (seed = {}) => {
  const kv = new Map(Object.entries(seed));
  return {
    kv,
    get: async (k, t) => { const v = kv.has(k) ? kv.get(k) : null; return t === "json" && v != null ? JSON.parse(v) : v; },
    put: async (k, v) => { kv.set(k, String(v)); },
    delete: async (k) => { kv.delete(k); },
  };
};
const mockEnv = (extra = {}) => ({ STATE: mkState(), ...extra });
const CARD = "https://res.cloudinary.com/rilfrzt6/image/upload/v1/test.jpg";
const AR_MSG = "جدول الدوري الإنجليزي";

// ---------- wg45-F01: comment agrees with code ----------
{
  check("F01 comment no longer claims FB_CAP=50", !/Daily feed cap tiers \(FB_CAP=50\)/.test(SRC));
  check("F01 comment states default 35 + FB_CAP-2", /default 35/.test(SRC) && /FB_CAP - 2/.test(SRC));
  const env = {};
  check("F01 R default: 34 admitted", capAllowed(env, "R", 34, false) === true);
  check("F01 R default: 35 refused", capAllowed(env, "R", 35, false) === false);
  check("F01 B default: 32 admitted", capAllowed(env, "B", 32, false) === true);
  check("F01 B default: 33 refused", capAllowed(env, "B", 33, false) === false);
  const env50 = { FB_CAP: "50" };
  check("F01 R@50: 49 admitted", capAllowed(env50, "R", 49, false) === true);
  check("F01 R@50: 50 refused", capAllowed(env50, "R", 50, false) === false);
  check("F01 B@50: 47 admitted", capAllowed(env50, "B", 47, false) === true);
  check("F01 B@50: 48 refused", capAllowed(env50, "B", 48, false) === false);
}

// ---------- wg45-F02: CAP_TIER reset survives a dayCap throw ----------
{
  // STATE that throws only for the daily counter key: claimOnce succeeds, dayCap throws.
  const kv = new Map();
  const throwingState = {
    get: async (k, t) => { if (String(k).startsWith("pday:")) throw new Error("kv down"); const v = kv.has(k) ? kv.get(k) : null; return t === "json" && v != null ? JSON.parse(v) : v; },
    put: async (k, v) => { kv.set(k, String(v)); },
    delete: async (k) => { kv.delete(k); },
  };
  const envA = { STATE: throwingState };
  let threw = false;
  try { await publishAlbum(envA, { key: "wgq-f02-a", images: [CARD], message: AR_MSG, tier: "R" }); } catch { threw = true; }
  check("F02 publishAlbum propagates the dayCap throw", threw === true);
  // If tier "R" leaked, a bare dayCap at n=32 admits (R<35); reset tier C refuses (32<30 false).
  const pday = "pday:" + new Date().toISOString().slice(0, 10);
  const envB = { STATE: mkState({ [pday]: "32" }) };
  check("F02 bare dayCap at n=32 refuses after the throw (no R leak)", (await dayCap(envB, false)) === false);
  check("F02 run__0 site is try/finally", SRC.includes('try { if (!dry && !(await dayCap(env, top && (kind === "ft" || kind === "ko")))) continue; } finally { CAP_TIER = ""; }'));
  check("F02 kickoff site is try/finally", SRC.includes('try { if (!dry && !(await dayCap(env, top))) { out.push({ ...base, skip: "cap" }); continue; } } finally { CAP_TIER = ""; }'));
  // 2026-12-01 (#105 rebase): wg32-F01 (merged later) extended this site to
  // try/catch/finally with the luPosted guard — the try/finally property under
  // test (no CAP_EXEMPT/CAP_TIER leak on throw) is unchanged, only the pinned
  // source shape is newer.
  check("F02 lineup site is try/finally", SRC.includes('try { await send2(env, "lineup", msg, dry, out, await xurlBig("lineup", IL)); luPosted = out.length > n0; } catch { if (out.length > n0) out.pop(); try { await guardLog(env, "lineup_send2_throw", msg, ["lineup"]); } catch {} } finally { CAP_EXEMPT = false; CAP_TIER = ""; }'));
  check("F02 publishAlbum site is try/finally", SRC.includes('let capOk; try { capOk = await dayCap(env, false); } finally { CAP_TIER = ""; }'));
}

// ---------- wg45-F03: cupsTick crest prep falls through to the next competition ----------
{
  const realFetch = globalThis.fetch;
  const calls = [];
  const entry = (id) => ({ team: { id, displayName: "Al Ahly", logos: [] }, stats: [] });
  const cached = JSON.stringify({ children: [{ name: "Group A", standings: { entries: [entry(101), entry(102), entry(103)] } }], seasons: [{ year: 2026 }] });
  globalThis.fetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.includes("thesportsdb.com")) return { ok: true, status: 200, json: async () => ({ teams: [{ strSport: "Soccer", strBadge: "https://example.com/badge.png", strCountry: "Egypt", strTeam: "Al Ahly" }] }), arrayBuffer: async () => new ArrayBuffer(0) };
    if (u.includes("api.cloudinary.com")) return { ok: true, status: 200, json: async () => ({ public_id: "kahwa_br/cr_x" }), arrayBuffer: async () => new ArrayBuffer(0) };
    return { ok: false, status: 500, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
  };
  try {
    let now = Date.UTC(2026, 11, 1, 12, 0, 0); // inside the CAF group window
    while (Math.floor(now / 900000) % 2 !== 0) now += 900000; // rot 0 -> cafcl first, cafcc second
    const bucket = "cxact:" + Math.floor((now + 3600000) / 21600000);
    const env = { STATE: mkState({ [bucket]: JSON.stringify(["cafcl", "cafcc"]), "cxst:caf.confed": cached }) };
    const r = await cupsTick(env, { force: true, now, dry: true });
    check("F03 cupsTick ran", r.ran === true, JSON.stringify(r).slice(0, 200));
    check("F03 nothing posted this tick", !r.out.some((x) => x.kind), JSON.stringify(r.out).slice(0, 200));
    check("F03 first comp standings attempted (err)", calls.some((u) => u.includes("caf.champions/standings")));
    check("F03 second comp crest prep ran (TheSportsDB searched)", calls.some((u) => u.includes("thesportsdb.com")));
    check("F03 crest written for second comp team", env.STATE.kv.get("crest:101") === "kahwa_br/cr_x", String(env.STATE.kv.get("crest:101")));
  } finally { globalThis.fetch = realFetch; }
}

// ---------- wg46-F01: ?k= no longer admits on /kvthr, /cal, /storyplan ----------
{
  const env = mockEnv({ QUOTA_KEY: "SECRET" });
  const get = async (path, headers = {}) => GOALBOT.fetch(new Request("https://x" + path, { headers }), env);
  let r = await get("/kvthr?k=SECRET");
  check("F01-wg46 /kvthr ?k= denied", r.status === 403, String(r.status));
  r = await get("/kvthr", { "x-kahwa-key": "SECRET" });
  check("F01-wg46 /kvthr header admitted (not 403)", r.status !== 403, String(r.status));
  r = await get("/cal?k=SECRET");
  check("F01-wg46 /cal ?k= denied", r.status === 403, String(r.status));
  r = await get("/cal", { "x-kahwa-key": "SECRET" });
  check("F01-wg46 /cal header admitted", r.status === 200, String(r.status));
  r = await get("/storyplan?op=check&k=SECRET");
  check("F01-wg46 /storyplan ?k= denied", r.status === 403, String(r.status));
  r = await get("/storyplan?op=check", { "x-kahwa-key": "SECRET" });
  check("F01-wg46 /storyplan header admitted (400 POST, not 403)", r.status === 400, String(r.status));
}

// ---------- wg46-F02: dropped scorers half is marked ----------
{
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) });
  try {
    const env = mockEnv();
    const now = Date.now();
    await env.STATE.put("albq", JSON.stringify([{ key: "t2r:eng.1:1:sig", images: [CARD], message: AR_MSG + "\n\n#الدوري_الإنجليزي", story: "", scorersLg: "eng.1", made: now, due: 0 }]));
    const r = await albDrain(env, now, false);
    check("F02-wg46 drained album marks scorers missing", r && r.scorers === "missing", JSON.stringify(r).slice(0, 300));
    check("F02-wg46 no scorers image added", r && !r.images?.[1], JSON.stringify(r?.images));
    const env2 = mockEnv();
    await env2.STATE.put("albq", JSON.stringify([{ key: "t2r:eng.1:1:sig2", images: [CARD, CARD], message: AR_MSG + "\n\n#الدوري_الإنجليزي", story: "", scorersLg: "eng.1", made: now, due: 0 }]));
    const r2 = await albDrain(env2, now, false);
    check("F02-wg46 already-attached scorers marked ok", r2 && r2.scorers === "ok", JSON.stringify(r2).slice(0, 200));
  } finally { globalThis.fetch = realFetch; }
  check("F02-wg46 t2RoundAlbum out entry carries scorers field", SRC.includes('scorers: S ? "ok" : (item.scorersLg ? "missing" : "none")'));
}

// ---------- wg47-F01: /bulletin guards json + Make fallback ----------
{
  const env = mockEnv({ BULLETIN_TOKEN: "tok", QUOTA_KEY: "SECRET" });
  const post = async (body, e = env) => GOALBOT.fetch(new Request("https://x/bulletin?t=tok", { method: "POST", body, headers: { "content-type": "application/json" } }), e);
  let r = await post("not json{");
  check("F01-wg47 malformed body -> 400 bad json", r.status === 400 && (await r.json()).err === "bad json", String(r.status));
  r = await post(JSON.stringify({ message: "نشرة الفيديو اليومية ألف", video: "https://example.com/v1.mp4", title: "t" }));
  let j = await r.json();
  check("F01-wg47 missing MAKE_VIDEO -> fail:no-make-video, no 500", r.status === 200 && j.via === "fail:no-make-video", JSON.stringify(j));
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("boom-conn"); };
  try {
    const env2 = mockEnv({ BULLETIN_TOKEN: "tok", QUOTA_KEY: "SECRET", MAKE_VIDEO: "https://make.example/hook" });
    r = await GOALBOT.fetch(new Request("https://x/bulletin?t=tok", { method: "POST", body: JSON.stringify({ message: "نشرة الفيديو اليومية باء", video: "https://example.com/v2.mp4", title: "t" }), headers: { "content-type": "application/json" } }), env2);
    j = await r.json();
    check("F01-wg47 throwing Make fetch -> fail:*, no 500", r.status === 200 && typeof j.via === "string" && j.via.startsWith("fail:"), JSON.stringify(j));
  } finally { globalThis.fetch = realFetch; }
}

// ---------- wg47-F02: ranking seed is one-time ----------
{
  const env = mockEnv();
  await env.STATE.put("ranking:last", JSON.stringify({ updated: "2026-10-07T00:00:00.000Z", kind: "official" }));
  let r = await rankingSeed(env);
  check("F02-wg47 re-seed refused", r.ok === false && r.err === "already-seeded" && r.seeded === "2026-10-07T00:00:00.000Z", JSON.stringify(r));
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("fifa down"); };
  try {
    r = await rankingSeed(env, true);
    check("F02-wg47 force=1 bypasses the guard (fetch attempted, not already-seeded)", r.ok === false && r.err !== "already-seeded", JSON.stringify(r));
  } finally { globalThis.fetch = realFetch; }
  const env2 = mockEnv({ BULLETIN_TOKEN: "tok" });
  await env2.STATE.put("ranking:last", JSON.stringify({ updated: "2026-10-07T00:00:00.000Z", kind: "official" }));
  const rr = await GOALBOT.fetch(new Request("https://x/ranking?seed=1&t=tok"), env2);
  const rj = await rr.json();
  check("F02-wg47 route re-seed -> 409 already-seeded", rr.status === 409 && rj.err === "already-seeded", rr.status + " " + JSON.stringify(rj));
}

// ---------- wg47-F03: sstat/hstat need the key ----------
{
  const env = mockEnv({ QUOTA_KEY: "SECRET" });
  const get = async (path, headers = {}) => GOALBOT.fetch(new Request("https://x" + path, { headers }), env);
  let r = await get("/?sstat=1");
  check("F03-wg47 sstat unauthenticated -> 403", r.status === 403, String(r.status));
  r = await get("/?hstat=1");
  check("F03-wg47 hstat unauthenticated -> 403", r.status === 403, String(r.status));
  r = await get("/?sstat=1&k=SECRET");
  check("F03-wg47 sstat ?k= admitted (same gate as /health)", r.status === 200, String(r.status));
  r = await get("/?hstat=1", { "x-kahwa-key": "SECRET" });
  check("F03-wg47 hstat header admitted", r.status === 200, String(r.status));
}

// ---------- wg47-F04: ptest=album ----------
{
  const env = mockEnv({ QUOTA_KEY: "SECRET" }); // no SHAPELESS_KEY
  let r = await GOALBOT.fetch(new Request("https://x/?ptest=album", { headers: { "x-kahwa-key": "SECRET" } }), env);
  let j = await r.json();
  check("F04-wg47 missing key reports {err} instead of 500", r.status === 200 && typeof j.err === "string", r.status + " " + JSON.stringify(j).slice(0, 120));
  const realFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    seen.push(u);
    if (u.includes("res.cloudinary.com")) return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
    return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
  };
  try {
    const env2 = mockEnv({ QUOTA_KEY: "SECRET", SHAPELESS_KEY: "key123" });
    r = await GOALBOT.fetch(new Request("https://x/?ptest=album", { headers: { "x-kahwa-key": "SECRET" } }), env2);
    j = await r.json();
    check("F04-wg47 failed image fetch flagged (fetch1=404)", j.fetch1 === 404, JSON.stringify(j));
    check("F04-wg47 no valid upload -> create skipped, no post with null keys", j.create === "skipped:no-media" && !seen.some((u) => u.includes("shapelessai.com/api/posts")), JSON.stringify(j));
  } finally { globalThis.fetch = realFetch; }
  const seen2 = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    seen2.push(u);
    if (u.includes("res.cloudinary.com")) return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(8) };
    if (u.includes("/attachments/")) return { ok: true, status: 200, json: async () => ({ attachment: { mediaKey: "mk-test" } }), arrayBuffer: async () => new ArrayBuffer(0) };
    if (u.includes("/api/posts") && (opts.method || "GET") === "POST") return { ok: true, status: 201, json: async () => ({ id: "post9", status: "scheduled" }), arrayBuffer: async () => new ArrayBuffer(0) };
    if (u.includes("/api/posts/")) return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
    return { ok: true, status: 200, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
  };
  try {
    const env3 = mockEnv({ QUOTA_KEY: "SECRET", SHAPELESS_KEY: "key123" });
    r = await GOALBOT.fetch(new Request("https://x/?ptest=album", { headers: { "x-kahwa-key": "SECRET" } }), env3);
    j = await r.json();
    check("F04-wg47 happy path uploads + creates + cancels", j.upload1 === 200 && j.upload2 === 200 && j.create === 201 && j.cancel === 200, JSON.stringify(j));
  } finally { globalThis.fetch = realFetch; }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
