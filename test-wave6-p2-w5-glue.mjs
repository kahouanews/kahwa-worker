// Regression tests for Wave 6 W5 P2s (kahwa-worker worker.js):
//   W5-F4 POST /mark-done KV put is bare: a write failure threw out of
//         the handler (unhandled 500, slot unrecorded) while the post
//         may already be on Facebook — the only KV write in the glue
//         endpoints with no try/catch. Fixed: catch the put and answer
//         503 (same as the endpoint's own read failure) so CircleCI can
//         retry.
//   W5-F5 stripResultClaims flattened ALL sentence punctuation to ،
//         (including the headline): dropping one failing clause
//         re-joined every surviving clause with "، ". Fixed: each
//         surviving clause keeps its own terminator (and spacing).
// Usage: node test-wave6-p2-w5-glue.mjs [path-to-worker.js ...]
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const W = await import(pathToFileURL(resolve(process.argv[2] || "./worker.js")).href);
const { stripResultClaims } = W;
const handler = W.default;

// ---------- W5-F4: POST /mark-done put failure -> 503, not a throw ----------
async function markDone(putImpl, getImpl = async () => null) {
  const env = {
    KAHWA_GLUE_TRIGGER_KEY: "test-key",
    KAHWA_STATE: { get: getImpl, put: putImpl },
  };
  const req = new Request("https://worker/mark-done", { method: "POST", headers: { Authorization: "Bearer test-key", "Content-Type": "application/json" }, body: JSON.stringify({ date: "2026-12-03", slot: 1, page: "news", status: "done", leg: "circleci" }) });
  try {
    const res = await handler.fetch(req, env, { waitUntil: () => {} });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch (e) {
    return { threw: true, error: String(e?.message || e) };
  }
}
{
  const r = await markDone(async () => { throw new Error("kv down"); });
  check("W5-F4 mark-done put failure answers 503 (does not throw)", r.status === 503 && /KV write failed/.test(r.body?.error || ""), JSON.stringify(r));
}
{
  let stored = null;
  const r = await markDone(async (k, v) => { stored = { k, v }; });
  check("W5-F4 control mark-done put success records the slot", r.status === 200 && r.body?.recorded === true && stored !== null, JSON.stringify(r));
}
{
  const r = await markDone(async () => {}, async () => { throw new Error("kv down"); });
  check("W5-F4 control mark-done read failure still answers 503 (w76-F01)", r.status === 503 && /KV read failed/.test(r.body?.error || ""), JSON.stringify(r));
}

// ---------- W5-F5: stripResultClaims preserves terminators ----------
{
  const s = stripResultClaims("ليفربول يفوز على أرسنال 3-0. مباراة قوية.", "سجل صلاح هدفين. وكان الأداء رائعا! الجمهور سعيد.", ["سجل صلاح هدفين."]);
  check("W5-F5 dropped clause keeps headline periods + body !", !!s && s.headline === "ليفربول يفوز على أرسنال 3-0. مباراة قوية." && s.body === "وكان الأداء رائعا! الجمهور سعيد.", JSON.stringify(s));
}
{
  const s = stripResultClaims("عنوان عادي", "فاز مانشستر سيتي على ليفربول 3-0، ونص آخر يبقى.", ["فاز مانشستر سيتي على ليفربول 3-0"]);
  check("W5-F5 comma-joined body keeps the surviving period", !!s && s.body === "ونص آخر يبقى.", JSON.stringify(s));
}
{
  const s = stripResultClaims("هل فاز ليفربول؟ نعم فاز.", "سجل صلاح هدفين. وكان الأداء رائعا.", ["سجل صلاح هدفين."]);
  check("W5-F5 ؟ terminator preserved", !!s && s.headline === "هل فاز ليفربول؟ نعم فاز.", JSON.stringify(s));
}
{
  const s = stripResultClaims("عنوان عادي", "نص عادي بلا مشكلة.", []);
  check("W5-F5 control nothing to drop returns null", s === null, JSON.stringify(s));
}
{
  const s = stripResultClaims("فاز سيتي على ليفربول 3-0", "نص عادي.", ["فاز سيتي على ليفربول 3-0"]);
  check("W5-F5 control headline claim stripped returns null", s === null, JSON.stringify(s));
}
{
  const s = stripResultClaims("عنوان عادي", "سجل صلاح هدفين.", ["سجل صلاح هدفين."]);
  check("W5-F5 control body emptied returns null", s === null, JSON.stringify(s));
}
{
  const s = stripResultClaims("عنوان عادي", "سجل صلاح هدفين. وكان الأداء رائعا.", ["سجل صلاح هدفين."]);
  check("W5-F5 control unchanged text is not re-joined", !!s && s.body === "وكان الأداء رائعا.", JSON.stringify(s));
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
