// FotMob x-mas header (2026-12-03): unit + mocked-fetch tests for the
// fotmobXmas / fotmobFetch wrapper inlined in worker.js.
// - The 3 golden vectors (Python reproduction, proven live) must match exactly.
// - Mocked-fetch tests for every retry flow: 200 passthrough, 401 missing /
//   malformed / url-mismatch (no retry), code-expired (skew retry once,
//   only when drift > 1 h), bad-signature / build-too-old (re-derive +
//   retry once; no retry when re-derivation fails).
// - Fail-proof: a strict-FotMob mock 401s any request WITHOUT a valid
//   x-mas (the old-code path) and 200s with one (the wrapped path).
// - fmFetchJson + fetchFotMobNews integration through the wrapper, and a
//   source-grep guard that no FotMob fetch remains unwrapped.
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  fotmobMd5Hex, fotmobXmas, fotmobRelUrl, fotmobFetch,
  fotmobRederiveConstants, fotmobXmasConstsNow, fotmobResetXmasState,
  fmFetchJson, fetchFotMobNews, fetchCappedText, readCappedText,
} from "./worker.js";

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name); }
}
const eq = (a, b) => a === b;

const FOO = "production:e194699dfe65cdfef89983cb6983a8896b7aec11";
const BT = "1796973834646";
const SALT = "7f6e5b38d0726ed942d5c20540647d1916b9d735e1d230a2a1fd54925f71ba21";

// Independent re-implementation (node:crypto) of the header, used to
// verify the worker's output without trusting its own MD5.
function xmasRef(relUrl, code, foo = FOO, buildTime = BT, salt = SALT) {
  const body = { url: relUrl, code, foo, buildTime };
  const sig = createHash("md5").update(JSON.stringify(body) + salt).digest("hex").toUpperCase();
  return Buffer.from(JSON.stringify({ body, signature: sig }), "utf8").toString("base64");
}
function decodeXmas(h) {
  return JSON.parse(Buffer.from(h, "base64").toString("utf8"));
}
function resp(status, body, headers = {}) {
  return new Response(body === null ? null : body, { status, headers });
}
function jsonResp(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
}

// ---------- (1) MD5 ----------
check("md5 empty", eq(fotmobMd5Hex(""), "d41d8cd98f00b204e9800998ecf8427e"));
check("md5 abc", eq(fotmobMd5Hex("abc"), "900150983cd24fb0d6963f7d28e17f72"));
check("md5 quick-brown-fox", eq(fotmobMd5Hex("The quick brown fox jumps over the lazy dog"), "9e107d9d372bb6826bd81d3542a419d6"));
check("md5 multi-block vs node:crypto",
  eq(fotmobMd5Hex("x".repeat(200)), createHash("md5").update("x".repeat(200)).digest("hex")));
check("md5 unicode vs node:crypto",
  eq(fotmobMd5Hex("café — ☃"), createHash("md5").update("café — ☃", "utf8").digest("hex")));

// ---------- (2) golden vectors (exact) ----------
check("golden 1 matches?date=20261203 code=1796283937039",
  eq(fotmobXmas("/api/data/matches?date=20261203", 1796283937039),
    "eyJib2R5Ijp7InVybCI6Ii9hcGkvZGF0YS9tYXRjaGVzP2RhdGU9MjAyNjEyMDMiLCJjb2RlIjoxNzk2MjgzOTM3MDM5LCJmb28iOiJwcm9kdWN0aW9uOmUxOTQ2OTlkZmU2NWNkZmVmODk5ODNjYjY5ODNhODg5NmI3YWVjMTEiLCJidWlsZFRpbWUiOiIxNzk2OTczODM0NjQ2In0sInNpZ25hdHVyZSI6IkFFNEE0QjFFQTBCQjY5OUU4ODMwODlFNUU4RDk2Njg2In0="));
