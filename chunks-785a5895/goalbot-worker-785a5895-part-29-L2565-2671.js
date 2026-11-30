      try { claimed = await claimOnce(env, "ko:fire:" + ymd(new Date(e.date)) + ":" + e.id, 6 * 3600, "espn"); } catch { claimed = false; }
      CLAIM_CRIT = prevCrit;
      if (!claimed) { await capUndo(env); out.push({ ...base, skip: "dup" }); continue; } // two isolates racing the same flip: the atomic DO claim lets exactly one through
      let res = null;
      try { res = await koPublish(env, ar, image, top, e); } catch { res = null; }
      if (!res || res.via === "guard_block" || res.via === "dup_block" || res.via === "quota_skip" || res.via === "make_cap") { await capUndo(env); out.push({ ...base, skip: res ? res.via : "publish_fail" }); continue; }
      if (!dry) await foRecord(env, { uri: "espn:" + e.id, actor: "espn", kind: "ko", eventTime: e.date, message: ar.split("\n")[0], full: ar, image, seenAt: new Date().toISOString() }); // failover: same record run__0 keeps for feed KOs
      out.push({ ...base, posted: true, via: res.via, message: ar, image });
    }
  }
  return out;
}
// every {{T:..}} / {{P:name@@team}} placeholder -> verified Arabic (resolveNames), then the pre-publish guard fixes
async function resolveCheap(txt, env) {
  const names = [...new Set([...txt.matchAll(/\{\{([TP]):(.+?)\}\}/g)].map((m) => m[1] + m[2]))];
  if (names.length) { const { got } = await resolveNames(names, env); for (const tn of names) txt = txt.split(`{{${tn[0]}:${tn.slice(1)}}}`).join(got[tn]); }
  txt = txt.replace(/لـال/g, "لل").replace(/لـ(?=\S)/g, "ل");
  txt = txt.replace(/#\[\[(.+?)\]\]/g, (_, x) => "#" + guardText(x).text.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, ""));
  return guardText(txt).text;
}
const xl = (L, txt, size, col, g, x, y, fo = "", tr2 = "") => txt && L.push(`l_text:CairoBold.ttf_${size}${fo}:${cenc(guardText(txt, true).text)},co_rgb:${col}${tr2}/fl_layer_apply,g_${g},x_${x},y_${y}`);
// Cloudinary rejects URLs over ~6.1K chars: chain long layer lists by uploading intermediate images (unsigned preset kahwa_br, folder kahwa_br)
async function xurlBig(type, L) {
  const one = xurl(type, L); if (one.length < 5800) return one;
  let h = 0; for (const c of L.join("/")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  let base = `kahwa_${type}`, i = 0, part = 0;
  while (i < L.length) {
    const chunk = []; let len = 120;
    while (i < L.length && len + L[i].length < 5600) { len += L[i].length + 1; chunk.push(L[i++]); }
    const url = `https://res.cloudinary.com/rilfrzt6/image/upload/${chunk.join("/")}/q_86/${base}.jpg`;
    if (i >= L.length) return url;
    const id = `${type}_${h.toString(36)}_${++part}`, fd = new FormData();
    fd.append("upload_preset", "kahwa_br"); fd.append("public_id", id); fd.append("file", url);
    try { await fetch("https://api.cloudinary.com/v1_1/rilfrzt6/image/upload", { method: "POST", body: fd }); } catch {}
    base = `kahwa_br/${id}`;
  }
}
const xurl = (type, L) => `https://res.cloudinary.com/rilfrzt6/image/upload/${L.join("/")}/q_86/kahwa_${type}.jpg`;
async function send2(env, kind, message, dry, out, image = "") {
  message = tagify(message);
  if (isBanned(message)) return;
  if (!threeClockOk(message)) { await guardLog(env, "three_clock_missing", message, [kind]); if (!dry) return; } // user rule: every time = الجزائر | غرينتش | السعودية
  if (!dry && !(await dayCap(env, CAP_EXEMPT))) return;
  out.push({ kind, message, image });
  if (dry || env.ENABLED2 !== "true" || !env.MAKE_WEBHOOK2) return;
  { const bp = await bufferPost(env, message, image); if (bp) { if (bp !== true) await capUndo(env); else if (fpIsNU(kind)) fpNote(kind, message.split("\n")[0], { sub: FP_SUB, lg: FP_SUB.split(":")[1] || "" }); return; } }
  const mon = "count2:" + new Date().toISOString().slice(0, 7), c = parseInt((await env.STATE.get(mon)) || "0");
  if (c >= parseInt(env.MONTHLY_CAP2 || "450")) { await capUndo(env); return; }
  await env.STATE.put(mon, String(c + 1), { expirationTtl: 3456000 });
  if (fpIsNU(kind)) fpNote(kind, message.split("\n")[0], { sub: FP_SUB, lg: FP_SUB.split(":")[1] || "", via: "make" });
  await fetch(image && env.MAKE_WEBHOOK3 ? env.MAKE_WEBHOOK3 : env.MAKE_WEBHOOK2, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, link: "", image }) });
}


