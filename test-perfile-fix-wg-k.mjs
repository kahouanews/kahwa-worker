// test-perfile-fix-wg-k.mjs — per-file fix wave, cluster wg-k (worker parts wg29–wg31,
// goalbot-worker.js L2565–2846, base d4797002). Regression tests for all 8 briefs:
//   wg29-F01 send2: Make 500 / fetch throw -> no false "posted" record, daily cap refunded, no throw
//   wg29-F02 send2: corrupt count2: / MONTHLY_CAP2 (NaN) -> repaired to 0 / 450, cap still enforces
//   wg29-F03 xurlBig: oversized single layer terminates; failed intermediate upload never chains
//   wg30-F01 cupRun: corrupt cxq JSON -> queue treated as empty, tie still queued + dedupe-marked
//   wg30-F02 dead cup-map block + anyPop removed (source check)
//   wg31-F01 parseBracket: empty named-param value parses as "" (no next-line leak)
//   wg31-F02 parseBracket: {{#invoke:RoundN|N16}} (AFCON / Asian Cup) parses to 15 rows
//   wg31-F03 bracketRun: cxPublish refusal (daily cap / Make down) does NOT record the round sig
// Run: node test-perfile-fix-wg-k.mjs
import { readFileSync } from "node:fs";
import { send2, xurlBig, parseBracket, cupRun, bracketRun, kvbReset } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- stub env (in-memory KV) ----------
const memKV = (seed = {}) => {
  const m = new Map(Object.entries(seed));
  return {
    get: async (k, type) => { const v = m.has(k) ? m.get(k) : null; if (v == null) return null; return type === "json" ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, String(v)); },
    delete: async (k) => { m.delete(k); },
    _m: m,
  };
};
const baseEnv = (extra = {}) => ({ STATE: memKV(), ENABLED2: "true", MAKE_WEBHOOK2: "https://make.example/hook", ...extra });
const pdayKey = "pday:" + new Date().toISOString().slice(0, 10);
const monKey = "count2:" + new Date().toISOString().slice(0, 7);
const guardLogs = async (env) => { const raw = await env.STATE.get("guard:log"); try { return JSON.parse(raw || "[]"); } catch { return []; } };

