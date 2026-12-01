// test-fix-everything-r3-wg04-f02.mjs — wg04-F02 re-slice (Round 3):
// "JS El Biar" rendered as "جمعيه الابيار" (Association) in live
// worker.js MATCH_TEAMS_EN (L321). The club is Jeunesse Sportive
// d'El Biar — JS = Jeunesse = شبيبه (worker.js stripped orthography,
// cf. "js kabylie" -> "شبيبه القبائل"). Re-sliced from worker #195
// (goalbot-worker.js fork, dirty) onto live worker.js.
// Run: node test-fix-everything-r3-wg04-f02.mjs [path-to-worker.js]
// (default: ./worker.js next to this file). Exit 0 = all pass.
// The test extracts the REAL extractMatchTeams chain (MATCH_TEAMS_EN /
// MATCH_TEAMS_AR + normLatin/normArKey/toksLatin/toksAr + matchIndex +
// arTeamTokens/stripArTeamPrefix) from the target worker.js bytes, so
// it verifies the live matcher, not a copy of the table.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const target = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), "worker.js");
const src = readFileSync(target, "utf8");

function braceBlock(srcText, startIdx) {
  // startIdx points at the opening "{"; returns the block incl. braces.
  let depth = 0, i = startIdx;
  for (; i < srcText.length; i++) {
    const c = srcText[i];
    if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) return srcText.slice(startIdx, i + 1); }
  }
  throw new Error("unbalanced braces from " + startIdx);
}
function grabConstLine(name) {
  const m = src.match(new RegExp("^const " + name + " = .*;$", "m"));
  if (!m) throw new Error("const " + name + " not found");
  return m[0];
}
function grabFunction(name) {
  const re = new RegExp("function " + name + "\\(");
  const m = re.exec(src);
  if (!m) throw new Error("function " + name + " not found");
  const open = src.indexOf("{", m.index);
  return "function " + name + src.slice(m.index + ("function " + name).length, open) + " " + braceBlock(src, open);
}

const code = [
  grabConstLine("MATCH_TEAMS_EN"),
  grabConstLine("MATCH_TEAMS_AR"),
  grabConstLine("normLatin"),
  grabConstLine("normArKey"),
  grabConstLine("toksLatin"),
  grabConstLine("toksAr"),
  "let _arTeamTokens = null;",
  "let _matchIndex = null;",
  grabFunction("arTeamTokens"),
  grabFunction("stripArTeamPrefix"),
  grabFunction("matchIndex"),
  grabFunction("extractMatchTeams"),
  "return { MATCH_TEAMS_EN, extractMatchTeams };",
].join("\n");
const { MATCH_TEAMS_EN, extractMatchTeams } = new Function(code)();

const table = new Map(MATCH_TEAMS_EN);
let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra));
  cond ? pass++ : fail++;
};

check("js el biar renders as شبيبه الابيار", table.get("js el biar") === "شبيبه الابيار", JSON.stringify(table.get("js el biar")));
check("js el biar women renders as شبيبه الابيار للسيدات|w", table.get("js el biar women") === "شبيبه الابيار للسيدات|w", JSON.stringify(table.get("js el biar women")));
check("js women alias renders as شبيبه الابيار للسيدات|w", table.get("js women") === "شبيبه الابيار للسيدات|w", JSON.stringify(table.get("js women")));
check("wrong value جمعيه الابيار is gone from MATCH_TEAMS_EN",
  ![...table.values()].some((v) => v.includes("جمعيه الابيار")),
  JSON.stringify([...table.entries()].filter(([, v]) => v.includes("جمعيه الابيار"))));
const pair = extractMatchTeams("JS El Biar beat MC Alger 2-0", "en");
check("live matcher: EN 'JS El Biar beat MC Alger 2-0' pairs شبيبه الابيار",
  Array.isArray(pair) && pair.includes("شبيبه الابيار") && pair.includes("مولوديه الجسائر"), JSON.stringify(pair));
const pairW = extractMatchTeams("JS El Biar Women beat MC Alger Women 3-1", "en");
check("live matcher: EN women's pair uses شبيبه الابيار للسيدات|w",
  Array.isArray(pairW) && pairW.includes("شبيبه الابيار للسيدات|w"), JSON.stringify(pairW));
check("regression guard: es mostaganem still ترجي مستغانم (#191)", table.get("es mostaganem") === "ترجي مستغانم", JSON.stringify(table.get("es mostaganem")));
const pairM = extractMatchTeams("ES Mostaganem beat MC Alger 1-0", "en");
check("live matcher: ES Mostaganem still pairs ترجي مستغانم",
  Array.isArray(pairM) && pairM.includes("ترجي مستغانم"), JSON.stringify(pairM));
check("JS = شبيبه pattern still holds (js kabylie)", table.get("js kabylie") === "شبيبه القبائل", JSON.stringify(table.get("js kabylie")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
