// test-perfile-fix-wg-l.mjs — regression tests for per-file fix cluster fix-wg-l
// (worker-copy trio briefs wg32-F01/F02/F03 + wg33-F01/F02/F03, goalbot-worker.js).
// wg32-F03 and wg33-F02 are the SAME defect (lu: marker set on cap-drop);
// they are covered once, by the lineup cap-drop test below.
// Run: node test-perfile-fix-wg-l.mjs  (exit 0 = all pass)
import { fotmobReferee, lineupRun, standingsRun, send2, teamKey, playerKey, luKey } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- mock KV ----------
class MockKV {
  constructor() { this.m = new Map(); }
  async get(k, type) {
    const v = this.m.has(k) ? this.m.get(k) : null;
    if (v === null || v === undefined) return null;
    if (type === "json") { try { return JSON.parse(v); } catch { return null; } }
    return v;
  }
  async put(k, v) { this.m.set(k, String(v)); }
  async delete(k) { this.m.delete(k); }
}
const mockEnv = (kv, extra = {}) => ({ STATE: kv, ...extra });

// ---------- fetch stub ----------
const jsonResp = (data, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => data, text: async () => JSON.stringify(data) });
let fetchImpl = async () => jsonResp({});
globalThis.fetch = async (url, opts) => fetchImpl(String(url), opts);

// ---------- date helpers (UTC, same as the worker's ymd) ----------
const ymdUTC = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const shiftYmd = (y, n) => ymdUTC(new Date(Date.UTC(+y.slice(0, 4), +y.slice(4, 6) - 1, +y.slice(6, 8)) + n * 86400000));
const todayYmd = () => ymdUTC(new Date());
const pdayKey = () => "pday:" + new Date().toISOString().slice(0, 10);

// ---------- fixture builders ----------
const fmMatch = (id, home, away, utcTime, st = {}) => ({ id, home: { name: home }, away: { name: away }, status: { utcTime, started: !!st.started, finished: !!st.finished } });
const fmBundle = (matches) => ({ leagues: [{ ccode: "ENG", name: "Premier League", matches }] });
const espnScoreboard = (events) => ({ events: events.map((e) => ({ id: e.id, date: e.date, status: { type: { state: e.st } }, competitions: [{ competitors: [{ homeAway: "home", team: { displayName: e.home } }, { homeAway: "away", team: { displayName: e.away } }] }] })) });
const xi = (names) => names.map((n, i) => ({ athlete: { displayName: n, position: { abbreviation: i === 0 ? "G" : i <= 4 ? "D" : i <= 7 ? "M" : "F" } }, starter: true, jersey: i + 1 }));
const summary = (homeTeam, awayTeam, homeXI, awayXI) => ({ rosters: [
  { team: { displayName: homeTeam }, homeAway: "home", formation: "4-3-3", roster: xi(homeXI) },
  { team: { displayName: awayTeam }, homeAway: "away", formation: "4-3-3", roster: xi(awayXI) },
] });

const RM_XI = ["كورتوا", "كارفاخال", "ميليتاو", "روديغر", "ميندي", "فالفيردي", "تشواميني", "بيلينغهام", "رودريغو", "مبابي", "فينيسيوس"];
const RM_XI_EN = ["Thibaut Courtois", "Dani Carvajal", "Eder Militao", "Antonio Rudiger", "Ferland Mendy", "Federico Valverde", "Aurelien Tchouameni", "Jude Bellingham", "Rodrygo", "Kylian Mbappe", "Vinicius Junior"];
const BARCA_XI_EN = ["Marc-Andre ter Stegen", "Jules Kounde", "Ronald Araujo", "Pau Cubarsi", "Alejandro Balde", "Pedri", "Frenkie de Jong", "Dani Olmo", "Lamine Yamal", "Robert Lewandowski", "Raphinha"];
const BARCA_XI_AR = ["تير شتيغن", "كوندي", "أراوخو", "كوبارسي", "بالدي", "بيدري", "دي يونغ", "أولمو", "يامال", "ليفاندوفسكي", "رافينيا"];
const GETAFE_XI_EN = ["David Soria", "Djene Dakonam", "Omar Alderete", "Diego Rico", "Luis Milla", "Mauro Arambarri", "Carles Alena", "Christantus Uche", "Borja Mayoral", "Alex Perez", "Juan Iglesias"];

