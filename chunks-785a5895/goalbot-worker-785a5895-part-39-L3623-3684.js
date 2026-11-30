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
  { id: "asian", lg: "afc.asian.cup", ar: "كأس آسيا 2027", sub: "دور المجموعات", logo: "asian", win: [["2027-01-06", "2027-01-22"]], spots: 2, rr: 1, third: 1, zone: "التأهل إلى ثمن النهائي", qualTo: "ثمن نهائي كأس آسيا", flag: "ASIAN_CUP" },
  { id: "wcq", lg: "fifa.worldq.caf", ar: "تصفيات كأس العالم 2030", sub: "إفريقيا", logo: "wcq", auto: "2027-08-01", spots: 1, rr: 2, arabOnly: 1, notes: 1, zone: "التأهل إلى كأس العالم", qualTo: "كأس العالم 2030", minYear: 2027 },
  { id: "nations", lg: "uefa.nations", ar: "دوري الأمم الأوروبية", sub: "دور المجموعات", logo: "nations", win: [["2026-09-03", "2026-11-19"]], spots: 2, rr: 2, league: "A", zone: "التأهل إلى ربع النهائي", qualTo: "ربع نهائي دوري الأمم الأوروبية" },
];
// round cards (open draw): slug -> [ties expected, Arabic name of the NEXT round]
const CX_ROUNDS = [
  { id: "copa", lg: "esp.copa_del_rey", ar: "كأس ملك إسبانيا", logo: "copa", win: [["2026-12-14", "2027-01-20"]], slugs: { "round-of-32": [16, "ثمن النهائي"], "round-of-16": [8, "ربع النهائي"], "quarterfinals": [4, "نصف النهائي"] } },
  { id: "cdf", lg: "fra.coupe_de_france", ar: "كأس فرنسا", logo: "cdf", win: [["2026-12-17", "2027-03-08"]], slugs: { "round-of-64": [32, "دور الـ32"], "round-of-32": [16, "ثمن النهائي"], "round-of-16": [8, "ربع النهائي"], "quarterfinals": [4, "نصف النهائي"] } },
  { id: "fa", lg: "eng.fa", ar: "كأس الاتحاد الإنجليزي", logo: "fa", win: [["2027-01-07", "2027-04-08"]], slugs: { "third-round": [32, "الدور الرابع"], "fourth-round": [16, "الدور الخامس"], "fifth-round": [8, "ربع النهائي"], "quarterfinals": [4, "نصف النهائي"] } },