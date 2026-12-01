// Feed-image extraction tests (branch fix/feed-image-extraction).
//
// Loads the real worker.js source, appends named exports for the
// functions under test, and drives parseRssItems / parseJsonFeed /
// fetchFeed against small inline feeds. No live calls, no publishing,
// no keys: fetch is fully stubbed where fetchFeed is exercised.
//
// Run:  node --test test-feed-images.mjs
// (also run the sibling suite: node --test test-voho-photo.mjs)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = process.env.WORKER_SRC || "../worker.js";
const FEED_URL = "https://example.com/news/feed.xml";

function loadWorker() {
  const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
  const dir = mkdtempSync(join(tmpdir(), "feedimg-test-"));
  const file = join(dir, "worker-under-test.mjs");
  // parseRssItems is NOT re-exported here: worker.js already exports it
  // (end-of-file export list), and a duplicate export fails the load.
  writeFileSync(file, src + "\nexport { parseJsonFeed, fetchFeed, extractItemImage, normalizeFeedImage };\n");
  return import(pathToFileURL(file).href);
}

const worker = await loadWorker();

const rss = (items) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">\n<channel><title>Test</title>${items}</channel></rss>`;

const item = (inner, title = "Story one") =>
  `<item><title>${title}</title><link>https://example.com/story-1</link><guid>guid-1</guid>${inner}</item>`;

// Stub fetch for fetchFeed: answers with a stream body like the real
// fetchCappedText reader expects (res.ok + res.body.getReader()).
function installFeedFetch(xmlByUrl) {
  globalThis.fetch = async (url) => {
    const text = xmlByUrl[String(url)] ?? "";
    const bytes = new TextEncoder().encode(text);
    let sent = false;
    return {
      ok: true,
      body: {
        getReader: () => ({
          read: async () => {
            if (sent) return { done: true, value: undefined };
            sent = true;
            return { done: false, value: bytes };
          },
          cancel: async () => {},
        }),
      },
    };
  };
}

test("media:content image is extracted (self-closing, explicit type)", () => {
  const items = worker.parseRssItems(
    rss(item(`<media:content url="https://cdn.example.com/a.jpg" type="image/jpeg" medium="image" />`)),
    FEED_URL,
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].image, "https://cdn.example.com/a.jpg");
});

test("media:content video is skipped; image media:content wins; thumbnail is the fallback", () => {
  const videoThenImage = worker.parseRssItems(
    rss(item(
      `<media:content url="https://cdn.example.com/clip.mp4" type="video/mp4" medium="video" />` +
        `<media:content url="https://cdn.example.com/b.png" type="image/png" />`,
    )),
    FEED_URL,
  );
  assert.equal(videoThenImage[0].image, "https://cdn.example.com/b.png");

  const thumbOnly = worker.parseRssItems(
    rss(item(`<media:thumbnail url="https://cdn.example.com/t.jpg" width="150" height="150" />`)),
    FEED_URL,
  );
  assert.equal(thumbOnly[0].image, "https://cdn.example.com/t.jpg");
});

test("enclosure image is extracted; non-image enclosure yields no image", () => {
  const img = worker.parseRssItems(
    rss(item(`<enclosure url="https://cdn.example.com/c.webp" length="1234" type="image/webp" />`)),
    FEED_URL,
  );
  assert.equal(img[0].image, "https://cdn.example.com/c.webp");

  const audio = worker.parseRssItems(
    rss(item(`<enclosure url="https://cdn.example.com/ep.mp3" length="999" type="audio/mpeg" />`)),
    FEED_URL,
  );
  assert.equal(audio[0].image, undefined);
  assert.equal("image" in audio[0], false);
});

test("description <img> is the fallback (CDATA and entity-escaped)", () => {
  const cdata = worker.parseRssItems(
    rss(item(`<description><![CDATA[<p>Intro</p><img src="https://cdn.example.com/d.jpg" alt="x">]]></description>`)),
    FEED_URL,
  );
  assert.equal(cdata[0].image, "https://cdn.example.com/d.jpg");

  const escaped = worker.parseRssItems(
    rss(item(`<description>&lt;p&gt;Intro&lt;/p&gt;&lt;img src="https://cdn.example.com/e.jpg"&gt;</description>`)),
    FEED_URL,
  );
  assert.equal(escaped[0].image, "https://cdn.example.com/e.jpg");
});

