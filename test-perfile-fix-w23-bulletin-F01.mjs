// test-perfile-fix-w23-bulletin-F01.mjs — kahwa-worker/kahwa-bulletin-gw.js F01 (1 Dec 2026).
// A plain {dup:true, via:"dup"} from goalbot /bulletin returned 502 and deleted
// the claim, so every retry repeated the 502 forever. Now it is reported as
// assumed/200 with posted: recorded, like the album path and the dup_block case.
// Drives the real /post route (default export) with a stubbed GOAL binding.
// Run: node test-perfile-fix-w23-bulletin-F01.mjs (exit 0 = all pass).
// GW_SRC env var overrides the gateway file under test (default ./kahwa-bulletin-gw.js).
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const SRC = process.env.GW_SRC || "./kahwa-bulletin-gw.js";
const mod = await import(pathToFileURL(resolve(SRC)).href);
const gw = mod.default;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

function mkEnv(goalBody) {
  const store = new Map();
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async (k, v) => { store.set(k, v); },
    delete: async (k) => { store.delete(k); },
  };
  return {
    KAHWA_KEY: "K",
    BUL_TOKEN: "bt",
    KV: kv,
    _store: store,
    GOAL: {
      // Layer 2 (2026-12-04): postItem() consults the goalbot gate first — answer /ping
      // with the gate OPEN so this test exercises the /bulletin paths with Sports on.
      fetch: async (url) => ({ status: 200, json: async () => (String(url).includes("/ping") ? { ok: true, enabled: true } : goalBody) }),
    },
  };
}
const BODY = { date: "2026-12-01-video", kind: "video", video: "https://res.cloudinary.com/rilfrzt6/image/upload/v1/test.mp4", title: "t", message: "m" };
async function post(env, body = BODY) {
  const r = await gw.fetch(new Request("https://gw.test/post", {
    method: "POST",
    headers: { "x-kahwa-key": "K", "content-type": "application/json" },
    body: JSON.stringify(body),
  }), env);
  return { status: r.status, body: await r.json() };
}

// --- goalbot answers {dup:true, via:"dup"}: the video already went out ---
{
  const env = mkEnv({ dup: true, via: "dup" });
  const r = await post(env);
  check("dup via goalbot -> 200 (was 502)", r.status === 200, "status=" + r.status + " " + JSON.stringify(r.body));
  check("dup via goalbot -> via assumed", r.body.via === "assumed", JSON.stringify(r.body));
  check("dup via goalbot -> posted: recorded", env._store.get("posted:2026-12-01-video") === "assumed", "posted=" + env._store.get("posted:2026-12-01-video"));
  check("dup via goalbot -> claim kept as assumed (not deleted)", String(env._store.get("claim:item:2026-12-01-video") || "").startsWith("assumed:"), "claim=" + env._store.get("claim:item:2026-12-01-video"));
}

// --- repeat call for the same key now answers dup from posted: (no 502 loop) ---
{
  const env = mkEnv({ dup: true, via: "dup" });
  await post(env);
  const r2 = await post(env);
  check("second post for the same key -> dup, not 502", r2.status === 200 && r2.body.dup === true, "status=" + r2.status + " " + JSON.stringify(r2.body));
}

// --- controls: dup_block was already assumed; a real success is unchanged ---
{
  const env = mkEnv({ dup: true, via: "dup_block" });
  const r = await post(env);
  check("dup_block still -> 200 assumed (control)", r.status === 200 && r.body.via === "assumed", "status=" + r.status + " " + JSON.stringify(r.body));
}
{
  const env = mkEnv({ via: "buffer", provider: "buffer" });
  const r = await post(env);
  check("normal success still -> 200 via buffer (control)", r.status === 200 && r.body.via === "buffer", "status=" + r.status + " " + JSON.stringify(r.body));
  check("normal success still records posted: buffer", env._store.get("posted:2026-12-01-video") === "buffer", "posted=" + env._store.get("posted:2026-12-01-video"));
}
{
  // dup with no via still falls back to "buffer" (pre-existing L354 behaviour).
  const env = mkEnv({ dup: true });
  const r = await post(env);
  check("dup with no via still -> 200 via buffer (control)", r.status === 200 && r.body.via === "buffer", "status=" + r.status + " " + JSON.stringify(r.body));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
