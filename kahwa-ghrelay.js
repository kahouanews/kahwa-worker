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
    const r = await fetch('https://api.github.com' + p + u.search, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : await req.arrayBuffer() });
    const oh = new Headers(); for (const k of ['content-type', 'x-oauth-scopes', 'location', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'retry-after', 'etag']) { const v = r.headers.get(k); if (v) oh.set(k, v); }
    return new Response(r.body, { status: r.status, headers: oh });
  }
};
