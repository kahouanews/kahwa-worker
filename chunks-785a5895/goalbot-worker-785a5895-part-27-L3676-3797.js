  { id: "asian", lg: "afc.asian.cup", ar: "كأس آسيا 2027", sub: "دور المجموعات", logo: "asian", win: [["2027-01-06", "2027-01-22"]], spots: 2, rr: 1, third: 1, zone: "التأهل إلى ثمن النهائي", qualTo: "ثمن نهائي كأس آسيا", flag: "ASIAN_CUP" },
  { id: "wcq", lg: "fifa.worldq.caf", ar: "تصفيات كأس العالم 2030", sub: "إفريقيا", logo: "wcq", auto: "2027-08-01", spots: 1, rr: 2, arabOnly: 1, notes: 1, zone: "التأهل إلى كأس العالم", qualTo: "كأس العالم 2030", minYear: 2027 },
  { id: "nations", lg: "uefa.nations", ar: "دوري الأمم الأوروبية", sub: "دور المجموعات", logo: "nations", win: [["2026-09-03", "2026-11-19"]], spots: 2, rr: 2, league: "A", zone: "التأهل إلى ربع النهائي", qualTo: "ربع نهائي دوري الأمم الأوروبية" },
];
// round cards (open draw): slug -> [ties expected, Arabic name of the NEXT round]
const CX_ROUNDS = [
  { id: "copa", lg: "esp.copa_del_rey", ar: "كأس ملك إسبانيا", logo: "copa", win: [["2026-12-14", "2027-01-20"]], slugs: { "round-of-32": [16, "ثمن النهائي"], "round-of-16": [8, "ربع النهائي"], "quarterfinals": [4, "نصف النهائي"] } },
  { id: "cdf", lg: "fra.coupe_de_france", ar: "كأس فرنسا", logo: "cdf", win: [["2026-12-17", "2027-03-08"]], slugs: { "round-of-64": [32, "دور الـ32"], "round-of-32": [16, "ثمن النهائي"], "round-of-16": [8, "ربع النهائي"], "quarterfinals": [4, "نصف النهائي"] } },
  { id: "fa", lg: "eng.fa", ar: "كأس الاتحاد الإنجليزي", logo: "fa", win: [["2027-01-07", "2027-04-08"]], slugs: { "third-round": [32, "الدور الرابع"], "fourth-round": [16, "الدور الخامس"], "fifth-round": [8, "ربع النهائي"], "quarterfinals": [4, "نصف النهائي"] } },
  { id: "algcup", src: "wiki", page: "2026–27 Algerian Cup", ar: "كأس الجزائر", logo: "algcup", win: [["2026-12-03", "2027-05-02"]], secs: { "Round of 64": [32, "دور الـ32"], "Round of 32": [16, "ثمن النهائي"], "Round of 16": [8, "ربع النهائي"], "Quarter-finals": [4, "نصف النهائي"] }, final: "Final" },
];
// one-match finals outside ESPN
const CX_FINALS = [
  { id: "cafsc26", src: "tsdb", ev: "2598880", ar: "كأس السوبر الإفريقي", logo: "cafsc", win: [["2026-11-08", "2026-11-09"]], wiki: "2026 CAF Super Cup" },
  { id: "algsc26", src: "wiki", page: "2026 Algerian Super Cup", ar: "كأس السوبر الجزائري", logo: "algsc", win: [["2027-01-01", "2027-01-04"]] },
  { id: "arabcc27", src: "wiki", page: "2027 Arab Club Champions Cup", sec: "Final", ar: "كأس العرب للأندية الأبطال", logo: "cup", win: [["2027-07-20", "2027-08-15"]], noSaudi: 1 },
];
// knockout competitions handled by cupRun only inside their windows (cupRun keeps its always-on CUPS list)
const CUPS_WIN = [
  { k: "fifa.intercontinental_cup", ar: "كأس القارات للأندية", logo: "icc", all: 1, from: "2026-12-08", to: "2026-12-18", rmap: { "second-round": "ديربي الأمريكتين", "playoff": "كأس التحدي", "final": "النهائي" }, nx: "يواصل المشوار نحو النهائي" },
  { k: "ita.super_cup", ar: "كأس السوبر الإيطالي", logo: "supita", all: 1, nx: "ينتظر منافسه في النهائي", from: "2026-12-21", to: "2026-12-24" },
  { k: "esp.super_cup", ar: "كأس السوبر الإسباني", logo: "supesp", all: 1, nx: "ينتظر منافسه في النهائي", from: "2027-02-01", to: "2027-02-08" },
  { k: "afc.asian.cup", ar: "كأس آسيا", logo: "asian", from: "2027-01-21", to: "2027-02-06", flag: "ASIAN_CUP", koOnly: 1 },
  { k: "uefa.nations", ar: "دوري الأمم الأوروبية", logo: "nations", from: "2027-03-24", to: "2027-06-14", slugRe: /^(quarterfinals|semifinals|final)$/ },
  { k: "eng.charity", ar: "درع المجتمع الإنجليزي", logo: "fa", all: 1, from: "2027-08-01", to: "2027-08-20" },
  { k: "uefa.super_cup", ar: "كأس السوبر الأوروبي", logo: "ucl", all: 1, from: "2027-08-05", to: "2027-08-20" },
  { k: "fra.super_cup", ar: "كأس الأبطال الفرنسية", logo: "cdf", all: 1, from: "2027-07-25", to: "2027-08-31" },
  { k: "ger.super_cup", ar: "كأس السوبر الألماني", logo: "dfb", all: 1, from: "2027-08-01", to: "2027-08-31" },
];
const CX_LOGO = { "caf.champions": "cafcl", "caf.confed": "cafcc", "uefa.champions": "ucl", "uefa.europa": "uel", "uefa.europa.conf": "uecl", "eng.fa": "fa", "eng.league_cup": "carabao",
  "esp.copa_del_rey": "copa", "ita.coppa_italia": "coppa", "ger.dfb_pokal": "dfb", "fra.coupe_de_france": "cdf", "caf.nations": "afcon", "fifa.world": "wc" };
