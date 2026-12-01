// kahwa-voice — holds GEMINI_KEY. /raw proxies generateContent.
// 2026-10-27 forever: model self-heal. If Google retired/renamed the requested model (404, or 400 "not found / not supported / deprecated"),
// /raw lists the live models, picks the newest stable model of the same class (tts|text) and tier (lite or not) and retries once.
// 429 (quota) is NEVER remapped (user rule: TTS voice quality first). Header x-kahwa-model tells the caller what answered.
const G = 'https://generativelanguage.googleapis.com/v1beta';
let MODELS = null, MODELS_AT = 0;
async function listModels(env) {
  if (MODELS && Date.now() - MODELS_AT < 6 * 3600e3) return MODELS;
  let out = [], tok = '';
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`${G}/models?pageSize=1000${tok ? '&pageToken=' + tok : ''}`, { headers: { 'x-goog-api-key': env.GEMINI_KEY } });
    const j = await r.json().catch(() => ({}));
    out = out.concat((j.models || []).map((m) => ({ name: m.name.replace(/^models\//, ''), methods: m.supportedGenerationMethods || [] })));
    tok = j.nextPageToken; if (!tok) break;
  }
  if (out.length) { MODELS = out; MODELS_AT = Date.now(); }
  return out;
}
const ver = (n) => { const m = n.match(/gemini-(\d+)(?:\.(\d+))?/); return m ? (+m[1]) * 100 + (+(m[2] || 0)) : 0; };
function pick(models, want) {
  const tts = /tts/.test(want), lite = /lite/.test(want);
  const ok = models.filter((m) => m.methods.includes('generateContent') && m.name !== want && /^gemini-/.test(m.name));
  const cls = ok.filter((m) => tts ? /tts/.test(m.name) : (/^gemini-\d+(\.\d+)?-flash(-lite)?(-\d{3})?$/.test(m.name)));
  const score = (m) => (/preview|exp/.test(m.name) ? 0 : 1e6) + ((/lite/.test(m.name) === lite) ? 1e5 : 0) + ver(m.name);
  cls.sort((a, b) => score(b) - score(a));
  return cls[0]?.name || null;
}
const RETIRED = /not found|is not supported|deprecated|retired|no longer (available|supported)|shut ?down|decommission/i;
async function gen(env, m, body) {
  return fetch(`${G}/models/${m}:generateContent`, { method: 'POST', headers: { 'x-goog-api-key': env.GEMINI_KEY, 'content-type': 'application/json' }, body });
}
export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.searchParams.get('t') !== env.TOKEN) return new Response('no', { status: 403 });
    if (!env.GEMINI_KEY) return new Response('missing key', { status: 500 });
    if (u.pathname === '/models') {
      if (u.searchParams.get('all') === '1') return Response.json(await listModels(env));
      const r = await fetch(`${G}/models?pageSize=200`, { headers: { 'x-goog-api-key': env.GEMINI_KEY } });
      const j = await r.json().catch(() => ({}));
      return Response.json((j.models || []).map(m => m.name).filter(n => /tts|audio/i.test(n)).concat(j.error ? [JSON.stringify(j.error)] : []));
    }
    if (u.pathname === '/pick') { // which model /raw would fall back to (watchdog check)
      const m = u.searchParams.get('m') || '';
      let L = []; try { L = await listModels(env); } catch { return Response.json({ want: m, exists: false, fallback: null, count: 0, error: "model list unavailable" }); }
      return Response.json({ want: m, exists: L.some((x) => x.name === m), fallback: pick(L, m), count: L.length });
    }
    if (u.pathname === '/voices') {
      const q = new URLSearchParams(u.search); q.delete('t');
      const r = await fetch(`${G}/voices?` + q.toString(), { headers: { 'x-goog-api-key': env.GEMINI_KEY } });
      return new Response(await r.text(), { status: r.status, headers: { 'content-type': 'application/json' } });
    }
    if (u.pathname === '/raw' && req.method === 'POST') {
      const m = u.searchParams.get('m'), body = await req.text();
      if (!m) return new Response(JSON.stringify({ error: 'missing model param m' }), { status: 400, headers: { 'content-type': 'application/json' } });
      let r = await gen(env, m, body), used = m, txt = await r.text();
      if (r.status === 404 || (r.status === 400 && RETIRED.test(txt))) {
        try { // self-heal is best-effort: a failed lookup keeps the original error response
          const alt = pick(await listModels(env), m);
          if (alt) { const r2 = await gen(env, alt, body); const t2 = await r2.text(); if (r2.status !== 404) { r = r2; txt = t2; used = alt; } }
        } catch {}
      }
      return new Response(txt, { status: r.status, headers: { 'content-type': 'application/json', 'x-kahwa-model': used } });
    }
    if (u.pathname === '/tts' && req.method === 'POST') {
      let b; try { b = await req.json(); } catch { return new Response(JSON.stringify({ error: 'invalid JSON body' }), { status: 400, headers: { 'content-type': 'application/json' } }); }
      if (!b || typeof b.text !== 'string' || !b.text.trim()) return new Response(JSON.stringify({ error: 'missing text' }), { status: 400, headers: { 'content-type': 'application/json' } });
      const model = b.model || 'gemini-3.8-flash-tts';
      const body = JSON.stringify({ contents: [{ parts: [{ text: b.text }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: b.voice || 'Charon' } } } } });
      let r = await gen(env, model, body), used = model, txt = await r.text();
      if (r.status === 404 || (r.status === 400 && RETIRED.test(txt))) { // self-heal, same as /raw (2026-10-27 forever rule)
        let alt = null; try { alt = pick(await listModels(env), model); } catch {} // lookup failure: fall through with the original error
        if (alt) { const r2 = await gen(env, alt, body); const t2 = await r2.text(); if (r2.status !== 404) { r = r2; txt = t2; used = alt; } }
      }
      return new Response(txt, { status: r.status, headers: { 'content-type': 'application/json', 'x-kahwa-model': used } });
    }
    return new Response('ok');
  }
};
