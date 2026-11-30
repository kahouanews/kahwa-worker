  if (R.err) { out.push({ lg: C.lg, kind, skip: R.err }); return false; }
  const msg = await resolveCheap(t2Caption(C, T, kind), env);
  const n0 = out.length;
  FP_SUB = kind + ":" + C.lg; try { await send2(env, "table2", msg, dry, out, R.card); } finally { FP_SUB = ""; } // Buffer -> Zernio -> WoopSocial -> Make (send2 applies tagify, BANNED, day cap, ENABLED2, name guard)
  if (out.length === n0) { out.push({ lg: C.lg, kind, skip: "send2 refused (banned word or daily cap)" }); return false; }
  Object.assign(out[out.length - 1], { lg: C.lg, t2kind: kind, why, story: R.story, round: T.n, layers: R.layers, steps: R.steps });
  if (!dry && env.ENABLED2 === "true" && env.TABLE_V2_STORY !== "false") { try { await postStory(env, { kind: "table2" }, msg.split("\n")[0], "", R.story); } catch {} } // story plan (prio 4) -> quota gate (30/24h), never Make
  if (!dry || sim) {
    const hist = JSON.parse((await env.STATE.get(`t2hist:${C.lg}`)) || "[]"); hist.unshift({ t: now, sig: T.sig, psig: T.psig, n: T.n, kind });
    await env.STATE.put(`t2hist:${C.lg}`, JSON.stringify(hist.slice(0, 12)), { expirationTtl: 86400 * 300 });
    await env.STATE.put(`t2snap:${C.lg}`, JSON.stringify(Object.fromEntries(T.rows.map((r) => [r.id, r.P]))), { expirationTtl: 86400 * 300 });
  }
  return true;
}

