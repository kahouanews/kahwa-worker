# source-push staging worker

Isolated YouTube WebSub (PubSubHubbub) staging receiver for Kahwa Sports.
It receives push notifications, verifies HMAC signatures, and stores
candidate videos in D1 — it never publishes anything
(`publication_authorized:false` on every response).

## Entrypoint

`worker.mjs` is the ONLY entrypoint. The repo-root file
`kahwa-source-push-staging.js` is a re-export shim of this file
(the two were byte-identical; the shim exists so fixes cannot drift).

## Deploy inputs (nothing below is in the repo — supply at deploy)

- **D1 database** bound as `DB`. Create it first, then apply
  `schema.sql` to it (`npx wrangler d1 execute <DATABASE> --file=schema.sql`).
  The database id is deliberately NOT recorded here: no live database id
  exists anywhere in the repo to copy from.
- **Vars:** `NAMESPACE` must be `kahwa-sports`;
  `ALLOWED_CHANNEL_IDS` — JSON array of up to 20 YouTube channel ids
  (`UC…`, 24 chars); `PENDING_INTENTS` — JSON array of up to 20
  `{channel, mode: "subscribe"|"unsubscribe", until}` unix-second entries;
  `UNSIGNED_POLICY` — `reject` (default) or `quarantine`.
- **Secrets** (via `wrangler secret put`, never in the repo):
  `CALLBACK_TOKEN`, `HUB_SECRET`, `READ_TOKEN`, `ACK_TOKEN`
  (all four distinct, 32–256 chars, `[A-Za-z0-9_-]`).
- **Routes:** `GET /healthz`, `GET /v1/candidates`, `GET /v1/quarantine`,
  `POST /v1/ack`, `/websub/<channel>/<callback-token>` (GET verify, POST notify).

## Files

- `worker.mjs` — the worker (entrypoint).
- `store.mjs` — D1 access (`capacity`, `subscriptions`, `inbox`).
- `atom.mjs` — bounded Atom parser for YouTube push feeds.
- `schema.sql` — D1 schema + `/healthz` seed rows for the three tables above.
