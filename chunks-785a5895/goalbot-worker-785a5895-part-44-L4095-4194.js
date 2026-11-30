  if (isBanned(W + " " + L) || (C.noSaudi && CX_SAUDI.test(W + " " + L))) { if (!dry) await env.STATE.put(qk, "rule", { expirationTtl: 200 * 86400 }); return false; }
  const nm = (await resolveCheap(`${tr(b.t1)}\n${tr(b.t2)}`, env)).split("\n"); if (nm.length < 2 || nm.some((x) => /[A-Za-z]|\{\{/.test(x))) { out.push({ id: C.id, skip: "names" }); return false; }
  const c1 = crests.h ?? await cxTsdbCrest(env, b.t1), c2 = crests.a ?? await cxTsdbCrest(env, b.t2);
  const pens = b.p1 != null && b.p2 != null ? `بركلات الترجيح ${Math.max(b.p1, b.p2)} مقابل ${Math.min(b.p1, b.p2)}` : "";
  const Wa = h ? nm[0] : nm[1], La = h ? nm[1] : nm[0];
  const o = { kind: fin ? "champ" : "qual", comp: C.ar, logo: C.logo, round: C.round || (fin ? "النهائي" : ""), W: { ar: Wa, crest: h ? c1 : c2 }, sub: `على حساب ${La}`,
    H: { ar: nm[0], crest: c1, s: String(b.s1) }, A: { ar: nm[1], crest: c2, s: String(b.s2) }, note: pens,
    box: fin ? { tab: "يتوج باللقب", l1: `${Wa} بطلًا ${cxLil(C.ar)}`, l2: cxDayTxt(new Date(b.ko).toISOString()), l3: "" } : { tab: "الدور القادم", l1: "المنافس القادم يتحدد بالقرعة", l2: "", l3: "" } };
  const R = await cxMatchCard(env, o); if (R.err) { out.push({ id: C.id, skip: R.err }); return false; }
  const so = (v) => (v != null ? ` (${v})` : "");
  const head = fin ? `🏆 ${Wa} يتوج بلقب ${C.ar} على حساب ${La}` : `✅ ${Wa} يتأهل في ${C.ar}${C.round ? ` (${C.round})` : ""} على حساب ${La}`;
  const msg = await resolveCheap(`${head}${pens ? " " + pens : ""}\n\n${nm[0]} ${b.s1}${so(b.p1)}\n${nm[1]} ${b.s2}${so(b.p2)}${pens ? "\n(ركلات الترجيح بين القوسين)" : ""}\n\n${fin ? "" : "🔜 المنافس القادم يتحدد بالقرعة.\n\n"}#[[${C.ar}]] #[[${Wa}]]`, env);
  if (!dry) await env.STATE.put(qk, "1", { expirationTtl: 200 * 86400 });
  const ok = await cxPublish(env, fin ? "champion" : "qualified", msg, R.card, R.story, dry, out, { id: C.id }, fin);
  return ok;
}
// one-match finals outside ESPN (TheSportsDB event / Wikipedia footballbox)
async function cxFinalTick(env, F, now, dry, out, doPost) {
  const qk = "cxf:" + F.id; if (await env.STATE.get(qk)) return "";
  let b = null, crests = {};
  if (F.src === "tsdb") {
    let e = null; try { const r = await fetch(`https://www.thesportsdb.com/api/v1/json/123/lookupevent.php?id=${F.ev}`, EH); if (r.status === 429) return ""; e = (await r.json()).events?.[0]; } catch { return ""; }
    if (!e) return "";
    const ko = Date.parse((e.strTimestamp || `${e.dateEvent}T${e.strTime}`) + "Z");
    if (!(now > ko + 105 * 60000)) return "";
    if (now - ko > 5 * 3600000) { if (!dry) await env.STATE.put(qk, "old", { expirationTtl: 200 * 86400 }); return ""; }
    if (!/^(FT|AET|PEN|AP|Match Finished)/i.test(e.strStatus || "") || e.intHomeScore == null || e.intHomeScore === "") return "";
    b = { t1: e.strHomeTeam, t2: e.strAwayTeam, s1: +e.intHomeScore, s2: +e.intAwayScore, p1: null, p2: null, ko, win: +e.intHomeScore > +e.intAwayScore ? "h" : +e.intHomeScore < +e.intAwayScore ? "a" : null };
    crests = { h: e.strHomeTeamBadge || "", a: e.strAwayTeamBadge || "" };
    if (!b.win && F.wiki) { const W = await cxWikiBoxes(env, F.wiki, 600); const x = (W || []).find((y) => y.win && y.p1 != null); if (x && teamKey(x.t1).k === teamKey(b.t1).k && x.s1 === b.s1 && x.s2 === b.s2) { b.p1 = x.p1; b.p2 = x.p2; b.win = x.win; } }
    if (!b.win) return ""; // draw without a reliable shootout result: never guess the winner (retries until KO+5h)
  } else {
    const B = await cxWikiBoxes(env, F.page, 600); if (!B) return "";
    b = B.filter((x) => !F.sec || x.sec === F.sec).find((x) => x.win && x.ko && x.ko < now); if (!b) return "";
    if (now - b.ko > 6 * 3600000) { if (!dry) await env.STATE.put(qk, "old", { expirationTtl: 200 * 86400 }); return ""; }
    if (now < b.ko + 105 * 60000) return "";
  }
  if (!doPost) return "ready";
  return (await cxFinalPost(env, F, b, true, dry, out, qk, crests)) ? "posted" : "";
}

function cxSetBudget(n) { NM_BUDGET = n; } // tests only
// cupRun card (qualified / champion) — rendered from a queued job (see cupRun) in the cups slot
async function cxCupJob__0(env, j, dry, out) {
  const { C, e, W, L, wid, rAr, fin, rnd, howC, nx, msg } = j;
  if (!dry && Date.now() - Date.parse(e.date) > 5 * 3600000) { out.push({ kind: "", skip: "queued card too old", id: e.id }); return; }
  const mq = (x) => String(x || "").replace(/^(\d+)-(\d+)$/, "$1 مقابل $2");
  const nm = (await resolveCheap(`${tr(W)}\n${tr(L)}\n${nx && nx.opp ? (nx.home ? `${tr(W)} × ${tr(nx.opp)}` : `${tr(nx.opp)} × ${tr(W)}`) : ""}\n${tr(e.home)}\n${tr(e.away)}`, env)).split("\n");
  const hl = (await cxCrest(env, e.hid, e.hl)) || (await cxTsdbCrest(env, e.home)), al = (await cxCrest(env, e.aid, e.al)) || (await cxTsdbCrest(env, e.away)), wl = e.win === "h" ? hl : al;
  const noteC = e.pens ? `بركلات الترجيح ${mq(e.pens)}${e.agg ? ` · مجموع المباراتين ${mq(e.agg)}` : ""}` : e.ag ? `بقاعدة الهدف خارج الديار · ${mq(e.agg)}` : e.agg ? `مجموع المباراتين ${mq(e.agg)}` : "";
  const box = fin ? { tab: "يتوج باللقب", l1: `${nm[0]} بطلًا ${cxLil(C.ar)}`, l2: cxDayTxt(e.date), l3: "" }
    : nm[2] ? { tab: "المباراة القادمة", l1: nm[2], l2: cxDayTxt(nx.date), l3: "", t3: { dz: hhmm(nx.date, 1), g: hhmm(nx.date, 0), k: hhmm(nx.date, 3) } }
    : nx && nx.banned ? { tab: "الدور القادم", l1: "إلى الدور القادم", l2: "", l3: "" } : { tab: "الدور القادم", l1: C.nx || "المنافس القادم يتحدد بالقرعة", l2: "", l3: "" };
  const V2 = await cxMatchCard(env, { kind: fin ? "champ" : "qual", comp: C.ar, logo: C.logo, round: rAr, W: { ar: nm[0], crest: wl }, sub: `على حساب ${nm[1]}`,
    H: { ar: nm[3], crest: hl, s: String(e.hs) }, A: { ar: nm[4], crest: al, s: String(e.as) }, note: noteC, box });
  let img = V2.card, story = V2.story;
  if (V2.err) { // old base as fallback
    const IL = []; xl(IL, `${C.ar}${rnd}`, csz(`${C.ar}${rnd}`, 1500, 40), "FFFFFF", "north", 0, 212);
    if ((CAF_LG.has(C.k) || CAF_LOGO_KEYS.has(C.logo)) && CAF_EMB_ON) IL.push(cafMarkL(CAF_LG_KEY[C.k] || C.logo, 110, "north", 0, 34));
    xl(IL, nm[0], csz(nm[0], 900, 76), "FFD400", "north", 0, 330); xl(IL, `على حساب ${nm[1]}`, 40, "FFFFFF", "north", 0, 440);
    if (howC) xl(IL, howC, csz(howC, 940, 36), "FFFFFF", "north", 0, 505);
    if (nm[2]) { xl(IL, "المباراة القادمة", 38, "FFD400", "north", 0, 620); xl(IL, nm[2], csz(nm[2], 900, 46), "FFFFFF", "north", 0, 680);
      xl(IL, `غرينتش ${hhmm(nx.date, 0)}`, 40, "FFD400", "north", 0, 752); xl(IL, `الجزائر ${hhmm(nx.date, 1)}`, 26, "DDE2F0", "north", 300, 762); xl(IL, `السعودية ${hhmm(nx.date, 3)}`, 26, "DDE2F0", "north", -300, 762); }
    else if (fin) xl(IL, "يتوج باللقب", 52, "FFD400", "north", 0, 640);
    else xl(IL, C.nx || "المنافس القادم يتحدد بالقرعة", 40, "FFD400", "north", 0, 640);
    img = await xurlBig(fin ? "br/champ_v1" : "qual", IL); story = dry ? "" : "@card";
  }
  await cxPublish(env, fin ? "champion" : "qualified", msg, img, story, dry, out, { lg: C.k, v2: !V2.err }, fin);
}
// ---------- scheduler ----------
function cxComps(env, d) { // competitions whose window includes Algiers date d (or the day before, for after-midnight posts)
  const y = cxDZ(Date.parse(d + "T12:00:00Z") - 86400000), act = (w) => cxIn(w, d) || cxIn(w, y);
  return [
    ...CX_GROUPS.filter((C) => !cxOff(env, C.id) && cxFlag(env, C.flag) && (C.auto ? d >= C.auto : act(C.win))).map((C) => ({ t: "g", C })),
    ...CX_ROUNDS.filter((C) => !cxOff(env, C.id) && act(C.win)).map((C) => ({ t: "r", C })),
    ...CX_FINALS.filter((C) => !cxOff(env, C.id) && act(C.win)).map((C) => ({ t: "f", C })),
  ];
}
async function cxActive(env, now) { // -> list of comps with matches yesterday/today/tomorrow (computed every 6 h, ~2 subrequests per comp)
  const bucket = Math.floor((now + 3600000) / 21600000), k = "cxact:" + bucket, c = await env.STATE.get(k, "json"); if (c) return { list: c, fresh: false };
  const d = cxDZ(now), list = [], comps = cxComps(env, d);
  for (const x of comps) {
    if (x.t === "g") {
      if (x.C.auto) { const S = await cxStandings(env, x.C); if (S.err || S.year < (x.C.minYear || 0) || !S.groups.some((g) => g.rows.some((r) => r.P > 0))) continue; }
      const a = await t2Day(env, x.C.lg, t2ymdDZ(now), 900), b = await t2Day(env, x.C.lg, t2ymdDZ(now - 86400000), 3600);
      if ((a && a.length) || (b && b.length)) list.push(x.C.id);
    } else if (x.t === "r") {
      if (x.C.src === "wiki") { const B = await cxWikiBoxes(env, x.C.page, 3600); if (B && B.some((b) => b.ko && Math.abs(b.ko - now) < 2 * 86400000)) list.push(x.C.id); }
      else { const a = await cupDay(env, x.C.lg, ymd(new Date(now))), b = await cupDay(env, x.C.lg, ymd(new Date(now - 86400000))); if (a.length || b.length) list.push(x.C.id); }
    } else list.push(x.C.id);
  }
  await env.STATE.put(k, JSON.stringify(list), { expirationTtl: 22000 });
  return { list, fresh: comps.length > 0 }; // fresh = this call used subrequests
}
// one tick: returns {ran:false} when nothing is active (the caller then runs the normal yt/lineup/cups slot)
async function cupsTick(env, o = {}) {
  const now = o.now || Date.now(), dry = !!o.dry || env.ENABLED2 !== "true", out = [];
  if (env.CUPS_X === "false") return { ran: false, out };
  { const Q = JSON.parse((await env.STATE.get("cxq")) || "[]"); // queued cupRun cards first (one per tick)
    if (Q.length && !o.only) { const j = Q.shift(); await env.STATE.put("cxq", JSON.stringify(Q), { expirationTtl: 86400 }); // removed before publishing: never a duplicate