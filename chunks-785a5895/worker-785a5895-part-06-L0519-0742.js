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
// Patterns have no nested quantifiers (no catastrophic backtracking)
// and run over at most MAX_FEED_BYTES of input.
// ------------------------------------------------------------------

function tagContent(block, tag) {
  // <tag>...</tag>, tolerating attributes and CDATA.
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? cleanText(m[1]) : "";
}

// ------------------------------------------------------------------
// Feed image extraction — feeds the Voholabs photo path (PR #14).
// fetchFeed used to extract NO images, so picked.image was always
// undefined and the photo path never fired in slots. Each parsed
// item now carries `image` ONLY when a usable image was found;
// items without one have no `image` key at all, so text-only slots
// behave exactly as before (postPickedItem forwards
// picked.image || undefined).
//
// Priority, per item: (1) media:content / media:thumbnail with an
// image type, (2) <enclosure> with an image type (RSS) or an Atom
// <link rel="enclosure" type="image/...">, (3) the first <img> in
// the item's description/content HTML as fallback. A candidate is
// used only if it normalizes to an https URL (see below).
//
// Normalization: relative URLs resolve against the feed URL;
// data: URIs and non-https schemes are dropped. The photo path
// (callVoholabs) accepts https URLs of at most 2048 chars only —
// an http URL handed to it would fail closed there AND count as a
// leg failure toward the scheduler breaker, so it is dropped here
// and the next candidate (or text-only) wins instead.
// ------------------------------------------------------------------

const IMAGE_EXT_RE = /\.(?:jpe?g|png|gif|webp|avif|svg)(?:[?#]|$)/i;

function normalizeFeedImage(raw, feedUrl) {
  if (typeof raw !== "string") return "";
  const u = decodeEntities(raw.trim());
  if (!u || u.length > 2048) return "";
  if (/^data:/i.test(u)) return ""; // data: URIs are never a hosted image
  let abs;
  try {
    abs = new URL(u, feedUrl || undefined).href;
  } catch {
    return "";
  }
  if (!/^https:\/\/[^/\s]+/i.test(abs) || abs.length > 2048) return "";
  return abs;
}

// attr="..." inside one raw tag string, e.g. `<media:content ...>`.
// The attribute must be preceded by whitespace so `data-type` never
// matches a lookup for `type`.
function attrFromTag(tagText, attr) {
  const m = (tagText || "").match(new RegExp(`(?:^|\\s)${attr}\\s*=\\s*["']([^"']*)["']`, "i"));
  return m ? m[1] : "";
}

// BBC ichef / Guardian Guim serving rewrites (fix 2026-11-20,
// slot-quality): feeds carry small renditions; the same image is
// served bigger. Returns the rewritten URL + the width scale factor
// (so the recorded height can be scaled by the same factor).
function rewriteFeedImageUrl(url) {
  // BBC ichef: /ace/standard/240/ or /ace/ws/240/ -> /ace/<variant>/1024/.
  // Verified live: the ghost thumbnail at /standard/1024/ is a real
  // 1024x576 image (825,765 B).
  const ichef = url.match(/^(https:\/\/ichef\.bbci\.co\.uk\/ace\/[^/]+\/)(\d+)(\/.*)$/);
  if (ichef) {
    const before = parseInt(ichef[2], 10);
    if (before > 0 && before !== 1024) return { url: ichef[1] + "1024" + ichef[3], scale: 1024 / before };
    return { url, scale: 1 };
  }
  // Guardian Guim is deliberately NOT rewritten: the ?s= param is an
  // HMAC over the URL including width, and it expires within minutes
  // — changing width=700 to width=1000 (or dropping s) returns HTTP
  // 401 "invalid signature" (verified live 20 Nov: fresh 700 URL
  // serves 700x560, any rewritten width 401s). A rewritten Guim URL
  // would hand Voholabs a dead photo. Guardian's largest rendition
  // is 700 px, so a Guardian-sourced slot fails the 800 px photo
  // gate and is skipped (fail closed) — BBC / France24 / Ars serve
  // 1024+ and pass. The signature also expires fast: the worker
  // fetches the feed and posts within minutes, inside the window.
  return { url, scale: 1 };
}

// Effective image dimensions for a feed image. Width/height attributes
// win; otherwise the size rides in the URL itself: Guardian Guim crops
// (.../688_0_6880_5504/master/... — aspect from the crop, Guim tags
// carry width only, never height), France24 /w:1024/p:16x9/, BBC ichef
// /standard/240/ (width only — height stays unknown). Returns nulls
// when the size cannot be derived: no dimension metadata means the
// slot photo gate fails (fail closed).
function imageSizeFrom(url, wAttr, hAttr) {
  let w = parseInt(wAttr, 10) || null;
  let h = parseInt(hAttr, 10) || null;
  if (w && h) return { width: w, height: h };
  const crop = url.match(/\/(\d+)_(\d+)_(\d+)_(\d+)\/master\//);
  if (w && !h && crop) {
    const cw = parseInt(crop[3], 10), ch = parseInt(crop[4], 10);
    if (cw > 0 && ch > 0) h = Math.round((w * ch) / cw);
  }
  if (w && h) return { width: w, height: h };
  const f24 = url.match(/\/w:(\d+)\/p:(\d+)x(\d+)\//);
  if (f24) {