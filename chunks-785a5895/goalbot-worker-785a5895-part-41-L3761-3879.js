// final Cloudinary chain (PNG intermediates, final JPEG) + 9:16 story; guard every text layer first
async function cxChain(env, base, IL, tag) {
  for (const l of IL) { const m = l.match(/^l_text:[^:]+:([^,]+)/); if (m) { const s = decodeURIComponent(decodeURIComponent(m[1])); if (guardText(s, true).block) return { err: "guard layer " + s.slice(0, 40) }; } }
  const h = t2hash(IL.join("/") + base);
  let b = base, i = 0, part = 0;
  const up = async (url, id) => { const fd = new FormData(); fd.append("upload_preset", "kahwa_br"); fd.append("public_id", id); fd.append("file", url);
    const r = await fetch("https://api.cloudinary.com/v1_1/rilfrzt6/image/upload", { method: "POST", body: fd }); const j = await r.json().catch(() => ({}));
    return j.public_id || (/already exists/i.test(j?.error?.message || "") ? "kahwa_br/" + id : null); };
  while (i < IL.length) {
    const chunk = []; let len = 140; while (i < IL.length && len + IL[i].length < 5600) { len += IL[i].length + 1; chunk.push(IL[i++]); }
    const id = await up(`${T2_CLD}/${chunk.join("/")}/${b}.png`, `${tag}_${h}_${++part}`);
    if (!id) return { err: "cloudinary chain step " + part };
    b = id;
  }
  return { card: `${T2_CLD}/q_90/${b}.jpg`, story: cxStoryUrl(b), id: b, steps: part, layers: IL.length };
}
const cxStoryUrl = (pid) => `${T2_CLD}/c_fill,w_1080,h_1920/e_blur:1800/e_brightness:-55/l_${pid.replace(/\//g, ":")},w_1080/fl_layer_apply,g_center/q_90/${pid}.jpg`;
async function cxStoryOf(url) { // story for a card that is only a long transformation URL: upload it once, then 9:16 composite
  try { const fd = new FormData(); fd.append("upload_preset", "kahwa_br"); fd.append("public_id", "sty_" + t2hash(url)); fd.append("file", url);
    const r = await fetch("https://api.cloudinary.com/v1_1/rilfrzt6/image/upload", { method: "POST", body: fd }); const j = await r.json().catch(() => ({}));
    const pid = j.public_id || (/already exists/i.test(j?.error?.message || "") ? "kahwa_br/sty_" + t2hash(url) : ""); return pid ? cxStoryUrl(pid) : ""; } catch { return ""; }
}
// publish = send2 (tagify, BANNED, day cap, Buffer -> Zernio -> WoopSocial -> Make) + story (quota gate, never Make)
async function cxPublish(env, kind, msg, card, story, dry, out, extra = {}, exempt = false) {
  const n0 = out.length; const ce = CAP_EXEMPT; CAP_EXEMPT = exempt;
  try { await send2(env, kind, msg, dry, out, card); } finally { CAP_EXEMPT = ce; }
  if (out.length === n0) { out.push({ kind, skip: "send2 refused (banned word or daily cap)" }); return false; }
  Object.assign(out[out.length - 1], { story, ...extra });
  if (!dry && env.ENABLED2 === "true" && story) { try { await postStory(env, { kind: SP_PRIO[kind] ? kind : "other" }, msg.split("\n")[0], story === "@card" ? card : "", story === "@card" ? "" : story); } catch {} } // story plan decides
  return true;
}