// ---------- fixtures ----------
// Named-param 16TeamBracket, Coppa shape: R16 done (bold winners + scores), QF/SF/F empty.
const COPPA = `{{16TeamBracket|legs=1/1/2/1|aggregate=y|nowrap=y
| RD1-team01='''Inter Milan'''
| RD1-score01=2
| RD1-team02=Genoa
| RD1-score02=1
| RD1-team03='''AC Milan'''
| RD1-score03=3
| RD1-team04=Lecce
| RD1-score04=0
| RD1-team05='''Juventus'''
| RD1-score05=2
| RD1-team06=Udinese
| RD1-score06=0
| RD1-team07='''Napoli'''
| RD1-score07=1
| RD1-team08=Cagliari
| RD1-score08=0
| RD1-team09='''Roma'''
| RD1-score09=2
| RD1-team10=Torino
| RD1-score10=1
| RD1-team11='''Atalanta'''
| RD1-score11=4
| RD1-team12=Sassuolo
| RD1-score12=1
| RD1-team13='''Lazio'''
| RD1-score13=2
| RD1-team14=Parma
| RD1-score14=0
| RD1-team15='''Fiorentina'''
| RD1-score15=1
| RD1-team16=Como
| RD1-score16=0
| RD2-team01=
| RD2-score01=
| RD2-team02=
| RD2-score02=
| RD2-team03=
| RD2-score03=
| RD2-team04=
| RD2-score04=
| RD2-team05=
| RD2-score05=
| RD2-team06=
| RD2-score06=
| RD2-team07=
| RD2-score07=
| RD2-team08=
| RD2-score08=
| RD3-team01=
| RD3-score01=
| RD3-team02=
| RD3-score02=
| RD3-team03=
| RD3-score03=
| RD3-team04=
| RD3-score04=
| RD4-team01=
| RD4-score01=
| RD4-team02=
| RD4-score02=
}}`;
// RoundN N16, AFCON shape: R16 + QF + SF + F + 3rd-place row (3rdplace=yes).
const roundNRow = (date, t1, s1, t2, s2) => `|${date} – [[Stade X|City]] |{{fb|${t1}}}${s1.includes("(") ? " {{pso}}" : ""}|${s1}|{{fb|${t2}}}|${s2}`;
const ROUNDN_AFCON = `{{#invoke:RoundN|N16
|style=white-space:nowrap|3rdplace=yes|bold_winner=high|widescore=yes
|RD1=[[#Round of 16|Round of 16]]
|RD2=[[#Quarter-finals|Quarter-finals]]
|RD3=[[#Semi-finals|Semi-finals]]
|RD4=[[#Final|Final]]
|Consol=[[#Third place play-off|Third place play-off]]
${roundNRow("3 January", "MLI", "1 (3)", "TUN", "1 (2)")}
${roundNRow("3 January", "SEN", "3", "SDN", "1")}
${roundNRow("5 January", "EGY", "3", "BEN", "1")}
${roundNRow("6 January", "CIV", "3", "BFA", "0")}
${roundNRow("6 January", "ALG", "1", "DRC", "0")}
${roundNRow("5 January", "NGA", "4", "MOZ", "0")}
${roundNRow("4 January", "RSA", "1", "CMR", "2")}
${roundNRow("4 January", "MAR", "1", "TAN", "0")}
${roundNRow("9 January", "MLI", "0", "SEN", "1")}
${roundNRow("10 January", "EGY", "3", "CIV", "2")}
${roundNRow("10 January", "ALG", "", "NGA", "")}
${roundNRow("9 January", "CMR", "0", "MAR", "2")}
${roundNRow("14 January", "SEN", "1", "EGY", "0")}
${roundNRow("14 January", "NGA", "0 (2)", "MAR", "0 (4)")}
${roundNRow("18 January", "SEN", "", "MAR", "")}
${roundNRow("17 January", "EGY", "0 (2)", "NGA", "0 (4)")}
}}`;
// RoundN N16, Asian Cup shape: no 3rd-place row (3rdplace=no).
const ROUNDN_ASIAN = ROUNDN_AFCON.replace("3rdplace=yes", "3rdplace=no").split("\n").slice(0, -2).join("\n") + "\n}}";

// ---------- wg31-F01: empty named-param values ----------
{
  const rows = parseBracket(COPPA);
  check("F01 rows parse (15 matches)", Array.isArray(rows) && rows.length === 15, "rows=" + (rows && rows.length));
  check("F01 R16 scores correct", rows[0][0].s === "2" && rows[0][1].s === "1" && rows[1][0].s === "3", JSON.stringify(rows[0].map((x) => x.s)));
  check("F01 R16 winners bold", rows[0][0].w === true && rows[0][1].w === false);
  check("F01 empty QF score is '' (no next-line leak)", rows[8][0].s === "" && rows[8][1].s === "" && rows[8][0].t === "" && rows[8][1].t === "", JSON.stringify(rows[8]));
  check("F01 no leaked wikitext anywhere", !rows.flat().some((x) => x.s.includes("RD") || x.s.includes("}}") || x.t.includes("RD")), JSON.stringify(rows.flat().map((x) => x.s)));
  check("F01 final score empty, not '}}'", rows[14][0].s === "" && rows[14][1].s === "");
}

