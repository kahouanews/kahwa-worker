//     "paris", "newcastle", "arsenal") made Elche–Atlético Pinatarense and Mirandés–Atlético Tordesillas "popular" (both posted 27 Oct),
//     and "\bFrance\b" on the whole Bluesky line matched the league name "Coupe de France".
const TOP_TEAMS = ["Real Madrid", "Barcelona", "Atlético Madrid", "Atletico Madrid", "Atlético de Madrid", "Atletico de Madrid", "Manchester City", "Man City",
  "Manchester United", "Man United", "Man Utd", "Liverpool", "Arsenal", "Chelsea", "Bayern Munich", "Bayern München", "Bayern Munchen", "FC Bayern", "Bayern",
  "Borussia Dortmund", "Dortmund", "Paris Saint-Germain", "Paris Saint Germain", "Paris SG", "PSG", "Inter", "Inter Milan", "Internazionale", "AC Milan",
  "Juventus", "Napoli", "SSC Napoli", "MC Alger", "MC Algiers", "USM Alger", "USM Algiers", "CR Belouizdad", "JS Kabylie", "ES Setif", "ES Sétif",
  "Algeria", "Morocco", "Egypt", "Argentina", "Brazil", "France", "Spain", "England", "Portugal", "Germany", "Belgium", "Italy", "Croatia", "Türkiye", "Turkey", "Netherlands", "Denmark", "Switzerland", "Norway", "Austria", "Poland", "Sweden", "Serbia", "Ukraine", "Wales", "Scotland", "Czech Republic", "Czechia"];
const POP_TEAMS = [...TOP_TEAMS, "AS Roma", "Roma", "Marseille", "Olympique Marseille", "Olympique de Marseille", "Tottenham", "Tottenham Hotspur", "Spurs",
  "Newcastle", "Newcastle United"];
const ALG_MEGA = ["MC Alger", "MC Algiers", "USM Alger", "USM Algiers", "CR Belouizdad", "JS Kabylie", "ES Setif", "ES Sétif", "Algeria"];
const keySet = (L) => new Set(L.map((x) => teamKey(x).k));
const TOP_K = keySet(TOP_TEAMS), POP_K = keySet(POP_TEAMS), ALGM_K = keySet(ALG_MEGA);
let TOP_AR = null, POP_AR = null, ALGM_AR = null;
const arSet = (L) => new Set(L.map((x) => teamLookup(x)).filter(Boolean));
function teamIn(n, K, which) { // exact identity: normalized key, or the same dictionary Arabic name; women / youth / reserve sides never
  if (!n) return false; const t = teamKey(n); if (t.women || t.youth || !t.k) return false;
  if (/\b(ii|b|c|castilla|atletic|atletico b|next gen|primavera|reserves?|u\d\d)$/.test(t.k) && !K.has(t.k)) return false;
  if (K.has(t.k)) return true;
  if (which === "top") TOP_AR = TOP_AR || arSet(TOP_TEAMS); else if (which === "pop") POP_AR = POP_AR || arSet(POP_TEAMS); else ALGM_AR = ALGM_AR || arSet(ALG_MEGA);
  const a = teamLookup(n); return !!a && (which === "top" ? TOP_AR : which === "pop" ? POP_AR : ALGM_AR).has(a);
}
const isTopTeam = (n) => teamIn(n, TOP_K, "top");
const isTopMatch = (h, a) => isTopTeam(h) || isTopTeam(a);
const isPopTeam = (n) => teamIn(n, POP_K, "pop");
const isAlgMega = (n) => teamIn(n, ALGM_K, "alg");
// Bluesky first line -> TOP? (teams from parseScore; regex fallback only when the line cannot be parsed)
function topLine(line, card) {
  if (card && card.homeEn) return isTopMatch(card.homeEn, card.awayEn);
  const sc = parseScore(String(line || "").replace(/\s\((?!agg)[^)]*\)/g, ""));
  if (sc) return isTopMatch(sc.home, sc.away);
  return TOP_RE.test(String(line || ""));
}

