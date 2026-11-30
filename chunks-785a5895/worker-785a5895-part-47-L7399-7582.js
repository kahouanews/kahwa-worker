      .map((r) => ({ title: String(r.title), link: String(r.url), guid: String(r.url),
        description: String(r.snippet || r.description || ""), pubDate: String(r.published_at || ""),
        sourceName: "Keenable بحث" }));
  } catch (e) {
    log("search_keen_fail", { page, reason: String((e && e.message) || e).slice(0, 120) });
    return [];
  }
}

// ------------------------------------------------------------------
// Serper search fallback (2026-11-22, third leg after Keenable).
// Failover order: RSS feeds -> Keenable -> Serper, tried ONLY when
// feeds AND Keenable yield no pick, through the SAME scorer/age/
// facts gates (see pickFreshItem below). Free tier: 2,500 credits
// at signup, 1 credit per call, expires after 6 months of inactivity;
// key SERPER_API_KEY (secret). A 402/403 means the allowance is
// exhausted (or the key revoked): log and STOP — never top up, never
// retry. At most one call per empty slot.
// ENDPOINT NOTE (verified live 2026-11-22): the /search endpoint was
// specified first, but its `organic` results carry NO date field at
// all (fields: displayedLink/link/position/snippet/title only), so
// every item would fail the slot's age gate (undated = skipped) and
// the leg could never pick. The /news endpoint (same auth, same
// {q, hl, num} body) returns `news[]` with a `date` per item, so the
// leg uses /news. Dates arrive as relative ("5 hours ago", "قبل 3
// أيام") or DD/MM/YYYY with RTL marks — parseSerperDate normalizes
// both to an ISO string; anything unparseable stays undated and is
// skipped by the gate, exactly like an undated feed item. A
// day-precision date parses to midnight UTC and therefore almost
// always fails the 240-min gate — honest: a bare date cannot prove
// freshness inside 4 hours.
// 2026-11-26 (radical freshness fix, audit A H3): relative labels are
// TRUNCATED — "4 hours ago" means a true age of 4h00–4h59, so parsing
// to exactly N units let ~5-h-old items pass the 240-min gate.
// WORST-CASE rule: "N units ago" parses to now − (N+1) units + 1 s
// ("4 hours ago" → age 4h59m59s → FAILS the gate; "3 hours ago" →
// 3h59m59s → passes). Same rule for "an/a hour/day ago" and the
// Arabic "قبل … واحدة/واحد" forms.
// ------------------------------------------------------------------
const SERPER_NEWS_URL = "https://google.serper.dev/news";
function parseSerperDate(raw) {
  if (!raw) return "";
  const s = String(raw).replace(/[\u200e\u200f\u202a-\u202e]/g, "").trim();
  let m = s.match(/^(\d+)\s*(minute|minutes|hour|hours|day|days)\s*ago$/i);
  if (m) {
    const n = parseInt(m[1], 10);
    const unit = m[2].toLowerCase();
    const unitMs = unit.startsWith("minute") ? 60000 : unit.startsWith("hour") ? 3600000 : 86400000;
    // Worst-case age: the label truncates, so the item may be almost
    // one full unit older than N (see header comment).
    return new Date(Date.now() - ((n + 1) * unitMs - 1000)).toISOString();
  }
  if (/^an?\s+hour\s+ago$/i.test(s)) return new Date(Date.now() - (2 * 3600000 - 1000)).toISOString();
  if (/^an?\s+day\s+ago$/i.test(s)) return new Date(Date.now() - (2 * 86400000 - 1000)).toISOString();
  m = s.match(/^قبل\s+(\d+)\s*(دقيقة|دقائق|ساعة|ساعات|يوم|أيام)$/);
  if (m) {
    const n = parseInt(m[1], 10);
    const unit = m[2];
    const unitMs = (unit === "دقيقة" || unit === "دقائق") ? 60000 : (unit === "ساعة" || unit === "ساعات") ? 3600000 : 86400000;
    return new Date(Date.now() - ((n + 1) * unitMs - 1000)).toISOString();
  }
  if (/^قبل\s+ساعة\s+واحدة$/.test(s)) return new Date(Date.now() - (2 * 3600000 - 1000)).toISOString();
  if (/^قبل\s+دقيقة\s+واحدة$/.test(s)) return new Date(Date.now() - (2 * 60000 - 1000)).toISOString();
  if (/^قبل\s+يوم(\s+واحد)?$/.test(s)) return new Date(Date.now() - (2 * 86400000 - 1000)).toISOString();
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    const d = new Date(Date.UTC(parseInt(m[3], 10), parseInt(m[2], 10) - 1, parseInt(m[1], 10)));
    return Number.isNaN(d.getTime()) ? "" : d.toISOString();
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? "" : new Date(t).toISOString();
}
async function searchSerper(env, page) {
  const key = env.SERPER_API_KEY || "";
  if (!key) { log("search_serper_skip", { page, reason: "no key" }); return []; }
  const category = pageToCategory(page);
  const query = KEENABLE_QUERIES[category] || KEENABLE_QUERIES.news;
  try {
    const res = await fetch(SERPER_NEWS_URL, { method: "POST",
      headers: { "X-API-KEY": key, "Content-Type": "application/json", "User-Agent": "kahwa-worker/1.0" },
      body: JSON.stringify({ q: query, hl: "ar", num: 5 }),
      signal: AbortSignal.timeout(10000) });
    if (res.status === 402 || res.status === 403) { log("search_serper_402", { page, status: res.status, reason: "allowance exhausted or key revoked, leg stopped" }); return []; }
    if (!res.ok) { log("search_serper_fail", { page, status: res.status }); return []; }
    const body = await res.json();
    const results = Array.isArray(body.news) ? body.news : [];
    log("search_serper_used", { page, query, count: results.length });
    return results
      .filter((r) => r && r.link && r.title)
      .slice(0, 5)
      .map((r) => ({ title: String(r.title), link: String(r.link), guid: String(r.link),
        description: String(r.snippet || ""), pubDate: parseSerperDate(r.date),
        sourceName: "Serper بحث" }));
  } catch (e) {
    log("search_serper_fail", { page, reason: String((e && e.message) || e).slice(0, 120) });
    return [];
  }
}

