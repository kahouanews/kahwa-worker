// Q-042 (Wave 7 FotMob F-1): re-derive outcome logging.
// fotmobRederiveConstants used to return null on every failure path
// with zero log() calls, so a re-derive failure on resume surfaced
// only as a silent null. The fix logs exactly one line per attempt:
// fotmob_rederive_ok (oldBuildTime, newBuildTime, ageMs) or
// fotmob_rederive_fail (stage, oldBuildTime, ageMs, + stage detail).
// ageMs is measured against the buildTime in force when the attempt
// starts. No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import {
  fotmobFetch, fotmobRederiveConstants,
  fotmobXmasConstsNow, fotmobResetXmasState,
} from "./worker.js";

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name + " " + detail); }
}

const SHIPPED_BUILD_TIME = "1796973834646"; // shipped constants, rotated 11 Dec 2026
const APP_JS = `foo:"production:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",buildTime:"1796800000000",x=\`\${JSON.stringify(n)}${"b".repeat(64)}\``;

function resp(status, body, headers = {}) {
  return { ok: status >= 200 && status < 300, status,
    headers: { get: (k) => headers[k.toLowerCase()] ?? null },
    text: async () => body, json: async () => JSON.parse(body) };
}

// Capture the worker log() lines (console.log JSON) emitted while fn runs.
async function captureLogs(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => { lines.push(a.join(" ")); };
  try { const ret = await fn(); return { ret, events: lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) }; }
  finally { console.log = orig; }
}

// --- (1) success path: 401 build-too-old -> re-derive -> retry 200 ---
{
  fotmobResetXmasState();
  let calls = 0;
  const fetchOk = async (url) => {
    calls++;
    if (url === "https://www.fotmob.com/") return resp(200, `<script src="https://static.fotmob.com/x/_app-abcdef12.js"></script>`);
    if (url.includes("_app-")) return resp(200, APP_JS);
    if (calls === 1) return resp(401, "{}", { "x-mas-rejected": "build-too-old" });
    return resp(200, `{"ok":true}`);
  };
  const { ret, events } = await captureLogs(() =>
    fotmobFetch("https://www.fotmob.com/api/data/matches?date=2026-12-08", {}, fetchOk));
  check("success path: final status 200", ret && ret.status === 200, JSON.stringify({ status: ret && ret.status }));
  check("success path: constants re-derived", fotmobXmasConstsNow().buildTime === "1796800000000", fotmobXmasConstsNow().buildTime);
  check("success path: exactly one log line", events.length === 1, JSON.stringify(events));
  const e = events[0] || {};
  check("success path: event is fotmob_rederive_ok", e.event === "fotmob_rederive_ok", JSON.stringify(e));
  check("success path: oldBuildTime is the shipped build", e.oldBuildTime === SHIPPED_BUILD_TIME, JSON.stringify(e));
  check("success path: newBuildTime is the re-derived build", e.newBuildTime === "1796800000000", JSON.stringify(e));
  check("success path: ageMs is a positive number", typeof e.ageMs === "number" && e.ageMs > 0, JSON.stringify(e));
}

// --- (2) failure paths: each returns null + exactly one fail line ---
async function failCase(name, fetchFn, stage) {
  fotmobResetXmasState();
  const { ret, events } = await captureLogs(() => fotmobRederiveConstants(fetchFn));
  check(`${name}: returns null`, ret === null, JSON.stringify(ret));
  check(`${name}: constants unchanged (shipped build kept)`, fotmobXmasConstsNow().buildTime === SHIPPED_BUILD_TIME, fotmobXmasConstsNow().buildTime);
  check(`${name}: exactly one log line`, events.length === 1, JSON.stringify(events));
  const e = events[0] || {};
  check(`${name}: event is fotmob_rederive_fail`, e.event === "fotmob_rederive_fail", JSON.stringify(e));
  check(`${name}: stage is ${stage}`, e.stage === stage, JSON.stringify(e));
  check(`${name}: oldBuildTime is the shipped build`, e.oldBuildTime === SHIPPED_BUILD_TIME, JSON.stringify(e));
  check(`${name}: ageMs is a positive number`, typeof e.ageMs === "number" && e.ageMs > 0, JSON.stringify(e));
}
await failCase("homepage 500", async (url) => {
  if (url === "https://www.fotmob.com/") return resp(500, "err");
  return resp(401, "{}", { "x-mas-rejected": "build-too-old" });
}, "homepage");
await failCase("no _app chunk in homepage", async (url) => {
  if (url === "https://www.fotmob.com/") return resp(200, "<html>no app here</html>");
  return resp(404, "");
}, "app_chunk_not_found");
await failCase("app chunk 404", async (url) => {
  // Cache-busted homepage (?xmascb=) is still the homepage.
  if (url === "https://www.fotmob.com/" || url.startsWith("https://www.fotmob.com/?")) return resp(200, `<script src="https://static.fotmob.com/x/_app-abcdef12.js"></script>`);
  return resp(404, "");
}, "app_chunk_fetch");
await failCase("constants missing from chunk", async (url) => {
  if (url === "https://www.fotmob.com/") return resp(200, `<script src="https://static.fotmob.com/x/_app-abcdef12.js"></script>`);
  if (url.includes("_app-")) return resp(200, `var x = 1; // no foo/buildTime/salt here`);
  return resp(404, "");
}, "constants_not_found");
await failCase("transport throw", async () => { throw new Error("boom"); }, "exception");

// --- (3) no spurious logs: a plain 200 never attempts a re-derive ---
{
  fotmobResetXmasState();
  const { ret, events } = await captureLogs(() =>
    fotmobFetch("https://www.fotmob.com/api/data/matches?date=2026-12-08", {}, async () => resp(200, `{"ok":true}`)));
  check("200 passthrough: status 200", ret && ret.status === 200, JSON.stringify({ status: ret && ret.status }));
  check("200 passthrough: zero log lines", events.length === 0, JSON.stringify(events));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
