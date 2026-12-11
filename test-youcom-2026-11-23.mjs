// test-youcom-2026-11-23.mjs — you.com MCP search leg (fourth fallback
// after RSS -> Keenable -> Serper, 2026-11-23). Tests SSE parsing, result
// mapping, the daily cap guard, and searchYoucom with a stubbed fetch.
// Run: node test-youcom-2026-11-23.mjs
import { searchYoucom, parseYoucomSSE, mapYoucomResults } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- fixtures ----------
// Shape of a real tools/call SSE response (parent probe 2026-11-23):
// a progress notification first, then the result event whose
// content[0].text holds a JSON string with results.web[].
const SSE_OK = [
  "event: message",
  'data: {"jsonrpc":"2.0","method":"notifications/message","params":{"level":"info","data":"Search successful"}}',
  "",
  "event: message",
  'data: {"result":{"content":[{"type":"text","text":"{\\"results\\":{\\"web\\":[{\\"url\\":\\"https://example.com/a\\",\\"title\\":\\"خبر عاجل\\",\\"description\\":\\"وصف الخبر\\",\\"page_age\\":\\"2026-11-23T14:00:00\\",\\"contents\\":{\\"highlights\\":[\\"أول جملة\\",\\"ثاني جملة\\"]}}, {\\"url\\":\\"https://example.com/b\\",\\"title\\":\\"خبر ثان\\",\\"page_age\\":\\"2026-11-23T13:30:00\\"}],\\"news\\":[{\\"url\\":\\"https://example.com/c\\",\\"title\\":\\"خبر من الأخبار\\",\\"description\\":\\"وصف ثالث\\",\\"page_age\\":\\"2026-11-23T14:05:00\\"}]}}"}]},"jsonrpc":"2.0","id":1}',
  "",
].join("\n");
const SSE_BARE_JSON = '{"result":{"content":[{"type":"text","text":"{\\"results\\":{\\"web\\":[]}}"}]}}';
const SSE_GARBAGE = "event: message\ndata: not json at all\n\nevent: message\ndata: {also broken\n\n";
// data: payload split across two consecutive data: lines (SSE rule:
// the lines join with "\n", which is legal JSON whitespace between
// tokens) — the JSON must still parse.
const SSE_MULTILINE = [
  "event: message",
  'data: {"result":',
  'data: {"content":[{"type":"text","text":"{\\"results\\":{\\"web\\":[{\\"url\\":\\"https://example.com/x\\",\\"title\\":\\"عنوان\\",\\"page_age\\":\\"2026-11-23T14:00:00\\"}]}}"}]}}',
  "",
].join("\n");

// ---------- (1) SSE parsing ----------
check("parseYoucomSSE returns the result event, skipping notifications",
  (() => { const r = parseYoucomSSE(SSE_OK); return r && Array.isArray(r.content) && r.content.length === 1; })());
check("parseYoucomSSE accepts a bare JSON response",
  parseYoucomSSE(SSE_BARE_JSON) !== null);
check("parseYoucomSSE returns null on garbage",
  parseYoucomSSE(SSE_GARBAGE) === null);
check("parseYoucomSSE returns null on empty input",
  parseYoucomSSE("") === null && parseYoucomSSE(null) === null);
check("parseYoucomSSE joins multi-line data: payloads",
  (() => { const r = parseYoucomSSE(SSE_MULTILINE); return r && r.content[0].text.includes("example.com/x"); })());

// ---------- (2) result mapping ----------
const MAPPED = mapYoucomResults(parseYoucomSSE(SSE_OK));
check("mapYoucomResults merges web + news (2 web + 1 news)",
  MAPPED.length === 3);
check("mapped item has the worker shape (title/link/guid/description/pubDate/sourceName)",
  MAPPED[0] && MAPPED[0].title === "خبر عاجل" && MAPPED[0].link === "https://example.com/a"
  && MAPPED[0].guid === "https://example.com/a" && MAPPED[0].pubDate === ""
  && MAPPED[0].sourceName === "You.com بحث");
// Radical freshness fix (2026-11-26, audit A H4): web[] page_age is a
// page-modification date, not a publish date — web items use `date`
// only (no date -> undated); news[] items keep page_age.
check("mapped web[] item ignores page_age (undated without a date)",
  MAPPED[0].pubDate === "" && MAPPED[1].pubDate === "");
check("mapped news[] item keeps page_age",
  MAPPED[2].pubDate === "2026-11-23T14:05:00");
check("mapped web[] item uses `date` when present",
  (() => {
    const r = mapYoucomResults({ content: [{ type: "text", text: JSON.stringify({ results: { web: [{ url: "https://x/w", title: "t", date: "2026-11-23T12:00:00", page_age: "2026-11-23T14:00:00" }] } }) }] });
    return r.length === 1 && r[0].pubDate === "2026-11-23T12:00:00";
  })());
check("mapped description prefers highlights joined",
  MAPPED[0].description === "أول جملة ثاني جملة");
check("mapped description falls back to description field",
  MAPPED[1].description === "" && MAPPED[2].description === "وصف ثالث");
