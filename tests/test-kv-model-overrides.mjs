#!/usr/bin/env node
// Test — kahwa-worker model auto-updater (KV-driven model resolution).
// Repo copy of qwen4-auto-switch-2026-11-16/harness/harness.js, converted to
// ESM (.mjs, repo test convention) and reading ../worker.js.
// Extracts llmLegs + loadModelOverrides from ../worker.js and tests them
// against a stubbed env/KV. No network, no live state.
// Run: node tests/test-kv-model-overrides.mjs   (expect "=== DONE: 24 passed, 0 failed ===")
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.join(__dirname, "..", "worker.js"), "utf8");

// --- extract the functions under test ------------------------------------
function extractFn(src, startMarker) {
  const i = src.indexOf(startMarker);
  if (i < 0) throw new Error("marker not found: " + startMarker);
  // find the matching closing brace of the function body
  let depth = 0, j = src.indexOf("{", i);
  if (j < 0) throw new Error("no { after " + startMarker);
  for (; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}") { depth--; if (depth === 0) { j++; break; } }
  }
  return src.slice(i, j);
}
const llmLegsSrc = extractFn(SRC, "function llmLegs(env, overrides)");
const loadOvSrc = extractFn(SRC, "async function loadModelOverrides(env)");
const keyMatch = SRC.match(/const LLM_MODELS_KEY = "([^"]+)";/);
if (!keyMatch) throw new Error("LLM_MODELS_KEY not found");
const KEY = keyMatch[1];
const KEY_DECL = `const LLM_MODELS_KEY = ${JSON.stringify(KEY)};`;

// llmLegs references `log` only in comments; loadModelOverrides uses none.
// Evaluate in a sandbox with a stub `log`.
const log = () => {};
const sandbox = { log };
const factory = new Function("log", `${KEY_DECL}\n${llmLegsSrc}\n${loadOvSrc}\nreturn { llmLegs, loadModelOverrides };`);
const { llmLegs, loadModelOverrides } = factory(log);

// --- stub env / KV ---------------------------------------------------------
function makeEnv(vars, kvMap) {
  const store = new Map(Object.entries(kvMap || {}));
  return {
    ...vars,
    KAHWA_STATE: {
      get: async (k) => (store.has(k) ? store.get(k) : null),
      put: async (k, v) => { store.set(k, v); },
    },
    _store: store,
  };
}
const BASE_VARS = {
  LLM_GROQ_MODEL: "qwen/qwen3.8-27b",
  LLM_OVH_MODEL: "Qwen3.8-27B",
  LLM_OPENROUTER_MODEL: "baidu/ernie-5.5-flash-preview:free",
  LLM_GEMINI_FLASHLITE_MODEL: "gemini-3.5-flash-lite",
  // No LLM_GEMINI_GEMMA_MODEL: the gemini-gemma leg was REMOVED
  // 2026-11-18 (owner order — cancelled, weaker than the main brain,
  // no automatic role), so no var feeds it anymore.
  LLM_FANAR_MODEL: "Fanar-C-2-27B",
  LLM_ZAI_MODEL: "glm-4.7-flash",
  LLM_WORKERS_AI_MODEL: "@cf/openai/gpt-oss-120b",
  LLM_BAZAARLINK_MODEL: "qwen/qwen3.7-flash",
  LLM_NIM_MODEL: "deepseek-ai/deepseek-v4.1-flash",
  GROQ_API_KEY: "k", GEMINI_API_KEY: "k", FANAR_API_KEY: "k", ZAI_API_KEY: "k",
  OPENROUTER_API_KEY: "k", BAZAARLINK_API_KEY: "k", NIM_API_KEY: "k",
  LLM7_API_KEY: "k", DAHL_API_KEY: "k", INFERX_API_KEY: "k", ZRO_API_KEY: "k",
};
const modelOf = (legs, id) => (legs.find((l) => l.id === id) || {}).model;
const EXPECTED_DEFAULTS = {
  "gemini-flashlite": "gemini-3.5-flash-lite",
  // No "gemini-gemma": the leg was REMOVED 2026-11-18 (owner order);
  // live llmLegs has 20 legs and no gemini-gemma (T13 pins the removal).
  "fanar": "Fanar-C-2-27B",
  "zai": "glm-4.7-flash",
  "workers-ai": "@cf/openai/gpt-oss-120b",
  "groq-120b": "openai/gpt-oss-120b",
  "groq-qwen": "qwen/qwen3.8-27b",
  "groq-20b": "openai/gpt-oss-20b",
  "ovh": "Qwen3.8-27B",
  "llm7": "",
  "dahl": "",
  "inferx": "",
  "zro": "",
  "openrouter": "baidu/ernie-5.5-flash-preview:free",
  "bazaarlink": "qwen/qwen3.7-flash",
  "nim": "deepseek-ai/deepseek-v4.1-flash",
};

