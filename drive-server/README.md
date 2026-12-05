# Munetios Drive

Munetios Drive gives every Munetios account 50 GB of private cloud storage. The local server mounts the API at `/api/drive/v1` and serves the app at `/drive/`. Shared links open at `/drive/s/<token>`.

Drive uses the existing Munetios Accounts sessions and account database. It never signs anyone in and never creates its own account tables. Every file, folder, setting, and byte of storage belongs to the signed-in account. Switching accounts with the account menu switches Drive too.

Guests can use Drive with up to 2 GB of files stored in the browser on the current device. Guest uploads and searches stay local, and guest files cannot be shared. Signing in switches to the account's available storage. Guest files stay in the guest workspace.

## Run locally

Drive starts with the main server. Follow the setup in the [root README](../README.md) and the [Accounts guide](../auth/README.md), then run:

```sh
npm start
```

Open [http://localhost:3000/drive/](http://localhost:3000/drive/). Signed-out visitors can use the guest workspace.

The first time the server runs, it creates the Drive tables (`schema.mysql.sql`) in the account database, unless `AUTH_AUTO_MIGRATE=false` or `DRIVE_AUTO_MIGRATE=false` is set. In that case, apply `schema.mysql.sql` yourself. Every statement is `CREATE TABLE IF NOT EXISTS`, so applying it again never changes existing data.

## Environment variables

| Variable | Default | Effect |
| --- | --- | --- |
| `DRIVE_MASTER_KEY` | Generated file `drive-server/.master-key` (development only) | 64 hex characters. Wraps each file's encryption key. **Required when `NODE_ENV=production`.** Back it up: without it, stored files can't be decrypted. |
| `DRIVE_DATA_DIR` | `drive-server/data/objects` | Folder for encrypted file chunks and thumbnails. |
| `DRIVE_STORAGE_QUOTA` | `50000000000` (50 GB) | Bytes per account. |
| `DRIVE_AUTO_MIGRATE` | `true` | Set to `false` to apply `schema.mysql.sql` manually. |
| `DRIVE_RATE_LIMIT` | `1500` | Changes (POST, PATCH, PUT, DELETE) per account per 10 minutes. |
| `DRIVE_CHUNK_RATE_LIMIT` | `40000` | Upload chunks per account per 10 minutes. |

Drive also uses the existing `MYSQL_*`, `PUBLIC_ORIGIN`, `TRUST_PROXY`, and `AUTH_SHARE_MUNETIOS_SESSION` settings from the account server.

Generate a production key once and keep it in your secret store:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

`drive-server/.master-key` and `drive-server/data/` are listed in `.gitignore`. Never commit them.

## Storage and encryption

- **Metadata** (names, folders, versions, sharing, activity) lives in the account database on the local server and in a SQLite Durable Object on Cloudflare. **Bytes** live in object storage (`DRIVE_DATA_DIR` locally or a private R2 bucket on Cloudflare).
- **Encrypted at rest.** Regular uploads and new versions use a server-managed AES-256-GCM key per blob, wrapped by `DRIVE_MASTER_KEY`. Each stored chunk is authenticated with its blob ID and position. Account permissions and link settings control who can read files.
- **Previously end-to-end encrypted versions.** Drive can still open these versions using their existing account keys. Uploading a replacement or saving from OmniWrite creates an encrypted-at-rest current version. Earlier versions keep their original encryption. Public links to a legacy current version continue using the existing server-side link grants.
- **Search runs in the browser.** The server supplies authorized metadata and file bytes. Drive matches search text locally against metadata and supported text, OmniWrite, and Office file contents.
- **Locked files are end-to-end encrypted.** The browser encrypts them before upload with a per-file key wrapped by the person's vault key. The vault key is wrapped with a key derived from their vault passphrase (PBKDF2-SHA-256, 600,000 iterations). The server stores only ciphertext and can't read locked files. Names, sizes, and dates stay visible so files can be listed. Locked files can't be shared, previewed on the server, or recovered without the passphrase. The app labels them everywhere.

## Uploads and quotas

1. `POST /uploads` reserves the file size against the quota with one conditional `UPDATE`. Simultaneous uploads can't exceed 50 GB together.
2. `PUT /uploads/:id/chunks/:index` sends one chunk (256 KB–16 MB, the app uses 4, 8, or 16 MB) with its SHA-256 in `X-Chunk-Sha256`. The server checks the hash and size before storing it encrypted.
3. `GET /uploads/:id` lists the chunks received, so interrupted uploads resume.
4. `POST /uploads/:id/complete` checks every chunk and the whole-file hash, the SHA-256 of the chunk hashes in order. It then moves the reservation into used storage. Repeating `complete` after a lost response returns the same file.

Every retained version counts toward its owner's storage, and so do items in Trash. Copies count again. Upload sessions that stay idle for 7 days are cancelled, and their reservations are released.

## Sharing

- Files are private by default. Owners and editors can add existing Munetios accounts as **Viewer**, **Commenter**, or **Editor**. Folder permissions apply to everything inside. Owning a folder lets you edit what others add to it.
- Only the owner can transfer ownership, and only to someone who already has direct editor access. The storage moves to the new owner's quota.
- Public links use 256-bit random tokens. Only a SHA-256 of the token is used for lookups. Links can have a password (scrypt), an expiry date, and a download restriction, and can be turned off at any time. Password attempts are rate limited.
- With downloads off, the download endpoint refuses the file. Anyone who can view a preview could still capture what they see, and the app says so.
- Every route checks the account's role on the server. Items an account can't open return `404`, so IDs can't be probed.

## Security

- Non-GET requests must come from the Munetios origin and use `application/json` (or `application/octet-stream` for chunks). This protects against CSRF.
- Downloads and previews use `X-Content-Type-Options: nosniff`, `Cross-Origin-Resource-Policy: same-origin`, and a sandbox CSP. HTML, SVG, XML, and JavaScript are always sent as `text/plain` or as a download, so uploaded files can't run in the app's origin. The app renders HTML in an opaque sandbox. Inline classic JavaScript runs in an SES compartment inside a dedicated worker with a virtual DOM. The frame strips embedded documents, external scripts, inline event attributes, and outbound URLs on every render. The compartment omits networking APIs and rejects imports. SVG files are displayed through `<img>`. Font previews load fonts from local bytes and read their OpenType metadata for axis and stylistic set controls.
- The Drive pages send a strict CSP and `frame-ancestors 'none'`, and load no third-party scripts, analytics, or ads.
- Object keys are validated segment by segment, which prevents path traversal.
- The security audit log (`drive_audit`) records sharing changes, link creation and revocation, failed link passwords, ownership transfers, downloads, and permanent deletions. It never records file contents or credentials.

## Maintenance

The server runs maintenance 30 seconds after it starts, then every hour:

- It permanently deletes items that have been in Trash for 30 days and frees their storage.
- It cancels upload sessions that have been idle for 7 days and releases their reservations.
- Once a day, it recomputes storage counters from versions and active uploads.

## Database tables

| Table | Contents |
| --- | --- |
| `drive_quotas` | Quota, used and reserved bytes, My Drive root per account |
| `drive_items` | Files, folders, shortcuts, and roots. Ancestor path, Trash fields (`trashed_at`, `trash_root_id`, `original_parent_id`, `purge_after`), color, description |
| `drive_blobs` | Encrypted contents: wrapped key, chunk layout, reference count |
| `drive_versions` | Every version, with label, keep-forever flag, and author |
| `drive_uploads`, `drive_upload_chunks` | Resumable upload sessions and received chunks with their SHA-256 |
| `drive_permissions` | People and roles |
| `drive_links` | Public links (token hash, sealed token, password hash, expiry, download setting) |
| `drive_stars`, `drive_tags`, `drive_comments`, `drive_activity`, `drive_views` | Favorites, tags, comments and replies, activity, recently opened |
| `drive_preferences`, `drive_notifications`, `drive_devices`, `drive_vaults`, `drive_audit` | Settings, sharing notifications, backed-up computers, Locked files vault, audit log |

`schema.sqlite.sql` contains the SQLite schema used by local tests and the Cloudflare Drive Durable Object.

## Cloudflare Workers

The frontend Worker serves Drive at `https://drive.munetios.com/drive/` and forwards its API to the account Worker. The `MunetiosDriveStorage` Durable Object creates the Drive tables from `schema.sqlite.sql` and stores encrypted chunks under `drive/` in the private `CLOUD_MEDIA` R2 bucket. Accounts continue to use the existing D1 database.

1. Provision the stable `DRIVE_MASTER_KEY` secret if the account Worker does not have it: `npx wrangler secret put DRIVE_MASTER_KEY --config developer-beta/d1/wrangler.toml`.
2. Deploy the account Worker: `npx wrangler deploy --keep-vars --config developer-beta/d1/wrangler.toml`.
3. Release the frontend Worker with the [developer beta deployment flow](../developer-beta/README.md).

## Tests

```sh
npm run test:drive
```

These tests run real HTTP requests against the router with SQLite and in-memory storage. They cover authentication compatibility, account isolation and ID tampering, chunked uploads and range downloads, encryption at rest, interrupted upload recovery, concurrent quota enforcement, folders, sharing roles and inheritance, links (passwords, expiry, revocation, download limits), version history, Trash and the 30-day purge, CSRF and content-type security, ZIP downloads, and search and storage.

Browser checks run in real Chrome. They cover uploads, context menus, previews, keyboard shortcuts, search, Locked files, offline preview and sync, public links, responsive layouts, and accessibility rules:

```powershell
$env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD='1'
npm install --prefix "$env:TEMP\drive-browser-check" --no-package-lock --no-audit --no-fund playwright
$env:DRIVE_PLAYWRIGHT_MODULE="$env:TEMP\drive-browser-check\node_modules\playwright"
npm run test:drive:browser
```

`npm run i18n:validate` checks that all 17 locales have every Drive string with matching placeholders.
