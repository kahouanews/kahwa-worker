// ===== Team & player name resolution (2026-10-27, user rule "مصيري": never a wrong team/player name) =====
// Order: exact dict -> normalized alias index (accents, punctuation, FC/CF/AFC..., St/Saint, Women/U21) -> KV verified cache (t3:/p3:)
// -> English Wikipedia Arabic langlink -> Wikidata Arabic label -> Arabic Wikipedia search (phonetic check) -> Gemini press spelling (phonetic check)
// -> careful phonetic transliteration (last resort, not cached, logged to KV rev:names). Google-translate meanings are never used for names.
const NM_DROP = new Set(["fc", "cf", "afc", "sfc", "sc", "ac", "as", "ssc", "cd", "ud", "club", "de", "del", "calcio", "football", "futbol", "foot", "the", "and", "fk", "sk", "bk", "ec", "se", "cr", "1907"]); // "and" 2026-11-15: "Bosnia and Herzegovina" == "Bosnia-Herzegovina" — one team; filler word, like "the" + "foot" (2026-11-14)
const NM_W = new Set(["women", "woman", "w", "wfc", "femenino", "feminin", "feminine", "femminile", "frauen", "ladies", "fem"]);
const nmBase = (s) => String(s || "").replace(/ø/g, "o").replace(/Ø/g, "O").replace(/æ/g, "ae").replace(/Æ/g, "Ae").replace(/ß/g, "ss").replace(/[łŁ]/g, "l").replace(/[đĐ]/g, "d").replace(/ı/g, "i").replace(/œ/g, "oe")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function teamKey(s) { // -> {k, women, youth}
  let w = nmBase(s).replace(/\((?:penalty|pen|w|women)\)/g, (m) => (/w/.test(m) ? " women " : " ")).replace(/\(.*?\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  let women = false, youth = "";
  w = w.filter((x) => { if (NM_W.has(x)) { women = true; return false; } const u = x.match(/^u(1[5-9]|2[0-3])$/); if (u) { youth = u[1]; return false; } return true; });
  w = w.map((x) => (x === "st" || x === "ste" ? "saint" : x));
  const core = w.filter((x) => !NM_DROP.has(x));
  return { k: (core.length ? core : w).join(" "), women, youth };
}
const playerKey = (s) => nmBase(s).replace(/\((?:footballer|soccer)\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean).map((x) => (x === "jr" ? "junior" : x)).join(" ");
const TEAMS_N = {};
function teamIndexAdd(k, v) { const t = teamKey(k); if (t.k && !t.women && !t.youth && !(t.k in TEAMS_N)) TEAMS_N[t.k] = v; }
for (const [k, v] of Object.entries(TEAMS)) teamIndexAdd(k, v);
for (const [k, v] of Object.entries(TEAMS_EXTRA)) { if (!(k in TEAMS)) TEAMS[k] = v; teamIndexAdd(k, v); }
for (const a of ["paris saint germain", "paris sg", "paris s g", "psg", "p s g", "paris saint germain fc", "paris st germain"]) TEAMS_N[teamKey(a).k] = "باريس سان جيرمان"; // PSG: one spelling only
const BIG_N = new Set([...BIG].map((x) => teamKey(x).k));
const isWomenTeam = (s) => teamKey(s).women;
let BIG_AR = null;
const bigTeam = (s) => { if (!s) return false; if (BIG.has(s)) return true; const t = teamKey(s); if (t.women || t.youth) return false; if (BIG_N.has(t.k)) return true;
  BIG_AR = BIG_AR || new Set([...BIG].map((x) => TEAMS[x]).filter(Boolean)); const a = teamLookup(s); return !!a && BIG_AR.has(a); };
let TEAMS_N_SIZE = 0;
function teamLookup(s) {
  s = (s || "").replace(/\s*\(penalty\)/i, "").trim();
  if (TEAMS[s]) return TEAMS[s];
  const nT = Object.keys(TEAMS).length; if (nT !== TEAMS_N_SIZE) { for (const [k, v] of Object.entries(TEAMS)) teamIndexAdd(k, v); TEAMS_N_SIZE = nT; } // TEAMS grows later (Object.assign)
  const t = teamKey(s); const base = TEAMS_N[t.k];
  if (!base) return null;
  return base + (t.youth ? ` تحت ${t.youth} سنة` : "") + (t.women ? " للسيدات" : "");
}
const PLAYERS_N = {}, SURN = {};
for (const [k, v] of Object.entries({ ...PLAYERS_AR, ...NICK })) {
  const pk = playerKey(k); if (!pk) continue; PLAYERS_N[pk] = v;
  const w = pk.split(" "); if (w.length >= 2) { const s = w[w.length - 1]; (SURN[s] = SURN[s] || []).push({ i: w[0][0], v, full: pk }); }
}
function playerLookup(s) {
  s = (s || "").trim(); if (!s) return null;
  const pk = playerKey(s); if (PLAYERS_N[pk]) return PLAYERS_N[pk];
  const m = s.match(/^((?:[A-Z][a-z]?\.\s*)+)(.+)$/); // "K. Mbappé" -> initial + surname
  const sur = playerKey(m ? m[2] : s).split(" ").pop(); const ini = m ? nmBase(m[1])[0] : null;
  const c = (SURN[sur] || []).filter((x) => !ini || x.i === ini);
  const uniq = [...new Set(c.map((x) => x.v))];
  if (uniq.length === 1 && ini) return uniq[0]; // surname alone is never enough (Konate -> which Konate?)
  return null;
}
// names not resolved here become placeholders {{T:...}} / {{P:name@@team}} resolved by resolveCheap()
const tr = (s) => { s = (s || "").replace(/\s*\(penalty\)/i, "").trim(); const a = teamLookup(s); return a || (/[A-Za-z]/.test(s) ? `{{T:${s}}}` : s); };
const pl = (s, team = "") => { s = (s || "").trim(); const a = playerLookup(s); if (a) return a; return /[A-Za-z]/.test(s) ? `{{P:${s}@@${(team || "").replace(/\s*\(.*?\)/g, "")}}}` : s; };

// --- careful phonetic transliteration with Arabic football-press conventions (last resort only) ---
function translitName(q) {
  const R = [["sch", "ش"], ["tch", "تش"], ["sz", "س"], ["cz", "تش"], ["cs", "تش"], ["zs", "ج"], ["sh", "ش"], ["ch", "تش"], ["th", "ت"], ["ph", "ف"], ["kh", "خ"], ["gh", "غ"], ["dj", "ج"], ["dzh", "ج"],
    ["gn", "ني"], ["ll", "ل"], ["qu", "ك"], ["ck", "ك"], ["ou", "و"], ["oo", "و"], ["ee", "ي"], ["ea", "ي"], ["ie", "ي"], ["ei", "اي"], ["ai", "اي"], ["ay", "اي"], ["au", "او"], ["eu", "يو"], ["oe", "و"], ["ae", "ي"],
    ["a", "ا"], ["b", "ب"], ["d", "د"], ["e", "ي"], ["f", "ف"], ["g", "غ"], ["h", "ه"], ["i", "ي"], ["j", "ج"], ["k", "ك"], ["l", "ل"], ["m", "م"], ["n", "ن"], ["o", "و"], ["p", "ب"], ["q", "ك"], ["r", "ر"], ["s", "س"], ["t", "ت"], ["u", "و"], ["v", "ف"], ["w", "و"], ["x", "كس"], ["y", "ي"], ["z", "ز"]];
  const INIT = { a: "أ", e: "إ", i: "إ", o: "أو", u: "أو", y: "ي" };
  return nmBase(q).replace(/[^a-z\s'-]/g, "").split(/[\s'-]+/).filter(Boolean).map((w) => {
    let o = "", i = 0;
    if (INIT[w[0]] && !/^(ou|oo|ee|ea|ie|ei|ai|au|eu|ay)/.test(w)) { o = INIT[w[0]]; i = 1; } else if (/^(ou|au|eu)/.test(w)) { o = w[0] === "e" ? "يو" : w[0] === "o" ? "أو" : "أو"; i = 2; }
    while (i < w.length) {
      if (w[i] === "c") { o += /[eiy]/.test(w[i + 1] || "") ? "س" : "ك"; i++; continue; }
      if (w[i] === w[i - 1] && !/[aeiou]/.test(w[i])) { i++; continue; } // double consonant
      const m = R.find(([k]) => w.startsWith(k, i)); if (m) { o += m[1]; i += m[0].length; } else i++;
    }
    return o.replace(/(.)\1+/g, "$1");
  }).join(" ");
}
// phonetic skeleton: compares an Arabic candidate with the Latin name (consonant classes, vowels dropped)
const SK_AR = { "ب": "B", "پ": "B", "ت": "T", "ط": "T", "ث": "T", "ج": "K", "غ": "K", "ق": "K", "ك": "K", "خ": "K", "گ": "K", "ح": "H", "ه": "", "د": "D", "ض": "D", "ذ": "D", "ر": "R", "ز": "Z", "ظ": "Z", "س": "S", "ص": "S", "ش": "S", "ف": "F", "ڤ": "F", "ل": "L", "م": "M", "ن": "N" };
const skel = (ar) => [...String(ar).replace(/^ال/, "")].map((c) => SK_AR[c] ?? "").join("").replace(/(.)\1+/g, "$1");
function lev(a, b) { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }
function phonOK(latin, ar, min = 0.6) { // name-by-name similarity of consonant skeletons
  const a = skel(translitName(latin)), b = skel(ar.replace(/\s+/g, ""));
  if (!a || !b) return false;
  return 1 - lev(a, b) / Math.max(a.length, b.length) >= min;
}
const LITERAL_BAD = /القديس|المتحدة|المدينة|الغابة|قصر|الذئاب|الأسود|النسور|الحمر|الشياطين|القطط|الطيور|السيدة العجوز|الذئب|جديد/;
const cleanAr = (a) => String(a || "").replace(/\s*\(.*?\)\s*/g, " ").replace(/ی/g, "ي").replace(/ک/g, "ك").replace(/(?<!ل)ـ/g, "").replace(/\s+/g, " ").trim();
const goodAr = (a, latin, kind) => AR(a) && !/[\u06A9\u06AF\u067E\u0686\u0698\u06CC]/.test(a) && !(kind === "P" && LITERAL_BAD.test(a)) && a.split(" ").length <= Math.max(2, latin.split(/[\s-]+/).length + (kind === "T" ? 3 : 1));
async function nmReview(env, n, kind, got, how) { // newly seen names for human review (KV rev:names, newest first, max 300)
  try { const k = "rev:names", L = JSON.parse((await env.STATE.get(k)) || "[]"); if (L.some((x) => x.n === n && x.k === kind)) return;
    L.unshift({ n, k: kind, a: got, how, t: new Date().toISOString() }); await env.STATE.put(k, JSON.stringify(L.slice(0, 300))); } catch {}
}
const teamLatin = (raw) => { const w = String(raw).split(/\s+/).filter((x) => { const k = nmBase(x).replace(/[^a-z0-9]/g, ""); return k && !NM_DROP.has(k) && !NM_W.has(k) && !/^u(1[5-9]|2[0-3])$/.test(k); }); return (w.length ? w : [raw]).join(" "); };
const WUA = { headers: { "user-agent": "KahwaSportsBot/1.0 (monobb558@gmail.com)" } };
async function wdLabels(ids) { // Wikidata Arabic label / arwiki sitelink + description
  if (!ids.length) return {};
  const j = await (await fetch("https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels|sitelinks|descriptions&languages=ar|en&sitefilter=arwiki&ids=" + ids.join("|"), WUA)).json();
  const o = {}; for (const [q, e] of Object.entries(j.entities || {})) o[q] = { ar: cleanAr(e.sitelinks?.arwiki?.title || e.labels?.ar?.value || ""), lab: cleanAr(e.labels?.ar?.value || ""), desc: e.descriptions?.en?.value || "" };
  return o;
}
async function gemName(env, latin, kind, team) { // Gemini via service binding VOICE (kahwa-voice holds the AI Studio key)
  if (!env.VOICE || !env.VOICE_TOKEN) return "";