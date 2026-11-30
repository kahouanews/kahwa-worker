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