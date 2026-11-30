      if (!dry) await foRecord(env, { uri: p.uri, actor, kind, eventTime: p.indexedAt, message: ar.split("\n")[0], full: ar, image, seenAt: new Date().toISOString() }); // failover: record the postable event for the liveness evaluation (full = whole post text for the armed live-post path; message = headline for logs)
      const storyable = top && (kind === "goal" || kind === "ft" || kind === "ko");
      if (!dry && env.ENABLED === "true" && env.MAKE_WEBHOOK) {
        const okb = await bufferPost(env, ar, image);
        if (okb === true && storyable) STORY_AFTER.push({ kind, text: ar.split("\n")[0], card: image });
        if (okb) { if (okb !== true) { await capUndo(env); if (evK) await unclaim(env, evK); } continue; } // guard_block / dup_block / quota_skip: nothing went out; release the ev claim so a later retry can post
        const mon = "count:" + new Date().toISOString().slice(0, 7);
        const n = parseInt((await env.STATE.get(mon)) || "0");
        const apk = "apcount:" + new Date().toISOString().slice(0, 7);
        const useAP = env.AP_WEBHOOK && ((await env.STATE.get("aptest")) || (env.AP_OVERFLOW === "true" && n >= parseInt(env.MONTHLY_CAP || "480") && parseInt((await env.STATE.get(apk)) || "0") < 900));
        if (useAP) {
          await env.STATE.delete("aptest");
          await env.STATE.put(apk, String(parseInt((await env.STATE.get(apk)) || "0") + 1), { expirationTtl: 3456000 });
          await env.STATE.put("aplast", JSON.stringify({ t: new Date().toISOString(), message: ar.slice(0, 120) }), { expirationTtl: 604800 });
          await fetch(env.AP_WEBHOOK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: ar, image }) });
          continue;
        }
        if (n >= parseInt(env.MONTHLY_CAP || "480")) { await capUndo(env); continue; } // Make free = 1000 ops/month, 2 ops per post
        await env.STATE.put(mon, String(n + 1), { expirationTtl: 3456000 });
        await fetch(env.MAKE_WEBHOOK, { method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ message: ar, image, source: p.uri }) });
        if (storyable) STORY_AFTER.push({ kind, text: ar.split("\n")[0], card: image });
      }
    }
    if (!dry && items[0].indexedAt > last) await env.STATE.put(key, items[0].indexedAt);
  }
  for (const s of STORY_AFTER.splice(0)) { try { await postStory(env, { kind: s.kind, big: true }, s.text, s.card); } catch {} } // story plan: goals prio 1 (no spacing), FT prio 1, kickoff prio 3
  return out;
}
// ===== Official highlights & press conferences (YouTube RSS of official league channels) =====
const YT = [
  { ch: "UCTv-XvfzLX3i4IGWAm4sbmA", lg: "الدوري الإسباني" },
  { ch: "UCG5qGWdu8nIRZqJ_GgDwQ-w", lg: "الدوري الإنجليزي" },
  { ch: "UCBJeMCIeLQos7wacox4hmLQ", lg: "الدوري الإيطالي" },
  { ch: "UC6UL29enLNe4mqwTfAyeNuw", lg: "الدوري الألماني" },
  { ch: "UCQsH5XtIc9hONE1BQjucM0g", lg: "الدوري الفرنسي" },
  { ch: "UCyGa1YEx9ST66rYrJTGIKOw", lg: "يويفا" },
];
const YT_POP = ["real madrid","barcelona","barça","atletico","atlético","bayern","dortmund","juventus","inter","milan","napoli","roma","psg","paris","marseille","manchester","man city","man utd","liverpool","arsenal","chelsea","tottenham","spurs","newcastle"];
const ytNorm = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\b(Fc|Cf|Ud|Sc|Ac|As|Rc|Cd|Ssc|Tsg|Vfb|Vfl|Psg|Ogc|Rcd|Afc)\b/g, (m) => m.toUpperCase());
function ytParseTeams(title) {
  for (const seg of title.split("|").map((x) => x.replace(/LIVE\s*🔴|🔴/g, "").trim())) {
    if (/[!?]/.test(seg)) continue;
    const m = seg.match(/^(.{3,40}?)\s*(?:(\d+)\s*-\s*(\d+)|\s-\s|-|\svs\.?\s)\s*(.{3,40})$/i);
    if (!m) continue;
    const a = m[1].trim(), b = m[4].trim();
    if (a.split(/\s+/).length > 4 || b.split(/\s+/).length > 4 || /\d/.test(a + b)) continue;
    return { a, b, hs: m[2], as: m[3] };
  }
  return null;
}
async function ytRun(env, dry = false) {
  const out = [];
  if (!dry && env.HIGHLIGHTS !== "true") return out; // user 2026-10-27 19:03: no YouTube highlight/press link shares at all
  for (const { ch, lg } of YT) {
    let xml = "";
    try { const r = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${ch}`, { headers: { "user-agent": "Mozilla/5.0" } }); if (!r.ok) continue; xml = await r.text(); } catch { continue; }
    const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => ({
      id: (m[1].match(/<yt:videoId>([^<]+)/) || [])[1],
      title: ((m[1].match(/<title>([^<]+)/) || [])[1] || "").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"'),
      link: (m[1].match(/<link rel="alternate" href="([^"]+)/) || [])[1] || "",
      pub: (m[1].match(/<published>([^<]+)/) || [])[1],
    })).filter((e) => e.id);
    const init = await env.STATE.get("ytinit:" + ch);
    if (!init && !dry) { for (const e of entries) await env.STATE.put("yt:" + e.id, "1", { expirationTtl: 1209600 }); await env.STATE.put("ytinit:" + ch, "1"); continue; }
    for (const e of entries.reverse()) {
      if (!e.link.includes("/watch")) continue; // skip shorts
      if (Date.now() - Date.parse(e.pub) > 3 * 3600 * 1000) continue; // fresh videos only (user rule 2026-10-26: nothing stale)
      if (!dry && (await env.STATE.get("yt:" + e.id))) continue;
      const hl = /(resumen|highlights|sintesi|résumé|\bresume\b)/i.test(e.title) && !/every|best|top \d|all goals|weekend/i.test(e.title);
      const press = /(rueda de prensa|press conference|conferenza stampa|conférence de presse|pressekonferenz)/i.test(e.title);
      if (!hl && !press) continue;
      const t = ytParseTeams(e.title); if (!t) continue;
      const n = ytNorm(t.a + " " + t.b);
      if (!YT_POP.some((k) => n.includes(k))) continue;
      const clean = (x) => titleCase(x).replace(/\b(FC|CF|SC|UD|SSC|AFC|CD|RC|AC)\b/g, "").replace(/\s+/g, " ").trim();
      const A = tr(clean(t.a)), B = tr(clean(t.b));
      const mk = "ytm:" + (hl ? "h:" : "p:") + ytNorm(clean(t.a) + "|" + clean(t.b)).replace(/[^a-z|]/g, "");
      if (await env.STATE.get(mk)) continue;
      const ht = (x) => `#[[${x}]]`;
      const tags = [ht(A), ht(B), ht(lg), "#كرة_القدم", "#كورة", "#Football", "#Kahwa_sports"].join(" ");
      let msg = hl
        ? `🎥 ملخص وأهداف مباراة ${A} و${B}${t.hs !== undefined ? `\n\n🔸 ${A}: ${t.hs}\n🔸 ${B}: ${t.as}` : ""}\n\n📺 شاهد الملخص من القناة الرسمية لـ${lg} 👇\n${e.link}\n\n${tags}`
        : `🎙️ المؤتمر الصحفي بعد مباراة ${A} و${B}\n\n📺 شاهد التصريحات كاملة من القناة الرسمية لـ${lg} 👇\n${e.link}\n\n${tags}`;
      msg = tagify(await resolve(msg, env));
      if (isBanned(msg) || isBanned(e.title)) continue;
      out.push({ kind: hl ? "highlights" : "press", title: e.title, message: msg, link: e.link });
      if (dry) { await env.STATE.put(mk, "1"); continue; }
      await env.STATE.put(mk, "1", { expirationTtl: 86400 });
      await env.STATE.put("yt:" + e.id, "1", { expirationTtl: 1209600 });
      if (env.ENABLED2 === "true" && env.MAKE_WEBHOOK2) {
        if (await bufferPost(env, msg)) continue;
        const mon = "count2:" + new Date().toISOString().slice(0, 7);
        const c = parseInt((await env.STATE.get(mon)) || "0");
        if (c >= parseInt(env.MONTHLY_CAP2 || "450")) continue;
        await env.STATE.put(mon, String(c + 1), { expirationTtl: 3456000 });
        await fetch(env.MAKE_WEBHOOK2, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: msg, link: e.link }) });
      }
    }
  }
  return out;
}

