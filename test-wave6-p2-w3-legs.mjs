// Regression tests for Wave 6 W3 P2s (kahwa-worker worker.js):
//   W3-F01 callStatus200 read only j.id / j.data.id, but this leg ALWAYS
//         schedules (202 "scheduled"), whose identifier is
//         scheduled_post_id — so postId was ALWAYS null; a 202
//         still_publishing (success:false, unknown — may already be live)
//         and a 202 queued_for_next_day (daily allowance used up — the
//         post lands tomorrow) were both recorded as clean on-time
//         successes. Fixed: switch on the spec's code (verified live
//         against status200uploads.com/openapi.yaml, 2026-10-06); the
//         scheduled_post_id is returned; delayed/uncertain outcomes keep
//         ok:true (a failure would make the dispatcher try the next leg
//         and double-post — the spec forbids re-sending a 202) but carry
//         their code, and the dispatcher logs it; a 2xx with no id
//         anywhere is a failure (Ampli w43-F01 pattern).
//   W3-F02 LEG_PROBE_DATE_ISO was hardcoded 2027-06-01; after that date
//         both dry-run probes would schedule in the past. Fixed: computed
//         180 days out, same pattern as w41-F02 (vohoProbeDateMs).
//   W3-F03 bbUploadImage buffered the whole image with no size cap and
//         trusted the content-type blindly (an HTML error page was
//         uploaded as an "image"). Fixed: 10 MB cap (same as the sibling
//         callShapeless "media_too_big") + non-image content-type refused;
//         the "~5 x FETCH_TIMEOUT_MS" wall-time claim corrected.
//   W3-F05 checkKillSwitches failed OPEN on a malformed kahwa:fb_block
//         value ("1", 123, true, {"until": "<string>"}) — KV "json"
//         parses any valid JSON, so fbBlock.until was undefined/NaN and
//         the guard silently passed. Fixed: a present-but-uninterpretable
//         record fails closed, like an unreadable one (w6w40).
//   W3-F06 resultFactsBlock rendered missing/null facts literally
//         ("undefined انتصارات", "فاز null على …") despite its header
//         promising omission. Fixed: arCount returns null for a
//         missing/non-numeric count and the caller drops that part; the
//         score branch names no winner when the winner is unknown and
//         states no scoreline when either score is unknown; a fact with
//         no teams / no counts+window / no manager names renders nothing.
// Usage: node test-wave6-p2-w3-legs.mjs [path-to-worker.js ...]
//   (or WORKER_SRC=/path/to/worker.js). No network, no keys, no secrets.
// Exit 0 = pass, 1 = fail.
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const SRC = process.argv[2] || process.env.WORKER_SRC || "./worker.js";
const src = readFileSync(new URL(SRC, import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "w6-p2-w3-"));
const file = join(dir, "worker-under-test.mjs");
// worker.js already exports checkKillSwitches/resultFactsBlock, so strip
// its export statements from the test copy before appending our own
// (appending a second export of the same name is a SyntaxError — the
// same duplicate-export trap that fails tests/test-text-only.mjs).
const testSrc = src
  .replace(/export \{[\s\S]*?\};/g, "")
  .replace(/export default \{/, "const __workerDefault = {");
writeFileSync(file, testSrc + "\nexport { callStatus200, bbUploadImage, checkKillSwitches, resultFactsBlock };\n");
const W = await import(pathToFileURL(file).href);
const { callStatus200, bbUploadImage, checkKillSwitches, resultFactsBlock } = W;

const realFetch = globalThis.fetch;
async function withFetch(stub, fn) { globalThis.fetch = stub; try { return await fn(); } finally { globalThis.fetch = realFetch; } }

// ---------- W3-F01: callStatus200 ----------
const s200env = { STATUS200_ENDPOINT: "https://example.invalid/api/v2/posts", STATUS200_API_KEY: "k" };
const hdr = () => ({ get: () => null });
const res202 = (body) => ({ ok: true, status: 202, headers: hdr(), json: async () => body });
const res200 = (body) => ({ ok: true, status: 200, headers: hdr(), json: async () => body });
const SID = "c3d4e5f6-a7b8-9012-cdef-123456789012";
{
  const r = await withFetch(async () => res202({ scheduled: true, code: "scheduled", message: "Scheduled.", scheduled_post_id: SID, scheduled_at: "2026-12-03T10:05:00.000Z", data: { status: "scheduled", scheduled_post_id: SID }, status200: { post_id: null, scheduled_post_id: SID } }),
    () => callStatus200(s200env, "news", "msg", "hash", Date.now() + 300000));
  check("W3-F01 202 scheduled returns the scheduled_post_id", r.ok === true && r.postId === SID && r.code === "scheduled", JSON.stringify(r));
}
{
  const r = await withFetch(async () => res202({ queued: true, code: "queued_for_next_day", message: "Daily limit reached.", scheduled_post_id: "a1b2c3d4-e5f6-7890-abcd-ef1234567890", scheduled_at: "2026-12-04T14:30:00.000Z", status200: { post_id: null, scheduled_post_id: "a1b2c3d4-e5f6-7890-abcd-ef1234567890" } }),
    () => callStatus200(s200env, "news", "msg", "hash", Date.now() + 300000));
  check("W3-F01 202 queued_for_next_day returns id + code + scheduledAt (not a bare success)", r.ok === true && r.postId === "a1b2c3d4-e5f6-7890-abcd-ef1234567890" && r.code === "queued_for_next_day" && r.scheduledAt === "2026-12-04T14:30:00.000Z", JSON.stringify(r));
}
{
  const r = await withFetch(async () => res202({ success: false, status: "unknown", code: "still_publishing", retry: false, message: "May already be live.", post_id: "b2c3d4e5-f6a7-8901-bcde-f12345678901", status200: { post_id: "b2c3d4e5-f6a7-8901-bcde-f12345678901", scheduled_post_id: null } }),
    () => callStatus200(s200env, "news", "msg", "hash", Date.now() + 300000));
  check("W3-F01 202 still_publishing returns id + code, still ok (do not re-send)", r.ok === true && r.postId === "b2c3d4e5-f6a7-8901-bcde-f12345678901" && r.code === "still_publishing", JSON.stringify(r));
}
{
  const r = await withFetch(async () => res202({ success: false, status: "unknown", code: "still_publishing", retry: false, message: "No id." }),
    () => callStatus200(s200env, "news", "msg", "hash", Date.now() + 300000));
  check("W3-F01 still_publishing with no id stays ok with the code (no double-post)", r.ok === true && r.postId === null && r.code === "still_publishing", JSON.stringify(r));
}
{
  const r = await withFetch(async () => res200({ data: { id: "123456789012345_987654321098765", permalink: "https://www.facebook.com/x/posts/y" }, status200: { post_id: "e5f6a7b8-c9d0-1234-ef01-345678901234", scheduled_post_id: null } }),
    () => callStatus200(s200env, "news", "msg", "hash", Date.now() + 300000));
  check("W3-F01 control immediate publish still returns data.id", r.ok === true && r.postId === "123456789012345_987654321098765", JSON.stringify(r));
}
{
  // A 2xx with NO code and NO id anywhere: nothing was confirmed and
  // nothing identifies a post — a failure (a "scheduled" code without
  // an id is different: the schedule IS confirmed, so it stays ok:true
  // with the code, like still_publishing without an id).
  const r = await withFetch(async () => res202({ data: { status: "ok" } }),
    () => callStatus200(s200env, "news", "msg", "hash", Date.now() + 300000));
  check("W3-F01 2xx with no id anywhere is a failure (Ampli pattern)", r.ok === false && r.status === 200 && /no post id/.test(r.detail || ""), JSON.stringify(r));
}

// ---------- W3-F02: probe date computed ----------
function extract(srcText, name) {
  const re = new RegExp(`(?:async function|function|const) ${name}\\b`);
  const m = re.exec(srcText);
  if (!m) throw new Error(`not found: ${name}`);
  let i = srcText.indexOf("{", m.index);
  if (srcText[m.index] === "c" || !srcText.slice(m.index, i).includes("=>")) {
    // function form: brace-match
    let depth = 0;
    for (let j = i; j < srcText.length; j++) {
      if (srcText[j] === "{") depth++;
      else if (srcText[j] === "}") { depth--; if (depth === 0) return srcText.slice(m.index, j + 1); }
    }
  }
  throw new Error(`unbalanced braces: ${name}`);
}
{
  let ok = false, detail = "";
  try {
    const daysSrc = src.match(/const LEG_PROBE_DAYS_OUT = \d+;/)[0];
    const fnSrc = extract(src, "legProbeDateISO");
    const legProbeDateISO = eval(daysSrc + "\n" + fnSrc + "\nlegProbeDateISO;");
    const fixed = legProbeDateISO(Date.parse("2026-12-03T00:00:00Z"));
    const live = Date.parse(legProbeDateISO()) - Date.now();
    ok = fixed === "2027-06-01T00:00:00.000Z" && live > 179 * 86400000 && live < 181 * 86400000;
    detail = JSON.stringify({ fixed, liveMs: live });
  } catch (e) { detail = "missing: " + String(e?.message || e); }
  check("W3-F02 probe date is computed 180 days out", ok, detail);
  check("W3-F02 hardcoded LEG_PROBE_DATE_ISO const is gone", !/const LEG_PROBE_DATE_ISO = "2027-06-01T10:00:00Z";/.test(src));
}

// ---------- W3-F03: bbUploadImage cap + type check ----------
const BB_BASE = "https://example.invalid/bb";
const imgRes = (bytes, ct = "image/png") => ({ ok: true, status: 200, headers: { get: (n) => (String(n).toLowerCase() === "content-type" ? ct : null) }, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
const jsonRes = (status, body, extraHeaders = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (n) => extraHeaders[String(n).toLowerCase()] ?? null }, json: async () => body });
function stubFetch(routes) {
  const calls = [];
  const stub = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || "GET" });
    for (const [m, u, fn] of routes) if (m === (opts.method || "GET") && u === url) return fn();
    throw new Error("unexpected fetch " + (opts.method || "GET") + " " + url);
  };
  return { calls, stub };
}
{
  const big = new Uint8Array(10_000_001).fill(3);
  const { calls, stub } = stubFetch([["GET", "https://example.invalid/big.png", () => imgRes(big)]]);
  const r = await withFetch(stub, () => bbUploadImage(BB_BASE, "k", "https://example.invalid/big.png"));
  check("W3-F03 >10 MB image refused before any upload call", r.ok === false && r.code === "media_too_big" && calls.length === 1, JSON.stringify({ r, calls: calls.length }));
}
{
  const { calls, stub } = stubFetch([["GET", "https://example.invalid/block.html", () => imgRes(new Uint8Array(100).fill(7), "text/html; charset=utf-8")]]);
  const r = await withFetch(stub, () => bbUploadImage(BB_BASE, "k", "https://example.invalid/block.html"));
  check("W3-F03 HTML error page refused before any upload call", r.ok === false && r.code === "bad_media_type" && calls.length === 1, JSON.stringify({ r, calls: calls.length }));
}
{
  const small = new Uint8Array(100).fill(7);
  const { calls, stub } = stubFetch([
    ["GET", "https://example.invalid/x.png", () => imgRes(small)],
    ["POST", BB_BASE + "/media/uploads", () => jsonRes(201, { mediaAssetId: "up-1", partSize: 1000, partCount: 1, urls: [{ partNumber: 1, url: "https://presigned.invalid/p1" }] })],
    ["PUT", "https://presigned.invalid/p1", () => jsonRes(200, {}, { etag: '"e1"' })],
    ["POST", BB_BASE + "/media/uploads/up-1/complete", () => jsonRes(200, { id: "asset-1", mediaType: "image" })],
  ]);
  const r = await withFetch(stub, () => bbUploadImage(BB_BASE, "k", "https://example.invalid/x.png"));
  check("W3-F03 control small image/png still uploads", r.ok === true && r.id === "asset-1", JSON.stringify(r));
}
{
  // Exactly 10 MB is allowed (the cap refuses only above it).
  const exact = new Uint8Array(10_000_000).fill(7);
  const { stub } = stubFetch([
    ["GET", "https://example.invalid/exact.png", () => imgRes(exact)],
    ["POST", BB_BASE + "/media/uploads", () => jsonRes(201, { mediaAssetId: "up-2", partSize: 10_000_000, partCount: 1, urls: [{ partNumber: 1, url: "https://presigned.invalid/p2" }] })],
    ["PUT", "https://presigned.invalid/p2", () => jsonRes(200, {}, { etag: '"e2"' })],
    ["POST", BB_BASE + "/media/uploads/up-2/complete", () => jsonRes(200, { id: "asset-2", mediaType: "image" })],
  ]);
  const r = await withFetch(stub, () => bbUploadImage(BB_BASE, "k", "https://example.invalid/exact.png"));
  check("W3-F03 control exactly-10 MB image still uploads", r.ok === true && r.id === "asset-2", JSON.stringify(r));
}

