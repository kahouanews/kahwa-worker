// test-round9-rv018-twin-title-2026-12-03.mjs — Round 9 RV-018 (P0, LIVE).
// checkDevelopingStoryFreshness skipped the pick's own cross-leg twin
// only when the dedup key was a `u:` URL key. A pick with no usable
// guid/link gets a `t:` title key from dedupKeyFor, so its twin (same
// title, later crawl time) was NOT skipped and tripped
// "publish-stale:newer-update" — the pick blocked by its own twin.
// The fix drops the `startsWith("u:")` gate: any equal dedup key
// (URL or title) skips the twin. A dedup false-positive here only
// drops a candidate from the freshness re-check, never a publish —
// the same reasoning as the URL case, and consistent with
// dedupCandidatePool, which already dedups title-only twins.
// Run: node test-round9-rv018-twin-title-2026-12-03.mjs
const mod = await import("./worker.js");
const { checkDevelopingStoryFreshness, checkPublishFreshness, dedupKeyFor } = mod;

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const now = Date.now();
const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();

// Title-only pick (no guid/link) -> dedupKeyFor is a `t:` key.
const PICK = {
  title: "مانشستر سيتي يفوز على ليفربول بثلاثية",
  description: "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في الدوري.",
  pubDate: iso(30),
};
check("RV-018 title-only pick gets a t: dedup key",
  dedupKeyFor(PICK).startsWith("t:"), "key=" + dedupKeyFor(PICK));

// The pick's own twin: same title (normalised: spacing/punctuation
// differ), later crawl time, no URL on either side.
const TWIN = {
  title: "  مانشستر سيتي يفوز على ليفربول بثلاثية! ",
  description: "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد في الدوري.",
  pubDate: iso(10),
};
check("RV-018 title-only twin shares the pick's dedup key",
  dedupKeyFor(TWIN) === dedupKeyFor(PICK));
check("RV-018 title-only twin does NOT trip publish-stale:newer-update",
  checkDevelopingStoryFreshness({ ...PICK }, [TWIN], now, 240).ok === true,
  "got=" + JSON.stringify(checkDevelopingStoryFreshness({ ...PICK }, [TWIN], now, 240)));
check("RV-018 title-only twin does NOT trip publish-stale via checkPublishFreshness",
  checkPublishFreshness({ ...PICK }, false, now, [TWIN]).ok === true,
  "got=" + JSON.stringify(checkPublishFreshness({ ...PICK }, false, now, [TWIN])));

{
  // Control: a genuinely NEWER update on the same story but a
  // DIFFERENT title still trips it (not a twin — different dedup key).
  const upd = {
    title: "مانشستر سيتي يفوز على ليفربول بثلاثية بعد الاستئناف",
    description: "تغطية محدثة للمباراة نفسها من مصدر آخر.",
    pubDate: iso(10),
  };
  const r = checkDevelopingStoryFreshness({ ...PICK }, [upd], now, 240);
  check("control different-title newer update still trips publish-stale:newer-update",
    r.ok === false && (r.bad || []).includes("publish-stale:newer-update"), "got=" + JSON.stringify(r));
}
{
  // Control: same title, but the candidate HAS a URL (so its key is
  // `u:`, not the pick's `t:`) — not a twin, still trips. This pins
  // the fix to equal-key twins only.
  const updUrl = {
    title: PICK.title,
    description: "تغطية محدثة للمباراة نفسها من مصدر آخر.",
    link: "https://other.com/city-liverpool-live",
    guid: "https://other.com/city-liverpool-live",
    pubDate: iso(10),
  };
  const r = checkDevelopingStoryFreshness({ ...PICK }, [updUrl], now, 240);
  check("control same-title different-URL newer update still trips (keys differ)",
    r.ok === false && (r.bad || []).includes("publish-stale:newer-update"), "got=" + JSON.stringify(r));
}
{
  // Control: the URL-twin behaviour from w49-F03 is unchanged.
  const pickUrl = { ...PICK, link: "https://example.com/city-liverpool?utm_source=feed", guid: "https://example.com/city-liverpool?utm_source=feed" };
  const twinUrl = { ...pickUrl, link: "https://EXAMPLE.com/city-liverpool?fbclid=xyz", guid: "https://EXAMPLE.com/city-liverpool?fbclid=xyz", pubDate: iso(10) };
  check("control URL twin still skipped (w49-F03 behaviour unchanged)",
    checkDevelopingStoryFreshness({ ...pickUrl }, [twinUrl], now, 240).ok === true);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
