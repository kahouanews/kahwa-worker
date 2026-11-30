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
      try { await cxCupJob(env, j, dry, out); } catch (err) { out.push({ skip: "cup job error " + String(err).slice(0, 80) }); } return { ran: true, out }; } }
  const A = o.only ? { list: [o.only], fresh: false } : await cxActive(env, now);
  if (!A.list.length || A.fresh) return { ran: A.fresh, out }; // a fresh compute used subrequests: work starts next tick (own budget)
  if (!o.force) { if (await env.STATE.get("cxlock")) return { ran: true, out: [{ skip: "locked" }] }; await env.STATE.put("cxlock", "1", { expirationTtl: 240 }); }
  try {
    const all = cxComps(env, cxDZ(now)).filter((x) => A.list.includes(x.C.id)), rot = Math.floor(now / 900000) % Math.max(1, all.length);
    const order = [...all.slice(rot), ...all.slice(0, rot)];
    for (const x of order) { // first competition with something ready posts; the others only accumulate (light)
      const fn = x.t === "g" ? cxGroupTick : x.t === "r" ? cxRoundTick : cxFinalTick;
      const r = await fn(env, x.C, now, dry, out, true);
      if (r === "posted") break;
    }
    if (!out.some((x) => x.kind)) { // nothing posted: prepare crests for the coming matchdays (TheSportsDB, max 3 per tick)
      for (const x of order.filter((y) => y.t === "g" && y.C.clubs)) { const S = await cxStandings(env, x.C); if (!S.err) await cxCrestPrep(env, S.groups.flatMap((g) => g.rows), 3); break; }
    }
  } finally { if (!o.force) await env.STATE.delete("cxlock"); }
  return { ran: true, out };
}
// daily 10:00 UTC: crest prep for clubs of CAF group stages starting within 5 days (draw groups appear on ESPN after the draw)
async function cxPrep(env, now = Date.now()) {
  const d5 = cxDZ(now + 5 * 86400000);
  for (const C of CX_GROUPS.filter((c) => c.clubs && !cxOff(env, c.id) && (cxIn(c.win, d5) || cxIn(c.win, cxDZ(now))))) {
    const S = await cxStandings(env, C); if (S.err || !S.groups.length) continue;
    const rows = S.groups.flatMap((g) => g.rows); await cxCrestPrep(env, rows, 4); await cxNames(env, rows, true); break;
  }
}

// ===== Daily calendar v1 (2026-10-27 ~23:00 CET, user "اجل كل شيء اوتوماتيكي") =====
// - ALBUMS: bufferPost(image = [urls]) publishes ONE multi-image Facebook post through the normal chain
//   (Buffer/Zernio/WoopSocial/ShapelessAI/Hermoso accept several images; Make = first card only, last).
// - POST /album {key, images[], message, story?, storyKind?, tier?, dry?}  (x-kahwa-key = QUOTA_KEY) — used by the gateway
//   (cup round albums, spotlight card) and internally (league after-round album = table v2 + scorers).
// - After a league round: table v2 + top scorers = ONE album (ROUND_ALBUM=true). 00:30-10:30 Algiers -> held to 10:30 (was 09:40 until 2026-10-28, best-times).
// - TOP kickoff card used to be dropped when that match's lineup card was published (KO_MERGE=true) — REMOVED 2026-11-14 by owner order: kickoff posts even after the lineup card.
// - Daily feed cap tiers (FB_CAP=50): A never dropped (TOP FT) · R reserved (videos, albums, spotlight) < 50 · B (TOP kickoff/lineup,
//   cup cards) < 33 · C (others) < 30 · D (second-tier lineups) < 30, and < 27 before 21:00 Algiers.
// Switches (meta vars): ROUND_ALBUM, KO_MERGE, CAL_ALBUM (the /album endpoint), CAP_TIERS. Each "false" = previous behaviour.
let CAP_TIER = "";
const dzHM = (ms = Date.now()) => { const d = new Date(ms + 3600000); return d.getUTCHours() * 60 + d.getUTCMinutes(); }; // Algiers minutes of day (UTC+1, no DST)
function capAllowed(env, tier, n, exempt) {
  const FB = parseInt(env.FB_CAP || "35"), C = parseInt(env.DAILY_CAP || "30");
  if (env.CAP_TIERS === "false") return exempt || n < C;
  if (tier === "A") return true;
  if (tier === "R") return n < FB;
  if (tier === "B" || (exempt && !tier)) return n < FB - 2;
  if (tier === "D") return n < C && (dzHM() >= 21 * 60 || n < C - 3);
  return n < C;
}
const asList = (image) => (Array.isArray(image) ? image.filter(Boolean) : image ? [image] : []);
const THREE_CLOCK_RE = /(?<![\d:])\d{1,2}:\d{2}(?![\d:])/;
function threeClockOk(msg) { return !THREE_CLOCK_RE.test(String(msg || "")) || (/غرينتش/.test(msg) && /السعودية/.test(msg) && /الجزائر/.test(msg)); }