// ---------- match card v2 (qualified / champion) ----------
// o: {kind:"champ"|"qual", comp, logo, round, W:{ar,crest}, L:{ar,crest}, H:{ar,crest,s}, A:{ar,crest,s}, note, sub, box:{tab,l1,l2,l3}}
function cxMatchLayers(o) {
  const IL = [];
  IL.push(cxLogoL(o.logo, 116, 968, 104));
  const comp = `${o.comp}${o.round ? " · " + o.round : ""}`; cxTxt(IL, comp, cxFit(comp, 560, 28, 20), "FFD21F", "east", 1080 - 876, 40 - 675);
  cxTxt(IL, cxDateTxt(Date.now()), 21, "9AA6C8", "west", 50, 168 - 675);
  IL.push(cxCrestL(o.W.crest, 236, 540, 478));
  cxAt(IL, o.W.ar, cxFit(o.W.ar, 900, 66, 40), "FFD21F", 540, 690);
  if (o.sub) cxAt(IL, o.sub, cxFit(o.sub, 880, 34, 22), "FFFFFF", 540, 760);
  if (o.H && o.A) {
    IL.push(cxCrestL(o.H.crest, 62, 812, 862)); cxAt(IL, o.H.ar, cxFit(o.H.ar, 250, 24, 16), "E8ECF7", 812, 934);
    IL.push(cxCrestL(o.A.crest, 62, 268, 862)); cxAt(IL, o.A.ar, cxFit(o.A.ar, 250, 24, 16), "E8ECF7", 268, 934);
    cxAt(IL, o.H.s, 54, "0A0F1E", 612, 891); cxAt(IL, o.A.s, 54, "0A0F1E", 468, 891);
    if (o.note) cxAt(IL, o.note, cxFit(o.note, 800, 24, 16), "FFD21F", 540, 984);
  }
  if (o.group) { // qualified from a group: mini table (top 4) instead of a score
    cxTxt(IL, o.group.tab, 26, "0A0F1E", "east", 1080 - 916, 832 - 675);
    cxAt(IL, "لعب", 19, "9AA6C8", 330, 878); cxAt(IL, "نقاط", 19, "FFD21F", 200, 878);
    o.group.rows.slice(0, 4).forEach((r, i) => { const y = [928, 1006, 1084, 1162][i];
      cxAt(IL, r.rank, 30, r.me ? "FFD21F" : "AEB8D6", 900, y); IL.push(cxCrestL(r.crest, 46, 842, y));
      cxTxt(IL, r.ar, cxFit(r.ar, 480, 32, 22), r.me ? "FFD21F" : "FFFFFF", "east", 1080 - 800, y - 675);
      cxAt(IL, r.P, 26, "C9D1E8", 330, y); cxAt(IL, r.pts, 30, "0A0F1E", 200, y); });
    if (o.group.foot) cxAt(IL, o.group.foot, 20, "9AA6C8", 540, 1236);
  }
  if (o.box) {
    cxTxt(IL, o.box.tab, 26, "0A0F1E", "east", 1080 - 916, 1042 - 675);
    if (o.box.l1) cxAt(IL, o.box.l1, cxFit(o.box.l1, 800, 42, 26), "FFFFFF", 540, 1118);
    if (o.box.l2) cxAt(IL, o.box.l2, cxFit(o.box.l2, 800, 30, 20), "C9D1E8", 540, 1180);
    if (o.box.t3) { cxAt(IL, `غرينتش ${o.box.t3.g}`, 34, "FFD21F", 540, 1228); cxAt(IL, `الجزائر ${o.box.t3.dz}`, 22, "C9D1E8", 812, 1230); cxAt(IL, `السعودية ${o.box.t3.k}`, 22, "C9D1E8", 268, 1230); } // GMT centre = main clock
    else if (o.box.l3) cxAt(IL, o.box.l3, cxFit(o.box.l3, 800, 26, 18), "FFD21F", 540, 1230);
  }
  return IL;
}
async function cxMatchCard(env, o) { return cxChain(env, o.kind === "champ" ? "kahwa_br/cxm_champ_v2" : o.group ? "kahwa_br/cxm_qualg_v2" : "kahwa_br/cxm_qual_v2", cxMatchLayers(o), "cxm"); }

