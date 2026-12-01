// Regression test for w14tail-F01 / w14tail-F02 (phase 2, slice w01):
// the extractChatText "Shapes:" comment must match the shapes the
// implementation actually returns, and the detached /chat header
// paragraph must not sit above the classifier.
// Run: node test-perfile-fix-w01-chat-shapes.mjs
// No network, no secrets. extractChatText + validChatText are sliced
// verbatim out of worker.js (they are not exported) and evaluated.
//
// Live state this pins (main fd54a516, 1 Dec 2026): F01 claim 1 is
// refuted (null content DOES return null_content) and claim 3 is
// fixed (empty string + reasoning_content DOES return reasoning_only
// since PR #116 N1) — so the only remaining F01 gap is content_parts,
// which is listed under "Shapes:" but never returned. F02's detached
// paragraph is still live.
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");

let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  if (ok) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name} ${detail}`); }
}

// Slice one top-level `function name(...) { ... }` out of worker.js
// source by brace matching, then evaluate it together with its only
// dependency (validChatText).
function sliceFunction(source, startMarker) {
  const start = source.indexOf(startMarker);
  if (start < 0) throw new Error(`marker not found: ${startMarker}`);
  let i = source.indexOf("{", start);
  let depth = 0;
  for (; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") { depth--; if (depth === 0) return source.slice(start, i + 1); }
  }
  throw new Error(`unbalanced braces after: ${startMarker}`);
}
const validSrc = sliceFunction(src, "function validChatText(");
const extractSrc = sliceFunction(src, "function extractChatText(data)");
const extractChatText = new Function(`${validSrc}\n${extractSrc}\nreturn extractChatText;`)();

// ---- F02: the detached /chat header paragraph is gone ----
check("F02: detached 'caller-supplied messages' header is absent",
  !src.includes("One OpenAI-compatible chat-completions call with caller-supplied"));
check("F02: classifier header still directly above extractChatText",
  /\/\/ Response-shape classifier for OpenAI-compatible chat completions\.\n(?:\/\/[^\n]*\n)*function extractChatText\(data\)/.test(src));
// The legitimate headers elsewhere must be untouched.
check("F02: callOpenAIChat keeps its own 8 s header",
  src.includes("One OpenAI-compatible chat-completions call. Timeout 8 s."));

// ---- F01: emitted shapes == documented shapes (no content_parts) ----
const LONG_AR = "هذا نص عربي طويل بما فيه الكفاية للاختبار";
const msg = (content, extra = {}) => ({ choices: [{ finish_reason: "stop", message: { content, ...extra } }] });
const probes = [
  ["ok", msg(LONG_AR)],
  ["short_reply", msg("Hello!")],
  ["empty_content", msg("   ")],
  ["null_content", msg(null)],
  ["empty_choices", { choices: [] }],
  ["no_message", { choices: [{ finish_reason: "stop" }] }],
  ["error_payload", { error: { code: "gateway_echo" }, choices: [{ finish_reason: "stop", message: { content: "short" } }] }],
  ["reasoning_only", msg(null, { reasoning_content: "thinking text" })],
  ["reasoning_only", msg([{ text: "" }, { text: "  " }], { reasoning_content: "thinking text" })],
  ["reasoning_only", msg("   ", { reasoning_content: "thinking text" })],
  ["bad_json", null],
  ["bad_json", msg(123)],
  // Array (parts) content is classified by its join — never content_parts.
  ["ok", msg([{ text: LONG_AR }])],
  ["empty_content", msg([{ text: "" }])],
  ["short_reply", msg([{ text: "Hi!" }])],
];
const emitted = new Set();
for (const [want, input] of probes) {
  const got = extractChatText(input).shape;
  emitted.add(got);
  check(`F01: probe -> ${want}`, got === want, `got ${got} for ${JSON.stringify(input)?.slice(0, 80)}`);
}
check("F01: 'content_parts' is never emitted", !emitted.has("content_parts"));
const DOCUMENTED = ["ok", "short_reply", "empty_content", "null_content", "empty_choices", "no_message", "error_payload", "reasoning_only", "bad_json"];
check("F01: emitted set == documented set",
  emitted.size === DOCUMENTED.length && DOCUMENTED.every((s) => emitted.has(s)),
  `emitted=${[...emitted].sort().join(",")}`);

// ---- F01: the comment itself says what the code does ----
// content_parts line must state it is NOT a returned shape.
check("F01: comment marks content_parts as NOT a returned shape",
  /content_parts\s+— NOT a returned shape/.test(src));
// The comment must record the join mapping completely (valid join ->
// ok, empty join + reasoning -> reasoning_only), not just empty/short.
check("F01: comment maps the parts join fully (ok / reasoning_only)",
  /a valid join is ok, an\n\/\/\s+empty join is empty_content \(reasoning_only/.test(src));
// Every documented shape still has a glossary line.
for (const s of DOCUMENTED) {
  check(`F01: glossary still documents '${s}'`, new RegExp(`^//\\s+${s}\\s+—`, "m").test(src));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