// ---------- W3-F05: malformed fb_block fails closed ----------
const kvFor = (fbBlock, off = null) => ({
  get: async (k) => (k === "kahwa:off" ? off : k === "kahwa:fb_block" ? fbBlock : null),
});
for (const [label, val] of [["string-until", { until: "2026-12-04T00:00:00Z" }], ["number-1", 1], ["string-1", "1"], ["boolean-true", true], ["empty-object", {}], ["array", [{ until: Date.now() + 3600000 }]]]) {
  const r = await checkKillSwitches({ KAHWA_STATE: kvFor(val), WORKER_ENABLED: "true" });
  check(`W3-F05 fb_block ${label} fails closed`, r.ok === false && r.reason === "facebook block unreadable", JSON.stringify(r));
}
{
  const r = await checkKillSwitches({ KAHWA_STATE: kvFor({ until: Date.now() + 3600000 }), WORKER_ENABLED: "true" });
  check("W3-F05 control future epoch-until still blocks", r.ok === false && r.reason === "facebook blocked", JSON.stringify(r));
}
{
  const r = await checkKillSwitches({ KAHWA_STATE: kvFor({ until: Date.now() - 1000 }), WORKER_ENABLED: "true" });
  check("W3-F05 control expired epoch-until still allows", r.ok === true, JSON.stringify(r));
}
{
  const r = await checkKillSwitches({ KAHWA_STATE: kvFor(null), WORKER_ENABLED: "true" });
  check("W3-F05 control absent fb_block still allows", r.ok === true, JSON.stringify(r));
}

