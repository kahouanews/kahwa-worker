// test-haya-supply-widening-2026-12-11.mjs — Haya supply widening.
// Root (live 11 Dec 2026): AIT freshest item 25h+ old, GN tech query
// had no freshness operator, pools truncated to 5/feed before gates,
// corroboration never matched fallback-vs-fallback, and the tech
// scorer missed feminine/past launch verbs (تطرح scored 10 live).
// Fix: GN when:6h + wider terms, third feed (عالم التقنية), tech
// pool 20/feed, fallback corroboration, verb-form completion,
// search rescue legs 10/call, /slot-state exposes pick_stats.
// No gate/threshold/publishing change. Run: node <this file>
import { pickFreshItem, scoreSlotItem, hasConcreteFact, mapYoucomResults } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");

// (a) feed config: GN freshness + third feed
check("a GN tech query carries when:6h", /news\.google\.com\/rss\/search\?q=when%3A6h/.test(src));
check("a third tech feed عالم التقنية present", src.includes("https://www.tech-wd.com/wd/feed/"));

// (b) scorer verb forms: feminine/past launch = same signal as masculine
const s = (t, d = "") => scoreSlotItem({ title: t, description: d }).score;
check("b تطرح scores like يطرح", s("سامسونج تطرح هاتف Galaxy بكاميرا 200 ميجابكسل") >= 25,
  String(s("سامسونج تطرح هاتف Galaxy بكاميرا 200 ميجابكسل")));
check("b أطلقت past tense fires tech-launch", s("أطلقت آبل تحديثا جديدا برقم 26") >= 25,
  String(s("أطلقت آبل تحديثا جديدا برقم 26")));
check("b launched past tense fires", s("Apple launched iPhone 18 today") >= 20,
  String(s("Apple launched iPhone 18 today")));
check("b تعطل is an event noun + fact", hasConcreteFact({ title: "تعطل ChatGPT عن آلاف المستخدمين", description: "" }));

// (c) youcom map cap doubled, reserved news share kept
{
  const mk = (kind, n) => Array.from({ length: n }, (_, i) => ({ url: `https://x.test/${kind}${i}`, title: `${kind} ${i}`, date: "2026-12-11T10:00:00Z", page_age: "2026-12-11T10:00:00Z" }));
  const out = mapYoucomResults({ content: [{ type: "text", text: JSON.stringify({ results: { web: mk("w", 9), news: mk("n", 9) } }) }] });
  check("c youcom map caps at 10", out.length === 10, String(out.length));
  check("c youcom news reserved share present", out.some((it) => it.link.includes("/n")), JSON.stringify(out.map((i) => i.link)));
}

// (d) deep pool + fallback corroboration, black-box through pickFreshItem
function makeKV() {
  const store = new Map();
  return { store,
    async get(key, type) { const v = store.has(key) ? store.get(key) : null; if (v === null) return null; return type === "json" ? JSON.parse(v) : v; },
    async put(key, value) { store.set(key, String(value)); },
    async delete(key) { store.delete(key); } };
}
const rss = (items, ageMin) => `<?xml version="1.0"?><rss version="2.0"><channel>${items.map((it) =>
  `<item><title>${it.t}</title><link>https://example.test/${it.id}</link><guid>g-${it.id}</guid><description>${it.d}</description><pubDate>${new Date(Date.now() - ageMin * 60000).toUTCString()}</pubDate></item>`).join("")}</channel></rss>`;
// Feed 1 stale (the AIT shape). GN: 7 banned fillers then the story at
// position 8 (invisible to a 5-deep pool). tech-wd: same story, so
// fallback-vs-fallback corroboration must mark it.
const STORY = { id: "s1", t: "جوجل تطلق نموذج ذكاء اصطناعي جديدا",
  d: "أعلنت جوجل إطلاق نموذجها الجديد للمستخدمين حول العالم." };
const filler = (i) => ({ id: "f" + i, t: `خبر من الإمارات رقم ${i} عن التقنية`, d: "تفاصيل الخبر التقني الجديد اليوم." });
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("arabhardware.net")) return new Response(rss([STORY], 30 * 60), { status: 200 });
  if (u.includes("aitnews.com")) return new Response(rss([STORY], 30 * 60), { status: 200 });
  if (u.includes("news.google.com")) return new Response(rss([...Array.from({ length: 7 }, (_, i) => filler(i)), STORY], 20), { status: 200 });
  if (u.includes("tech-wd.com")) return new Response(rss([{ ...STORY, id: "s2" }], 25), { status: 200 });
  return new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } });
};
{
  const env = { KAHWA_STATE: makeKV(), TEXT_ONLY: "true" };
  const r = await pickFreshItem(env, "haya", "2026-12-11");
  check("d deep-pool fallback item picked (position 8)", !!r.picked, JSON.stringify(r.pickStats));
  check("d pick_stats lists 6 tech feeds (supply core)", r.pickStats.feeds.length === 6, JSON.stringify(r.pickStats.feeds));
  check("d GN pool parsed deeper than 5", (r.pickStats.feeds[1]?.items || 0) > 5, JSON.stringify(r.pickStats.feeds));
  check("d fallback-vs-fallback corroboration", r.picked?.corroborated === true, JSON.stringify(r.picked));
}

// (f) widening-2: Arab Hardware feed1, AIT last, scorer vocab, keenable20
check("f arabhardware before arageek, AIT gone (supply core)", src.indexOf("arabhardware.net") < src.indexOf("arageek.com") && !src.includes("aitnews.com/feed"));
check("f keenable max_results 20 + rotation", src.includes("max_results: 20") && src.includes("KEENABLE_TECH_ROTATION"));
check("f تكشف scores", s("جوجل تكشف عن نموذج جديد") >= 20, String(s("جوجل تكشف عن نموذج جديد")));
check("f تحذر scores", s("مايكروسوفت تحذر من ثغرة خطيرة") >= 20, String(s("مايكروسوفت تحذر من ثغرة خطيرة")));

// (e) /slot-state exposes pick fields (source pin; handler is not exported)
check("e slot-state returns pick_reason/pick_stats/empty_streak",
  src.includes("pick_reason: state.pick_reason || null") && src.includes("pick_stats: state.pick_stats || null"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