check("mapYoucomResults returns [] on null/garbage result",
  mapYoucomResults(null).length === 0 && mapYoucomResults({}).length === 0);
check("mapYoucomResults drops items without url/title and caps at 10 (supply widening 11 Dec 2026)",
  (() => {
    const big = { content: [{ type: "text", text: JSON.stringify({ results: { web: [
      { url: "", title: "no url" }, { url: "https://x/1", title: "" },
      ...Array.from({ length: 12 }, (_, i) => ({ url: "https://x/" + i, title: "t" + i, page_age: "2026-11-23T14:00:00" })),
    ] } }) }] };
    return mapYoucomResults(big).length === 10;
  })());

// ---------- (3) searchYoucom with a stubbed fetch ----------
// In-memory KV mock with the KAHWA_STATE get/put shape.
function kvMock(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    store: m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
  };
}
const realFetch = globalThis.fetch;
const realLog = console.log;
const silence = () => { console.log = () => {}; };
const unsilence = () => { console.log = realLog; };
const todayKey = "kahwa:youcom-day:" + new Date().toISOString().slice(0, 10);

async function withFetch(stub, fn) {
  globalThis.fetch = stub;
  try { return await fn(); } finally { globalThis.fetch = realFetch; }
}

{
  // Success: one POST, items mapped, KV count becomes 1.
  const kv = kvMock();
  let calls = 0, lastInit = null;
  const items = await withFetch(async (url, init) => {
    calls++;
    lastInit = init;
    return { ok: true, status: 200, text: async () => SSE_OK };
  }, async () => { silence(); try { return await searchYoucom({ KAHWA_STATE: kv }, "news"); } finally { unsilence(); } });
  check("searchYoucom POSTs once to the keyless MCP endpoint",
    calls === 1 && lastInit && lastInit.method === "POST" && String(lastInit.body).includes("you-search"));
  check("searchYoucom sends no key (no Authorization header)",
    !(lastInit.headers && (lastInit.headers.Authorization || lastInit.headers["X-API-KEY"])));
  check("searchYoucom returns mapped items",
    items.length === 3 && items[0].title === "خبر عاجل");
  check("searchYoucom claims one KV count for the day",
    (await kv.get(todayKey)) === "1");
}
{
  // Cap: count already 50 -> [] and fetch never called.
  const kv = kvMock({ [todayKey]: "50" });
  let calls = 0;
  const items = await withFetch(async () => { calls++; return { ok: true, status: 200, text: async () => SSE_OK }; },
    async () => { silence(); try { return await searchYoucom({ KAHWA_STATE: kv }, "news"); } finally { unsilence(); } });
  check("searchYoucom returns [] at the 50/day cap without calling the API",
    items.length === 0 && calls === 0);
}
{
  // Cap edge: count 49 -> one call allowed, then count becomes 50.
  const kv = kvMock({ [todayKey]: "49" });
  let calls = 0;
  const items = await withFetch(async () => { calls++; return { ok: true, status: 200, text: async () => SSE_OK }; },
    async () => { silence(); try { return await searchYoucom({ KAHWA_STATE: kv }, "sports"); } finally { unsilence(); } });
  check("searchYoucom allows the 50th call, then the count is 50",
    items.length === 3 && calls === 1 && (await kv.get(todayKey)) === "50");
}
{
  // Failure modes all return [] and never throw.
  // w48-F02 (1 Dec 2026): a failed attempt IS claimed — a 429/5xx/
  // timeout consumes a you.com request, so the local cap must count
  // it. The old "without claiming a count" assertion encoded the
  // defect this fix removes; the shared kv below counts the throw
  // (1) then the 429 (2).
  const kv = kvMock();
  const throws = await withFetch(async () => { throw new Error("boom"); },
    async () => { silence(); try { return await searchYoucom({ KAHWA_STATE: kv }, "news"); } finally { unsilence(); } });
  check("searchYoucom returns [] when fetch throws, and claims the attempt (w48-F02)",
    throws.length === 0 && (await kv.get(todayKey)) === "1");
  const badStatus = await withFetch(async () => ({ ok: false, status: 429, text: async () => "" }),
    async () => { silence(); try { return await searchYoucom({ KAHWA_STATE: kv }, "news"); } finally { unsilence(); } });
  check("searchYoucom returns [] on non-200 (e.g. 429) and claims the attempt (w48-F02)",
    badStatus.length === 0 && (await kv.get(todayKey)) === "2");
  const badSse = await withFetch(async () => ({ ok: true, status: 200, text: async () => SSE_GARBAGE }),
    async () => { silence(); try { return await searchYoucom({ KAHWA_STATE: kv }, "news"); } finally { unsilence(); } });
  check("searchYoucom returns [] on unparseable SSE", badSse.length === 0);
}
{
  // No KV binding at all: the leg still fires (cap read best-effort).
  let calls = 0;
  const items = await withFetch(async () => { calls++; return { ok: true, status: 200, text: async () => SSE_OK }; },
    async () => { silence(); try { return await searchYoucom({}, "haya"); } finally { unsilence(); } });
  check("searchYoucom works without a KV binding (tech query for haya)",
    items.length === 3 && calls === 1);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