// Seed the translation cache (t3:/p3:) + coach cache so resolveCheap/coachOf never
// touch the network; teamLookup already covers the big team names.
async function seedNames(kv) {
  for (const [en, ar] of [["Real Madrid", "ريال مدريد"], ["Barcelona", "برشلونة"], ["Getafe", "خيتافي"], ["Sevilla", "إشبيلية"]]) await kv.put("t3:" + teamKey(en).k, ar);
  const pairs = [...RM_XI_EN.map((n, i) => [n, RM_XI[i]]), ...BARCA_XI_EN.map((n, i) => [n, BARCA_XI_AR[i]]),
    ...GETAFE_XI_EN.map((n) => [n, "لاعب خيتافي"])];
  for (const [en, ar] of pairs) await kv.put("p3:" + playerKey(en), ar);
  await kv.put("coach2:Real Madrid", "تشابي ألونسو");
  await kv.put("coach2:Barcelona", "هانزي فليك");
  await kv.put("coach2:Getafe", "خوسيه بوردالاس");
  await kv.put("p3:" + playerKey("Xabi Alonso"), "تشابي ألونسو");
  await kv.put("p3:" + playerKey("Hansi Flick"), "هانزي فليك");
  await kv.put("p3:" + playerKey("Jose Bordalas"), "خوسيه بوردالاس");
}

// FotMob + ESPN stubs for ONE upcoming match (KO in 30 min). `opts.makeThrow`
// makes the Make webhook fetch throw; `opts.scoreboardId` is the ESPN event id.
function lineupStubs(kv, { home = "Real Madrid", away = "Barcelona", homeXI = RM_XI_EN, awayXI = BARCA_XI_EN, makeThrow = false, scoreboardId = "704123" } = {}) {
  const ko = new Date(Date.now() + 30 * 60000).toISOString();
  const bundle = fmBundle([fmMatch(7000001, home, away, ko)]);
  fetchImpl = async (url) => {
    if (url.startsWith("https://www.fotmob.com/api/data/matches?date=")) return jsonResp(bundle);
    if (url.startsWith("https://www.fotmob.com/api/data/matchDetails?matchId=")) return jsonResp({ content: { matchFacts: { infoBox: {} } } });
    if (url.includes("/scoreboard?dates=")) return jsonResp(url.includes("/soccer/eng.1/") ? espnScoreboard([{ id: scoreboardId, date: ko, st: "pre", home, away }]) : { events: [] });
    if (url.includes("/summary?event=")) return jsonResp(summary(home, away, homeXI, awayXI));
    if (url.startsWith("https://make.example/")) { if (makeThrow) throw new Error("mock webhook DNS failure"); return jsonResp({ ok: true }); }
    return jsonResp({});
  };
  return ko;
}

