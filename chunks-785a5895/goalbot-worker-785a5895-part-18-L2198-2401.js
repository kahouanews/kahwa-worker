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
  for (const [m, kind] of S) {
    const out = tgRetag(m, kind, [], dic, last), tl = tgSplit(out)[1];
    if (kind === "story") { if (out.includes("#")) errs.push("story has tags"); continue; }
    if (!tl.length || tl[tl.length - 1] !== TG_BRAND) errs.push("brand not last");
    if (tl.length > TG_CAPS[kind]) errs.push("too many tags " + kind);
    if (tl.some((t) => ["رياضه", "sport"].includes(tgNorm(t)))) errs.push("retired tag");
    if (tl.some((t) => tgIsLatin(t) && !tgLatinOk(t))) errs.push("latin");
    if (new Set(tl.map(tgNorm)).size !== tl.length) errs.push("duplicate spelling");
    if (last && JSON.stringify(tl) === JSON.stringify(last)) errs.push("identical consecutive");
    last = tl;
  }
  return errs;
}
async function tagsLoad(env, force = false) { // runtime dictionary (KV tags:dict) -> TAGS_DIC; never throws
  TAGS_V2_ON = !(env && env.TAGS_V2 === "false");
  if (!force && Date.now() - TAGS_AT < 600e3) return TAGS_DIC;
  TAGS_AT = Date.now();
  try {
    const raw = env && env.STATE ? await env.STATE.get("tags:dict") : null;
    if (raw) { const d = JSON.parse(raw); if (!tagsValidate(d).length && !tagsSelftest(d).length) { TAGS_DIC = d; TAGS_SRC = "kv"; return d; } }
  } catch {}
  TAGS_DIC = TAGS_SEED; TAGS_SRC = "seed"; return TAGS_DIC;
}
async function tagsRoute(req, env) { // GET /tags (public read-only) | ?selftest=1 | ?lkg=1 | ?log=1 ; POST /tags {dict} | ?op=rollback (x-kahwa-key = TAGS_KEY)
  const u = new URL(req.url), q = u.searchParams;
  if (req.method === "GET") {
    await tagsLoad(env, true);
    if (q.get("log") === "1") return Response.json({ ok: true, log: JSON.parse((await env.STATE.get("tags:log")) || "[]") });
    if (q.get("lkg") === "1") return Response.json({ ok: true, dict: JSON.parse((await env.STATE.get("tags:lkg")) || "null") });
    const out = { ok: true, src: TAGS_SRC, version: (TAGS_DIC || {}).version, dict: TAGS_DIC };
    if (q.get("selftest") === "1") { const e = [...tagsValidate(TAGS_DIC), ...tagsSelftest(TAGS_DIC)]; out.ok = !e.length; out.errs = e; }
    return Response.json(out, { headers: { "cache-control": "max-age=300" } });
  }
  if (!env.TAGS_KEY || req.headers.get("x-kahwa-key") !== env.TAGS_KEY.trim()) return new Response("no", { status: 403 });
  const log = async (o) => { try { const L = JSON.parse((await env.STATE.get("tags:log")) || "[]"); L.unshift({ t: tgIso(), ...o }); await env.STATE.put("tags:log", JSON.stringify(L.slice(0, 40))); } catch {} };
  if (q.get("op") === "rollback") {
    const lkg = await env.STATE.get("tags:lkg");
    if (lkg) { await env.STATE.put("tags:dict", lkg); } else { await env.STATE.delete("tags:dict"); }
    TAGS_AT = 0; await log({ op: "rollback", to: lkg ? (JSON.parse(lkg).version || "?") : "seed" });
    return Response.json({ ok: true, rolled_back: true });
  }
  const b = await req.json().catch(() => ({})), d = b.dict;
  const curRaw = await env.STATE.get("tags:dict"), cur = curRaw ? JSON.parse(curRaw) : TAGS_SEED;
  const errs = [...tagsValidate(d, cur), ...tagsSelftest(d)];
  if (errs.length) { await log({ op: "rejected", v: d && d.version, errs: errs.slice(0, 8) }); return Response.json({ ok: false, errs }, { status: 422 }); }
  if (curRaw) await env.STATE.put("tags:lkg", curRaw);
  await env.STATE.put("tags:dict", JSON.stringify(d)); TAGS_DIC = d; TAGS_SRC = "kv"; TAGS_AT = Date.now();
  await log({ op: "published", v: d.version, by: d.source || "" });
  return Response.json({ ok: true, version: d.version });
}
const tagsState = () => ({ src: TAGS_SRC, version: (TAGS_DIC || {}).version, last: TAGS_LAST, on: TAGS_V2_ON });
const tagsReset = () => { TAGS_DIC = TAGS_SEED; TAGS_AT = 0; TAGS_SRC = "seed"; TAGS_LAST = null; TAGS_LAST_BODY = ""; TAGS_V2_ON = true; };
const tagsSet = (d) => { TAGS_DIC = d; TAGS_AT = Date.now(); };
// ===== /HASHTAG METHOD v2 =====
function tagify(msg, extra = [], kind = "post") {
  if (!msg) return msg;
  msg = String(msg).replace(/[\u{1F4C5}\u{1F4C6}\u{1F5D3}]\uFE0F?[ \t]?/gu, "");
  msg = String(msg).replace(/#\[\[(.+?)\]\]/g, (_, x) => "#" + x.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_|_$/g, ""));
  const lines = msg.replace(/\s+$/, "").split("\n");
  const tags = [];
  while (lines.length) {
    const l = lines[lines.length - 1].trim();
    if (l === "") { lines.pop(); continue; }
    if (/^(?:#[^\s#]+\s*)+$/u.test(l)) { tags.unshift(...l.split(/\s+/)); lines.pop(); continue; }
    break;
  }
  let body = lines.join("\n").replace(/[ \t]*#Kahwa_?sports\b/gi, "").replace(/\s+$/, "");
  if (REACH_ON) body = reachClean(body); // reach audit 2026-10-28
  if (TAGS_V2_ON) { // hashtag method v2 (2026-10-28)
    if (kind === "story") return guardText(body.replace(/#[^\s#]+/g, "").trim()).text;
    const again = TAGS_LAST && body === TAGS_LAST_BODY; // same caption again (re-tagify / retry / duplicate): same set, so dedupe still matches
    const out = tgChoose(body, [...tags, ...extra], kind, TAGS_DIC || tgMinimal(), again ? null : TAGS_LAST);
    TAGS_LAST = out; TAGS_LAST_BODY = body;
    return guardText(`${body}\n\n${out.join(" ")}`).text;
  }
  const topic = [];
  for (const t of [...tags, ...extra]) {
    const k = t.replace(/[_\s]+$/, "");
    if (!k || k === "#" || GENERIC_TAGS.has(k.toLowerCase()) || topic.includes(k)) continue;
    if (topic.length < 3) topic.push(k);
  }
  return guardText(`${body}\n\n${[...STD_TAGS, ...topic, BRAND_TAG].join(" ")}`).text;
}
const EH = { headers: { "user-agent": "Mozilla/5.0" } };

async function tsdbEvents(env, dates, ttl = 3600) { // Algerian Ligue 1 via TheSportsDB free key (league 4753); dates "YYYYMMDD" or "A-B"
  const [a, b] = dates.split("-"), out = [];
  const d0 = Date.UTC(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6, 8)), d1 = b ? Date.UTC(+b.slice(0, 4), +b.slice(4, 6) - 1, +b.slice(6, 8)) : d0;
  for (let t = d0; t <= d1 && out.length < 40; t += 86400000) {
    const ds = new Date(t).toISOString().slice(0, 10), key = "tsdb:" + ds;
    let ev = await env.STATE.get(key, "json");
    if (!ev) {
      try {
        const j = await (await fetch(`https://www.thesportsdb.com/api/v1/json/123/eventsday.php?d=${ds}&l=4753`, EH)).json();
        ev = (j.events || []).map((e) => ({ id: "t" + e.idEvent, date: `${e.dateEvent}T${(e.strTime || "00:00:00").slice(0, 8)}Z`, st: e.intHomeScore != null && e.intHomeScore !== "" ? "post" : "pre", home: e.strHomeTeam, away: e.strAwayTeam, pop: 1 }));
        await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: ttl });
      } catch { ev = []; }
    }
    out.push(...ev);
  }
  return out;
}
async function espnEvents(env, lg, dates, ttl = 3600) {
  if (lg === "alg") return tsdbEvents(env, dates, ttl);
  const key = `sb:${lg}:${dates}`;
  const c = await env.STATE.get(key, "json"); if (c) return c;
  let ev = null;
  const fb = await fotmobEvents(env, lg, dates); if (fb) ev = fb; // owner 2026-11-16: FotMob FIRST (proven accurate vs CAF; ESPN wrong 1h on Eritrea) — ESPN is the fallback now
  if (!ev || !ev.length) {
    try {
      const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${dates}`, EH)).json();
      ev = (j.events || []).map((e) => { const cs = e.competitions?.[0]?.competitors || []; const h = cs.find((x) => x.homeAway === "home"), a = cs.find((x) => x.homeAway === "away");
        return { id: e.id, date: e.date, st: e.status?.type?.state, home: h?.team?.displayName, away: a?.team?.displayName }; });