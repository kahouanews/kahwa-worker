// test-haya-supply-core-2026-12-11.mjs — Haya supply radical core.
// ROOT1+ROOT2 synthesis: GN entity+gaming pool40 date-sort, Arageek
// /tech filter replacing AIT, Raqami candidate, ArabHardware
// boilerplate strip, tech-scoped scorer completion (parity pin),
// T0 age 6h (tech only), global pool, corroboration incl. search,
// near-miss/per-feed observability, KV dry-run overwrite guard,
// entity search rotation, T1/T2 shadow-log only (never publishes).
import { pickFreshItem, scoreSlotItem, hasConcreteFact, parseRssItems, checkPublishFreshness, writeDryRunRecord } from "./worker.js";
import { readFileSync } from "node:fs";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const tech = (t, d = "") => scoreSlotItem({ title: t, description: d }, { tech: true }).score;
const base = (t, d = "") => scoreSlotItem({ title: t, description: d }).score;

// (a) feed config
check("a AIT removed", !src.includes("aitnews.com/feed"));
check("a Arageek present", src.includes("https://arageek.com/feed"));
check("a Raqami present", src.includes("https://raqamitv.com/feed/"));
check("a GN entities query", src.includes("OpenAI") && src.includes("news.google.com/rss/search"));
check("a GN gaming query present (encoded بلايستيشن)", src.includes("%D8%A8%D9%84%D8%A7%D9%8A%D8%B3%D8%AA%D9%8A%D8%B4%D9%86"));
check("a entity search rotation", src.includes("أخبار آبل وسامسونج وجوجل"));

// (b) scorer: tech completion + parity pin (News/Sports byte-identical)
check("b parity news fixture 30", base("إيران تقول إن محادثات الوساطة مستمرة") === 30, String(base("إيران تقول إن محادثات الوساطة مستمرة")));
check("b parity sports fixture 25", base("ريال مدريد يتعاقد مع مبابي") === 25);
check("b parity EN sports 60", base("Arsenal beat Chelsea 2-1") === 60);
check("b parity base هواوي تطلق still 20 without tech scope", base("هواوي تطلق هاتفا جديدا") === 20);
check("b tech هواوي تطلق >=25 (entity)", tech("هواوي تطلق هاتفا جديدا") >= 25, String(tech("هواوي تطلق هاتفا جديدا")));
check("b tech إطلاق noun fires", tech("إطلاق هاتف سامسونج الجديد") >= 25, String(tech("إطلاق هاتف سامسونج الجديد")));
check("b tech أبرمت fires (folded)", tech("أبرمت جوجل اتفاقا كبيرا") >= 20, String(tech("أبرمت جوجل اتفاقا كبيرا")));
check("b tech تتيح fires", tech("ميتا تتيح ميزة جديدة للمستخدمين") >= 25, String(tech("ميتا تتيح ميزة جديدة للمستخدمين")));
check("b tech استحواذ fires", tech("مايكروسوفت تستحوذ على شركة ناشئة") >= 20, String(tech("مايكروسوفت تستحوذ على شركة ناشئة")));
check("b tech promo penalty", tech("عروض NVIDIA لموسم الأعياد تشمل GeForce RTX 50") < 25, String(tech("عروض NVIDIA لموسم الأعياد تشمل GeForce RTX 50")));
check("b tech fact via new verb", hasConcreteFact({ title: "سامسونج تتيح التحديث للمستخدمين", description: "" }, { tech: true }));

// (c) parse: Arageek /tech filter, date-sort, boilerplate strip
{
  const item = (t, link, ageMin, desc = "وصف الخبر التقني") =>
    `<item><title>${t}</title><link>${link}</link><guid>${link}</guid><description>${desc}</description><pubDate>${new Date(Date.now() - ageMin * 60000).toUTCString()}</pubDate></item>`;
  const xml = `<rss><channel>${item("خبر فن", "https://arageek.com/fun/x", 5)}${item("خبر تقني قديم", "https://arageek.com/tech/old", 300)}${item("خبر تقني جديد", "https://arageek.com/tech/new", 10)}</channel></rss>`;
  const out = parseRssItems(xml, "https://arageek.com/feed", 20, { linkIncludes: "/tech/", dateSort: true });
  check("c /tech filter drops non-tech", out.length === 2 && out.every((i) => i.link.includes("/tech/")), JSON.stringify(out.map((i) => i.link)));
  check("c date-sort newest first", out[0]?.link.endsWith("/new"), JSON.stringify(out.map((i) => i.link)));
  const bp = parseRssItems(`<rss><channel>${item("عنوان", "https://arabhardware.net/x", 5, "The post عنوان appeared first on عرب هاردوير")}</channel></rss>`, "https://arabhardware.net/feed", 20, { stripBoilerplate: true });
  check("c boilerplate desc stripped", bp[0]?.description === "", JSON.stringify(bp[0]));
}