// --- tests -----------------------------------------------------------------
let passed = 0, failed = 0;
function t(name, cond, extra) {
  if (cond) { passed++; console.log("PASS " + name); }
  else { failed++; console.log("FAIL " + name + (extra ? " — " + extra : "")); }
}
function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

(async () => {
  // T1: no KV binding -> pinned defaults for all 15 legs.
  {
    const env = { ...BASE_VARS }; // no KAHWA_STATE
    const ov = await loadModelOverrides(env);
    t("T1 loadModelOverrides no-KV -> {}", eq(ov, {}));
    const legs = llmLegs(env, ov);
    const bad = Object.entries(EXPECTED_DEFAULTS).filter(([id, m]) => modelOf(legs, id) !== m);
    t("T1 llmLegs no-KV -> all 15 pinned defaults", bad.length === 0, JSON.stringify(bad));
  }
  // T2: KV present but key missing -> pinned defaults.
  {
    const env = makeEnv(BASE_VARS, {});
    const ov = await loadModelOverrides(env);
    t("T2 missing key -> {}", eq(ov, {}));
    const legs = llmLegs(env, ov);
    t("T2 defaults intact", modelOf(legs, "groq-qwen") === "qwen/qwen3.8-27b" && modelOf(legs, "ovh") === "Qwen3.8-27B");
  }
  // T3: Qwen overrides -> only those two legs change; everything else identical.
  {
    const env = makeEnv(BASE_VARS, { [KEY]: JSON.stringify({ "groq-qwen": "qwen/qwen4-27b", "ovh": "Qwen4-27B" }) });
    const ov = await loadModelOverrides(env);
    t("T3 overrides parsed", eq(ov, { "groq-qwen": "qwen/qwen4-27b", "ovh": "Qwen4-27B" }));
    const legs = llmLegs(env, ov);
    t("T3 groq-qwen switched", modelOf(legs, "groq-qwen") === "qwen/qwen4-27b");
    t("T3 ovh switched", modelOf(legs, "ovh") === "Qwen4-27B");
    const others = Object.entries(EXPECTED_DEFAULTS).filter(([id]) => id !== "groq-qwen" && id !== "ovh");
    const bad = others.filter(([id, m]) => modelOf(legs, id) !== m);
    t("T3 other 13 legs unchanged", bad.length === 0, JSON.stringify(bad));
  }
  // T4: malformed JSON -> {} -> defaults.
  {
    const env = makeEnv(BASE_VARS, { [KEY]: "{not json" });
    const ov = await loadModelOverrides(env);
    t("T4 malformed JSON -> {}", eq(ov, {}));
  }
  // T5: non-object JSON (array / string / number) -> {}.
  {
    for (const raw of ['["qwen/qwen4-27b"]', '"qwen/qwen4-27b"', "42", "null"]) {
      const env = makeEnv(BASE_VARS, { [KEY]: raw });
      const ov = await loadModelOverrides(env);
      t("T5 non-object " + raw + " -> {}", eq(ov, {}));
    }
  }
  // T6: empty-string / non-string values ignored; _meta ignored.
  {
    const env = makeEnv(BASE_VARS, { [KEY]: JSON.stringify({
      "groq-qwen": "  ", "ovh": 123, "gemini-flashlite": null,
      "_meta": { "ovh": { "at": "2026-11-16", "src": "ovh-models" } },
      "nim": "deepseek-ai/deepseek-v4.1-flash-2",
    }) });
    const ov = await loadModelOverrides(env);
    t("T6 only valid string kept (+_meta dropped)", eq(ov, { "nim": "deepseek-ai/deepseek-v4.1-flash-2" }));
    const legs = llmLegs(env, ov);
    t("T6 nim switched, groq-qwen/ovh/flashlite unchanged",
      modelOf(legs, "nim") === "deepseek-ai/deepseek-v4.1-flash-2" &&
      modelOf(legs, "groq-qwen") === "qwen/qwen3.8-27b" &&
      modelOf(legs, "ovh") === "Qwen3.8-27B" &&
      modelOf(legs, "gemini-flashlite") === "gemini-3.5-flash-lite");
  }
  // T7: unknown leg id ignored (no leg gets it, no crash).
  {
    const env = makeEnv(BASE_VARS, { [KEY]: JSON.stringify({ "not-a-leg": "some/model", "ovh": "Qwen4-27B" }) });
    const ov = await loadModelOverrides(env);
    t("T7 unknown leg id kept in map (inert)", ov["not-a-leg"] === "some/model");
    const legs = llmLegs(env, ov);
    t("T7 ovh switched, no leg named not-a-leg", modelOf(legs, "ovh") === "Qwen4-27B" && !legs.some((l) => l.id === "not-a-leg"));
  }
  // T8: hardcoded leg override (groq-120b) + empty-default leg override (openrouter beats the var).
  {
    const env = makeEnv(BASE_VARS, { [KEY]: JSON.stringify({ "groq-120b": "openai/gpt-oss-120b-2", "openrouter": "qwen/qwen4-27b:free" }) });
    const legs = llmLegs(env, await loadModelOverrides(env));
    t("T8 groq-120b hardcoded override", modelOf(legs, "groq-120b") === "openai/gpt-oss-120b-2");
    t("T8 openrouter override beats deployed var", modelOf(legs, "openrouter") === "qwen/qwen4-27b:free");
  }
  // T9: rank order unchanged with overrides.
  {
    const env = makeEnv(BASE_VARS, { [KEY]: JSON.stringify({ "ovh": "Qwen4-27B", "nim": "x/y" }) });
    const a = llmLegs(env, {}).map((l) => l.id);
    const b = llmLegs(env, await loadModelOverrides(env)).map((l) => l.id);
    t("T9 rank order identical", eq(a, b), a.join(",") + " vs " + b.join(","));
  }
  // T10: KV get throws -> {} (fail-closed).
  {
    const env = { ...BASE_VARS, KAHWA_STATE: { get: async () => { throw new Error("boom"); }, put: async () => {} } };
    const ov = await loadModelOverrides(env);
    t("T10 KV throw -> {}", eq(ov, {}));
  }
  // T11: override value is trimmed.
  {
    const env = makeEnv(BASE_VARS, { [KEY]: JSON.stringify({ "ovh": "  Qwen4-27B  " }) });
    const ov = await loadModelOverrides(env);
    t("T11 value trimmed", ov["ovh"] === "Qwen4-27B");
  }
  // T12: empty map {} in KV -> no overrides.
  {
    const env = makeEnv(BASE_VARS, { [KEY]: "{}" });
    const ov = await loadModelOverrides(env);
    t("T12 {} -> {}", eq(ov, {}));
  }
  // T13: gemini-gemma is GONE from the live table (REMOVED 2026-11-18,
  // owner order — cancelled, weaker than the main brain, no automatic
  // role). A KV override naming it must stay inert: no leg carries it.
  {
    const env = makeEnv(BASE_VARS, { [KEY]: JSON.stringify({ "gemini-gemma": "gemma-4-31b-it" }) });
    const legs = llmLegs(env, await loadModelOverrides(env));
    t("T13 gemini-gemma removed: no such leg", !legs.some((l) => l.id === "gemini-gemma"),
      legs.map((l) => l.id).join(","));
  }

  console.log(`=== DONE: ${passed} passed, ${failed} failed ===`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("HARNESS CRASH:", e); process.exit(2); });
