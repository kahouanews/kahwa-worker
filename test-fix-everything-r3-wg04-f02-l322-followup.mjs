// test-fix-everything-r3-wg04-f02-l322-followup.mjs — wg04-F02 L322 follow-up (Round 3):
// PR #307 merged the EN-side re-slice (MATCH_TEAMS_EN L321: JS El Biar is
// شبيبه الابيار), but MATCH_TEAMS_AR L322 still held the old ids, so the two
// language legs produced different dedup keys for the same match — and
// correct-name Arabic stories matched nothing at all. Mostaganem was
// already split on main (EN ترجي مستغانم vs AR اتحاد مستغانم, #191).
// This test pins the L322 follow-up: 4 entries (El Biar men + women,
// Mostaganem men + women), phrase AND id, per the #195 AR-divergence
// assessment (round3/assess-195-ar-divergence.md).
// Run: node test-fix-everything-r3-wg04-f02-l322-followup.mjs [path-to-worker.js]
// (default: ./worker.js next to this file). Exit 0 = all pass.
// The test extracts the REAL matcher chain (MATCH_TEAMS_EN / MATCH_TEAMS_AR
// + MATCH_RESULT_EN/AR + normLatin/normArKey/toksLatin/toksAr + matchIndex +
// arTeamTokens/stripArTeamPrefix + isMatchStory + extractMatchTeams +
// extractMatchKey + arToLatinTeamMap) from the target worker.js bytes, so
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
  grabConstLine("MATCH_RESULT_EN"),
  grabConstLine("MATCH_RESULT_AR"),
  grabConstLine("normLatin"),
  grabConstLine("normArKey"),
  grabConstLine("toksLatin"),
  grabConstLine("toksAr"),
  grabConstLine("LATIN_FORCE"),
  "let _arTeamTokens = null;",
  "let _matchIndex = null;",
  "let _arToLatinTeam = null;",
  grabFunction("arTeamTokens"),
  grabFunction("stripArTeamPrefix"),
  grabFunction("matchIndex"),
  grabFunction("isMatchStory"),
  grabFunction("extractMatchTeams"),
  grabFunction("extractMatchKey"),
  grabFunction("arToLatinTeamMap"),
  "return { MATCH_TEAMS_EN, MATCH_TEAMS_AR, extractMatchTeams, extractMatchKey, arToLatinTeamMap };",
].join("\n");
const { MATCH_TEAMS_EN, MATCH_TEAMS_AR, extractMatchTeams, extractMatchKey, arToLatinTeamMap } = new Function(code)();

const tableEn = new Map(MATCH_TEAMS_EN);
const tableAr = new Map(MATCH_TEAMS_AR);
let pass = 0, fail = 0;
const check = (name, cond, extra = "") => {
  console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : "  >> " + extra));
  cond ? pass++ : fail++;
};
const show = (v) => v === null ? "null" : JSON.stringify(v);
const latinsOf = (ids) => {
  if (!Array.isArray(ids)) return [];
  const m = arToLatinTeamMap();
  return ids.map((id) => m.get(id)).filter(Boolean);
};

// --- Table assertions: the 4 L322 entries (phrase AND id) ---
check("L322: شبيبه الابيار (men)", tableAr.get("شبيبه الابيار") === "شبيبه الابيار", JSON.stringify(tableAr.get("شبيبه الابيار")));
check("L322: شبيبه الابيار للسيدات (women)", tableAr.get("شبيبه الابيار للسيدات") === "شبيبه الابيار للسيدات|w", JSON.stringify(tableAr.get("شبيبه الابيار للسيدات")));
check("L322: ترجي مستغانم (men)", tableAr.get("ترجي مستغانم") === "ترجي مستغانم", JSON.stringify(tableAr.get("ترجي مستغانم")));
check("L322: ترجي مستغانم للسيدات (women)", tableAr.get("ترجي مستغانم للسيدات") === "ترجي مستغانم للسيدات|w", JSON.stringify(tableAr.get("ترجي مستغانم للسيدات")));
check("L322: wrong value جمعيه الابيار is gone",
  ![...tableAr.values()].some((v) => v.includes("جمعيه الابيار")),
  JSON.stringify([...tableAr.entries()].filter(([, v]) => v.includes("جمعيه الابيار"))));
check("L322: wrong value اتحاد مستغانم is gone",
  ![...tableAr.values()].some((v) => v.includes("اتحاد مستغانم")),
  JSON.stringify([...tableAr.entries()].filter(([, v]) => v.includes("اتحاد مستغانم"))));
// --- Scope guard: other جمعيه/اتحاد clubs are different clubs, untouched ---
check("scope guard: جمعيه الشلف untouched (L322)", tableAr.get("جمعيه الشلف") === "جمعيه الشلف", JSON.stringify(tableAr.get("جمعيه الشلف")));
check("scope guard: اتحاد العاسمه untouched (L322)", tableAr.get("اتحاد العاسمه") === "اتحاد العاسمه", JSON.stringify(tableAr.get("اتحاد العاسمه")));
// --- L321 unchanged (already correct via #307) ---
check("L321 unchanged: js el biar still شبيبه الابيار", tableEn.get("js el biar") === "شبيبه الابيار", JSON.stringify(tableEn.get("js el biar")));
check("L321 unchanged: es mostaganem still ترجي مستغانم", tableEn.get("es mostaganem") === "ترجي مستغانم", JSON.stringify(tableEn.get("es mostaganem")));

