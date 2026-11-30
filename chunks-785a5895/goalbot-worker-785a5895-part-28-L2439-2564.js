// (bufferPost's pub: claim + the ev: claim on the same caption via evKey("ko", ...)).
// State: one key per match-day in the DO/KV STATE store, ko:<YYYYMMDD>:<espnId> =
// "pre" | "in" | "post" | "dead" (TTL 2 days). The flip fires only from a stored
// "pre": a match first seen already "in" never fires (no proof it just started), a
// "post"/"dead" match never fires again, and postponed/cancelled/abandoned/suspended
// matches are parked as "dead" (a reschedule gets a new date key, so it can still
// fire on its real day). A merely DELAYED match stays "pre" and fires when it
// actually starts. Kill-switch: KO_DETECT=false disables the detector; no new toml
// var is needed (absent = on). Subrequest budget: one scoreboard fetch per league
// per minute worst case, usually zero — the kosb: cache TTL is 60 s, and it uses its
// OWN key on purpose (espnEvents' sb: cache lives 1 h and would hide the flip).
// The detector runs on the per-minute path only (not the :00/:05 5-min slots), so a
// flip is seen at most ~2 min late — inside the 30-min MAX_AGE freshness window.
// It polls yesterday + today (UTC) so the 00:00-00:59 Algiers hour (23:00-23:59 UTC
// the day before) is covered too.
const KO_STATE_TTL = 2 * 86400;
const KO_DEAD_RE = /postpon|cancel|abandon|suspend/i;
const koKey = (e) => `ko:${ymd(new Date(e.date))}:${e.id}`;
async function koFetchDay(env, lg, day) { // today's scoreboard for one league, 60 s cache under its OWN kosb: key; never throws
  const key = `kosb:${lg}:${day}`;
  try { const c = await env.STATE.get(key, "json"); if (c) return c; } catch {}
  let ev = [];
  try {
    const j = await (await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?dates=${day}`, EH)).json();
    const lgName = j.leagues?.[0]?.name || "";
    ev = (j.events || []).map((e) => { const cs = e.competitions?.[0]?.competitors || []; const h = cs.find((x) => x.homeAway === "home"), a = cs.find((x) => x.homeAway === "away");
      return { id: e.id, date: e.date, st: e.status?.type?.state, stName: e.status?.type?.name || "", stDetail: e.status?.type?.detail || "", home: h?.team?.displayName, away: a?.team?.displayName, lgName }; });
    try { await env.STATE.put(key, JSON.stringify(ev), { expirationTtl: 60 }); } catch {}
  } catch {}
  return ev;
}
// Pure transition decision (harness-testable): prev = stored state or null.
function koDecide(prev, ev, now = Date.now()) {
  if (!ev || !ev.home || !ev.away) return { fire: false, next: prev, why: "no_teams" };
  if (prev === "post" || prev === "dead") return { fire: false, next: prev, why: "terminal" }; // terminal states never leave
  const dead = KO_DEAD_RE.test(`${ev.stName || ""} ${ev.stDetail || ""}`);
  if (ev.st === "post" || dead) return { fire: false, next: dead ? "dead" : "post", why: dead ? "dead" : "post" };
  if (ev.st === "pre") return { fire: false, next: "pre", why: "pre" };
  if (ev.st !== "in") return { fire: false, next: prev, why: "unknown_state" };
  if (prev !== "pre") return { fire: false, next: "in", why: prev ? "already_in" : "first_seen_in" };
  return { fire: true, next: "in", why: "flip" };
}
// Same gate OUTCOMES as toArabic, for a structured ESPN match (no feed text):
// banned -> 2nd division (categorical, whatever the teams) -> CONCACAF with no big
// team -> small match (no big team, no Arab NT). Returns "" (pass) or the reason.
// (toArabic's separate cup-small check is subsumed by "small": a small cup tie is
// a small match, and a big/Arab cup tie passes here exactly as it posts there.)
function koGatePass(ev, leagueName) {
  const home = ev.home || "", away = ev.away || "", lg = leagueName || ev.lgName || "";
  if (isBanned(`${home} ${away} ${lg}`)) return "banned";
  if (DIV2_RE.test(lg)) return "div2";
  const big = bigTeam(home) || bigTeam(away);
  if (CONCACAF_RE.test(lg) && !big) return "concacaf";
  const arab = CX_ARAB_NT.test(home) || CX_ARAB_NT.test(away);
  if (!big && !arab) return "small";
  return "";
}
// Kickoff caption in toArabic's exact KO style (same line, same tags); the caller
// resolves + tagifies it exactly like run__0 does.
function koCaption(ev, lgAr) {
  const ht = (x) => `#[[${x}]]`;
  const lg = lgAr || "";
  const tag = `${lg ? `\n\n🏆 ${lg}` : ""}\n\n${[ht(tr(ev.home)), ht(tr(ev.away)), ...(lg ? [ht(lg)] : []), "#كرة_القدم", "#كورة", "#Football", "#Kahwa_sports"].join(" ")}`;
  return `🔔 انطلاق المباراة: ${flagOf(ev.home)}${tr(ev.home)} ضد ${flagOf(ev.away)}${tr(ev.away)}${tag}`;
}
async function koPublish(env, ar, image, top, ev) { // run__0's publish tail for a ko event: chain, then Make (AP overflow when the Make month is spent); returns {via} — guard_block / dup_block / quota_skip / make_cap mean nothing went out
  const okb = await bufferPost(env, ar, image);
  if (okb === true) { if (top) { try { await postStory(env, { kind: "ko", big: true }, ar.split("\n")[0], image); } catch {} } return { via: "chain:" + (LAST_VIA || "?") }; }
  if (okb) return { via: String(okb) }; // guard_block / dup_block / quota_skip: nothing went out, no Make fallback
  const mon = "count:" + new Date().toISOString().slice(0, 7);
  const n = parseInt((await env.STATE.get(mon)) || "0");
  const apk = "apcount:" + new Date().toISOString().slice(0, 7);
  const useAP = env.AP_WEBHOOK && ((await env.STATE.get("aptest")) || (env.AP_OVERFLOW === "true" && n >= parseInt(env.MONTHLY_CAP || "480") && parseInt((await env.STATE.get(apk)) || "0") < 900));
  if (useAP) {
    await env.STATE.delete("aptest");
    await env.STATE.put(apk, String(parseInt((await env.STATE.get(apk)) || "0") + 1), { expirationTtl: 3456000 });
    await env.STATE.put("aplast", JSON.stringify({ t: new Date().toISOString(), message: ar.slice(0, 120) }), { expirationTtl: 604800 });
    await fetch(env.AP_WEBHOOK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: ar, image }) });
    return { via: "activepieces" };
  }
  if (n >= parseInt(env.MONTHLY_CAP || "480")) return { via: "make_cap" }; // Make free = 1000 ops/month, 2 ops per post
  await env.STATE.put(mon, String(n + 1), { expirationTtl: 3456000 });
  await fetch(env.MAKE_WEBHOOK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: ar, image, source: "espn:" + ev.id }) });
  if (top) { try { await postStory(env, { kind: "ko", big: true }, ar.split("\n")[0], image); } catch {} }
  return { via: "make" };
}
async function kickoffTick(env, dry = false) { // poll today's popular matches, fire ONE kickoff post per match on the pre -> in flip; returns [{lg, id, home, away, ko, prev, state, why, ...}]
  const out = [];
  if (env.KO_DETECT === "false") return out;
  const now = Date.now();
  const days = [ymd(new Date(now - 86400000)), ymd(new Date(now))];
  const seen = new Set();
  for (const L of ESPN_LG.filter((x) => !x.src)) {
    let evs = [];
    for (const d of days) evs.push(...(await koFetchDay(env, L.k, d)));
    for (const e of evs) {
      const key = koKey(e); if (seen.has(key)) continue; seen.add(key);
      let prev = null; try { prev = await env.STATE.get(key); } catch {}
      const d = koDecide(prev, e, now);
      if (!dry && d.next !== prev) { try { await env.STATE.put(key, d.next, { expirationTtl: KO_STATE_TTL }); } catch {} } // claim the new state first: exactly-once across ticks (a capped/refused KO is dropped, like a late feed event — never queued)
      const base = { lg: L.k, id: e.id, home: e.home, away: e.away, ko: e.date, prev: prev || null, state: e.st, why: d.why };
      if (!d.fire) { out.push({ ...base, skip: d.why }); continue; }
      const koMs = Date.parse(e.date); // the flip: pre -> in. Freshness first (MAX_AGE, like run__0's feed events).
      if (Number.isNaN(koMs) || now - koMs > MAX_AGE_MS) { out.push({ ...base, skip: "stale" }); continue; }
      if (koMs - now > 5 * 60000) { out.push({ ...base, skip: "future" }); continue; }
      const gate = koGatePass(e, e.lgName);
      if (gate) { out.push({ ...base, skip: gate }); continue; }
      if (!dry && (env.ENABLED !== "true" || !env.MAKE_WEBHOOK)) { out.push({ ...base, skip: "disabled" }); continue; } // state already claimed "in": no stale KO when publishing is re-enabled
      const top = isTopMatch(e.home, e.away), arab = CX_ARAB_NT.test(e.home) || CX_ARAB_NT.test(e.away);
      CAP_TIER = top ? "B" : "C"; // TOP kickoff = tier B, like run__0 (FB_CAP-2); others tier C (DAILY_CAP)
      if (!dry && !(await dayCap(env, top))) { CAP_TIER = ""; out.push({ ...base, skip: "cap" }); continue; }
      CAP_TIER = "";
      let ar = koCaption(e, L.ar);
      try { ar = tagify(await resolve(ar, env)); } catch { await capUndo(env); out.push({ ...base, skip: "resolve_fail" }); continue; }
      if (isBanned(ar)) { await capUndo(env); out.push({ ...base, skip: "banned" }); continue; }
      let image = `${env.SELF_URL || "https://kahwa-goalbot.monobb558.workers.dev"}/img/ko.jpg`;
      const card = { home: tr(e.home), away: tr(e.away), hs: "0", as: "0", sub: L.ar, lg: L.ar, dt: koDtLine(), homeEn: e.home, awayEn: e.away, lgEn: e.lgName || L.k, caf: CAF_NAME_KEY[String(e.lgName || "").trim()] || false };
      try {
        for (const k of ["home", "away", "sub"]) if (card[k]) card[k] = (await resolve(card[k], env)).replace(/^#/, "");
        if (!dry || env.CREST_DRY === "true") await cardCrests(env, card, "espn");
        image = cardUrl("ko", card);
        if (card.hcr && !dry) image = await warmCard(image, () => { delete card.hcr; delete card.acr; delete card.stats; return cardUrl("ko", card); });
      } catch {} // card build failure keeps the /img/ko.jpg fallback
      if (dry) { out.push({ ...base, dry: true, message: ar, image }); continue; }
      const prevCrit = CLAIM_CRIT; CLAIM_CRIT = !!top; // KV guard v2: TOP events still go out if every dedupe store is down
      let claimed = false;