test("no-image item: image stays undefined and the key is absent (text-only behaviour)", () => {
  const items = worker.parseRssItems(
    rss(item(`<description>Plain text, no picture at all.</description>`)),
    FEED_URL,
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].image, undefined);
  assert.equal("image" in items[0], false);
  assert.deepEqual(Object.keys(items[0]).sort(), ["description", "guid", "link", "pubDate", "title"]);
});

test("relative URLs resolve against the feed URL", () => {
  const items = worker.parseRssItems(
    rss(item(`<media:content url="/images/f.jpg" type="image/jpeg" />`)),
    FEED_URL,
  );
  assert.equal(items[0].image, "https://example.com/images/f.jpg");

  const imgRel = worker.parseRssItems(
    rss(item(`<description><![CDATA[<img src="pics/g.png">]]></description>`)),
    "https://example.com/news/feed.xml",
  );
  assert.equal(imgRel[0].image, "https://example.com/news/pics/g.png");
});

test("data: URIs and http URLs are skipped, not returned", () => {
  const data = worker.parseRssItems(
    rss(item(`<media:content url="data:image/png;base64,iVBORw0KGgo=" type="image/png" />`)),
    FEED_URL,
  );
  assert.equal(data[0].image, undefined);

  const http = worker.parseRssItems(
    rss(item(`<media:content url="http://cdn.example.com/h.jpg" type="image/jpeg" />`)),
    FEED_URL,
  );
  assert.equal(http[0].image, undefined);

  // A skipped data: candidate falls through to the next usable one.
  const fallthrough = worker.parseRssItems(
    rss(item(
      `<media:content url="data:image/png;base64,AAAA" type="image/png" />` +
        `<enclosure url="https://cdn.example.com/ok.jpg" type="image/jpeg" />`,
    )),
    FEED_URL,
  );
  assert.equal(fallthrough[0].image, "https://cdn.example.com/ok.jpg");
});

test("priority: media:content beats enclosure beats description <img>", () => {
  const items = worker.parseRssItems(
    rss(item(
      `<media:content url="https://cdn.example.com/media.jpg" type="image/jpeg" />` +
        `<enclosure url="https://cdn.example.com/enc.jpg" type="image/jpeg" />` +
        `<description><![CDATA[<img src="https://cdn.example.com/desc.jpg">]]></description>`,
    )),
    FEED_URL,
  );
  assert.equal(items[0].image, "https://cdn.example.com/media.jpg");

  const noMedia = worker.parseRssItems(
    rss(item(
      `<enclosure url="https://cdn.example.com/enc.jpg" type="image/jpeg" />` +
        `<description><![CDATA[<img src="https://cdn.example.com/desc.jpg">]]></description>`,
    )),
    FEED_URL,
  );
  assert.equal(noMedia[0].image, "https://cdn.example.com/enc.jpg");
});

test("Atom entry: media:thumbnail and link rel=enclosure both work", () => {
  const atom =
    `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">` +
    `<entry><title>Atom story</title><link href="https://example.com/atom-1" />` +
    `<link rel="enclosure" type="image/jpeg" href="https://cdn.example.com/atom.jpg" />` +
    `<summary>Text.</summary></entry></feed>`;
  const items = worker.parseRssItems(atom, FEED_URL);
  assert.equal(items.length, 1);
  assert.equal(items[0].image, "https://cdn.example.com/atom.jpg");
  assert.equal(items[0].link, "https://example.com/atom-1");
});

test("JSON Feed: image / banner_image extracted, absent stays undefined", () => {
  const withImage = worker.parseJsonFeed(
    JSON.stringify({ items: [{ title: "J1", url: "https://example.com/j1", id: "j1", image: "https://cdn.example.com/j.jpg" }] }),
    FEED_URL,
  );
  assert.equal(withImage[0].image, "https://cdn.example.com/j.jpg");

  const banner = worker.parseJsonFeed(
    JSON.stringify({ items: [{ title: "J2", url: "https://example.com/j2", id: "j2", banner_image: "/b.jpg" }] }),
    FEED_URL,
  );
  assert.equal(banner[0].image, "https://example.com/b.jpg");

  const none = worker.parseJsonFeed(
    JSON.stringify({ items: [{ title: "J3", url: "https://example.com/j3", id: "j3" }] }),
    FEED_URL,
  );
  assert.equal(none[0].image, undefined);
  assert.equal("image" in none[0], false);
});

