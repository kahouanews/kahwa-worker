    const updated = fifaIsoDate(rk.lastUpdateDate);
    if (!updated) return null;
    const next = rk.nextUpdateDate ? fifaIsoDate(rk.nextUpdateDate) : null;
    let sid = null;
    outer: for (const y of (rk.dates || [])) for (const d of (y.dates || [])) if (d.iso === rk.lastUpdateDate) { sid = d.id; break outer; }
    if (!sid) return null;
    const r = await fetch(`${FIFA_RANK_SCHED_API}?rankingScheduleId=${sid}&language=all`);
    if (!r.ok) return null;
    const j = await r.json();
    const rows = (j?.Results || []).map((x) => {
      const names = Array.isArray(x.TeamName) ? x.TeamName : [];
      const en = names.find((n) => n.Locale === "en-GB")?.Description || names[0]?.Description || "";
      return { team: en, rank: +x.Rank, move: +x.RankingMovement, pts: +x.TotalPoints };
    }).filter((x) => x.team && x.rank > 0).sort((a, b) => a.rank - b.rank);
    if (rows.length < 20) return null;
    return { updated, next, rows, alg: rows.find((x) => x.team === "Algeria") || null, via: "fifa" };
  } catch { return null; }
}
async function fifaRankingFetchWiki(env) { // -> {updated, next, rows:[{team,rank,move,pts}], alg} | {err} (fallback leg)
  try {
    const r = await fetch(FIFA_RANK_WIKI_API, WUA);
    if (!r.ok) return { err: "wiki http " + r.status };
    const j = await r.json();
    const content = j?.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content;
    if (!content) return { err: "wiki no content" };
    const up = content.match(/data\.updated\s*=\s*\{\s*day\s*=\s*(\d+),\s*month\s*=\s*'([^']+)',\s*year\s*=\s*(\d+)\s*\}/);
    const nx = content.match(/data\.next\s*=\s*\{\s*day\s*=\s*(\d+),\s*month\s*=\s*'([^']+)',\s*year\s*=\s*(\d+)\s*\}/);
    if (!up) return { err: "wiki no updated date" };
    const rows = [...content.matchAll(/\{\s*"([^"]+)",\s*(-?\d+),\s*(-?\d+),\s*([\d.]+)/g)].map((m) => ({ team: m[1], rank: +m[2], move: +m[3], pts: +m[4] }));
    if (rows.length < 20) return { err: "wiki only " + rows.length + " rows" };
    return { updated: fifaDateStr({ day: +up[1], month: up[2], year: +up[3] }), next: nx ? fifaDateStr({ day: +nx[1], month: nx[2], year: +nx[3] }) : null, rows, alg: rows.find((x) => x.team === "Algeria") || null };
  } catch (e) { return { err: "wiki fetch " + String(e).slice(0, 80) }; }
}
async function fifaRankingFetch(env) { // -> {updated, next, rows, alg, via:"fifa"|"wiki"} | {err}; FIFA first, Wikipedia fallback
  const f = await fifaRankingFetchFifa(env);
  if (f) return f;
  const w = await fifaRankingFetchWiki(env);
  if (w.err) return w;
  return { ...w, via: "wiki" };
}
function fifaRowAr(r) { // one Top-20 row for the card: "5. المغرب  1807.37 (+2)" (USA short: "أمريكا")
  const name = r.team === "USA" ? "أمريكا" : tr(r.team);
  const mv = r.move > 0 ? ` (+${r.move})` : r.move < 0 ? ` (${r.move})` : "";
  return `${r.rank}. ${name}  ${r.pts.toFixed(2)}${mv}`;
}
function rankingCardUrl(rows, updated) { // COMBINED card (owner 2026-11-15, v3 sample bein-inspired-ranking-combined-v3.jpg): ONE portrait 1080x1350 base
  // kahwa_br/kahwa_ranking_combined3 — world Top 10 (2 cols x 5) + Arab Top 10 (2 cols x 5). (v1 base kahwa_ranking_combined is ORPHANED: it baked the
  // date "7 أكتوبر 2026", wrong for the 18 Nov release. combined3 has NO baked date — the date is the dynamic layer below.) BASE CONTRACT:
  // the base carries everything STATIC baked in — hero photo band (full Spain team, world #1) + KAHWA SPORTS badge + gold "تصنيف الفيفا" title,
  // both gold-outline panels, the gold "المنتخبات العربية" header and the footer, plus the 20 EMPTY white pills + gold rank chips (no text
  // — combined3, baked 2026-11-15; v1/v2 bases are ORPHANED). This function draws ONLY the dynamic layers: the date line + per pill (flag
  // image, rank number on the chip, "name points (move)"). Pill geometry (v3, exact): world y0=425, arab y0=905, step=78, half-height 30;
  // flag centre rel +125 (84x56), main text centred rel -82. FLAG ASSETS live on Cloudinary at kahwa_br/kahwa_flags/<iso> (the unsigned preset
  // forces the kahwa_br folder; referenced in layers as l_kahwa_br:kahwa_flags:<iso> — plain l_kahwa_flags:<iso> 400s "Resource not found").
  // HARD RULE: Algeria identical to every other Arab team — no highlight, no special colour, anywhere.
  const L = [];
  xl(L, "التصنيف الرسمي - " + updated.ar, 30, "FFFFFF", "north", 0, 283); // dynamic date (v3 date_y=300 centre; y=283 renders centred at 300 — verified by measurement on the live render)
  const pill = (r, col, yc) => {
    const iso = NAT_ISO[teamKey(r.team).k];
    if (iso) L.push(`l_kahwa_br:kahwa_flags:${iso},w_84,h_56,c_fit/fl_layer_apply,g_north,x_${col + 125},y_${yc - 28}`); // flags live at public_id kahwa_br/kahwa_flags/<iso> (unsigned preset forces the kahwa_br folder; each / becomes : in a layer) — missing ISO -> skip flag, never break the URL
    L.push(`l_text:CairoBold.ttf_30:${r.rank}/fl_layer_apply,g_north,x_${col + 201},y_${yc - 16}`); // rank on the baked gold chip (no co_rgb: Cloudinary default black; sample navy 10,14,46 is ~black on white — omitting the 14 chars x 40 layers keeps the URL under 5.6K)
    const nm = r.team === "USA" ? "أمريكا" : tr(r.team);
    const mv = r.move > 0 ? ` (+${r.move})` : r.move < 0 ? ` (${r.move})` : " –"; // ASCII move: CairoBold has NO ▲▼ glyphs (verified: tofu boxes) — proven (+2)/(-1) style
    const main = `${nm} ${r.pts.toFixed(2)}${mv}`;
    const size = Math.max(22, Math.min(28, Math.floor(280 / (0.55 * Math.max(1, [...main].length))))); // fit the 306px slot (csz floors at 28, too big here)
    L.push(`l_text:CairoBold.ttf_${size}:${cenc(guardText(main, true).text)}/fl_layer_apply,g_north,x_${col - 82},y_${yc - Math.floor(size / 2) - 1}`); // no co_rgb (default black, see rank layer)
  };
  rows.slice(0, 10).forEach((r, i) => pill(r, i < 5 ? 270 : -270, 425 + (i % 5) * 78)); // world Top 10
  rows.filter((r) => FIFA_ARAB_TEAMS.includes(r.team)).sort((a, b) => a.rank - b.rank).slice(0, 10)
    .forEach((r, i) => pill(r, i < 5 ? 270 : -270, 905 + (i % 5) * 78)); // Arab Top 10, same pill style
  return `https://res.cloudinary.com/rilfrzt6/image/upload/${L.join("/")}/q_87/kahwa_br/kahwa_ranking_combined3.jpg`;
}
function rankingCaption(d) { // dynamic caption from the parsed data (works for any release; no HH:MM time, so threeClockOk passes)
  const top20 = d.rows.slice(0, 20);
  const top1 = top20[0];
  const climber = [...top20].filter((r) => r.move > 0).sort((a, b) => b.move - a.move)[0] || null;
  const faller = [...top20].filter((r) => r.move < 0).sort((a, b) => a.move - b.move)[0] || null;
  const arab = top20.find((r) => FIFA_ARAB_TEAMS.includes(r.team)) || null;
  const seen = new Set();
  const lines = [`⚽ التصنيف العالمي للفيفا — ${d.updated.ar} (رسمي)`];
  if (top1) { lines.push(`${flagOf(top1.team)}${tr(top1.team)} في الصدارة (${top1.pts.toFixed(2)} نقطة)`); seen.add(top1.team); }
  if (climber && !seen.has(climber.team)) { lines.push(`${flagOf(climber.team)}${tr(climber.team)} يقفز إلى المركز الـ${climber.rank} (+${climber.move})`); seen.add(climber.team); }
  if (faller && !seen.has(faller.team)) { lines.push(`${flagOf(faller.team)}${tr(faller.team)} يتراجع إلى المركز الـ${faller.rank} (${faller.move})`); seen.add(faller.team); }
  if (arab && !seen.has(arab.team)) { lines.push(`${flagOf(arab.team)}${tr(arab.team)} في المركز الـ${arab.rank} (${arab.pts.toFixed(2)} نقطة)`); seen.add(arab.team); }
  if (d.alg) lines.push(`${flagOf(d.alg.team)}${tr(d.alg.team)} في المركز الـ${d.alg.rank} (${d.alg.pts.toFixed(2)} نقطة)`);
  lines.push(`📋 التصنيف الرسمي الصادر في ${d.updated.ar}`);
  if (d.next) lines.push(`📅 التصنيف القادم: ${d.next.ar}`);
  // PHOTO CREDIT (CC-BY, required): the combined card's hero band is the full Spain team photo (world #1) by Biso / Wikimedia Commons.
  // The credit is tied to the BASE photo — if #1 changes in a later release, the base needs a new photo and this line must change with it.
  lines.push("📷 منتخب إسبانيا — Biso / Wikimedia Commons");
  lines.push("#كأس_العالم #الفيفا #تصنيف_الفيفا");
  return lines.join("\n");
}
async function rankingSeed(env) { // one-time deploy step: mark the current official release as already-handled, so the first cron run does not re-post it (the module still holds 7 Oct until FIFA publishes 18 Nov)
  const d = await fifaRankingFetch(env);
  if (d.err) return { ok: false, err: d.err };
  await env.STATE.put("ranking:last", JSON.stringify({ updated: d.updated.iso, kind: "seeded", postedAt: new Date().toISOString(), top1: d.rows[0] ? d.rows[0].team : "", via: "seed", src: d.via }), { expirationTtl: 365 * 86400 });
  return { ok: true, seeded: d.updated.iso };
}
async function rankingTick(env, o = {}) { // -> {ok, dup?, posted?, updated, ...}; dry=1 builds without posting; dedupe on ranking:last (official release date)
  const dry = !!o.dry;
  const d = await fifaRankingFetch(env);
  if (d.err) return { ok: false, err: d.err };
  const last = JSON.parse((await env.STATE.get("ranking:last")) || "null");
  if (last && last.updated === d.updated.iso) return { ok: true, dup: true, updated: d.updated.iso, next: d.next ? d.next.iso : null, src: d.via };
  const top20 = d.rows.slice(0, 20);
  const card = rankingCardUrl(d.rows, d.updated); // full rows: the Arab section needs ranks 25-81 (outside the Top 20); the card slices the world Top 10 itself
  const msg = tagify(rankingCaption(d));
  if (dry) return { ok: true, dry: true, updated: d.updated.iso, next: d.next ? d.next.iso : null, card, msg, src: d.via };
  if (isBanned(msg)) return { ok: false, err: "banned" };
  if (!threeClockOk(msg)) return { ok: false, err: "three_clock" };
  if (!(await dayCap(env))) return { ok: false, err: "day_cap" };
  const bp = await bufferPost(env, msg, card);
  let via = "";
  if (bp === true) via = "buffer:" + (LAST_VIA || "chain");
  else if (bp) return { ok: false, err: "chain_skip:" + bp, updated: d.updated.iso };
  else {
    const r = await fetch(env.MAKE_WEBHOOK2, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: msg, link: "", image: card }) });
    if (!r.ok) return { ok: false, err: "make_fail:" + r.status, updated: d.updated.iso };
    via = "make";
  }
  await env.STATE.put("ranking:last", JSON.stringify({ updated: d.updated.iso, kind: "official", postedAt: new Date().toISOString(), top1: top20[0] ? top20[0].team : "", via, src: d.via }), { expirationTtl: 365 * 86400 });
  return { ok: true, posted: true, updated: d.updated.iso, next: d.next ? d.next.iso : null, via, card, src: d.via };
}
// owner rule 2026-11-14 (strong viewership only): domestic-cup detection for the cup gate in toArabic. A "cup" name that is really a
// national-team tournament, a super cup or the Club World Cup is NOT a domestic cup (those keep posting).
const CUP_RE = /cup|coupe|copa|coppa|pokal/i;
const NOT_CUP_RE = /nations|world cup|confederation cup|club world|intercontinental|super ?cup|supercup|supercopa|supercoppa|trophée|trophee|community shield|gulf cup|kirin|asian cup|arab cup|copa america|africa cup/i;
// owner rule 2026-11-14 (same order, extended to the league): 2nd-division league names. "Championship" is the EFL Championship; "Champions"
// (UEFA/CAF Champions League) does NOT contain "championship", so the big continental competitions are safe.
const DIV2_RE = /laliga 2|ligue 2|championship|segunda|serie b|2\. bundesliga|eerste divisie|liga portugal 2/i;
// owner rule 2026-11-15 ("دورة الكونكاكاف ننقل فقط المباريات المهمة" + "ماتقولوش نتائج الفرق الضعاف"):
// CONCACAF competitions — Nations League, Gold Cup, Champions Cup, qualifiers.
const CONCACAF_RE = /concacaf/i;
function toArabic(raw, actor = "") {
  CARD = null;
  if (isBanned(raw)) return null;
  // VAR: "❌⚽ VAR: Goal Disallowed 78'[ — ...]\nHome 1–1 Away\nLeague" -> rebuild as one line
  const L = raw.split("\n");
  if (/^❌⚽ VAR: Goal Disallowed/.test(L[0]) && L[1] && L[2]) raw = `VARX ${(L[0].match(/(\d+(?:\+\d+)?)'/) || [, "?"])[1]}' — ${L[1]}. ${L[2]}`;
  const text = raw.split("\n")[0];
  const sc = parseScore(text.replace(/\s\((?!agg)[^)]*\)/g, ""));
  if (!sc) return null;
  // small-match rule (2026-11-14): small matches -> FT only; Arab-team matches -> detailed
  const isFT = /^🏁 FULLTIME/.test(text);
  const isArab = CX_ARAB_NT.test(sc.home) || CX_ARAB_NT.test(sc.away);
  if (!bigTeam(sc.home) && !bigTeam(sc.away) && !isFT && !isArab) return null; // only popular matches (+ FT + Arab)
  // owner rule 2026-11-14 ("حبس ماتشات الدرجة الثانية فالكاس" + "لازم المباريات اللي تتنشر تكون عندها نسبة مشاهدة قوية"): a small match in a
  // DOMESTIC cup is not published at all, not even FT (cup minnow ties like Vendée Fontenay–Clermont flooded the page 2026-11-14). Big/Arab
  // cup ties still post; league FTs are unchanged ("don't miss 2nd-division matches" = the league).
  if (!bigTeam(sc.home) && !bigTeam(sc.away) && !isArab && CUP_RE.test(sc.league || "") && !NOT_CUP_RE.test(sc.league || "")) return null;
  // owner rule 2026-11-14, extended 18:15 CET ("مام فالدوري الدرجة الثانية ايضا مايتنشرش"): a 2nd-division LEAGUE match is not published
  // either, whatever the teams — categorical (a relegated big club's 2nd-division match is still a 2nd-division match). The feed carries no
  // 2nd-division league matches today (verified for ligue1: 0 Ligue 2 in the last 100 posts), so this gate guards any future source.
  if (DIV2_RE.test(sc.league || "")) return null;
  // owner rule 2026-11-15 ("دورة الكونكاكاف ننقل فقط المباريات المهمة" + "ماتقولوش نتائج الفرق الضعاف"):
  // CONCACAF: only IMPORTANT matches post — a match with NO big team posts NOTHING, not even FT.
  if (CONCACAF_RE.test(sc.league || "") && !bigTeam(sc.home) && !bigTeam(sc.away)) return null;
  let lg = actor.startsWith("algeria") && sc.league === "Ligue 1" ? "الرابطة المحترفة الأولى الجزائرية" : leagueAr(sc.league);
  const ht = (x) => `#[[${x}]]`;
  LG_UNMAPPED = ""; if (!lg || /[A-Za-z]/.test(lg)) { LG_UNMAPPED = sc.league || "?"; lg = ""; } // unknown competition -> omitted (a Latin name is blocked by the guard = lost post)
  const tag = `${lg ? `\n\n🏆 ${lg}` : ""}\n\n${[ht(tr(sc.home)), ht(tr(sc.away)), ...(lg ? [ht(lg)] : []), "#كرة_القدم", "#كورة", "#Football", "#Kahwa_sports"].join(" ")}`;