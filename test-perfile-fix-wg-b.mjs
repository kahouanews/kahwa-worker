// test-perfile-fix-wg-b.mjs — regression tests for per-file fix wave cluster fix-wg-b.
// Covers 7 trio briefs in goalbot-worker.js (worker copy):
//   wg06-F01  save() strips only ONE trailing qualifier -> duplicated qualifier on cache restore
//   wg06-F02  arwiki-search word-count cap counts hyphenated Latin names wrongly (PSG, Saint-Étienne)
//   wg06-F03  gemName arabicOrigin classifier misses tariq/tarek/yusuf/samir/abdullah -> corrupts spelling
//   wg08-F01  ESPN_FALLBACK_LG mis-maps CAF Champions League, drops UEFA Europa Conference League
//   wg08-F02  ESPN fallback renders a double apostrophe for stoppage-time goals ("90'+5'")
//   wg08-F03  eval() used to sort goal minutes in scorersBlock
//   wg08-L450-F01  espnScorersFallback queries only today's scoreboard (cross-midnight gap)
// Run: node test-perfile-fix-wg-b.mjs   (exit 0 = all pass; network is fully stubbed)
import { readFileSync } from "node:fs";
import { resolveNames, scorersBlock, espnScorersFallback } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- mock KV ----------
const makeEnv = (voice) => {
  const kv = new Map();
  const env = {
    STATE: {
      get: async (k, type) => { const v = kv.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { kv.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    },
    _kv: kv,
  };
  if (voice) { env.VOICE = voice; env.VOICE_TOKEN = "test-token"; }
  return env;
};

// ---------- stubbed network ----------
// enwiki langlink pages (F01 + F02 control); everything else on enwiki = no pages.
const ENWIKI = {
  "Liechtenstein U21": "ليختنشتاين تحت 21 سنة للسيدات",
  "Faroe Islands U21": "جزر فارو للسيدات تحت 21 سنة",
  "Al-Okhdood": "الأخدود",
};
const ymdOf = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const TODAY = ymdOf(new Date());
const YESTERDAY = ymdOf(new Date(Date.now() - 86400000));
const fetchedUrls = [];
// Scoreboard scenario, set per test: { [dates]: events[] }
let scoreboardByDate = {};
let summaryByEvent = {};
const jsonResp = (obj) => ({ ok: true, json: async () => obj });
globalThis.fetch = async (url) => {
  const u = String(url);
  fetchedUrls.push(u);
  if (u.includes("en.wikipedia.org")) {
    const titles = decodeURIComponent((u.split("titles=")[1] || "").split("&")[0]).split("|");
    const pages = [];
    for (const t of titles) if (ENWIKI[t]) pages.push({ title: t, langlinks: [{ title: ENWIKI[t] }], pageprops: { "wikibase-shortdesc": "national football team" } });
    return jsonResp({ query: { pages } });
  }
  if (u.includes("wikidata.org") && u.includes("wbsearchentities")) return jsonResp({ search: [] });
  if (u.includes("ar.wikipedia.org")) {
    if (u.includes("Saint-Gilloise")) return jsonResp({ query: { search: [{ title: "رويال يونيون سانت جيلواز" }] } });
    return jsonResp({ query: { search: [] } });
  }
  if (u.includes("fotmob.com")) return jsonResp({});
  if (u.includes("site.api.espn.com") && u.includes("/scoreboard?")) {
    const dates = (u.split("dates=")[1] || "").split("&")[0];
    return jsonResp({ events: scoreboardByDate[dates] || [] });
  }
  if (u.includes("site.api.espn.com") && u.includes("/summary?event=")) {
    const id = (u.split("event=")[1] || "").split("&")[0];
    return jsonResp({ header: { competitions: [{ details: summaryByEvent[id] || [] }] } });
  }
  return jsonResp({});
};

// Gemini stub: returns the correct Arabic spelling for the Latin name in the prompt.
const GEMINI_AR = {
  "Tariq Lamptey": "طارق لامبتي",
  "Tarek Hamed": "طارق حامد",
  "Abdullah Hamdan": "عبد الله حمدان",
  "Samir Nasri": "سمير نصري",
  "Yusuf Demir": "يوسف ديمير",
  "Test Person": "تصت بيرصون", // deliberately emphatic: a European name, so the flattening must still fire
};
const voice = { fetch: async (_url, opts) => {
  const q = JSON.parse(opts.body).contents[0].parts[0].text;
  const latin = Object.keys(GEMINI_AR).find((n) => q.includes(`"${n}"`));
  return jsonResp({ candidates: [{ content: { parts: [{ text: latin ? GEMINI_AR[latin] : "" }] } }] });
} };

// ---------- wg06-F01: save() strips ALL trailing qualifiers ----------
// NM_BUDGET is module-level (5 per process): this file's step-2 misses are
// F02 (1) + F03 main (4) = 5. F01 resolves via enwiki (step 1, no budget).
{
  const env = makeEnv();
  const r1 = await resolveNames(["TLiechtenstein U21 Women", "TFaroe Islands U21 Women"], env);
  check("wg06-F01: double-qualified name resolves via enwiki",
    r1.got["TLiechtenstein U21 Women"] === "ليختنشتاين تحت 21 سنة للسيدات" && r1.how["TLiechtenstein U21 Women"] === "enwiki",
    JSON.stringify(r1.got));
  check("wg06-F01: cache holds the BARE name (both qualifiers stripped)",
    env._kv.get("t3:liechtenstein") === "ليختنشتاين", "stored=" + JSON.stringify(env._kv.get("t3:liechtenstein")));
  check("wg06-F01: reversed qualifier order also strips fully",
    env._kv.get("t3:faroe islands") === "جزر فارو", "stored=" + JSON.stringify(env._kv.get("t3:faroe islands")));
  const r2 = await resolveNames(["TLiechtenstein U21 Women", "TFaroe Islands U21 Women"], env);
  const again = r2.got["TLiechtenstein U21 Women"];
  check("wg06-F01: cache restore yields the exact resolved name, no duplication",
    again === "ليختنشتاين تحت 21 سنة للسيدات" && r2.how["TLiechtenstein U21 Women"] === "cache",
    "restored=" + JSON.stringify(again));
  check("wg06-F01: restored name has each qualifier exactly once",
    (again.match(/تحت 21 سنة/g) || []).length === 1 && (again.match(/للسيدات/g) || []).length === 1, again);
}

// ---------- wg06-F02: hyphen-aware word-count cap ----------
// "Royale Union Saint-Gilloise" is NOT in the dict; its Arabic form needs 4 words
// while the Latin name has 3 whitespace words (4 hyphen-aware tokens).
{
  const env = makeEnv();
  const r = await resolveNames(["TRoyale Union Saint-Gilloise"], env);
  check("wg06-F02: hyphenated team accepted from arwiki-search",
    r.got["TRoyale Union Saint-Gilloise"] === "رويال يونيون سانت جيلواز" && r.how["TRoyale Union Saint-Gilloise"] === "arwiki-search",
    JSON.stringify(r.got) + " how=" + JSON.stringify(r.how));
  const env2 = makeEnv();
  const r2 = await resolveNames(["TAl-Okhdood"], env2);
  check("wg06-F02 control: ordinary name still resolves via enwiki",
    r2.got["TAl-Okhdood"] === "الأخدود" && r2.how["TAl-Okhdood"] === "enwiki", JSON.stringify(r2.got));
}

// ---------- wg06-F03: arabicOrigin classifier ----------
// Four corruption cases from the brief (all four reach Gemini; none is in the dict).
{
  const env = makeEnv(voice);
  const r = await resolveNames(["PTariq Lamptey", "PTarek Hamed", "PAbdullah Hamdan", "PSamir Nasri"], env);
  check("wg06-F03: Tariq Lamptey keeps طارق (not تارق)", r.got["PTariq Lamptey"] === "طارق لامبتي", JSON.stringify(r.got["PTariq Lamptey"]));
  check("wg06-F03: Tarek Hamed keeps طارق حامد (not تارق هامد)", r.got["PTarek Hamed"] === "طارق حامد", JSON.stringify(r.got["PTarek Hamed"]));
  check("wg06-F03: Abdullah Hamdan keeps حمدان (not همدان)", r.got["PAbdullah Hamdan"] === "عبد الله حمدان", JSON.stringify(r.got["PAbdullah Hamdan"]));
  check("wg06-F03: Samir Nasri keeps نصري (not نسري)", r.got["PSamir Nasri"] === "سمير نصري", JSON.stringify(r.got["PSamir Nasri"]));
}
// Yusuf + the European-substitution control run against a FRESH module instance
// (fresh NM_BUDGET — the main instance's 5-miss budget is spent by F02+F03 above).
{
  const fresh = await import("./goalbot-worker.js?wg-b-fresh=1");
  const env = makeEnv(voice);
  const r = await fresh.resolveNames(["PYusuf Demir", "PTest Person"], env);
  check("wg06-F03: Yusuf Demir kept as يوسف ديمير", r.got["PYusuf Demir"] === "يوسف ديمير", JSON.stringify(r.got["PYusuf Demir"]));
  check("wg06-F03 control: European name still gets emphatic letters flattened",
    r.got["PTest Person"] === "تست بيرسون", JSON.stringify(r.got["PTest Person"]));
}

// ---------- wg08-F01: ESPN_FALLBACK_LG mapping (via espnScorersFallback URL) ----------
{
  const sbLeague = async (league) => {
    fetchedUrls.length = 0; scoreboardByDate = {};
    const env = makeEnv();
    await espnScorersFallback(env, { home: "Al Ahly", away: "Espérance de Tunis", hs: "1", as: "0", league });
    const sb = fetchedUrls.find((u) => u.includes("/scoreboard?"));
    return sb ? sb.split("/soccer/")[1].split("/scoreboard")[0] : null;
  };
  check("wg08-F01: CAF Champions League -> caf.champions (not uefa.champions)",
    (await sbLeague("CAF Champions League")) === "caf.champions");
  check("wg08-F01: UEFA Europa Conference League -> uefa.europa.conf (was unmapped)",
    (await sbLeague("UEFA Europa Conference League")) === "uefa.europa.conf");
  check("wg08-F01 control: UEFA Champions League -> uefa.champions",
    (await sbLeague("UEFA Champions League")) === "uefa.champions");
  check("wg08-F01 control: UEFA Europa League -> uefa.europa",
    (await sbLeague("UEFA Europa League")) === "uefa.europa");
  check("wg08-F01 control: CAF Confederation Cup -> caf.confed",
    (await sbLeague("CAF Confederation Cup")) === "caf.confed");
}

// ---------- wg08-F02: stoppage-time apostrophe ----------
{
  const ev = (home, away) => ({ id: "401879230", date: "2026-11-29T15:00:00Z", status: { type: { state: "post" } },
    competitions: [{ competitors: [{ homeAway: "home", team: { displayName: home } }, { homeAway: "away", team: { displayName: away } }] }] });
  scoreboardByDate = { [TODAY]: [ev("Crystal Palace", "Hull City")] };
  summaryByEvent = { "401879230": [{ clock: { displayValue: "90'+5'" }, team: { displayName: "Crystal Palace" }, scoringPlay: true }] };
  const env = makeEnv();
  const r = await espnScorersFallback(env, { home: "Crystal Palace", away: "Hull City", hs: "1", as: "0", league: "Premier League" });
  check("wg08-F02: stoppage-time goal renders a SINGLE apostrophe",
    !!r && r.blk.includes("هدف 90+5'") && !r.blk.includes("90+5''"), JSON.stringify(r && r.blk));
  summaryByEvent = { "401879230": [{ clock: { displayValue: "45'" }, team: { displayName: "Crystal Palace" }, scoringPlay: true }] };
  const env2 = makeEnv();
  const r2 = await espnScorersFallback(env2, { home: "Crystal Palace", away: "Hull City", hs: "1", as: "0", league: "Premier League" });
  check("wg08-F02 control: regular minute still renders هدف 45'",
    !!r2 && r2.blk.includes("هدف 45'"), JSON.stringify(r2 && r2.blk));
}

// ---------- wg08-F03: scorersBlock sorts without eval() ----------
{
  const sc = { home: "Liverpool", away: "Arsenal", hs: "3", as: "0", league: "Premier League" };
  const goal = (min, player, hs) => `GOAL! ${min}' — ${player} scores for Liverpool. Liverpool ${hs}–0 Arsenal. Premier League`;
  const texts = [goal("90+4", "Dominik Szoboszlai", 3), goal("12", "Mohamed Salah", 1), goal("45", "Cody Gakpo", 2)];
  const blk = scorersBlock(texts, sc);
  check("wg08-F03: minutes sort numerically 12, 45, 90+4",
    blk.indexOf("12'") > -1 && blk.indexOf("12'") < blk.indexOf("45'") && blk.indexOf("45'") < blk.indexOf("90+4'"), JSON.stringify(blk));
  const src = readFileSync("./goalbot-worker.js", "utf8");
  check("wg08-F03: no eval(a.min) left in goalbot-worker.js", !src.includes("eval(a.min)"));
}

// ---------- wg08-L450-F01: yesterday's scoreboard is queried ----------
// A 23:30 UTC kickoff's event lives under YESTERDAY's date; the FT fallback runs after midnight.
{
  const ev = (home, away) => ({ id: "999", date: "2026-11-28T23:30:00Z", status: { type: { state: "post" } },
    competitions: [{ competitors: [{ homeAway: "home", team: { displayName: home } }, { homeAway: "away", team: { displayName: away } }] }] });
  scoreboardByDate = { [TODAY]: [], [YESTERDAY]: [ev("Napoli", "Roma")] };
  summaryByEvent = { "999": [{ clock: { displayValue: "15'" }, team: { displayName: "Napoli" }, scoringPlay: true }] };
  fetchedUrls.length = 0;
  const env = makeEnv();
  const r = await espnScorersFallback(env, { home: "Napoli", away: "Roma", hs: "1", as: "0", league: "Serie A" });
  check("wg08-L450-F01: cross-midnight fixture found via yesterday's scoreboard",
    !!r && r.blk.includes("هدف 15'"), JSON.stringify(r && r.blk));
  const asked = fetchedUrls.filter((u) => u.includes("/scoreboard?")).map((u) => u.split("dates=")[1]);
  check("wg08-L450-F01: both today and yesterday scoreboards were queried",
    asked.includes(TODAY) && asked.includes(YESTERDAY), JSON.stringify(asked));
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
