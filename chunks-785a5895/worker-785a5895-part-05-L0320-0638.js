
// ------------------------------------------------------------------
// Small helpers — all O(short string). No heavy libraries.
// ------------------------------------------------------------------

function log(event, fields = {}) {
  // Structured logs: readable in `wrangler tail` / Workers Logs.
  // NEVER log token values or full secrets — only names/booleans.
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...fields }));
}

// Algiers date (UTC+1 year-round, no DST). Slot keys are keyed on
// the ALGIERS date of the slot (GLUE.md §1.2). For every slot hour
// (07:00–21:00 UTC = 08:00–22:00 CET) the UTC and Algiers dates
// agree, but this helper makes the rule explicit instead of lucky.
function algiersDate(d) { return new Date(d.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10); }

function slotForHour(hour) {
  // Check hour 7 -> 1, 9 -> 2, ... 21 -> 8 (CircleCI slots).
  // Worker-only extras: 8 -> 9, 12 -> 10, 16 -> 11, 20 -> 12.
  // Anything else -> null.
  if (hour < SLOT_START_HOUR) return null;
  const n = (hour - SLOT_START_HOUR) / SLOT_INTERVAL_HOURS + 1;
  if (Number.isInteger(n) && n >= 1 && n <= CIRCLECI_SLOT_COUNT) return n;
  for (const [s, h] of Object.entries(WORKER_EXTRA_SLOT_HOUR)) if (h === hour) return Number(s);
  return null;
}

function slotForSweepHour(hour) {
  // Sweep hour 8 -> 1, 10 -> 2, ... 22 -> 8 (T+90 after the slot
  // start: slot N starts 7+(N-1)*2 UTC, sweep at +90 min).
  // Worker-only extras sweep 90 min after their start too:
  // 9 -> 9, 13 -> 10, 17 -> 11, 21 -> 12.
  if (hour < SLOT_START_HOUR + 1) return null;
  const n = (hour - SLOT_START_HOUR - 1) / SLOT_INTERVAL_HOURS + 1;
  if (Number.isInteger(n) && n >= 1 && n <= CIRCLECI_SLOT_COUNT) return n;
  for (const [s, h] of Object.entries(WORKER_EXTRA_SLOT_HOUR)) if (h + 1 === hour) return Number(s);
  return null;
}

// (No categoryForSlot: slots are per-page now — the page is a
// parameter everywhere, never derived from the slot number.)

function isLive(env) {
  // True only when publishing is really on: the master switch AND
  // dry-run off. Used to decide whether a "dry-run-done" record
  // still blocks a slot.
  return (env.PUBLISHING_ENABLED || "false") === "true" && (env.DRY_RUN || "true") !== "true";
}

// TEXT_ONLY mode (owner 2026-11-20, reversible — "no photos until Meta
// answers" the photo-safety question): when env.TEXT_ONLY === "true",
// every news post publishes TEXT-ONLY — no photo is attached, no photo
// is fetched or rendered, and the slot photo gates are bypassed so a
// slot posts on text alone. When "false" (the default), behaviour is
// exactly as today. The photo pipeline stays intact; flipping back is
// a one-var change (TEXT_ONLY="false"), no code change.
function isTextOnly(env) {
  return (env.TEXT_ONLY || "false") === "true";
}