// ------------------------------------------------------------------
// you.com search fallback (2026-11-23, fourth leg after Serper).
// Failover order: RSS feeds -> Keenable -> Serper -> you.com, tried
// ONLY when feeds AND Keenable AND Serper yield no pick, through the
// SAME scorer/age/facts gates (see pickFreshItem below). Keyless:
// the public MCP endpoint https://api.you.com/mcp/free needs NO
// account, NO key, NO card (verified live 2026-11-23: initialize
// returns You.com v4.2.0; a live Arabic search returned 5 current
// results). It is a single stateless tools/call POST per slot — no
// initialize handshake needed (proven live: a bare tools/call POST
// with no session id returns results). Daily cap 50 (well under the
// announced 100/day) tracked in KAHWA_STATE via the shared budget
// counters; at the cap the leg returns [] and the slot stays empty,
// exactly as before this leg existed. A failure (timeout, non-200,
// bad SSE/JSON) returns [] and never fails the slot. At most one
// call per empty slot. NO new secret, NO new var (the endpoint URL
// and the cap are code constants — the worker is at the 64-var
// Free ceiling).
// MCP responses are SSE: `event: message` + `data: {...}` lines;
// the tools/call result arrives as content[0].text holding a JSON
// string with results.web[] / results.news[]. Dates come as
// page_age (ISO, precise to the second); undated items stay undated
// and are skipped by the gate, exactly like an undated feed item.
// ------------------------------------------------------------------
const YOUCOM_MCP_URL = "https://api.you.com/mcp/free";
const YOUCOM_DAILY_CAP = 50;
const YOUCOM_DAY_KEY = "kahwa:youcom-day:";
const YOUCOM_DAY_TTL_S = 48 * 3600;
function parseYoucomSSE(text) {
  if (!text) return null;
  const s = String(text).trim();
  if (!s) return null;
  // Non-SSE JSON response (defensive): accept a bare JSON object.
  if (s.startsWith("{")) {
    try { return JSON.parse(s); } catch { return null; }
  }
  // SSE: collect `data:` payloads per event; a data payload may span
  // several consecutive `data:` lines (joined with "\n" per SSE).
  const events = [];
  let dataLines = [];
  const flush = () => {
    if (dataLines.length === 0) return;
    try { events.push(JSON.parse(dataLines.join("\n"))); } catch { /* malformed event: skip */ }
    dataLines = [];
  };
  for (const line of s.split(/\r?\n/)) {
    if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
    else if (line === "") flush();
    // any other line (event:, id:, comments) is ignored
  }
  flush();
  // Skip progress notifications; take the tools/call result event.
  for (const ev of events) {
    if (ev && ev.result && Array.isArray(ev.result.content)) return ev.result;
  }
  return null;
}
function mapYoucomResults(result) {
  if (!result || !Array.isArray(result.content)) return [];
  let payload = null;
  for (const c of result.content) {
    if (c && c.type === "text" && typeof c.text === "string") {
      try { payload = JSON.parse(c.text); break; } catch { /* try the next part */ }
    }
  }
  if (!payload || typeof payload !== "object") return [];
  const res = payload.results || {};
  const web = Array.isArray(res.web) ? res.web : [];
  const news = Array.isArray(res.news) ? res.news : [];
  // 2026-11-26 (radical freshness fix, audit A H4): page_age on a
  // web[] result is a page-MODIFICATION date, not a publish date —
  // an evergreen page about yesterday's event would pass as fresh.
  // web[] items use `date` ONLY (no date → undated → skipped at
  // pick); news[] items keep `page_age || date`. Order unchanged.
  const all = [...web.map((r) => ({ ...r, _youcomKind: "web" })), ...news.map((r) => ({ ...r, _youcomKind: "news" }))];
  return all
    .filter((r) => r && r.url && r.title)
    .slice(0, 5)
    .map((r) => ({ title: String(r.title), link: String(r.url), guid: String(r.url),
      description: String(((r.contents && Array.isArray(r.contents.highlights) ? r.contents.highlights.join(" ") : "") || r.description || "")),
      pubDate: String(r._youcomKind === "web" ? (r.date || "") : (r.page_age || r.date || "")),
      sourceName: "You.com بحث" }));
}
async function searchYoucom(env, page) {
  const category = pageToCategory(page);