// ---- Cups: who qualified, next opponent, and a "cup map" of the day's ties ----
const CUPS = [
  { k: "caf.champions", ar: "دوري أبطال إفريقيا" }, { k: "caf.confed", ar: "كأس الكونفدرالية الإفريقية" },
  { k: "uefa.champions", ar: "دوري أبطال أوروبا" }, { k: "uefa.europa", ar: "الدوري الأوروبي" }, { k: "uefa.europa.conf", ar: "دوري المؤتمر الأوروبي" },
  { k: "eng.fa", ar: "كأس الاتحاد الإنجليزي" }, { k: "eng.league_cup", ar: "كأس الرابطة الإنجليزية" }, { k: "esp.copa_del_rey", ar: "كأس ملك إسبانيا" },
  { k: "ita.coppa_italia", ar: "كأس إيطاليا" }, { k: "ger.dfb_pokal", ar: "كأس ألمانيا" }, { k: "fra.coupe_de_france", ar: "كأس فرنسا" },
  { k: "caf.nations", ar: "كأس أمم إفريقيا" }, { k: "fifa.world", ar: "كأس العالم" },
];
const ROUND_AR = { "preliminary-round": "الدور التمهيدي", "first-preliminary-round": "الدور التمهيدي الأول", "second-preliminary-round": "الدور التمهيدي الثاني",
  "first-round": "الدور الأول", "second-round": "الدور الثاني", "third-round": "الدور الثالث", "fourth-round": "الدور الرابع", "fifth-round": "الدور الخامس",
  "round-of-64": "دور الـ64", "round-of-32": "دور الـ32", "round-of-16": "ثمن النهائي", "knockout-round-playoffs": "الملحق المؤهل لثمن النهائي",
  "playoff-round": "الملحق", "quarterfinals": "ربع النهائي", "semifinals": "نصف النهائي", "final": "النهائي",
  "finals": "النهائي", "round-of-128": "دور الـ128", "qualifying-round": "الدور التأهيلي", "first-qualifying-round": "الدور التأهيلي الأول",
  "second-qualifying-round": "الدور التأهيلي الثاني", "third-qualifying-round": "الدور التأهيلي الثالث", "play-off-round": "الملحق" };
// 2026-10-27 cup winner fix: one-match super cups use season slugs like "2026-french-super-cup" / "2026-uefa-super-cup" / "2026-english-fa-community-shield"
const CUP_FINAL_RE = /^(?:finals?|\d{4}-[a-z0-9-]*(?:super-?cup|supercoppa|supercopa|community-shield|charity-shield|trophee-des-champions))$/;
const roundAr = (slug) => ROUND_AR[slug] || (CUP_FINAL_RE.test(slug || "") ? "النهائي" : "");
const cupNorm = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
// ESPN notes: "2nd Leg - Tied on aggregate - USMA win 8-7 on penalties", "Arsenal advance 8-7 on penalties", "2nd Leg - Arsenal advance 4-2 on aggregate", "WIL win on away goals"
function cupNote(note) {
  for (const seg of (note || "").split(/\s+-\s+/)) {
    const m = seg.trim().match(/^(.+?)\s+(?:wins?|advances?)\b\s*(.*)$/i); if (!m) continue;
    const sc = m[2].match(/(\d+)\s*-\s*(\d+)\s+on\s+(aggregate|penalties|pens)/i);
    return { team: m[1].trim(), pens: sc && /pen/i.test(sc[3]) ? `${sc[1]}-${sc[2]}` : "", agg: sc && /agg/i.test(sc[3]) ? `${sc[1]}-${sc[2]}` : "", away: /away goals/i.test(m[2]) };
  }
  return null;
}
// which competitor the note names: full/short name, nickname, city or ESPN abbreviation ("USMA", "EST", "TVA"); null when unclear (never guess)
function cupSide(n, h, a) {
  n = cupNorm(n); if (!n) return null;
  const keys = (c) => [c.team?.displayName, c.team?.shortDisplayName, c.team?.name, c.team?.location, c.team?.abbreviation].map(cupNorm).filter(Boolean);
  const hit = (c) => keys(c).some((k) => k === n || (n.length >= 4 && k.length >= 4 && (` ${k} `.includes(` ${n} `) || ` ${n} `.includes(` ${k} `))));
  const hh = hit(h), aa = hit(a); return hh && !aa ? "h" : aa && !hh ? "a" : null;
}
async function cupDay(env, lg, day) {
  const key = `cup:${lg}:${day}`; const c = await env.STATE.get(key, "json"); if (c) return c;
  let ev = [];
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${day}`, EH)).json();
    ev = (j.events || []).map((e) => { const co = e.competitions?.[0] || {}, cs = co.competitors || [];
      const h = cs.find((x) => x.homeAway === "home") || {}, a = cs.find((x) => x.homeAway === "away") || {};
      const sr = co.series, slug = e.season?.slug || "";
      const note = (co.notes || []).map((n) => n.headline || n.text || "").join(" - ");
      const stx = `${e.status?.type?.name || ""} ${e.status?.type?.description || ""} ${e.status?.type?.detail || ""}`;
      const ko = e.status?.type?.state === "post" && !/league|group|regular/.test(slug) && !/postpon|cancel|abandon|suspend|delay/i.test(stx);
      let win = null, agg = "", pens = "", away = false;
      if (ko) {
        if (sr && sr.totalCompetitions > 1) { if (sr.completed) { const w = (sr.competitors || []).find((x) => x.winner); if (w) { win = w.id === h.id ? "h" : w.id === a.id ? "a" : null;
          const l = (sr.competitors || []).find((x) => !x.winner); agg = w && l ? `${w.aggregateScore}-${l.aggregateScore}` : ""; } } }
        else win = h.winner ? "h" : a.winner ? "a" : null;
        const N = cupNote(note), ns = N ? cupSide(N.team, h, a) : null; // note wording: win|wins|advance|advances (ESPN changed it in 2025-26)
        if (N && (ns || win)) { if (ns) win = ns; if (N.pens) pens = N.pens; else if (N.agg) agg = N.agg; else if (N.away) away = true; }
        const hso = h.shootoutScore != null && h.shootoutScore !== "" ? +h.shootoutScore : NaN, aso = a.shootoutScore != null && a.shootoutScore !== "" ? +a.shootoutScore : NaN;