check("golden 2 same url code=1700000000000",
  eq(fotmobXmas("/api/data/matches?date=20261203", 1700000000000),
    "eyJib2R5Ijp7InVybCI6Ii9hcGkvZGF0YS9tYXRjaGVzP2RhdGU9MjAyNjEyMDMiLCJjb2RlIjoxNzAwMDAwMDAwMDAwLCJmb28iOiJwcm9kdWN0aW9uOmUxOTQ2OTlkZmU2NWNkZmVmODk5ODNjYjY5ODNhODg5NmI3YWVjMTEiLCJidWlsZFRpbWUiOiIxNzk2OTczODM0NjQ2In0sInNpZ25hdHVyZSI6IjA4NTkwRUEwMkY2M0VFQzcyQkQ3Q0I3QUI1NjA5RTIwIn0="));
check("golden 3 matchDetails?matchId=5795528 code=1796283937039",
  eq(fotmobXmas("/api/data/matchDetails?matchId=5795528", 1796283937039),
    "eyJib2R5Ijp7InVybCI6Ii9hcGkvZGF0YS9tYXRjaERldGFpbHM/bWF0Y2hJZD01Nzk1NTI4IiwiY29kZSI6MTc5NjI4MzkzNzAzOSwiZm9vIjoicHJvZHVjdGlvbjplMTk0Njk5ZGZlNjVjZGZlZjg5OTgzY2I2OTgzYTg4OTZiN2FlYzExIiwiYnVpbGRUaW1lIjoiMTc5Njk3MzgzNDY0NiJ9LCJzaWduYXR1cmUiOiJDNkY1QkM2NEE3NzlCQTI5MDQ4RjMwQzBBRkUxODBFMCJ9"));
check("x-mas matches independent node:crypto recomputation (fresh code)",
  eq(fotmobXmas("/api/data/matches?date=20261203", 1796283937039), xmasRef("/api/data/matches?date=20261203", 1796283937039)));

// ---------- (3) header shape ----------
{
  fotmobResetXmasState();
  const h = fotmobXmas("/api/data/matches?date=20261203", 1796283937039);
  const d = decodeXmas(h);
  check("decoded body.url is the relative url", eq(d.body.url, "/api/data/matches?date=20261203"));
  check("decoded code is a JSON number", typeof d.body.code === "number" && d.body.code === 1796283937039);
  check("decoded buildTime is a JSON string", typeof d.body.buildTime === "string" && d.body.buildTime === BT);
  check("decoded foo is the shipped client version", eq(d.body.foo, FOO));
  check("signature is uppercase hex MD5(body+SALT)",
    eq(d.signature, createHash("md5").update(JSON.stringify(d.body) + SALT).digest("hex").toUpperCase()));
  check("default nowMs signs with Date.now() (within 5 s)",
    Math.abs(decodeXmas(fotmobXmas("/api/data/matches?date=20261203")).body.code - Date.now()) < 5000);
}

// ---------- (4) fotmobRelUrl ----------
check("relUrl absolute fotmob -> path+query",
  eq(fotmobRelUrl("https://www.fotmob.com/api/data/matches?date=20261203"), "/api/data/matches?date=20261203"));
check("relUrl relative passthrough",
  eq(fotmobRelUrl("/api/data/matchDetails?matchId=1"), "/api/data/matchDetails?matchId=1"));
check("relUrl non-fotmob absolute passthrough",
  eq(fotmobRelUrl("https://example.com/x?y=1"), "https://example.com/x?y=1"));

// ---------- (5) fotmobFetch retry flows (injected fetchFn) ----------
const API = "https://www.fotmob.com/api/data/matches?date=20261203";
const REL = "/api/data/matches?date=20261203";