// one tick (every 5 min from cron-job.org -> GET /table2?k=..., or the */5 cron slot when TABLE_V2_CRON=slot). Publishes at most ONE card.
async function table2Tick(env, o = {}) {
  const out = [], now = o.now || Date.now(), dry = !!o.dry || env.ENABLED2 !== "true"; // nothing is marked as posted while publishing is off
  if (!o.force) { if (await env.STATE.get("t2lock")) return [{ skip: "locked" }]; await env.STATE.put("t2lock", "1", { expirationTtl: 120 }); }
  try {
    if (!o.force && env.ROUND_ALBUM !== "false") { const ad = await albDrain(env, now, dry); if (ad) { out.push({ albumDrain: ad }); return out; } } // queued after-round album due -> this tick publishes only that
    if (!o.force) { const sp = await env.STATE.get("t2scp"); if (sp) { await env.STATE.delete("t2scp"); const C = T2_COMPS.find((c) => c.lg === sp); if (C && LG_LOGO[C.lg]) { try { await scorersCard(env, { k: C.lg, ar: C.ar }, dry, out); } catch {} } return out; } }
    for (const C of T2_COMPS.filter((c) => !o.lg || c.lg === o.lg)) {
      if (o.force) { const T = await t2Standings(env, C); if (T.err) { out.push({ lg: C.lg, skip: T.err }); continue; } const F = await t2Form(env, C, T); if (F.bad.length) out.push({ lg: C.lg, formMismatch: F.bad }); await t2Publish(env, C, T, o.kind || "round", true, out, "forced preview"); continue; }
      const today = t2ymdDZ(now), tom = t2ymdDZ(now + 86400000);
      let evT = await t2Day(env, C.lg, today, 1800); if (!evT) { out.push({ lg: C.lg, skip: "t2day null" }); continue; }
      const started = evT.filter((e) => e.ko <= now);
      if (started.length && started.some((e) => !t2Terminal(e))) evT = (await t2Day(env, C.lg, today, 0)) || evT; // live: refresh today
      const hist = JSON.parse((await env.STATE.get(`t2hist:${C.lg}`)) || "[]"), last = hist[0];
      const doneT = evT.filter((e) => e.done), allT = evT.length && evT.every(t2Terminal);
      if (evT.length && allT && doneT.length) { // today's matches are over
        const dayKey = `t2day:${C.lg}:${today}`; if (await env.STATE.get(dayKey)) continue;
        const evN = await t2Day(env, C.lg, tom, 10800); if (!evN) { out.push({ lg: C.lg, skip: "t2day null (tomorrow)" }); continue; }
        const lastKO = Math.max(...doneT.map((e) => e.ko));
        if (now - lastKO > 14 * 3600000) { if (!dry || o.sim) await env.STATE.put(dayKey, "stale", { expirationTtl: 172800 }); out.push({ lg: C.lg, skip: "stale (>14h after last kickoff), not posted" }); continue; }
        const seenK = `t2seen:${C.lg}:${today}`, seen = +(await env.STATE.get(seenK) || 0);
        if (!seen) { if (!dry || o.sim) await env.STATE.put(seenK, String(now), { expirationTtl: 172800 }); // settle: wait one more tick
          if (!C.uefa && !o.sim && !o._pf) { o._pf = 1; const T0 = await t2Standings(env, C); if (!T0.err) await t2Form(env, C, T0, { all: true }); } // prefetch (one league per tick: 50-subrequest limit) last-5 form (20 requests) so the posting tick stays light
          continue; }
        if (now - seen < 8 * 60000) continue;
        const roundEnds = !evN.length;
        if (!roundEnds && (C.uefa || env.TABLE_MIDROUND === "false" || doneT.length < 4)) { if (!dry || o.sim) await env.STATE.put(dayKey, "midround-skip", { expirationTtl: 172800 }); continue; }
        const T = await t2Standings(env, C); if (T.err) { out.push({ lg: C.lg, skip: T.err }); if (!dry || o.sim) await env.STATE.put(dayKey, "err:" + T.err, { expirationTtl: 172800 }); continue; }
        const snap = JSON.parse((await env.STATE.get(`t2snap:${C.lg}`)) || "null");
        if (snap) { const stale = t2Stale(doneT, T, snap);
          if (stale) { if (now - seen > 3 * 3600000) { if (!dry || o.sim) await env.STATE.put(dayKey, "espn-not-updated", { expirationTtl: 172800 }); out.push({ lg: C.lg, skip: "ESPN table never reflected today's games" }); } continue; } }
        if (hist.some((h) => h.sig === T.sig)) { if (!dry || o.sim) await env.STATE.put(dayKey, "same-sig", { expirationTtl: 172800 }); continue; } // never an identical repost
        let kind = roundEnds ? "round" : "prov";
        if (kind === "prov" && hist.some((h) => h.n === T.n && (h.kind === "prov" || h.kind === "round"))) { if (!dry || o.sim) await env.STATE.put(dayKey, "prov-done", { expirationTtl: 172800 }); continue; }
        if (kind === "round" && hist.some((h) => h.n === T.n && h.kind === "round")) kind = "update"; // rearranged match after that round was already posted
        let F = { fetched: 0, bad: [] };
        if (!C.uefa && !o.sim) { F = await t2Form(env, C, T, { max: 8 }); if (F.bad.length && now - seen < 2 * 3600000) { out.push({ lg: C.lg, wait: "form not complete yet", bad: F.bad }); break; } } // next tick fetches the rest
        if (kind === "round" && env.ROUND_ALBUM !== "false" && !o.sim) { // table + scorers = ONE album post (daily calendar v1)
          if (!dry) await env.STATE.put(dayKey, kind, { expirationTtl: 172800 });
          await t2RoundAlbum(env, C, T, kind, dry, out, `${doneT.length} match(es) finished ${today}`, F, now);
          break;
        }
        await t2Publish(env, C, T, kind, dry, out, `${doneT.length} match(es) finished ${today}`, o.sim, now);
        if (!dry || o.sim) await env.STATE.put(dayKey, kind, { expirationTtl: 172800 });
        if (kind === "round" && LG_LOGO[C.lg]) { if (F.fetched <= 4) { try { await scorersCard(env, { k: C.lg, ar: C.ar }, dry, out); } catch {} } else if (!dry || o.sim) await env.STATE.put("t2scp", C.lg, { expirationTtl: 7200 }); } // scorers card now, or next tick (subrequest budget)
        break; // one card per tick (subrequest budget)
      }
      // no match today (or not started): data-only changes (deduction, ESPN correction) at most every 6 h
      if (evT.length && !allT) continue;
      if (!last || (await env.STATE.get(`t2chk:${C.lg}`))) continue;
      if (!dry || o.sim) await env.STATE.put(`t2chk:${C.lg}`, "1", { expirationTtl: 6 * 3600 });
      const T = await t2Standings(env, C); if (T.err || T.psig === last.psig || hist.some((h) => h.psig === T.psig)) continue;
      { const snap = JSON.parse((await env.STATE.get(`t2snap:${C.lg}`)) || "null"); // a change caused by games (played count moved) is never a "data" post: those belong to a match day (14 h rule)
        if (!snap || T.rows.some((r) => snap[r.id] !== r.P)) continue; }
      const pend = JSON.parse((await env.STATE.get(`t2pend:${C.lg}`)) || "null");
      if (!pend || pend.psig !== T.psig) { if (!dry || o.sim) await env.STATE.put(`t2pend:${C.lg}`, JSON.stringify({ psig: T.psig, t: now }), { expirationTtl: 86400 }); continue; } // must be seen twice
      if (now - last.t < 12 * 3600000 && now - last.t > 8 * 3600000) continue; // cooldown window
      if (!C.uefa && !o.sim) await t2Form(env, C, T, { max: 8 });
      await t2Publish(env, C, T, now - last.t <= 8 * 3600000 ? "corr" : "data", dry, out, "table changed without a new match day", o.sim, now);
      if (!dry || o.sim) await env.STATE.delete(`t2pend:${C.lg}`);
      break;
    }
  } finally { if (!o.force) await env.STATE.delete("t2lock"); }
  return out;
}


