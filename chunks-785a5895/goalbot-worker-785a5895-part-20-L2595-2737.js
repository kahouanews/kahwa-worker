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