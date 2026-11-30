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
    if (r === true) { await guardLog(env, "failover_posted", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: via " + (LAST_VIA || "?") + " " + String(ev.message || "").slice(0, 80), [ev.actor, LAST_VIA || ""]); return "posted"; }
    if (r === "dup_block") { await guardLog(env, "failover_dup_block", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: content already out (pub: claim)", [ev.actor]); return "dup"; } // same content already published — drop, never retry
    if (r === "guard_block") { await guardLog(env, "failover_guard_block", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: pre-publish guard refused it", [ev.actor]); return "blocked"; } // will never pass the guard — drop
    await unclaim(env, ck); // nothing went out: release the fo claim so the next tick can retry inside MAX_AGE (bufferPost already released its pub: claim)
    await guardLog(env, "failover_post_failed", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: chain failed (" + String(r) + "), retry next tick", [ev.actor]);
    return "failed";
  } catch { return "failed"; } finally { CLAIM_CRIT = prevCrit; }
}
async function foEvaluate(env, dry = false) { // evaluate pending events vs the live worker; returns the decision; never throws
  const now = Date.now();
  const shadow = env.FAILOVER_SHADOW !== "false"; // default ON (shadow = log only)
  const armed = !shadow, gatesOpen = env.ENABLED === "true";
  let list = [];
  try { list = JSON.parse((await env.STATE.get("fo:pending")) || "[]"); } catch {}
  const fresh = list.filter((x) => x && x.eventTime && now - Date.parse(x.eventTime) < MAX_AGE_MS); // prune past the 15-min window
  const check = await foCheck(env);
  const out = { shadow, livePostWired: FO_LIVE_POST_WIRED && armed && gatesOpen, checkedAt: check.checkedAt, liveOk: check.ok, liveLastOk: check.lastOk || null, liveErr: check.err || null, pending: fresh.length, wouldPost: [], alive: [], inconclusive: [], posted: [], postFailed: [] };
  if (armed && !gatesOpen) console.log("[failover] ARMED (FAILOVER_SHADOW=false) but ENABLED!=true — posting gated off, logging only");
  if (!check.ok) { // fail closed: cannot tell whether the live worker is dead
    out.inconclusive = fresh.map((x) => x.uri);
    console.log("[failover] INCONCLUSIVE live check failed (" + (check.err || "?") + "); pending=" + fresh.length + "; posting nothing");
  } else {
    for (const ev of fresh) {
      const et = Date.parse(ev.eventTime);
      if (check.lastOkMs >= et) { out.alive.push(ev.uri); continue; } // live worker posted at/after this event: alive (proxy — lastOk is its last post of any event)
      if (now - et < FO_GRACE_MS) continue; // inside the 5-min grace: wait
      out.wouldPost.push(ev.uri); // grace expired and the live worker still hasn't posted at/after this event
      if (shadow || dry) { console.log("[failover] WOULD POST " + ev.kind + " " + ev.actor + " " + ev.eventTime + " :: " + String(ev.message || "").slice(0, 80) + " (live lastOk " + check.lastOk + ")"); continue; } // shadow mode, or a read-only dry run: log only, never post
      const pr = await foPost(env, ev); // ARMED: send it through the normal publish chain
      if (pr === "posted") { out.posted.push(ev.uri); console.log("[failover] POSTED " + ev.kind + " " + ev.actor + " " + ev.eventTime + " :: via " + LAST_VIA + " (live lastOk " + check.lastOk + ")"); }
      else if (pr === "failed" || pr === "gated") out.postFailed.push(ev.uri); // nothing went out: keep in pending, retry next tick (inside MAX_AGE)
      // "dup" / "blocked": already out / never postable — dropped below (foPost already guard-logged)
    }
  }
  const keep = fresh.filter((x) => !out.alive.includes(x.uri) && (!out.wouldPost.includes(x.uri) || out.postFailed.includes(x.uri))); // drop alive + handled events; keep grace-period, inconclusive, and failed/gated ones for retry
  if (!dry) { // persist the decision (real ticks only; dry runs are read-only)
    try { await env.STATE.put("fo:shadow:last", JSON.stringify({ ...out, at: new Date().toISOString() })); } catch {}
    if (keep.length !== list.length) { try { await env.STATE.put("fo:pending", JSON.stringify(keep)); } catch {} }
    if (shadow) for (const uri of out.wouldPost) { const ev = fresh.find((x) => x.uri === uri); if (ev) await guardLog(env, "failover_would_post", ev.kind + " " + ev.actor + " " + ev.eventTime + " :: " + String(ev.message || "").slice(0, 80), [ev.actor]); } // armed mode: foPost already guard-logged posted/dup/blocked/failed per event
  }
  return out;
}
async function run__0(env, dry = false) {
  const out = []; STORY_AFTER = [];
  if (env.STATE.prefetch) await env.STATE.prefetch(ACTORS.map((a) => "last:" + a)); // one DO call for all 13 bots
  for (const actor of ACTORS) {
    const r = await fetch(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${actor}&limit=20&filter=posts_no_replies`);
    if (!r.ok) continue;
    const feed = (await r.json()).feed || [];
    const key = `last:${actor}`;
    const last = await env.STATE.get(key);
    const items = feed.map((f) => f.post).filter((p) => !f_isRepost(p));
    if (!items.length) continue;
    if (!last) { // first run: remember newest, post nothing
      if (!dry) await env.STATE.put(key, items[0].indexedAt);
      continue;
    }
    const fresh = items.filter((p) => p.indexedAt > last && Date.now() - Date.parse(p.indexedAt) < MAX_AGE_MS).reverse();
    for (const p of fresh) {
      BAN_UAE_NT = uaeLive(env, p.record?.text || ""); // Asian Cup finals only