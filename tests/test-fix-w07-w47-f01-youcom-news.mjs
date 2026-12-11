// Regression tests: w47-F01 — mapYoucomResults discards news[] when ≥5 web
// items (fix-everything w07, 1 Dec 2026). Web and news are now sliced
// separately (up to 3 web + up to 2 news, then leftovers fill to 5), so
// dated news survives the cut even when web[] is full of undated items.
// Order stays web-first. Supply widening 11 Dec 2026 doubled the shape:
// up to 6 web + up to 4 news, leftovers fill to 10 — cases below use
// pools large enough to still exercise the cut at the new cap.
// Run: node tests/test-fix-w07-w47-f01-youcom-news.mjs  (from repo root)
import { mapYoucomResults } from "../worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const wrap = (web, news) => ({ content: [{ type: "text", text: JSON.stringify({ results: { web, news } }) }] });
const web = (i, date) => ({ url: "https://x/w" + i, title: "web " + i, ...(date ? { date } : {}) });
const news = (i, page_age) => ({ url: "https://x/n" + i, title: "news " + i, page_age });
const kinds = (items) => items.map((r) => (r.link.includes("/n") ? "news" : "web")).join(",");

{
  const r = mapYoucomResults(wrap(
    [web(0), web(1), web(2), web(3), web(4), web(5), web(6), web(7), web(8)],
    [news(0, "2026-12-01T09:00:00"), news(1, "2026-12-01T09:05:00")]));
  check("9 undated web + 2 dated news: news survives (was 0 news)",
    r.length === 10 && r.filter((x) => x.link.includes("/n")).length === 2, kinds(r));
  check("9 undated web + 2 dated news: news keeps page_age as pubDate",
    r.filter((x) => x.link.includes("/n")).every((x) => x.pubDate.startsWith("2026-12-01T09:")), JSON.stringify(r.map((x) => x.pubDate)));
}
{
  const r = mapYoucomResults(wrap(
    [web(0, "2026-12-01T08:00:00"), web(1, "2026-12-01T08:01:00"), web(2, "2026-12-01T08:02:00"), web(3, "2026-12-01T08:03:00"), web(4, "2026-12-01T08:04:00"), web(5, "2026-12-01T08:05:00"), web(6, "2026-12-01T08:06:00"), web(7, "2026-12-01T08:07:00"), web(8, "2026-12-01T08:08:00")],
    [news(0, "2026-12-01T09:00:00"), news(1, "2026-12-01T09:05:00")]));
  check("9 dated web + 2 dated news: news survives (was 0 news)",
    r.length === 10 && r.filter((x) => x.link.includes("/n")).length === 2, kinds(r));
}
{
  const r = mapYoucomResults(wrap([web(0), web(1)], [news(0, "2026-12-01T09:00:00")]));
  check("small case unchanged: 2 web + 1 news, web-first order",
    r.length === 3 && kinds(r) === "web,web,news", kinds(r));
}
{
  const r = mapYoucomResults(wrap(
    Array.from({ length: 12 }, (_, i) => web(i)), []));
  check("web-only case still caps at 10",
    r.length === 10, String(r.length));
}
{
  const r = mapYoucomResults(wrap([], [news(0, "2026-12-01T09:00:00"), news(1, "2026-12-01T09:01:00"), news(2, "2026-12-01T09:02:00"), news(3, "2026-12-01T09:03:00"), news(4, "2026-12-01T09:04:00")]));
  check("news-only case fills from news leftovers (5 news in, 5 out)",
    r.length === 5 && r.every((x) => x.link.includes("/n")), String(r.length));
}
{
  const r = mapYoucomResults(wrap(
    [{ url: "", title: "no url" }, web(0), web(1), web(2), web(3), web(4), web(5), web(6), web(7), web(8), web(9)],
    [news(0, "2026-12-01T09:00:00")]));
  check("invalid items do not consume slots",
    r.length === 10 && r.filter((x) => x.link.includes("/n")).length === 1, kinds(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