// ----- album publishing (one feed post) -----
async function publishAlbum(env, o) { // o: {key, images[], message, story?, storyKind?, tier?, dry?} -> {via, provider?, story?}
  const images = asList(o.images).slice(0, 10);
  if (!images.length || images.some((u) => !/^https:\/\/res\.cloudinary\.com\//.test(u))) return { via: "bad_images" };
  let msg = tagify(String(o.message || ""));
  if (isBanned(msg)) return { via: "banned" };
  if (!threeClockOk(msg)) { await guardLog(env, "three_clock_missing", msg, ["album"]); return { via: "three_clock_missing" }; }
  const ak = "alb:" + String(o.key || (await sha16(images.join("|")))).slice(0, 120);
  if (o.dry) return { via: "dry", key: ak, n: images.length, message: msg };
  if (!(await claimOnce(env, ak, 30 * 86400, "pending:" + Date.now()))) return { via: "dup", key: ak };
  CAP_TIER = o.tier || "R";
  const capOk = await dayCap(env, false); CAP_TIER = "";
  if (!capOk) { await unclaim(env, ak); return { via: "cap" }; }
  let via = "", provider = "";
  const bp = await bufferPost(env, msg, images.length === 1 ? images[0] : images);
  if (bp === true) { via = "chain"; provider = LAST_VIA; }
  else if (bp) via = String(bp); // guard_block / dup_block / quota_skip: nothing (new) went out, no Make
  else if (env.MAKE_WEBHOOK3) { // Make = feed photo only: first card (never N separate posts)
    const mon = "count2:" + new Date().toISOString().slice(0, 7), c = parseInt((await env.STATE.get(mon)) || "0");
    if (c < parseInt(env.MONTHLY_CAP2 || "450")) {
      await env.STATE.put(mon, String(c + 1), { expirationTtl: 3456000 });
      const r = await fetch(env.MAKE_WEBHOOK3, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: msg, link: "", image: images[0] }) }).catch(() => null);
      via = r && r.ok ? "make_first_card" : "fail"; provider = "make";
    } else via = "fail";
  } else via = "fail";
  const out = via === "chain" || via === "make_first_card";
  if (out) { await claimSet(env, ak, provider || via); fpNote(o.storyKind === "table2" ? "round_album" : o.storyKind === "spotlight" ? "spotlight" : "calalbum", ak); }
  else { await capUndo(env); if (via === "fail" || via === "guard_block") await unclaim(env, ak); } // nothing went out: daily-cap slot back
  let st = null;
  if (out && o.story && env.STORY_PLAN !== "false") { try { st = await postStory(env, { kind: o.storyKind || "album", key: "alb:" + (await sha16(o.story)) }, msg.split("\n")[0], "", o.story); } catch (e) { st = { err: String(e).slice(0, 120) }; } }
  await env.STATE.put("alblast", JSON.stringify({ t: new Date().toISOString(), key: ak, via, provider, n: images.length, story: st && (st.ok ? "ok" : st.why || st.via || "no") }), { expirationTtl: 30 * 86400 });
  return { via, provider, key: ak, story: st };
}
async function claimSet(env, key, v) { try { await quotaDO(env, { op: "kc_put", k: key, v: String(v), ttl: 30 * 86400 }); } catch {} }

// ----- after-round album queue (held 00:30-10:30 Algiers, or deferred when the tick's subrequest budget is used up) -----
const HOLD_TO = 10 * 60 + 30; // Algiers minutes: overnight after-round albums wait for 10:30 (morning reel 09:00 gets ~90 min alone; was 09:40)
function holdUntil(now = Date.now(), to = HOLD_TO) { // Algiers 00:30-10:30 -> 10:30 that morning (ms); else 0
  const m = dzHM(now); if (m < 30 || m >= to) return 0;
  const d = new Date(now + 3600000); d.setUTCHours(Math.floor(to / 60), to % 60, 0, 0); return d.getTime() - 3600000;
}
async function albQueue(env, item) { const q = JSON.parse((await env.STATE.get("albq")) || "[]"); if (!q.some((x) => x.key === item.key)) q.push(item); await env.STATE.put("albq", JSON.stringify(q.slice(-12)), { expirationTtl: 3 * 86400 }); }
async function albDrain(env, now = Date.now(), dry = false) { // at most one due album per call
  const q = JSON.parse((await env.STATE.get("albq")) || "[]"); if (!q.length) return null;
  const i = q.findIndex((x) => (x.due || 0) <= now); if (i < 0) return null;
  const it = q[i]; q.splice(i, 1); if (!dry) await env.STATE.put("albq", JSON.stringify(q), { expirationTtl: 3 * 86400 });
  if (now - (it.made || now) > 14 * 3600000) return { key: it.key, skip: "stale (>14h)" };
  if (it.scorersLg && !it.images[1]) { const S = await scorersCapture(env, it.scorersLg); if (S) { it.images.push(S.image); it.message = it.message.replace("\n\n#", `\n${S.lead}\n\n#`); } }