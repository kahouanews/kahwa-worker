        const gGoals = gIsHome ? homeScore : awayScore;
        if (gGoals !== c.teamGoals) {
          return { ok: false, reason: "goal-count", bad: ["goals:" + c.pair.join("|") + " claimed " + c.teamGoals + " live " + gGoals + (finished ? " FT" : " live")] };
        }
      }
      continue; // pairing verified, no scoreline to check
    }
    if (c.framing === "half") {
      if (!det) det = await fmDetails(env, entry.id);
      const ht = fmHalfTimeScore(det);
      if (!ht) { anyFailopen = true; continue; }
      const firstHt = firstIsHome === null ? null : (firstIsHome ? ht.home : ht.away);
      const secondHt = firstIsHome === null ? null : (firstIsHome ? ht.away : ht.home);
      if (firstHt === null || firstHt !== c.score.a || secondHt !== c.score.b) {
        return { ok: false, reason: "live-score", bad: ["ht:" + c.pair.join("|") + " claimed " + c.score.a + "-" + c.score.b + " ht " + firstHt + "-" + secondHt] };
      }
      continue;
    }
    if (homeScore === null || awayScore === null || firstIsHome === null) { anyFailopen = true; continue; }
    const firstScore = firstIsHome ? homeScore : awayScore;
    const secondScore = firstIsHome ? awayScore : homeScore;
    if (firstScore !== c.score.a || secondScore !== c.score.b) {
      return { ok: false, reason: "live-score", bad: ["score:" + c.pair.join("|") + " claimed " + c.score.a + "-" + c.score.b + " live " + firstScore + "-" + secondScore + (finished ? " FT" : " live")] };
    }
  }
  // Fail CLOSED on outage: a score claim that cannot be verified
  // because FotMob is unreachable must not post as-is (a missed post
  // beats a wrong score). Data-gap fail-open below is unchanged.
  if (verifyDown) return { ok: false, reason: "live-unverifiable", bad: ["fotmob-unreachable"] };
  if (anyFailopen) log("slot_live_failopen", { ...base, reason: "fotmob fetch/details unavailable for a claim, posted as-is" });
  return { ok: true, checked: true, failopen: anyFailopen };
}