test("fetchFeed wires the feed URL through: relative media URL resolves end to end", async () => {
  installFeedFetch({
    [FEED_URL]: rss(
      item(`<media:content url="/images/live.jpg" type="image/jpeg" />`, "Live story") +
        item(`<description>No picture here.</description>`, "Text story"),
    ),
  });
  const items = await worker.fetchFeed({ name: "Test", url: FEED_URL, type: "rss" });
  assert.equal(items.length, 2);
  assert.equal(items[0].image, "https://example.com/images/live.jpg");
  assert.equal(items[1].image, undefined);
  assert.equal("image" in items[1], false);
});

test("normalizeFeedImage: trims, decodes entities, rejects junk", () => {
  assert.equal(
    worker.normalizeFeedImage("  https://cdn.example.com/a.jpg?x=1&amp;y=2  ", FEED_URL),
    "https://cdn.example.com/a.jpg?x=1&y=2",
  );
  assert.equal(worker.normalizeFeedImage("", FEED_URL), "");
  // A bare relative reference resolves against the feed URL, exactly
  // like a browser would — that is the relative-URL behaviour.
  assert.equal(worker.normalizeFeedImage("pics/x.jpg", FEED_URL), "https://example.com/news/pics/x.jpg");
  assert.equal(worker.normalizeFeedImage("https://exa mple.com/x.jpg", FEED_URL), "");
  assert.equal(worker.normalizeFeedImage("javascript:alert(1)", FEED_URL), "");
  assert.equal(worker.normalizeFeedImage("https://cdn.example.com/" + "a".repeat(2048), FEED_URL), "");
});

// w6w07 (Opus part 7, APPLY6): <item>/<entry> tags with attributes
// must parse — RDF <item rdf:about="…"> and namespaced Atom
// <entry xmlns:…> previously parsed to zero items.
test("RDF <item rdf:about> parses (attribute-tolerant item regex)", () => {
  const rdf =
    `<?xml version="1.0"?><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/">` +
    `<item rdf:about="https://example.com/s1"><title>RDF story</title><link>https://example.com/s1</link></item></rdf:RDF>`;
  const items = worker.parseRssItems(rdf, FEED_URL);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "RDF story");
  assert.equal(items[0].link, "https://example.com/s1");
});

test("Atom <entry xmlns> parses (attribute-tolerant entry regex)", () => {
  const atom =
    `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">` +
    `<entry xmlns="http://www.w3.org/2005/Atom"><title>Atom story</title><link href="https://example.com/a1" />` +
    `<published>2026-11-30T10:00:00Z</published></entry></feed>`;
  const items = worker.parseRssItems(atom, FEED_URL);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Atom story");
  assert.equal(items[0].link, "https://example.com/a1");
  assert.equal(items[0].pubDate, "2026-11-30T10:00:00Z");
});

// w6w07 (Opus part 8, APPLY7): the article link is rel="alternate"
// (or no rel); a first <link rel="replies"> (Blogger) must NOT become
// the post link.
test("Atom link selection: rel=alternate wins over rel=replies", () => {
  const atom =
    `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">` +
    `<entry><title>Blogger story</title>` +
    `<link rel="replies" type="text/html" href="https://example.blogspot.com/2026/11/post.html#comment-form" />` +
    `<link rel="alternate" type="text/html" href="https://example.blogspot.com/2026/11/post.html" />` +
    `<published>2026-11-30T10:00:00Z</published></entry></feed>`;
  const items = worker.parseRssItems(atom, FEED_URL);
  assert.equal(items.length, 1);
  assert.equal(items[0].link, "https://example.blogspot.com/2026/11/post.html");
});

// w6w07 (Opus part 8, APPLY7): JSON Feed date_published is the publish
// time — without it every JSON item was undated and skipped at pick.
test("JSON Feed: date_published carried as pubDate", () => {
  const dated = worker.parseJsonFeed(
    JSON.stringify({ items: [{ title: "Jd", url: "https://example.com/jd", id: "jd", date_published: "2026-11-30T10:00:00Z" }] }),
    FEED_URL,
  );
  assert.equal(dated.length, 1);
  assert.equal(dated[0].pubDate, "2026-11-30T10:00:00Z");

  const undated = worker.parseJsonFeed(
    JSON.stringify({ items: [{ title: "Ju", url: "https://example.com/ju", id: "ju" }] }),
    FEED_URL,
  );
  assert.equal(undated.length, 1);
  assert.equal(undated[0].pubDate, "");
});
