      if (exp > now + d.wait) { st.q.push({ t: now, exp, prio: d.prio, kind: b.kind, key: b.key || "", big: !!b.big, item: b.item }); st.q.sort((x, y) => x.prio - y.prio || x.t - y.t); st.q = st.q.slice(0, SP.qMax); d.queued = true; }
    }
    await save(); return { ...d, ...stat() };
  }
  if (b.op === "sp_next") { // drain: first queued item allowed now is reserved and returned
    for (let i = 0; i < st.q.length; i++) {
      const x = st.q[i], d = spDecide(st, x, now);
      if (d.ok) { st.q.splice(i, 1); spTake(st, x, now); await save(); return { ok: true, item: x.item, kind: x.kind, prio: x.prio, key: x.key }; }
      if (d.why !== "spacing") { st.q.splice(i, 1); i--; } // no longer possible today (cap/duplicate/budget) -> drop
    }
    await save(); return { ok: false, queued: st.q.length };
  }
  return { ok: false, why: "op?" };
}
// story plan fail-open (#27): DO refused -> a minimal KV plan (daily cap SP.normal/SP.big + 20-min gap); no queue while degraded
async function spDO(env, body) {
  try { const r = await quotaDO(env, body); if (r && typeof r === "object" && ("ok" in r)) return r; throw new Error("bad DO answer"); }
  catch (e) { return spKV(env, body); }
}
async function spKV(env, b) {
  const now = Date.now(), k = "spfb:" + spDay(now); let st = {}; try { st = JSON.parse((await env.STATE.get(k)) || "{}"); } catch {}
  st.n = st.n || 0; st.last = st.last || 0; st.keys = st.keys || {};
  const cap = b.big || st.big ? SP.big : SP.normal, put = () => env.STATE.put(k, JSON.stringify(st), { expirationTtl: 2 * 86400 }).catch(() => {});
  if (b.op === "sp_check") {
    if (b.key && st.keys[b.key]) return { ok: false, why: "duplicate", fallback: "kv" };
    if (st.n >= cap) return { ok: false, why: "cap", fallback: "kv" };
    if (now - st.last < SP.gap) return { ok: false, why: "spacing", wait: SP.gap - (now - st.last), fallback: "kv" };
    st.n++; st.last = now; if (b.key) st.keys[b.key] = now; if (b.big) st.big = true; await put(); return { ok: true, fallback: "kv" };
  }
  if (b.op === "sp_release") { if (st.n > 0) st.n--; if (b.key && b.dropKey) delete st.keys[b.key]; await put(); return { ok: true, fallback: "kv" }; }
  if (b.op === "sp_big") { st.big = true; await put(); return { ok: true, fallback: "kv" }; }
  return { ok: false, why: "degraded", fallback: "kv" };
}
// Every story goes through here. sp = {kind, prio?, key?, until?, big?}; card = feed image (converted to 9:16 lazily), story = ready 9:16 url.
let SP_TOKEN = 0;
async function postStory(env, sp, text, card = "", story = "") {
  if (env.STORY_PLAN === "false") return { ok: false, why: "story_plan_off" };
  const key = sp.key || (story || card ? "c" + t2hash(story || card) : "");
  const item = { text: String(text || "").slice(0, 300), card, story };
  const r = await spDO(env, { op: "sp_check", kind: sp.kind, prio: sp.prio, key, until: sp.until, big: sp.big, item, noqueue: sp.noqueue });
  if (!r.ok) { await env.STATE.put("splast", JSON.stringify({ t: new Date().toISOString(), kind: sp.kind, why: r.why, queued: !!r.queued }), { expirationTtl: 604800 }).catch(() => {}); return r; }
  return storyPublish(env, sp.kind, key, item);
}
async function storyPublish(env, kind, key, item) {
  let story = item.story || (item.card ? await cxStoryOf(item.card) : "");
  if (!story) { await spDO(env, { op: "sp_release", key, dropKey: true }); return { ok: false, why: "no_story_image" }; }
  SP_TOKEN++; const tok = SP_TOKEN;
  let res = false; try { res = await bufferPost(env, tgRetag(item.text, "story"), story, "", "story", { planned: tok }); } catch { res = false; }
  if (res !== true) await spDO(env, { op: "sp_release", key, dropKey: res === false }); // not published -> give the day slot back (quota_skip keeps the card marked)
  return { ok: res === true, via: LAST_VIA, res };
}
async function storyDrain(env) { // minute cron: publish at most one queued story whose spacing is now satisfied
  if (env.STORY_PLAN === "false") return null;
  const r = await spDO(env, { op: "sp_next" });
  if (!r.ok || !r.item) return r;
  return storyPublish(env, r.kind, r.key, r.item);
}
const spBig = (env) => spDO(env, { op: "sp_big" }).catch(() => null);

