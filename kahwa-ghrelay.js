// Pass-through relay to api.github.com for account monobb558-pixel only.
export default {
  async fetch(req) {
    const u = new URL(req.url);
    const p = u.pathname;
    const okPath = p === '/user' || p === '/user/repos' || p.startsWith('/repos/monobb558-pixel/');
    if (!okPath) return new Response('forbidden', { status: 403 });
    const h = new Headers();
    for (const k of ['authorization', 'accept', 'content-type', 'x-github-api-version']) { const v = req.headers.get(k); if (v) h.set(k, v); }
    h.set('user-agent', 'kahwa-relay');
    // Bound the buffered body: GitHub API payloads are KBs. Reject anything
    // over 1 MiB (wk-ghrelay-F06) instead of buffering it unboundedly.
    const MAX_BODY_BYTES = 1048576;
    let body;
    if (!['GET', 'HEAD'].includes(req.method)) {
      const len = req.headers.get('content-length');
      if (len !== null && (!/^\d+$/.test(len) || Number(len) > MAX_BODY_BYTES)) return new Response('payload too large', { status: 413 });
      body = await req.arrayBuffer();
      if (body.byteLength > MAX_BODY_BYTES) return new Response('payload too large', { status: 413 });
    }
    const r = await fetch('https://api.github.com' + p + u.search, { method: req.method, headers: h, body });
    const oh = new Headers(); for (const k of ['content-type', 'x-oauth-scopes', 'location']) { const v = r.headers.get(k); if (v) oh.set(k, v); }
    return new Response(r.body, { status: r.status, headers: oh });
  }
};