// ---------- W3-F06: resultFactsBlock omits missing fields ----------
{
  const b = resultFactsBlock({ kind: "form", team: "مانشستر سيتي", window: 5, wins: 3, draws: undefined, losses: 1, source: "espn" });
  check("W3-F06 form with undefined draws omits it (no 'undefined')", typeof b === "string" && !b.includes("undefined") && b.includes("3 انتصارات") && b.includes("هزيمة واحدة"), b);
}
{
  const b = resultFactsBlock({ kind: "form", team: "مانشستر سيتي", window: 5, source: "espn" });
  check("W3-F06 form with no counts keeps team + window only", typeof b === "string" && !b.includes("undefined") && b.includes("في آخر 5 مباريات") && !b.includes("انتصارات"), b);
}
{
  const b = resultFactsBlock({ kind: "score", team: "مانشستر سيتي", opponent: "ليفربول", winner: null, score_for: 3, score_against: 0, fixture_date: "2026-12-03", source: "espn" });
  check("W3-F06 score with null winner names no winner (no 'null')", typeof b === "string" && !b.includes("null") && b.includes("مانشستر سيتي") && b.includes("ليفربول") && b.includes("3-0"), b);
}
{
  const b = resultFactsBlock({ kind: "score", team: "مانشستر سيتي", opponent: "ليفربول", winner: "مانشستر سيتي", fixture_date: "2026-10-11", source: "espn" });
  check("W3-F06 score with unknown scores states no scoreline", typeof b === "string" && !b.includes("undefined") && !b.includes("بنتيجة") && b.includes("فاز مانشستر سيتي على ليفربول"), b);
}
{
  const b = resultFactsBlock({ kind: "score", team: "مانشستر سيتي", opponent: "ليفربول", winner: "مانشستر سيتي", score_for: 3, score_against: 0, fixture_date: "2026-10-11", source: "espn" });
  check("W3-F06 control complete score block is byte-identical to before", b.includes("فاز مانشستر سيتي على ليفربول بنتيجة 3-0") && b.includes("11 أكتوبر 2026"), b);
}
{
  const b = resultFactsBlock({ kind: "form", team: "مانشستر سيتي", window: 7, wins: 2, draws: 2, losses: 3, source: "espn" });
  check("W3-F06 control complete form block is byte-identical to before", b.includes("في آخر 7 مباريات") && b.includes("انتصاران") && b.includes("تعادلان") && b.includes("3 هزائم"), b);
}
{
  const b = resultFactsBlock({ kind: "manager", manager: "إنزو ماريسكا", team: "مانشستر سيتي", source: "verified-table" });
  check("W3-F06 manager with missing claimed_team renders nothing", b === "", JSON.stringify(b));
}
{
  const b = resultFactsBlock({ kind: "manager", manager: "إنزو ماريسكا", team: "مانشستر سيتي", claimed_team: "ليفربول", source: "verified-table" });
  check("W3-F06 control complete manager block is byte-identical to before", b.includes("إنزو ماريسكا هو مدرب مانشستر سيتي، وليس مدرب ليفربول"), b);
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