// ===== Daily quota gate (user rule 2026-10-27, critical): max 30 STORIES and max 30 REELS per rolling 24h on the Page,
// whatever tool publishes (Buffer, Make, Zernio, ...). KV q24:story / q24:reel = JSON list of ms timestamps, pruned >24h.
// Every publisher (this worker, work/kahwa_publish.py, any future provider) must reserve here BEFORE posting a story/reel.
// Reel quota full -> publish as normal video post. Story quota full -> skip silently (logged in KV qskip).
const QUOTA_MAX = 30, QUOTA_WIN = 86400000, QUOTA_KINDS = ["story", "reel"];
// Storage: Durable Object QuotaDO (single instance "page", strongly consistent + single-threaded, so parallel publishers
// can never both take slot 30). DO storage key "<prefix><kind>" = sorted list of ms timestamps, pruned >24h on every call.
// #27 (2026-11-06): every DO write is counted (wc:<UTC day>, flushed every 25 writes) for /dostats + the 70 % alert; reads that
// change nothing no longer write (status / sp_status used to re-put their key on every call).
function countStore(raw, o) {
  const day = () => new Date().toISOString().slice(0, 10);
  const add = async (n) => { const d = day(); if (o.day !== d) { o.day = d; o.n = (await raw.get("wc:" + d).catch(() => 0)) || 0; }
    o.n += n; if (o.n % 25 < n) { try { await raw.put("wc:" + d, o.n); } catch {} } };
  o.today = async () => { const d = day(); if (o.day !== d) { o.day = d; o.n = (await raw.get("wc:" + d).catch(() => 0)) || 0; } return o.n; };
  return new Proxy(raw, { get(t, k) { const v = t[k]; if (typeof v !== "function") return v;
    if (k === "put" || k === "delete") return async (...a) => { const r = await v.apply(t, a); const x = a[0];
      await add(Array.isArray(x) ? x.length : x && typeof x === "object" ? Object.keys(x).length : 1); return r; };
    return v.bind(t); } });
}
export class QuotaDO {
  constructor(state) { this.wc = { n: 0, day: "" }; this.st = countStore(state.storage, this.wc); }
  async fetch(req) {
    const b = await req.json(), key = (b.prefix || "q24:") + b.kind, max = b.max || QUOTA_MAX, now = Date.now();