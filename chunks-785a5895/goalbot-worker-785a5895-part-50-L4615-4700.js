  if (item.kind === "table2" && /prov/.test(item.sub || "") && q.some((x) => x.lg === item.lg && x.kind === "round_album")) return { due: null, reasons: ["superseded"], supersede: q.find((x) => x.lg === item.lg && x.kind === "round_album").key };
  if (!live) { const m = q.find((x) => !FP_LIVE_ONLY.has(x.kind) && x.kind !== "cupmap"); if (m && item.kind !== "cupmap") return { due: m.due, reasons: ["merge"], merge: m.key, delay: Math.round((m.due - ready) / 60000) }; }
  let t = fpAlign(ready, exact), maxRel = false;
  for (let i = 0; i < 400; i++) {
    if (fpQuiet(t, ctx.ramadan)) { reasons.add("quiet"); t = fpAlign(fpQuietEnd(t, ctx.ramadan), exact); continue; } // quiet hours always win (even over max hold)
    { const mF = fpMin(t); if (fpDow(t) === 5 && mF >= FP.friday[0] && mF < FP.friday[1]) { reasons.add("friday"); t = fpAlign(t + (FP.friday[1] - mF) * 60000, exact); continue; } } // Jumu'ah: like quiet hours, never released early
    if (t - ready >= maxHold * 60000) { if (reasons.size && !reasons.has("quiet") && !reasons.has("friday")) { maxRel = true; reasons.add("maxhold_release"); } break; }
    let block = "";
    const mg = fpMegaAt(t, ctx.mega);
    if (mg) block = "mega:" + mg.h + " - " + mg.a;
    else if (!live) {
      const m = fpMin(t), fri = fpDow(t) === 5;
      if (v.last && t - v.last < FP.gap * 60000 && t >= v.last) block = "gap";
      else if (fpReels(t, ctx.lastReel).some((r) => r <= t && t - r < FP.afterReel * 60000)) block = "after_reel";
      else if ((fri ? FP.slotsFri : FP.slots).some((s) => m >= s - FP.beforeReel && m < s)) block = "before_reel";
    }
    if (!block) break;
    reasons.add(block.startsWith("mega") ? "mega" : block); if (block.startsWith("mega")) reasons.add(block);
    t = exact ? t + 5 * 60000 : fpAlign(t + 60000, false);
  }
  return { due: t, reasons: [...reasons], delay: Math.round((t - ready) / 60000), maxRelease: maxRel };
}
function fpNote(kind, key, extra = {}) { if (FP_PENDING.length < 30) FP_PENDING.push({ kind, key: String(key || "").slice(0, 80), ready: Date.now(), ...extra }); }
async function fpFlush(env) { // after the tick: decide + log every pending non-urgent post (shadow), never throws
  if (env.FEED_PLAN !== "shadow" && env.FEED_PLAN !== "true") { FP_PENDING = []; return null; }
  const P = FP_PENDING.splice(0); if (!P.length) return null;
  try {
    const S = JSON.parse((await env.STATE.get("fp:shadow")) || "null") || { v: { last: 0, q: [] }, log: [] };
    const day = JSON.parse((await env.STATE.get("fp:day:" + t2ymdDZ(P[0].ready))) || "null");
    let lastReel = 0; try { const r = await quotaDO(env, { op: "status", kind: "reel", prefix: "q24:", max: QUOTA_MAX }); lastReel = r.last || 0; } catch {}
    const ctx = { mega: day ? day.mega : [], lastReel, ramadan: env.KAHWA_RAMADAN === "true" };
    for (const it of P) {
      S.v.q = (S.v.q || []).filter((x) => x.due > it.ready - 6 * 3600000);
      const d = fpPlan(it, S.v, ctx);
      if (d.due && !d.merge) { if (!FP_LIVE_ONLY.has(it.kind)) S.v.last = Math.max(S.v.last || 0, d.due); S.v.q.push({ key: it.key, kind: it.kind, lg: it.lg || "", ready: it.ready, due: d.due }); }
      S.log.unshift({ t: new Date(it.ready).toISOString(), kind: it.kind, sub: it.sub || "", lg: it.lg || "", key: it.key, act: d.supersede ? "would_drop" : d.merge ? "would_merge" : d.delay > 0 ? "would_hold" : "same",
        due: d.due ? new Date(d.due).toISOString() : null, delay: d.delay || 0, why: d.reasons, merge: d.merge || null, supersede: d.supersede || null, fixtures: !!day });
    }
    S.v.q = S.v.q.slice(-20); S.log = S.log.slice(0, 300);
    await env.STATE.put("fp:shadow", JSON.stringify(S), { expirationTtl: 30 * 86400 });
    return S.log.slice(0, P.length);
  } catch (e) { return { err: String(e).slice(0, 120) }; }
}
async function fpDaily(env, now = Date.now()) { // 07:00 Algiers: today's fixtures -> mega windows (fp:day) + big-match day for the story plan
  const ymdDZ = t2ymdDZ(now), ev = [];
  const L = [...ESPN_LG.filter((x) => !x.src).map((x) => x.k), "esp.copa_del_rey", "eng.league_cup", "eng.fa", "ger.dfb_pokal", "ita.coppa_italia", "fra.coupe_de_france", "fifa.friendly", "fifa.worldq.caf", "caf.nations"];
  for (const lg of L) {
    try { const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${ymdDZ}`, EH)).json();
      for (const e of j.events || []) { const cs = e.competitions?.[0]?.competitors || [], h = cs.find((x) => x.homeAway === "home"), a = cs.find((x) => x.homeAway === "away");
        const ko = Date.parse(e.date); if (t2ymdDZ(ko) !== ymdDZ) continue;
        const slug = String(e.season?.slug || e.competitions?.[0]?.type?.slug || "");
        ev.push({ ko, home: h?.team?.displayName, away: a?.team?.displayName, lg, final: /^finals?$/.test(slug) || CUP_FINAL_RE.test(slug) }); } } catch {}
  }
  try { for (const e of await tsdbEvents(env, ymd(new Date(now)), 3600)) if (e.home && e.away && e.date) ev.push({ ko: Date.parse(e.date), home: e.home, away: e.away, lg: "alg" }); } catch {}
  const mega = fpMegaFrom(ev), big = ev.some((e) => isTopMatch(e.home, e.away));
  if (big) await spBig(env);
  await env.STATE.put("fp:day:" + ymdDZ, JSON.stringify({ t: new Date(now).toISOString(), n: ev.length, big, mega }), { expirationTtl: 3 * 86400 });
  return { n: ev.length, big, mega };
}
async function fpReport(env) {
  const S = JSON.parse((await env.STATE.get("fp:shadow")) || "null") || { log: [] };
  const today = t2ymdDZ(Date.now()), day = JSON.parse((await env.STATE.get("fp:day:" + today)) || "null");
  const byDay = {};
  for (const l of S.log || []) { const d = t2ymdDZ(Date.parse(l.t)); const b = byDay[d] || (byDay[d] = { items: 0, held: 0, held45: 0, merged: 0, dropped: 0, maxDelay: 0, actualInQuiet: 0, megaHolds: 0 });
    b.items++; if (l.act === "would_hold") b.held++; if (l.delay > 45) b.held45++; if (l.act === "would_merge") b.merged++; if (l.act === "would_drop") b.dropped++;
    b.maxDelay = Math.max(b.maxDelay, l.delay || 0); if ((l.why || []).includes("quiet")) b.actualInQuiet++; if ((l.why || []).includes("mega")) b.megaHolds++; }
  return { mode: env.FEED_PLAN || "false", params: FP, nonUrgentKinds: [...FP_NU], today: { ymd: today, fixtures: day ? { n: day.n, big: day.big, mega: (day.mega || []).map((m) => ({ ko: new Date(m.ko).toISOString(), m: m.h + " - " + m.a, why: m.why })) } : null },
    passCriteria: "0 urgent affected (urgent never logged) · <=1 item/day held >45 min · 0 would-be posts in quiet hours (by construction) · 0 cap drops caused by the hold",
    byDay, queue: (S.v && S.v.q) || [], log: (S.log || []).slice(0, 80) };
}

export const setReach = (v) => { REACH_ON = !!v; };
export { tgNorm, tgChoose, tgRetag, tgSplit, tgIndex, tagsValidate, tagsSelftest, tagsLoad, tagsRoute, tagsState, tagsReset, tagsSet, TAGS_SEED, TG_LATIN_ALLOW, kvbReset, hasBait, reachClean, kvFlush, kvCacheClear, KV_LIMITS, KV_GW_RESERVE, CAF_LG, CAF_LG_NAMES, CAF_LOGO_KEYS, CAF_OFFICIAL, cafEmbL, cafMarkL, cafLayerId, cxLogoL, xl, xurlBig, csz, isTopTeam, isTopMatch, isPopTeam, topLine, popular, leagueAr, capUndo, fpPlan, fpMegaFrom, fpFlush, fpNote, fpDaily, fpReport, fpQuiet, fpAlign, fpIsNU, FP, TOP_RE, send2, publishAlbum, albDrain, albQueue, holdUntil, capAllowed, dayCap, threeClockOk, luKey, t2RoundAlbum, scorersCapture, dzHM, asList, crestFor, crestMatch, crestList, cardCrests, crestLayers, NAT_ISO, sha16, claimOnce, unclaim, evKey, zernioFind, ytRun, fixturesRun, onThisDayRun, spHandle, spDecide, spFresh, postStory, storyDrain, ftStar, playerPk, ppLayers, portraitFor, getLastSc, SP, spDO, isBanned, uaeOk, uaeLive, wrapState, kcHandle, kvUsage, KV_ONLY, _setBanUae, run, bufferPost, bufferPost0, zernioPost, woopPost, shapelessPost, hermosoPost, classifyFbErr, pubHealth, cxSetBudget, cxTsdbCrest, cupsTick, cxActive, cxGroupTick, cxRoundTick, cxFinalTick, cxFinalPost, cxRoundTies, cxMatchCard, cxMatchLayers, cxStandings, cxCards, cxGroupLayers, cxChain, cxNames, cxWikiBoxes, cxClinched, cxCrestPrep, cxPrep, cxComps, CX_GROUPS, CX_ROUNDS, CX_FINALS, CUPS_WIN, bracketRun, cupDay, cupRun, cupNote, cupSide, roundAr, table2Tick, t2Form, t2Standings, t2Layers, t2Render, t2Caption, T2_COMPS, teamKey, playerKey, toArabic, resolve, resolveCheap, cardUrl, scorersBlock, espnScorersFallback, parseScore, tr, pl, teamLookup, playerLookup, guardText, guardImageUrl, translitName, phonOK, resolveNames, tagify, bigTeam, coachOf, groupedLines, POSRANK, POSGRP_AR, koDtLine, espnStatsFor, statsCardUrl, fifaRankingFetch, fifaRankingFetchFifa, fifaRankingFetchWiki, fifaIsoDate, fotmobReferee, refereeLine, rankingCardUrl, rankingCaption, rankingTick, rankingSeed, fifaRowAr, fifaDateStr, kickoffTick, koDecide, koGatePass, koCaption, koFetchDay, koKey, koPublish };
export const getCard = () => CARD;
export const setClaimCrit = (v) => { CLAIM_CRIT = !!v; };
export const getKvLvl = () => KV_LVL;
export const getLastVia = () => LAST_VIA;
export const getLast = () => LAST_SC;

// UAE toggle wrappers: the relaxed ban never leaks past the Asian Cup function that set it
async function run(...a) { try { return await run__0(...a); } finally { BAN_UAE_NT = false; } }
async function cupRun(...a) { try { return await cupRun__0(...a); } finally { BAN_UAE_NT = false; } }
async function bracketRun(...a) { try { return await bracketRun__0(...a); } finally { BAN_UAE_NT = false; } }
async function cxGroupTick(env, C, ...a) { BAN_UAE_NT = uaeOk(env, C && (C.id || C.lg)); try { return await cxGroupTick__0(env, C, ...a); } finally { BAN_UAE_NT = false; } }
async function cxCupJob(env, j, ...a) { BAN_UAE_NT = uaeOk(env, j && j.C && j.C.k); try { return await cxCupJob__0(env, j, ...a); } finally { BAN_UAE_NT = false; } }
