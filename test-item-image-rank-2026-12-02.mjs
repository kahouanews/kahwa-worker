// test-item-image-rank-2026-12-02.mjs — trio Q6 (APPLY20): extractItemImage
// unknown-width ranking. Reconciled tiered rule (Opus): drop declared
// widths under 300px; undeclared enclosure / media:content assumed 800;
// undeclared thumbnail / inline <img> assumed 0; largest effective width
// wins; ties go to source priority. Uses the export-append pattern (as
// test-banned-names-2026-12-02.mjs): worker.js itself is untouched by
// test-only exports. Run: node test-item-image-rank-2026-12-02.mjs
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "img-rank-test-"));
const file = join(dir, "worker-under-test.mjs");
writeFileSync(file, src + "\nexport { pickBestImage, extractItemImage };\n");
const { pickBestImage, extractItemImage } = await import(pathToFileURL(file).href);

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const pick = (cands) => pickBestImage(cands)?.url ?? null;

// ---------- unit: pickBestImage (Opus's 6 cases, real shape: width null when unknown) ----------
check("undeclared enclosure beats declared 150px thumb",
  pick([{ url: "thumb", width: 150, src: "media:thumbnail" },
        { url: "enc", width: null, src: "enclosure" }]) === "enc");
check("declared 1200 beats undeclared enclosure",
  pick([{ url: "enc", width: null, src: "enclosure" },
        { url: "mc", width: 1200, src: "media:content" }]) === "mc");
check("undeclared inline img never beats declared 600",
  pick([{ url: "px", width: null, src: "img" },
        { url: "mc", width: 600, src: "media:content" }]) === "mc");
check("only a tiny thumb → null",
  pick([{ url: "t", width: 120, src: "media:thumbnail" }]) === null);
check("tie → source priority (media:content over enclosure)",
  pick([{ url: "enc", width: null, src: "enclosure" },
        { url: "mc", width: null, src: "media:content" }]) === "mc");
check("empty → null", pick([]) === null);
// Unknown width as 0 (not just null) behaves the same.
check("width 0 is treated as unknown",
  pick([{ url: "thumb", width: 150, src: "media:thumbnail" },
        { url: "enc", width: 0, src: "enclosure" }]) === "enc");
check("declared 400 beats undeclared thumbnail (known beats unknown-small)",
  pick([{ url: "t", width: null, src: "media:thumbnail" },
        { url: "d400", width: 400, src: "media:thumbnail" }]) === "d400");

// ---------- end-to-end: extractItemImage on real feed blocks ----------
// (GPT-6.2's Q6 test shape was wrong vs live — the real function takes a
// raw XML block string, not an object.)
const rss = (inner) => `<item><title>x</title>${inner}</item>`;
check("e2e: undeclared enclosure beats declared 150px thumbnail",
  extractItemImage(rss(`<media:thumbnail url="https://cdn.example.com/thumb.jpg" width="150" height="150" /><enclosure url="https://cdn.example.com/full.jpg" type="image/jpeg" />`), "https://example.com/").url === "https://cdn.example.com/full.jpg");
check("e2e: declared 1200 media:content beats undeclared enclosure",
  extractItemImage(rss(`<enclosure url="https://cdn.example.com/full.jpg" type="image/jpeg" /><media:content url="https://cdn.example.com/media.jpg" type="image/jpeg" width="1200" height="800" />`), "https://example.com/").url === "https://cdn.example.com/media.jpg");
check("e2e: declared 800 media:content beats undeclared inline img",
  extractItemImage(rss(`<description><![CDATA[<p><img src="https://cdn.example.com/icon.png" /></p>]]></description><media:content url="https://cdn.example.com/media.jpg" type="image/jpeg" width="800" height="450" />`), "https://example.com/").url === "https://cdn.example.com/media.jpg");
check("e2e: only a tiny thumb → no image (empty string)",
  extractItemImage(rss(`<media:thumbnail url="https://cdn.example.com/t.jpg" width="120" height="120" />`), "https://example.com/") === "");
check("e2e: return contract is exactly {url, width, height} (no src leak)",
  (() => { const r = extractItemImage(rss(`<media:content url="https://cdn.example.com/m.jpg" type="image/jpeg" width="1200" height="800" />`), "https://example.com/"); return JSON.stringify(Object.keys(r).sort()) === JSON.stringify(["height", "url", "width"]) && r.width === 1200; })());
check("e2e: no image at all → empty string",
  extractItemImage(rss(""), "https://example.com/") === "");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
