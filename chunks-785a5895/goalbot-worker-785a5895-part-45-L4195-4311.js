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
  return { key: it.key, ...(await publishAlbum(env, { key: it.key, images: it.images, message: it.message, story: it.story, storyKind: "table2", tier: "R", dry })) };
}
let SC_CAPTURE = null;
async function scorersCapture(env, lg) { // renders the scorers card without posting -> {image, lead, msg} | null
  const C = T2_COMPS.find((c) => c.lg === lg); if (!C || !LG_LOGO[lg]) return null;
  SC_CAPTURE = {}; try { await scorersCard(env, { k: C.lg, ar: C.ar }, true, []); } catch {} const r = SC_CAPTURE.res || null; SC_CAPTURE = null; return r;
}
// table v2 "round" post replaced by an album (table + scorers); returns true when queued/published
async function t2RoundAlbum(env, C, T, kind, dry, out, why, F, now) {
  const R = await t2Render(env, C, T, kind);
  if (R.err) { out.push({ lg: C.lg, kind, skip: R.err }); return false; }
  let msg = await resolveCheap(t2Caption(C, T, kind), env);
  if (isBanned(msg)) { out.push({ lg: C.lg, skip: "banned" }); return false; }
  const key = `t2r:${C.lg}:${T.n}:${String(T.sig || "").slice(0, 24)}`;
  const item = { key, images: [R.card], message: msg, story: R.story, made: now, due: holdUntil(now), scorersLg: LG_LOGO[C.lg] ? C.lg : "" };
  // mark the table as posted BEFORE publishing (a crash can lose a post, never duplicate it)
  if (!dry) {