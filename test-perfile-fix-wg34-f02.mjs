// test-perfile-fix-wg34-f02.mjs — regression test for kahwa-worker wg34-F02.
// wclean / the OTD year-strip leaked a leading tatweel separator (ـ) and a literal
// <nowiki/> tag into caption text. Uses a كأس العالم line so the test is
// independent of the wg34-F01 filter fix (كأس العالم already passed the old filter).
// Run: node test-perfile-fix-wg34-f02.mjs (exit 0 = all pass; network fully stubbed)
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

// Live-shaped line (cf. 30 Nov page line 4): tatweel ـ separator + <nowiki/> tag.
const WIKITEXT = [
  "== أحداث ==",
  "* [[2022]] ـ انطلاق [[كأس العالم 2022]] في [[قطر]]<nowiki/> بمشاركة 32 منتخباً.",
  "* [[1990]] - افتتاح [[متحف]] جديد في [[باريس]].",
  "",
].join("\n");

const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("action=parse")) return { ok: true, json: async () => ({ parse: { wikitext: WIKITEXT } }) };
  if (u.includes("prop=pageviews")) {
    return { ok: true, json: async () => ({ query: { redirects: [], normalized: [], pages: [
      { title: "كأس العالم 2022", pageviews: { "2026-11-01": 100, "2026-11-02": 100, "2026-11-03": 100 } },
    ] } }) };
  }
  throw new Error("unexpected fetch: " + u);
};

try {
  const env = makeEnv();
  const out = await onThisDayRun(env, true); // dry: send2 pushes to out, nothing posts
  check("OTD posts one item", out.length === 1, JSON.stringify(out.map((o) => o.kind)));
  const msg = (out[0] || {}).message || "";
  check("caption has the cleaned event text", msg.includes("انطلاق كأس العالم 2022 في قطر بمشاركة 32 منتخباً."), msg.slice(0, 300));
  check("no leading tatweel leaks into the text", !msg.includes("\n\nـ ") && !msg.includes("ـ انطلاق"), msg.slice(0, 300));
  check("no literal <nowiki/> leaks into the text", !msg.includes("<nowiki"), msg.slice(0, 300));
} finally {
  globalThis.fetch = realFetch;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
