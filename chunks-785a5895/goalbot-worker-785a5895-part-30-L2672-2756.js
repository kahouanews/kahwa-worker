        if (Number.isFinite(hso) && Number.isFinite(aso) && hso !== aso) { // shootout scores are the most reliable winner signal (ESPN series/competitor winner flags were wrong e.g. Al-Merrikh v Horoya 24 Oct 2026)
          const so = hso > aso ? "h" : "a";
          if (ns && ns !== so) win = null; // note and shootout disagree -> never post a possibly wrong winner
          else { win = so; pens = `${Math.max(hso, aso)}-${Math.min(hso, aso)}`; }
        }
      }
      return { id: e.id, date: e.date, st: e.status?.type?.state, slug, home: h.team?.displayName, away: a.team?.displayName, hid: h.id, aid: a.id,
        hs: h.score, as: a.score, hl: h.team?.logo || "", al: a.team?.logo || "", hso: h.shootoutScore ?? "", aso: a.shootoutScore ?? "", win, agg: agg.replace(/\.0/g, ""), pens, ag: away }; });
  } catch {}
  if (!ev.length) { const fb = await fotmobCupDay(env, lg, day); if (fb) ev = fb; else ev.fmDead = true; } // ESPN dead/empty -> FotMob (2026-11-16); both dead -> [] + fmDead flag, never null (4 callers iterate it)
  if (!ev.fmDead) await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: ev.some((e) => e.st !== "post") || ev.legUnknown ? 600 : 86400 });
  return ev;
}
async function nextMatch(env, lg, tid, after) {
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/teams/${tid}/schedule?fixture=true`, EH)).json();
    const e = (j.events || []).find((x) => Date.parse(x.date) > Date.parse(after) + 3600000); if (!e) return null;
    const cs = e.competitions?.[0]?.competitors || [], o = cs.find((x) => x.id !== String(tid) && x.team?.id !== String(tid));
    return { date: e.date, opp: o?.team?.displayName || "", home: cs.find((x) => x.homeAway === "home")?.id === String(tid) };
  } catch { return null; }
}
async function cupRun__0(env, dry = false, only = null) {
  const out = [], now = Date.now(), days = [ymd(new Date(now - 86400000)), ymd(new Date(now))];
  const dz = cxDZ(now), POOL = [...CUPS, ...CUPS_WIN.filter((c) => !cxOff(env, c.k) && cxFlag(env, c.flag) && dz >= c.from && dz <= c.to)];
  const slot = Math.floor(now / 300000), list = only ? [...CUPS, ...CUPS_WIN].filter((c) => c.k === only) : [POOL[(2 * slot) % POOL.length], POOL[(2 * slot + 1) % POOL.length]];
  let posted = false;
  for (const C of list) for (const day of days) { BAN_UAE_NT = uaeOk(env, C.k);
    const ev = await cupDay(env, C.k, day); if (ev.fmDead) out.push({ lg: C.k, day, skip: "cupday null" }); if (!ev.length) continue;
    const ko = ev.filter((e) => e.win);
    const anyPop = ev.some((e) => popular(e.home) || popular(e.away));
    // 1) one post per decided tie with a popular team
    for (const e of ko) {
      const W = e.win === "h" ? e.home : e.away, L = e.win === "h" ? e.away : e.home, wid = e.win === "h" ? e.hid : e.aid;
      const qk = "q:" + e.id, qk2 = "q2:" + C.k + "|" + cupNorm(e.home) + "|" + cupNorm(e.away) + "|" + day; // source-agnostic dedupe: the same tie must not post twice if the source flips ESPN<->FotMob
      if (!C.all && !(popular(W) || popular(L))) continue;
      if (C.slugRe && !C.slugRe.test(e.slug || "")) continue;
      if (isBanned(`${e.home} ${e.away}`)) { if (!dry) { await env.STATE.put(qk, "rule", { expirationTtl: 2592000 }); await env.STATE.put(qk2, "rule", { expirationTtl: 2592000 }); } continue; } // never anything with UAE/Israel
      if (posted) break; // one post per run (50-subrequest limit; the next run takes the next tie)
      if (!dry && ((await env.STATE.get(qk)) || (await env.STATE.get(qk2)))) continue;
      if (!dry && now - Date.parse(e.date) > 4.5 * 3600000) { await env.STATE.put(qk, "old", { expirationTtl: 2592000 }); await env.STATE.put(qk2, "old", { expirationTtl: 2592000 }); continue; } // user rule 2026-10-26: never post stale results (kickoff must be < 4.5h ago)
      if (/third-place|3rd-place/.test(e.slug || "")) { if (!dry) { await env.STATE.put(qk, "3rd", { expirationTtl: 2592000 }); await env.STATE.put(qk2, "3rd", { expirationTtl: 2592000 }); } continue; } // a 3rd-place winner did not "qualify"
      const rAr = (C.rmap && C.rmap[e.slug]) || roundAr(e.slug), fin = rAr === "النهائي", rnd = rAr ? ` (${rAr})` : "";
      let nx = fin || String(wid).startsWith("fm") ? null : await nextMatch(env, C.k, wid, e.date); // FotMob ids have no ESPN schedule (and could collide with another team's ESPN id)
      if (nx && nx.opp && isBanned(nx.opp)) nx = { banned: 1 }; // next opponent banned: no next-match line (never mention it)
      const mq = (x) => String(x || "").replace(/^(\d+)-(\d+)$/, "$1 مقابل $2"); // "8 مقابل 7": a bare "8-7" is drawn reversed (7-8) by Cloudinary's RTL text layer
      const how = e.pens ? `بركلات الترجيح ${mq(e.pens)} بعد التعادل ${e.agg ? `${e.agg} في مجموع المباراتين` : `${e.hs}-${e.as}`}` : e.ag ? `بقاعدة الهدف خارج الديار (${e.agg})` : e.agg ? `بمجموع المباراتين ${e.agg}` : "";
      const howC = e.agg && !e.pens && !e.ag ? `بمجموع المباراتين ${mq(e.agg)}` : how; // card text
      const so = (v) => (v !== "" && v != null ? ` (${v})` : "");
      const nxt = nx && nx.opp ? `🔜 المباراة القادمة في ${C.ar}:\n⚽ ${nx.home ? `${tr(W)} × ${tr(nx.opp)}` : `${tr(nx.opp)} × ${tr(W)}`}\n${DAYS_AR[new Date(Date.parse(nx.date) + 3600000).getUTCDay()]} ${new Date(Date.parse(nx.date) + 3600000).getUTCDate()} ${MON_DZ[new Date(Date.parse(nx.date) + 3600000).getUTCMonth()]}\n${times3(nx.date)}`
        : fin || (nx && nx.banned) ? "" : C.nx ? `🔜 ${C.nx}.` : "🔜 المنافس القادم يتحدد بالقرعة.";
      const head = fin ? `🏆 ${tr(W)} يتوج بلقب ${C.ar} على حساب ${tr(L)}` : `✅ ${tr(W)} يتأهل في ${C.ar}${rnd} على حساب ${tr(L)}`;
      const msg = await resolveCheap(`${head}${how ? " " + how : ""}\n\n${tr(e.home)} ${e.hs}${so(e.hso)}\n${tr(e.away)} ${e.as}${so(e.aso)}${e.pens ? "\n(ركلات الترجيح بين القوسين)" : ""}\n\n${nxt ? nxt + "\n\n" : ""}#[[${C.ar}]] #[[${tr(W)}]] ${TAIL}`, env);
      const job = { C: { k: C.k, ar: C.ar, logo: C.logo || CX_LOGO[C.k] || "cup", nx: C.nx || "" }, e, W, L, wid, rAr, fin, rnd, howC, nx, msg, t: Date.now() };
      if (dry || env.CUPS_X === "false") await cxCupJob(env, job, dry, out); // previews (and CUPS_X=false) render inline
      else { // live: queue the card; the cups slot (fresh invocation, own 50-subrequest budget) renders and publishes it within 15 min
        const Q = JSON.parse((await env.STATE.get("cxq")) || "[]"); Q.push(job); await env.STATE.put("cxq", JSON.stringify(Q.slice(-20)), { expirationTtl: 86400 });
        out.push({ kind: "queued", lg: C.k, id: e.id });
      }
      posted = true;
      if (!dry) { await env.STATE.put(qk, "1", { expirationTtl: 2592000 }); await env.STATE.put(qk2, "1", { expirationTtl: 2592000 }); }
    }
    // 2) cup map: once all of the day's matches are over, list every decided tie of the day
    if (false && ko.length >= 2 && anyPop && ev.every((e) => e.st === "post")) { // replaced by bracketRun (once per completed round)
      const mk = `cm:${C.k}:${day}`; if (!dry && (await env.STATE.get(mk))) continue;
      const rows = ko.slice(0, 18).map((e) => { const W = e.win === "h" ? e.home : e.away, L = e.win === "h" ? e.away : e.home;
        const sc = e.pens ? `ت.ج ${e.pens}` : e.ag ? `${e.agg} خ.د` : e.agg ? e.agg : `${Math.max(+e.hs, +e.as)}-${Math.min(+e.hs, +e.as)}`;
        return { t: `✅ ${tr(W)} ✖️ ${tr(L)} (${sc})`, i: `${tr(W)}  (${sc})  ${tr(L)}` }; });
      const rnd = roundAr(ko[0].slug);
      const msg = await resolveCheap(`🗺️ خريطة ${C.ar}${rnd ? " - " + rnd : ""}\nالمتأهلون:\n\n${rows.map((r) => r.t).join("\n")}\n\n#[[${C.ar}]] ${TAIL}`, env);
      const it = (await resolveCheap(rows.map((r) => r.i).join("\n"), env)).split("\n");
      const ttl = `خريطة ${C.ar}${rnd ? " - " + rnd : ""}`; const IL = []; xl(IL, ttl, csz(ttl, 1500, 40), "FFFFFF", "north", 0, 212);
      const cols = it.length > 9 ? 2 : 1, per = Math.ceil(it.length / cols), fs = cols > 1 ? 26 : 36;
      for (let c = 0; c < cols; c++) xl(IL, it.slice(c * per, (c + 1) * per).join("\n"), fs, "FFFFFF", "north_east", cols > 1 ? 70 + c * 500 : 110, 300, `_left_line_spacing_${cols > 1 ? 8 : 6}`);
      xl(IL, "المتأهل على اليمين", 26, "FFD400", "south", 0, 120);
      await send2(env, "cupmap", msg, dry, out, await xurlBig("qual", IL));
      if (!dry) await env.STATE.put(mk, "1", { expirationTtl: 2592000 });
    }
  }
  return out;
}