// ---------- wg31-F02: RoundN ----------
{
  const rows = parseBracket(ROUNDN_AFCON);
  check("F02 AFCON RoundN parses (15 rows, consol dropped)", Array.isArray(rows) && rows.length === 15, "rows=" + (rows && rows.length));
  check("F02 fb codes resolve to names", rows[0][0].t === "Mali" && rows[0][1].t === "Tunisia" && rows[7][0].t === "Morocco", JSON.stringify(rows[0].map((x) => x.t)));
  check("F02 shootout winner derived (1 (3) beats 1 (2))", rows[0][0].w === true && rows[0][1].w === false && rows[0][0].s === "1 (3)" && rows[0][1].s === "1 (2)");
  check("F02 plain-score winner derived", rows[1][0].w === true && rows[1][0].s === "3" && rows[1][1].s === "1");
  check("F02 unplayed tie: no winner, empty scores", rows[10][0].w === false && rows[10][1].w === false && rows[10][0].s === "" && rows[10][1].s === "");
  check("F02 final is the 15th row (SEN v MAR), not the consol", rows[14][0].t === "Senegal" && rows[14][1].t === "Morocco");
  const asian = parseBracket(ROUNDN_ASIAN);
  check("F02 Asian RoundN (3rdplace=no) parses 15 rows", Array.isArray(asian) && asian.length === 15, "rows=" + (asian && asian.length));
  check("F02 no bracket at all -> null", parseBracket("plain text, no bracket here") === null);
}

// ---------- wg29-F03: xurlBig ----------
{
  const env = baseEnv();
  const layer = (n, len) => "l_text:X_" + n + ":" + "a".repeat(Math.max(0, len - 12));
  // (a) oversized single layer: must terminate (5 s guard) and return a usable URL, no upload attempted
  let fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls++; return { ok: true, json: async () => ({}) }; };
  const done = await Promise.race([xurlBig("t", [layer(0, 6000)], env).then((u) => ({ u })), new Promise((r) => setTimeout(() => r({ timeout: true }), 5000))]);
  check("F03 oversized single layer terminates", !done.timeout && typeof done.u === "string" && done.u.startsWith("https://"), JSON.stringify(done).slice(0, 120));
  check("F03 oversized layer dropped, no upload fired", fetchCalls === 0, "fetchCalls=" + fetchCalls);
  // (b) intermediate upload fails (400): returned URL must NOT chain onto the never-created image
  fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls++; return { ok: false, status: 400, json: async () => ({}) }; };
  const layers = [layer(0, 2000), layer(1, 2000), layer(2, 2000), layer(3, 2000)];
  const badUrl = await xurlBig("t", layers, env);
  check("F03 failed upload returns a URL", typeof badUrl === "string" && badUrl.startsWith("https://"), String(badUrl).slice(0, 100));
  check("F03 failed upload does not chain onto failed id", !badUrl.includes("kahwa_br/"), badUrl.slice(0, 160));
  check("F03 failed upload tried exactly once", fetchCalls === 1, "fetchCalls=" + fetchCalls);
  // (c) happy path still chains through a successful upload
  fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls++; return { ok: true, json: async () => ({ public_id: "kahwa_br/t_x_1" }) }; };
  const goodUrl = await xurlBig("t", layers, env);
  check("F03 successful upload chains (base advanced)", goodUrl.includes("kahwa_br/"), goodUrl.slice(0, 160));
  check("F03 successful upload fired once", fetchCalls === 1, "fetchCalls=" + fetchCalls);
}