// (C) daily cap counter: a reserved slot is given back when nothing went out (guard_block / dup_block / quota_skip / plan_block,
//     dup_event, Make cap). Before: pday:2026-10-27 read 27 with ~16 real posts (12 guard blocks + 4 dup events counted tonight).
let CAP_K = "";
async function capUndo(env) {
  const k = CAP_K; CAP_K = ""; if (!k) return;
  try { const n = parseInt((await env.STATE.get(k)) || "0"); if (n > 0) await env.STATE.put(k, String(n - 1), { expirationTtl: 172800 }); } catch {}
}

// (C) unknown competition names (Bluesky league strings) -> omitted instead of a Latin word that the guard blocks (lost post).
let LG_UNMAPPED = ""; const LG_SEEN = new Set();
const LG_MORE = { "League Cup": "كأس الرابطة الإنجليزية", "EFL Cup": "كأس الرابطة الإنجليزية", "Carabao Cup": "كأس الرابطة الإنجليزية", "FA Cup": "كأس الاتحاد الإنجليزي",
  "Community Shield": "درع المجتمع الإنجليزي", "FA Community Shield": "درع المجتمع الإنجليزي", "DFB Pokal": "كأس ألمانيا", "DFB-Pokal": "كأس ألمانيا",
  "DFL Supercup": "كأس السوبر الألماني", "DFL-Supercup": "كأس السوبر الألماني", "Super Cup": "", "Copa del Rey": "كأس ملك إسبانيا", "Supercopa": "كأس السوبر الإسباني",
  "Supercopa de Espana": "كأس السوبر الإسباني", "Supercopa de España": "كأس السوبر الإسباني", "Coppa Italia": "كأس إيطاليا", "Supercoppa": "كأس السوبر الإيطالي",
  "Supercoppa Italiana": "كأس السوبر الإيطالي", "Coupe de France": "كأس فرنسا", "Trophée des Champions": "كأس السوبر الفرنسي", "Trophee des Champions": "كأس السوبر الفرنسي",
  "UEFA Super Cup": "كأس السوبر الأوروبي", "CAF Super Cup": "كأس السوبر الإفريقي", "Algerian Cup": "كأس الجزائر", "Algerian Super Cup": "كأس السوبر الجزائري",
  "Gulf Cup of Nations": "كأس الخليج العربي", "Kirin Cup": "كأس كيرين", "CONCACAF Nations League": "دوري أمم الكونكاكاف", "UEFA Conference League": "دوري المؤتمر الأوروبي",
  "Club World Cup": "كأس العالم للأندية", "FIFA Club World Cup": "كأس العالم للأندية", "Intercontinental Cup": "كأس القارات للأندية", "FIFA Intercontinental Cup": "كأس القارات للأندية" };

// ===================== (B) FEED PLAN — SHADOW MODE (FEED_PLAN = false | shadow | true) =====================
// work/best-times/SPACING_ANALYSIS.md §4. Shadow = publishes exactly as today and logs what the rule WOULD do (hold / merge / supersede, when).
// Fixes of §3 are in the design: max hold never overrides quiet hours (1); albums are seen too (2: publishAlbum + send2); nothing is gated
// at publish time, the live version enqueues (3); per kind: cxqual/qualified/champion never (4); per-item ready time (5); reel times from the
// QuotaDO reel list = every reel publisher (6); release times aligned to the table2 tick :10/:25/:40/:55 (7); fixed TOP matching (8);
// mega windows from the 07:00 fixture fetch, not from lineup cards (9); Friday Jumu'ah hold (11); Ramadan flag KAHWA_RAMADAN (12); merge logged (13).
// State: STATE key fp:shadow {v:{last, q[]}, log[]} (DO store, one get + one put per flush), fp:day:<Algiers ymd> mega windows.
// Nothing here can stop or delay a post: it runs AFTER the tick (fpFlush), wrapped in try/catch.
const FP = { gap: 30, afterReel: 15, beforeReel: 10, slots: [11 * 60 + 35, 13 * 60], slotsFri: [11 * 60 + 35, 15 * 60], fixedReels: [9 * 60, 11 * 60 + 35, 13 * 60],
  fixedReelsFri: [9 * 60, 11 * 60 + 35, 15 * 60], maxHold: 60, maxHoldCupmap: 30, quiet: [30, 10 * 60 + 30], quietRamadan: [150, 10 * 60 + 30], friday: [12 * 60 + 20, 13 * 60 + 50],
  half1: [0, 47], half2: [62, 110], tickMod: 10 };