// ---- Visual cup bracket (R16 -> final) from Wikipedia "NTeamBracket" templates; base kahwa_bracket (card-space/bracket_base.py) ----
// Posted ONCE per completed round (user rule 2026-10-26): when a round has every tie decided and that round wasn't posted yet.
const BR_SLOTS = {"r16_L0a": [63, 262, 114, 135], "r16_L0b": [63, 298, 114, 135], "r16_L1a": [63, 440, 114, 135], "r16_L1b": [63, 476, 114, 135], "r16_L2a": [63, 618, 114, 135], "r16_L2b": [63, 654, 114, 135], "r16_L3a": [63, 796, 114, 135], "r16_L3b": [63, 832, 114, 135], "qf_L0a": [220, 351, 100, 285], "qf_L0b": [220, 387, 100, 285], "qf_L1a": [220, 707, 100, 285], "qf_L1b": [220, 743, 100, 285], "sf_La": [367, 529, 94, 429], "sf_Lb": [367, 565, 94, 429], "r16_R0a": [1017, 262, 114, 945], "r16_R0b": [1017, 298, 114, 945], "r16_R1a": [1017, 440, 114, 945], "r16_R1b": [1017, 476, 114, 945], "r16_R2a": [1017, 618, 114, 945], "r16_R2b": [1017, 654, 114, 945], "r16_R3a": [1017, 796, 114, 945], "r16_R3b": [1017, 832, 114, 945], "qf_R0a": [860, 351, 100, 795], "qf_R0b": [860, 387, 100, 795], "qf_R1a": [860, 707, 100, 795], "qf_R1b": [860, 743, 100, 795], "sf_Ra": [713, 529, 94, 651], "sf_Rb": [713, 565, 94, 651], "f_a": [525, 529, 140, 610], "f_b": [525, 565, 140, 610], "champ": [540, 338, 214, 0]}; // key -> [name_cx, top_y, name_w, score_cx]