// ---------- wg29-F01 + F02: send2 ----------
{
  const MSG = "اختبار النشر من وكيل الإصلاح";
  let nonce = 0;
  const runSend2 = async (makeBehaviour, seed = {}) => {
    kvbReset();
    const env = baseEnv();
    for (const [k, v] of Object.entries(seed)) await env.STATE.put(k, v);
    const msg = MSG + " حالة " + (++nonce); // distinct text per case: bufferPost's pub: dedupe claim is keyed on the text, so cases must not share it
    globalThis.fetch = async (url) => {
      if (String(url).startsWith("https://make.example/")) {
        if (makeBehaviour === "throw") throw new Error("make down");
        return { ok: makeBehaviour === "ok", status: makeBehaviour === "ok" ? 200 : 500, json: async () => ({}) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };
    const out = [];
    let threw = null;
    try { await send2(env, "test", msg, false, out); } catch (e) { threw = e; }
    return { env, out, threw };
  };
  let r = await runSend2("500");
  check("F01 Make 500: no throw", r.threw === null, String(r.threw));
  check("F01 Make 500: no false 'posted' record", r.out.length === 0, JSON.stringify(r.out));
  check("F01 Make 500: daily-cap slot refunded", (await r.env.STATE.get(pdayKey)) === "0", "pday=" + (await r.env.STATE.get(pdayKey)));
  check("F01 Make 500: failure guard-logged", (await guardLogs(r.env)).some((g) => g.what === "make_http_500"), JSON.stringify(await guardLogs(r.env)));
  r = await runSend2("throw");
  check("F01 fetch throw: no throw out of send2", r.threw === null, String(r.threw));
  check("F01 fetch throw: no false 'posted' record", r.out.length === 0, JSON.stringify(r.out));
  check("F01 fetch throw: daily-cap slot refunded", (await r.env.STATE.get(pdayKey)) === "0", "pday=" + (await r.env.STATE.get(pdayKey)));
  r = await runSend2("ok");
  check("F01 Make 200: post recorded", r.out.length === 1, JSON.stringify(r.out));
  check("F01 Make 200: monthly counter incremented", (await r.env.STATE.get(monKey)) === "1", "count2=" + (await r.env.STATE.get(monKey)));
  r = await runSend2("ok", { [monKey]: "CORRUPT" });
  check("F02 corrupt count2: post still goes out", r.out.length === 1, JSON.stringify(r.out));
  check("F02 corrupt count2: repaired to 1, not NaN", (await r.env.STATE.get(monKey)) === "1", "count2=" + (await r.env.STATE.get(monKey)));
  check("F02 corrupt count2: guard-logged", (await guardLogs(r.env)).some((g) => g.what === "monthly_cap_nan"));
  const envCap = baseEnv({ MONTHLY_CAP2: "abc" });
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
  {
    kvbReset();
    const out = [];
    await send2(envCap, "test", MSG, false, out);
    check("F02 corrupt MONTHLY_CAP2: post goes out (cap defaults 450)", out.length === 1, JSON.stringify(out));
    check("F02 corrupt MONTHLY_CAP2: counter repaired to 1", (await envCap.STATE.get(monKey)) === "1", "count2=" + (await envCap.STATE.get(monKey)));
  }
  r = await runSend2("ok", { [monKey]: "450" });
  check("F02 monthly cap reached: no post recorded", r.out.length === 0, JSON.stringify(r.out));
  check("F02 monthly cap reached: daily-cap slot refunded", (await r.env.STATE.get(pdayKey)) === "0", "pday=" + (await r.env.STATE.get(pdayKey)));
}

// ---------- wg30-F01: cupRun with corrupt cxq ----------
{
  const espnEvent = {
    id: "1234567", date: new Date(Date.now() - 3600e3).toISOString(),
    season: { slug: "round-of-16" },
    status: { type: { state: "post", name: "STATUS_FULL_TIME", description: "Full Time", detail: "Full Time" } },
    competitions: [{ notes: [], series: null, competitors: [
      { homeAway: "home", id: "359", winner: true, score: "2", shootoutScore: null, team: { displayName: "Real Madrid", shortDisplayName: "Real Madrid", name: "Real Madrid", location: "Madrid", abbreviation: "RMA", logo: "" } },
      { homeAway: "away", id: "98", winner: false, score: "0", shootoutScore: null, team: { displayName: "AC Milan", shortDisplayName: "AC Milan", name: "AC Milan", location: "Milan", abbreviation: "MIL", logo: "" } },
    ] }],
  };
  const runCup = async (cxqSeed) => {
    kvbReset();
    const env = baseEnv();
    await env.STATE.put("cxq", cxqSeed);
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("site.api.espn.com/apis/site/v2/sports/soccer/") && u.includes("/scoreboard")) return { ok: true, json: async () => ({ events: [espnEvent] }) };
      if (u.includes("/teams/") && u.includes("/schedule")) return { ok: true, json: async () => ({ events: [] }) };
      return { ok: true, json: async () => ({ query: { pages: [] } }) };
    };
    let threw = null, out = null;
    try { out = await cupRun(env, false, "uefa.champions"); } catch (e) { threw = e; }
    return { env, out, threw };
  };
  let r = await runCup("CORRUPT-NOT-JSON");
  check("F01-cup corrupt cxq: cupRun does not throw", r.threw === null, String(r.threw));
  check("F01-cup corrupt cxq: tie queued", Array.isArray(r.out) && r.out.some((o) => o.kind === "queued" && o.id === "1234567"), JSON.stringify(r.out));
  const q = JSON.parse((await r.env.STATE.get("cxq")) || "null");
  check("F01-cup corrupt cxq: queue repaired to valid JSON with the job", Array.isArray(q) && q.length === 1 && q[0].C.k === "uefa.champions", JSON.stringify(q && q.length));
  check("F01-cup corrupt cxq: dedupe mark reached", (await r.env.STATE.get("q:1234567")) === "1", "q=" + (await r.env.STATE.get("q:1234567")));
  r = await runCup("[]");
  check("F01-cup healthy cxq: tie queued (control)", Array.isArray(r.out) && r.out.some((o) => o.kind === "queued"), JSON.stringify(r.out));
}