// (d) publish freshness: tech 359 ok / 361 stale, default 241 stale (parity)
{
  const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
  check("d tech 359 publishes", checkPublishFreshness({ pubDate: ago(359) }, false, Date.now(), [], { tech: true }).ok === true);
  check("d tech 361 stale", checkPublishFreshness({ pubDate: ago(361) }, false, Date.now(), [], { tech: true }).ok === false);
  check("d default 241 stale", checkPublishFreshness({ pubDate: ago(241) }, false, Date.now(), []).ok === false);
}

// (e) black-box pick: global pool, T0 6h, observability, shadow
function makeKV(seed = {}) {
  const store = new Map(Object.entries(seed));
  return { store,
    async get(key, type) { const v = store.has(key) ? store.get(key) : null; if (v === null) return null; return type === "json" ? JSON.parse(v) : v; },
    async put(key, value) { store.set(key, String(value)); },
    async delete(key) { store.delete(key); } };
}
const rss = (items) => `<?xml version="1.0"?><rss version="2.0"><channel>${items.map((it) =>
  `<item><title>${it.t}</title><link>${it.link || ("https://example.test/" + it.id)}</link><guid>g-${it.id}</guid><description>${it.d || "تفاصيل الخبر التقني الجديد للمستخدمين حول العالم اليوم."}</description><pubDate>${new Date(Date.now() - it.age * 60000).toUTCString()}</pubDate></item>`).join("")}</channel></rss>`;
