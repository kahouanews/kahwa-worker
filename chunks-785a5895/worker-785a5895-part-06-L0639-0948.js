// Patterns have no nested quantifiers (no catastrophic backtracking)
// and run over at most MAX_FEED_BYTES of input.
// ------------------------------------------------------------------

function tagContent(block, tag) {
  // <tag>...</tag>, tolerating attributes and CDATA.
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? cleanText(m[1]) : "";
}

// ------------------------------------------------------------------
// Feed image extraction — feeds the Voholabs photo path (PR #14).
// fetchFeed used to extract NO images, so picked.image was always
// undefined and the photo path never fired in slots. Each parsed
// item now carries `image` ONLY when a usable image was found;
// items without one have no `image` key at all, so text-only slots
// behave exactly as before (postPickedItem forwards
// picked.image || undefined).
//
// Priority, per item: (1) media:content / media:thumbnail with an
// image type, (2) <enclosure> with an image type (RSS) or an Atom
// <link rel="enclosure" type="image/...">, (3) the first <img> in
// the item's description/content HTML as fallback. A candidate is
// used only if it normalizes to an https URL (see below).
//
// Normalization: relative URLs resolve against the feed URL;
// data: URIs and non-https schemes are dropped. The photo path
// (callVoholabs) accepts https URLs of at most 2048 chars only —
// an http URL handed to it would fail closed there AND count as a
// leg failure toward the scheduler breaker, so it is dropped here
// and the next candidate (or text-only) wins instead.
// ------------------------------------------------------------------

