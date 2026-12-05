// Buffer gateway channel check (2026-12-04).
// Usage: node test-buffer-channel-gateway-2026-12-04.mjs [path-to-kahwa-bulletin-gw.js]
// (default: kahwa-bulletin-gw.js in the current directory.)
// Verifies the fix for the bulletin poster's dead Buffer leg (leak follow-up,
// LEAK-REPORT.md section 6 item 9): both 3 Dec 2026 bulletin posts tried
// Buffer first and failed with 200 {"message":"Channel not found"}, falling
// back to Zernio. Root cause: the gateway had no BUFFER_CHANNEL binding live
// and its hardcoded fallback 6adf24302f1f5ed648d6e3a0 is NOT in this Buffer
// org (Buffer returns NOT_FOUND for it, verified live 2026-12-04 with the
// current key). The fix replaces the fallback in all three places with the
// live-verified Sports channel 6b083dab8541f09ecbb01000 — the same id Momo
// approved 1 Dec 2026 and that is already live on kahwa-worker
// (BUFFER_CHANNEL_ID_SPORTS) and kahwa-goalbot (BUFFER_CHANNEL).
// The gateway serves Sports only, so the Sports channel is the correct
// fallback; env.BUFFER_CHANNEL still overrides when set.
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { readFileSync } from "node:fs";

const SPORTS_ID = "6b083dab8541f09ecbb01000";
const STALE_ID = "6adf24302f1f5ed648d6e3a0";
const gwPath = process.argv[2] || "kahwa-bulletin-gw.js";

function extractFn(src, name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`${name}() not found`);
  let i = src.indexOf("{", start);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") { depth--; if (depth === 0) return src.slice(start, j + 1); }
  }
  throw new Error(`unbalanced braces in ${name}()`);
}

const failures = [];
function check(name, cond, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!cond) failures.push(name);
}

const src = readFileSync(gwPath, "utf8");

// 1. The dead channel id is gone from the whole file.
check("stale channel id is gone from kahwa-bulletin-gw.js", !src.includes(STALE_ID),
  src.includes(STALE_ID) ? `still present (${src.split(STALE_ID).length - 1}x)` : "absent");

// 2. One named fallback constant holds the live-verified Sports channel id.
const m = src.match(/const\s+BUFFER_CHANNEL_FALLBACK\s*=\s*"([^"]+)"/);
check("BUFFER_CHANNEL_FALLBACK constant is declared", !!m, m ? `value ${m[1]}` : "missing");
check("fallback constant is the live-verified Sports channel id", m?.[1] === SPORTS_ID,
  m ? `got ${m[1]}` : "missing");

// 3. bufferPost() sends env.BUFFER_CHANNEL, falling back to the constant —
//    never a second literal id.
const postSrc = extractFn(src, "bufferPost");
check("bufferPost uses env.BUFFER_CHANNEL || BUFFER_CHANNEL_FALLBACK",
  /env\.BUFFER_CHANNEL\s*\|\|\s*BUFFER_CHANNEL_FALLBACK/.test(postSrc));
check("bufferPost contains no literal channel id",
  !/"[0-9a-f]{24}"/.test(postSrc), "a 24-hex literal remains in bufferPost");

// 4. bufferFind() filters on the same fallback (same expression, one source).
const findSrc = extractFn(src, "bufferFind");
check("bufferFind uses env.BUFFER_CHANNEL || BUFFER_CHANNEL_FALLBACK",
  /env\.BUFFER_CHANNEL\s*\|\|\s*BUFFER_CHANNEL_FALLBACK/.test(findSrc));

// 5. The /ptest diagnostic probes the same fallback, not a stale literal.
const ptestIdx = src.indexOf('"/ptest"');
check("/ptest block exists", ptestIdx >= 0);
if (ptestIdx >= 0) {
  const ptestSrc = src.slice(ptestIdx, ptestIdx + 2000);
  check("/ptest probes BUFFER_CHANNEL_FALLBACK",
    /channel\(input:\{id:"\$\{BUFFER_CHANNEL_FALLBACK\}"\}\)/.test(ptestSrc));
  check("/ptest contains no literal channel id",
    !/channel\(input:\{id:"[0-9a-f]{24}"\}\)/.test(ptestSrc));
}

// 6. No other 24-hex Buffer-looking literal hides anywhere in the file
//    except the fallback constant itself (the one intended literal) and the
//    Zernio account fallback (unrelated provider, out of scope). The Buffer
//    org id is NO LONGER a literal here: bufferFind reads env.BUFFER_ORG_ID
//    (D3 fix 5 Dec 2026) — the stale hardcoded org id is gone (see 7).
const hexLiterals = [...src.matchAll(/"[0-9a-f]{24}"/g)].map((x) => x[0]);
const allowed = ['"6b083dab8541f09ecbb01000"', '"6adfe7ed36dd6c3b8548414a"'];
check("only the channel fallback + Zernio account literals remain",
  hexLiterals.length === allowed.length && allowed.every((a) => hexLiterals.includes(a)),
  `found: ${hexLiterals.join(", ") || "none"}`);

// 7. bufferFind() reads the Buffer org id from env.BUFFER_ORG_ID (live plain
//    var, same as kahwa-worker) — the stale hardcoded org id
//    6adf23d9fdbdc81be0f3a049 (Buffer: FORBIDDEN) is gone from the file.
const STALE_ORG = "6adf23d9fdbdc81be0f3a049";
check("stale org id is gone from kahwa-bulletin-gw.js", !src.includes(STALE_ORG),
  src.includes(STALE_ORG) ? `still present (${src.split(STALE_ORG).length - 1}x)` : "absent");
check("bufferFind uses env.BUFFER_ORG_ID",
  /organizationId:"\$\{env\.BUFFER_ORG_ID\}"/.test(findSrc));

if (failures.length) { console.log(`\n${failures.length} FAILURES`); process.exit(1); }
console.log("\nALL CHECKS PASSED");
