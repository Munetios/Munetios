# D1 migration

This directory contains the D1 account backend and the WebFilter Durable Object. Deploy this backend with `wrangler deploy --config developer-beta/d1/wrangler.toml --keep-vars`. The public beta connects to it through the `BETA_BACKEND` service binding.

The account export preserves IDs, password hashes, Mail entries, sessions, account security settings, wrapped encryption keys, and encrypted sync records. Store the export in a private directory outside the workspace. Use the same account security key when bringing up the D1 backend.

```powershell
node developer-beta/d1/export-mysql.cjs C:/path/to/private/munetios-data.sql
```

Use an empty staging D1 database for import. Apply `0001_accounts.sql` before importing the data file, then apply `0002_atomic_writes.sql`. Run `node developer-beta/d1/verify-staging.cjs` to compare the imported account data and sync metadata to MySQL. Verify representative signed-in, inbox, and sync flows before routing public traffic.

Apply `0003_account_mail.sql` before deploying the backend with Google sign-in, password reset, and HTML mail support.
Apply `0004_email_settings.sql` before deploying verified recovery addresses and email changes.

Apply `0005_collaboration_directory.sql` before deploying the OmniWrite Shared page. D1 stores invitation metadata. Each file's Durable Object stores its invitation key for active invitees. The owner's browser provisions missing keys for older restricted shares when opening the file.

Apply `0007_calendar_reminders.sql` before enabling Calendar background reminders. Set the backend Worker secrets `CALENDAR_PUSH_PUBLIC_KEY` to the base64url-encoded uncompressed P-256 public point and `CALENDAR_PUSH_PRIVATE_JWK` to its matching private JWK. Keep the same key pair across deployments so existing subscriptions continue to work. Deploy the backend's minute cron trigger with the Worker. Deliver the Calendar assets and `/api/calendar-reminders` from the same origin.

Apply `0008_cloud_media.sql` before deploying Photo and video backup. The beta stores client-encrypted chunks in D1 and uses `CLOUD_STORAGE_QUOTA` as the per-account and total media reservation budget. Keep room for the account database and the base64 encoding overhead when changing the budget.

Apply `0009_cloud_objects.sql` before deploying the R2-capable media Worker. To enable 50 GB per account, bind a private R2 bucket as `CLOUD_MEDIA` in Wrangler. New chunks use R2, and previously uploaded D1 chunks remain readable. The existing cron trigger removes unreferenced objects.

Apply `0010_omniwrite_objects.sql` and `0020_cloud_storage_objects.sql` in order before deploying R2-backed sync and cloud storage. With `CLOUD_MEDIA` bound, new encrypted sync items, shared calendar and album contents, shared OmniWrite documents and suggestions, and media chunks live in the private R2 bucket. D1 keeps versions, sizes, access records, and object references.

OmniWrite unlockable sync uses the existing account key for locked documents and spreadsheets. During normal sync, an updated browser migrates unlocked documents and spreadsheets to AES-256-GCM storage under a separate key derived from `AUTH_SECURITY_KEY`. Keep that secret stable. Migration uses the existing item keys and version checks, and requires a device to unlock the legacy account key. Separately stored media, folders, and other apps keep their existing sync encryption.

The minute cron moves existing inline sync items with `SYNC_R2_BACKFILL=true` and existing inline shared spaces and media with `CLOUD_MEDIA_BACKFILL=true`. It removes an inline copy after the matching R2 object is committed. Older shared documents and suggestions migrate on an authorized read or save. Keep the R2 binding on all Workers that read these records when rolling forward or back.

Apply `0013_account_appearance.sql` before deploying account-wide font and accent preferences.

Apply `0014_signup_profiles.sql` before deploying the sign-up form with optional names, gender, and terms acceptance.

Apply `0015_account_lifecycle.sql` before deploying account activity tracking and sign-up limits. The migration starts activity tracking for existing accounts at migration time. The scheduled Worker deletes accounts after four years without authenticated activity. The sign-up limit counts 20 successful creations per IP address in a rolling hour, including new Google accounts.

Apply `0017_signup_hourly_cap.sql` and `0018_signup_challenges.sql` in order to set the hourly cap to 30 and require a letter challenge after five successful sign-ups from an IP in a rolling 24-hour period. The sign-up challenge uses the existing `AUTH_SECURITY_KEY`.

Create a Google OAuth Web application client with the authorized redirect URI `https://beta.munetios.com/api/auth/google/callback`. Set `GOOGLE_CLIENT_URL` to that exact redirect URI. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on the backend Worker. For local testing, use `.env` and register the local callback URI separately.

The local server defaults to `http://localhost:3000/api/auth/google/callback`. Open the sign-in page using the same hostname as the registered callback so the browser can return the OAuth state cookie.

```powershell
npx wrangler secret put GOOGLE_CLIENT_ID --config developer-beta/d1/wrangler.toml
npx wrangler secret put GOOGLE_CLIENT_SECRET --config developer-beta/d1/wrangler.toml
```

Password reset sends a code and a link to the account's external email. It leaves existing encrypted data and its key in place. The original encryption password or an already unlocked device can still open those files. Set the Mail Worker's `MAIL_APP_ORIGIN` to the same public origin used by the backend.

External accounts receive a separate Munetios forwarding address on their first Mail visit. Cloudflare Email Routing must send mail for those addresses to the Mail Worker. Users can then forward messages from their existing provider to that address.

WebFilter workspace state and published extension packages live in the `MunetiosWebFilterStorage` Durable Object. When migrating a deployment that already has WebFilter data outside MySQL, preserve organization IDs, account IDs, enrollment credentials, and CRX bytes so existing devices can continue checking in.

Drive file and thumbnail contents are already in private R2. The Drive service uses its existing SQLite Durable Object for transactional metadata, including quota reservations and permission changes.

Apply `0022_supervidplayer_notifications.sql` before deploying the SuperVidPlayer launch notification API. The `/api/supervidplayer/notify` GET and POST endpoints require a valid Munetios Accounts browser session and save one opt-in request per account in D1. The SuperVidPlayer account iframe calls these endpoints from `accounts.munetios.com`. This migration saves requests; launch-time email delivery must be configured separately before subscribers are actually notified.