// --- Live matcher: El Biar ---
check("AR correct-name El Biar pairs شبيبه الابيار",
  JSON.stringify(extractMatchTeams("فازت شبيبه الابيار على مولوديه الجسائر 2-0", "ar")) === JSON.stringify(["شبيبه الابيار", "مولوديه الجسائر"]),
  show(extractMatchTeams("فازت شبيبه الابيار على مولوديه الجسائر 2-0", "ar")));
check("AR correct-name El Biar key EQUALS EN key",
  extractMatchKey("فازت شبيبه الابيار على مولوديه الجسائر 2-0", "ar") === extractMatchKey("JS El Biar beat MC Alger 2-0", "en"),
  show(extractMatchKey("فازت شبيبه الابيار على مولوديه الجسائر 2-0", "ar")) + " vs " + show(extractMatchKey("JS El Biar beat MC Alger 2-0", "en")));
check("AR old-name El Biar no longer matches (wrong name, correctly unrecognized)",
  extractMatchKey("فازت جمعيه الابيار على مولوديه الجسائر 2-0", "ar") === null,
  show(extractMatchKey("فازت جمعيه الابيار على مولوديه الجسائر 2-0", "ar")));
check("AR correct-name El Biar ids resolve to 2 Latins (breaking scorer check)",
  latinsOf(extractMatchTeams("فازت شبيبه الابيار على مولوديه الجسائر 2-0", "ar")).length === 2,
  show(latinsOf(extractMatchTeams("فازت شبيبه الابيار على مولوديه الجسائر 2-0", "ar"))));
check("AR correct-name El Biar women key EQUALS EN women key",
  extractMatchKey("فازت شبيبه الابيار للسيدات على مولوديه الجسائر للسيدات 3-1", "ar") === extractMatchKey("JS El Biar Women beat MC Alger Women 3-1", "en"),
  show(extractMatchKey("فازت شبيبه الابيار للسيدات على مولوديه الجسائر للسيدات 3-1", "ar")) + " vs " + show(extractMatchKey("JS El Biar Women beat MC Alger Women 3-1", "en")));

// --- Live matcher: Mostaganem ---
check("AR correct-name Mostaganem pairs ترجي مستغانم",
  JSON.stringify(extractMatchTeams("فاز ترجي مستغانم على مولوديه الجسائر 1-0", "ar")) === JSON.stringify(["ترجي مستغانم", "مولوديه الجسائر"]),
  show(extractMatchTeams("فاز ترجي مستغانم على مولوديه الجسائر 1-0", "ar")));
check("AR correct-name Mostaganem key EQUALS EN key",
  extractMatchKey("فاز ترجي مستغانم على مولوديه الجسائر 1-0", "ar") === extractMatchKey("ES Mostaganem beat MC Alger 1-0", "en"),
  show(extractMatchKey("فاز ترجي مستغانم على مولوديه الجسائر 1-0", "ar")) + " vs " + show(extractMatchKey("ES Mostaganem beat MC Alger 1-0", "en")));
check("AR old-name Mostaganem no longer matches (wrong name, correctly unrecognized)",
  extractMatchKey("فاز اتحاد مستغانم على مولوديه الجسائر 1-0", "ar") === null,
  show(extractMatchKey("فاز اتحاد مستغانم على مولوديه الجسائر 1-0", "ar")));
check("AR correct-name Mostaganem ids resolve to 2 Latins (breaking scorer check)",
  latinsOf(extractMatchTeams("فاز ترجي مستغانم على مولوديه الجسائر 1-0", "ar")).length === 2,
  show(latinsOf(extractMatchTeams("فاز ترجي مستغانم على مولوديه الجسائر 1-0", "ar"))));
check("AR correct-name Mostaganem women key EQUALS EN women key",
  extractMatchKey("فاز ترجي مستغانم للسيدات على مولوديه الجسائر للسيدات 2-0", "ar") === extractMatchKey("ES Mostaganem Women beat MC Alger Women 2-0", "en"),
  show(extractMatchKey("فاز ترجي مستغانم للسيدات على مولوديه الجسائر للسيدات 2-0", "ar")) + " vs " + show(extractMatchKey("ES Mostaganem Women beat MC Alger Women 2-0", "en")));

// --- Registry simulation: EN post then AR post of the same match must collide ---
const reg = new Set([extractMatchKey("JS El Biar beat MC Alger 2-0", "en"), extractMatchKey("ES Mostaganem beat MC Alger 1-0", "en")]);
check("registry: AR El Biar key now hits EN-posted entry",
  reg.has(extractMatchKey("فازت شبيبه الابيار على مولوديه الجسائر 2-0", "ar")));
check("registry: AR Mostaganem key now hits EN-posted entry",
  reg.has(extractMatchKey("فاز ترجي مستغانم على مولوديه الجسائر 1-0", "ar")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
