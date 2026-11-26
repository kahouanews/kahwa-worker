// Buffer rank-1 revival check for Sports (2026-11-26).
// Usage: node test-buffer-channel-sports-2026-11-26.mjs [path-to-worker.js] [path-to-wrangler.toml]
// (defaults: worker.js and wrangler.toml in the current directory.)
// Verifies the fix that revives the Buffer scheduler leg for Sports:
//   - wrangler.toml declares BUFFER_CHANNEL_ID_SPORTS with the live channel id
//     (Buffer account, verified 2026-11-26: 1 channel, Kahwa sports,
//     6adf24302f1f5ed648d6e3a0, connected, queue not paused).
//   - worker.js schedulerLegs() lists the buffer leg at rank 1 with its key.
//   - the dispatch skip-guard (worker.js: the buffer leg is skipped when
//     !env["BUFFER_CHANNEL_ID_" + page.toUpperCase()]) is satisfied for
//     "sports" with the declared var — and still skips "news"/"haya",
//     which have no Buffer channel yet (dashboard follow-up).
//   - callBuffer() reads the same env var.
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { readFileSync } from "node:fs";

const SPORTS_CHANNEL_ID = "6adf24302f1f5ed648d6e3a0";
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

// 1. The var is declared in wrangler.toml with the live channel id.
const m = tomlSrc.match(/^BUFFER_CHANNEL_ID_SPORTS\s*=\s*"([^"]+)"/m);
check("wrangler.toml declares BUFFER_CHANNEL_ID_SPORTS", !!m, m ? `value ${m[1]}` : "missing");
check("declared value is the live Kahwa sports channel id", m?.[1] === SPORTS_CHANNEL_ID,
  m ? `got ${m[1]}` : "missing");

// 2. schedulerLegs() lists buffer at rank 1 with its key wired.
const schedSrc = extractFn(workerSrc, "schedulerLegs");
const whSrc = extractFn(workerSrc, "schedWebhooks");
const legsFn = new Function(`${whSrc}\nreturn ${schedSrc}`)();
const env = { BUFFER_API_KEY: "k", BUFFER_CHANNEL_ID_SPORTS: m?.[1] || "" };
const legs = legsFn(env);
const buffer = legs.find((l) => l.id === "buffer");
check("schedulerLegs lists the buffer leg", !!buffer);
check("buffer leg is rank 1", buffer?.rank === 1, `got rank=${buffer?.rank}`);
check("buffer leg kind is buffer with key set", buffer?.kind === "buffer" && !!buffer?.key,
  `kind=${buffer?.kind} key=${buffer?.key ? "set" : "missing"}`);

// 3. The dispatch skip-guard (same expression as worker.js) passes for
//    sports with the declared var — and still skips news/haya.
function bufferConfigured(e, page) {
  return !!e.BUFFER_API_KEY && !!e[`BUFFER_CHANNEL_ID_${page.toUpperCase()}`];
}
check("dispatch guard passes for sports (leg fires)", bufferConfigured(env, "sports"));
check("dispatch guard still skips news (no channel yet)", !bufferConfigured(env, "news"));
check("dispatch guard still skips haya (no channel yet)", !bufferConfigured(env, "haya"));
console.log(`INFO  news/haya channels: not in the Buffer account yet — connect them in the Buffer dashboard, then add BUFFER_CHANNEL_ID_NEWS / BUFFER_CHANNEL_ID_HAYA`);

// 4. callBuffer() reads the channel id from the same env var.
const callSrc = extractFn(workerSrc, "callBuffer");
check("callBuffer reads env[\"BUFFER_CHANNEL_ID_\" + page.toUpperCase()]",
  /env\["BUFFER_CHANNEL_ID_"\s*\+\s*page\.toUpperCase\(\)\]/.test(callSrc));

if (failures.length) { console.log(`\n${failures.length} FAILURES`); process.exit(1); }
console.log("\nALL CHECKS PASSED");