// ---------- Man City result-claims gate (2026-11-29) ----------
// Trio design (mancity-comparison.md §5-§7 + §9 addendum): a finished
// result claim in a slot draft (scoreline + direction, month, form
// counts, manager+club) is verified against the live SCHEDULE —
// ESPN first, FotMob fallback — before the slot is accepted. The
// Man City post (27 Nov 2026, post 122115038163518080) inverted a
// result (Liverpool 0-3 City, 11 Oct 2026, posted as a 3-0 City
// defeat in November) and no gate saw it: checkFactDate (PR #91,
// not live on 27 Nov) is BG-scoped and passes this caption ([verify]
// 29 Nov: the real checkFactDate on the caption -> {ok:true}); the
// live gate only checks scores framed current/final against
// today/yesterday's FotMob bundles, and a 47-day-old fixture is
// outside its window. This gate closes that hole.
// Placement: slotLadder, right after the checkWriterMeaning block,
// before checkSlotFacts — checkFactDate does not exist on main
// (PR #91 unmerged), and checkWriterMeaning is sync so the async
// gate cannot live inside it. Fail is Grade C (re-pick, never
// repair), like every other invented-fact gate in this file.
// Scope limits (v1, documented in the PR body): the FotMob fallback
// is date-bounded (exact day, or today/yesterday — the day-bundle
// route has no team schedule, so a 90-day bundle scan would eat the
// subrequest budget); ESPN is the workhorse. Teams with no Latin
// name in MATCH_TEAMS_EN cannot be resolved by either leg — a
// result claim naming one fails closed (result_unresolved, Opus-2
// (e)); extending MATCH_TEAMS_EN for bra.1/por.1/tur.1/sco.1/arg.1
// clubs is the follow-up that shrinks that rate. R5 manager checks
// cover verified pairs only (Maresca+City); no live manager source
// exists (ESPN teams/382 returns coaches:null, FotMob /api/teams
// 404s). A shootout tally and the shootout winner are NOT verifiable
// (no shootout detail in the schedule payload) — the gate verifies
// the FT-draw premise + the month instead, and logs
// shootout_tally_unverified on a pass. Fable's retry-with-facts is NOT
// implemented in v1 (it needs a prompt change): when stripping
// leaves nothing, the ladder advances instead — the convergent
// effect (no bad post publishes) is the same. Opus's hold timings
// (15 min x2; Opus-2: 10 min x1) were considered and NOT adopted:
// the §6 pick is Fable/GPT-6.2 drop-and-advance.
// ESPN team ids, seeded 29 Nov 2026 from live site.api.espn.com
// league team lists, matched against the worker's LONGEST Latin
// name per Arabic id (arToLatinTeamMap returns the longest —
// only its espnTeamKey is ever queried at runtime).
// Key = espnTeamKey(longest Latin). Only CONFIDENT exact matches
// are embedded; ambiguous or unmatched teams stay unmapped and
// fall back to FotMob in checkResultClaims (fail-closed).
// Egypt (egy.1) and Algeria (alg.1) have NO ESPN league on
// site.api — those teams are unmapped by design.
// Refresh yearly: promotion/relegation rots this table.
const ESPN_TEAM_IDS = {
  "abha": ["ksa.1", "21833"], // Abha <- abha (ابها)
  "ajax": ["ned.1", "139"], // Ajax Amsterdam <- ajax (اياكس)
  "al ahli jeddah": ["ksa.1", "8346"], // Al Ahli <- al ahli jeddah (الاهلي)
  "al ettifaq": ["ksa.1", "8363"], // Al Ettifaq <- al ettifaq (الاتفاق)
  "al faisaly": ["ksa.1", "21446"], // Al Faisaly <- al faisaly (الفيسلي)
  "al fateh": ["ksa.1", "13033"], // Al Fateh <- al fateh fc (الفتح)
  "al fayha": ["ksa.1", "21827"], // Al Fayha <- al fayha (الفيحاء)
  "al hazem": ["ksa.1", "21964"], // Al Hazem <- al hazem (الحسم)
  "al hilal saudi": ["ksa.1", "929"], // Al Hilal <- al hilal saudi fc (الهلال)
  "al ittihad": ["ksa.1", "2276"], // Al Ittihad <- al ittihad fc (الاتحاد)
  "al khaleej": ["ksa.1", "21829"], // Al Khaleej <- al khaleej (الخليج)
  "al kholood": ["ksa.1", "22028"], // Al Kholood <- al kholood (الخلود)
  "al nassr": ["ksa.1", "817"], // Al Nassr <- al nassr fc (النسر)
  "al qadisiyah": ["ksa.1", "22022"], // Al Qadsiah <- al qadisiyah (القادسيه)
  "al riyadh": ["ksa.1", "21965"], // Al Riyadh <- al riyadh (الرياض)
  "al shabab": ["ksa.1", "793"], // Al Shabab <- al shabab (الشباب)
  "al taawoun": ["ksa.1", "18459"], // Al Taawoun <- al taawoun (التعاون)
  "angers": ["fra.1", "7868"], // Angers <- angers (انجيه)
  "arsenal": ["eng.1", "359"], // Arsenal <- arsenal (ارسنال)
  "aston villa": ["eng.1", "362"], // Aston Villa <- aston villa (استون فيلا)
  "atalanta bc": ["ita.1", "105"], // Atalanta <- atalanta bc (اتالانتا)
  "athletic bilbao": ["esp.1", "93"], // Athletic Club <- athletic bilbao (اتلتيك بلباو)
  "atletico boca juniors": ["arg.1", "5"], // Boca Juniors <- club atletico boca juniors (بوكا جونيورس)
  "atletico independiente": ["arg.1", "11"], // Independiente <- club atletico independiente (انديبندينتي)
  "atletico madrid": ["esp.1", "1068"], // Atlético Madrid <- atletico de madrid (اتلتيكو مدريد)
  "atletico river plate": ["arg.1", "16"], // River Plate <- club atletico river plate (ريفر بليت)
  "augsburg": ["ger.1", "3841"], // FC Augsburg <- fc augsburg (اوغسبورغ)
  "auxerre": ["fra.1", "172"], // AJ Auxerre <- auxerre (اوكسير)
  "az alkmaar": ["ned.1", "140"], // AZ Alkmaar <- az alkmaar (الكمار)
  "barcelona": ["esp.1", "83"], // Barcelona <- fc barcelona (برشلونه)
  "bayer leverkusen": ["ger.1", "131"], // Bayer Leverkusen <- bayer leverkusen (باير ليفركوسن)
  "bayern munich": ["ger.1", "132"], // Bayern Munich <- bayern munich (بايرن ميونخ)
  "besiktas": ["tur.1", "1895"], // Besiktas <- besiktas (بشكتاش)
  "betis": ["esp.1", "244"], // Real Betis <- real betis (ريال بيتيس)
  "bologna": ["ita.1", "107"], // Bologna <- bologna (بولونيا)
  "borussia dortmund": ["ger.1", "124"], // Borussia Dortmund <- borussia dortmund (بوروسيا دورتموند)
  "borussia monchengladbach": ["ger.1", "268"], // Borussia Mönchengladbach <- borussia monchengladbach (بوروسيا مونشنغلادباخ)
  "bournemouth": ["eng.1", "349"], // AFC Bournemouth <- bournemouth (بورنموس)
  "brentford": ["eng.1", "337"], // Brentford <- brentford (برينتفورد)
  "brighton hove albion": ["eng.1", "331"], // Brighton & Hove Albion <- brighton and hove albion (برايتون)
  "cagliari": ["ita.1", "2925"], // Cagliari <- cagliari (كالياري)
  "celta vigo": ["esp.1", "85"], // Celta Vigo <- celta de vigo (سيلتا فيغو)
  "celtic": ["sco.1", "256"], // Celtic <- celtic (سلتيك)
  "chelsea": ["eng.1", "363"], // Chelsea <- chelsea (تشيلسي)
  "cologne": ["ger.1", "122"], // FC Cologne <- fc cologne (كولن)
  "como 1907": ["ita.1", "2572"], // Como <- como 1907 (كومو)
  "corinthians": ["bra.1", "874"], // Corinthians <- corinthians (كورينسيانس)
  "coventry city": ["eng.1", "388"], // Coventry City <- coventry city (كوفنتري سيتي)
  "crystal palace": ["eng.1", "384"], // Crystal Palace <- crystal palace (كريستال بالاس)
  "deportivo alaves": ["esp.1", "96"], // Alavés <- deportivo alaves (الافيس)
  "diriyah": ["ksa.1", "131746"], // Al Diriyah <- diriyah club (الدرعيه)
  "eintracht frankfurt": ["ger.1", "125"], // Eintracht Frankfurt <- eintracht frankfurt (اينتراخت فرانكفورت)
  "elche": ["esp.1", "3751"], // Elche <- elche (التشي)
  "espanyol": ["esp.1", "88"], // Espanyol <- espanyol (اسبانيول)
  "estudiantes": ["arg.1", "19685"], // Estudiantes de Río Cuarto <- estudiantes rc (استوديانتس ريو كوارتو)
  "estudiantes la plata": ["arg.1", "8"], // Estudiantes de La Plata <- estudiantes de la plata (استوديانتس)
  "everton": ["eng.1", "368"], // Everton <- everton (ايفرتون)