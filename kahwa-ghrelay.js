// Pass-through relay to api.github.com for account monobb558-pixel only.
// Caller auth (wk-ghrelay-F01): header x-kahwa-key must equal env.KAHWA_KEY
// (same shared secret as the kahwa-bulletin-gw gateway). Fail-closed: an
// unset KAHWA_KEY denies every caller. Deploy must set the secret and the
// consumer must send the header, or the relay stays closed.
export default {
  async fetch(req, env) {
    if (!env || !env.KAHWA_KEY || req.headers.get("x-kahwa-key") !== env.KAHWA_KEY) return new Response('forbidden', { status: 403 }); // wk-ghrelay-F01: unauthenticated callers must not spend the Worker's egress / GitHub quota or launder origins
    const u = new URL(req.url);
    const p = u.pathname;
    const okPath = p.startsWith('/repos/monobb558-pixel/'); // wk-ghrelay-F02: /user and /user/repos served ANY token-holder's identity/repos, not monobb558-pixel's — dropped
    if (!okPath) return new Response('forbidden', { status: 403 });
    const h = new Headers();
    for (const k of ['authorization', 'accept', 'content-type', 'x-github-api-version']) { const v = req.headers.get(k); if (v) h.set(k, v); }
    h.set('user-agent', 'kahwa-relay');
    let r;
    try {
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
      r = await fetch('https://api.github.com' + p + u.search, { method: req.method, headers: h, body });
    } catch (e) {
      return new Response('bad gateway', { status: 502 }); // upstream (or request-body read) failed: a 502, not an unhandled worker exception (wk-ghrelay-F03)
    }
    const oh = new Headers(); for (const k of ['content-type', 'x-oauth-scopes', 'location', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'retry-after', 'etag']) { const v = r.headers.get(k); if (v) oh.set(k, v); }
    return new Response(r.body, { status: r.status, headers: oh });
  }
};
