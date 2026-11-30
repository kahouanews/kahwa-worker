let TAGS_DIC = TAGS_SEED, TAGS_AT = 0, TAGS_SRC = "seed", TAGS_LAST = null, TAGS_LAST_BODY = "", TAGS_V2_ON = true;
function tgNorm(s) {
  s = String(s == null ? "" : s).replace(/#/g, " ").replace(TG_TASHKEEL, "").replace(/[أإآٱةىؤئ]/g, (c) => TG_MAP[c]);
  return s.replace(TG_NONWORD, "_").replace(/^_+|_+$/g, "").toLowerCase();
}
const tgIsLatin = (t) => /[A-Za-z]/.test(t || "");
const tgLatinOk = (t) => TG_LATIN_L.has(String(t || "").toLowerCase());
function tgH2(s) { let n = 0; for (const ch of String(s)) n += ch.codePointAt(0); return n % 2; }
function tgIso(ms) { return new Date(ms == null ? Date.now() : ms).toISOString().replace(/\.\d{3}Z$/, "Z"); }
function tgIndex(dic, nowMs) {
  const now = tgIso(nowMs), idx = new Map(), official = {}, names = [], hot = dic.hot || {};
  const add = (tag, cls, nms, det) => { const k = tgNorm(tag); if (!idx.has(k)) idx.set(k, [tag, cls]); for (const n of nms || []) { const kn = tgNorm(n); if (!idx.has(kn)) idx.set(kn, [tag, cls]); if (det(n)) names.push([kn, tag, cls]); } };
  for (const c of Object.values(dic.comps || {})) { add(c.tag, "comp", c.names || [], () => true); if (c.official && tgLatinOk(c.official)) official[c.tag] = c.official; }
  for (const [tag, e] of Object.entries(dic.entities || {})) {
    const typ = e.type || "club", cls = typ === "label" ? "label" : typ === "event" ? "event" : typ;
    add(tag, cls, e.names || [], (n) => { if (e.detect === false) return false; if (typ === "player" || typ === "auto") return ((hot[tag] || {}).until || "") > now; if (typ === "label") return false; return !!e.detect || tgNorm(n).split("_").length >= 2; });
  }
  for (const ev of dic.events || []) if ((ev.until || "") > now) add(ev.tag, "event", ev.names || [], () => true);
  names.sort((a, b) => b[0].length - a[0].length);
  return { idx, official, names };
}
function tgEsc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function tgDetect(body, names) {
  const nb = "_" + tgNorm(body) + "_", taken = [], hits = [];
  for (const [key, tag, cls] of names) {
    const alts = [key]; if (key.startsWith("ال")) alts.push("لل" + key.slice(2));
    for (const k of alts) for (const m of nb.matchAll(new RegExp("(?<=_)(?:[وف]?[بلك]?)" + tgEsc(k) + "(?=_)", "g"))) {
      const a = m.index, b = m.index + m[0].length;
      if (taken.some(([x, y]) => a < y && x < b)) continue;
      taken.push([a, b]); hits.push([a, tag, cls]);
    }
  }
  hits.sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0) || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0));
  const out = []; for (const [, tag, cls] of hits) if (!out.some((o) => o[0] === tag)) out.push([tag, cls]);
  return out;
}
function tgSplit(message) {
  const lines = String(message || "").replace(/\s+$/, "").split("\n"), tags = [];
  while (lines.length) { const l = lines[lines.length - 1].trim(); if (l === "") { lines.pop(); continue; } if (/^(?:#[^\s#]+\s*)+$/u.test(l)) { tags.unshift(...l.split(/\s+/)); lines.pop(); continue; } break; }
  return [lines.join("\n").replace(/\s+$/, ""), tags];
}
const TG_A = ["label", "event", "comp"], TG_C = ["club", "nat", "player", "auto"];
function tgChoose(body, tags, kind = "post", dic = TAGS_DIC || tgMinimal(), last = null, nowMs) {
  const caps = { ...TG_CAPS }; for (const [k, v] of Object.entries(dic.caps || {})) if (k in TG_CAPS) caps[k] = Math.min(v, TG_CAPS[k]);
  const cap = kind in caps ? caps[kind] : caps.post; if (cap <= 0) return [];
  const { idx, official, names } = tgIndex(dic, nowMs);
  const drop = new Set([...TG_DROP, ...(dic.drop || [])].map(tgNorm)); drop.add(tgNorm(TG_BRAND));
  let generic = (dic.generic || TG_GENERIC).filter((g) => TG_GENERIC.includes(g)); if (!generic.length) generic = [...TG_GENERIC];
  const genKeys = new Set(TG_GENERIC.map(tgNorm)), spec = [], seen = new Set();
  for (let t of tags || []) {
    t = String(t).trim().replace(/_+$/, ""); if (t.length < 2 || !t.startsWith("#")) continue;
    const k = tgNorm(t); if (!k || drop.has(k) || genKeys.has(k) || TG_BANNED.test(t) || tgIsLatin(t)) continue;
    const [tag, cls] = idx.get(k) || [t, "other"]; if (seen.has(tgNorm(tag))) continue;
    seen.add(tgNorm(tag)); spec.push([tag, cls]);
  }
  if (spec.length < 2) for (const [tag, cls] of tgDetect(body, names)) if (!seen.has(tgNorm(tag))) { seen.add(tgNorm(tag)); spec.push([tag, cls]); }
  const compKeys = [...new Set([...idx.entries()].filter(([, v]) => v[1] === "comp").map(([k]) => k))].sort((a, b) => b.length - a.length);
  for (let i = spec.length - 1; i >= 0; i--) { // an event that embeds a competition brings that competition
    const [tag, cls] = spec[i]; if (cls !== "event") continue;
    const ne = "_" + tgNorm(tag) + "_", k = compKeys.find((k) => ne.includes("_" + k + "_") && k !== tgNorm(tag));
    if (k && !seen.has(tgNorm(idx.get(k)[0]))) { seen.add(tgNorm(idx.get(k)[0])); spec.splice(i + 1, 0, [idx.get(k)[0], "comp"]); }
  }
  const A = spec.filter((x) => TG_A.includes(x[1])), C = spec.filter((x) => TG_C.includes(x[1])), O = spec.filter((x) => !TG_A.includes(x[1]) && !TG_C.includes(x[1]));
  const firstComp = (A.find((x) => x[1] === "comp") || [])[0];
  const B = firstComp && kind === "post" ? official[firstComp] : null, Bx = B ? [[B, "official"]] : [];
  const lab2 = A.length && A[0][1] === "label" ? A.slice(1, 2) : [], room = cap - 1;
  const prio = [...A.slice(0, 1), ...Bx, ...lab2, ...C.slice(0, 1), ...A.slice(1).filter((x) => !lab2.includes(x)), ...C.slice(1), ...O];
  const pick = prio.slice(0, room);
  const fc = A.findIndex((x) => x[1] === "comp"), seq = fc >= 0 ? [...A.slice(0, fc + 1), ...Bx, ...A.slice(fc + 1)] : A;
  let out = [...seq, ...C, ...O].filter((x) => pick.includes(x)).map((x) => x[0]);
  const nspec = out.filter((t) => t !== B).length;
  if (nspec < 2 && out.length < room) out.push(generic[tgH2(body) % generic.length]);
  if (last && JSON.stringify(out) === JSON.stringify(last.filter((t) => t !== TG_BRAND))) {
    if (B && out.includes(B)) out = out.filter((t) => t !== B);
    else if (generic.some((g) => out.includes(g))) { const g = generic.find((x) => out.includes(x)); out[out.indexOf(g)] = generic[(generic.indexOf(g) + 1) % generic.length]; }
    else if (out.length > 1) out.pop();
    else if (out.length < room) out.push(generic[tgH2(body) % generic.length]);
    else out = [generic[tgH2(body) % generic.length]];
  }
  return [...out, TG_BRAND];
}
function tgRetag(message, kind = "post", extra = [], dic, last = null, nowMs) {
  if (!message) return message;
  const [body, tags] = tgSplit(message);
  if (kind === "story") return body ? body.replace(/#[^\s#]+/g, "").trim() : body;
  const out = tgChoose(body, [...tags, ...extra], kind, dic || TAGS_DIC || tgMinimal(), last, nowMs);
  return body ? `${body}\n\n${out.join(" ")}` : out.join(" ");
}
function tgMinimal() { return { schema: TG_SCHEMA, version: 0, caps: { ...TG_CAPS }, generic: [...TG_GENERIC], drop: [...TG_DROP], comps: {}, entities: {}, events: [], hot: {} }; }
function tgTagOk(t) {
  if (typeof t !== "string" || !t.startsWith("#") || t.length < 3 || t.length > 45 || /\s/.test(t)) return false;
  if (tgIsLatin(t)) return tgLatinOk(t);
  if (!/[\u0600-\u06FF]/.test(t) || /[^\u0621-\u064A\u0660-\u0669\u0670_0-9#]/.test(t)) return false;
  return !TG_BANNED.test(t);
}
function tgAllTags(d) { return [...Object.values(d.comps || {}).map((c) => c.tag), ...Object.keys(d.entities || {}), ...(d.events || []).map((e) => e.tag)]; }
function tagsValidate(d, prev, nowMs, maxChanges = 25) {
  const e = [];
  if (!d || typeof d !== "object" || d.schema !== TG_SCHEMA) return ["schema"];
  if (JSON.stringify(d).length > 120000) e.push("too big");
  for (const [k, v] of Object.entries(d.caps || {})) if (!(k in TG_CAPS) || !Number.isInteger(v) || v > TG_CAPS[k] || v < 0) e.push("caps " + k);
  for (const g of d.generic || []) if (!TG_GENERIC.includes(g)) e.push("generic " + g);
  const nameOk = (n) => typeof n === "string" && /[\u0600-\u06FF]/.test(n) && !/[A-Za-z]/.test(n) && !TG_BANNED.test(n);
  for (const [cid, c] of Object.entries(d.comps || {})) { if (c.official && !tgLatinOk(c.official)) e.push("official " + c.official); for (const n of c.names || []) if (!nameOk(n)) e.push(`name ${cid}`); }
  for (const [t, x] of Object.entries(d.entities || {})) { if (!["club", "nat", "player", "auto", "event", "label"].includes(x.type)) e.push("type " + t); for (const n of x.names || []) if (!nameOk(n)) e.push("name " + t); }
  const lim = tgIso((nowMs || Date.now()) + 8 * 86400e3);
  for (const ev of d.events || []) { if (typeof ev.until !== "string" || ev.until > lim) e.push("event until " + ev.tag); if (!TG_EVENT_WORDS.some((w) => tgNorm(ev.tag || "").includes(tgNorm(w)))) e.push("event word " + ev.tag); }
  const all = tgAllTags(d);
  for (const t of all) if (!tgTagOk(t) || tgIsLatin(t)) e.push("bad tag " + t);
  const keys = all.filter((t) => typeof t === "string").map(tgNorm), dup = keys.filter((k, i) => keys.indexOf(k) !== i);
  if (dup.length) e.push("two spellings " + dup.slice(0, 5).join(","));
  if (prev && prev.schema === TG_SCHEMA) {
    const a = new Map(tgAllTags(prev).map((t) => [tgNorm(t), t])), b = new Map(all.map((t) => [tgNorm(t), t]));
    let ch = 0; for (const k of new Set([...a.keys(), ...b.keys()])) if (a.get(k) !== b.get(k)) ch++;
    if (ch > maxChanges) e.push(`too many changes ${ch}`);
    if (b.size < 0.8 * a.size) e.push("dictionary shrank > 20%");
  }
  return e;
}
function tagsSelftest(dic) {
  const errs = [], S = [["⚽ هدف لريال مدريد!\n\n#دوري_ابطال_اوروبا #ريال_مدريد #UCL #football #sport #رياضة", "post"], ["قرعة دوري أبطال إفريقيا\n\n#دوري_أبطال_أفريقيا #قرعة", "post"],
    ["نتائج الليلة\n\n#كرة_القدم #football #رياضة #sport #نتائج_الليلة #مع_قهوة_سبور", "reel"], ["ستوري\n#قرعة #مع_قهوة_سبور", "story"], ["نص بلا وسوم", "post"]];
  let last = null;