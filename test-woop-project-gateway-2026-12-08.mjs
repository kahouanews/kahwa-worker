// WoopSocial project/account check (2026-12-08).
// Usage: node test-woop-project-gateway-2026-12-08.mjs [path-to-kahwa-bulletin-gw.js]
// (default: kahwa-bulletin-gw.js in the current directory.)
// Verifies the fix for the bulletin gateway's dead WoopSocial leg (Q-073
// finding 3): keyed /ptest returned 404 {"error_message":"project not found"}
// because the gateway called a monobb558-era projectId (188444136934735872)
// that does not exist in the org of the key now configured on the gateway.
// The key itself is valid (401 vs 404, tested live 2026-12-08). The correct
// ids were verified live on the WoopSocial dashboard 2026-12-08 18:37 CET,
// signed in as tffhjhfxdguu@gmail.com: project "Kahwa Sports"
// (191216853639495680, the ONLY project on the account), Sports Facebook
// account 193159089465851904 (CONNECTED), News 193290403296837632
// (CONNECTED). NO Haya Tech page is connected in this project or anywhere
// else on the account — no Haya id is invented here. The gateway serves
// Sports only, so the Sports account is the correct fallback;
// env.WOOP_PROJECT / env.WOOP_ACCOUNT still override when set (both vars
// were set live on the gateway 2026-12-08, v36).
// The fix replaces the stale literals with named fallback constants in all
// places and aligns /ptest with woopPost (the probe used to hardcode the
// projectId literal while woopPost read env.WOOP_PROJECT — the two would
// drift apart the moment anyone set the var).
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { readFileSync } from "node:fs";

const PROJECT_ID = "191216853639495680";
const ACCOUNT_ID = "193159089465851904";
const STALE_PROJECT = "188444136934735872";
const STALE_ACCOUNT = "188444449943060480";
const NEWS_ID = "193290403296837632"; // connected, but News is not this gateway's page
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

// 1. The stale monobb558-era ids are gone from the whole file.
check("stale project id is gone from kahwa-bulletin-gw.js", !src.includes(STALE_PROJECT),
  src.includes(STALE_PROJECT) ? `still present (${src.split(STALE_PROJECT).length - 1}x)` : "absent");
check("stale account id is gone from kahwa-bulletin-gw.js", !src.includes(STALE_ACCOUNT),
  src.includes(STALE_ACCOUNT) ? `still present (${src.split(STALE_ACCOUNT).length - 1}x)` : "absent");

// 2. Named fallback constants hold the live-verified ids.
const pm = src.match(/const\s+WOOP_PROJECT_FALLBACK\s*=\s*"([^"]+)"/);
check("WOOP_PROJECT_FALLBACK constant is declared", !!pm, pm ? `value ${pm[1]}` : "missing");
check("project fallback is the live-verified project id", pm?.[1] === PROJECT_ID,
  pm ? `got ${pm[1]}` : "missing");
const am = src.match(/const\s+WOOP_ACCOUNT_FALLBACK\s*=\s*"([^"]+)"/);
check("WOOP_ACCOUNT_FALLBACK constant is declared", !!am, am ? `value ${am[1]}` : "missing");
check("account fallback is the live-verified Sports account id", am?.[1] === ACCOUNT_ID,
  am ? `got ${am[1]}` : "missing");

// 3. woopPost() sends env vars, falling back to the constants —
//    never a second literal id.
const postSrc = extractFn(src, "woopPost");
check("woopPost uses env.WOOP_ACCOUNT || WOOP_ACCOUNT_FALLBACK",
  /env\.WOOP_ACCOUNT\s*\|\|\s*WOOP_ACCOUNT_FALLBACK/.test(postSrc));
check("woopPost uses env.WOOP_PROJECT || WOOP_PROJECT_FALLBACK",
  /env\.WOOP_PROJECT\s*\|\|\s*WOOP_PROJECT_FALLBACK/.test(postSrc));
check("woopPost contains no literal 18-digit id",
  !/"\d{18}"/.test(postSrc), "an 18-digit literal remains in woopPost");

// 4. The /ptest diagnostic probes the same project the publisher will use.
const ptestIdx = src.indexOf('"/ptest"');
check("/ptest block exists", ptestIdx >= 0);
if (ptestIdx >= 0) {
  const ptestSrc = src.slice(ptestIdx, ptestIdx + 2000);
  check("/ptest probes env.WOOP_PROJECT || WOOP_PROJECT_FALLBACK",
    /social-accounts\?projectId=\$\{env\.WOOP_PROJECT\s*\|\|\s*WOOP_PROJECT_FALLBACK\}/.test(ptestSrc));
  check("/ptest contains no literal projectId",
    !/social-accounts\?projectId=\d{18}/.test(ptestSrc));
}

// 5. Only the two verified 18-digit literals remain in the whole file
//    (the fallback constants themselves), each exactly once.
const longLiterals = [...src.matchAll(/"[0-9]{15,}"/g)].map((x) => x[0]);
check("only the two verified ids remain as long numeric literals",
  longLiterals.length === 2
    && longLiterals.includes(`"${PROJECT_ID}"`)
    && longLiterals.includes(`"${ACCOUNT_ID}"`),
  `found: ${longLiterals.join(", ") || "none"}`);

// 6. The News id is not (mis)used here: this gateway serves Sports only.
check("News account id is not present in the gateway file", !src.includes(NEWS_ID));

if (failures.length) { console.log(`\n${failures.length} FAILURES`); process.exit(1); }
console.log("\nALL CHECKS PASSED");