async function runAsyncTests() {
  // 200 passthrough: one call, x-mas present, caller headers kept.
  {
    fotmobResetXmasState();
    let calls = 0, seen = null;
    const mock = async (url, init) => {
      calls++;
      seen = init;
      return jsonResp({ leagues: [] });
    };
    const r = await fotmobFetch(API, { headers: { "user-agent": "UA-X", "accept": "application/json" } }, mock);
    check("200 passthrough returns the response", r && r.status === 200);
    check("200 passthrough fetches exactly once", calls === 1);
    check("200 passthrough sends x-mas for the exact relative url",
      seen.headers["x-mas"] === xmasRef(REL, decodeXmas(seen.headers["x-mas"]).body.code));
    check("200 passthrough keeps caller UA/Accept",
      seen.headers["user-agent"] === "UA-X" && seen.headers["accept"] === "application/json");
    check("200 passthrough signs the requested url, not another date",
      decodeXmas(seen.headers["x-mas"]).body.url === REL);
  }
  // 401 missing -> no retry.
  for (const reason of ["missing", "malformed", "url-mismatch"]) {
    fotmobResetXmasState();
    let calls = 0;
    const mock = async () => { calls++; return resp(401, null, { "x-mas-rejected": reason }); };
    const r = await fotmobFetch(API, {}, mock);
    check(`401 ${reason} -> no retry, returns 401`, calls === 1 && r && r.status === 401);
  }
  // 401 code-expired, server clock 2 h ahead -> retry once, skew adopted.
  {
    fotmobResetXmasState();
    let calls = 0;
    const codes = [];
    const mock = async (url, init) => {
      calls++;
      codes.push(decodeXmas(init.headers["x-mas"]).body.code);
      if (calls === 1) {
        return resp(401, null, {
          "x-mas-rejected": "code-expired",
          "date": new Date(Date.now() + 2 * 3600000).toUTCString(),
        });
      }
      return jsonResp({ leagues: [{ name: "x" }] });
    };
    const r = await fotmobFetch(API, {}, mock);
    check("code-expired (drift 2 h) retries once and succeeds", calls === 2 && r && r.status === 200);
    check("code-expired retry carries the adopted skew (~+2 h)",
      Math.abs((codes[1] - Date.now()) - 2 * 3600000) < 10000 && codes[1] - codes[0] > 3600000);
    const body = await r.json();
    check("code-expired retry response is readable", body.leagues.length === 1);
  }
  // 401 code-expired, server clock 30 min ahead -> NO retry (drift <= 1 h).
  {
    fotmobResetXmasState();
    let calls = 0;
    const mock = async () => {
      calls++;
      return resp(401, null, {
        "x-mas-rejected": "code-expired",
        "date": new Date(Date.now() + 30 * 60000).toUTCString(),
      });
    };
    const r = await fotmobFetch(API, {}, mock);
    check("code-expired (drift 30 min) does NOT retry", calls === 1 && r && r.status === 401);
  }
  // 401 code-expired, no Date header -> NO retry.
  {
    fotmobResetXmasState();
    let calls = 0;
    const mock = async () => { calls++; return resp(401, null, { "x-mas-rejected": "code-expired" }); };
    const r = await fotmobFetch(API, {}, mock);
    check("code-expired (no Date header) does NOT retry", calls === 1 && r && r.status === 401);
  }
  // 401 bad-signature -> re-derive constants from the live _app chunk, retry once.
  {
    fotmobResetXmasState();
    const NEW_FOO = "production:" + "a".repeat(40);
    const NEW_BT = "1999999999999";
    const NEW_SALT = "b".repeat(64);
    const fakeAppJs = 'n={url:e,code:t.getTime(),foo:"' + NEW_FOO + '",buildTime:"' + NEW_BT + '"},o=u(`${JSON.stringify(n)}' + NEW_SALT + '`)';
    const fakeHome = '<html><script src="https://static.fotmob.com/_next/static/chunks/pages/_app-0123456789abcdef.js"></script></html>';
    let calls = [];
    const mock = async (url, init) => {
      calls.push(url);
      if (url === "https://www.fotmob.com/") return resp(200, fakeHome, { "content-type": "text/html" });
      if (url.includes("_app-")) return resp(200, fakeAppJs, { "content-type": "application/javascript" });
      if (calls.filter((u) => u === API).length === 1) {
        return resp(401, null, { "x-mas-rejected": "bad-signature" });
      }
      // Retried API call: must carry the NEW constants.
      const d = decodeXmas(init.headers["x-mas"]);
      if (d.body.foo !== NEW_FOO || d.body.buildTime !== NEW_BT) {
        return resp(401, null, { "x-mas-rejected": "bad-signature" });
      }
      // Signature must verify against the NEW salt.
      const want = xmasRef(REL, d.body.code, NEW_FOO, NEW_BT, NEW_SALT);
      if (init.headers["x-mas"] !== want) return resp(401, null, { "x-mas-rejected": "bad-signature" });
      return jsonResp({ leagues: [] });
    };
    const r = await fotmobFetch(API, {}, mock);
    check("bad-signature re-derives + retries once and succeeds", r && r.status === 200);
    check("bad-signature re-derive fetched homepage + _app chunk",
      calls.includes("https://www.fotmob.com/") && calls.some((u) => u.includes("_app-")));
    check("bad-signature adopts the re-derived constants",
      fotmobXmasConstsNow().foo === NEW_FOO && fotmobXmasConstsNow().buildTime === NEW_BT);
    fotmobResetXmasState();
    check("reset restores the shipped constants",
      fotmobXmasConstsNow().foo === FOO && fotmobXmasConstsNow().buildTime === BT);
  }
  // 401 build-too-old -> same re-derive path.
  {
    fotmobResetXmasState();
    let apiCalls = 0;
    const mock = async (url) => {
      if (url === "https://www.fotmob.com/") return resp(200, '<script src="https://static.fotmob.com/_next/static/chunks/pages/_app-abcdef0123456789.js"></script>');
      if (url.includes("_app-")) return resp(200, 'foo:"production:' + "c".repeat(40) + '",buildTime:"1888888888888",x=`${JSON.stringify(n)}' + "d".repeat(64) + '`');
      apiCalls++;
      if (apiCalls === 1) return resp(401, null, { "x-mas-rejected": "build-too-old" });
      return jsonResp({ ok: true });
    };
    const r = await fotmobFetch(API, {}, mock);
    check("build-too-old re-derives + retries once and succeeds", apiCalls === 2 && r && r.status === 200);
    fotmobResetXmasState();
  }
  // 401 bad-signature but re-derivation fails (homepage 404) -> no retry.
  {
    fotmobResetXmasState();
    let apiCalls = 0;
    const mock = async (url) => {
      // Cache-busted homepage (?xmascb=) is still the homepage: the
      // re-derive retries a failed homepage fetch once with no-store.
      if (url === "https://www.fotmob.com/" || url.startsWith("https://www.fotmob.com/?")) return resp(404, null);
      apiCalls++;
      return resp(401, null, { "x-mas-rejected": "bad-signature" });
    };
    const r = await fotmobFetch(API, {}, mock);
    check("bad-signature with failed re-derive does NOT retry", apiCalls === 1 && r && r.status === 401);
    check("failed re-derive keeps the shipped constants", fotmobXmasConstsNow().foo === FOO);
  }
  // fotmobRederiveConstants direct: bad _app (no constants) -> null.
  {
    fotmobResetXmasState();
    const mock = async (url) => {
      if (url === "https://www.fotmob.com/") return resp(200, '<script src="https://static.fotmob.com/_next/static/chunks/pages/_app-abcdef0123456789.js"></script>');
      return resp(200, "no constants here");
    };
    check("re-derive with constant-less chunk returns null", (await fotmobRederiveConstants(mock)) === null);
  }

  // ---------- (6) fail-proof: strict FotMob mock ----------
  // The mock enforces FotMob's real rule: no/invalid x-mas -> 401 with
  // the real x-mas-rejected reason; valid x-mas -> 200. Old code (a bare
  // fetch with no x-mas) MUST 401; the wrapped path MUST 200.
  function strictFotmobMock() {
    return async (url, init = {}) => {
      const h = (init.headers || {})["x-mas"];
      if (!h) return resp(401, null, { "x-mas-rejected": "missing" });
      let d;
      try { d = decodeXmas(h); } catch { return resp(401, null, { "x-mas-rejected": "malformed" }); }
      const rel = fotmobRelUrl(url);
      if (d.body.url !== rel) return resp(401, null, { "x-mas-rejected": "url-mismatch" });
      if (h !== xmasRef(rel, d.body.code)) return resp(401, null, { "x-mas-rejected": "bad-signature" });
      if (url.includes("tlnews")) return jsonResp({ data: [{ id: "n1", title: "T", lead: "L", page: { url: "/news/1" }, gmtTime: "2026-12-03" }] });
      if (url.includes("matches?")) return jsonResp({ leagues: [{ matches: [{ id: 1 }] }] });
      return jsonResp({ content: {} });
    };
  }
  const realFetch = globalThis.fetch;
  try {
    // Old-code path: bare fetch, no wrapper -> 401 missing.
    globalThis.fetch = strictFotmobMock();
    const bare = await globalThis.fetch(API, { headers: { "user-agent": "Mozilla/5.0" } });
    check("FAIL-PROOF old code (bare fetch, no x-mas) gets 401 missing",
      bare.status === 401 && bare.headers.get("x-mas-rejected") === "missing");
    // Wrapped path: fmFetchJson through the strict mock -> 200 + parsed JSON.
    fotmobResetXmasState();
    const j = await fmFetchJson(API);
    check("fmFetchJson through strict FotMob returns parsed JSON",
      j && Array.isArray(j.leagues) && j.leagues[0].matches[0].id === 1);
    // fetchFotMobNews: sends x-mas AND keeps its own UA; maps items.
    let seenNews = null;
    const strict = strictFotmobMock();
    globalThis.fetch = async (url, init) => { seenNews = init; return strict(url, init); };
    const items = await fetchFotMobNews({ id: 47 });
    check("fetchFotMobNews returns mapped items through the wrapper",
      items.length === 1 && items[0].title === "T" && items[0].sourceName === "FotMob");
    check("fetchFotMobNews keeps its KahwaWorker UA",
      seenNews.headers["User-Agent"] === "KahwaWorker/1.0 (text-only backup)");
    check("fetchFotMobNews sends a valid x-mas",
      decodeXmas(seenNews.headers["x-mas"]).body.url === "/api/data/tlnews?id=47&type=league&startIndex=0");
    // fetchFotMobNews on 401 -> [] (fail-soft, other feeds continue).
    globalThis.fetch = async () => resp(401, null, { "x-mas-rejected": "missing" });
    check("fetchFotMobNews on 401 returns []", (await fetchFotMobNews({ id: 47 })).length === 0);
    // fmFetchJson on 401 / throw -> null (unchanged fail-soft contract).
    globalThis.fetch = async () => resp(401, null, { "x-mas-rejected": "missing" });
    check("fmFetchJson on 401 returns null", (await fmFetchJson(API)) === null);
    globalThis.fetch = async () => { throw new Error("boom"); };
    check("fmFetchJson on transport throw returns null", (await fmFetchJson(API)) === null);
  } finally {
    globalThis.fetch = realFetch;
  }

  // ---------- (7) readCappedText / fetchCappedText refactor ----------
  {
    const r = new Response("hello world hello world");
    check("readCappedText caps at maxBytes", (await readCappedText(r, 5)) === "hello");
    const r2 = new Response("short");
    check("readCappedText returns full short body", (await readCappedText(r2, 100)) === "short");
    const saved = globalThis.fetch;
    globalThis.fetch = async () => new Response("0123456789abcdef");
    try {
      check("fetchCappedText still caps (non-FotMob caller unchanged)",
        (await fetchCappedText("https://example.com/feed", 6, 5000)) === "012345");
    } finally { globalThis.fetch = saved; }
  }

  // ---------- (8) source-grep guard: no unwrapped FotMob fetch ----------
  {
    const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
    const hits = src.split("\n").filter((l) => l.includes("fotmob.com/api"));
    check("exactly 3 fotmob.com/api references in worker.js", hits.length === 3);
    const okHits = hits.every((l) =>
      l.includes("fmFetchJson(`https://www.fotmob.com/api") ||
      (l.includes("tlnews") && l.includes("const url = `https://www.fotmob.com/api")));
    check("every fotmob.com/api hit goes through the wrapper (fmFetchJson / fetchFotMobNews)", okHits);
    check("no raw fetch() of a fotmob URL outside the wrapper",
      !src.split("\n").some((l) => /await fetch\(.*fotmob\.com/.test(l) && !l.includes("fotmobFetch") && !l.includes("fetchFn")));
    check("no fetchWithTimeout(url, FMUA) direct call remains (old path gone)",
      !src.includes("fetchWithTimeout(url, FMUA)"));
    check("ESPN leg untouched (no x-mas on espnFetchJson path)",
      !src.split("\n").some((l) => l.includes("espn") && l.includes("x-mas")));
  }
}

await runAsyncTests();
fotmobResetXmasState();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