// fixed-title Wikipedia brackets (bracketRun), active inside their windows only
const BR_FIXED = { "caf.nations": { title: "2027 Africa Cup of Nations knockout stage", from: "2027-07-01", to: "2027-07-20" }, "afc.asian.cup": { title: "2027 AFC Asian Cup knockout stage", from: "2027-01-21", to: "2027-02-07", flag: "ASIAN_CUP" } };
// base layout (work/cups2/cx_layout.json)
const CX_GL = {"4x4":{"rh":51.5,"gh":40,"num":26,"crest":35,"heads":[[270,310],[528.0,568.0],[786.0,826.0],[1044.0,1084.0]],"y0":[310,568.0,826.0,1084.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"3x4":{"rh":73.0,"gh":40,"num":29,"crest":46,"heads":[[270,310],[614.0,654.0],[958.0,998.0]],"y0":[310,654.0,998.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"2x4":{"rh":96,"gh":46,"num":29,"crest":46,"heads":[[270,316],[712,758]],"y0":[316,758],"panel":[34,214,1046,1152],"legend":1178,"num_r":375},"1x4":{"rh":96,"gh":46,"num":29,"crest":46,"heads":[[270,316]],"y0":[316],"panel":[34,214,1046,710],"legend":736,"num_r":375},"3x5":{"rh":58.4,"gh":40,"num":29,"crest":39,"heads":[[270,310],[614.0,654.0],[958.0,998.0]],"y0":[310,654.0,998.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"2x5":{"rh":91.6,"gh":46,"num":29,"crest":46,"heads":[[270,316],[786.0,832.0]],"y0":[316,832.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"1x5":{"rh":96,"gh":46,"num":29,"crest":46,"heads":[[270,316]],"y0":[316],"panel":[34,214,1046,806],"legend":832,"num_r":375},"3x6":{"rh":48.67,"gh":40,"num":25,"crest":33,"heads":[[270,310],[614.0,654.0],[958.0,998.0]],"y0":[310,654.0,998.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"2x6":{"rh":76.33,"gh":46,"num":29,"crest":46,"heads":[[270,316],[786.0,832.0]],"y0":[316,832.0],"panel":[34,214,1046,1290],"legend":1322,"num_r":375},"1x6":{"rh":96,"gh":46,"num":29,"crest":46,"heads":[[270,316]],"y0":[316],"panel":[34,214,1046,902],"legend":928,"num_r":375}};
const CX_ROUNDL = {"32":{"cols":4,"rows":8,"cw":241.0,"ch":122.5,"crest":51,"name":24,"sub":15},"16":{"cols":4,"rows":4,"cw":241.0,"ch":257.0,"crest":96,"name":24,"sub":15},
  "8":{"cols":2,"rows":4,"cw":494.0,"ch":257.0,"crest":107,"name":49,"sub":30},"4":{"cols":2,"rows":2,"cw":494.0,"ch":330,"crest":138,"name":46,"sub":28},"2":{"cols":2,"rows":1,"cw":494.0,"ch":330,"crest":138,"name":46,"sub":28}};

const cxLil = (x) => (/^ال/.test(x) ? "لل" + x.slice(2) : "ل" + x); // "لكأس" / "للدوري"
const cxDZ = (ms) => new Date(ms + 3600000).toISOString().slice(0, 10); // Algiers date YYYY-MM-DD
const cxIn = (win, d) => (win || []).some(([a, b]) => d >= a && d <= b);
const cxOff = (env, id) => env.CUPS_X === "false" || (env.CX_OFF || "").split(",").map((s) => s.trim()).includes(id);
const cxFlag = (env, f) => !f || env[f] === "true";
const cxLogoL = (key, size, cx, cy) => `${CAF_LOGO_KEYS.has(key) ? `l_${cafLayerId(key)}` : `l_kahwa_br:cxl_${key || "cup"}`},w_${size},h_${size},c_fit/fl_layer_apply,g_center,x_${Math.round(cx - 540)},y_${Math.round(cy - 675)}`; // official logos first (2026-10-28)
const cxDateTxt = (ms) => { const d = new Date(ms + 3600000); return `${d.getUTCDate()} ${MON_DZ[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const cxDayTxt = (iso) => { const d = new Date(Date.parse(iso) + 3600000); return `${DAYS_AR[d.getUTCDay()]} ${d.getUTCDate()} ${MON_DZ[d.getUTCMonth()]}`; };

function cxTxt(IL, s, size, col, g, x, y, extra = "") { if (s === "" || s == null) return; IL.push(`l_text:CairoBold.ttf_${size}:${cenc(guardText(String(s), true).text)},co_rgb:${col}${extra}/fl_layer_apply,g_${g},x_${Math.round(x)},y_${Math.round(y)}`); }
const cxAt = (IL, s, size, col, cx, cy) => cxTxt(IL, s, size, col, "center", cx - 540, cy - 675);
const cxRect = (IL, x0, y0, x1, y1, col, op = 100) => IL.push(`l_kahwa_br:t2_px,w_${Math.max(1, Math.round(x1 - x0))},h_${Math.max(1, Math.round(y1 - y0))},c_scale,e_colorize:100,co_rgb:${col},o_${op}/fl_layer_apply,g_north_west,x_${Math.round(x0)},y_${Math.round(y0)}`);
const cxFit = (s, maxw, size, min) => { const est = (z) => [...String(s)].reduce((a, ch) => a + (ch === " " ? 0.28 : 0.56), 0) * z; while (size > min && est(size) > maxw) size--; return size; };
// crest layer: ESPN logo (l_fetch) -> Cloudinary-cached TheSportsDB badge (KV crest:<id>) -> neutral shield
function cxCrestL(cr, size, cx, cy) {
  const pos = `/fl_layer_apply,g_center,x_${Math.round(cx - 540)},y_${Math.round(cy - 675)}`;
  if (cr && /^https?:/.test(cr)) return `l_fetch:${t2b64(cr)},w_${size},h_${size},c_pad,b_rgb:00000000${pos}`;
  if (cr && cr !== "none") return `l_${cr.replace(/\//g, ":")},w_${size},h_${size},c_pad,b_rgb:00000000${pos}`;
  return `l_kahwa_br:cx_noc,w_${Math.round(size * 0.9)},h_${Math.round(size * 0.9)},c_fit${pos}`;
}
const cxEspnLogo = (logo) => (logo && !/default-team-logo/.test(logo) ? logo : "");
async function cxCrest(env, id, logo) { const l = cxEspnLogo(logo); if (l) return l; if (!id) return ""; return (await env.STATE.get("crest:" + id)) || ""; }

// TheSportsDB badge lookup (free key, ~6 req/min burst) -> uploaded once to Cloudinary kahwa_br/cr_<id>; max `budget` lookups per call
async function cxCrestPrep(env, teams, budget = 3, africa = true) {
  let used = 0;
  if (await env.STATE.get("tsdb429")) return 0;
  for (const t of teams) {
    if (used >= budget) break;
    if (!t.id || cxEspnLogo(t.logo) || (await env.STATE.get("crest:" + t.id))) continue;
    used++;
    const q = (t.en || "").replace(/\b(FC|SC|CF|AC|AS|CD|CS|SA|Club|Sportif|Sportive|Sporting)\b\.?/gi, " ").replace(/\s+/g, " ").trim() || t.en;
    let j = null;
    try { const r = await fetch(`https://www.thesportsdb.com/api/v1/json/123/searchteams.php?t=${encodeURIComponent(q)}`, EH); if (r.status === 429) { await env.STATE.put("tsdb429", "1", { expirationTtl: 600 }); break; } j = await r.json(); } catch { continue; }
    const k0 = new Set(teamKey(t.en).k.split(" ").filter((w) => w.length > 2));
    const cand = (j?.teams || []).filter((x) => x.strSport === "Soccer" && x.strBadge && (!africa || CX_AFRICA.test(x.strCountry || "")))
      .map((x) => { const k1 = teamKey(x.strTeam).k.split(" ").filter((w) => w.length > 2); return { x, s: k1.filter((w) => k0.has(w)).length / Math.max(1, Math.min(k0.size, k1.length)) }; })
      .filter((c) => c.s >= 0.5).sort((a, b) => b.s - a.s);
    if (!cand.length) { await env.STATE.put("crest:" + t.id, "none", { expirationTtl: 7 * 86400 }); continue; }
    const fd = new FormData(); fd.append("upload_preset", "kahwa_br"); fd.append("public_id", "cr_" + t.id); fd.append("file", cand[0].x.strBadge);
    let pid = "";
    try { const r = await fetch("https://api.cloudinary.com/v1_1/rilfrzt6/image/upload", { method: "POST", body: fd }); const u = await r.json().catch(() => ({})); pid = u.public_id || (/already exists/i.test(u?.error?.message || "") ? "kahwa_br/cr_" + t.id : ""); } catch {}
    await env.STATE.put("crest:" + t.id, pid || cand[0].x.strBadge, { expirationTtl: 400 * 86400 });
  }
  return used;
}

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