// ===== Cups automation (2026-10-27, user go 10:21 "كل شيء اوتوماتيكي") =====
// Group tables (CAF CL/Confed, AFCON 2027 qualifiers, AFCON 2027 finals, WC 2030 CAF qualifiers [auto-detect], Asian Cup [flag ASIAN_CUP]),
// round cards for open-draw cups (Copa del Rey, FA Cup, Coupe de France, Algerian Cup [Wikipedia]), champion cards from TheSportsDB
// (CAF Super Cup) and Wikipedia (Algerian Super Cup, Algerian Cup final, Arab Club Champions Cup final), match card v2 for every
// qualified/champion post. Every competition switches itself on/off by date (CX windows). Stop all: CUPS_X=false; one: CX_OFF="id,id".
// Runs in the */5 cron at UTC minutes :00/:15/:30/:45 only when a competition has matches yesterday/today/tomorrow (KV cxact:<bucket>),
// otherwise that slot falls back to yt/lineup/cups. One card per tick (50-subrequest limit).
const CX_NAMES = { // verified Arabic (beIN/Arabic Wikipedia usage); indexed into the team dictionary so every path uses them
  "Lesotho": "ليسوتو", "Malawi": "مالاوي", "South Sudan": "جنوب السودان", "Somalia": "الصومال", "Gambia": "غامبيا", "Eritrea": "إريتريا",
  "Sierra Leone": "سيراليون", "Central African Republic": "إفريقيا الوسطى", "Congo": "الكونغو", "Namibia": "ناميبيا", "Burundi": "بوروندي",
  "Ethiopia": "إثيوبيا", "Rwanda": "رواندا", "Liberia": "ليبيريا", "Guinea-Bissau": "غينيا بيساو", "North Korea": "كوريا الشمالية",
  "Kyrgyz Republic": "قيرغيزستان", "Kyrgyzstan": "قيرغيزستان", "Singapore": "سنغافورة", "Tajikistan": "طاجيكستان", "Vietnam": "فيتنام",
  "Thailand": "تايلاند", "Indonesia": "إندونيسيا", "Djibouti": "جيبوتي", "Mauritius": "موريشيوس", "Eswatini": "إسواتيني", "Chad": "تشاد",
  "Sao Tome and Principe": "ساو تومي وبرينسيب", "Seychelles": "سيشل", "Hong Kong": "هونغ كونغ", "India": "الهند", "Philippines": "الفلبين",
  "Malaysia": "ماليزيا", "Turkmenistan": "تركمانستان",
  "Club Africain": "النادي الإفريقي", "FC Nouadhibou": "نواذيبو", "RSB Berkane": "نهضة بركان", "Petro de Luanda": "بترو أتلتيكو",
  "Wiliete SC": "ويليتي", "Horoya": "حوريا", "Esperance Sportive de Tunis": "الترجي التونسي", "Colombe Sportiv Du Dja Et Lobo": "كولومب سبورتيف",
  "Maghreb As De Fès": "المغرب الفاسي", "Maghreb de Fès": "المغرب الفاسي", "Azam FC": "عزام", "Red Arrows": "ريد أروز", "Réal Bamako": "ريال باماكو",
  "Club Sportif Sfaxien": "النادي الصفاقسي", "Associação Black Bulls": "بلاك بولز", "Douanes": "الجمارك", "Singida Black Stars": "سينغيدا بلاك ستارز",
  "Durban City": "ديربان سيتي", "CD Primeiro de Agosto": "بريميرو دي أغوستو", "AS Maniema Union": "مانييما يونيون", "ASKO Kara": "أسكو كارا",
  "Toluca": "تولوكا", "Palmeiras": "بالميراس", "Estudiantes de La Plata": "إستوديانتس", "Estudiantes": "إستوديانتس", "Flamengo": "فلامنغو",
  "Cruz Azul": "كروز أزول", "Auckland City": "أوكلاند سيتي",
};
for (const [k, v] of Object.entries(CX_NAMES)) teamIndexAdd(k, v);
const CX_IDN = { "10207": "الأهلي المصري", "8377": "الترجي التونسي", "18832": "الهلال السوداني", "21801": "الجيش الملكي", "8618": "الرجاء", "7501": "مولودية الجزائر", "7517": "اتحاد العاصمة", "20853": "شباب بلوزداد", "7084": "ماميلودي صنداونز" };
const CX_ARAB_CLUBS = new Set(["20220", "8392", "18816", "20219", "19221", "7501", "18832", "8377", "132912", "18827", "10207", "8380", "21801", "20853", "8618", "7517"]);
const CX_ARAB_NT = /^(Algeria|Morocco|Egypt|Tunisia|Libya|Mauritania|Sudan|Somalia|Comoros|Djibouti|Saudi Arabia|Qatar|Iraq|Jordan|Kuwait|Oman|Bahrain|Palestine|Syria|Lebanon|Yemen)$/i;
const CX_SAUDI = /\bAl[- ]?(Hilal|Nassr|Ittihad|Ahli|Shabab|Taawoun|Ettifaq|Qadsiah|Fateh|Fayha|Khaleej|Riyadh|Okhdood|Raed|Wehda|Kholood|Najma|Hazem|Orobah|Akhdoud)\b(?!.*(Omdurman|Tripoli|Benghazi|Cairo|Egypt|Libya|Sudan|Amman|Doha|Manama))|Saudi|Damac|Abha/i;
const CX_ORD = ["الأولى", "الثانية", "الثالثة", "الرابعة", "الخامسة", "السادسة", "السابعة", "الثامنة", "التاسعة", "العاشرة", "الحادية عشرة", "الثانية عشرة"];
const CX_AFRICA = /Algeria|Morocco|Egypt|Tunisia|Libya|Mauritania|Sudan|Somalia|Comoros|Djibouti|Nigeria|Ghana|Senegal|Mali|Guinea|Ivory|C[oô]te|Cameroon|Gabon|Congo|Angola|Zambia|Zimbabwe|South Africa|Botswana|Namibia|Mozambique|Tanzania|Kenya|Uganda|Rwanda|Burundi|Ethiopia|Eritrea|Malawi|Lesotho|Eswatini|Madagascar|Mauritius|Seychelles|Benin|Togo|Burkina|Niger|Chad|Central African|Liberia|Sierra Leone|Gambia|Cape Verde|Cabo|S[aã]o Tom|Equatorial|South Sudan/i;
// windows are Algiers dates (inclusive). Group tables:
const CX_GROUPS = [
  { id: "cafcl", lg: "caf.champions", ar: "دوري أبطال إفريقيا", sub: "دور المجموعات", logo: "cafcl", win: [["2026-11-26", "2027-01-26"]], spots: 2, rr: 2, zone: "التأهل إلى ربع النهائي", qualTo: "ربع نهائي دوري أبطال إفريقيا", clubs: 1 },
  { id: "cafcc", lg: "caf.confed", ar: "كأس الكونفدرالية الإفريقية", sub: "دور المجموعات", logo: "cafcc", win: [["2026-11-26", "2027-01-26"]], spots: 2, rr: 2, zone: "التأهل إلى ربع النهائي", qualTo: "ربع نهائي كأس الكونفدرالية", clubs: 1 },
  { id: "afconq", lg: "caf.nations_qual", ar: "تصفيات كأس أمم إفريقيا 2027", sub: "", logo: "afcon", win: [["2026-11-09", "2026-11-19"], ["2027-03-20", "2027-04-01"]], spots: 2, rr: 2, arabOnly: 1, hosts: ["2848", "4211", "5778"], zone: "التأهل إلى النهائيات", qualTo: "نهائيات كأس أمم إفريقيا 2027" },
  { id: "afcon", lg: "caf.nations", ar: "كأس أمم إفريقيا 2027", sub: "دور المجموعات", logo: "afcon", win: [["2027-06-18", "2027-07-06"]], spots: 2, rr: 1, third: 1, zone: "التأهل إلى ثمن النهائي", qualTo: "ثمن نهائي كأس أمم إفريقيا", minYear: 2027 },