// ---------- wg32-F02: fotmobReferee ----------
{
  const kv = new MockKV(), env = mockEnv(kv);
  const today = todayYmd(), plus1 = shiftYmd(today, 1), minus1 = shiftYmd(today, -1);
  const ref = { text: "Juan Martinez Munuera", country: "Spain", countryCode: "ESP" };
  const bundleWith = fmBundle([{ id: 5868145, home: { name: "Real Madrid" }, away: { name: "Barcelona" }, status: { utcTime: new Date().toISOString(), started: true, finished: false } }]);
  // 1) first date throws -> falls through to +1 day, finds the referee
  fetchImpl = async (url) => {
    if (url.includes(`date=${today}`)) throw new Error("mock FotMob blip");
    if (url.includes(`date=${plus1}`)) return jsonResp(bundleWith);
    if (url.includes("matchDetails?matchId=5868145")) return jsonResp({ content: { matchFacts: { infoBox: { Referee: ref } } } });
    return jsonResp({ leagues: [] });
  };
  const r1 = await fotmobReferee(env, "Real Madrid", "Barcelona", today);
  check("F02: date-1 throw falls through to +1 day and finds the referee", r1 && r1.name === ref.text, JSON.stringify(r1));
  const cached1 = await kv.get(`ref:${teamKey("Real Madrid").k}::${teamKey("Barcelona").k}:${today}`);
  check("F02: found referee is cached (not a miss)", !!cached1 && JSON.parse(cached1).name === ref.text, String(cached1));
}
{
  // 2) all three dates throw -> null, and NO miss is cached (retry stays possible)
  const kv = new MockKV(), env = mockEnv(kv);
  const today = todayYmd();
  fetchImpl = async (url) => { if (url.includes("fotmob.com/api/data/matches?date=")) throw new Error("mock FotMob down"); return jsonResp({}); };
  const r2 = await fotmobReferee(env, "Real Madrid", "Barcelona", today);
  check("F02: all dates failing returns null", r2 === null, JSON.stringify(r2));
  const key = `ref:${teamKey("Real Madrid").k}::${teamKey("Barcelona").k}:${today}`;
  check("F02: transient failure is NOT cached as a 48h miss", (await kv.get(key)) === null, String(await kv.get(key)));
  // ...and the next tick retries FotMob successfully
  fetchImpl = async (url) => {
    if (url.includes("matchDetails?matchId=5868145")) return jsonResp({ content: { matchFacts: { infoBox: { Referee: { text: "Juan Martinez Munuera", country: "Spain", countryCode: "ESP" } } } } });
    if (url.includes("fotmob.com/api/data/matches?date=")) return jsonResp(fmBundle([{ id: 5868145, home: { name: "Real Madrid" }, away: { name: "Barcelona" }, status: { utcTime: new Date().toISOString(), started: true, finished: false } }]));
    return jsonResp({ leagues: [] });
  };
  const r2b = await fotmobReferee(env, "Real Madrid", "Barcelona", today);
  check("F02: retry after a transient failure finds the referee", r2b && r2b.name === "Juan Martinez Munuera", JSON.stringify(r2b));
}
{
  // 3) genuine miss (all dates answer, no match) -> null AND {miss:1} cached
  const kv = new MockKV(), env = mockEnv(kv);
  const today = todayYmd();
  fetchImpl = async () => jsonResp({ leagues: [] });
  const r3 = await fotmobReferee(env, "Real Madrid", "Barcelona", today);
  check("F02: genuine absence returns null", r3 === null, JSON.stringify(r3));
  const key = `ref:${teamKey("Real Madrid").k}::${teamKey("Barcelona").k}:${today}`;
  check("F02: genuine miss IS still cached 48h", (await kv.get(key)) === JSON.stringify({ miss: 1 }), String(await kv.get(key)));
}
{
  // 4) first date throws, second date answers but has no referee -> null, no miss cached
  const kv = new MockKV(), env = mockEnv(kv);
  const today = todayYmd(), plus1 = shiftYmd(today, 1);
  fetchImpl = async (url) => {
    if (url.includes(`date=${today}`)) throw new Error("mock FotMob blip");
    if (url.includes(`date=${plus1}`)) return jsonResp(fmBundle([{ id: 5868145, home: { name: "Real Madrid" }, away: { name: "Barcelona" }, status: { utcTime: new Date().toISOString(), started: true, finished: false } }]));
    if (url.includes("matchDetails?matchId=5868145")) return jsonResp({ content: { matchFacts: { infoBox: {} } } });
    return jsonResp({ leagues: [] });
  };
  const r4 = await fotmobReferee(env, "Real Madrid", "Barcelona", today);
  check("F02: error + answered-no-referee returns null", r4 === null, JSON.stringify(r4));
  const key = `ref:${teamKey("Real Madrid").k}::${teamKey("Barcelona").k}:${today}`;
  check("F02: error-tainted absence is NOT cached as a miss", (await kv.get(key)) === null, String(await kv.get(key)));
}

// ---------- wg32-F01 + wg32-F03/wg33-F02: lineupRun ----------
{
  // F01: throwing send2 (Make webhook DNS failure) must not leak CAP_EXEMPT/CAP_TIER
  // and must not kill the tick; the lineup must NOT be marked done.
  const kv = new MockKV(), env = mockEnv(kv, { ENABLED2: "true", MAKE_WEBHOOK2: "https://make.example/hook" });
  await seedNames(kv);
  await kv.put(pdayKey(), "31"); // above DAILY_CAP(30), below FB-2(33): only an exempt/tier-B send2 passes
  lineupStubs(kv, { makeThrow: true });
  let threw = null;
  try { await lineupRun(env, false); } catch (e) { threw = e; }
  check("F01: lineupRun survives a throwing send2 (tick continues)", threw === null, threw ? threw.message : "");
  check("F01: throwing send2 leaves no lu: marker (lineup stays retryable)", (await kv.get("lu:fm7000001")) === null, String(await kv.get("lu:fm7000001")));
  check("F01: throwing send2 leaves no luk: skip-kickoff marker", (await kv.get(luKey("Real Madrid", "Barcelona"))) === null, String(await kv.get(luKey("Real Madrid", "Barcelona"))));
  const gl = JSON.parse((await kv.get("guard:log")) || "[]");
  check("F01: the throw is surfaced in guard:log (not swallowed silently)", gl.some((g) => g.what === "lineup_send2_throw"), JSON.stringify(gl.map((g) => g.what)));
  // Leak probe: a plain non-top send2 at n=31 must be cap-dropped. With a leaked
  // CAP_EXEMPT=true / CAP_TIER="B" it would pass (31 < FB-2 = 33).
  const out2 = [];
  await send2(mockEnv(kv), "standings", "اختبار التسرب", false, out2, "");
  check("F01: no CAP_EXEMPT/CAP_TIER leak — later non-top send2 at n=31 is still cap-dropped", out2.length === 0, "out2=" + out2.length);
}
{
  // F03/wg33-F02: cap-dropped lineup is NOT marked lu: and IS retried once the cap frees up.
  const kv = new MockKV(), env = mockEnv(kv);
  await seedNames(kv);
  await kv.put(pdayKey(), "40"); // cap hit for every tier
  lineupStubs(kv, { home: "Real Madrid", away: "Getafe", awayXI: GETAFE_XI_EN });
  const out1 = await lineupRun(env, false);
  check("F03: cap-dropped lineup posts nothing", out1.length === 0, "out1=" + out1.length);
  check("F03: cap-dropped lineup is NOT marked lu: (same defect as wg33-F02)", (await kv.get("lu:fm7000001")) === null, String(await kv.get("lu:fm7000001")));
  // cap frees up -> the same tick retries and posts
  await kv.put(pdayKey(), "0");
  const out2 = await lineupRun(env, false);
  check("F03: lineup posts on retry once the cap frees up", out2.length === 1, "out2=" + out2.length);
  check("F03: retried lineup IS marked lu: after posting", (await kv.get("lu:fm7000001")) === "1", String(await kv.get("lu:fm7000001")));
}
{
  // Control: a successful lineup still marks lu: (no over-gating).
  const kv = new MockKV(), env = mockEnv(kv);
  await seedNames(kv);
  lineupStubs(kv, {});
  const out = await lineupRun(env, false);
  check("control: successful top lineup posts", out.length === 1, "out=" + out.length);
  check("control: successful lineup marks lu:", (await kv.get("lu:fm7000001")) === "1", String(await kv.get("lu:fm7000001")));
  check("control: successful top lineup marks luk: (kickoff skip)", (await kv.get(luKey("Real Madrid", "Barcelona"))) === "1", String(await kv.get(luKey("Real Madrid", "Barcelona"))));
}

