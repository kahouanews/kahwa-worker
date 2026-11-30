// test-perfile-fix-wg-h.mjs — per-file fix wave, cluster fix-wg-h (30 Nov 2026).
// Covers goalbot-worker.js L1924-2147 (hermosoPost + bufferPost0):
//   wg22-F01 + wg23-F01: corrupt bday:/hday: counter (NaN) must not disable the
//     Buffer daily cap (read side) nor be re-written as "NaN" (write side).
//   wg22-F02: post-success KV bookkeeping in hermosoPost must never throw out
//     and turn a success into a chain-continuing failure (duplicate post).
//   wg22-hermoso-F01: hermosoPost must assume published ONLY on a post-send
//     timeout (TimeoutError); a pre-send fetch throw (TypeError "fetch failed")
//     must fail so the next publisher can try.
//   wg23-F02: bufferPost0 with createPost unanswered AND lookup failed must not
//     stamp bok / report plain success; it records berr {unknown:true} and
//     returns {ok:true, unknown:true} (chain still breaks: no blind duplicate).
// Run: node test-perfile-fix-wg-h.mjs   (from the repo root)
// No real network: global fetch is stubbed per case. No real KV: in-memory mock.
// Exit 0 = pass, 1 = fail.
import { bufferPost0, hermosoPost } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : " — " + extra}`); cond ? pass++ : fail++; };
const today = new Date().toISOString().slice(0, 10);

function makeState(seed = {}, failPut = false) {
  const m = new Map(Object.entries(seed));
  const puts = [];
  return {
    m, puts,
    get: async (k) => (m.has(k) ? m.get(k) : null),
    put: async (k, v, o) => { puts.push([k, String(v)]); if (failPut) throw new Error("KV down"); m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
  };
}
const envFor = (state, extra = {}) => ({ BUFFER_ON: "true", BUFFER_KEY: "k", HERMOSO_ON: "true", HERMOSO_KEY: "k", STATE: state, ...extra });
const jsonResp = (obj, ok = true, status = 200) => ({ ok, status, json: async () => obj, headers: { get: () => null } });

// --- wg22-F01 + wg23-F01: bday: NaN -------------------------------------------
{
  // corrupt counter: cap must still bind (treated as 0), write must be "1" not "NaN"
  const st = makeState({ ["bday:" + today]: "CORRUPT" });
  let calls = 0;
  globalThis.fetch = async () => { calls++; return jsonResp({ data: { createPost: { post: { id: "b1", status: "sent" } } } }); };
  const r = await bufferPost0(envFor(st), "hello", "", "", "post");
  check("bday CORRUPT: posts (count treated as 0)", r === true, JSON.stringify(r));
  check("bday CORRUPT: counter written as 1, not NaN", st.m.get("bday:" + today) === "1", st.m.get("bday:" + today));
  check("bday CORRUPT: bok stamped on real success", st.m.has("bok"));
}
{
  // "NaN" preset (the sticky value the old code wrote): same self-heal
  const st = makeState({ ["bday:" + today]: "NaN" });
  globalThis.fetch = async () => jsonResp({ data: { createPost: { post: { id: "b1", status: "sent" } } } });
  const r = await bufferPost0(envFor(st), "hello", "", "", "post");
  check("bday NaN: posts and counter heals to 1", r === true && st.m.get("bday:" + today) === "1", `${r} / ${st.m.get("bday:" + today)}`);
}
{
  // healthy cap still binds
  const st = makeState({ ["bday:" + today]: "230" });
  let calls = 0;
  globalThis.fetch = async () => { calls++; return jsonResp({}); };
  const r = await bufferPost0(envFor(st), "hello", "", "", "post");
  check("bday 230: cap binds, no fetch", r === false && calls === 0, `${r} / calls=${calls}`);
}
{
  // non-numeric BUFFER_DAILY falls back to 230 (was: cap off permanently)
  const st = makeState({ ["bday:" + today]: "500" });
  let calls = 0;
  globalThis.fetch = async () => { calls++; return jsonResp({}); };
  const r = await bufferPost0(envFor(st, { BUFFER_DAILY: "garbage" }), "hello", "", "", "post");
  check("BUFFER_DAILY garbage + n=500: cap binds at 230 fallback", r === false && calls === 0, `${r} / calls=${calls}`);
}
{
  // hday: corrupt count heals on a successful Hermoso publish
  const st = makeState({ ["hday:" + today]: "CORRUPT" });
  globalThis.fetch = async () => jsonResp({ id: "h1", status: "published", results: [{ channel: "facebook", ok: true }] });
  const r = await hermosoPost(envFor(st), "hello", "", "", "post");
  check("hday CORRUPT: hermoso ok, counter written as 1", r && r.ok === true && st.m.get("hday:" + today) === "1", `${JSON.stringify(r)} / ${st.m.get("hday:" + today)}`);
}

// --- wg22-F02: hermosoPost bookkeeping throw ----------------------------------
{
  // every STATE.put rejects AFTER a successful publish: success must survive
  const st = makeState({}, true);
  globalThis.fetch = async () => jsonResp({ id: "h1", status: "published", results: [{ channel: "facebook", ok: true }] });
  let r, threw = null;
  try { r = await hermosoPost(envFor(st), "hello", "", "", "post"); } catch (e) { threw = e; }
  check("hermoso KV-down after success: no throw escapes", threw === null, threw && String(threw));
  check("hermoso KV-down after success: still returns ok", r && r.ok === true, JSON.stringify(r));
}

// --- wg22-hermoso-F01: POST fetch throw classes -------------------------------
{
  // DNS/connect failure BEFORE the request reaches Hermoso: must FAIL (false + herr)
  const st = makeState({});
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
  const r = await hermosoPost(envFor(st), "hello", "", "", "post");
  check("hermoso POST TypeError: returns false", r === false, JSON.stringify(r));
  const herr = JSON.parse(st.m.get("herr") || "null");
  check("hermoso POST TypeError: herr written, no hok", !!herr && !st.m.has("hok"), `herr=${st.m.get("herr")} hok=${st.m.get("hok")}`);
}
{
  // 90 s post-send timeout: MAY have published -> assume (the designed tradeoff)
  const st = makeState({});
  const te = new Error("The operation timed out."); te.name = "TimeoutError";
  globalThis.fetch = async () => { throw te; };
  const r = await hermosoPost(envFor(st), "hello", "", "", "post");
  check("hermoso POST TimeoutError: returns ok (assumed)", r && r.ok === true, JSON.stringify(r));
  const hok = JSON.parse(st.m.get("hok") || "null");
  check("hermoso POST TimeoutError: hok note says assumed", !!hok && /assumed/.test(hok.note || ""), hok && hok.note);
}
{
  // control: media-upload throw (before hSent) still fails correctly
  const st = makeState({});
  globalThis.fetch = async (url) => { if (String(url).includes("/media?")) throw new TypeError("fetch failed"); return jsonResp({}); };
  const r = await hermosoPost(envFor(st), "hello", "https://example.com/i.jpg", "", "post");
  check("hermoso media throw: returns false", r === false, JSON.stringify(r));
}

// --- wg23-F02: bufferPost0 unconfirmed outcome --------------------------------
{
  // total Buffer outage: createPost throws AND lookup throws
  const st = makeState({});
  globalThis.fetch = async () => { throw new TypeError("fetch failed"); };
  const r = await bufferPost0(envFor(st), "hello", "", "", "post");
  check("buffer outage: returns {ok:true, unknown:true}", r && r.ok === true && r.unknown === true, JSON.stringify(r));
  check("buffer outage: bok NOT stamped", !st.m.has("bok"), `bok=${st.m.get("bok")}`);
  const berr = JSON.parse(st.m.get("berr") || "null");
  check("buffer outage: berr written with unknown:true", !!berr && berr.unknown === true && /unknown/.test(berr.why || ""), st.m.get("berr"));
  check("buffer outage: bday still increments (may be out)", st.m.get("bday:" + today) === "1", st.m.get("bday:" + today));
}
{
  // lookup FINDS the post after the timeout: real success, bok stamped, no unknown
  const st = makeState({});
  let n = 0;
  globalThis.fetch = async () => {
    n++;
    if (n === 1) throw new TypeError("fetch failed");
    return jsonResp({ data: { posts: { edges: [{ node: { id: "b9", status: "sent", text: "hello", createdAt: new Date().toISOString() } }] } } });
  };
  const r = await bufferPost0(envFor(st), "hello", "", "", "post");
  check("buffer lookup hit: returns true (boolean)", r === true, JSON.stringify(r));
  check("buffer lookup hit: bok stamped, no berr", st.m.has("bok") && !st.m.has("berr"), `bok=${st.m.has("bok")} berr=${st.m.get("berr")}`);
}
{
  // normal success path unchanged: boolean true, bok, counter 1
  const st = makeState({});
  globalThis.fetch = async () => jsonResp({ data: { createPost: { post: { id: "b1", status: "sent" } } } });
  const r = await bufferPost0(envFor(st), "hello", "", "", "post");
  check("buffer normal success: true + bok + counter 1", r === true && st.m.has("bok") && st.m.get("bday:" + today) === "1", `${r} / ${st.m.get("bday:" + today)}`);
}
{
  // bufferPost0 tail KV-down after success: no throw escapes (wg22-F02 shape)
  const st = makeState({}, true);
  globalThis.fetch = async () => jsonResp({ data: { createPost: { post: { id: "b1", status: "sent" } } } });
  let r, threw = null;
  try { r = await bufferPost0(envFor(st), "hello", "", "", "post"); } catch (e) { threw = e; }
  check("buffer KV-down after success: no throw, returns true", threw === null && r === true, `${threw} / ${r}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
