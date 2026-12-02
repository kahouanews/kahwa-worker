// test-nim-eval-only-2026-12-02.mjs — trio Q7 (APPLY20, Opus + GPT-6.2):
// NIM_EVAL_ONLY is out of the live path. evalOnly legs are hard-excluded;
// the eval harness opts in by argument (includeEvalOnly: true), never by
// env. Uses the export-append pattern (as test-banned-names-2026-12-02.mjs).
// Run: node test-nim-eval-only-2026-12-02.mjs
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const src = readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const dir = mkdtempSync(join(tmpdir(), "nim-eval-test-"));
const file = join(dir, "worker-under-test.mjs");
writeFileSync(file, src + "\nexport { legAllowed };\n");
const { legAllowed } = await import(pathToFileURL(file).href);

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const nim = { id: "nim", rank: 26, evalOnly: true };
const plain = { id: "gemini", rank: 0 };

// Opus's three tests, as the legAllowed predicate:
check("live chain excludes rank 26 with no opts", legAllowed(nim) === false);
check("live chain still excludes rank 26 when the caller passes nothing extra", legAllowed(nim, {}) === false);
check("{ includeEvalOnly: true } includes rank 26, so the eval harness still works", legAllowed(nim, { includeEvalOnly: true }) === true);
check("a normal leg is allowed with no opts", legAllowed(plain) === true);
check("a normal leg is allowed with includeEvalOnly set", legAllowed(plain, { includeEvalOnly: true }) === true);

// GPT-6.2's regression guard, as a source-level assertion: no live-path
// code may gate on the env var anymore. The only functional mention left
// is warnLegacyEvalFlag (NIM_EVAL_ONLY !== undefined); comments may
// still name it.
check("no live-path gate on NIM_EVAL_ONLY !== \"true\" remains",
  (src.match(/NIM_EVAL_ONLY !== "true"/g) || []).length === 0);
check("no live-path gate on NIM_EVAL_ONLY === \"true\" remains",
  (src.match(/NIM_EVAL_ONLY === "true"/g) || []).length === 0);
check("the nim leg entry still carries evalOnly: true (rank 26)",
  src.includes('id: "nim", rank: 26, status: "legacy", kind: "openai", evalOnly: true'));
check("the one-time legacy-flag warning exists",
  src.includes("NIM_EVAL_ONLY is ignored; eval-only legs are never live. Delete it."));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