// ---------- wg33-F01 + wg33-F03: standingsRun ----------
function standingsStubs({ yestPts = [10, 2, 5, 1] } = {}) {
  const today = todayYmd(), yest = shiftYmd(today, -1), tom = shiftYmd(today, 1);
  const koYest = new Date(Date.now() - 20 * 3600000).toISOString();
  const finished = fmBundle([fmMatch(7000002, "Real Madrid", "Barcelona", koYest, { started: true, finished: true })]);
  fetchImpl = async (url) => {
    if (url.startsWith("https://www.fotmob.com/api/data/matches?date=")) {
      const d = url.split("date=")[1];
      return jsonResp(d === yest ? finished : { leagues: [] });
    }
    if (url.includes("/eng.1/standings")) {
      const teams = ["Real Madrid", "Barcelona", "Getafe", "Sevilla"];
      return jsonResp({ children: [{ standings: { entries: teams.map((t, i) => ({ team: { displayName: t }, stats: [
        { name: "points", value: yestPts[i] }, { name: "gamesPlayed", value: 5 }, { name: "pointDifferential", value: 8 - i }, { name: "rank", value: i + 1 },
      ] })) } }] });
    }
    if (url.includes("/statistics")) return jsonResp({ stats: [] }); // scorersCard: <5 leaders -> no-op
    return jsonResp({});
  };
  return { today, yest, tom };
}
{
  // F01: cap-dropped table is NOT marked st: and IS retried; F03: 2 points reads نقطتان.
  const kv = new MockKV(), env = mockEnv(kv);
  await seedNames(kv);
  const { yest } = standingsStubs();
  const sk = `st:eng.1:${yest}`;
  await kv.put(pdayKey(), "40"); // cap hit
  const out1 = await standingsRun(env, false, false);
  check("wg33-F01: cap-dropped standings posts nothing", out1.length === 0, "out1=" + out1.length);
  check("wg33-F01: cap-dropped standings is NOT marked st:", (await kv.get(sk)) === null, String(await kv.get(sk)));
  await kv.put(pdayKey(), "0");
  const out2 = await standingsRun(env, false, false);
  check("wg33-F01: standings posts on retry once the cap frees up", out2.length === 1, "out2=" + out2.length);
  check("wg33-F01: retried standings IS marked st: after posting", (await kv.get(sk)) === "1", String(await kv.get(sk)));
  check("wg33-F03: 2 points is captioned نقطتان (dual)", out2.length === 1 && out2[0].message.includes("نقطتان"), out2[0] ? out2[0].message.split("\n").slice(0, 6).join(" | ") : "no out");
  check("wg33-F03: no '2 نقطة' anywhere in the caption", out2.length === 1 && !out2[0].message.includes("2 نقطة"), "");
}
{
  // Control: a successful standings run marks st: and captions the dual correctly.
  const kv = new MockKV(), env = mockEnv(kv);
  await seedNames(kv);
  const { yest } = standingsStubs();
  const out = await standingsRun(env, false, false);
  check("control: successful standings posts", out.length === 1, "out=" + out.length);
  check("control: successful standings marks st:", (await kv.get(`st:eng.1:${yest}`)) === "1", "");
}

console.log(`\n${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
