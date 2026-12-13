# strapi-plugin-audit-chain

Tamper-evident audit trail for **Strapi v5**. Every content change, admin login, role/permission change and media
event is written to an append-only log where each entry carries the SHA-256 hash of the one before it. Editing or
deleting a row in the database breaks the chain, and **Verify chain** points to the exact entry.

MIT licensed. Works on Strapi Community (no Enterprise license needed). Tested on Strapi 5.66 with SQLite.

## What it records

| Event | Recorded as | Details |
|---|---|---|
| Create / update / delete / publish / unpublish / discard draft (any `api::*` type, users, media files) | `entry.<action>` | field-level diff for updates (`{ title: { from, to } }`), snapshot for creates and deletes |
| Admin login success / failure, logout | `admin.auth.success`, `admin.auth.error`, `admin.logout` | provider, failure reason |
| Roles and permissions | `role.*`, `permission.*` | |
| Media folders and files | `media.*`, `media-folder.*` | |

Each entry has: actor type (`admin`, `api-user`, `api-token`, `system`), actor id and email, IP, user agent, target
content type and document id, locale, timestamp, `seq`, `prevHash`, `hash`. Fields that match `redact` patterns
(password, token, secret... by default) are stored as `[redacted]`.

## Install

```bash
npm install strapi-plugin-audit-chain
```

```js
// config/plugins.js
module.exports = () => ({
  'audit-chain': {
    enabled: true,
    config: {
      include: ['api::*', 'plugin::users-permissions.user', 'plugin::upload.file'], // content types to record
      exclude: [],                     // e.g. ['api::page-view.page-view']
      redact: ['password', 'token', 'secret', 'apikey', 'api_key'],
      retentionDays: 0,                // 0 = keep forever; otherwise prune daily, chain stays verifiable
      logNoopUpdates: false,           // record saves that change nothing
    },
  },
});
```

Rebuild the admin (`npm run build`), restart, then give roles the **Read audit trail** / **Verify audit trail**
permissions in Settings > Roles (super admins have them).

## Use

- **Admin page** (sidebar > Audit Chain): filter by action, actor and document, page through entries, hover a
  row's changes for the full diff, and run **Verify chain**.
- **Admin API**: `GET /audit-chain/entries?action=&actor=&documentId=&from=&to=&page=&pageSize=`,
  `GET /audit-chain/entries/:seq`, `GET /audit-chain/verify`.
- **From your own code**: `strapi.plugin('audit-chain').service('trail').append({ action: 'deploy.started', meta: {...} })`.
- **Offline verification** of an NDJSON export or signed bundle: `npx -p strapi-plugin-audit-chain audit-chain-verify export.ndjson`
  (exit code 0 = intact).

## How the chain works

`hash = sha256(prevHash + "\n" + canonicalJSON(entry fields))`, starting from 64 zeros. Writes are serialized,
so `seq` has no gaps. Retention pruning stores the last pruned entry's hash as an anchor, so the remaining chain
still verifies. The chain proves the log was not edited after the fact; to also protect against someone who can
rewrite the whole table, ship entries off the box as they happen (Pro forwarding) or archive signed exports.

Limitation: run one Strapi process per database as the writer. Several Node processes writing at once can fork the chain.

## Audit Chain Pro

A paid add-on for teams that need evidence for SOC 2 / ISO 27001 / client audits:

- **Signed evidence bundles**: full chain + Ed25519-signed manifest (SHA-256, chain head, verify result) that auditors check offline.
- **CSV / NDJSON exports** with filters, from the admin page.
- **Live forwarding** to Splunk HEC, Datadog, Elastic/OpenSearch bulk, or any webhook (HMAC-signed), with batching, retries and backoff.

$49 one-time per project, with 12 months of updates: https://mattitude8861.gumroad.com/l/strapi-audit-chain-pro

## Provenance

Written independently by Tensorust LLC against Strapi's public plugin APIs (document service middleware, event hub,
admin routes, admin permission action provider). It contains no code from Strapi's Enterprise Edition and is not
affiliated with or endorsed by Strapi.

## License

MIT
