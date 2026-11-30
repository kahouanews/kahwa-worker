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
