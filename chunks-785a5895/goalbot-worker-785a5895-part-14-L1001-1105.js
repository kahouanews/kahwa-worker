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
      let ar = toArabic(p.record?.text || "", actor);
      if (!ar) continue;
      if (LG_UNMAPPED && !dry && !LG_SEEN.has(LG_UNMAPPED)) { LG_SEEN.add(LG_UNMAPPED); await guardLog(env, "league_unmapped", LG_UNMAPPED, [actor]); }
      const card = CARD;
      if ((ar.startsWith("🏁") || ar.startsWith("⏸️")) && card) { // FT + HT: scorers (names + minutes) in the caption AND on the card
        try {
          const sc0 = parseScore((p.record?.text || "").split("\n")[0].replace(/\s\((?!agg)[^)]*\)/g, ""));
          let texts = [], cur = "", blk = "";
          for (let pg = 0; pg < 6 && !blk; pg++) { // deeper than 3: a busy feed buries the goals (Uganda-Botswana 2026-11-14: both goals past post 100)
            const j2 = await (await fetch(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${actor}&limit=100&filter=posts_no_replies${cur ? "&cursor=" + encodeURIComponent(cur) : ""}`)).json();
            texts = texts.concat((j2.feed || []).map((f) => f.post?.record?.text || "")); cur = j2.cursor;
            LAST_SC = null;
            blk = sc0 ? scorersBlock(texts, sc0) : "";
            if (!cur) break;
          }
          let fb = null;
          if (!blk && sc0) { try { fb = await espnScorersFallback(env, sc0); } catch {} } // feed has no goal posts: ESPN minutes (no names there)
          if (blk || fb) {
            const ins = blk || fb.blk;
            ar = ar.includes("\n\n🏆") ? ar.replace("\n\n🏆", ins + "\n\n🏆") : ar.replace("\n\n#[[", ins + "\n\n#[[");
            card.hsc = blk ? LAST_SC.home.join("\n") : fb.home.join("\n"); card.asc = blk ? LAST_SC.away.join("\n") : fb.away.join("\n");
            if (blk && ar.startsWith("🏁")) { try { const st = ftStar(LAST_SC.goals, LAST_SC.sc); if (st) card.pp = await portraitFor(env, st); } catch {} } // FT scorer portrait (Wikimedia library, else none)
          }
        } catch {}
      }
      ar = tagify(await resolve(ar, env));
      if (isBanned(ar)) continue;
      const kind = ar.startsWith("⚽") ? "goal" : ar.startsWith("🏁") ? "ft" : ar.startsWith("🔔") ? "ko" : ar.startsWith("⏸️") ? "ht" : ar.startsWith("🟥") ? "red" : (ar.includes("VAR") || ar.includes("إلغاء الهدف") || ar.includes("تقنية الفيديو")) ? "var" : "pen";
      const top = topLine((p.record?.text || "").split("\n")[0], card); // audit 2026-10-28: teams, not substrings
      const arab = card && card.homeEn && (CX_ARAB_NT.test(card.homeEn) || CX_ARAB_NT.test(card.awayEn)); // Arab matches -> detailed even when not top
      if (!top && !arab && kind !== "ft") continue;
      // owner 2026-11-14: kickoff posts EVEN when the lineup card is already out (KO_MERGE suppression removed — the lineup and the kickoff are different posts)
      CAP_TIER = top && kind === "ft" ? "A" : top && kind === "ko" ? "B" : "C";
      if (!dry && !(await dayCap(env, top && (kind === "ft" || kind === "ko")))) { CAP_TIER = ""; continue; }
      CAP_TIER = "";
      let image = `${env.SELF_URL || "https://kahwa-goalbot.monobb558.workers.dev"}/img/${kind}.jpg`;
      if (card) { for (const k of ["home", "away", "sub", "hsc", "asc"]) if (card[k]) card[k] = (await resolve(card[k], env)).replace(/^#/, ""); if (!dry || env.CREST_DRY === "true") await cardCrests(env, card, actor);
        let merged = null; // owner 2026-11-16 (M-1 pick = Sample C): FT always uses the standard two-column card; merged stats card is HT-only now
        if (kind === "ht" && card.hcr && card.acr && card.lgEn) { try { const st = await espnStatsFor(env, { home: card.homeEn, away: card.awayEn, league: card.lgEn, hs: card.hs, as: card.as }); if (st) { card.stats = st; merged = statsCardUrl(kind, card); } } catch {} }
        image = merged || cardUrl(kind, card);
        if (card.hcr && !dry) image = await warmCard(image, () => { delete card.hcr; delete card.acr; delete card.stats; return cardUrl(kind, card); }); }
      CLAIM_CRIT = !!top; // KV guard v2: TOP events still go out if every dedupe store is down
      let evK = "";
      if (!dry && env.EV_DEDUPE !== "false") { evK = "ev:" + (await sha16(evKey(kind, ar))); if (!(await claimOnce(env, evK, 6 * 3600, actor))) { await guardLog(env, "dup_event", ar, [actor]); await capUndo(env); continue; } }
      out.push({ actor, message: ar, image });