// ---------- wg30-F02: dead code removed (source check) ----------
{
  const src = readFileSync(new URL("./goalbot-worker.js", import.meta.url), "utf8");
  check("F02-dead anyPop gone", !src.includes("anyPop"));
  check("F02-dead cup-map block gone", !src.includes("if (false && ko.length"));
  check("F02-dead cup-map marker gone", !src.includes("cm:${C.k}:${day}"));
}

// ---------- wg31-F03: bracketRun records the sig only on a real post ----------
{
  const runBracket = async (makeBehaviour) => {
    kvbReset();
    const env = baseEnv();
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("en.wikipedia.org/w/api.php?action=parse")) return { ok: true, json: async () => ({ parse: { wikitext: COPPA } }) };
      if (u.includes("en.wikipedia.org/w/api.php?action=query")) return { ok: true, json: async () => ({ query: { pages: [] } }) };
      if (u.startsWith("https://make.example/")) return { ok: makeBehaviour === "ok", status: makeBehaviour === "ok" ? 200 : 500, json: async () => ({}) };
      if (u.includes("api.cloudinary.com")) return { ok: true, json: async () => ({ public_id: "kahwa_br/bracket_x" }) };
      return { ok: true, json: async () => ({}) };
    };
    let threw = null, out = null;
    try { out = await bracketRun(env, false, "ita.coppa_italia", 2026); } catch (e) { threw = e; }
    return { env, out, threw };
  };
  let r = await runBracket("500");
  check("F03 Make 500: bracketRun does not throw", r.threw === null, String(r.threw));
  check("F03 Make 500: round sig NOT recorded", (await r.env.STATE.get("br:ita.coppa_italia:2026")) === null, "sk=" + (await r.env.STATE.get("br:ita.coppa_italia:2026")));
  check("F03 Make 500: refusal visible in out", Array.isArray(r.out) && r.out.some((o) => o.skip && String(o.skip).includes("send2 refused")), JSON.stringify(r.out));
  r = await runBracket("ok");
  check("F03 Make 200: round sig recorded (control)", (await r.env.STATE.get("br:ita.coppa_italia:2026")) === "r16", "sk=" + (await r.env.STATE.get("br:ita.coppa_italia:2026")));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
