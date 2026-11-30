  LG_UNMAPPED = ""; if (!lg || /[A-Za-z]/.test(lg)) { LG_UNMAPPED = sc.league || "?"; lg = ""; } // unknown competition -> omitted (a Latin name is blocked by the guard = lost post)
  const tag = `${lg ? `\n\n🏆 ${lg}` : ""}\n\n${[ht(tr(sc.home)), ht(tr(sc.away)), ...(lg ? [ht(lg)] : []), "#كرة_القدم", "#كورة", "#Football", "#Kahwa_sports"].join(" ")}`;
  CARD = { home: tr(sc.home), away: tr(sc.away), hs: sc.hs, as: sc.as, sub: lg, lg, dt: koDtLine(), homeEn: sc.home, awayEn: sc.away, lgEn: sc.league, caf: CAF_NAME_KEY[String(sc.league || "").trim()] || false };
  let m;
  if ((m = text.match(/^VARX\s([\d+?]+)'/))) {
    return `❌ إلغاء الهدف بعد العودة لتقنية الفيديو في الدقيقة ${m[1]}\n\n${scoreLine(sc)}${tag}`;
  }
  // Goals: "GOAL! 83' — T. Makubo scores for X." | "Name 39' — Goal for X." | "Name 39' — Own goal, for X." | "GOAL! 85' — X."
  if ((m = text.match(/^GOAL!\s([\d+]+)'\s—\s(.+?)\sscores for\s(.+?)\.\s/))) {
    const pen = /pen/i.test(text) ? " (ركلة جزاء)" : "";
    CARD.sub = `${pl(m[2], m[3])} (${tr(m[3])}) في الدقيقة ${m[1]}${pen}`;
    return `⚽ هدف! ${pl(m[2], m[3])} يسجل لـ${tr(m[3])} في الدقيقة ${m[1]}${pen}\n\n${scoreLine(sc)}${tag}`;
  }
  if ((m = text.match(/^(.+?)\s([\d+]+)'\s—\sGoal for\s(.+?)\.\s/))) {
    const pen = /pen/i.test(text) ? " (ركلة جزاء)" : "";
    CARD.sub = `${pl(m[1], m[3])} (${tr(m[3])}) في الدقيقة ${m[2]}${pen}`;
    return `⚽ هدف! ${pl(m[1], m[3])} يسجل لـ${tr(m[3])} في الدقيقة ${m[2]}${pen}\n\n${scoreLine(sc)}${tag}`;
  }
  if ((m = text.match(/^(.+?)\s([\d+]+)'\s—\sOwn goal, for\s(.+?)\.\s/))) {
    CARD.sub = `هدف عكسي — ${pl(m[1])} لصالح ${tr(m[3])} في الدقيقة ${m[2]}`;
    return `⚽ هدف عكسي! ${pl(m[1])} يسجل خطأ في مرماه لصالح ${tr(m[3])} في الدقيقة ${m[2]}\n\n${scoreLine(sc)}${tag}`;
  }
  if ((m = text.match(/^GOAL!\s([\d+]+)'\s—\s(.+?)\.\s/))) {
    CARD.sub = `هدف لـ${tr(m[2])} في الدقيقة ${m[1]}`;
    return `⚽ هدددف لـ${tr(m[2])} في الدقيقة ${m[1]}!\n\n${scoreLine(sc)}${tag}`;
  }
  if (/^🏁 FULLTIME/.test(text)) return `${ftLine(sc)}\n\n${scoreLine(sc)}${tag}`;
  if (/^⏸️ HALFTIME/.test(text)) return `⏸️ نهاية الشوط الأول\n\n${scoreLine(sc)}${tag}`; // owner 2026-11-14: halftime card (was dead code after GOALS_ONLY)
  if (env_kickoff && /^⚽ KICKOFF/.test(text)) return `🔔 انطلاق المباراة: ${flagOf(sc.home)}${tr(sc.home)} ضد ${flagOf(sc.away)}${tr(sc.away)}${tag}`;
  if ((m = text.match(/^PENALTY MISSED!\s([\d+]+)'\s—\s(.+?)'s penalty is (?:missed|saved) for\s(.+?)\.\s/))) {
    CARD.sub = `${pl(m[2], m[3])} (${tr(m[3])}) في الدقيقة ${m[1]}`;
    return `❌ ضربة جزاء ضائعة! ${pl(m[2], m[3])} يضيّع ركلة جزاء لـ${tr(m[3])} في الدقيقة ${m[1]}\n\n${scoreLine(sc)}${tag}`;
  }
  if (/^PENALTY MISSED!/.test(text)) return `❌ ضربة جزاء ضائعة!\n\n${scoreLine(sc)}${tag}`;
  if ((m = text.match(/^🟥\s(?:Red Card|Second Yellow \(off\))\s([\d+]+)'\s(?:—\s(.+?)\s)?\((.+?)\)/))) { // owner 2026-11-15: red card posts (was dead code after GOALS_ONLY)
    return `🟥 بطاقة حمراء${m[2] ? " لـ" + pl(m[2], m[3]) : ""} (${tr(m[3])}) في الدقيقة ${m[1]}\n\n${scoreLine(sc)}${tag}`;
  }
  if (GOALS_ONLY) return null;
  if (/missed penalty|penalty missed|penalty saved/i.test(text)) {
    return `❌ ضربة جزاء ضائعة!\n\n${scoreLine(sc)}${tag}`;
  }
  if (/^⏸️ HALFTIME/.test(text)) return `⏸️ نهاية الشوط الأول\n\n${scoreLine(sc)}${tag}`;
  if (/^🏁 FULLTIME/.test(text)) return `${ftLine(sc)}\n\n${scoreLine(sc)}${tag}`;
  if (env_kickoff && /^⚽ KICKOFF/.test(text)) return `🔔 انطلاق المباراة: ${flagOf(sc.home)}${tr(sc.home)} ضد ${flagOf(sc.away)}${tr(sc.away)}${tag}`;
  return null; // skip substitutions, yellow cards, lineups, ratings, 2nd half
}

// Volume rules (user OK 2026-10-26 "احسنت"): live goals/VAR/missed pens only for TOP matches; others = FT card only; kickoff only for TOP (user 14:08); daily cap DAILY_CAP (default 30); TOP kickoff/lineup/FT exempt.
// audit 2026-10-28: TOP is decided by team identity (isTopMatch/topLine, audit2 patch). This regex is only the fallback for an unparseable line:
// no bare "Atlético" (every Atlético X matched), no country words (league names like "Coupe de France" matched), reserve/other-country namesakes excluded.
const TOP_RE = /Real Madrid(?! Castilla| B\b)|\bBarcelona\b(?! SC| B\b| Atl)|Atl[eé]tico(?: de)? Madrid|Manchester City|Man City|Manchester United|Man United|\bLiverpool\b(?! Montevideo)|\bArsenal\b(?! Tula| de Sarand)|\bChelsea\b|\bBayern\b(?! II| Hof)|\bDortmund\b(?! II)|Paris S(?:aint|t\.?\b|G\b|-G\b)|\bPSG\b|\bInter\b(?! Miami| Turku| Club| Bratislava| Kashi| de )|Internazionale|AC Milan|Juventus(?! Next)|\bNapoli\b|MC Alger|USM Alger|CR Belouizdad|JS Kabylie|ES S[eé]tif/;
async function dayCap(env, exempt = false) {
  const k = "pday:" + new Date().toISOString().slice(0, 10), n = parseInt((await env.STATE.get(k)) || "0");
  if (!capAllowed(env, CAP_TIER, n, exempt)) { await guardLog(env, "day_cap", "tier " + (CAP_TIER || (exempt ? "exempt" : "C")) + " n=" + n, []); return false; }
  await env.STATE.put(k, String(n + 1), { expirationTtl: 172800 }); CAP_K = k; return true;
}
let STORY_AFTER = [];
// ===== Shadow failover (tffh copy only, 2026-11-10; live-post wiring phase 2, 2026-11-10) =====
// The Monobb558 worker stays the LIVE publisher; this tffh copy only WATCHES
// it. On every tick the copy fetches the live worker's public ?zstat=1 and
// reads lastOk (its last successful post). A postable big-team event seen by
// this copy is recorded in fo:pending; if the event is older than
// FO_GRACE_MS and the live worker's lastOk is still older than the event,
// the live worker is presumed dead. SHADOW MODE (FAILOVER_SHADOW="true",
// the default): only LOG "WOULD POST" (console + fo:shadow:last KV +
// guardLog) and post NOTHING. ARMED MODE (FAILOVER_SHADOW="false"):
// foPost() sends the event through the normal publish chain (bufferPost:
// buffer > zernio > woop > hermoso > shapeless), with the same claimOnce
// dedupe — a per-event fo:claim key first, then bufferPost's own pub:
// claim — and only while the master switch ENABLED is "true" (the same
// gate as the normal live-goal path; ENABLED2 governs the secondary jobs,
// which failover never touches). No extra day-cap slot: run__0 already
// counted the event when it was first seen. No story, no Make fallback.
// A failed post is retried on later ticks until the 15-min MAX_AGE window
// prunes the event; a dup/guard block drops it.
// Fail CLOSED: a failed ?zstat=1 fetch or a null lastOk means
// "inconclusive" — log it and post nothing. A network blip never flips.
// livePostWired in the foEvaluate result (and ?zstat=1) is true ONLY when
// the wiring exists AND the flag is armed AND ENABLED is "true".
// Live-goal loop only (daily/5-min jobs are NOT included here).
async function foCheck(env) { // liveness probe of the live (Monobb558) worker; never throws
  const url = (env.LIVE_URL || "https://kahwa-goalbot.monobb558.workers.dev") + "/?zstat=1";
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) return { ok: false, err: "http " + r.status, checkedAt: new Date().toISOString() };
    const j = await r.json().catch(() => null);
    const t = j && j.lastOk && j.lastOk.t ? Date.parse(j.lastOk.t) : NaN;
    if (!j || isNaN(t)) return { ok: false, err: "no lastOk", checkedAt: new Date().toISOString() };
    return { ok: true, lastOk: j.lastOk.t, lastOkMs: t, checkedAt: new Date().toISOString() };
  } catch (e) { return { ok: false, err: String(e && e.message || e).slice(0, 120), checkedAt: new Date().toISOString() }; }
}
async function foRecord(env, ev) { // record a postable event seen by this copy (real ticks only); never throws
  try {
    const list = JSON.parse((await env.STATE.get("fo:pending")) || "[]");
    if (list.some((x) => x.uri === ev.uri)) return;
    list.push(ev);
    await env.STATE.put("fo:pending", JSON.stringify(list.slice(-FO_MAX_PENDING)));
  } catch {}
}
const FO_LIVE_POST_WIRED = true; // phase-2 (2026-11-10): the armed live-post path (foPost -> bufferPost) exists in this build; the reported indicator is still false until armed (see foEvaluate)
async function foPost(env, ev) { // ARMED MODE ONLY: post one dead-worker event via the normal publish chain; returns "posted" | "dup" | "blocked" | "failed" | "gated"; never throws
  if (env.ENABLED !== "true") return "gated"; // master publishing switch (same gate as the normal live-goal path in run__0)
  const text = ev.full || ev.message || "";
  if (!text) return "blocked";
  const prevCrit = CLAIM_CRIT; CLAIM_CRIT = true; // this event already passed every guard in run__0 and would otherwise be lost: TOP-event posture (memory-only claim if DO+KV are both down)
  try {
    const ck = "fo:claim:" + (await sha16(ev.uri || text)); // failover-path dedupe: one event must never post twice, even if foEvaluate runs twice (tick + retry)
    if (!(await claimOnce(env, ck, 43200, "fo"))) { await guardLog(env, "failover_dup_claim", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: already claimed by an earlier failover pass", [ev.actor]); return "dup"; }
    let r = false;
    try { r = await bufferPost(env, text, ev.image || ""); } catch { r = false; } // publish chain: buffer > zernio > woop > hermoso > shapeless; NO Make fallback (the chain's own pub: dedupe must stay the single guard against double-posting with a recovering live worker)