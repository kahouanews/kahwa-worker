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
    } catch { ev = null; }
    if (ev && ev.length) { const ck = await fmKoCheck(env, lg, dates, ev); ev = ck.evs; } // ESPN fallback still FotMob-verified (same guard, reversed direction)
    if (ev && ev.length && !fb) { const tk = await tsdbKoCheck(env, ev); ev = tk.evs; } // FotMob DEAD (null = unreachable): ESPN is the sole source — verify KO vs TheSportsDB (§5, free key 123, fail-closed)
  }
  if (!ev) return [];
  await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: ttl });
  return ev;
}
// Resolve an ESPN event id for a FotMob event (lineup leg needs the ESPN summary for rosters).
// Fetches the ESPN scoreboard once per (league, day, teams) and caches the id 6h (KV espnid:).
// Returns "" when ESPN is unreachable or the match is not in its scoreboard (fail-closed: the lineup is skipped, retried next tick).
async function espnIdFor(env, lg, day, home, away) {
  const hk = teamKey(home || "").k, ak = teamKey(away || "").k; if (!hk || !ak) return "";
  const key = "espnid:" + lg + ":" + day + ":" + hk + "|" + ak;
  try { const c = await env.STATE.get(key); if (c) return c === "miss" ? "" : c; } catch {}
  let id = "";
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${day}`, EH)).json();
    for (const e of (j.events || [])) {
      const cs = e.competitions?.[0]?.competitors || [];
      const h = cs.find((x) => x.homeAway === "home")?.team?.displayName || "", a = cs.find((x) => x.homeAway === "away")?.team?.displayName || "";
      if ((teamKey(h).k === hk && teamKey(a).k === ak) || (teamKey(h).k === ak && teamKey(a).k === hk)) { id = String(e.id); break; }
    }
  } catch {}
  try { await env.STATE.put(key, id || "miss", { expirationTtl: 21600 }); } catch {}
  return id;
}

// ===== ESPN direct kickoff detector (owner promise ~2026-11-14 20:13 CET; built 2026-11-15) =====
// The Bluesky feed posts KICKOFF only when a goalbot actor happens to post it; a
// missed/slow actor means a match starts with no kickoff post at all. This detector
// polls the ESPN scoreboard for today's popular matches on the per-minute cron tick
// and fires ONE kickoff post per match on the pre -> in flip of
// events[].status.type.state ("pre" | "in" | "post" — the same field espnEvents and
// lineupRun already read; status.type.name carries the finer phase, e.g.
// STATUS_POSTPONED). It does NOT replace the feed path: a feed KICKOFF that arrives
// first still posts through run__0, and the two paths dedupe against each other