// ===== FT card scorer portrait (user rule 2026-10-27 17:30) =====
// Photo library built offline (work/ft-portrait/build_lib.py): Wikimedia Commons only, CC0/PD preferred else CC BY/BY-SA, face to camera,
// sharp (Laplacian), bright, never upscaled (crop >= 600 px short side), uploaded to Cloudinary kahwa_br/pp_*; KV "pp:lib" = {playerKey: {id, cr, t:[teams]}}.
// No acceptable photo -> card stays as before (no portrait). Credit: small Arabic on-screen line «تصوير: الاسم / ويكيميديا» (never in captions).
let PP_LIB = null;
function playerPk(s) { // canonical dictionary key of a scorer name as the bots write it ("K. Mbappé", "Kylian Mbappé")
  s = (s || "").trim(); if (!s) return null;
  const pk = playerKey(s); if (PLAYERS_N[pk]) return pk;
  const m = s.match(/^((?:[A-Z][a-z]?\.\s*)+)(.+)$/);
  const sur = playerKey(m ? m[2] : s).split(" ").pop(), ini = m ? nmBase(m[1])[0] : null;
  const u = [...new Set((SURN[sur] || []).filter((x) => !ini || x.i === ini).map((x) => x.full))];
  return u.length === 1 && (ini || pk.split(" ").length === 1) ? u[0] : null;
}
const goalMin = (m) => String(m).split("+").reduce((a, x) => a + (+x || 0), 0);
// star of the match: unique top scorer with >= 2 goals, else the winning-goal scorer; draws without a brace -> none
function ftStar(goals, sc) {
  if (!goals || !sc) return null;
  const tm = (g) => g.team.replace(/\s*\(.*?\)/g, "").trim();
  const real = goals.filter((g) => !g.og);
  const cnt = {}; for (const g of real) { const k = g.p + "@@" + tm(g); cnt[k] = (cnt[k] || 0) + 1; }
  const top = Object.entries(cnt).sort((a, b) => b[1] - a[1]);
  if (top.length && top[0][1] >= 2 && (top.length === 1 || top[1][1] < top[0][1])) { const [p, team] = top[0][0].split("@@"); return { p, team, n: top[0][1], why: top[0][1] >= 4 ? "سوبر هاتريك" : top[0][1] === 3 ? "هاتريك" : "ثنائية" }; }
  const hs = +sc.hs, as = +sc.as; if (hs === as) return null;
  const wT = hs > as ? sc.home : sc.away, lose = Math.min(hs, as);
  const wg = goals.slice().sort((a, b) => goalMin(a.min) - goalMin(b.min)).filter((g) => tm(g) === wT); // own goals "for" the winner count too
  const g = wg[lose]; if (!g || g.og) return null; // winning goal = winner's goal number (loser score + 1)
  return { p: g.p, team: wT, n: 1, why: "صاحب هدف الفوز" };
}
async function portraitFor(env, st) {
  if (env.FT_PORTRAIT === "false") return null;
  const pk = playerPk(st.p); if (!pk) return null;
  if (!PP_LIB) { try { PP_LIB = JSON.parse((await env.STATE.get("pp:lib")) || "{}"); } catch { PP_LIB = {}; } }
  const e = PP_LIB[pk]; if (!e || !e.id) return null;
  const want = teamLookup(st.team.replace(/\s*\(.*?\)/g, "").trim()); // the scorer's team must be one of the library player's teams (no namesakes)
  if (!want || !(e.t || []).some((t) => teamLookup(t) === want)) return null;
  return { id: e.id, cr: e.cr || "", name: playerLookup(st.p) || "", why: st.why };
}
// TV-style portrait: soft yellow glow, circular photo with a yellow ring, label plate, tiny Arabic credit (photo pre-cropped on the face offline)
function ppLayers(pp) {
  const L = [], P = (s) => s.replace(/\//g, ":");
  const tl = (txt, size, col, extra = "") => `l_text:CairoBold.ttf_${size}${extra}:${cenc(guardText(txt, true).text)},co_rgb:${col}`;
  L.push(`l_kahwa_br:t2_px/c_scale,w_400,h_400/e_colorize:100,co_rgb:FFD21F/r_max/e_blur:1200/o_75/fl_layer_apply,g_north,y_42`);
  L.push(`l_kahwa_br:t2_px/c_scale,w_352,h_352/e_colorize:100,co_rgb:FFD21F/r_max/fl_layer_apply,g_north,y_66`);
  L.push(`l_${P(pp.id)}/c_fill,w_336,h_336,g_face/r_max/fl_layer_apply,g_north,y_74`);
  const lab = pp.why && pp.name ? `${pp.why}: ${pp.name}` : pp.name || pp.why || "";
  if (lab) {
    const fs = Math.max(26, Math.min(36, Math.floor(560 / (0.55 * Math.max(1, [...lab].length)))));
    const w = Math.min(700, Math.round([...lab].length * fs * 0.56 + 60));
    L.push(`l_kahwa_br:t2_px/c_scale,w_${w},h_${fs + 22}/e_colorize:100,co_rgb:0A0F1E/o_92/fl_layer_apply,g_north,y_${426}`);
    L.push(`l_kahwa_br:t2_px/c_scale,w_${w},h_4/e_colorize:100,co_rgb:FFD21F/fl_layer_apply,g_north,y_${426 + fs + 22}`);
    L.push(`${tl(lab, fs, "FFD21F")}/fl_layer_apply,g_north,y_${426 + 6}`);
  }
  if (pp.cr) L.push(`${tl(pp.cr, 17, "C9CED8")}/fl_layer_apply,g_north_east,x_40,y_44`); // top-right corner: never collides with the scorers list
  return L;
}
function getLastSc() { return LAST_SC; } // tests/samples

// ===== STATE STORE (2026-10-27 18:15, Cloudflare mail: account at 50% of the FREE KV daily limit — writes 1000/day were the cap) =====
// Cause: KV used as an HTTP cache + locks (sb:/t2sb:/cup:/cxst:/cxwk:/cxact ESPN/Wikipedia caches re-written on every TTL expiry, t2lock/cxlock
// written AND deleted every 15 min, counters/logs on every post) = ~15 writes/hour even at night (~360/day) + ~150-250 on match days.
// Fix: env.STATE is wrapped per invocation. Every key except the few shared with outside tools now lives in the QuotaDO Durable Object
// (SQLite, free 100k rows written/day, strongly consistent). Old KV values are still honoured: a DO miss falls back to KV once and is copied
// into the DO (migrate-on-read); deletes leave a DO tombstone so a legacy KV value can never resurrect. Pure caches/locks never touch KV.
// KV keeps only: skip flags set by the watchdog / sandbox (bskip zskip wskip sskip hskip), Make monthly counters read by kahwa_publish.py
// (count:/count2:/apcount:), force_pub/force_log (set by hand), pp:lib (portrait library, 1 read per isolate), bul: (bulletin dedupe).
// Fail-open: a KV error (429 / daily limit) never throws — reads return null (skip flags off, counters 0), writes are dropped; dedupe marks are