const IMAGE_EXT_RE = /\.(?:jpe?g|png|gif|webp|avif|svg)(?:[?#]|$)/i;

function normalizeFeedImage(raw, feedUrl) {
  if (typeof raw !== "string") return "";
  const u = decodeEntities(raw.trim());
  if (!u || u.length > 2048) return "";
  if (/^data:/i.test(u)) return ""; // data: URIs are never a hosted image
  let abs;
  try {
    abs = new URL(u, feedUrl || undefined).href;
  } catch {
    return "";
  }
  if (!/^https:\/\/[^/\s]+/i.test(abs) || abs.length > 2048) return "";
  return abs;
}

// attr="..." inside one raw tag string, e.g. `<media:content ...>`.
// The attribute must be preceded by whitespace so `data-type` never
// matches a lookup for `type`.
function attrFromTag(tagText, attr) {
  const m = (tagText || "").match(new RegExp(`(?:^|\\s)${attr}\\s*=\\s*["']([^"']*)["']`, "i"));
  return m ? m[1] : "";
}

// BBC ichef / Guardian Guim serving rewrites (fix 2026-11-20,
// slot-quality): feeds carry small renditions; the same image is
// served bigger. Returns the rewritten URL + the width scale factor
// (so the recorded height can be scaled by the same factor).
function rewriteFeedImageUrl(url) {
  // BBC ichef: /ace/standard/240/ or /ace/ws/240/ -> /ace/<variant>/1024/.
  // Verified live: the ghost thumbnail at /standard/1024/ is a real
  // 1024x576 image (825,765 B).
  const ichef = url.match(/^(https:\/\/ichef\.bbci\.co\.uk\/ace\/[^/]+\/)(\d+)(\/.*)$/);
  if (ichef) {
    const before = parseInt(ichef[2], 10);
    if (before > 0 && before !== 1024) return { url: ichef[1] + "1024" + ichef[3], scale: 1024 / before };
    return { url, scale: 1 };
  }
  // Guardian Guim is deliberately NOT rewritten: the ?s= param is an
  // HMAC over the URL including width, and it expires within minutes
  // — changing width=700 to width=1000 (or dropping s) returns HTTP
  // 401 "invalid signature" (verified live 20 Nov: fresh 700 URL
  // serves 700x560, any rewritten width 401s). A rewritten Guim URL
  // would hand Voholabs a dead photo. Guardian's largest rendition
  // is 700 px, so a Guardian-sourced slot fails the 800 px photo
  // gate and is skipped (fail closed) — BBC / France24 / Ars serve
  // 1024+ and pass. The signature also expires fast: the worker
  // fetches the feed and posts within minutes, inside the window.
  return { url, scale: 1 };
}

// Effective image dimensions for a feed image. Width/height attributes
// win; otherwise the size rides in the URL itself: Guardian Guim crops
// (.../688_0_6880_5504/master/... — aspect from the crop, Guim tags
// carry width only, never height), France24 /w:1024/p:16x9/, BBC ichef
// /standard/240/ (width only — height stays unknown). Returns nulls
// when the size cannot be derived: no dimension metadata means the
// slot photo gate fails (fail closed).
function imageSizeFrom(url, wAttr, hAttr) {
  let w = parseInt(wAttr, 10) || null;
  let h = parseInt(hAttr, 10) || null;
  if (w && h) return { width: w, height: h };
  const crop = url.match(/\/(\d+)_(\d+)_(\d+)_(\d+)\/master\//);
  if (w && !h && crop) {
    const cw = parseInt(crop[3], 10), ch = parseInt(crop[4], 10);
    if (cw > 0 && ch > 0) h = Math.round((w * ch) / cw);
  }
  if (w && h) return { width: w, height: h };
  const f24 = url.match(/\/w:(\d+)\/p:(\d+)x(\d+)\//);
  if (f24) {
    const fw = parseInt(f24[1], 10), fa = parseInt(f24[2], 10), fb = parseInt(f24[3], 10);
    if (fw > 0 && fa > 0 && fb > 0) return { width: fw, height: Math.round((fw * fb) / fa) };
  }
  if (!w) {
    const ichef = url.match(/ichef\.bbci\.co\.uk\/ace\/[^/]+\/(\d+)\//);
    if (ichef) w = parseInt(ichef[1], 10) || null;
  }
  return { width: w || null, height: h || null };
}

function extractItemImage(block, feedUrl) {
  // Collect every usable image candidate, then return the WIDEST —
  // the old first-wins pick took Guardian's 140 px rendition and
  // BBC's 240 px thumbnail and published it full-size (the 2026-11-20
  // "blurry photo"). Returns {url, width, height} (width/height null
  // when underivable) or "" when the item carries no usable image.
  const cands = [];
  const push = (tagText, tagName, urlRaw) => {
    const raw = normalizeFeedImage(urlRaw, feedUrl);
    if (!raw) return;
    const type = attrFromTag(tagText, "type");
    const medium = attrFromTag(tagText, "medium");
    // (1) media:content, then media:thumbnail — an explicit image type
    // wins; with no type, an image extension (or medium="image") does.
    // A video media:content is skipped, never taken.
    const looksImage = type
      ? /^image\//i.test(type) || /^image$/i.test(medium)
      : /^image$/i.test(medium) || IMAGE_EXT_RE.test(raw) || tagName === "media:thumbnail";
    if (!looksImage) return;
    const rw = rewriteFeedImageUrl(raw);
    const size = imageSizeFrom(raw, attrFromTag(tagText, "width"), attrFromTag(tagText, "height"));
    let width = size.width, height = size.height;
    if (rw.scale !== 1 && width) {
      width = Math.round(width * rw.scale);
      if (height) height = Math.round(height * rw.scale);
    }
    cands.push({ url: rw.url, width: width || null, height: height || null });
  };
  for (const tag of ["media:content", "media:thumbnail"]) {
    for (const m of block.matchAll(new RegExp(`<${tag}\\b[^>]*>`, "gi"))) {
      push(m[0], tag, attrFromTag(m[0], "url"));
    }
  }
  // (2) RSS <enclosure> with an image type; an Atom <link
  // rel="enclosure" type="image/..."> carries the same meaning.
  for (const m of block.matchAll(/<enclosure\b[^>]*>/gi)) {
    if (/^image\//i.test(attrFromTag(m[0], "type"))) push(m[0], "enclosure", attrFromTag(m[0], "url"));
  }
  for (const m of block.matchAll(/<link\b[^>]*>/gi)) {
    if (attrFromTag(m[0], "rel") !== "enclosure") continue;
    if (!/^image\//i.test(attrFromTag(m[0], "type"))) continue;
    push(m[0], "link", attrFromTag(m[0], "href"));
  }
  // (3) First <img> in the item HTML (usually inside description /
  // content:encoded). Descriptions arrive CDATA-wrapped or
  // entity-escaped, so search the decoded block: a literal <img>
  // survives decoding unchanged, an escaped &lt;img&gt; becomes one.
  const decoded = decodeEntities(block);
  for (const m of decoded.matchAll(/<img\b[^>]*>/gi)) {
    push(m[0], "img", attrFromTag(m[0], "src") || attrFromTag(m[0], "data-src"));
  }
  if (cands.length === 0) return "";
  let best = cands[0];
  for (const c of cands) {
    if ((c.width || 0) > (best.width || 0)) best = c;
  }
  return best;
}

// Guardian option (e) — article-page photo upgrade (Momo's approval
// 2026-11-22 19:31 CET; quality bar: the ORIGINAL photo must be
// >= 800 px wide — 800 is sufficient, 1920 is nice-to-have only).
// The Guardian feed's largest rendition is 700 px (Guim ?s= HMAC —
// rewriting the width 401s, verified live 20 Nov), so a Guardian item
// can never pass the 800x450 slot gate from its feed photo alone.
// The article page itself serves its own og:image at 1200 px wide
// (verified live 22 Nov, Hull–Brighton match report: og:image
// width=1200, height=960) — the URL is used EXACTLY as served, never
// rewritten to a bigger width (no upscaling: the served rendition IS
// the original at that size). A candidate is accepted ONLY when its
// width is provably >= 800 and its height >= 450; anything smaller,
// or with underivable dimensions, fails — no small-photo fallback.
const GUARDIAN_ARTICLE_UPGRADE_MAX = 3;   // article fetches per slot, bounds latency
const GUARDIAN_ARTICLE_TIMEOUT_MS = 8000; // per article-page fetch
const GUARDIAN_ARTICLE_MAX_BYTES = 256 * 1024; // og:image lives in <head>; the cap only bounds the read

function isGuardianItem(it) {
  if (String(it.sourceName || "").includes("الغارديان")) return true;
  return String(it.image || "").includes("i.guim.co.uk");
}

// Effective dimensions for a Guim URL: width/height attributes win;
// otherwise the ?width= param in the URL declares the served width
// and the crop in the path derives the height (same derivation as
// imageSizeFrom). Returns {width, height} with nulls when underivable.
function guimSizeFromUrl(url, wAttr, hAttr) {
  let size = imageSizeFrom(url, wAttr, hAttr);
  if (!size.width) {
    const qw = String(url || "").match(/[?&]width=(\d+)/);
    if (qw) size = imageSizeFrom(url, qw[1], "");
  }
  return size;
}

// Parse a Guardian article page's HTML for its large photo. Prefers
// og:image (+ og:image:width/height when present); falls back to the
// largest <img> on the page. Returns {url, width, height} or null.
// The URL is returned exactly as served — never rewritten.
function guardianArticlePhotoFromHtml(html) {
  const text = String(html || "");
  // og:image first: the article's own hero photo at Guardian's size.
  const og = text.match(/<meta[^>]+property=["']og:image["'][^>]*content=["']([^"']+)["']/i)
    || text.match(/<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:image["']/i);
  const ogUrl = og ? decodeEntities(og[1]) : "";
  if (ogUrl) {
    const wM = text.match(/<meta[^>]+property=["']og:image:width["'][^>]*content=["'](\d+)["']/i)
      || text.match(/<meta[^>]+content=["'](\d+)["'][^>]*property=["']og:image:width["']/i);
    const hM = text.match(/<meta[^>]+property=["']og:image:height["'][^>]*content=["'](\d+)["']/i)
      || text.match(/<meta[^>]+content=["'](\d+)["'][^>]*property=["']og:image:height["']/i);
    const size = guimSizeFromUrl(ogUrl, wM ? wM[1] : "", hM ? hM[1] : "");
    if (size.width && size.width >= 800 && size.height && size.height >= 450) {
      return { url: ogUrl, width: size.width, height: size.height };
    }
    return null; // og:image present but too small / height unknown — fail, no fallback to the feed's small photo
  }
  // No og:image: largest <img> on the page, same gate.
  let best = null;
  for (const m of text.matchAll(/<img\b[^>]*>/gi)) {
    const src = attrFromTag(m[0], "src") || attrFromTag(m[0], "data-src");
    if (!src) continue;
    const size = guimSizeFromUrl(src, attrFromTag(m[0], "width"), attrFromTag(m[0], "height"));
    if (!size.width || !size.height) continue;
    if (size.width < 800 || size.height < 450) continue;
    if (!best || size.width > best.width) best = { url: src, width: size.width, height: size.height };
  }
  return best;
}

// Fetch a Guardian article page and return its large photo
// ({url, width, height}) or null. Best-effort: any failure means
// "no upgrade" — the caller leaves the item untouched. Reuses
// fetchCappedText (verified live 22 Nov: Guardian serves the article
// HTML 200 to the worker's own UA + Accept headers).
async function fetchGuardianArticlePhoto(articleUrl) {
  const html = await fetchCappedText(articleUrl, GUARDIAN_ARTICLE_MAX_BYTES, GUARDIAN_ARTICLE_TIMEOUT_MS);
  if (!html) return null;
  return guardianArticlePhotoFromHtml(html);
}

// Upgrade pass (Guardian option (e)): for Guardian items whose best
// feed photo is under the 800x450 gate, try the article page once —
// the article's own og:image is the original at 1200 px, so the item
// can pass the gate. On success the item's image/dimensions are
// replaced in place and `imageSource` records the provenance (the
// fetched width is logged, so the quality is verifiable); on failure
// the item is left untouched and the existing gates decide (a Guardian
// item with no >= 800 article photo still fails the gate — no
// small-photo fallback, no upscaling). At most
// GUARDIAN_ARTICLE_UPGRADE_MAX attempts per call, highest scorer
// first; each attempt is one bounded fetch.
async function upgradeGuardianPhotos(...lists) {
  const needy = [];
  for (const list of lists) {
    for (const it of list || []) {
      if (!isGuardianItem(it)) continue;
      if ((it.imageWidth || 0) >= 800 && (it.imageHeight || 0) >= 450) continue; // already passes the gate
      if (!it.link) continue;
      needy.push(it);
    }
  }
  needy.sort((a, b) => scoreSlotItem(b).score - scoreSlotItem(a).score);
  let attempts = 0;
  for (const it of needy) {
    if (attempts >= GUARDIAN_ARTICLE_UPGRADE_MAX) break;
    attempts++;
    let photo = null;
    try { photo = await fetchGuardianArticlePhoto(it.link); } catch { photo = null; }
    if (!photo) {
      log("guardian_photo_upgrade", { result: "no-article-photo", title: String(it.title || "").slice(0, 80) });
      continue;
    }
    it.image = photo.url;
    it.imageWidth = photo.width;
    it.imageHeight = photo.height;
    it.imageSource = "guardian-article";
    log("guardian_photo_upgrade", { result: "upgraded", width: photo.width, height: photo.height, imageSource: "guardian-article", title: String(it.title || "").slice(0, 80) });
  }
  return attempts;
}

function parseRssItems(xml, feedUrl, maxItems = MAX_ITEMS_PER_FEED) {
  const items = [];
  // RSS <item> blocks first, then Atom <entry> blocks.
  const blocks = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  if (blocks.length === 0) {
    for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)) blocks.push(m[1]);
  }
  for (const b of blocks.slice(0, maxItems)) {
    const title = tagContent(b, "title");
    if (!title) continue;
    // Atom links are <link href="..."/>; RSS links are <link>...</link>.
    let link = tagContent(b, "link");
    if (!link) {
      const lm = b.match(/<link[^>]*href=["']([^"']+)["']/i);
      if (lm) link = lm[1];
    }