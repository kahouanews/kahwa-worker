// Functional test for the kahwa-worker LLM leg table (llmLegs()).
// Usage: node test_worker_legs.mjs <path-to-worker.js> [...]
// (At least one path is REQUIRED: with no argument the check loop
// runs zero times and prints "ALL CHECKS PASSED" while asserting
// nothing — the vacuous pass the first Q-071 pass recorded.)
// Extracts llmLegs() from the file, runs it against a fake env with every
// key/flag/var set, and asserts the reordered chain (2026-11-13 llm-chain audit):
//   - head: gemini-flashlite (rank 0), fanar (rank 2) — gemini-gemma
//     was REMOVED 2026-11-18 (owner order, cancelled)
//   - nim demoted to the LAST position (rank 26, legacy); cohere was
//     REMOVED 2026-11-14 (dormant-legs package) — "ranks are not renumbered"
//   - no Groq Llama leg (llama-3.1/llama-3.3 moved to Enterprise 2026-08-16)
//   - no retiring Cloudflare Workers AI model (20 Nov 2026 retirement list)
//   - all 20 legs present, ranks unique
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { readFileSync } from "node:fs";

const RETIRING_CF = [
  "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b", "@cf/deepseek-ai/deepseek-v4-pro-0813",
  "@cf/deepseek-ai/deepseek-v4-flash-0731", "@cf/qwen/qwq-32b", "@cf/qwen/qwen3-30b-a3b-fp8",
  "@cf/moonshotai/kimi-k2.6", "@cf/moonshotai/kimi-k2.7-code", "@cf/zai-org/glm-5.2",
  "@cf/zai-org/glm-5.3-flash", "@cf/meta-llama/llama-2-7b-chat-hf-lora",
  "@cf/google/gemma-2b-it-lora", "@cf/google/gemma-7b-it-lora",
  "@cf/meta/llama-3.1-8b-instruct-fp8", "@cf/meta/llama-3.2-1b-instruct",
  "@cf/meta/llama-3.2-3b-instruct", "@cf/nvidia/nemotron-3-120b-a12b",
  "@cf/myshell-ai/melotts",
];

function extractLlmsLegs(src) {
  // Signature carries the overrides param (llmLegs(env, overrides));
  // match the function name + open paren, not a fixed parameter list.
  const start = src.indexOf("function llmLegs(");
  if (start < 0) throw new Error("llmLegs() not found");
  let i = src.indexOf("{", start);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") { depth--; if (depth === 0) return src.slice(start, j + 1); }
  }
  throw new Error("unbalanced braces in llmLegs()");
}

function fakeEnv() {
  // Every key set, every test flag on, every var set: the full 20-leg table.
  return {
    GEMINI_API_KEY: "k", FANAR_API_KEY: "k", NIM_API_KEY: "k", ZAI_API_KEY: "k",
    GROQ_API_KEY: "k", MISTRAL_API_KEY: "k", LLM7_API_KEY: "k", DAHL_API_KEY: "k",
    INFERX_API_KEY: "k", ZRO_API_KEY: "k", OPENROUTER_API_KEY: "k", COHERE_API_KEY: "k",
    BEATAPI_API_KEY: "k", BAZAARLINK_API_KEY: "k", OVH_API_KEY: "k",
    FANAR_TEST_ENABLED: "true", ZAI_TEST_ENABLED: "true", OVH_TEST_ENABLED: "true",
    LLM_DAHL_ENDPOINT: "https://inference.dahl.global/v1/chat/completions",
    LLM_DAHL_MODEL: "zai-org/GLM-5.3-Flash",
    LLM_INFERX_ENDPOINT: "https://inferx.example/v1/chat/completions", LLM_INFERX_MODEL: "m",
    LLM_ZRO_ENDPOINT: "https://zro.example/v1/chat/completions", LLM_ZRO_MODEL: "m",
    LLM_LLM7_MODEL: "m", LLM_OPENROUTER_MODEL: "google/gemma-4-31b-it:free",
    LLM_BEATAPI_ENDPOINT: "https://beatapi.example/v1/chat/completions", LLM_BEATAPI_MODEL: "m",
  };
}

const failures = [];
function check(name, cond, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!cond) failures.push(name);
}

if (process.argv.length < 3) {
  console.error("usage: node test_worker_legs.mjs <path-to-worker.js> [...]");
  console.error("refusing to run with no worker.js path: zero checks would pass vacuously.");
  process.exit(1);
}
for (const path of process.argv.slice(2)) {
  console.log(`\n== ${path} ==`);
  const src = readFileSync(path, "utf8");
  const fn = new Function("return " + extractLlmsLegs(src))();
  const legs = fn(fakeEnv());
  const ids = legs.map((l) => l.id);
  const byId = Object.fromEntries(legs.map((l) => [l.id, l]));

  check("20 legs", legs.length === 20, `got ${legs.length}: ${ids.join(",")}`);
  check("head is gemini-flashlite, fanar", ids[0] === "gemini-flashlite" && ids[1] === "fanar"
    && byId["gemini-flashlite"]?.rank === 0 && byId.fanar?.rank === 2,
    `got ${ids.slice(0, 2).join(",")} ranks=${byId["gemini-flashlite"]?.rank},${byId.fanar?.rank}`);
  check("gemini-gemma is gone (removed 2026-11-18, owner order)", !ids.includes("gemini-gemma"),
    `got ${ids.join(",")}`);
  check("ranks unique", new Set(legs.map((l) => l.rank)).size === legs.length,
    `ranks: ${legs.map((l) => l.rank).join(",")}`);
  check("nim is last (rank 26, legacy)", ids[ids.length - 1] === "nim" && byId.nim?.rank === 26 && byId.nim?.status === "legacy",
    `got ${ids.slice(-2).join(",")} rank=${byId.nim?.rank} status=${byId.nim?.status}`);
  check("cohere is gone (removed 2026-11-14, dormant-legs package)", !ids.includes("cohere"),
    `got ${ids.slice(-2).join(",")}`);
  check("no Groq Llama leg", !legs.some((l) => /llama-3\.[13]/i.test(l.model || "")),
    `models: ${legs.map((l) => l.model || "").filter(Boolean).join(" | ")}`);
  const cfModels = legs.map((l) => l.model || "").filter((m) => m.startsWith("@cf/"));
  check("no retiring @cf/ model", !cfModels.some((m) => RETIRING_CF.includes(m)),
    `@cf/ models wired: ${cfModels.join(",") || "(none)"}`);
  check("workers-ai leg is gpt-oss-120b (safe)", byId["workers-ai"]?.model === "@cf/openai/gpt-oss-120b",
    `got ${byId["workers-ai"]?.model}`);
  check("groq legs are gpt-oss/qwen only",
    ["groq-120b", "groq-qwen", "groq-20b"].every((id) => byId[id]) &&
    byId["groq-120b"]?.model === "openai/gpt-oss-120b" &&
    byId["groq-qwen"]?.model === "qwen/qwen3.8-27b" &&
    byId["groq-20b"]?.model === "openai/gpt-oss-20b");
  check("zai leg is glm-4.7-flash (free, not glm-5.3)", byId.zai?.model === "glm-4.7-flash",
    `got ${byId.zai?.model}`);
}

if (failures.length) { console.log(`\n${failures.length} FAILURES`); process.exit(1); }
console.log("\nALL CHECKS PASSED");
