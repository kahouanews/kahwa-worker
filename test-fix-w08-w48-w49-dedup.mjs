// test-fix-w08-w48-w49-dedup.mjs — Round-3 w08 regression test for
// w48-F03 (dedupCandidatePool key never matches across legs: the raw
// guid||link||title key lets a cross-leg twin survive dedup) and
// w49-F03 (that twin then trips publish-stale in checkPublishFreshness
// because the pool holds the pick's ORIGINAL while `picked` is a spread
// copy, so the `c === picked` identity guard never fires).
// Run: node test-fix-w08-w48-w49-dedup.mjs
// Dynamic import: dedupCandidatePool / dedupKeyFor are NEW test-only
// exports added by the fix — a static import would fail to LOAD on
// pristine instead of failing the checks. On pristine the F03 checks
// below fail with "not exported", which is the correct baseline signal.
const mod = await import("./worker.js");
const { dedupCandidatePool, dedupKeyFor, checkPublishFreshness, checkDevelopingStoryFreshness } = mod;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
check("F03 dedupCandidatePool is exported", typeof dedupCandidatePool === "function", "typeof=" + typeof dedupCandidatePool);
check("F03 dedupKeyFor is exported", typeof dedupKeyFor === "function", "typeof=" + typeof dedupKeyFor);
// Safe wrappers: on pristine (no export) the pool is [] and keys are
// distinct, so every F03 check below FAILS instead of crashing the file.
const pool = (list) => (typeof dedupCandidatePool === "function" ? dedupCandidatePool(list) : []);
const keyOf = (it) => (typeof dedupKeyFor === "function" ? dedupKeyFor(it) : "missing:" + JSON.stringify(it));

const now = Date.now();
const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();

// ---------- w48-F03: normalised dedup key ----------
check("F03 same URL, different case/tracking params/slash dedups to 1",
  pool([
    { guid: "https://example.com/News/Story?utm_source=rss", title: "خبر عاجل" },
    { link: "https://EXAMPLE.com/news/story?fbclid=abc", title: "خبر عاجل" },
  ]).length === 1);
check("F03 www + scheme + trailing slash fold to the same key",
  keyOf({ link: "http://www.example.com/a/" }) === keyOf({ guid: "https://example.com/a" }));
check("F03 title-only twins (spacing/punctuation/diacritics) dedup to 1",
  pool([
    { title: "  خبر   عاجل! " },
    { title: "خبر عاجل" },
  ]).length === 1);
check("F03 distinct URLs stay distinct",
  pool([
    { link: "https://example.com/a", title: "خبر أول" },
    { link: "https://example.com/b", title: "خبر ثان" },
  ]).length === 2);
check("F03 non-tracking query params still distinguish articles",
  pool([
    { link: "https://example.com/a?page=2", title: "خبر" },
    { link: "https://example.com/a?page=3", title: "خبر" },
  ]).length === 2);
check("F03 blank items are dropped, first-seen order kept",
  (() => {
    const out = pool([{ title: "" }, { link: "https://example.com/a", title: "أول" }, { link: "https://example.com/b", title: "ثان" }]);
    return out.length === 2 && out[0].title === "أول" && out[1].title === "ثان";
  })());

// ---------- w49-F03: the pick's own twin must not trip publish-stale ----------
const PICK = {
  title: "مانشستر سيتي يفوز على ليفربول بثلاثية",
  description: "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في الدوري.",
  link: "https://example.com/city-liverpool?utm_source=feed",
  guid: "https://example.com/city-liverpool?utm_source=feed",
  pubDate: iso(30),
};
const TWIN_ORIGINAL = { ...PICK, link: "https://EXAMPLE.com/city-liverpool?fbclid=xyz", guid: "https://EXAMPLE.com/city-liverpool?fbclid=xyz", pubDate: iso(10) };
const pickedCopy = { ...PICK, hash: "abc", corroborated: false };
check("F03 twin of the pick does NOT trip publish-stale (same URL, later crawl time)",
  checkPublishFreshness(pickedCopy, false, now, [TWIN_ORIGINAL]).ok === true,
  "got=" + JSON.stringify(checkPublishFreshness(pickedCopy, false, now, [TWIN_ORIGINAL])));
check("F03 direct: checkDevelopingStoryFreshness skips the pick's own twin",
  checkDevelopingStoryFreshness(pickedCopy, [TWIN_ORIGINAL], now, 240).ok === true);
{
  // Control: a genuinely NEWER update on a DIFFERENT article still trips it.
  const other = {
    title: "مانشستر سيتي يفوز على ليفربول بثلاثية",
    description: "تغطية محدثة للمباراة نفسها من مصدر آخر.",
    link: "https://other.com/city-liverpool-live", guid: "https://other.com/city-liverpool-live",
    pubDate: iso(10),
  };
  const r = checkPublishFreshness(pickedCopy, false, now, [other]);
  check("control different-URL newer update still trips publish-stale",
    r.ok === false && r.reason === "publish-stale", "got=" + JSON.stringify(r));
}
{
  // Control: the pick itself still fails the age gate when stale.
  const stalePick = { ...pickedCopy, pubDate: iso(300) };
  const r = checkPublishFreshness(stalePick, false, now, [TWIN_ORIGINAL]);
  check("control stale pick (300 min) still publish-stale", r.ok === false && r.reason === "publish-stale", "got=" + JSON.stringify(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