// ---------- group tables ----------
async function cxStandings(env, C) { // -> {groups:[{name, letter, rows}], year} or {err}
  const ck = `cxst:${C.lg}${C.season ? ":" + C.season : ""}`; let j = await env.STATE.get(ck, "json");
  if (!j) { try { const r = await fetch(`https://site.api.espn.com/apis/v2/sports/soccer/${C.lg}/standings${C.season ? "?season=" + C.season : ""}`, EH); if (!r.ok) return { err: "standings http " + r.status }; j = await r.json(); } catch { return { err: "standings fetch" }; }
    await env.STATE.put(ck, JSON.stringify({ children: j.children || [], seasons: j.seasons || [] }), { expirationTtl: 600 }); }
  const year = +(j.seasons?.[0]?.year || 0);
  const st = (e, n) => (e.stats || []).find((s) => s.name === n)?.value ?? 0;
  const groups = [];
  for (const ch of j.children || []) {
    const en = ch.standings?.entries || []; if (en.length < 3) continue;
    const gm = (ch.name || "").match(/^Group\s+([A-D])(\d+)$/i); // Nations League style: "Group A1" (league letter + group number)
    let letter, gname;
    if (gm) { if (C.league && gm[1].toUpperCase() !== C.league) continue; letter = gm[2]; gname = "المجموعة " + gm[2]; }
    else { letter = ((ch.name || "").match(/Group\s+([A-L])\b/i) || [])[1]; if (!letter) continue; gname = "المجموعة " + CX_ORD["ABCDEFGHIJKL".indexOf(letter.toUpperCase())]; }
    const rows = en.map((e) => ({ id: String(e.team?.id || ""), en: e.team?.displayName || "", logo: cxEspnLogo(e.team?.logos?.[0]?.href || ""), rank: st(e, "rank"),
      P: st(e, "gamesPlayed"), W: st(e, "wins"), D: st(e, "ties"), L: st(e, "losses"), GF: st(e, "pointsFor"), GA: st(e, "pointsAgainst"), GD: st(e, "pointDifferential"), PTS: st(e, "points"), note: e.note?.description || "" }))
      .sort((a, b) => (a.rank || 99) - (b.rank || 99) || b.PTS - a.PTS || b.GD - a.GD || b.GF - a.GF);
    rows.forEach((r, i) => { r.rank = i + 1; });
    groups.push({ letter: letter.toUpperCase(), name: gname, rows });
  }
  groups.sort((a, b) => a.letter.localeCompare(b.letter));
  return { groups, year };
}
function cxCards(C, groups) { // -> [[group,...], ...] max 4 groups of 4 (3 groups of 5-6) per card; banned groups dropped whole
  let G = groups.filter((g) => !g.rows.some((r) => isBanned(r.en)) && !g.rows.some((r) => /^TBD$/i.test(r.en)));
  if (C.arabOnly) G = G.filter((g) => g.rows.some((r) => CX_ARAB_NT.test(r.en)));
  if (!G.length) return [];
  const per = G[0].rows.length > 4 ? 3 : 4, k = Math.ceil(G.length / per), size = Math.ceil(G.length / k), out = [];
  for (let i = 0; i < G.length; i += size) out.push(G.slice(i, i + size));
  return out;
}
function cxGroupGeom(ng, n) { // same maths as make_cx_bases.group_layout
  const key = `${ng}x${n}`; if (CX_GL[key]) return CX_GL[key];
  const top = 214, colh = 42, gh = ng > 2 ? 40 : 46, gap = 12, avail = 1290 - top - colh - 14 - ng * gh - (ng - 1) * gap, rh = Math.min(avail / (ng * n), ng <= 2 ? 96 : 80);
  let y = top + colh + 14; const heads = [], y0 = [];
  for (let g = 0; g < ng; g++) { heads.push([y, y + gh]); y0.push(y + gh); y += gh + rh * n + gap; }
  const pb = Math.round(Math.min(1290, y - gap + 10));
  return { rh, gh, num: Math.floor(Math.min(29, Math.max(20, rh * 0.52))), crest: Math.floor(Math.min(46, rh * 0.68)), heads, y0, panel: [34, top, 1046, pb], legend: Math.min(1288, pb + 26), num_r: 395 };
}
function cxZone(C, g, r) { // -> [colour, label] | null
  if (C.hosts && C.hosts.includes(r.id)) return ["FFC23D", "البلد المضيف"];
  if (C.notes && r.note) return /qualif/i.test(r.note) && !/third|runners|play/i.test(r.note) ? ["22D39B", C.zone] : /play|runners|third/i.test(r.note) ? ["4FB3FF", "الملحق"] : null;
  const host = C.hosts && g.rows.some((x) => C.hosts.includes(x.id));
  const nonHostRank = g.rows.filter((x) => !(C.hosts || []).includes(x.id)).findIndex((x) => x.id === r.id) + 1;
  if (nonHostRank && nonHostRank <= (host ? C.spots - 1 : C.spots)) return ["22D39B", C.zone];
  if (C.third && r.rank === 3) return ["4FB3FF", "أفضل ثوالث"];
  return null;
}
async function cxGroupLayers(env, C, groups, k, now) {
  const n = groups[0].rows.length, Lg = cxGroupGeom(groups.length, n), IL = [], P = { rank_x: 1000, crest_x: 950, name_r: 914, name_l: 654, cols: { P: 614, W: 552, D: 490, L: 428, GF: 360, GA: 298, GD: 230, PTS: 144 } };
  IL.push(cxLogoL(C.logo, 112, 968, 104));