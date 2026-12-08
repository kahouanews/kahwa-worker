// test-runburst-endwrites-2026-12-01.mjs — runBurst batched end-write fixes
// (wave 6 w6w45; trio briefs kahwa-worker-w53-F01 + w53-F02).
//
// F01: `runBurst` crashed with `ReferenceError: now is not defined` when a
// burst posted an item with a NEW match key — `ts: now` in the match-dedup
// merge, but no `now` is in scope in runBurst. The throw landed AFTER the
// Facebook post(s) published and AFTER the seen-list write, but BEFORE
// savePostedMatches and BEFORE the daily-counter write: the posted match
// pair was never recorded (duplicate risk) and the cap undercounted.
// Fix: `ts: Date.now()` — the same ms-epoch shape the sibling writers use
// (runSlot L8619, runDeskPost L8544 define `const now = Date.now()`;
// loadPostedMatches only keeps entries with a numeric `ts`).
//
// F02: the seen-list merge read `new Set(cur ? JSON.parse(cur) : [])` with
// no try/catch and no Array.isArray guard — a corrupt seen value threw
// SyntaxError, a valid-JSON non-array (e.g. `{}`) threw TypeError from
// `new Set(...)`, and the WHOLE end-write block (seen + match dedup +
// counter) was skipped for an already-published burst. Fix: guarded parse,
// corrupt/non-array treated as empty, same as a missing key.
//
// Harness (same pattern as test-worker-kv-reduction-2026-11-26.mjs): the
// worker's default-export fetch router drives POST /burst (runBurst is not
// exported), a fake in-memory KV, and a stubbed global fetch serving canned
// RSS feeds, a canned Gemini reply, and a canned Graph API. FotMob is
// unreachable from this VM, so every FotMob call throws (fail-open, same
// pattern as the writer test).
// Run: node test-runburst-endwrites-2026-12-01.mjs
import worker from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// ---------- fake KV ----------
function makeKV() {
  const store = new Map();
  const puts = [];
  return {
    store, puts,
    async get(key, type) {
      const v = store.has(key) ? store.get(key) : null;
      if (v === null) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(key, value) { store.set(key, String(value)); puts.push({ key, value: String(value) }); },
  };
}

// ---------- env ----------
function makeEnv() {
  return {
    KAHWA_STATE: makeKV(),
    PUBLISHING_ENABLED: "true", DRY_RUN: "false", TEXT_ONLY: "true",
    HAYA_POST_ENABLED: "true", NEWS_POST_ENABLED: "true",
    BREAKING_ENABLED: "true",
    GEMINI_API_KEY: "fake-gemini-key-for-tests",
    FB_PAGE_ID_TECH: "1001", FB_PAGE_TOKEN_TECH: "tok-tech",
    FB_PAGE_ID_SPORTS: "1002", FB_PAGE_TOKEN_SPORTS: "tok-sports",
    WORKER_ADMIN_KEY: "adminkey", KAHWA_GLUE_TRIGGER_KEY: "gluekey",
  };
}

// ---------- canned feeds ----------
// pubDate: 10 min ago (slot max age 240 min, breaking max age 30 min).
const pubDate = () => new Date(Date.now() - 10 * 60000).toUTCString();
const rss = (items) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>t</title>${
  items.map((it) => `<item><title>${it.t}</title><link>https://example.test/${it.id}</link><guid>guid-${it.id}</guid><description>${it.d}</description><pubDate>${pubDate()}</pubDate></item>`).join("")
}</channel></rss>`;
const HAYA_ITEMS = [
  { id: "haya1", t: "شركة سامسونغ تعلن عن هاتف جديد ببطارية 5000 مللي أمبير",
    d: "أعلنت شركة سامسونغ عن هاتف ذكي جديد يتميز ببطارية 5000 مللي أمبير وشاشة كبيرة وكاميرا متطورة، وسيتوفر الهاتف في الأسواق خلال الفترة المقبلة." },
];
const MATCH_ITEMS = [
  { id: "clasico1", t: "ريال مدريد يفوز على برشلونة 2-1 في الكلاسيكو",
    d: "فاز ريال مدريد على برشلونة 2-1 في مباراة الكلاسيكو التي أقيمت مساء اليوم على ملعب سانتياغو برنابيو، وسجل الفريق الملكي هدفين بينما سجل برشلونة هدفا واحدا، وحقق ريال مدريد فوزا مهما في الدوري الإسباني أمام جماهيره." },
];
// Slot draft: headline, blank line, body. Pure Arabic, no numbers /
// dates (checkSlotFacts: every number/date in the draft must be in
// the source), body >= 40 chars.
const SLOT_LLM_TEXT = "سامسونغ تعلن عن هاتف جديد ببطارية قوية\n\nأعلنت شركة سامسونغ عن هاتف جديد يتميز ببطارية تدوم طويلا وتصميم حديث وكاميرا متطورة، وقالت الشركة إن الهاتف سيتوفر في الأسواق خلال الفترة المقبلة بمواصفات تناسب المستخدمين.";
// Match draft: both teams + a result word, so extractMatchKey on the
// message yields "برشلونه|ريال مدريد"; no digits (same fact rule).
const MATCH_LLM_TEXT = "ريال مدريد يفوز على برشلونة 2-1 في الكلاسيكو\n\nحقق ريال مدريد فوزا مهما على برشلونة في مباراة الكلاسيكو بعدما تفوق على ضيفه بهدفين مقابل هدف، وواصل الفريق الملكي عروضه القوية في الدوري الإسباني أمام جماهيره على ملعب سانتياغو برنابيو.";

// ---------- fetch stub ----------
const realFetch = globalThis.fetch;
let stubCfg = { feeds: "haya", llm: "slot", graph: "ok" };
function installStub() {
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes("generativelanguage.googleapis.com")) {
      const text = stubCfg.llm === "match" ? MATCH_LLM_TEXT : SLOT_LLM_TEXT;
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("graph.facebook.com")) {
      if (u.includes("/feed") && (opts.method || "GET") === "POST") {
        if (stubCfg.graph === "fail") return new Response(JSON.stringify({ error: { code: 500, message: "boom" } }), { status: 500, headers: { "Content-Type": "application/json" } });
        // Mid-flight corruption hook (F02 cases): the pick already read
        // a clean seen list; corrupting the key HERE models a torn /
        // concurrent write landing between the pick and runBurst's
        // batched end-write merge re-read.
        globalThis.__w6w45CorruptSeen?.();
        return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ id: "111_222" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("fotmob.com/api/data/matches?date=")) {
      // Live-score gate (checkLiveMatchFacts -> fmFindMatchEntry): the
      // day bundle for TODAY carries the finished Clásico 2-1; any
      // other date is empty. FotMob stays "up" here — the bundle
      // fetch is what the gate needs, and it is what verifyDown keys
      // on (a throw would fail the gate closed: live-unverifiable).
      const d = u.split("date=")[1];
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const matches = d === today ? [{ id: 7000002,
        home: { name: "Real Madrid", score: 2 }, away: { name: "Barcelona", score: 1 },
        status: { finished: true, started: true } }] : [];
      return new Response(JSON.stringify({ leagues: [{ name: "LaLiga", matches }] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("fotmob")) throw new Error("stub: fotmob unreachable");
    if (u.includes("site.api.espn.com")) {
      // Result-claims gate (checkResultClaims -> verifyScoreClaim ->
      // espnTeamSchedules): Real Madrid's La Liga schedule carries the
      // Clásico the draft reports; every other league/team is empty.
      // FotMob stays down (throw above); ESPN alone verifies the claim.
      const m = u.match(/sports\/soccer\/([^/]+)\/teams\/([^/]+)\/schedule/);
      const key = m ? `${m[1]}:${m[2]}` : "";
      const ev = (id, date, home, homeId, hg, away, awayId, ag) => ({
        id: String(id), date, name: `${away} at ${home}`,
        competitions: [{ status: { type: { name: "STATUS_FULL_TIME" } }, competitors: [
          { homeAway: "home", team: { id: String(homeId), displayName: home }, score: { value: hg, winner: hg > ag } },
          { homeAway: "away", team: { id: String(awayId), displayName: away }, score: { value: ag, winner: ag > hg } },
        ] }],
      });
      const clasicoDate = new Date(Date.now() - 3 * 3600 * 1000).toISOString();
      const events = key === "esp.1:86"
        ? [ev(9990001, clasicoDate, "Real Madrid", 86, 2, "FC Barcelona", 83, 1)]
        : [];
      return new Response(JSON.stringify({ events }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (u.includes("aitnews.com") || u.includes("news.google.com") || u.includes("feeds.bbci.co.uk") || u.includes("theguardian.com")) {
      const items = stubCfg.feeds === "match" ? MATCH_ITEMS : stubCfg.feeds === "empty" ? [] : HAYA_ITEMS;
      return new Response(rss(items), { status: 200, headers: { "Content-Type": "application/rss+xml" } });
    }
    return new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } });
  };
}
function restoreFetch() { globalThis.fetch = realFetch; }

// ---------- driver: POST /burst, wait for the waitUntil work ----------
async function driveBurst(env, page, date, count) {
  const pending = [];
  const ctx = { waitUntil(p) { pending.push(p); } };
  const req = new Request("https://worker/burst", { method: "POST",
    headers: { Authorization: "Bearer gluekey", "Content-Type": "application/json" },
    body: JSON.stringify({ page, date, count }) });
  const res = await worker.fetch(req, env, ctx);
  const body = await res.json().catch(() => ({}));
  const settled = await Promise.allSettled(pending);
  return { res, body, settled };
}
const burstOk = (d) => d.res.status === 200 && d.body.status === "burst-started" && d.body.planned === 1;

installStub();

// ---------- (a) F01: a sports burst is SKIPPED by the fail-closed Sports stop gate ----------
// The env sets no SPORTS_POST_ENABLED, and the live gate (owner order
// 30 Nov, worker.js runBurst: `if (page === "sports" &&
// !pagePostEnabled(env, "sports"))` -> burst_skip sports-no-publish,
// posted 0) fires before any end-write — so the sports case can no
// longer prove the F01 end-writes. It now proves the skip itself:
// the burst fulfils (no ReferenceError — the F01 crash is still
// absent), returns posted 0 / sports-no-publish, and writes NOTHING
// (no counter bump, no registry entry, no seen hash). The F01
// end-writes on a match burst are proved by (a2) below, with the
// gate explicitly enabled in the harness env.
{
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const env = makeEnv();
  const d = await driveBurst(env, "sports", "2026-11-26", 1);
  check("a sports burst: POST /burst starts (planned 1)", burstOk(d), JSON.stringify(d.body));
  check("a sports burst: waitUntil runBurst fulfils (no ReferenceError)", d.settled.length === 1 && d.settled[0].status === "fulfilled",
    JSON.stringify(d.settled.map((s) => s.status + ":" + (s.reason ? String(s.reason.message || s.reason) : ""))));
  check("a sports burst: skipped by the Sports stop gate (posted 0, sports-no-publish)",
    d.settled[0].status === "fulfilled" && d.settled[0].value && d.settled[0].value.posted === 0 && d.settled[0].value.reason === "sports-no-publish",
    JSON.stringify(d.settled[0].value));
  check("a sports burst: counter NOT bumped (no end-write)", env.KAHWA_STATE.store.get("kahwa:count:sports:2026-11-26") === undefined,
    String(env.KAHWA_STATE.store.get("kahwa:count:sports:2026-11-26")));
  check("a sports burst: match registry stays empty (no end-write)", env.KAHWA_STATE.store.get("kahwa:matches:sports") === undefined,
    String(env.KAHWA_STATE.store.get("kahwa:matches:sports")));
  check("a sports burst: seen list stays empty (no end-write)", env.KAHWA_STATE.store.get("kahwa:seen:2026-11-26") === undefined,
    String(env.KAHWA_STATE.store.get("kahwa:seen:2026-11-26")));
}

// ---------- (a2) F01: sports burst WITH the gate enabled completes the end-writes ----------
// Same match burst as (a), but SPORTS_POST_ENABLED="true" in the
// harness env — the stubbed Graph/FotMob/ESPN legs post nothing
// real — so the F01 fix (ts: Date.now() in the match-dedup merge)
// is still proved on the sports path: counter, registry and seen
// list are all written.
{
  stubCfg = { feeds: "match", llm: "match", graph: "ok" };
  const env = makeEnv();
  env.SPORTS_POST_ENABLED = "true";
  const d = await driveBurst(env, "sports", "2026-11-26", 1);
  check("a2 F01 match burst: POST /burst starts (planned 1)", burstOk(d), JSON.stringify(d.body));
  check("a2 F01 match burst: waitUntil runBurst fulfils (no ReferenceError)", d.settled.length === 1 && d.settled[0].status === "fulfilled",
    JSON.stringify(d.settled.map((s) => s.status + ":" + (s.reason ? String(s.reason.message || s.reason) : ""))));
  check("a2 F01 match burst: counter bumped to 1", env.KAHWA_STATE.store.get("kahwa:count:sports:2026-11-26") === "1",
    String(env.KAHWA_STATE.store.get("kahwa:count:sports:2026-11-26")));
  const reg = (() => { try { return JSON.parse(env.KAHWA_STATE.store.get("kahwa:matches:sports") || "null"); } catch { return null; } })();
  check("a2 F01 match burst: match registry holds the new pair with numeric ts",
    Array.isArray(reg) && reg.length === 1 && reg[0].m === "برشلونه|ريال مدريد" && typeof reg[0].ts === "number",
    JSON.stringify(reg));
  check("a2 F01 match burst: seen list holds the posted hash", (() => { try { return JSON.parse(env.KAHWA_STATE.store.get("kahwa:seen:2026-11-26") || "[]").length === 1; } catch { return false; } })(),
    String(env.KAHWA_STATE.store.get("kahwa:seen:2026-11-26")));
}

// ---------- (b) F02: corrupt seen value does not lose the end-writes ----------
// NOTE on the precondition: the seen key is NOT pre-seeded corrupt here.
// pickFreshItem re-reads the same key at pick time through its own
// unguarded `JSON.parse` (L7696, outside this range — adjacent finding,
// see the w6w45 report), so a corrupt value at pick time throws before
// any post. The merge guard is instead exercised the way it can actually
// fire: the value turns corrupt AFTER the pick, between the Facebook
// post and the batched end-write merge re-read (hook in the fetch stub).
{
  stubCfg = { feeds: "haya", llm: "slot", graph: "ok" };
  const env = makeEnv();
  globalThis.__w6w45CorruptSeen = () => env.KAHWA_STATE.store.set("kahwa:seen:2026-11-26", "not-json{{{");
  const d = await driveBurst(env, "haya", "2026-11-26", 1);
  delete globalThis.__w6w45CorruptSeen;
  check("b F02 corrupt seen: POST /burst starts (planned 1)", burstOk(d), JSON.stringify(d.body));
  check("b F02 corrupt seen: waitUntil runBurst fulfils (no SyntaxError)", d.settled.length === 1 && d.settled[0].status === "fulfilled",
    JSON.stringify(d.settled.map((s) => s.status + ":" + (s.reason ? String(s.reason.message || s.reason) : ""))));
  check("b F02 corrupt seen: counter bumped to 1", env.KAHWA_STATE.store.get("kahwa:count:haya:2026-11-26") === "1",
    String(env.KAHWA_STATE.store.get("kahwa:count:haya:2026-11-26")));
  check("b F02 corrupt seen: seen list rewritten as valid JSON with the posted hash", (() => { try { return JSON.parse(env.KAHWA_STATE.store.get("kahwa:seen:2026-11-26") || "[]").length === 1; } catch { return false; } })(),
    String(env.KAHWA_STATE.store.get("kahwa:seen:2026-11-26")));
}

// ---------- (c) F02: valid-JSON non-array seen value ("{}") — same guard ----------
{
  stubCfg = { feeds: "haya", llm: "slot", graph: "ok" };
  const env = makeEnv();
  globalThis.__w6w45CorruptSeen = () => env.KAHWA_STATE.store.set("kahwa:seen:2026-11-26", "{}");
  const d = await driveBurst(env, "haya", "2026-11-26", 1);
  delete globalThis.__w6w45CorruptSeen;
  check("c F02 object seen: POST /burst starts (planned 1)", burstOk(d), JSON.stringify(d.body));
  check("c F02 object seen: waitUntil runBurst fulfils (no TypeError)", d.settled.length === 1 && d.settled[0].status === "fulfilled",
    JSON.stringify(d.settled.map((s) => s.status + ":" + (s.reason ? String(s.reason.message || s.reason) : ""))));
  check("c F02 object seen: counter bumped to 1", env.KAHWA_STATE.store.get("kahwa:count:haya:2026-11-26") === "1",
    String(env.KAHWA_STATE.store.get("kahwa:count:haya:2026-11-26")));
  check("c F02 object seen: seen list rewritten as valid JSON with the posted hash", (() => { try { return JSON.parse(env.KAHWA_STATE.store.get("kahwa:seen:2026-11-26") || "[]").length === 1; } catch { return false; } })(),
    String(env.KAHWA_STATE.store.get("kahwa:seen:2026-11-26")));
}

// ---------- (d) control: clean burst still completes ----------
{
  stubCfg = { feeds: "haya", llm: "slot", graph: "ok" };
  const env = makeEnv();
  const d = await driveBurst(env, "haya", "2026-11-26", 1);
  check("d control: POST /burst starts (planned 1)", burstOk(d), JSON.stringify(d.body));
  check("d control: waitUntil runBurst fulfils", d.settled.length === 1 && d.settled[0].status === "fulfilled",
    JSON.stringify(d.settled.map((s) => s.status)));
  check("d control: counter bumped to 1", env.KAHWA_STATE.store.get("kahwa:count:haya:2026-11-26") === "1",
    String(env.KAHWA_STATE.store.get("kahwa:count:haya:2026-11-26")));
}
restoreFetch();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