const FP_NU = new Set(["table2", "scorers", "cxgroup", "cxround", "round_album", "cupmap", "calalbum", "spotlight"]); // non-urgent kinds
const FP_LIVE_ONLY = new Set(["calalbum", "spotlight"]); // gateway albums: SchedDO places them; the rule only adds the mega-half check
const fpIsNU = (kind) => FP_NU.has(kind);
let FP_PENDING = [], FP_SUB = "";
const fpMin = (ms) => dzHM(ms);
const fpDow = (ms) => new Date(ms + 3600000).getUTCDay();
function fpQuiet(ms, ramadan) { const m = fpMin(ms), q = ramadan ? FP.quietRamadan : FP.quiet; return m >= q[0] && m < q[1]; }
function fpQuietEnd(ms, ramadan) { const q = ramadan ? FP.quietRamadan : FP.quiet, d = new Date(ms + 3600000); d.setUTCHours(Math.floor(q[1] / 60), q[1] % 60, 0, 0); return d.getTime() - 3600000; }
function fpMegaAt(ms, mega) { for (const e of mega || []) { const m = (ms - e.ko) / 60000; if ((m >= FP.half1[0] && m < FP.half1[1]) || (m >= FP.half2[0] && m < FP.half2[1])) return e; } return null; }
function fpReels(ms, lastReel) { // known reel times around ms: fixed slots of that Algiers day + the last real reel (QuotaDO)
  const fri = fpDow(ms) === 5, d0 = ms - fpMin(ms) * 60000 - (new Date(ms).getUTCSeconds() * 1000 + new Date(ms).getUTCMilliseconds());
  const L = (fri ? FP.fixedReelsFri : FP.fixedReels).map((m) => d0 + m * 60000); if (lastReel) L.push(lastReel); return L;
}
function fpAlign(ms, exact) { if (exact) return ms; let t = Math.ceil(ms / 60000) * 60000; while (new Date(t).getUTCMinutes() % 15 !== FP.tickMod) t += 60000; return t; }
function fpMegaFrom(events) { // events [{ko(ms), home, away, final?, lg?}] -> mega matches (§4.2): TOP-vs-TOP, any big Algerian club / Algeria NT, a final, Ahly-Zamalek / Raja-Wydad
  const out = [];
  for (const e of events || []) {
    if (!e || !e.ko || !e.home || !e.away || isBanned(`${e.home} ${e.away}`)) continue;
    let why = "";
    if (isTopTeam(e.home) && isTopTeam(e.away)) why = "top-vs-top";
    else if (isAlgMega(e.home) || isAlgMega(e.away)) why = "algeria";
    else if (e.final) why = "final";
    else { const a = [teamLookup(e.home), teamLookup(e.away)].sort().join("|"); if (a === ["الأهلي المصري", "الزمالك"].sort().join("|") || a === ["الرجاء", "الوداد"].sort().join("|")) why = "arab-derby"; }
    if (why) out.push({ ko: e.ko, h: e.home, a: e.away, why });
  }
  return out;
}
// one decision. item {key, kind, lg, ready}; v {last, q:[{key,kind,lg,ready,due}]}; ctx {mega[], lastReel, ramadan}
function fpPlan(item, v, ctx = {}) {
  const ready = item.ready, reasons = new Set(), live = FP_LIVE_ONLY.has(item.kind), exact = live;
  const maxHold = item.kind === "cupmap" ? FP.maxHoldCupmap : FP.maxHold;
  const q = (v.q || []).filter((x) => x.due > ready);