const FEED_STALE = { id: "ah1", t: "هواوي تطلق هاتفا جديدا بكاميرا 200", age: 300 }; // T0 6h: pickable now
const GN_FRESH = { id: "gn1", t: "جوجل تطلق نموذج ذكاء اصطناعي جديدا برقم 3", age: 20 };
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("arabhardware.net")) return new Response(rss([FEED_STALE]), { status: 200 });
  if (u.includes("news.google.com")) return new Response(rss([GN_FRESH]), { status: 200 });
  if (u.includes("arageek.com")) return new Response(rss([{ id: "ar1", t: "خبر فن جديد", link: "https://arageek.com/fun/x", age: 5 }]), { status: 200 });
  if (u.includes("raqamitv.com")) return new Response("nope", { status: 403 });
  if (u.includes("tech-wd.com")) return new Response(rss([{ id: "tw1", t: "عالم التقنية خبر قديم عن الهواتف", age: 900 }]), { status: 200 });
  return new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } });
};
{
  const env = { KAHWA_STATE: makeKV(), TEXT_ONLY: "true" };
  const r = await pickFreshItem(env, "haya", "2026-12-11");
  check("e global pool picks fresher/higher GN over feed1", r.picked?.title === GN_FRESH.t, JSON.stringify(r.picked?.title));
  check("e pickStats feeds carry status/bytes", r.pickStats.feeds.every((f) => "status" in f && "bytes" in f), JSON.stringify(r.pickStats.feeds));
  const raq = r.pickStats.feeds.find((f) => (f.name || "").includes("رقمي"));
  check("e feed failure distinct (403, 0 items)", raq?.status === 403 && raq?.items === 0, JSON.stringify(raq));
  check("e near_miss present", !!r.pickStats.near_miss && "max_score_fresh" in r.pickStats.near_miss, JSON.stringify(r.pickStats.near_miss));
}
// T0: only a 300-min item anywhere -> picked (was age-rejected at 240)
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("arabhardware.net")) return new Response(rss([FEED_STALE]), { status: 200 });
  return new Response(rss([]), { status: 200 });
};
{
  const env = { KAHWA_STATE: makeKV(), TEXT_ONLY: "true" };
  const r = await pickFreshItem(env, "haya", "2026-12-11");
  check("e T0 300-min tech item picked", !!r.picked, JSON.stringify(r.pickStats));
}
// Shadow: only a 12h strong launch -> NO pick, would_pick_t1 logged
const T1 = { id: "t1", t: "سامسونج تطلق هاتف Galaxy الجديد بكاميرا 200 ميجابكسل رسميا", age: 720 };
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("arabhardware.net")) return new Response(rss([T1]), { status: 200 });
  return new Response(rss([]), { status: 200 });
};
{
  const env = { KAHWA_STATE: makeKV(), TEXT_ONLY: "true" };
  const r = await pickFreshItem(env, "haya", "2026-12-11");
  check("e shadow T1 never publishes", !r.picked, JSON.stringify(r.picked));
  check("e shadow would_pick_t1 true", r.pickStats.near_miss?.would_pick_t1 === true, JSON.stringify(r.pickStats.near_miss));
  check("e best_age_rejected recorded", (r.pickStats.near_miss?.best_age_rejected?.age_min || 0) >= 700, JSON.stringify(r.pickStats.near_miss));
}
// Search corroboration: feed story too old for T0? No — feed twin fresh but
// banned-desc; search twin clean earns corroboration from feed pool.
const TWIN_T = "جوجل تطلق نموذج ذكاء اصطناعي جديدا للمستخدمين";
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes("arabhardware.net")) return new Response(rss([{ id: "tw", t: TWIN_T, d: "خبر من الإمارات عن النموذج الجديد", age: 30 }]), { status: 200 });
  if (u.includes("api.keenable.ai")) return new Response(JSON.stringify({ results: [{ title: TWIN_T, url: "https://example.test/search-twin", snippet: "تفاصيل النموذج الجديد للمستخدمين", published_at: new Date(Date.now() - 25 * 60000).toISOString() }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  return new Response(rss([]), { status: 200 });
};
{
  const env = { KAHWA_STATE: makeKV(), TEXT_ONLY: "true", KEENABLE_API_KEY: "test" };
  const r = await pickFreshItem(env, "haya", "2026-12-11");
  check("e search pick corroborated by feed pool", r.picked?.corroborated === true, JSON.stringify(r.picked));
}

// (f) KV dry-run overwrite guard
{
  const kv = makeKV({ "slot:haya:2026-12-11:3": JSON.stringify({ status: "empty", pick_stats: { feeds: [] } }) });
  const env = { KAHWA_STATE: kv };
  const wrote = await writeDryRunRecord(env, "slot:haya:2026-12-11:3", { status: "dry-run-done" });
  check("f dry-run does not overwrite empty record", wrote === false && JSON.parse(kv.store.get("slot:haya:2026-12-11:3")).status === "empty");
  const wrote2 = await writeDryRunRecord(env, "slot:haya:2026-12-11:4", { status: "dry-run-done" });
  check("f dry-run writes fresh key", wrote2 === true && JSON.parse(kv.store.get("slot:haya:2026-12-11:4")).status === "dry-run-done");
}

// (g) zero-empty expansion: EN rescue, T1/T2 publish, digest/evergreen
const EN_STORY = { id: "en1", t: "Google launches new AI model with 3 billion parameters", d: "Google said the model rolls out to users this week.", age: 30 };
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("bbci.co.uk")) return new Response(rss([EN_STORY]), { status: 200 });
  return new Response(rss([]), { status: 200 });
};
{
  const env = { KAHWA_STATE: makeKV(), TEXT_ONLY: "true" };
  const r = await pickFreshItem(env, "haya", "2026-12-11");
  check("g EN rescue picks when Arabic empty", !!r.picked && r.picked.enRescue === true, JSON.stringify(r.picked));
  check("g EN pickStats tier", r.pickStats.tier_used === "en-rescue", JSON.stringify(r.pickStats.tier_used));
}
// EN topic filter: deals/how-to never rescue
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("bbci.co.uk")) return new Response(rss([{ id: "d1", t: "Best deals: how to save on Google Pixel phones", d: "Gift guide with prices and discounts.", age: 20 }]), { status: 200 });
  return new Response(rss([]), { status: 200 });
};
{
  const env = { KAHWA_STATE: makeKV(), TEXT_ONLY: "true" };
  const r = await pickFreshItem(env, "haya", "2026-12-11");
  check("g EN deals/how-to filtered", !r.picked || r.picked.enRescue !== true, JSON.stringify(r.picked));
}
// T1 publishes (12h strong launch, EN empty)
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("arabhardware.net")) return new Response(rss([T1]), { status: 200 });
  return new Response(rss([]), { status: 200 });
};
{
  const env = { KAHWA_STATE: makeKV(), TEXT_ONLY: "true" };
  const r = await pickFreshItem(env, "haya", "2026-12-11");
  check("g T1 old news NEVER publishes (Momo 18:08)", !r.picked, JSON.stringify(r.picked));
}
// Digest: 3 minor fresh items, none passes alone
const MINOR = [1,2,3].map((i) => ({ id: "m"+i, t: `خدمة تقنية جديدة للمستخدمين ${["ألفا","بيتا","غاما"][i-1]}`, d: "تفاصيل الخدمة الجديدة للمستخدمين حول العالم.", age: 60 }));
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("arabhardware.net")) return new Response(rss(MINOR), { status: 200 });
  return new Response(rss([]), { status: 200 });
};
{
  const env = { KAHWA_STATE: makeKV(), TEXT_ONLY: "true" };
  const r = await pickFreshItem(env, "haya", "2026-12-11");
  check("g digest backfill fills slot", !!r.picked && r.picked.digest === true, JSON.stringify(r.picked));
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
