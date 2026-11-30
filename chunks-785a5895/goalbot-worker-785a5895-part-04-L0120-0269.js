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
  const q = kind === "P" ? `Footballer: "${latin}"${team ? ` (plays for ${team})` : ""}. Give the standard Arabic sports-press spelling of this player's name as used by beIN Sports Arabic / Kooora / Arabic Wikipedia. Transliterate the sound of the name, never translate its meaning.`
    : `Football team: "${latin}". Give its standard Arabic name as used by beIN Sports Arabic / Kooora / Arabic Wikipedia (e.g. Paris Saint-Germain = باريس سان جيرمان, Manchester United = مانشستر يونايتد). Never translate words literally.`;
  const body = JSON.stringify({ contents: [{ parts: [{ text: q + " Reply with the Arabic name only, no explanation." }] }], generationConfig: { temperature: 0 } });
  for (const m of ["gemini-3.5-flash-lite", "gemini-3.5-flash"]) {
    try {
      const r = await env.VOICE.fetch(`https://voice/raw?t=${env.VOICE_TOKEN}&m=${m}`, { method: "POST", headers: { "content-type": "application/json", "user-agent": "kahwa-goalbot" }, body });
      if (!r.ok) continue;
      const j = await r.json(); const t = cleanAr(((j.candidates || [])[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("").split("\n")[0].replace(/["«».]/g, ""));
      if (AR(t)) {
        let a = kind === "T" ? t.replace(/^(?:نادي|فريق)\s+(?=\S)/, "") : t;
        const arabicOrigin = /\b(?:mo?hamm?e?d|ahmed|ahmad|abd|abdel|ben|bin|el|al|youssef|yousef|youcef|ibrahim|ismail|ismael|omar|ali|hassan|hussein|houssem|karim|khalil|said|saad|sofiane|soufiane|riyad|riad|yacine|yassine|amine|mehdi|nabil|rachid|zakaria|ayoub|bilal|hamza|walid|anis|ilyes|ilias|nasser|salah|mahmoud|mostafa|moustapha)\b/i.test(nmBase(latin));
        if (!arabicOrigin) a = a.replace(/ص/g, "س").replace(/ط/g, "ت").replace(/ض/g, "د").replace(/ظ/g, "ز").replace(/ح/g, "ه"); // European names: plain letters, as the Arabic press writes them
        return a;
      }
    } catch {}
  }
  return "";
}
// resolve one batch of placeholders; returns {key: arabic}. Budget keeps the worker under 50 subrequests.
let NM_BUDGET = 5; // per-invocation cap on per-name network lookups (free plan: 50 subrequests per invocation); reset in scheduled()/fetch()
async function resolveNames(names, env, budget = 6) {
  const got = {}, how = {}, miss = [];
  const nmOf = (tn) => tn.slice(1).split("@@")[0].trim(), teamOf = (tn) => (tn.slice(1).split("@@")[1] || "").trim();
  const ck = (tn) => tn[0] === "P" ? (/^(?:[A-Z][a-z]?\.\s*)+/.test(nmOf(tn)) ? "p3i:" : "p3:") + playerKey(nmOf(tn).replace(/^(?:[A-Z][a-z]?\.\s*)+/, "")) + (/^(?:[A-Z][a-z]?\.\s*)+/.test(nmOf(tn)) ? "@@" + teamKey(teamOf(tn)).k : "") : "t3:" + teamKey(nmOf(tn)).k;
  for (const tn of names) {
    const d = tn[0] === "T" ? teamLookup(nmOf(tn)) : playerLookup(nmOf(tn));
    if (d) { got[tn] = d; how[tn] = "dict"; continue; }
    const c = env ? await env.STATE.get(ck(tn)) : null;
    if (c && AR(c)) { const t = teamKey(nmOf(tn)); got[tn] = tn[0] === "T" ? c + (t.youth ? ` تحت ${t.youth} سنة` : "") + (t.women ? " للسيدات" : "") : c; how[tn] = "cache"; continue; }
    miss.push(tn);
  }
  const save = (tn, a, h) => { got[tn] = a; how[tn] = h; if (env) env.STATE.put(ck(tn), a.replace(/ (?:للسيدات|تحت \d+ سنة)$/, "")); };
  // 1) English Wikipedia (redirects) -> Arabic langlink / Wikidata label, one batched request
  const wq = miss.slice(0, 48).map((tn) => {
    const n = nmOf(tn).replace(/^(?:[A-Z][a-z]?\.\s*)+/, ""), t = teamKey(n);
    const base = tn[0] === "T" ? n.replace(/\s+(?:W|Women|U\d\d)$/i, "") : n;
    return { tn, latin: base, v: tn[0] === "T" ? [base, base + " F.C.", base + " FC"] : (/^(?:[A-Z][a-z]?\.\s*)+/.test(nmOf(tn)) ? [] : [base, base + " (footballer)", base + " (soccer)"]) };
  }).filter((x) => x.v.length);
  for (let c0 = 0; c0 < wq.length; c0 += 16) { const wqc = wq.slice(c0, c0 + 16); // 16 names x 3 variants <= 50 titles per request
    try {
      const j = await (await fetch("https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=langlinks|pageprops&lllang=ar&lllimit=max&titles=" + encodeURIComponent(wqc.flatMap((x) => x.v).join("|")), WUA)).json();
      const map = {}; [...(j.query?.normalized || []), ...(j.query?.redirects || [])].forEach((r) => (map[r.from] = r.to));
      const pages = {}; (j.query?.pages || []).forEach((pg) => (pages[pg.title] = pg));
      const fin = (t) => { let x = t, k = 0; while (map[x] && k++ < 3) x = map[x]; return pages[x]; };
      const needWd = [];
      for (const x of wqc) for (const v of x.v) {
        const pg = fin(v); const desc = pg?.pageprops?.["wikibase-shortdesc"] || "";
        const okDesc = x.tn[0] === "P" ? /football|soccer/i.test(desc) && !/club|team/i.test(desc.replace(/footballer/i, "")) : /football|soccer|club|national team/i.test(desc);
        if (!pg || !okDesc) continue;
        let ar = cleanAr((pg.langlinks || [])[0]?.title || ""); if (x.tn[0] === "T") ar = ar.replace(/^نادي\s+(?=\S)/, "");
        if (goodAr(ar, x.latin, x.tn[0])) { save(x.tn, ar, "enwiki"); break; }
        if (pg.pageprops?.wikibase_item) { needWd.push([x, pg.pageprops.wikibase_item]); break; }
      }
      if (needWd.length) {
        const L = await wdLabels(needWd.map((y) => y[1]));
        for (const [x, q] of needWd) { let a = L[q]?.ar || ""; if (x.tn[0] === "T") a = a.replace(/^نادي\s+(?=\S)/, ""); if (goodAr(a, x.latin, x.tn[0])) save(x.tn, a, "wikidata"); }
      }
    } catch {}
  }
  // 2) per name (budget): Wikidata search with context -> Arabic Wikipedia search -> Gemini; Arabic candidates must agree phonetically with the Latin name
  for (const tn of miss.filter((x) => !got[x])) {
    const kind = tn[0], raw = nmOf(tn), latin = kind === "T" ? teamLatin(raw) : raw.replace(/^(?:[A-Z][a-z]?\.\s*)+/, ""), team = teamOf(tn);
    const ini = kind === "P" ? ((raw.match(/^([A-Z])[a-z]?\.\s*/) || [])[1] || "").toLowerCase() : "";
    if (budget <= 0 || NM_BUDGET <= 0) break;
    budget--; NM_BUDGET--;
    try { // Wikidata search
      const s = await (await fetch(`https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&type=item&limit=7&search=${encodeURIComponent(latin)}`, WUA)).json();
      const re = kind === "P" ? /football(?:er)?|soccer/i : /football|soccer|national .*team/i;
      const ids = (s.search || []).filter((x) => re.test(x.description || "") && (kind !== "P" || !/club|team\b/i.test((x.description || "").replace(/footballer|national team player/ig, ""))) && (kind !== "T" || !/footballer|player|coach|manager|referee|born/i.test(x.description || ""))).map((x) => x.id).slice(0, 5);
      if (ids.length) {
        const L = await wdLabels(ids); let best = "";
        const enLab = {}; for (const x of s.search || []) enLab[x.id] = x.label || "";
        for (const q of ids) { // prefer the candidate whose description mentions the team
          let a = L[q]?.ar || ""; if (kind === "T") a = a.replace(/^نادي\s+(?=\S)/, "");
          if (ini) { const tk = teamKey(team || "").k.split(" ").filter((w) => w.length > 2); // initial form: first-name initial AND club in the description, else reject
            if (nmBase(enLab[q] || "")[0] !== ini || !tk.length || !tk.some((w) => (L[q].desc || "").toLowerCase().includes(w))) continue;
            if (a.split(/\s+/).length < 2) continue; }
          if (!goodAr(a, latin, kind) || !phonOK(latin, a, kind === "T" ? 0.4 : 0.5)) continue;
          if (team && (L[q].desc || "").toLowerCase().includes(teamKey(team).k.split(" ")[0])) { best = a; break; }
          if (!best) best = a;
        }
        if (best) { save(tn, best, "wikidata-search"); continue; }
      }
    } catch {}
    if (ini) continue; // initial form not verified above: no unverifiable guesses (arwiki/Gemini) -> surname-only transliteration below
    try { // Arabic Wikipedia full-text search for the Latin spelling (Arabic articles quote the Latin name in the lead)
      const s = await (await fetch(`https://ar.wikipedia.org/w/api.php?action=query&format=json&list=search&srlimit=5&srsearch=${encodeURIComponent('"' + latin + '"' + (kind === "P" ? " كرة القدم" : " نادي"))}`, WUA)).json();
      const cand = (s.query?.search || []).map((x) => cleanAr(x.title).replace(/^نادي\s+(?=\S)/, "")).find((a) => goodAr(a, latin, kind) && phonOK(latin, a, 0.65) && (kind !== "T" || a.split(/\s+/).length <= latin.split(/\s+/).length));
      if (cand) { save(tn, cand, "arwiki-search"); continue; }
    } catch {}
    const g = await gemName(env, latin, kind, team);
    if (g && goodAr(g, latin, kind) && !LITERAL_BAD.test(g) && phonOK(latin, g, kind === "T" ? 0.45 : 0.55)) { save(tn, g, "gemini+phonetic"); if (env) await nmReview(env, raw, kind, g, "gemini+phonetic"); continue; }
    if (g && env) await nmReview(env, raw, kind, g, "gemini-rejected");
  }
  // 3) last resort: careful phonetic transliteration (never cached, logged for review; next run retries the verified sources)
  for (const tn of names) if (!got[tn]) {
    const raw = nmOf(tn), t = teamKey(raw);
    got[tn] = translitName(tn[0] === "T" ? teamLatin(raw) : raw.replace(/^(?:[A-Z][a-z]?\.\s*)+/, "")) + (tn[0] === "T" ? (t.youth ? ` تحت ${t.youth} سنة` : "") + (t.women ? " للسيدات" : "") : "");
    how[tn] = "translit"; if (env) await nmReview(env, raw, tn[0], got[tn], "translit");
  }
  return { got, how };
}

// ===== Pre-publish guard: every caption (tagify) and every overlay text (xl/cardUrl) =====
const PSG_AR = "باريس سان جيرمان";
const GUARD_FIX = [
  [/(?:نادي[\s_]+)?(?:باريس|بارس)[\s_]+(?:سانت|ساينت|سان|سينت|سنت|سان[\s_]+ت|القديس)[\s_]*[-–]?[\s_]*(?:جيرمان|جرمان|جيرمين|جرمين|غيرماين|غيرمان|جيرماين|غرمان|قيرمان|جيرمن|جرماين|جيرمانز|ژرمان)(?:[\s_]+(?:إف|اف)[\s_]+سي)?/g, PSG_AR],
  [/(?:نادي[\s_]+)?القديس[\s_]+(?:جيرمان|جرمان|جيرمين|جرمين|غيرماين)/g, PSG_AR],
  [/باريس[\s_]+(?:إس|اس)[\s_]+جي(?![\u0600-\u06FF])/g, PSG_AR],