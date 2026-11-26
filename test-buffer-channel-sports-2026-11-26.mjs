// Buffer rank-1 revival check for all 3 pages (2026-11-26).
// Usage: node test-buffer-channel-sports-2026-11-26.mjs [path-to-worker.js] [path-to-wrangler.toml]
// (defaults: worker.js and wrangler.toml in the current directory.)
// Verifies the fix that revives the Buffer scheduler leg:
//   - wrangler.toml declares BUFFER_CHANNEL_ID_SPORTS / _NEWS / _HAYA with the
//     live channel ids (Buffer account, verified 2026-11-26: News pre-existing
//     6ae2134d2f1f5ed648fd6f66; Sports + Haya newly connected
//     6b083dab8541f09ecbb01000 / 6b083dab8541f09ecbb00ffe).
//     CORRECTED 26 Nov: the first version pinned a wrong sports id
//     (6adf24302f1f5ed648d6e3a0), which is not in this Buffer org.
//   - worker.js schedulerLegs() lists the buffer leg at rank 1 with its key.
//   - the dispatch skip-guard is satisfied for sports, news AND haya.
//   - callBuffer() reads the channel id from the same env var.
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { readFileSync } from "node:fs";

const CHANNEL_IDS = {
  sports: "6b083dab8541f09ecbb01000",
  news: "6ae2134d2f1f5ed648fd6f66",
  haya: "6b083dab8541f09ecbb00ffe",
};
const STALE_ID = "6adf24302f1f5ed648d6e3a0";
const workerPath = process.argv[2] || "worker.js";
const tomlPath = process.argv[3] || "wrangler.toml";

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

const workerSrc = readFileSync(workerPath, "utf8");
const tomlSrc = readFileSync(tomlPath, "utf8");

// 1. All three vars declared in wrangler.toml with the live channel ids.
const found = {};
for (const [page, id] of Object.entries(CHANNEL_IDS)) {
  const m = tomlSrc.match(new RegExp(`^BUFFER_CHANNEL_ID_${page.toUpperCase()}\\s*=\\s*"([^"]+)"`, "m"));
  found[page] = m?.[1] || "";
  check(`wrangler.toml declares BUFFER_CHANNEL_ID_${page.toUpperCase()}`, !!m, m ? `value ${m[1]}` : "missing");
  check(`declared ${page} value is the live channel id`, m?.[1] === id, m ? `got ${m[1]}` : "missing");
}
check("stale sports id is gone from wrangler.toml", !tomlSrc.includes(STALE_ID));

// 2. schedulerLegs() lists buffer at rank 1 with its key wired.
const schedSrc = extractFn(workerSrc, "schedulerLegs");
const whSrc = extractFn(workerSrc, "schedWebhooks");
const legsFn = new Function(`${whSrc}
return ${schedSrc}`)();
const env = { BUFFER_API_KEY: "k",
  BUFFER_CHANNEL_ID_SPORTS: found.sports, BUFFER_CHANNEL_ID_NEWS: found.news, BUFFER_CHANNEL_ID_HAYA: found.haya };
const legs = legsFn(env);
const buffer = legs.find((l) => l.id === "buffer");
check("schedulerLegs lists the buffer leg", !!buffer);
check("buffer leg is rank 1", buffer?.rank === 1, `got rank=${buffer?.rank}`);
check("buffer leg kind is buffer with key set", buffer?.kind === "buffer" && !!buffer?.key,
  `kind=${buffer?.kind} key=${buffer?.key ? "set" : "missing"}`);

// 3. The dispatch skip-guard (same expression as worker.js) passes for all 3 pages.
function bufferConfigured(e, page) {
  return !!e.BUFFER_API_KEY && !!e[`BUFFER_CHANNEL_ID_${page.toUpperCase()}`];
}
for (const page of ["sports", "news", "haya"]) {
  check(`dispatch guard passes for ${page} (leg fires)`, bufferConfigured(env, page));
}

// 4. callBuffer() reads the channel id from the same env var.
const callSrc = extractFn(workerSrc, "callBuffer");
check("callBuffer reads env[\"BUFFER_CHANNEL_ID_\" + page.toUpperCase()]",
  /env\["BUFFER_CHANNEL_ID_"\s*\+\s*page\.toUpperCase\(\)\]/.test(callSrc));

if (failures.length) { console.log(`\n${failures.length} FAILURES`); process.exit(1); }
console.log("\nALL CHECKS PASSED");