// FNV-1a 32-bit hash — cheap, no crypto needed (dedup only, not
// security). crypto.subtle.digest would also work but costs an
// async round-trip for no benefit here.
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function stripTags(s) {
  return (s || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function decodeEntities(s) {
  return (s || "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => { const c = Number(n); return c > 31 && c < 0x110000 ? String.fromCodePoint(c) : ""; })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => { const c = parseInt(n, 16); return c > 31 && c < 0x110000 ? String.fromCodePoint(c) : ""; });
}

function cleanText(s) {
  // CDATA, tags, entities, whitespace — in that order.
  return stripTags(decodeEntities((s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1"))).trim();
}

function containsBanned(text) {
  const t = (text || "").toLowerCase();
  return BANNED.some((w) => t.includes(w.toLowerCase()));
}

function firstSentence(text, maxLen = 200) {
  // First sentence only — keeps the post short and factual.
  const m = (text || "").split(/[.!؟\n]/).map((s) => s.trim()).find((s) => s.length > 20);
  const s = m || (text || "").trim();
  return s.length > maxLen ? s.slice(0, maxLen - 1).trimEnd() + "…" : s;
}

// 2026-11-23 (sports audit): the LLM slot legs only saw the FIRST
// sentence of the description (500 chars) — when the snippet lacked
// the number/date, the model invented one (Man Utd "lost by three
// goals" for a 4-0, "الرابع من الشهر" for 22 Nov, "Amelia Shaw 12'"
// for Khadija Shaw 10', 1 Nov for a 22 Nov match). Give the legs the
// FULL source: the whole description, HTML-stripped (RSS descriptions
// carry <p>/<a> tags; JSON feeds are already clean via cleanText),
// capped ~1500 chars. firstSentence stays for the template fallback.
function slotSourceText(item) {
  const d = cleanText(item.description || "");
  return d.length > 1500 ? d.slice(0, 1499).trimEnd() + "…" : d;
}

function normTokens(title) {
  return (title || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 2);
}

function tokenOverlap(a, b) {
  // Fraction of the shorter title's tokens found in the other title.
  // Cheap corroboration: same story in two outlets, no LLM needed.
  const ta = new Set(normTokens(a));
  const tb = new Set(normTokens(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  const [small, big] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  let hit = 0;
  for (const w of small) if (big.has(w)) hit++;
  return hit / small.size;
}

// ------------------------------------------------------------------
// MATCH-DEDUP: team-pair extraction + registry (2026-11-23).
// Token-overlap was MEASURED and REJECTED as a duplicate signal
// (true dups score 0.00–0.39, distinct stories 0.43–0.67 —
// boilerplate dominates); the team pair is the signal.
// ------------------------------------------------------------------
const normLatin = (s) => String(s || "").normalize("NFKD").replace(/\p{M}/gu, "").replace(/ß/g, "ss").replace(/ø/g, "o").replace(/đ/g, "d").replace(/ł/g, "l").toLowerCase();
const normArKey = (s) => String(s || "").replace(/[\u064B-\u065F\u0670\u0640]/g, "").replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[سصزظذث]/g, "س");
const toksLatin = (s) => normLatin(s).replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
const toksAr = (s) => normArKey(s).replace(/[^\u0600-\u06FFa-z0-9]+/g, " ").trim().split(" ").filter(Boolean);

// Arabic attached prefixes (2026-11-23): the definite article and the
// prepositions/conjunctions ل/ب/ك/و/ف glue onto the team name
// ("لمانشستر يونايتد", "الليفربول", "وتشيلسي") — without stripping,
// the phrase never matches and the pair is missed (the live
// 22 Nov Man Utd post writes "لمانشستر يونايتد"). A token is
// stripped only when the remainder is a real team-name token — so
// "ليدز" (ل is part of the name) and "الزمالك" (ال is part of the
// name) are never damaged, and "فريق"/"فوز" are untouched.
let _arTeamTokens = null;
function arTeamTokens() {
  if (!_arTeamTokens) {
    _arTeamTokens = new Set();
    for (const [phrase] of MATCH_TEAMS_AR) for (const t of phrase.split(" ")) _arTeamTokens.add(t);
  }
  return _arTeamTokens;
}
function stripArTeamPrefix(tok, teamTokens) {
  if (teamTokens.has(tok)) return tok;
  const cands = [];
  if (tok.startsWith("ال") && tok.length > 3) cands.push(tok.slice(2));
  // 2026-11-26 (Isak post): "ف" was in this set ("لبكوف") and it
  // stripped the first name "فلوريان" (Florian) down to "لوريان"
  // (Lorient) — a phantom third team, so extractMatchTeams returned
  // null and the live-score gate never saw the match. "ف" (fa) is a
  // VERB conjunction ("then/so"); team names take "و" (wa, "and")
  // when conjoined, never "ف" — so "ف" is not a team prefix.
  if ("لبكو".includes(tok[0]) && tok.length > 2) cands.push(tok.slice(1));
  for (const c of cands) {
    const r = stripArTeamPrefix(c, teamTokens);
    if (teamTokens.has(r)) return r;
  }
  return tok;
}

// Result markers: a story is a MATCH story only if it carries a
// result (score or result verb). A transfer/presser story naming two
// clubs ("Arsenal want Chelsea's star") yields no key and can never
// block a later real match post. Bare "هدف" is deliberately NOT a
// marker (any goal mention would qualify); match reports always
// carry فوز/خسارة/تعادل/أهداف or a score word.
const MATCH_RESULT_EN = /\b\d+\s*[-–—]\s*\d+\b|\b(beat|beats|beaten|defeat|defeats|defeated|draw|drew|win|wins|won|lost|lose|loses|victory|thrash|thrashes|thrashed|edge|edges|edged|stun|stuns|stunned|rout|routs|routed|comeback)\b/i;
const MATCH_RESULT_AR = /[٠-٩0-9]+\s*[-–—]\s*[٠-٩0-9]+|أهداف|فوز|فاز|خسر|خسارة|تعادل|انتصار|رباعية|ثلاثية|ثنائية|خماسية|سداسية|برباعية|بثلاثية|بثنائية|سقط|تغلب|هزيمة|فازت|خسرت|تعادلا|فازا|اكتسح|اكتساح|سحق|تعادلت/;
function isMatchStory(text, lang) {
  if (!text) return false;
  return lang === "ar" ? MATCH_RESULT_AR.test(text) : MATCH_RESULT_EN.test(text);
}

// First-token index over the team lists (built once per isolate):
// the extraction is O(text tokens × phrases per first token)
// instead of O(phrases × text tokens), so it costs ~nothing per
// candidate inside the 60 s ladder deadline.
let _matchIndex = null;
function matchIndex(lang) {
  if (!_matchIndex) _matchIndex = {};
  if (!_matchIndex[lang]) {
    const idx = new Map();
    for (const [phrase, id] of (lang === "ar" ? MATCH_TEAMS_AR : MATCH_TEAMS_EN)) {
      const pt = phrase.split(" ");
      if (!idx.has(pt[0])) idx.set(pt[0], []);
      idx.get(pt[0]).push([pt, id]);
    }
    for (const arr of idx.values()) arr.sort((a, b) => b[0].length - a[0].length);
    _matchIndex[lang] = idx;
  }
  return _matchIndex[lang];
}

// Longest-match phrase scan. Matched token spans are consumed, so
// "Milan" never matches inside "Inter Milan" and "City"/"United"
// alone never match (they are not in the lists). Women/youth
// markers are part of the id ("…|w", "…|u19"), so "Arsenal Women"
// never collides with "Arsenal". Returns the sorted pair of club
// ids, or null when the text does not name exactly two teams.
function extractMatchTeams(text, lang) {
  if (!text) return null;
  let toks = lang === "ar" ? toksAr(text) : toksLatin(text);
  if (lang === "ar") { const tt = arTeamTokens(); toks = toks.map((t) => stripArTeamPrefix(t, tt)); }
  if (toks.length < 2) return null;
  const idx = matchIndex(lang);
  const found = new Map();
  const used = new Array(toks.length).fill(false);
  for (let i = 0; i < toks.length; i++) {
    if (used[i]) continue;
    const cands = idx.get(toks[i]);
    if (!cands) continue;
    for (const [pt, id] of cands) {
      if (i + pt.length > toks.length) continue;
      if (used.slice(i, i + pt.length).some(Boolean)) continue;
      let ok = true;
      for (let j = 0; j < pt.length; j++) if (toks[i + j] !== pt[j]) { ok = false; break; }
      if (!ok) continue;
      for (let j = 0; j < pt.length; j++) used[i + j] = true;
      if (!found.has(id)) found.set(id, pt.length);
      break;
    }
  }
  if (found.size !== 2) return null;
  return [...found.keys()].sort();
}

// A match key from the FIRST sentence/line that names exactly two
// teams in a match story. Sentence-scoped so a multi-match roundup
// ("أبرز محطات الجولة…") still yields the pair of the match its
// sentence covers, instead of failing on the 3+ teams the whole
// article names. Returns "idA|idB" (sorted) or null.
function extractMatchKey(text, lang) {
  if (!text || !isMatchStory(text, lang)) return null;
  const parts = String(text).split(/[\n.!؟;؛]+/).map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    const teams = extractMatchTeams(part, lang);
    if (teams) return teams[0] + "|" + teams[1];
  }
  return null;
}

async function loadPostedMatches(env, page) {
  let raw = null;
  try { raw = await env.KAHWA_STATE.get(postedMatchesKey(page)); } catch { /* KV read failure: fail open, the pick-time check just sees an empty registry */ }
  let arr = [];
  try { arr = raw ? JSON.parse(raw) : []; } catch { arr = []; }
  const cutoff = Date.now() - KV_TTL_MATCH_S * 1000;
  return (Array.isArray(arr) ? arr : []).filter((e) => e && typeof e.m === "string" && typeof e.ts === "number" && e.ts > cutoff);
}
async function savePostedMatches(env, page, arr) {
  const cutoff = Date.now() - KV_TTL_MATCH_S * 1000;
  const pruned = (Array.isArray(arr) ? arr : []).filter((e) => e && typeof e.m === "string" && typeof e.ts === "number" && e.ts > cutoff);
  await env.KAHWA_STATE.put(postedMatchesKey(page), JSON.stringify(pruned), { expirationTtl: KV_TTL_MATCH_S }).catch(() => {});
}

// ------------------------------------------------------------------
// HTTP fetch with a byte cap — the CPU guard for feed parsing.
// Reads at most maxBytes via the stream reader, then cancels.
// Network wait does not count as CPU; decoding/parsing the capped
// bytes is the only CPU-charged part.
// ------------------------------------------------------------------

async function fetchCappedText(url, maxBytes, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "User-Agent": "KahwaWorker/1.0 (text-only backup)",
        Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, application/json;q=0.9",
      },
    });
    if (!res.ok || !res.body) return null;
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (total + value.byteLength > maxBytes) {
        chunks.push(value.subarray(0, maxBytes - total));
        total = maxBytes;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
    const buf = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
    return new TextDecoder().decode(buf);
  } catch {
    return null; // timeout / network error / abort — caller treats as "no feed"
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------------
// Feed parsing — regex only, bounded input, no DOM/XML library.