// test-perfile-fix-wg34-f01.mjs — regression test for kahwa-worker wg34-F01.
// onThisDayRun's football filter missed "كأس العرب": the 2021 Arab Cup kick-off
// was the only football event on 30 Nov 2026 and OTD silently posted nothing.
// Run: node test-perfile-fix-wg34-f01.mjs (exit 0 = all pass; network fully stubbed)
import { onThisDayRun } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const makeEnv = () => {
  const kv = new Map();
  return {
    STATE: {
      get: async (k, type) => { const v = kv.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { kv.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    },
    _kv: kv,
  };
};

// Live-shaped wikitext for a 30 November page: the Arab Cup kick-off is the only
// football event (plain "-" separator, no tatweel / nowiki — those are wg34-F02).
const WIKITEXT = [
  "== أحداث ==",
  "* [[2021]] - انطلاق النسخة العاشرة من [[كأس العرب 2021|بطولة كأس العرب 2021]] في [[قطر]] بمشاركة 16 منتخباً عربياً.",
  "* [[1990]] - افتتاح [[متحف]] جديد في [[باريس]].",
  "== مواليد ==",
  "* [[1965]] - [[ألدايير]]، لاعب كرة قدم برازيلي.",
  "",
].join("\n");

const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("action=parse")) return { ok: true, json: async () => ({ parse: { wikitext: WIKITEXT } }) };
  if (u.includes("prop=pageviews")) {
    return { ok: true, json: async () => ({ query: { redirects: [], normalized: [], pages: [
      { title: "كأس العرب 2021", pageviews: { "2026-11-01": 100, "2026-11-02": 100, "2026-11-03": 100 } },
    ] } }) };
  }
  throw new Error("unexpected fetch: " + u);
};

try {
  const env = makeEnv();
  const out = await onThisDayRun(env, true); // dry: send2 pushes to out, nothing posts
  check("OTD posts one item (Arab Cup event passes the filter)", out.length === 1, JSON.stringify(out.map((o) => o.kind)));
  const msg = (out[0] || {}).message || "";
  check("caption names the Arab Cup kick-off", msg.includes("بطولة كأس العرب 2021"), msg.slice(0, 200));
  check("caption keeps the event text", msg.includes("بمشاركة 16 منتخباً عربياً"), msg.slice(0, 200));
} finally {
  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
