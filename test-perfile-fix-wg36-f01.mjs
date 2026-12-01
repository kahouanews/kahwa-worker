// test-perfile-fix-wg36-f01.mjs — regression test for kahwa-worker wg36-F01.
// espnEvents discarded the KO cross-check outcomes (fmKoCheck.fixed,
// tsdbKoCheck.disputed/unverified): a KO overwrite left no trace anywhere.
// The call site must now log them via guardLog ("ko_fixed" / "ko_disputed").
// Run: node test-perfile-fix-wg36-f01.mjs (exit 0 = all pass; network fully stubbed)
import { espnEvents } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const makeEnv = () => {
  const kv = new Map();
  return {
    STATE: {
      get: async (k, type) => { const v = kv.get(k); if (v === undefined) return null; return type === "json" ? JSON.parse(v) : v; },
      put: async (k, v) => { kv.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    },
    _kv: kv,
  };
};
const guardLog = (env) => {
  try { return JSON.parse(env._kv.get("guard:log") || "[]"); } catch { return []; }
};

const espnScoreboard = (events) => ({ events: events.map((e) => ({
  id: e.id, date: e.date,
  status: { type: { state: "pre", completed: false } },
  competitions: [{ competitors: [
    { homeAway: "home", team: { displayName: e.home } },
    { homeAway: "away", team: { displayName: e.away } },
  ] }],
})) });

const fotmobBundle = (matches) => ({ leagues: [{ ccode: "ENG", name: "Premier League", matches }] });
const fotmobMatch = (id, home, away, utcTime) => ({
  id, home: { name: home }, away: { name: away },
  status: { utcTime, finished: false, started: false },
});

const realFetch = globalThis.fetch;

// ---- Case A: FotMob down on the first call, up on the fmKoCheck retry ----
// ESPN says 17:00Z, FotMob says 16:00Z -> KO corrected AND logged as ko_fixed.
// TSDB then agrees with the corrected 16:00Z, so no ko_disputed entry.
{
  let fotmobCalls = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com")) {
      fotmobCalls++;
      if (fotmobCalls === 1) throw new Error("fotmob down");
      return { ok: true, json: async () => fotmobBundle([fotmobMatch(1, "Arsenal", "Chelsea", "2026-11-30T16:00:00Z")]) };
    }
    if (u.includes("site.api.espn.com")) return { ok: true, json: async () => espnScoreboard([{ id: "e1", date: "2026-11-30T17:00:00Z", home: "Arsenal", away: "Chelsea" }]) };
    if (u.includes("thesportsdb.com")) {
      return { ok: true, status: 200, json: async () => ({ event: [{ dateEvent: "2026-11-30", strTimestamp: "2026-11-30T16:00:00", strTime: "16:00:00", strHomeTeam: "Arsenal", strAwayTeam: "Chelsea" }] }) };
    }
    throw new Error("unexpected fetch: " + u);
  };
  const env = makeEnv();
  const ev = await espnEvents(env, "eng.1", "20261130", 0);
  check("case A: KO corrected to FotMob 16:00Z", ev.length === 1 && ev[0].date === "2026-11-30T16:00:00.000Z", JSON.stringify(ev));
  const log = guardLog(env);
  check("case A: ko_fixed logged in guard:log", log.some((e) => e.what === "ko_fixed" && /corrected 1/.test(e.text)), JSON.stringify(log));
  check("case A: no ko_disputed logged (TSDB agreed)", !log.some((e) => e.what === "ko_disputed"), JSON.stringify(log));
}

// ---- Case B: FotMob dead throughout; TSDB disputes one KO, cannot verify another ----
{
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("fotmob.com")) throw new Error("fotmob down");
    if (u.includes("site.api.espn.com")) {
      return { ok: true, json: async () => espnScoreboard([
        { id: "e1", date: "2026-11-30T17:00:00Z", home: "Arsenal", away: "Chelsea" },
        { id: "e2", date: "2026-11-30T19:00:00Z", home: "Liverpool", away: "Manchester City" },
      ]) };
    }
    if (u.includes("thesportsdb.com")) {
      if (u.includes("Arsenal_vs_Chelsea") || u.includes("Chelsea_vs_Arsenal")) {
        return { ok: true, status: 200, json: async () => ({ event: [{ dateEvent: "2026-11-30", strTimestamp: "2026-11-30T15:00:00", strTime: "15:00:00", strHomeTeam: "Arsenal", strAwayTeam: "Chelsea" }] }) };
      }
      return { ok: true, status: 200, json: async () => ({ event: [] }) }; // Liverpool/City: no TSDB row
    }
    throw new Error("unexpected fetch: " + u);
  };
  const env = makeEnv();
  const ev = await espnEvents(env, "eng.1", "20261130", 0);
  check("case B: disputed KO overwritten to TSDB 15:00Z", ev.length === 2 && ev[0].date === "2026-11-30T15:00:00.000Z" && ev[0].koDisputed === true, JSON.stringify(ev));
  check("case B: unverified KO flagged, ESPN time kept", ev[1].date === "2026-11-30T19:00:00Z" && ev[1].koUnverified === true, JSON.stringify(ev));
  const log = guardLog(env);
  check("case B: ko_disputed logged with 1 disputed / 1 unverified", log.some((e) => e.what === "ko_disputed" && /disputed 1 \/ unverified 1/.test(e.text)), JSON.stringify(log));
  check("case B: no ko_fixed logged (FotMob dead)", !log.some((e) => e.what === "ko_fixed"), JSON.stringify(log));
}

globalThis.fetch = realFetch;

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
